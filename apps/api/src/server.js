import cors from "cors";
import express from "express";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { GoogleGenAI, Type } from "@google/genai";
import {
  ROLES,
  canAccessCategory,
  createSession,
  isBusinessWideRole,
  requireAuth,
  requireRole,
  revokeSession,
  revokeUserSessions,
  sanitizeUser
} from "./auth.js";
import {
  AppError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  RateLimitError,
  ValidationError
} from "./errors.js";
import {
  getRequestCatalystApp,
  repositories,
  runWithRequestContext
} from "./repositories/index.js";
import { createAuditService } from "./services/auditService.js";
import { createInventoryService } from "./services/inventoryService.js";
import { createPurchasingService } from "./services/purchasingService.js";
import { MOVEMENT_TYPES, createStockMovementService } from "./services/stockMovementService.js";
import { createSupplierService } from "./services/supplierService.js";
import { createMediaStorage } from "./storage/mediaStorage.js";
import { DUMMY_PASSWORD_HASH, hashPassword, verifyPassword } from "./utils/crypto.js";
import { runIdempotent } from "./utils/idempotency.js";
import {
  InMemoryRateLimiterStore,
  createRateLimiter,
  parseRateLimitConfig
} from "./utils/rateLimiter.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const webDistPath = resolve(__dirname, "../../web/dist");
const webSrcPath = resolve(__dirname, "../../web");

const mediaStorage = createMediaStorage({
  getCatalystApp: getRequestCatalystApp
});
const auditService = createAuditService(repositories);
const stockMovementService = createStockMovementService(repositories);
const supplierService = createSupplierService(repositories);
const inventoryService = createInventoryService(repositories, stockMovementService, mediaStorage);
const purchasingService = createPurchasingService(repositories, supplierService, stockMovementService);

const app = express();
const port = Number(process.env.X_ZOHO_CATALYST_LISTEN_PORT || process.env.PORT || 3000);
const host = "0.0.0.0";

app.disable("x-powered-by");
app.set("trust proxy", 1);

function getClientIp(req) {
  const raw = req.ip || req.socket?.remoteAddress || "unknown";
  return String(raw).replace(/^::ffff:/, "") || "unknown";
}

const rateLimitConfig = parseRateLimitConfig(process.env);
const rateLimiterStore = new InMemoryRateLimiterStore();

const authLoginLimiter = createRateLimiter({
  windowMs: rateLimitConfig.authWindowMs,
  max: rateLimitConfig.authMax,
  store: rateLimiterStore
});
const authSetupLimiter = createRateLimiter({
  windowMs: rateLimitConfig.setupWindowMs,
  max: rateLimitConfig.setupMax,
  store: rateLimiterStore
});
const aiLimiter = createRateLimiter({
  windowMs: rateLimitConfig.aiWindowMs,
  max: rateLimitConfig.aiMax,
  store: rateLimiterStore
});
const apiGeneralLimiter = createRateLimiter({
  windowMs: rateLimitConfig.apiWindowMs,
  max: rateLimitConfig.apiMax,
  store: rateLimiterStore
});

app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(self), microphone=(self), geolocation=()");
  if (req.secure) {
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  if (req.path === "/health" || req.path.startsWith("/api")) {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
    res.setHeader("Pragma", "no-cache");
    res.setHeader("Expires", "0");
  } else {
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: https: blob:; media-src 'self' blob: data:; connect-src 'self' https: http://localhost:* http://127.0.0.1:*; base-uri 'self'; form-action 'self'"
    );
  }
  next();
});

const configuredCorsOrigins = (process.env.CORS_ORIGINS || "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

function isOriginAllowed(origin) {
  if (!origin) return true;
  if (configuredCorsOrigins.includes(origin)) return true;
  // Allow the Stockwise Vercel project aliases and per-commit deployment URLs.
  // Keep this scoped to the Stockwise project instead of allowing all *.vercel.app origins.
  if (/^https:\/\/stockwise(?:-[a-z0-9-]+)?-eemon-mukherjees-projects\.vercel\.app$/i.test(origin)) return true;
  if (/^https:\/\/stockwise-ebon\.vercel\.app$/i.test(origin)) return true;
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

// General API rate limiting (excludes /health)
app.use("/api", async (req, _res, next) => {
  try {
    await apiGeneralLimiter.check(`api:${getClientIp(req)}`, "Too many API requests; please slow down");
    next();
  } catch (err) {
    next(err);
  }
});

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
const strongPasswordSchema = z
  .string()
  .min(8, "Password must be at least 8 characters")
  .max(128, "Password must be at most 128 characters")
  .regex(
    /(?=.*[a-z])(?=.*[A-Z])(?=.*[\d\W_])/,
    "Password must include uppercase, lowercase, and at least one number or symbol"
  );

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
  role: z.enum([ROLES.ADMIN, ROLES.MANAGER, ROLES.CATEGORY_USER]),
  assignedCategory: z.string().trim().min(1).max(80).optional().nullable(),
  password: strongPasswordSchema
});

const updateUserSchema = z
  .object({
    fullName: z.string().trim().min(2).max(100).optional(),
    role: z.enum([ROLES.ADMIN, ROLES.MANAGER, ROLES.CATEGORY_USER]).optional(),
    assignedCategory: z.string().trim().min(1).max(80).optional().nullable(),
    isActive: z.boolean().optional(),
    password: strongPasswordSchema.optional()
  })
  .refine((val) => Object.keys(val).length > 0, {
    message: "Provide at least one field to update"
  });

