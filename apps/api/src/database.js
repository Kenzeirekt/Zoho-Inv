import { DatabaseSync } from "node:sqlite";
import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));

export const dbPath = process.env.DB_PATH
  ? resolve(process.env.DB_PATH)
  : resolve(__dirname, "../data/stockwise.db");

mkdirSync(dirname(dbPath), { recursive: true });

const rawDb = new DatabaseSync(dbPath);
rawDb.exec("PRAGMA journal_mode = WAL;");
rawDb.exec("PRAGMA foreign_keys = ON;");
rawDb.exec("PRAGMA busy_timeout = 5000;");

const SEED_SUBCATEGORIES = {
  "Food & Beverage": ["Grains & Pulses", "Oils", "Sweeteners", "Beverages", "Cereal", "Spices", "Dairy & Bakery", "Snacks"],
  "Garden Supplies": ["Fertilizers & Soil", "Seeds & Bulbs", "Tools & Equipment", "Pest Control", "Pots & Planters"],
  "Housekeeping": ["Cleaning Agents", "Paper & Disposables", "Linens & Towels", "Waste Management"],
  "Maintenance": ["Electrical", "Plumbing", "Hardware & Tools", "Paints & Solvents"]
};

const SEED_ITEMS = [
  { id: "ITM-001", description: "Basmati Rice Premium (বাসমতী চাল)", category: "Food & Beverage", subcategory: "Grains & Pulses", quantity: 10, unit: "kg", location: "Main Warehouse", pack_dimension: "10kg Sack", status: "pending", entered_at: "2026-09-16", created_by: "usr_manager", created_at: "2026-09-16T08:00:00.000Z" },
  { id: "ITM-002", description: "Sunflower Oil (সূর্যমুখী তেল)", category: "Food & Beverage", subcategory: "Oils", quantity: 5, unit: "L", location: "Main Warehouse", pack_dimension: "5L Jerrycan", status: "pending", entered_at: "2026-09-15", created_by: "usr_manager", created_at: "2026-09-15T08:00:00.000Z" },
  { id: "ITM-003", description: "Masoor Dal (मसूर दाल)", category: "Food & Beverage", subcategory: "Grains & Pulses", quantity: 20, unit: "kg", location: "Main Warehouse", pack_dimension: "2x10kg Bags", status: "pending", entered_at: "2026-09-14", created_by: "usr_manager", created_at: "2026-09-14T08:00:00.000Z" },
  { id: "ITM-004", description: "Sugar Refined (चीनी)", category: "Food & Beverage", subcategory: "Sweeteners", quantity: 25, unit: "kg", location: "Store Room A", pack_dimension: "25kg Bag", status: "reconciled", entered_at: "2026-09-14", created_by: "usr_manager", created_at: "2026-09-14T07:30:00.000Z" },
  { id: "ITM-005", description: "Green Tea Leaves (সবুজ চা)", category: "Food & Beverage", subcategory: "Beverages", quantity: 2, unit: "kg", location: "Main Warehouse", pack_dimension: "4x500g Packs", status: "reconciled", entered_at: "2026-09-12", created_by: "usr_manager", created_at: "2026-09-12T08:00:00.000Z" },
  { id: "ITM-006", description: "Rolled Oats", category: "Food & Beverage", subcategory: "Cereal", quantity: 15, unit: "kg", location: "Store Room B", pack_dimension: "15x1kg Pouches", status: "pending", entered_at: "2026-09-12", created_by: "usr_manager", created_at: "2026-09-12T07:00:00.000Z" },
  { id: "ITM-007", description: "Turmeric Powder (हल्दी पाउडर)", category: "Food & Beverage", subcategory: "Spices", quantity: 5, unit: "kg", location: "Main Warehouse", pack_dimension: "10x500g Packs", status: "pending", entered_at: "2026-09-11", created_by: "usr_manager", created_at: "2026-09-11T08:00:00.000Z" }
];

