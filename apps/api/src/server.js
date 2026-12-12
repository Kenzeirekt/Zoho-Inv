import cors from "cors";
import express from "express";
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
import { AppError, ConflictError, ForbiddenError, NotFoundError, ValidationError } from "./errors.js";
import {
  getRequestCatalystApp,
  repositories,
  runWithRequestContext
} from "./repositories/index.js";
import { createInventoryService } from "./services/inventoryService.js";
import { createPurchasingService } from "./services/purchasingService.js";
import { MOVEMENT_TYPES, createStockMovementService } from "./services/stockMovementService.js";
import { createSupplierService } from "./services/supplierService.js";
import { createMediaStorage } from "./storage/mediaStorage.js";
import { hashPassword, verifyPassword } from "./utils/crypto.js";
import { runIdempotent } from "./utils/idempotency.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const webDistPath = resolve(__dirname, "../../web/dist");
const webSrcPath = resolve(__dirname, "../../web");

const mediaStorage = createMediaStorage({
  getCatalystApp: getRequestCatalystApp
});
const stockMovementService = createStockMovementService(repositories);
const supplierService = createSupplierService(repositories);
const inventoryService = createInventoryService(repositories, stockMovementService, mediaStorage);
const purchasingService = createPurchasingService(repositories, supplierService, stockMovementService);

const app = express();
const port = Number(process.env.X_ZOHO_CATALYST_LISTEN_PORT || process.env.PORT || 3000);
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
  if (/^https:\/\/[a-z0-9.-]+\.(zoho\.com|catalystappsail\.com|onslate\.in)$/i.test(origin)) return true;
  return false;
}

app.use(
  cors({
    origin: (origin, callback) => {
      if (isOriginAllowed(origin)) return callback(null, true);
      return callback(null, false);
    },
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "Idempotency-Key"]
  })
);
app.use(express.json({ limit: "15mb" }));

// Bind per-request AsyncLocalStorage context so Catalyst AppSail SDK can access incoming req headers
app.use((req, _res, next) => {
  runWithRequestContext(req, next);
});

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
  return (
    /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(value) ||
    /^https:\/\//i.test(value) ||
    /^stratus:\/\//i.test(value)
  );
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
    message: "Image must be a valid base64 image data URL (max 5MB), Stratus key, or HTTPS URL"
  }),
  notes: z.string().trim().max(1000).optional().nullable()
});

const itemMetadataUpdateSchema = z.object({
  description: z.string().trim().min(1).max(300).optional(),
  category: z.string().trim().min(1).max(80).optional(),
  subcategory: z.string().trim().min(1).max(100).optional(),
  unit: z.string().trim().min(1).max(30).optional(),
  location: z.string().trim().min(1).max(100).optional(),
  packDimension: z.string().trim().max(120).optional().nullable(),
  pack: z.string().trim().max(120).optional().nullable(),
  image: z.string().optional().nullable().refine(isSafeImageValue, {
    message: "Image must be a valid base64 image data URL (max 5MB), Stratus key, or HTTPS URL"
  }),
  notes: z.string().trim().max(1000).optional().nullable()
});

const movementTypeEnum = z.enum(Object.values(MOVEMENT_TYPES));

const adjustmentSchema = z.object({
  movementType: movementTypeEnum.optional(),
  quantity: z.number().finite().positive().optional(),
  quantityDelta: z.number().finite().refine((v) => v !== 0, {
    message: "quantityDelta must be non-zero"
  }).optional(),
  newQuantity: z.number().finite().nonnegative().optional(),
  sourceLocation: z.string().trim().max(100).optional().nullable(),
  destinationLocation: z.string().trim().max(100).optional().nullable(),
  destinationItemId: z.string().trim().min(1).max(80).optional().nullable(),
  reason: z.string().trim().min(2).max(200),
  referenceType: z.string().trim().max(60).optional().nullable(),
  referenceId: z.string().trim().max(100).optional().nullable(),
  idempotencyKey: z.string().trim().max(128).optional()
}).refine(
  (val) =>
    (val.movementType !== undefined && val.quantity !== undefined) ||
    val.quantityDelta !== undefined ||
    val.newQuantity !== undefined,
  {
    message: "Provide quantityDelta, newQuantity, or movementType with quantity"
  }
);