const categorySchema = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(500).optional().nullable()
});
const categoryUpdateSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  description: z.string().trim().max(500).optional().nullable()
}).refine((value) => Object.keys(value).length > 0, {
  message: "Provide at least one field to update"
});
const subcategoryUpdateSchema = z.object({
  name: z.string().trim().min(1).max(100)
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
    /^stratus:\/\//i.test(value) ||
    /^supabase-storage:\/\//i.test(value)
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
  numberOfUnits: z.number().int().positive().default(1),
  packageTypeId: z.number().int().positive().optional(),
  enteredAt: z.string().date(),
  createdBy: z.string().trim().min(1).max(100).optional(),
  image: z.string().optional().nullable().refine(isSafeImageValue, {
    message: "Image must be a valid base64 image data URL (max 5MB), Stratus key, or HTTPS URL"
  }),
  notes: z.string().trim().max(1000).optional().nullable()
});

const invoiceIntakeCreateSchema = z.object({
  intakeDate: z.string().date(),
  supplierName: z.string().trim().max(160).optional().nullable(),
  billImage: z.string().min(1).refine(isSafeImageValue, {
    message: "Bill image must be a valid image data URL or supported storage URL"
  })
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

const invoiceIntakeReconcileSchema = z.object({
  supplierName: z.string().trim().max(160).optional().nullable(),
  invoiceNumber: z.string().trim().min(1).max(80),
  invoiceDate: z.string().date(),
  purchaseMethod: z.string().trim().min(1).max(40),
  subtotal: z.number().finite().nonnegative(),
  discount: z.number().finite().nonnegative().default(0),
  taxAmount: z.number().finite().nonnegative().default(0),
  otherCharges: z.number().finite().nonnegative().default(0),
  totalAmount: z.number().finite().nonnegative(),
  payments: z.array(paymentEntrySchema).max(50).default([]),
  notes: z.string().trim().max(1000).optional().nullable()
}).refine((v) => Math.abs(v.totalAmount - (v.subtotal - v.discount + v.taxAmount + v.otherCharges)) <= 0.01, {
  message: "Total amount does not match subtotal, discount, tax and other charges"
}).refine((v) => v.payments.reduce((sum,p)=>sum+Number(p.amount||0),0) <= v.totalAmount + 0.01, {
  message: "Payments cannot exceed the total invoice amount"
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
  reconciliationDate: z.string().date().optional(),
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
  finalizeItems: z.boolean().optional(),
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
  reconciliationDate: z.string().date().optional(),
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
    databaseEngine: ["postgres", "postgresql", "supabase"].includes(activeAdapter) ? "PostgreSQL" : activeAdapter === "sqlite" ? "SQLite" : "CatalystDataStore",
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
    await authSetupLimiter.check(`setup:${getClientIp(req)}`, "Too many setup attempts; please wait before retrying");

    const setupSchema = z.object({
      username: z.string().trim().min(3).max(40).regex(/^[a-zA-Z0-9._-]+$/),
      email: z.string().trim().email().max(120),
      fullName: z.string().trim().min(2).max(100),
      password: strongPasswordSchema
    });

    const parsed = setupSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid setup payload", details: parsed.error.flatten() });
    }

    const data = parsed.data;
    const clientIp = getClientIp(req);
    const userRow = await repositories.transactionManager.runInTransaction(async () => {
      const count = await repositories.users.count();
      if (count > 0) {
        throw new ConflictError("Initial administrator account already exists. Please sign in.");
      }

      const createdUser = await repositories.users.create({
        id: "usr_admin",
        username: data.username,
        email: data.email,
        fullName: data.fullName,
        role: ROLES.ADMIN,
        assignedCategory: null,
        passwordHash: hashPassword(data.password)
      });

      await auditService.recordStrict({
        user: sanitizeUser(createdUser),
        operationType: "AUTH_SETUP",
        entityType: "user",
        entityId: createdUser.id,
        newValue: sanitizeUser(createdUser),
        ipAddress: clientIp
      });

      return createdUser;
    });

    const user = sanitizeUser(userRow);
    const session = await createSession(userRow.id);

    res.status(201).json({
      token: session.token,
      expiresAt: session.expiresAt,
      user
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

    const clientIp = getClientIp(req);
    const normalizedLoginId = loginId.toLowerCase();
    await authLoginLimiter.check(
      `ip:${clientIp}`,
      "Too many failed login attempts from this network. Please wait before trying again."
    );
    await authLoginLimiter.check(
      `id:${normalizedLoginId}`,
      "Too many login attempts for this account. Please wait before trying again."
    );

    const userRow = await repositories.users.findByIdentifier(loginId);
    const passwordMatches = verifyPassword(
      password,
      userRow ? userRow.password_hash : DUMMY_PASSWORD_HASH
    );

    if (!userRow || !passwordMatches || !userRow.is_active) {
      await auditService.recordBestEffort({
        user: userRow ? sanitizeUser(userRow) : { id: null, username: loginId, role: null },
        operationType: "AUTH_LOGIN_FAILURE",
        entityType: "session",
        entityId: userRow?.id || null,
        status: "failure",
        errorMessage: !userRow
          ? "Unknown identifier"
          : !passwordMatches
            ? "Invalid password"
            : "Deactivated account login attempt",
        ipAddress: clientIp
      });
      return res.status(401).json({ error: "Invalid username/email or password" });
    }

    await authLoginLimiter.reset(`id:${normalizedLoginId}`);
    const user = sanitizeUser(userRow);
    const session = await createSession(userRow.id);
    await auditService.recordBestEffort({
      user,
      operationType: "AUTH_LOGIN_SUCCESS",
      entityType: "session",
      entityId: user.id,
      ipAddress: clientIp
    });

    res.json({
      token: session.token,
      expiresAt: session.expiresAt,
      user
    });
  } catch (err) {
    next(err);
  }
});

app.post("/api/auth/logout", requireAuth, async (req, res, next) => {
  try {
    await revokeSession(req.sessionTokenHash);
    await auditService.recordBestEffort({
      user: req.user,
      operationType: "AUTH_LOGOUT",
      entityType: "session",
      entityId: req.user.id,
      ipAddress: getClientIp(req)
    });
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

app.get("/api/users", requireAuth, requireRole(ROLES.ADMIN), async (_req, res, next) => {
  try {
    const rows = await repositories.users.listAll();
    res.json(rows.map(sanitizeUser));
  } catch (err) {
    next(err);
  }
});

app.post("/api/users", requireAuth, requireRole(ROLES.ADMIN), async (req, res, next) => {
  try {
    const parsed = createUserSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid user payload", details: parsed.error.flatten() });
    }

    const data = parsed.data;
    const clientIp = getClientIp(req);
    const sanitized = await repositories.transactionManager.runInTransaction(async () => {
      let assignedCategory = null;
      if (data.role === ROLES.CATEGORY_USER) {
        if (!data.assignedCategory) {
          throw new ValidationError("assignedCategory is required for category_user accounts");
        }
        if (!(await repositories.categories.exists(data.assignedCategory))) {
          throw new ValidationError(`Unknown category: ${data.assignedCategory}`);
        }
        assignedCategory = data.assignedCategory;
      }

      const id = `usr_${randomUUID().slice(0, 12)}`;
      const created = await repositories.users.create({
        id,
        username: data.username,
        email: data.email,
        fullName: data.fullName,
        role: data.role,
        assignedCategory,
        passwordHash: hashPassword(data.password)
      });

      const cleanUser = sanitizeUser(created);
      await auditService.recordStrict({
        user: req.user,
        operationType: "USER_CREATE",
        entityType: "user",
        entityId: cleanUser.id,
        category: cleanUser.assignedCategory,
        newValue: cleanUser,
        ipAddress: clientIp
      });
      return cleanUser;
    });

    res.status(201).json({ user: sanitized });
  } catch (err) {
    next(err);
  }
});

app.patch("/api/users/:id", requireAuth, requireRole(ROLES.ADMIN), async (req, res, next) => {
  try {
    const parsed = updateUserSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid user update payload", details: parsed.error.flatten() });
    }

    const data = parsed.data;
    const clientIp = getClientIp(req);

    const updatedUser = await repositories.transactionManager.runInTransaction(async () => {
      const existing = await repositories.users.findById(req.params.id);
      if (!existing) {
        throw new NotFoundError("User not found");
      }

      const nextRole = data.role ?? existing.role;
      const nextIsActive = data.isActive !== undefined ? data.isActive : Boolean(existing.is_active);

      let nextAssignedCategory =
        data.assignedCategory !== undefined ? data.assignedCategory : existing.assigned_category;
      if (nextRole === ROLES.CATEGORY_USER) {
        if (!nextAssignedCategory) {
          throw new ValidationError("assignedCategory is required for category_user accounts");
        }
        if (!(await repositories.categories.exists(nextAssignedCategory))) {
          throw new ValidationError(`Unknown category: ${nextAssignedCategory}`);
        }
      } else {
        nextAssignedCategory = null;
      }

      if (
        existing.role === ROLES.ADMIN &&
        Boolean(existing.is_active) &&
        (nextRole !== ROLES.ADMIN || !nextIsActive)
      ) {
        const activeAdminCount = await repositories.users.countByRole(ROLES.ADMIN, { activeOnly: true });
        if (activeAdminCount <= 1) {
          throw new ConflictError("Cannot demote or deactivate the last active admin account");
        }
      }

      const updateFields = {};
      if (data.fullName !== undefined) updateFields.fullName = data.fullName;
      if (data.role !== undefined) updateFields.role = nextRole;
      if (data.role !== undefined || data.assignedCategory !== undefined) {
        updateFields.assignedCategory = nextAssignedCategory;
      }
      if (data.isActive !== undefined) updateFields.isActive = nextIsActive;
      if (data.password !== undefined) updateFields.passwordHash = hashPassword(data.password);

      const updatedRow = await repositories.users.update(req.params.id, updateFields);
      if (!updatedRow) {
        throw new NotFoundError("User not found");
      }

      const shouldRevokeSessions =
        data.role !== undefined ||
        data.assignedCategory !== undefined ||
        data.isActive !== undefined ||
        data.password !== undefined;

      if (shouldRevokeSessions) {
        await revokeUserSessions(req.params.id);
      }

      const previousUser = sanitizeUser(existing);
      const cleanUpdatedUser = sanitizeUser(updatedRow);
      await auditService.recordStrict({
        user: req.user,
        operationType: "USER_UPDATE",
        entityType: "user",
        entityId: cleanUpdatedUser.id,
        category: cleanUpdatedUser.assignedCategory,
        previousValue: previousUser,
        newValue: {
          ...cleanUpdatedUser,
          passwordReset: Boolean(data.password),
          sessionsRevoked: shouldRevokeSessions
        },
        ipAddress: clientIp
      });

      return cleanUpdatedUser;
    });

    res.json({ user: updatedUser });
  } catch (err) {
    next(err);
  }
});

// Category master data and admin-only CRUD
app.get("/api/categories", requireAuth, async (_req, res, next) => {
  try {
    res.json(await repositories.categories.listCategories());
  } catch (err) {
    next(err);
  }
});

app.post("/api/categories", requireAuth, requireRole(ROLES.ADMIN), async (req, res, next) => {
  try {
    const parsed = categorySchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "Invalid category payload", details: parsed.error.flatten() });
    const clientIp = getClientIp(req);
    const created = await repositories.transactionManager.runInTransaction(async () => {
      const saved = await repositories.categories.createCategory(parsed.data);
      await auditService.recordStrict({
        user: req.user, operationType: "CATEGORY_CREATE", entityType: "category",
        entityId: String(saved.id), category: saved.name, newValue: saved, ipAddress: clientIp
      });
      return saved;
    });
    res.status(201).json(created);
  } catch (err) { next(err); }
});

app.patch("/api/categories/:id", requireAuth, requireRole(ROLES.ADMIN), async (req, res, next) => {
  try {
    const parsed = categoryUpdateSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "Invalid category update payload", details: parsed.error.flatten() });
    const clientIp = getClientIp(req);
    const updated = await repositories.transactionManager.runInTransaction(async () => {
      const previous = (await repositories.categories.listCategories()).find((row) => String(row.id) === String(req.params.id));
      if (!previous) throw new NotFoundError("Category not found");
      const saved = await repositories.categories.updateCategory(req.params.id, parsed.data);
      await auditService.recordStrict({
        user: req.user, operationType: "CATEGORY_UPDATE", entityType: "category",
        entityId: String(saved.id), category: saved.name, previousValue: previous,
        newValue: saved, ipAddress: clientIp
      });
      return saved;
    });
    res.json(updated);
  } catch (err) { next(err); }
});

