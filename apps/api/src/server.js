import cors from "cors";
import express from "express";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { GoogleGenAI, Type } from "@google/genai";
import {
  canAccessCategory,
  createSession,
  requireAuth,
  requireRole,
  revokeSession,
  sanitizeUser
} from "./auth.js";
import {
  addSubcategory,
  db,
  findCanonicalSubcategory,
  getSubcategoriesMap,
  hashPassword,
  verifyPassword
} from "./database.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const webDistPath = resolve(__dirname, "../../web/dist");
const webSrcPath = resolve(__dirname, "../../web");

const app = express();
const port = Number(process.env.PORT || 3000);
const host = "0.0.0.0";

app.set("trust proxy", 1);

const configuredCorsOrigins = (process.env.CORS_ORIGINS || "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

function isOriginAllowed(origin) {
  if (!origin) return true;
  if (configuredCorsOrigins.includes(origin)) return true;
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) return true;
  if (/^capacitor:\/\/localhost$/i.test(origin)) return true;
  if (/^https:\/\/[a-z0-9.-]+\.run\.app$/i.test(origin)) return true;
  return false;
}

app.use(
  cors({
    origin: (origin, callback) => {
      if (isOriginAllowed(origin)) return callback(null, true);
      return callback(null, false);
    },
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"]
  })
);
app.use(express.json({ limit: "15mb" }));

const round2 = (value) => Math.round((Number(value) + Number.EPSILON) * 100) / 100;

let cachedAiKey = null;
let cachedAiClient = null;
function getGeminiClient() {
  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey) return null;
  if (!cachedAiClient || cachedAiKey !== apiKey) {
    cachedAiKey = apiKey;
    cachedAiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build"
        }
      }
    });
  }
  return cachedAiClient;
}

function sendGeminiError(res, err, fallbackMessage) {
  const rawStatus = Number(err?.status || err?.code || 0);
  const status = rawStatus === 400 || rawStatus === 403 || rawStatus === 429 ? rawStatus : 502;
  const detail = err?.message ? String(err.message) : fallbackMessage;
  return res.status(status).json({
    error: `${fallbackMessage}: ${detail}`,
    code: "GEMINI_API_ERROR"
  });
}

// Validation schemas
const loginSchema = z.object({
  identifier: z.string().trim().min(1).max(120).optional(),
  username: z.string().trim().min(1).max(120).optional(),
  email: z.string().trim().min(1).max(120).optional(),
  password: z.string().min(1).max(200)
});

const createUserSchema = z.object({
  username: z.string().trim().min(3).max(40).regex(/^[a-zA-Z0-9._-]+$/),
  email: z.string().trim().email().max(120),
  fullName: z.string().trim().min(2).max(100),
  role: z.enum(["manager", "category_user"]),
  assignedCategory: z.string().trim().min(1).max(80).optional().nullable(),
  password: z.string().min(8).max(200)
});

const subcategorySchema = z.object({
  category: z.string().trim().min(1).max(80),
  subcategory: z.string().trim().min(1).max(100)
});

const isSafeImageValue = (value) => {
  if (!value) return true;
  if (typeof value !== "string") return false;
  if (value.length > 7_000_000) return false;
  return /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(value) || /^https:\/\//i.test(value);
};

const itemSchema = z.object({
  description: z.string().trim().min(1).max(300),
  category: z.string().trim().min(1).max(80),
  subcategory: z.string().trim().min(1).max(100),
  quantity: z.number().finite().positive(),
  unit: z.string().trim().min(1).max(30),
  location: z.string().trim().min(1).max(100),
  packDimension: z.string().trim().max(120).optional().nullable(),
  pack: z.string().trim().max(120).optional().nullable(),
  enteredAt: z.string().date(),
  createdBy: z.string().trim().min(1).max(100).optional(),
  image: z.string().optional().nullable().refine(isSafeImageValue, {
    message: "Image must be a valid base64 image data URL (max 5MB) or HTTPS URL"
  }),
  notes: z.string().trim().max(1000).optional().nullable()
});

const adjustmentSchema = z.object({
  quantityDelta: z.number().finite().refine((v) => v !== 0, {
    message: "quantityDelta must be non-zero"
  }).optional(),
  newQuantity: z.number().finite().nonnegative().optional(),
  reason: z.string().trim().min(2).max(200),
  referenceId: z.string().trim().max(100).optional().nullable()
}).refine((val) => val.quantityDelta !== undefined || val.newQuantity !== undefined, {
  message: "Either quantityDelta or newQuantity is required"
});

const paymentEntrySchema = z.object({
  paymentDate: z.string().date(),
  paymentMethod: z.string().trim().min(1).max(40),
  paymentSource: z.string().trim().min(1).max(100),
  amount: z.number().finite().positive(),
  transactionReference: z.string().trim().max(120).optional().nullable()
});