const transferSchema = z.object({
  destinationLocation: z.string().trim().min(1).max(100).optional().nullable(),
  destinationItemId: z.string().trim().min(1).max(80).optional().nullable(),
  quantity: z.number().finite().positive(),
  reason: z.string().trim().min(2).max(200),
  referenceId: z.string().trim().max(100).optional().nullable(),
  idempotencyKey: z.string().trim().max(128).optional()
}).refine((val) => Boolean(val.destinationLocation || val.destinationItemId), {
  message: "Either destinationLocation or destinationItemId is required"
});

const reverseMovementSchema = z.object({
  reason: z.string().trim().min(2).max(200).optional(),
  idempotencyKey: z.string().trim().max(128).optional()
});

const optionalEmailSchema = z
  .union([z.string().trim().email().max(120), z.literal(""), z.null()])
  .optional()
  .transform((val) => (val === "" ? null : val));

const supplierCreateSchema = z.object({
  name: z.string().trim().min(1).max(160),
  contactPerson: z.string().trim().max(120).optional().nullable(),
  phone: z.string().trim().max(40).optional().nullable(),
  email: optionalEmailSchema,
  address: z.string().trim().max(300).optional().nullable(),
  taxId: z.string().trim().max(60).optional().nullable(),
  notes: z.string().trim().max(1000).optional().nullable(),
  isActive: z.boolean().optional()
});

const supplierUpdateSchema = supplierCreateSchema.partial();

const paymentEntrySchema = z.object({
  paymentDate: z.string().date(),
  paymentMethod: z.string().trim().min(1).max(40),
  paymentSource: z.string().trim().min(1).max(100),
  amount: z.number().finite().positive(),
  transactionReference: z.string().trim().max(120).optional().nullable()
});

const invoiceLineSchema = z.object({
  id: z.string().trim().min(1).max(80).optional(),
  inventoryItemId: z.string().trim().min(1).max(80),
  description: z.string().trim().min(1).max(300).optional(),
  invoicedQuantity: z.number().finite().positive(),
  unit: z.string().trim().min(1).max(30).optional(),
  unitPrice: z.number().finite().nonnegative(),
  discount: z.number().finite().nonnegative().default(0),
  taxAmount: z.number().finite().nonnegative().default(0),
  lineTotal: z.number().finite().nonnegative().optional(),
  receivedQuantity: z.number().finite().nonnegative().optional().nullable(),
  verificationStatus: z.enum(["pending", "verified", "discrepancy", "rejected"]).optional(),
  receiveIntoStock: z.boolean().optional()
});

const createInvoiceSchema = z.object({
  invoiceNumber: z.string().trim().min(1).max(80),
  invoiceDate: z.string().date(),
  supplierId: z.string().trim().min(1).max(80).optional(),
  supplier: z.string().trim().min(1).max(160).optional(),
  purchaseMethod: z.string().trim().min(1).max(40),
  subtotal: z.number().finite().nonnegative().optional(),
  discount: z.number().finite().nonnegative().default(0),
  taxAmount: z.number().finite().nonnegative().default(0),
  otherCharges: z.number().finite().nonnegative().default(0),
  totalAmount: z.number().finite().nonnegative().optional(),
  status: z.enum(["draft", "pending", "partially_paid", "paid", "reconciled"]).optional(),
  notes: z.string().trim().max(1000).optional().nullable(),
  receiveIntoStock: z.boolean().optional(),
  lines: z.array(invoiceLineSchema).min(1).max(200),
  payments: z.array(paymentEntrySchema).max(50).default([])
}).refine((val) => Boolean(val.supplierId || val.supplier), {
  message: "Either supplierId or supplier name is required"
});

const updateInvoiceSchema = z.object({
  invoiceNumber: z.string().trim().min(1).max(80).optional(),
  invoiceDate: z.string().date().optional(),
  supplierId: z.string().trim().min(1).max(80).optional(),
  supplier: z.string().trim().min(1).max(160).optional(),
  purchaseMethod: z.string().trim().min(1).max(40).optional(),
  subtotal: z.number().finite().nonnegative().optional(),
  discount: z.number().finite().nonnegative().optional(),
  taxAmount: z.number().finite().nonnegative().optional(),
  otherCharges: z.number().finite().nonnegative().optional(),
  totalAmount: z.number().finite().nonnegative().optional(),
  status: z.enum(["draft", "pending", "partially_paid", "paid", "reconciled"]).optional(),
  notes: z.string().trim().max(1000).optional().nullable(),
  lines: z.array(invoiceLineSchema).min(1).max(200).optional(),
  payments: z.array(paymentEntrySchema).max(50).optional()
});