app.delete("/api/categories/:id", requireAuth, requireRole(ROLES.ADMIN), async (req, res, next) => {
  try {
    const clientIp = getClientIp(req);
    const deleted = await repositories.transactionManager.runInTransaction(async () => {
      const previous = (await repositories.categories.listCategories()).find((row) => String(row.id) === String(req.params.id));
      if (!previous) throw new NotFoundError("Category not found");
      const saved = await repositories.categories.deleteCategory(req.params.id);
      await auditService.recordStrict({
        user: req.user, operationType: "CATEGORY_DELETE", entityType: "category",
        entityId: String(req.params.id), category: previous.name, previousValue: previous,
        ipAddress: clientIp
      });
      return saved;
    });
    res.json({ deleted: true, category: deleted });
  } catch (err) { next(err); }
});

app.patch("/api/subcategories/:id", requireAuth, requireRole(ROLES.ADMIN), async (req, res, next) => {
  try {
    const parsed = subcategoryUpdateSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "Invalid subcategory update payload", details: parsed.error.flatten() });
    const clientIp = getClientIp(req);
    const updated = await repositories.transactionManager.runInTransaction(async () => {
      const previous = (await repositories.categories.listCategories())
        .flatMap((category) => category.subcategories.map((subcategory) => ({ ...subcategory, category: category.name })))
        .find((row) => String(row.id) === String(req.params.id));
      if (!previous) throw new NotFoundError("Subcategory not found");
      const saved = await repositories.categories.updateSubcategory(req.params.id, parsed.data);
      await auditService.recordStrict({
        user: req.user, operationType: "SUBCATEGORY_UPDATE", entityType: "subcategory",
        entityId: String(saved.id), category: saved.category, previousValue: previous,
        newValue: saved, ipAddress: clientIp
      });
      return saved;
    });
    res.json(updated);
  } catch (err) { next(err); }
});