const reconciliationSchema = z.object({
  invoiceNumber: z.string().trim().min(1).max(80),
  invoiceDate: z.string().date(),
  supplier: z.string().trim().min(1).max(120),
  purchaseMethod: z.string().trim().min(1).max(40),
  unitPrice: z.number().finite().nonnegative().optional().nullable(),
  subtotal: z.number().finite().nonnegative().optional(),
  discount: z.number().finite().nonnegative().default(0),
  taxAmount: z.number().finite().nonnegative().default(0),
  otherCharges: z.number().finite().nonnegative().default(0),
  totalAmount: z.number().finite().nonnegative().optional(),
  verifiedQuantity: z.number().finite().nonnegative().optional().nullable(),
  notes: z.string().trim().max(1000).optional().nullable(),
  status: z.enum(["pending", "reconciled"]),
  payments: z.array(paymentEntrySchema).max(50).default([])
});

const audioPayloadSchema = z.object({
  audioData: z.string().min(1).max(14_000_000),
  mimeType: z.string().trim().max(100).optional()
});

const imagePayloadSchema = z.object({
  imageData: z.string().min(1).max(14_000_000),
  mimeType: z.string().trim().max(100).optional()
});

const mapItem = (item) => ({
  ...item,
  packDimension: item.pack_dimension ?? null,
  enteredAt: item.entered_at,
  createdBy: item.created_by,
  createdByName: item.created_by_name ?? item.created_by
});

const mapInvoice = (inv) => {
  if (!inv) return null;
  return {
    ...inv,
    itemId: inv.item_id,
    invoiceNumber: inv.invoice_number,
    invoiceDate: inv.invoice_date,
    purchaseMethod: inv.purchase_method,
    unitPrice: inv.unit_price ?? null,
    taxAmount: inv.tax_amount,
    otherCharges: inv.other_charges,
    totalAmount: inv.total_amount,
    verifiedQuantity: inv.verified_quantity ?? null,
    createdBy: inv.created_by ?? null,
    createdAt: inv.created_at,
    updatedAt: inv.updated_at ?? null
  };
};

const mapPayment = (p) => ({
  ...p,
  invoiceId: p.invoice_id,
  paymentDate: p.payment_date,
  paymentMethod: p.payment_method,
  paymentSource: p.payment_source,
  transactionReference: p.transaction_reference ?? null,
  createdAt: p.created_at
});

const mapMovement = (m) => ({
  ...m,
  itemId: m.item_id,
  quantityDelta: m.quantity_delta,
  referenceId: m.reference_id ?? null,
  createdBy: m.created_by,
  createdAt: m.created_at
});

function computeAndValidateReconciliation(item, payload) {
  const verifiedQty =
    payload.verifiedQuantity !== undefined && payload.verifiedQuantity !== null
      ? round2(payload.verifiedQuantity)
      : Number(item.quantity);

  let subtotal;
  let discount = round2(payload.discount ?? 0);
  let taxAmount = round2(payload.taxAmount ?? 0);
  let otherCharges = round2(payload.otherCharges ?? 0);
  const unitPrice =
    payload.unitPrice !== undefined && payload.unitPrice !== null
      ? round2(payload.unitPrice)
      : null;

  if (payload.subtotal !== undefined) {
    subtotal = round2(payload.subtotal);
  } else if (unitPrice !== null) {
    subtotal = round2(unitPrice * verifiedQty);
  } else if (payload.totalAmount !== undefined) {
    subtotal = round2(payload.totalAmount);
    discount = 0;
    taxAmount = 0;
    otherCharges = 0;
  } else {
    return { error: "Financial details required: provide subtotal, unitPrice, or totalAmount" };
  }

  const computedTotal = round2(subtotal - discount + taxAmount + otherCharges);
  if (computedTotal < 0) {
    return { error: "Discount cannot exceed invoice charges (total amount cannot be negative)" };
  }

  if (
    payload.totalAmount !== undefined &&
    Math.abs(round2(payload.totalAmount) - computedTotal) > 0.01
  ) {
    return {
      error: `Invoice totalAmount (${round2(payload.totalAmount)}) does not match computed total (${computedTotal})`
    };
  }

  const totalPaid = round2(payload.payments.reduce((sum, entry) => sum + Number(entry.amount || 0), 0));
  if (totalPaid - computedTotal > 0.01) {
    return {
      error: `Total payments (${totalPaid}) cannot exceed invoice totalAmount (${computedTotal})`
    };
  }

  if (payload.status === "reconciled") {
    if (computedTotal > 0 && payload.payments.length === 0) {
      return { error: "At least one payment entry is required to mark reconciliation as reconciled" };
    }
    if (Math.abs(totalPaid - computedTotal) > 0.01) {
      return {
        error: `Cannot mark item as reconciled until total paid (${totalPaid}) equals total invoice amount (${computedTotal})`
      };
    }
  }

  return {
    unitPrice,
    subtotal,
    discount,
    taxAmount,
    otherCharges,
    totalAmount: computedTotal,
    totalPaid,
    outstandingBalance: round2(computedTotal - totalPaid),
    verifiedQuantity: verifiedQty
  };
}