const reconciliationSchema = z.object({
  invoiceNumber: z.string().trim().min(1).max(80),
  invoiceDate: z.string().date(),
  supplierId: z.string().trim().min(1).max(80).optional(),
  supplier: z.string().trim().min(1).max(160),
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

// Health & Status (Public)
app.get("/health", async (_req, res) => {
  try {
    const status = await repositories.health.ping();
    res.json({ ok: true, database: status.adapter || process.env.REPOSITORY_ADAPTER || "sqlite" });
  } catch (err) {
    res.status(err instanceof AppError ? err.statusCode : 500).json({
      ok: false,
      error: err.message || "Database unavailable"
    });
  }
});

app.get("/api/mobile-status", (_req, res) => {
  const activeAdapter = process.env.REPOSITORY_ADAPTER || "sqlite";
  res.json({
    appId: "com.stockwise.inventory",
    appName: "Stockwise",
    framework: "Capacitor 7.0.0",
    targetPlatform: "Android (API 34/21)",
    webDir: "../apps/web/dist",
    webDistReady: existsSync(webDistPath),
    aiConfigured: Boolean((process.env.GEMINI_API_KEY || "").trim()),
    databaseEngine: activeAdapter === "sqlite" ? "SQLite" : "CatalystDataStore",
    mediaStorageAdapter: mediaStorage.adapter,
    authMode: "BearerSession",
    status: "healthy",
    timestamp: new Date().toISOString()
  });
});

// Authentication & User Routes
app.get("/api/auth/status", async (_req, res, next) => {
  try {
    const count = await repositories.users.count();
    res.json({
      setupRequired: count === 0,
      hasUsers: count > 0
    });
  } catch (err) {
    next(err);
  }
});

app.post("/api/auth/setup", async (req, res, next) => {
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
    const userRow = await repositories.transactionManager.runInTransaction(async () => {
      const count = await repositories.users.count();
      if (count > 0) {
        throw new ConflictError("Initial manager account already exists. Please sign in.");
      }

      return repositories.users.create({
        id: "usr_manager",
        username: data.username,
        email: data.email,
        fullName: data.fullName,
        role: "manager",
        assignedCategory: null,
        passwordHash: hashPassword(data.password)
      });
    });

    const session = await createSession(userRow.id);
    res.status(201).json({
      token: session.token,
      expiresAt: session.expiresAt,
      user: sanitizeUser(userRow)
    });
  } catch (err) {
    next(err);
  }
});

app.post("/api/auth/login", async (req, res, next) => {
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

    const userRow = await repositories.users.findByIdentifier(loginId);

    if (!userRow || !verifyPassword(password, userRow.password_hash)) {
      return res.status(401).json({ error: "Invalid username/email or password" });
    }

    if (!userRow.is_active) {
      return res.status(403).json({ error: "Account is deactivated" });
    }

    const session = await createSession(userRow.id);
    res.json({
      token: session.token,
      expiresAt: session.expiresAt,
      user: sanitizeUser(userRow)
    });
  } catch (err) {
    next(err);
  }
});