app.delete("/api/subcategories/:id", requireAuth, requireRole(ROLES.ADMIN), async (req, res, next) => {
  try {
    const clientIp = getClientIp(req);
    const deleted = await repositories.transactionManager.runInTransaction(async () => {
      const previous = (await repositories.categories.listCategories())
        .flatMap((category) => category.subcategories.map((subcategory) => ({ ...subcategory, category: category.name })))
        .find((row) => String(row.id) === String(req.params.id));
      if (!previous) throw new NotFoundError("Subcategory not found");
      const saved = await repositories.categories.deleteSubcategory(req.params.id);
      await auditService.recordStrict({
        user: req.user, operationType: "SUBCATEGORY_DELETE", entityType: "subcategory",
        entityId: String(req.params.id), category: previous.category,
        previousValue: previous, ipAddress: clientIp
      });
      return saved;
    });
    res.json({ deleted: true, subcategory: deleted });
  } catch (err) { next(err); }
});

// Admin-only subcategory creation. Listing remains available to authenticated roles.
app.get("/api/subcategories", requireAuth, async (_req, res, next) => {
  try {
    res.json(await repositories.categories.listSubcategoriesMap());
  } catch (err) {
    next(err);
  }
});

app.post("/api/subcategories", requireAuth, requireRole(ROLES.ADMIN, ROLES.MANAGER), async (req, res, next) => {
  try {
    const parsed = subcategorySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid category or subcategory name", details: parsed.error.flatten() });
    }

    const { category, subcategory } = parsed.data;
    const clientIp = getClientIp(req);
    const result = await repositories.transactionManager.runInTransaction(async () => {
      const saved = await repositories.categories.addSubcategory(category, subcategory);
      await auditService.recordStrict({
        user: req.user,
        operationType: "SUBCATEGORY_CREATE",
        entityType: "subcategory",
        entityId: `${saved.category}:${saved.added}`,
        category: saved.category,
        newValue: saved,
        ipAddress: clientIp
      });
      return saved;
    });
    res.status(result.alreadyExists ? 200 : 201).json(result);
  } catch (err) {
    next(err);
  }
});