// Health & Status (Public)
app.get("/health", (_req, res) => {
  try {
    db.prepare("SELECT 1 AS ok").get();
    res.json({ ok: true, database: "sqlite" });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message || "Database unavailable" });
  }
});

app.get("/api/mobile-status", (_req, res) => {
  res.json({
    appId: "com.stockwise.inventory",
    appName: "Stockwise",
    framework: "Capacitor 7.0.0",
    targetPlatform: "Android (API 34/21)",
    webDir: "../apps/web/dist",
    webDistReady: existsSync(webDistPath),
    aiConfigured: Boolean((process.env.GEMINI_API_KEY || "").trim()),
    databaseEngine: "SQLite",
    authMode: "BearerSession",
    status: "healthy",
    timestamp: new Date().toISOString()
  });
});

// Authentication & User Routes
app.get("/api/auth/status", (_req, res, next) => {
  try {
    const count = db.prepare("SELECT COUNT(*) AS count FROM users").get()?.count || 0;
    res.json({
      setupRequired: count === 0,
      hasUsers: count > 0
    });
  } catch (err) {
    next(err);
  }
});

app.post("/api/auth/setup", (req, res, next) => {
  try {
    const setupSchema = z.object({
      username: z.string().trim().min(3).max(40).regex(/^[a-zA-Z0-9._-]+$/),
      email: z.string().trim().email().max(120),
      fullName: z.string().trim().min(2).max(100),
      password: z.string().min(8).max(200)
    });

    const parsed = setupSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid setup payload", details: parsed.error.flatten() });
    }

    const data = parsed.data;
    const outcome = db.transaction(() => {
      const count = db.prepare("SELECT COUNT(*) AS count FROM users").get()?.count || 0;
      if (count > 0) {
        return { conflict: true };
      }

      const id = "usr_manager";
      db.prepare(`
        INSERT INTO users (id, username, email, full_name, role, assigned_category, password_hash)
        VALUES (?, ?, ?, ?, 'manager', NULL, ?)
      `).run(id, data.username, data.email, data.fullName, hashPassword(data.password));

      const userRow = db.prepare("SELECT * FROM users WHERE id = ?").get(id);
      return { conflict: false, userRow };
    })();

    if (outcome.conflict) {
      return res.status(409).json({ error: "Initial manager account already exists. Please sign in." });
    }

    const session = createSession(outcome.userRow.id);
    res.status(201).json({
      token: session.token,
      expiresAt: session.expiresAt,
      user: sanitizeUser(outcome.userRow)
    });
  } catch (err) {
    next(err);
  }
});

app.post("/api/auth/login", (req, res, next) => {
  try {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Username/email and password are required" });
    }

    const { identifier, username, email, password } = parsed.data;
    const loginId = (identifier || username || email || "").trim();
    if (!loginId) {
      return res.status(400).json({ error: "Username or email is required" });
    }

    const userRow = db
      .prepare("SELECT * FROM users WHERE lower(username) = lower(?) OR lower(email) = lower(?)")
      .get(loginId, loginId);

    if (!userRow || !verifyPassword(password, userRow.password_hash)) {
      return res.status(401).json({ error: "Invalid username/email or password" });
    }

    if (!userRow.is_active) {
      return res.status(403).json({ error: "Account is deactivated" });
    }

    const session = createSession(userRow.id);
    res.json({
      token: session.token,
      expiresAt: session.expiresAt,
      user: sanitizeUser(userRow)
    });
  } catch (err) {
    next(err);
  }
});