app.post("/api/auth/logout", requireAuth, async (req, res, next) => {
  try {
    await revokeSession(req.sessionTokenHash);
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

app.get("/api/users", requireAuth, requireRole("manager"), async (_req, res, next) => {
  try {
    const rows = await repositories.users.listAll();
    res.json(rows.map(sanitizeUser));
  } catch (err) {
    next(err);
  }
});

app.post("/api/users", requireAuth, requireRole("manager"), async (req, res, next) => {
  try {
    const parsed = createUserSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid user payload", details: parsed.error.flatten() });
    }

    const data = parsed.data;
    let assignedCategory = null;
    if (data.role === "category_user") {
      if (!data.assignedCategory) {
        throw new ValidationError("assignedCategory is required for category_user accounts");
      }
      if (!(await repositories.categories.exists(data.assignedCategory))) {
        throw new ValidationError(`Unknown category: ${data.assignedCategory}`);
      }
      assignedCategory = data.assignedCategory;
    }

    const id = `usr_${cryptoRandomToken8()}`;
    const created = await repositories.users.create({
      id,
      username: data.username,
      email: data.email,
      fullName: data.fullName,
      role: data.role,
      assignedCategory,
      passwordHash: hashPassword(data.password)
    });

    res.status(201).json({ user: sanitizeUser(created) });
  } catch (err) {
    next(err);
  }
});

function cryptoRandomToken8() {
  return Math.random().toString(16).slice(2, 10) + Date.now().toString(16).slice(-4);
}

// Manager Subcategories API
app.get("/api/subcategories", requireAuth, async (_req, res, next) => {
  try {
    res.json(await repositories.categories.listSubcategoriesMap());
  } catch (err) {
    next(err);
  }
});

app.post("/api/subcategories", requireAuth, requireRole("manager"), async (req, res, next) => {
  try {
    const parsed = subcategorySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid category or subcategory name", details: parsed.error.flatten() });
    }

    const { category, subcategory } = parsed.data;
    const result = await repositories.categories.addSubcategory(category, subcategory);
    res.status(result.alreadyExists ? 200 : 201).json(result);
  } catch (err) {
    next(err);
  }
});

// Suppliers API
app.get("/api/suppliers", requireAuth, async (req, res, next) => {
  try {
    const search = String(req.query.search || "");
    const activeOnly = req.query.activeOnly === "true" || req.query.active === "true";
    res.json(await supplierService.listSuppliers({ search, activeOnly }));
  } catch (err) {
    next(err);
  }
});

app.get("/api/suppliers/:id", requireAuth, async (req, res, next) => {
  try {
    res.json(await supplierService.getSupplierById(req.params.id));
  } catch (err) {
    next(err);
  }
});

app.post("/api/suppliers", requireAuth, async (req, res, next) => {
  try {
    const parsed = supplierCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid supplier payload", details: parsed.error.flatten() });
    }
    const created = await supplierService.createSupplier(parsed.data);
    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
});

async function handleSupplierUpdate(req, res, next) {
  try {
    const parsed = supplierUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid supplier update payload", details: parsed.error.flatten() });
    }
    const updated = await supplierService.updateSupplier(req.params.id, parsed.data);
    res.json(updated);
  } catch (err) {
    next(err);
  }
}

app.put("/api/suppliers/:id", requireAuth, handleSupplierUpdate);
app.patch("/api/suppliers/:id", requireAuth, handleSupplierUpdate);

// Multi-line Purchase Invoices & Payments API
app.get("/api/invoices", requireAuth, async (req, res, next) => {
  try {
    const supplierId = req.query.supplierId ? String(req.query.supplierId) : null;
    const status = req.query.status ? String(req.query.status) : null;
    const search = String(req.query.search || "");
    res.json(await purchasingService.listInvoices({ supplierId, status, search }, req.user));
  } catch (err) {
    next(err);
  }
});

app.get("/api/invoices/:id", requireAuth, async (req, res, next) => {
  try {
    res.json(await purchasingService.getInvoiceDetail(req.params.id, req.user));
  } catch (err) {
    next(err);
  }
});

app.post("/api/invoices", requireAuth, async (req, res, next) => {
  try {
    const parsed = createInvoiceSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid purchase invoice payload", details: parsed.error.flatten() });
    }
    await runIdempotent({
      req,
      res,
      repositories,
      statusCode: 201,
      action: () => purchasingService.createInvoice(parsed.data, req.user)
    });
  } catch (err) {
    next(err);
  }
});

async function handleUpdateInvoice(req, res, next) {
  try {
    const parsed = updateInvoiceSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid purchase invoice update payload", details: parsed.error.flatten() });
    }
    const result = await purchasingService.updateInvoice(req.params.id, parsed.data, req.user);
    res.json(result);
  } catch (err) {
    next(err);
  }
}

app.put("/api/invoices/:id", requireAuth, handleUpdateInvoice);
app.patch("/api/invoices/:id", requireAuth, handleUpdateInvoice);

app.post("/api/invoices/:id/payments", requireAuth, async (req, res, next) => {
  try {
    const parsed = paymentEntrySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid payment payload", details: parsed.error.flatten() });
    }
    await runIdempotent({
      req,
      res,
      repositories,
      statusCode: 201,
      action: () => purchasingService.addPaymentToInvoice(req.params.id, parsed.data, req.user)
    });
  } catch (err) {
    next(err);
  }
});

// AI Voice & Image Endpoints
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
    const subMap = await repositories.categories.listSubcategoriesMap();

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
    const subMap = await repositories.categories.listSubcategoriesMap();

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

// Inventory Routes
app.get("/api/items", requireAuth, async (req, res, next) => {
  try {
    const items = await inventoryService.listItems(
      {
        search: String(req.query.search || ""),
        status: req.query.status ? String(req.query.status) : null,
        category: req.query.category ? String(req.query.category) : null
      },
      req.user
    );
    res.json(items);
  } catch (err) {
    next(err);
  }
});