// Package Type Master Data
app.get("/api/package-types", requireAuth, async (req, res, next) => {
  try { res.json(await repositories.packageTypes.list({ activeOnly: req.query.activeOnly !== "false" })); }
  catch (err) { next(err); }
});
app.post("/api/package-types", requireAuth, requireRole(ROLES.ADMIN), async (req, res, next) => {
  try {
    const name = String(req.body?.name || "").trim();
    if (!name || name.length > 80) throw new ValidationError("Package type name must be between 1 and 80 characters");
    const saved = await repositories.transactionManager.runInTransaction(async () => {
      const row = await repositories.packageTypes.create({ name, createdBy: req.user.id });
      await auditService.recordStrict({ user: req.user, operationType: "PACKAGE_TYPE_CREATE", entityType: "package_type", entityId: String(row.id), newValue: row, ipAddress: getClientIp(req) });
      return row;
    });
    res.status(201).json(saved);
  } catch (err) { next(err); }
});
app.patch("/api/package-types/:id", requireAuth, requireRole(ROLES.ADMIN), async (req, res, next) => {
  try {
    const name = String(req.body?.name || "").trim();
    if (!name || name.length > 80) throw new ValidationError("Package type name must be between 1 and 80 characters");
    const saved = await repositories.transactionManager.runInTransaction(async () => {
      const row = await repositories.packageTypes.update(req.params.id, { name });
      if (!row) throw new NotFoundError("Package type not found");
      await auditService.recordStrict({ user: req.user, operationType: "PACKAGE_TYPE_UPDATE", entityType: "package_type", entityId: String(row.id), newValue: row, ipAddress: getClientIp(req) });
      return row;
    });
    res.json(saved);
  } catch (err) { next(err); }
});
app.delete("/api/package-types/:id", requireAuth, requireRole(ROLES.ADMIN), async (req, res, next) => {
  try {
    const saved = await repositories.transactionManager.runInTransaction(async () => {
      const row = await repositories.packageTypes.deactivate(req.params.id);
      if (!row) throw new NotFoundError("Package type not found");
      await auditService.recordStrict({ user: req.user, operationType: "PACKAGE_TYPE_DEACTIVATE", entityType: "package_type", entityId: String(row.id), newValue: row, ipAddress: getClientIp(req) });
      return row;
    });
    res.json(saved);
  } catch (err) { next(err); }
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

app.post("/api/suppliers", requireAuth, requireRole(ROLES.ADMIN, ROLES.MANAGER), async (req, res, next) => {
  try {
    const parsed = supplierCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid supplier payload", details: parsed.error.flatten() });
    }
    const clientIp = getClientIp(req);
    const created = await repositories.transactionManager.runInTransaction(async () => {
      const saved = await supplierService.createSupplier(parsed.data);
      await auditService.recordStrict({
        user: req.user,
        operationType: "SUPPLIER_CREATE",
        entityType: "supplier",
        entityId: saved.id,
        newValue: saved,
        ipAddress: clientIp
      });
      return saved;
    });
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
    const clientIp = getClientIp(req);
    const updated = await repositories.transactionManager.runInTransaction(async () => {
      const previous = await repositories.suppliers.findById(req.params.id);
      const saved = await supplierService.updateSupplier(req.params.id, parsed.data);
      await auditService.recordStrict({
        user: req.user,
        operationType: "SUPPLIER_UPDATE",
        entityType: "supplier",
        entityId: saved.id,
        previousValue: previous,
        newValue: saved,
        ipAddress: clientIp
      });
      return saved;
    });
    res.json(updated);
  } catch (err) {
    next(err);
  }
}

app.put("/api/suppliers/:id", requireAuth, requireRole(ROLES.ADMIN, ROLES.MANAGER), handleSupplierUpdate);
app.patch("/api/suppliers/:id", requireAuth, requireRole(ROLES.ADMIN, ROLES.MANAGER), handleSupplierUpdate);

// Standalone bill intake queue (separate from item-linked purchase invoices)
app.get("/api/invoice-intakes", requireAuth, async (req,res,next)=>{
  try {
    const rows=await repositories.purchaseInvoices.listInvoiceIntakes({
      status:req.query.status?String(req.query.status):null,
      search:String(req.query.search||"")
    });
    const decorated=await Promise.all(rows.map(async row=>({
      ...row,
      billImageUrl:await mediaStorage.resolveItemImageUrl(row.billImagePath).catch(()=>null)
    })));
    res.json(decorated);
  } catch(err){next(err);}
});

app.get("/api/invoice-intakes/:id", requireAuth, async (req,res,next)=>{
  try {
    const row=await repositories.purchaseInvoices.findInvoiceIntakeById(req.params.id);
    if(!row)throw new NotFoundError("Invoice intake not found");
    row.billImageUrl=await mediaStorage.resolveItemImageUrl(row.billImagePath).catch(()=>null);
    res.json(row);
  } catch(err){next(err);}
});

app.post("/api/invoice-intakes", requireAuth, async (req,res,next)=>{
  try {
    const parsed=invoiceIntakeCreateSchema.safeParse(req.body);
    if(!parsed.success)return res.status(400).json({error:"Invalid invoice intake",details:parsed.error.flatten()});
    await runIdempotent({
      req,res,repositories,statusCode:201,
      action:async()=>{
        const id=`IINT-${randomUUID().slice(0,10).toUpperCase()}`;
        const billImagePath=await mediaStorage.persistInvoiceImage(parsed.data.billImage,id);
        const created=await repositories.purchaseInvoices.createInvoiceIntake({
          id,intakeDate:parsed.data.intakeDate,supplierName:parsed.data.supplierName || null,
          billImagePath,createdBy:req.user.id
        });
        await auditService.recordStrict({user:req.user,operationType:"INVOICE_INTAKE_CREATE",entityType:"invoice_intake",entityId:id,newValue:{...created,billImagePath:"[private storage object]"},ipAddress:getClientIp(req)});
        created.billImageUrl=await mediaStorage.resolveItemImageUrl(created.billImagePath).catch(()=>null);
        return created;
      }
    });
  } catch(err){next(err);}
});

app.put("/api/invoice-intakes/:id/reconcile", requireAuth, requireRole(ROLES.ADMIN,ROLES.MANAGER), async (req,res,next)=>{
  try {
    const parsed=invoiceIntakeReconcileSchema.safeParse(req.body);
    if(!parsed.success)return res.status(400).json({error:"Invalid invoice reconciliation",details:parsed.error.flatten()});
    const d=parsed.data;
    const totalPaid=round2(d.payments.reduce((sum,p)=>sum+Number(p.amount||0),0));
    const totalAmount=round2(d.subtotal-d.discount+d.taxAmount+d.otherCharges);
    if(totalPaid-totalAmount>0.01)throw new ValidationError("Payments cannot exceed invoice total");
    const previous=await repositories.purchaseInvoices.findInvoiceIntakeById(req.params.id);
    if(!previous)throw new NotFoundError("Invoice intake not found");
    const result=await repositories.purchaseInvoices.reconcileInvoiceIntake(req.params.id,{
      ...d,totalAmount,payments:d.payments
    },req.user.id);
    await auditService.recordStrict({user:req.user,operationType:"INVOICE_INTAKE_RECONCILE",entityType:"invoice_intake",entityId:req.params.id,previousValue:previous,newValue:result,ipAddress:getClientIp(req)});
    result.billImageUrl=await mediaStorage.resolveItemImageUrl(result.billImagePath).catch(()=>null);
    res.json(result);
  } catch(err){next(err);}
});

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

app.post("/api/invoices", requireAuth, requireRole(ROLES.ADMIN, ROLES.MANAGER), async (req, res, next) => {
  try {
    const parsed = createInvoiceSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid purchase invoice payload", details: parsed.error.flatten() });
    }
    const clientIp = getClientIp(req);
    await runIdempotent({
      req,
      res,
      repositories,
      statusCode: 201,
      action: async () =>
        repositories.transactionManager.runInTransaction(async () => {
          const createdResult = await purchasingService.createInvoice(parsed.data, req.user);
          await auditService.recordStrict({
            user: req.user,
            operationType: "INVOICE_CREATE",
            entityType: "purchase_invoice",
            entityId: createdResult.invoice.id,
            newValue: {
              invoice: createdResult.invoice,
              lineCount: createdResult.lines.length,
              paymentCount: createdResult.payments.length
            },
            ipAddress: clientIp
          });
          return createdResult;
        })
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
    const clientIp = getClientIp(req);
    const result = await repositories.transactionManager.runInTransaction(async () => {
      const previous = await repositories.purchaseInvoices.findById(req.params.id);
      const updatedResult = await purchasingService.updateInvoice(req.params.id, parsed.data, req.user);
      await auditService.recordStrict({
        user: req.user,
        operationType: "INVOICE_UPDATE",
        entityType: "purchase_invoice",
        entityId: updatedResult.invoice.id,
        previousValue: previous,
        newValue: updatedResult.invoice,
        ipAddress: clientIp
      });
      return updatedResult;
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
}

app.put("/api/invoices/:id", requireAuth, requireRole(ROLES.ADMIN, ROLES.MANAGER), handleUpdateInvoice);
app.patch("/api/invoices/:id", requireAuth, requireRole(ROLES.ADMIN, ROLES.MANAGER), handleUpdateInvoice);

app.post("/api/invoices/:id/payments", requireAuth, requireRole(ROLES.ADMIN, ROLES.MANAGER), async (req, res, next) => {
  try {
    const parsed = paymentEntrySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid payment payload", details: parsed.error.flatten() });
    }
    const clientIp = getClientIp(req);
    await runIdempotent({
      req,
      res,
      repositories,
      statusCode: 201,
      action: async () =>
        repositories.transactionManager.runInTransaction(async () => {
          const paymentResult = await purchasingService.addPaymentToInvoice(req.params.id, parsed.data, req.user);
          await auditService.recordStrict({
            user: req.user,
            operationType: "PAYMENT_RECORD",
            entityType: "payment",
            entityId: paymentResult.payment.id,
            newValue: {
              invoiceId: paymentResult.invoice.id,
              invoiceStatus: paymentResult.invoice.status,
              payment: paymentResult.payment
            },
            ipAddress: clientIp
          });
          return paymentResult;
        })
    });
  } catch (err) {
    next(err);
  }
});

// Audit Logs (Admin & Manager Read-Only; Immutable)
app.get("/api/audit-logs", requireAuth, requireRole(ROLES.ADMIN, ROLES.MANAGER), async (req, res, next) => {
  try {
    const rawLimit = Number(req.query.limit || 100);
    const limit = Math.min(200, Math.max(1, Number.isFinite(rawLimit) ? Math.trunc(rawLimit) : 100));
    const logs = await auditService.listLogs({
      operationType: req.query.operationType ? String(req.query.operationType) : null,
      entityType: req.query.entityType ? String(req.query.entityType) : null,
      entityId: req.query.entityId ? String(req.query.entityId) : null,
      userId: req.query.userId ? String(req.query.userId) : null,
      status: req.query.status ? String(req.query.status) : null,
      limit
    });
    res.json({ logs });
  } catch (err) {
    next(err);
  }
});

// AI Voice & Image Endpoints
app.post("/api/ai/transcribe-voice", requireAuth, async (req, res, next) => {
  try {
    await aiLimiter.check(`ai:${req.user.id}`, "AI rate limit exceeded; please wait a moment");
  } catch (err) {
    return next(err);
  }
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

app.post("/api/ai/analyze-voice", requireAuth, async (req, res, next) => {
  try {
    await aiLimiter.check(`ai:${req.user.id}`, "AI rate limit exceeded; please wait a moment");
  } catch (err) {
    return next(err);
  }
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

app.post("/api/ai/analyze-image", requireAuth, async (req, res, next) => {
  try {
    await aiLimiter.check(`ai:${req.user.id}`, "AI rate limit exceeded; please wait a moment");
  } catch (err) {
    return next(err);
  }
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

    const clientIp = getClientIp(req);
    await runIdempotent({
      req,
      res,
      repositories,
      statusCode: 201,
      action: async () =>
        repositories.transactionManager.runInTransaction(async () => {
          const createdItem = await inventoryService.createItem(parsed.data, req.user);
          await auditService.recordStrict({
            user: req.user,
            operationType: "ITEM_CREATE",
            entityType: "inventory_item",
            entityId: createdItem.id,
            category: createdItem.category,
            newValue: createdItem,
            ipAddress: clientIp
          });
          return createdItem;
        })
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

    const clientIp = getClientIp(req);
    const updated = await repositories.transactionManager.runInTransaction(async () => {
      const previous = await repositories.inventory.findById(req.params.id);
      const saved = await inventoryService.updateItemMetadata(req.params.id, parsed.data, req.user);
      await auditService.recordStrict({
        user: req.user,
        operationType: "ITEM_METADATA_UPDATE",
        entityType: "inventory_item",
        entityId: saved.id,
        category: saved.category,
        previousValue: previous,
        newValue: saved,
        ipAddress: clientIp
      });
      return saved;
    });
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

    const clientIp = getClientIp(req);
    await runIdempotent({
      req,
      res,
      repositories,
      statusCode: 201,
      action: async () =>
        repositories.transactionManager.runInTransaction(async () => {
          const adjustmentResult = await inventoryService.adjustItemStock(req.params.id, parsed.data, req.user);
          await auditService.recordStrict({
            user: req.user,
            operationType: "STOCK_ADJUSTMENT",
            entityType: "stock_movement",
            entityId: adjustmentResult.movement?.id || req.params.id,
            category: adjustmentResult.item?.category || null,
            previousValue: adjustmentResult.movement
              ? { quantity: adjustmentResult.movement.quantityBefore }
              : null,
            newValue: {
              quantity: adjustmentResult.movement?.quantityAfter ?? adjustmentResult.item?.quantity,
              movementType: adjustmentResult.movement?.movementType,
              reason: parsed.data.reason
            },
            ipAddress: clientIp
          });
          return adjustmentResult;
        })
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

    const clientIp = getClientIp(req);
    await runIdempotent({
      req,
      res,
      repositories,
      statusCode: 201,
      action: async () =>
        repositories.transactionManager.runInTransaction(async () => {
          const transferResult = await inventoryService.transferItemStock(req.params.id, parsed.data, req.user);
          await auditService.recordStrict({
            user: req.user,
            operationType: "STOCK_TRANSFER",
            entityType: "stock_transfer",
            entityId: transferResult.transferId,
            category: transferResult.sourceItem?.category || null,
            newValue: {
              sourceItemId: transferResult.sourceItem?.id,
              destinationItemId: transferResult.destinationItem?.id,
              quantity: parsed.data.quantity,
              reason: parsed.data.reason
            },
            ipAddress: clientIp
          });
          return transferResult;
        })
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
    if (!isBusinessWideRole(req.user) && original.createdBy !== req.user.id) {
      throw new ForbiddenError("Category users can only reverse stock movements they created");
    }

    const clientIp = getClientIp(req);
    await runIdempotent({
      req,
      res,
      repositories,
      statusCode: 201,
      action: async () =>
        repositories.transactionManager.runInTransaction(async () => {
          const reversalResult = await stockMovementService.reverseMovement(req.params.id, {
            reason: parsed.data.reason,
            createdBy: req.user.id
          });
          await auditService.recordStrict({
            user: req.user,
            operationType: "MOVEMENT_REVERSAL",
            entityType: "stock_movement",
            entityId: reversalResult.movement?.id || req.params.id,
            category: item.category,
            previousValue: { reversedMovementId: original.id, quantity: reversalResult.movement?.quantityBefore },
            newValue: {
              quantity: reversalResult.movement?.quantityAfter,
              movementType: reversalResult.movement?.movementType
            },
            ipAddress: clientIp
          });
          return reversalResult;
        })
    });
  } catch (err) {
    next(err);
  }
});

// Single-Item Reconciliation Compatibility Routes
app.post("/api/items/:id/reconciliation", requireAuth, requireRole(ROLES.ADMIN, ROLES.MANAGER), async (req, res, next) => {
  try {
    const parsed = reconciliationSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid reconciliation", details: parsed.error.flatten() });
    }

    const clientIp = getClientIp(req);
    await runIdempotent({
      req,
      res,
      repositories,
      statusCode: 201,
      action: async () =>
        repositories.transactionManager.runInTransaction(async () => {
          const reconcileResult = await purchasingService.reconcileSingleItem(req.params.id, parsed.data, req.user, {
            isUpdate: false
          });
          const reconciledItem = await repositories.inventory.findById(req.params.id);
          await auditService.recordStrict({
            user: req.user,
            operationType: "RECONCILIATION_SAVE",
            entityType: "purchase_invoice",
            entityId: reconcileResult.invoiceId,
            category: reconciledItem?.category || null,
            newValue: reconcileResult,
            ipAddress: clientIp
          });
          return reconcileResult;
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

    const clientIp = getClientIp(req);
    await runIdempotent({
      req,
      res,
      repositories,
      statusCode: 200,
      action: async () =>
        repositories.transactionManager.runInTransaction(async () => {
          const reconcileResult = await purchasingService.reconcileSingleItem(req.params.id, parsed.data, req.user, {
            isUpdate: true
          });
          const reconciledItem = await repositories.inventory.findById(req.params.id);
          await auditService.recordStrict({
            user: req.user,
            operationType: "RECONCILIATION_SAVE",
            entityType: "purchase_invoice",
            entityId: reconcileResult.invoiceId,
            category: reconciledItem?.category || null,
            newValue: reconcileResult,
            ipAddress: clientIp
          });
          return reconcileResult;
        })
    });
  } catch (err) {
    next(err);
  }
}

app.put("/api/items/:id/reconciliation", requireAuth, requireRole(ROLES.ADMIN, ROLES.MANAGER), handleUpdateReconciliation);
app.patch("/api/items/:id/reconciliation", requireAuth, requireRole(ROLES.ADMIN, ROLES.MANAGER), handleUpdateReconciliation);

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

app.use(async (error, req, res, _next) => {
  if (error?.type === "entity.parse.failed" || (error instanceof SyntaxError && "body" in error)) {
    return res.status(400).json({
      error: "Malformed JSON request body",
      code: "INVALID_JSON"
    });
  }
  if (error instanceof RateLimitError) {
    res.setHeader("Retry-After", String(error.retryAfterSeconds || 60));
    return res.status(429).json({
      error: error.message,
      code: error.code,
      details: error.details
    });
  }
  if (error instanceof ForbiddenError) {
    await auditService.recordBestEffort({
      user: req.user || null,
      operationType: "AUTHZ_DENIED",
      entityType: "http_route",
      entityId: `${req.method} ${req.path}`,
      status: "failure",
      errorMessage: error.message,
      ipAddress: getClientIp(req)
    });
  }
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

const httpServer = app.listen(port, host, () => {
  console.log(`Stockwise listening on http://${host}:${port}`);
});

let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Received ${signal}; closing Stockwise server`);
  httpServer.close(async () => {
    try {
      const { shutdownRepositories } = await import("./repositories/index.js");
      await shutdownRepositories();
      process.exit(0);
    } catch (error) {
      console.error("Error while closing database connections:", error);
      process.exit(1);
    }
  });
  setTimeout(() => process.exit(1), 10000).unref();
}

process.once("SIGTERM", () => shutdown("SIGTERM"));
process.once("SIGINT", () => shutdown("SIGINT"));