app.post("/api/auth/logout", requireAuth, (req, res, next) => {
  try {
    revokeSession(req.sessionTokenHash);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

app.get("/api/auth/me", requireAuth, (req, res) => {
  res.json({
    user: req.user,
    session: { expiresAt: req.sessionExpiresAt }
  });
});

app.get("/api/users", requireAuth, requireRole("manager"), (_req, res, next) => {
  try {
    const rows = db
      .prepare(
        "SELECT id, username, email, full_name, role, assigned_category, is_active, created_at FROM users ORDER BY created_at ASC"
      )
      .all();
    res.json(rows.map(sanitizeUser));
  } catch (err) {
    next(err);
  }
});

app.post("/api/users", requireAuth, requireRole("manager"), (req, res, next) => {
  try {
    const parsed = createUserSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid user payload", details: parsed.error.flatten() });
    }

    const data = parsed.data;
    let assignedCategory = null;
    if (data.role === "category_user") {
      if (!data.assignedCategory) {
        return res.status(400).json({ error: "assignedCategory is required for category_user accounts" });
      }
      const cat = db.prepare("SELECT name FROM categories WHERE name = ?").get(data.assignedCategory);
      if (!cat) {
        return res.status(400).json({ error: `Unknown category: ${data.assignedCategory}` });
      }
      assignedCategory = cat.name;
    }

    const id = `usr_${randomUUID().slice(0, 8)}`;
    const passwordHash = hashPassword(data.password);

    db.prepare(`
      INSERT INTO users (id, username, email, full_name, role, assigned_category, password_hash)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(id, data.username, data.email, data.fullName, data.role, assignedCategory, passwordHash);

    const created = db
      .prepare(
        "SELECT id, username, email, full_name, role, assigned_category, is_active, created_at FROM users WHERE id = ?"
      )
      .get(id);

    res.status(201).json({ user: sanitizeUser(created) });
  } catch (err) {
    if (err?.message?.includes("UNIQUE constraint failed: users")) {
      return res.status(409).json({ error: "A user with that username or email already exists" });
    }
    next(err);
  }
});

// Manager Subcategories API (SQLite backed + RBAC protected)
app.get("/api/subcategories", requireAuth, (_req, res, next) => {
  try {
    res.json(getSubcategoriesMap());
  } catch (err) {
    next(err);
  }
});

app.post("/api/subcategories", requireAuth, requireRole("manager"), (req, res, next) => {
  try {
    const parsed = subcategorySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid category or subcategory name", details: parsed.error.flatten() });
    }

    const { category, subcategory } = parsed.data;
    const result = addSubcategory(category, subcategory);
    res.status(result.alreadyExists ? 200 : 201).json(result);
  } catch (err) {
    next(err);
  }
});

// AI Voice Transcription (strict server-side Gemini errors, no fallback data)
app.post("/api/ai/transcribe-voice", requireAuth, async (req, res) => {
  const parsed = audioPayloadSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Missing or invalid audioData payload" });
  }

  const ai = getGeminiClient();
  if (!ai) {
    return res.status(503).json({
      error: "Voice transcription unavailable: GEMINI_API_KEY is not configured on the server.",
      code: "GEMINI_NOT_CONFIGURED"
    });
  }

  try {
    const { audioData, mimeType } = parsed.data;
    const cleanBase64 = audioData.includes(",") ? audioData.split(",")[1] : audioData;
    const cleanMime = (mimeType || "audio/webm").split(";")[0];

    const response = await ai.models.generateContent({
      model: "gemini-3.5-transcribe",
      contents: {
        parts: [
          {
            inlineData: {
              mimeType: cleanMime,
              data: cleanBase64
            }
          },
          {
            text: "Transcribe the spoken audio verbatim in its native language/script (e.g., Bengali, Hindi, English, Tamil). Return ONLY the transcribed text."
          }
        ]
      }
    });

    const transcription = (response.text || "").trim();
    if (!transcription) {
      return res.status(502).json({
        error: "Gemini returned an empty transcription",
        code: "GEMINI_EMPTY_RESPONSE"
      });
    }

    return res.json({ text: transcription });
  } catch (err) {
    console.error("Audio transcription error:", err);
    return sendGeminiError(res, err, "Voice transcription failed");
  }
});

// AI Analyze Voice Recording into Form Fields (strict server-side Gemini errors)
app.post("/api/ai/analyze-voice", requireAuth, async (req, res) => {
  const parsed = audioPayloadSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Missing or invalid audioData payload" });
  }

  const ai = getGeminiClient();
  if (!ai) {
    return res.status(503).json({
      error: "AI voice analysis unavailable: GEMINI_API_KEY is not configured on the server.",
      code: "GEMINI_NOT_CONFIGURED"
    });
  }

  try {
    const { audioData, mimeType } = parsed.data;
    const cleanBase64 = audioData.includes(",") ? audioData.split(",")[1] : audioData;
    const cleanMime = (mimeType || "audio/webm").split(";")[0];
    const subMap = getSubcategoriesMap();

    const response = await ai.models.generateContent({
      model: "gemini-4-hydrogen",
      contents: {
        parts: [
          {
            inlineData: {
              mimeType: cleanMime,
              data: cleanBase64
            }
          },
          {
            text: `You are an expert warehouse intake assistant in India. Listen to this spoken intake recording (in Bengali, Hindi, English, or mixed language) and extract inventory intake fields.
Valid categories and subcategories: ${JSON.stringify(subMap)}.
Valid units: 'kg', 'L', 'packet', 'piece', 'box'.
Valid locations: 'Main Warehouse', 'Store Room A', 'Store Room B', 'Cold Storage'.
Preserve native script for description/transcription where spoken.`
          }
        ]
      },
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            transcription: { type: Type.STRING },
            description: { type: Type.STRING },
            category: { type: Type.STRING },
            subcategory: { type: Type.STRING },
            quantity: { type: Type.NUMBER },
            unit: { type: Type.STRING },
            location: { type: Type.STRING },
            notes: { type: Type.STRING }
          },
          required: ["description", "category", "subcategory", "quantity", "unit", "location"]
        }
      }
    });

    const raw = (response.text || "").trim();
    if (!raw) {
      return res.status(502).json({
        error: "Gemini returned an empty voice analysis response",
        code: "GEMINI_EMPTY_RESPONSE"
      });
    }

    const result = JSON.parse(raw);
    if (!result?.description) {
      return res.status(502).json({
        error: "Gemini voice analysis did not return a product description",
        code: "GEMINI_INVALID_OUTPUT"
      });
    }

    return res.json(result);
  } catch (err) {
    console.error("Voice analysis error:", err);
    return sendGeminiError(res, err, "Voice analysis failed");
  }
});

// AI Analyze Product Image (strict server-side Gemini errors)
app.post("/api/ai/analyze-image", requireAuth, async (req, res) => {
  const parsed = imagePayloadSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Missing or invalid imageData payload" });
  }

  const ai = getGeminiClient();
  if (!ai) {
    return res.status(503).json({
      error: "AI image analysis unavailable: GEMINI_API_KEY is not configured on the server.",
      code: "GEMINI_NOT_CONFIGURED"
    });
  }

  try {
    const { imageData, mimeType } = parsed.data;
    const cleanBase64 = imageData.includes(",") ? imageData.split(",")[1] : imageData;
    const cleanMime = (mimeType || "image/jpeg").split(";")[0];
    const subMap = getSubcategoriesMap();

    const response = await ai.models.generateContent({
      model: "gemini-4-hydrogen",
      contents: {
        parts: [
          {
            inlineData: {
              mimeType: cleanMime,
              data: cleanBase64
            }
          },
          {
            text: `You are an automated warehouse packaging and product scanner. Analyze this packaging, product label, carton, or receipt image and extract inventory intake fields.
Valid categories and subcategories: ${JSON.stringify(subMap)}.
Valid units: 'kg', 'L', 'packet', 'piece', 'box'.
Valid locations: 'Main Warehouse', 'Store Room A', 'Store Room B', 'Cold Storage'.
Preserve native Unicode script if present on the label (Bengali, Hindi, English).`
          }
        ]
      },
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            description: { type: Type.STRING },
            category: { type: Type.STRING },
            subcategory: { type: Type.STRING },
            quantity: { type: Type.NUMBER },
            unit: { type: Type.STRING },
            location: { type: Type.STRING },
            notes: { type: Type.STRING }
          },
          required: ["description", "category", "subcategory", "quantity", "unit", "location"]
        }
      }
    });

    const raw = (response.text || "").trim();
    if (!raw) {
      return res.status(502).json({
        error: "Gemini returned an empty image analysis response",
        code: "GEMINI_EMPTY_RESPONSE"
      });
    }

    const result = JSON.parse(raw);
    if (!result?.description) {
      return res.status(502).json({
        error: "Gemini image analysis did not extract a product description",
        code: "GEMINI_INVALID_OUTPUT"
      });
    }

    return res.json(result);
  } catch (err) {
    console.error("Image analysis error:", err);
    return sendGeminiError(res, err, "Product image analysis failed");
  }
});

// Inventory Routes (RBAC + SQLite)
app.get("/api/items", requireAuth, (req, res, next) => {
  try {
    const query = String(req.query.search || "").trim();
    const status = req.query.status && req.query.status !== "all" ? String(req.query.status) : null;
    const requestedCategory = req.query.category ? String(req.query.category) : null;

    if (
      req.user.role === "category_user" &&
      requestedCategory &&
      requestedCategory !== req.user.assignedCategory
    ) {
      return res.status(403).json({
        error: `Access denied for category '${requestedCategory}'`
      });
    }

    const effectiveCategory =
      req.user.role === "category_user" ? req.user.assignedCategory : requestedCategory;

    const rows = db.prepare(`
      SELECT i.*, u.full_name AS created_by_name
      FROM inventory_items i
      LEFT JOIN users u ON u.id = i.created_by
      WHERE (@query = '' OR i.description LIKE @like OR i.category LIKE @like OR i.subcategory LIKE @like OR i.location LIKE @like OR COALESCE(i.notes, '') LIKE @like)
        AND (@status IS NULL OR i.status = @status)
        AND (@category IS NULL OR i.category = @category)
      ORDER BY i.created_at DESC, i.rowid DESC
    `).all({ query, like: `%${query}%`, status, category: effectiveCategory });

    res.json(rows.map(mapItem));
  } catch (err) {
    next(err);
  }
});

app.get("/api/items/:id", requireAuth, (req, res, next) => {
  try {
    const item = db
      .prepare(`
        SELECT i.*, u.full_name AS created_by_name
        FROM inventory_items i
        LEFT JOIN users u ON u.id = i.created_by
        WHERE i.id = ?
      `)
      .get(req.params.id);

    if (!item) return res.status(404).json({ error: "Item not found" });
    if (!canAccessCategory(req.user, item.category)) {
      return res.status(403).json({ error: "Access denied for this item's category" });
    }

    const invoice = db
      .prepare("SELECT * FROM purchase_invoices WHERE item_id = ? ORDER BY created_at DESC LIMIT 1")
      .get(req.params.id);
    const payments = invoice
      ? db
          .prepare("SELECT * FROM payments WHERE invoice_id = ? ORDER BY payment_date ASC, rowid ASC")
          .all(invoice.id)
      : [];
    const movements = db
      .prepare("SELECT * FROM stock_movements WHERE item_id = ? ORDER BY created_at DESC, rowid DESC")
      .all(req.params.id);

    res.json({
      item: mapItem(item),
      invoice: mapInvoice(invoice),
      payments: payments.map(mapPayment),
      movements: movements.map(mapMovement)
    });
  } catch (err) {
    next(err);
  }
});

app.post("/api/items", requireAuth, (req, res, next) => {
  try {
    const parsed = itemSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid item", details: parsed.error.flatten() });
    }

    const data = parsed.data;
    if (!canAccessCategory(req.user, data.category)) {
      return res.status(403).json({
        error: `You may only add inventory items in your assigned category (${req.user.assignedCategory || "none"})`
      });
    }

    const categoryExists = db.prepare("SELECT name FROM categories WHERE name = ?").get(data.category);
    if (!categoryExists) {
      return res.status(400).json({ error: `Unknown category: ${data.category}` });
    }

    const canonicalSubcategory = findCanonicalSubcategory(data.category, data.subcategory);
    if (!canonicalSubcategory) {
      return res.status(400).json({
        error: `Subcategory '${data.subcategory}' does not belong to category '${data.category}'`
      });
    }

    const id = `ITM-${randomUUID().slice(0, 8).toUpperCase()}`;
    const packDimension = data.packDimension || data.pack || null;

    const createdRow = db.transaction(() => {
      db.prepare(`
        INSERT INTO inventory_items (
          id, description, category, subcategory, quantity, unit, location,
          pack_dimension, status, image, notes, entered_at, created_by
        )
        VALUES (
          @id, @description, @category, @subcategory, @quantity, @unit, @location,
          @packDimension, 'pending', @image, @notes, @enteredAt, @createdBy
        )
      `).run({
        id,
        description: data.description,
        category: data.category,
        subcategory: canonicalSubcategory,
        quantity: round2(data.quantity),
        unit: data.unit,
        location: data.location,
        packDimension,
        image: data.image || null,
        notes: data.notes || null,
        enteredAt: data.enteredAt,
        createdBy: req.user.id
      });

      db.prepare(`
        INSERT INTO stock_movements (id, item_id, quantity_delta, reason, reference_id, created_by)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(randomUUID(), id, round2(data.quantity), "initial intake", id, req.user.id);

      return db
        .prepare(`
          SELECT i.*, u.full_name AS created_by_name
          FROM inventory_items i
          LEFT JOIN users u ON u.id = i.created_by
          WHERE i.id = ?
        `)
        .get(id);
    })();

    res.status(201).json(mapItem(createdRow));
  } catch (err) {
    next(err);
  }
});

app.post("/api/items/:id/adjustments", requireAuth, (req, res, next) => {
  try {
    const parsed = adjustmentSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid stock adjustment", details: parsed.error.flatten() });
    }

    const item = db.prepare("SELECT * FROM inventory_items WHERE id = ?").get(req.params.id);
    if (!item) return res.status(404).json({ error: "Item not found" });
    if (!canAccessCategory(req.user, item.category)) {
      return res.status(403).json({ error: "Access denied for this item's category" });
    }

    const payload = parsed.data;
    const currentQty = Number(item.quantity);
    const delta =
      payload.quantityDelta !== undefined
        ? round2(payload.quantityDelta)
        : round2(Number(payload.newQuantity) - currentQty);

    if (delta === 0) {
      return res.status(400).json({ error: "Adjustment quantity change must be non-zero" });
    }

    const nextQty = round2(currentQty + delta);
    if (nextQty < 0) {
      return res.status(400).json({ error: "Stock adjustment cannot reduce quantity below zero" });
    }

    const movementId = randomUUID();
    const result = db.transaction(() => {
      db.prepare("UPDATE inventory_items SET quantity = ?, updated_at = datetime('now') WHERE id = ?").run(
        nextQty,
        item.id
      );
      db.prepare(`
        INSERT INTO stock_movements (id, item_id, quantity_delta, reason, reference_id, created_by)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(movementId, item.id, delta, payload.reason, payload.referenceId || null, req.user.id);

      const updatedItem = db
        .prepare(`
          SELECT i.*, u.full_name AS created_by_name
          FROM inventory_items i
          LEFT JOIN users u ON u.id = i.created_by
          WHERE i.id = ?
        `)
        .get(item.id);
      const movement = db.prepare("SELECT * FROM stock_movements WHERE id = ?").get(movementId);
      return { updatedItem, movement };
    })();

    res.status(201).json({
      item: mapItem(result.updatedItem),
      movement: mapMovement(result.movement)
    });
  } catch (err) {
    next(err);
  }
});

app.post("/api/items/:id/reconciliation", requireAuth, (req, res, next) => {
  try {
    const parsed = reconciliationSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid reconciliation", details: parsed.error.flatten() });
    }

    const item = db.prepare("SELECT id, category, quantity, unit FROM inventory_items WHERE id = ?").get(req.params.id);
    if (!item) return res.status(404).json({ error: "Item not found" });
    if (!canAccessCategory(req.user, item.category)) {
      return res.status(403).json({ error: "Access denied for this item's category" });
    }

    const existingInvoice = db
      .prepare("SELECT id FROM purchase_invoices WHERE item_id = ?")
      .get(item.id);
    if (existingInvoice) {
      return res.status(409).json({
        error: "An invoice already exists for this item. Use PUT to update reconciliation."
      });
    }

    const payload = parsed.data;
    const calc = computeAndValidateReconciliation(item, payload);
    if (calc.error) {
      return res.status(400).json({ error: calc.error });
    }

    const invoiceId = `INV-${randomUUID().slice(0, 8).toUpperCase()}`;

    db.transaction(() => {
      db.prepare(`
        INSERT INTO purchase_invoices (
          id, item_id, invoice_number, invoice_date, supplier, purchase_method,
          subtotal, discount, tax_amount, other_charges, total_amount,
          unit_price, verified_quantity, notes, created_by, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
      `).run(
        invoiceId,
        item.id,
        payload.invoiceNumber,
        payload.invoiceDate,
        payload.supplier,
        payload.purchaseMethod,
        calc.subtotal,
        calc.discount,
        calc.taxAmount,
        calc.otherCharges,
        calc.totalAmount,
        calc.unitPrice,
        calc.verifiedQuantity,
        payload.notes || null,
        req.user.id
      );

      const insertPayment = db.prepare(`
        INSERT INTO payments (id, invoice_id, payment_date, payment_method, payment_source, amount, transaction_reference)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      for (const entry of payload.payments) {
        insertPayment.run(
          randomUUID(),
          invoiceId,
          entry.paymentDate,
          entry.paymentMethod,
          entry.paymentSource,
          round2(entry.amount),
          entry.transactionReference || null
        );
      }

      const qtyDelta = round2(calc.verifiedQuantity - Number(item.quantity));
      if (Math.abs(qtyDelta) > 0.0001) {
        db.prepare(`
          INSERT INTO stock_movements (id, item_id, quantity_delta, reason, reference_id, created_by)
          VALUES (?, ?, ?, ?, ?, ?)
        `).run(
          randomUUID(),
          item.id,
          qtyDelta,
          "reconciliation physical count adjustment",
          invoiceId,
          req.user.id
        );
      }

      db.prepare(
        "UPDATE inventory_items SET quantity = ?, status = ?, updated_at = datetime('now') WHERE id = ?"
      ).run(calc.verifiedQuantity, payload.status, item.id);
    })();

    res.status(201).json({
      itemId: item.id,
      invoiceId,
      status: payload.status,
      subtotal: calc.subtotal,
      discount: calc.discount,
      taxAmount: calc.taxAmount,
      otherCharges: calc.otherCharges,
      totalAmount: calc.totalAmount,
      totalPaid: calc.totalPaid,
      outstandingBalance: calc.outstandingBalance,
      verifiedQuantity: calc.verifiedQuantity
    });
  } catch (err) {
    if (err?.message?.includes("UNIQUE constraint failed: purchase_invoices.invoice_number")) {
      return res.status(409).json({
        error: "Duplicate invoice number: an invoice with this number already exists"
      });
    }
    next(err);
  }
});

function handleUpdateReconciliation(req, res, next) {
  try {
    const parsed = reconciliationSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid reconciliation", details: parsed.error.flatten() });
    }

    const item = db.prepare("SELECT id, category, quantity, unit FROM inventory_items WHERE id = ?").get(req.params.id);
    if (!item) return res.status(404).json({ error: "Item not found" });
    if (!canAccessCategory(req.user, item.category)) {
      return res.status(403).json({ error: "Access denied for this item's category" });
    }

    const existingInvoice = db
      .prepare("SELECT * FROM purchase_invoices WHERE item_id = ? ORDER BY created_at DESC LIMIT 1")
      .get(item.id);
    if (!existingInvoice) {
      return res.status(404).json({ error: "No existing invoice found for this item. Use POST to create one." });
    }

    const payload = parsed.data;
    const calc = computeAndValidateReconciliation(item, payload);
    if (calc.error) {
      return res.status(400).json({ error: calc.error });
    }

    db.transaction(() => {
      db.prepare(`
        UPDATE purchase_invoices
        SET invoice_number = ?, invoice_date = ?, supplier = ?, purchase_method = ?,
            subtotal = ?, discount = ?, tax_amount = ?, other_charges = ?, total_amount = ?,
            unit_price = ?, verified_quantity = ?, notes = ?, updated_at = datetime('now')
        WHERE id = ?
      `).run(
        payload.invoiceNumber,
        payload.invoiceDate,
        payload.supplier,
        payload.purchaseMethod,
        calc.subtotal,
        calc.discount,
        calc.taxAmount,
        calc.otherCharges,
        calc.totalAmount,
        calc.unitPrice,
        calc.verifiedQuantity,
        payload.notes || null,
        existingInvoice.id
      );

      db.prepare("DELETE FROM payments WHERE invoice_id = ?").run(existingInvoice.id);
      const insertPayment = db.prepare(`
        INSERT INTO payments (id, invoice_id, payment_date, payment_method, payment_source, amount, transaction_reference)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      for (const entry of payload.payments) {
        insertPayment.run(
          randomUUID(),
          existingInvoice.id,
          entry.paymentDate,
          entry.paymentMethod,
          entry.paymentSource,
          round2(entry.amount),
          entry.transactionReference || null
        );
      }

      const qtyDelta = round2(calc.verifiedQuantity - Number(item.quantity));
      if (Math.abs(qtyDelta) > 0.0001) {
        db.prepare(`
          INSERT INTO stock_movements (id, item_id, quantity_delta, reason, reference_id, created_by)
          VALUES (?, ?, ?, ?, ?, ?)
        `).run(
          randomUUID(),
          item.id,
          qtyDelta,
          "reconciliation physical count adjustment",
          existingInvoice.id,
          req.user.id
        );
      }

      db.prepare(
        "UPDATE inventory_items SET quantity = ?, status = ?, updated_at = datetime('now') WHERE id = ?"
      ).run(calc.verifiedQuantity, payload.status, item.id);
    })();

    res.json({
      itemId: item.id,
      invoiceId: existingInvoice.id,
      status: payload.status,
      subtotal: calc.subtotal,
      discount: calc.discount,
      taxAmount: calc.taxAmount,
      otherCharges: calc.otherCharges,
      totalAmount: calc.totalAmount,
      totalPaid: calc.totalPaid,
      outstandingBalance: calc.outstandingBalance,
      verifiedQuantity: calc.verifiedQuantity
    });
  } catch (err) {
    if (err?.message?.includes("UNIQUE constraint failed: purchase_invoices.invoice_number")) {
      return res.status(409).json({
        error: "Duplicate invoice number: an invoice with this number already exists"
      });
    }
    next(err);
  }
}

app.put("/api/items/:id/reconciliation", requireAuth, handleUpdateReconciliation);
app.patch("/api/items/:id/reconciliation", requireAuth, handleUpdateReconciliation);

// Serve static frontend assets
const staticDir = existsSync(webDistPath) ? webDistPath : webSrcPath;
app.use(express.static(staticDir));

app.get("*", (req, res, next) => {
  if (req.path.startsWith("/api") || req.path === "/health") return next();
  const indexFile = existsSync(resolve(staticDir, "index.html"))
    ? resolve(staticDir, "index.html")
    : resolve(webSrcPath, "index.html");
  res.sendFile(indexFile);
});

app.use((error, _req, res, _next) => {
  console.error(error);
  res.status(500).json({ error: "Internal server error" });
});

app.listen(port, host, () => {
  console.log(`Stockwise listening on http://${host}:${port}`);
});