app.get("/api/items/:id", requireAuth, async (req, res, next) => {
  try {
    res.json(await inventoryService.getItemDetail(req.params.id, req.user));
  } catch (err) {
    next(err);
  }
});

app.post("/api/items", requireAuth, async (req, res, next) => {
  try {
    const parsed = itemSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid item", details: parsed.error.flatten() });
    }

    await runIdempotent({
      req,
      res,
      repositories,
      statusCode: 201,
      action: () => inventoryService.createItem(parsed.data, req.user)
    });
  } catch (err) {
    next(err);
  }
});

app.patch("/api/items/:id", requireAuth, async (req, res, next) => {
  try {
    if (req.body && req.body.quantity !== undefined) {
      throw new ValidationError(
        "Stock quantity cannot be updated directly via item metadata update; record a stock movement instead"
      );
    }

    const parsed = itemMetadataUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid item update", details: parsed.error.flatten() });
    }

    const updated = await inventoryService.updateItemMetadata(req.params.id, parsed.data, req.user);
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

app.get("/api/items/:id/movements", requireAuth, async (req, res, next) => {
  try {
    const detail = await inventoryService.getItemDetail(req.params.id, req.user);
    res.json(detail.movements);
  } catch (err) {
    next(err);
  }
});

app.post("/api/items/:id/adjustments", requireAuth, async (req, res, next) => {
  try {
    const parsed = adjustmentSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid stock adjustment", details: parsed.error.flatten() });
    }

    await runIdempotent({
      req,
      res,
      repositories,
      statusCode: 201,
      action: () => inventoryService.adjustItemStock(req.params.id, parsed.data, req.user)
    });
  } catch (err) {
    next(err);
  }
});

app.post("/api/items/:id/transfer", requireAuth, async (req, res, next) => {
  try {
    const parsed = transferSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid stock transfer", details: parsed.error.flatten() });
    }

    await runIdempotent({
      req,
      res,
      repositories,
      statusCode: 201,
      action: () => inventoryService.transferItemStock(req.params.id, parsed.data, req.user)
    });
  } catch (err) {
    next(err);
  }
});

app.post("/api/movements/:id/reverse", requireAuth, async (req, res, next) => {
  try {
    const parsed = reverseMovementSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid movement reversal payload", details: parsed.error.flatten() });
    }

    const original = await stockMovementService.getMovementById(req.params.id);
    if (!original) {
      throw new NotFoundError("Stock movement not found");
    }

    const item = await repositories.inventory.findById(original.inventoryItemId);
    if (!item) {
      throw new NotFoundError("Inventory item not found");
    }
    if (!canAccessCategory(req.user, item.category)) {
      throw new ForbiddenError("Access denied for this item's category");
    }

    await runIdempotent({
      req,
      res,
      repositories,
      statusCode: 201,
      action: () =>
        stockMovementService.reverseMovement(req.params.id, {
          reason: parsed.data.reason,
          createdBy: req.user.id
        })
    });
  } catch (err) {
    next(err);
  }
});

// Single-Item Reconciliation Compatibility Routes
app.post("/api/items/:id/reconciliation", requireAuth, async (req, res, next) => {
  try {
    const parsed = reconciliationSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid reconciliation", details: parsed.error.flatten() });
    }

    await runIdempotent({
      req,
      res,
      repositories,
      statusCode: 201,
      action: () =>
        purchasingService.reconcileSingleItem(req.params.id, parsed.data, req.user, {
          isUpdate: false
        })
    });
  } catch (err) {
    next(err);
  }
});

async function handleUpdateReconciliation(req, res, next) {
  try {
    const parsed = reconciliationSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid reconciliation", details: parsed.error.flatten() });
    }

    await runIdempotent({
      req,
      res,
      repositories,
      statusCode: 200,
      action: () =>
        purchasingService.reconcileSingleItem(req.params.id, parsed.data, req.user, {
          isUpdate: true
        })
    });
  } catch (err) {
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
  if (error instanceof AppError) {
    return res.status(error.statusCode).json({
      error: error.message,
      code: error.code,
      ...(error.details ? { details: error.details } : {})
    });
  }
  console.error(error);
  res.status(500).json({ error: "Internal server error" });
});

app.listen(port, host, () => {
  console.log(`Stockwise listening on http://${host}:${port}`);
});