export function hashPassword(password) {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(String(password), salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

export function verifyPassword(password, storedHash) {
  if (!password || !storedHash || typeof storedHash !== "string") return false;
  const parts = storedHash.split(":");
  if (parts.length !== 2) return false;
  const [salt, hexDigest] = parts;
  if (!salt || !hexDigest) return false;
  const expected = Buffer.from(hexDigest, "hex");
  const actual = scryptSync(String(password), salt, 64);
  if (expected.length !== actual.length) return false;
  return timingSafeEqual(expected, actual);
}

export function hashSessionToken(token) {
  return createHash("sha256").update(String(token)).digest("hex");
}

function normalizeParamValue(value) {
  return value === undefined ? null : value;
}

function normalizeArgs(args) {
  if (args.length === 1 && args[0] && typeof args[0] === "object" && !Array.isArray(args[0]) && !(args[0] instanceof Uint8Array)) {
    const cleanObj = {};
    for (const [k, v] of Object.entries(args[0])) {
      cleanObj[k] = normalizeParamValue(v);
    }
    return [cleanObj];
  }
  return args.map(normalizeParamValue);
}

function toPlainObject(row) {
  return row ? { ...row } : null;
}

let inTransaction = false;

export const db = {
  pragma: (statement) => rawDb.exec(`PRAGMA ${statement};`),
  exec: (sql) => rawDb.exec(sql),
  close: () => rawDb.close(),
  transaction: (fn) => (...args) => {
    if (inTransaction) {
      return fn(...args);
    }
    inTransaction = true;
    rawDb.exec("BEGIN IMMEDIATE;");
    try {
      const result = fn(...args);
      rawDb.exec("COMMIT;");
      return result;
    } catch (err) {
      try {
        rawDb.exec("ROLLBACK;");
      } catch (_) {}
      throw err;
    } finally {
      inTransaction = false;
    }
  },
  prepare: (sql) => {
    const stmt = rawDb.prepare(sql);
    stmt.setAllowBareNamedParameters(true);
    stmt.setAllowUnknownNamedParameters(true);

    return {
      get: (...args) => toPlainObject(stmt.get(...normalizeArgs(args))),
      all: (...args) => stmt.all(...normalizeArgs(args)).map((row) => ({ ...row })),
      run: (...args) => stmt.run(...normalizeArgs(args))
    };
  }
};

const MIGRATIONS = [
  {
    version: 1,
    name: "001_initial_schema",
    up: () => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS users (
          id TEXT PRIMARY KEY,
          username TEXT NOT NULL UNIQUE,
          email TEXT NOT NULL UNIQUE,
          full_name TEXT NOT NULL,
          role TEXT NOT NULL CHECK (role IN ('manager', 'category_user')),
          assigned_category TEXT,
          password_hash TEXT NOT NULL,
          is_active INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS sessions (
          token_hash TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          expires_at TEXT NOT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS categories (
          name TEXT PRIMARY KEY,
          description TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS subcategories (
          id TEXT PRIMARY KEY,
          category_name TEXT NOT NULL REFERENCES categories(name) ON DELETE CASCADE,
          name TEXT NOT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          UNIQUE (category_name, name)
        );

        CREATE TABLE IF NOT EXISTS inventory_items (
          id TEXT PRIMARY KEY,
          description TEXT NOT NULL,
          category TEXT NOT NULL REFERENCES categories(name) ON UPDATE CASCADE,
          subcategory TEXT NOT NULL,
          quantity REAL NOT NULL CHECK (quantity >= 0),
          unit TEXT NOT NULL,
          location TEXT NOT NULL,
          pack_dimension TEXT,
          status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'reconciled')),
          image TEXT,
          notes TEXT,
          entered_at TEXT NOT NULL,
          created_by TEXT NOT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS stock_movements (
          id TEXT PRIMARY KEY,
          item_id TEXT NOT NULL REFERENCES inventory_items(id) ON DELETE CASCADE,
          quantity_delta REAL NOT NULL,
          reason TEXT NOT NULL,
          reference_id TEXT,
          created_by TEXT NOT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS purchase_invoices (
          id TEXT PRIMARY KEY,
          item_id TEXT NOT NULL REFERENCES inventory_items(id) ON DELETE CASCADE,
          invoice_number TEXT NOT NULL UNIQUE,
          invoice_date TEXT NOT NULL,
          supplier TEXT NOT NULL,
          purchase_method TEXT NOT NULL,
          subtotal REAL NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
          discount REAL NOT NULL DEFAULT 0 CHECK (discount >= 0),
          tax_amount REAL NOT NULL DEFAULT 0 CHECK (tax_amount >= 0),
          other_charges REAL NOT NULL DEFAULT 0 CHECK (other_charges >= 0),
          total_amount REAL NOT NULL CHECK (total_amount >= 0),
          notes TEXT,
          created_by TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS payments (
          id TEXT PRIMARY KEY,
          invoice_id TEXT NOT NULL REFERENCES purchase_invoices(id) ON DELETE CASCADE,
          payment_date TEXT NOT NULL,
          payment_method TEXT NOT NULL,
          payment_source TEXT NOT NULL,
          amount REAL NOT NULL CHECK (amount > 0),
          transaction_reference TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE INDEX IF NOT EXISTS idx_inventory_items_status_cat_created
          ON inventory_items (status, category, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_subcategories_category
          ON subcategories (category_name, name);
        CREATE INDEX IF NOT EXISTS idx_stock_movements_item
          ON stock_movements (item_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_purchase_invoices_item
          ON purchase_invoices (item_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_payments_invoice
          ON payments (invoice_id, payment_date);
        CREATE INDEX IF NOT EXISTS idx_sessions_user
          ON sessions (user_id, expires_at);
      `);
    }
  },
  {
    version: 2,
    name: "002_reconciliation_audit",
    up: () => {
      const cols = db.prepare("PRAGMA table_info(purchase_invoices)").all().map((c) => c.name);
      if (!cols.includes("unit_price")) {
        db.exec("ALTER TABLE purchase_invoices ADD COLUMN unit_price REAL;");
      }
      if (!cols.includes("verified_quantity")) {
        db.exec("ALTER TABLE purchase_invoices ADD COLUMN verified_quantity REAL;");
      }
      if (!cols.includes("updated_at")) {
        db.exec("ALTER TABLE purchase_invoices ADD COLUMN updated_at TEXT;");
      }
    }
  }
];

function runMigrations() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  const appliedStmt = db.prepare("SELECT version FROM schema_migrations WHERE version = ?");
  const insertMigration = db.prepare("INSERT INTO schema_migrations (version, name) VALUES (?, ?)");

  for (const migration of MIGRATIONS) {
    if (!appliedStmt.get(migration.version)) {
      db.transaction(() => {
        migration.up();
        insertMigration.run(migration.version, migration.name);
      })();
    }
  }
}

function seedInitialData() {
  db.transaction(() => {
    const categoryCount = db.prepare("SELECT COUNT(*) AS count FROM categories").get()?.count || 0;
    if (categoryCount === 0) {
      const insertCategory = db.prepare("INSERT INTO categories (name, description) VALUES (?, ?)");
      const insertSubcategory = db.prepare("INSERT INTO subcategories (id, category_name, name) VALUES (?, ?, ?)");
      for (const [catName, subs] of Object.entries(SEED_SUBCATEGORIES)) {
        insertCategory.run(catName, `${catName} inventory category`);
        for (const subName of subs) {
          insertSubcategory.run(`SUB-${randomUUID().slice(0, 8).toUpperCase()}`, catName, subName);
        }
      }
    }

    const userCount = db.prepare("SELECT COUNT(*) AS count FROM users").get()?.count || 0;
    if (userCount === 0) {
      const insertUser = db.prepare(`
        INSERT INTO users (id, username, email, full_name, role, assigned_category, password_hash)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      const defaultManagerPass = (process.env.DEFAULT_MANAGER_PASSWORD || "").trim();
      const defaultUserPass = (process.env.DEFAULT_USER_PASSWORD || "").trim();
      if (defaultManagerPass) {
        insertUser.run(
          "usr_manager",
          "anirban",
          "anirban@stockwise.local",
          "Anirban Mukherjee",
          "manager",
          null,
          hashPassword(defaultManagerPass)
        );
      }
      if (defaultUserPass) {
        insertUser.run(
          "usr_category_user",
          "riya",
          "riya@stockwise.local",
          "Riya Gardener",
          "category_user",
          "Food & Beverage",
          hashPassword(defaultUserPass)
        );
      }
    }

    const itemCount = db.prepare("SELECT COUNT(*) AS count FROM inventory_items").get()?.count || 0;
    if (itemCount === 0) {
      const insertItem = db.prepare(`
        INSERT INTO inventory_items (id, description, category, subcategory, quantity, unit, location, pack_dimension, status, image, notes, entered_at, created_by, created_at)
        VALUES (@id, @description, @category, @subcategory, @quantity, @unit, @location, @pack_dimension, @status, @image, @notes, @entered_at, @created_by, @created_at)
      `);
      const insertMovement = db.prepare(`
        INSERT INTO stock_movements (id, item_id, quantity_delta, reason, reference_id, created_by, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      for (const item of SEED_ITEMS) {
        insertItem.run({ ...item, image: null, notes: null });
        insertMovement.run(randomUUID(), item.id, item.quantity, "initial intake", item.id, item.created_by, item.created_at);
      }
    }
  })();
}

runMigrations();
seedInitialData();

export function getSubcategoriesMap() {
  const categories = db.prepare("SELECT name FROM categories ORDER BY rowid ASC").all();
  const rows = db.prepare("SELECT category_name, name FROM subcategories ORDER BY rowid ASC").all();
  const map = {};
  for (const cat of categories) {
    map[cat.name] = [];
  }
  for (const row of rows) {
    if (!map[row.category_name]) map[row.category_name] = [];
    map[row.category_name].push(row.name);
  }
  return map;
}

export function addSubcategory(categoryName, subcategoryName) {
  return db.transaction(() => {
    const cleanCategory = String(categoryName || "").trim();
    const cleanSub = String(subcategoryName || "").trim();

    db.prepare("INSERT OR IGNORE INTO categories (name, description) VALUES (?, ?)").run(
      cleanCategory,
      `${cleanCategory} inventory category`
    );

    const existing = db
      .prepare("SELECT id, name FROM subcategories WHERE category_name = ? AND lower(name) = lower(?)")
      .get(cleanCategory, cleanSub);

    if (!existing) {
      db.prepare("INSERT INTO subcategories (id, category_name, name) VALUES (?, ?, ?)").run(
        `SUB-${randomUUID().slice(0, 8).toUpperCase()}`,
        cleanCategory,
        cleanSub
      );
    }

    const list = db
      .prepare("SELECT name FROM subcategories WHERE category_name = ? ORDER BY rowid ASC")
      .all(cleanCategory)
      .map((r) => r.name);

    return {
      category: cleanCategory,
      subcategories: list,
      added: existing ? existing.name : cleanSub,
      alreadyExists: Boolean(existing)
    };
  })();
}

export function findCanonicalSubcategory(categoryName, subcategoryName) {
  const row = db
    .prepare("SELECT name FROM subcategories WHERE category_name = ? AND lower(name) = lower(?)")
    .get(String(categoryName || "").trim(), String(subcategoryName || "").trim());
  return row ? row.name : null;
}
