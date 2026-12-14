import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { hashPassword, hashSessionToken, verifyPassword } from "./utils/crypto.js";
import { round2 } from "./utils/math.js";

export { hashPassword, hashSessionToken, round2, verifyPassword };

const __dirname = dirname(fileURLToPath(import.meta.url));

export const dbPath = process.env.DB_PATH
  ? resolve(process.env.DB_PATH)
  : resolve(__dirname, "../data/stockwise.db");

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

// Crypto helpers re-exported from ./utils/crypto.js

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

export function createDbWrapper(rawSqliteDb) {
  let inTransaction = false;

  return {
    raw: rawSqliteDb,
    pragma: (statement) => rawSqliteDb.exec(`PRAGMA ${statement};`),
    exec: (sql) => rawSqliteDb.exec(sql),
    close: () => rawSqliteDb.close(),
    transaction: (fn) => (...args) => {
      if (inTransaction) {
        return fn(...args);
      }
      inTransaction = true;
      rawSqliteDb.exec("BEGIN IMMEDIATE;");
      try {
        const result = fn(...args);
        rawSqliteDb.exec("COMMIT;");
        return result;
      } catch (err) {
        try {
          rawSqliteDb.exec("ROLLBACK;");
        } catch (_) {}
        throw err;
      } finally {
        inTransaction = false;
      }
    },
    prepare: (sql) => {
      const stmt = rawSqliteDb.prepare(sql);
      stmt.setAllowBareNamedParameters(true);
      stmt.setAllowUnknownNamedParameters(true);

      return {
        get: (...args) => toPlainObject(stmt.get(...normalizeArgs(args))),
        all: (...args) => stmt.all(...normalizeArgs(args)).map((row) => ({ ...row })),
        run: (...args) => stmt.run(...normalizeArgs(args))
      };
    }
  };
}

export const MIGRATIONS = [
  {
    version: 1,
    name: "001_initial_schema",
    requiresForeignKeysOff: false,
    up: (targetDb) => {
      targetDb.exec(`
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
          updated_at TEXT NOT NULL DEFAULT (datetime('now')),
          reconciled_at TEXT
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
    requiresForeignKeysOff: false,
    up: (targetDb) => {
      const cols = targetDb.prepare("PRAGMA table_info(purchase_invoices)").all().map((c) => c.name);
      if (!cols.includes("unit_price")) {
        targetDb.exec("ALTER TABLE purchase_invoices ADD COLUMN unit_price REAL;");
      }
      if (!cols.includes("verified_quantity")) {
        targetDb.exec("ALTER TABLE purchase_invoices ADD COLUMN verified_quantity REAL;");
      }
      if (!cols.includes("updated_at")) {
        targetDb.exec("ALTER TABLE purchase_invoices ADD COLUMN updated_at TEXT;");
      }
    }
  },
  {
    version: 3,
    name: "003_purchasing_suppliers_movements",
    requiresForeignKeysOff: true,
    up: (targetDb) => {
      // 1. Suppliers master table
      targetDb.exec(`
        CREATE TABLE IF NOT EXISTS suppliers (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          contact_person TEXT,
          phone TEXT,
          email TEXT,
          address TEXT,
          tax_id TEXT,
          notes TEXT,
          is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE UNIQUE INDEX IF NOT EXISTS idx_suppliers_name_nocase
          ON suppliers (lower(trim(name)));
      `);

      // Inspect existing legacy columns
      const oldInvoiceCols = targetDb.prepare("PRAGMA table_info(purchase_invoices)").all().map((c) => c.name);
      const isLegacyInvoices = oldInvoiceCols.includes("item_id") || oldInvoiceCols.includes("supplier");

      if (isLegacyInvoices) {
        const legacyInvoices = targetDb
          .prepare(`
            SELECT
              pi.*,
              i.description AS item_description,
              i.unit AS item_unit,
              i.quantity AS item_quantity,
              i.status AS item_status
            FROM purchase_invoices pi
            LEFT JOIN inventory_items i ON i.id = pi.item_id
            ORDER BY pi.created_at ASC, pi.rowid ASC
          `)
          .all();

        const legacyPayments = targetDb
          .prepare("SELECT * FROM payments ORDER BY created_at ASC, rowid ASC")
          .all();

        // Populate suppliers from legacy purchase_invoices
        const supplierIdByLowerName = new Map();
        const insertSupplier = targetDb.prepare(`
          INSERT INTO suppliers (id, name, is_active, created_at, updated_at)
          VALUES (?, ?, 1, ?, ?)
        `);

        for (const inv of legacyInvoices) {
          const cleanName = String(inv.supplier || "Unspecified Supplier").trim() || "Unspecified Supplier";
          const lowerKey = cleanName.toLowerCase();
          if (!supplierIdByLowerName.has(lowerKey)) {
            const existingSup = targetDb
              .prepare("SELECT id FROM suppliers WHERE lower(trim(name)) = ?")
              .get(lowerKey);
            if (existingSup) {
              supplierIdByLowerName.set(lowerKey, existingSup.id);
            } else {
              const supId = `SUP-${randomUUID().slice(0, 8).toUpperCase()}`;
              const ts = inv.created_at || new Date().toISOString();
              insertSupplier.run(supId, cleanName, ts, ts);
              supplierIdByLowerName.set(lowerKey, supId);
            }
          }
        }

        // Compute paid totals per invoice to derive accurate header status
        const paidByInvoiceId = new Map();
        const invoiceCreatorById = new Map();
        for (const inv of legacyInvoices) {
          invoiceCreatorById.set(inv.id, inv.created_by || null);
        }
        for (const pay of legacyPayments) {
          const prev = paidByInvoiceId.get(pay.invoice_id) || 0;
          paidByInvoiceId.set(pay.invoice_id, round2(prev + Number(pay.amount || 0)));
        }

        // Create normalized v3 purchasing tables
        targetDb.exec(`
          CREATE TABLE purchase_invoices_v3 (
            id TEXT PRIMARY KEY,
            invoice_number TEXT NOT NULL UNIQUE,
            invoice_date TEXT NOT NULL,
            supplier_id TEXT NOT NULL REFERENCES suppliers(id) ON DELETE RESTRICT,
            purchase_method TEXT NOT NULL,
            subtotal REAL NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
            discount REAL NOT NULL DEFAULT 0 CHECK (discount >= 0),
            tax_amount REAL NOT NULL DEFAULT 0 CHECK (tax_amount >= 0),
            other_charges REAL NOT NULL DEFAULT 0 CHECK (other_charges >= 0),
            total_amount REAL NOT NULL CHECK (total_amount >= 0),
            status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('draft', 'pending', 'partially_paid', 'paid', 'reconciled')),
            notes TEXT,
            created_by TEXT,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now'))
          );

          CREATE TABLE purchase_invoice_lines (
            id TEXT PRIMARY KEY,
            invoice_id TEXT NOT NULL REFERENCES purchase_invoices_v3(id) ON DELETE CASCADE,
            inventory_item_id TEXT NOT NULL REFERENCES inventory_items(id) ON DELETE RESTRICT,
            description TEXT NOT NULL,
            invoiced_quantity REAL NOT NULL CHECK (invoiced_quantity >= 0),
            unit TEXT NOT NULL,
            unit_price REAL NOT NULL DEFAULT 0 CHECK (unit_price >= 0),
            discount REAL NOT NULL DEFAULT 0 CHECK (discount >= 0),
            tax_amount REAL NOT NULL DEFAULT 0 CHECK (tax_amount >= 0),
            line_total REAL NOT NULL DEFAULT 0 CHECK (line_total >= 0),
            received_quantity REAL CHECK (received_quantity IS NULL OR received_quantity >= 0),
            verification_status TEXT NOT NULL DEFAULT 'pending' CHECK (verification_status IN ('pending', 'verified', 'discrepancy', 'rejected')),
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now'))
          );

          CREATE TABLE payments_v3 (
            id TEXT PRIMARY KEY,
            invoice_id TEXT NOT NULL REFERENCES purchase_invoices_v3(id) ON DELETE CASCADE,
            payment_date TEXT NOT NULL,
            payment_method TEXT NOT NULL,
            payment_source TEXT NOT NULL,
            amount REAL NOT NULL CHECK (amount > 0),
            transaction_reference TEXT,
            created_by TEXT,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now'))
          );
        `);

        const insertInvoiceV3 = targetDb.prepare(`
          INSERT INTO purchase_invoices_v3 (
            id, invoice_number, invoice_date, supplier_id, purchase_method,
            subtotal, discount, tax_amount, other_charges, total_amount,
            status, notes, created_by, created_at, updated_at
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);

        const insertLineV3 = targetDb.prepare(`
          INSERT INTO purchase_invoice_lines (
            id, invoice_id, inventory_item_id, description, invoiced_quantity, unit,
            unit_price, discount, tax_amount, line_total, received_quantity,
            verification_status, created_at, updated_at
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);

        for (const inv of legacyInvoices) {
          const cleanName = String(inv.supplier || "Unspecified Supplier").trim() || "Unspecified Supplier";
          const supplierId = supplierIdByLowerName.get(cleanName.toLowerCase());
          const paid = paidByInvoiceId.get(inv.id) || 0;
          const total = round2(inv.total_amount ?? 0);
          let invStatus = "pending";
          if (inv.item_status === "reconciled") {
            invStatus = "reconciled";
          } else if (total > 0 && paid >= total - 0.01) {
            invStatus = "paid";
          } else if (paid > 0) {
            invStatus = "partially_paid";
          }

          const createdAt = inv.created_at || new Date().toISOString();
          const updatedAt = inv.updated_at || createdAt;

          insertInvoiceV3.run(
            inv.id,
            inv.invoice_number,
            inv.invoice_date,
            supplierId,
            inv.purchase_method,
            round2(inv.subtotal ?? 0),
            round2(inv.discount ?? 0),
            round2(inv.tax_amount ?? 0),
            round2(inv.other_charges ?? 0),
            total,
            invStatus,
            inv.notes || null,
            inv.created_by || null,
            createdAt,
            updatedAt
          );

          if (inv.item_id) {
            const invoicedQty =
              inv.verified_quantity !== null && inv.verified_quantity !== undefined && Number(inv.verified_quantity) >= 0
                ? round2(inv.verified_quantity)
                : round2(inv.item_quantity ?? 0);
            const subtotal = round2(inv.subtotal ?? 0);
            const discount = round2(inv.discount ?? 0);
            const taxAmount = round2(inv.tax_amount ?? 0);
            const lineTotal = round2(Math.max(0, subtotal - discount + taxAmount));
            const unitPrice =
              inv.unit_price !== null && inv.unit_price !== undefined
                ? round2(inv.unit_price)
                : invoicedQty > 0
                  ? round2(subtotal / invoicedQty)
                  : 0;
            const receivedQty =
              inv.verified_quantity !== null && inv.verified_quantity !== undefined
                ? round2(inv.verified_quantity)
                : inv.item_status === "reconciled"
                  ? round2(inv.item_quantity ?? 0)
                  : null;
            let verificationStatus = "pending";
            if (inv.item_status === "reconciled") {
              verificationStatus = "verified";
            } else if (
              receivedQty !== null &&
              inv.item_quantity !== null &&
              inv.item_quantity !== undefined &&
              Math.abs(receivedQty - Number(inv.item_quantity)) > 0.0001
            ) {
              verificationStatus = "discrepancy";
            }

            insertLineV3.run(
              `LINE-${randomUUID().slice(0, 8).toUpperCase()}`,
              inv.id,
              inv.item_id,
              inv.item_description || "Migrated Inventory Item",
              invoicedQty,
              inv.item_unit || "unit",
              unitPrice,
              discount,
              taxAmount,
              lineTotal,
              receivedQty,
              verificationStatus,
              createdAt,
              updatedAt
            );
          }
        }

        const insertPaymentV3 = targetDb.prepare(`
          INSERT INTO payments_v3 (
            id, invoice_id, payment_date, payment_method, payment_source,
            amount, transaction_reference, created_by, created_at, updated_at
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);

        for (const pay of legacyPayments) {
          const ts = pay.created_at || new Date().toISOString();
          insertPaymentV3.run(
            pay.id,
            pay.invoice_id,
            pay.payment_date,
            pay.payment_method,
            pay.payment_source,
            round2(pay.amount),
            pay.transaction_reference || null,
            invoiceCreatorById.get(pay.invoice_id) || null,
            ts,
            ts
          );
        }

        targetDb.exec(`
          DROP TABLE payments;
          DROP TABLE purchase_invoices;
          ALTER TABLE purchase_invoices_v3 RENAME TO purchase_invoices;
          ALTER TABLE payments_v3 RENAME TO payments;

          -- Rebuild purchase_invoice_lines so FK references renamed purchase_invoices cleanly
          CREATE TABLE purchase_invoice_lines_clean (
            id TEXT PRIMARY KEY,
            invoice_id TEXT NOT NULL REFERENCES purchase_invoices(id) ON DELETE CASCADE,
            inventory_item_id TEXT NOT NULL REFERENCES inventory_items(id) ON DELETE RESTRICT,
            description TEXT NOT NULL,
            invoiced_quantity REAL NOT NULL CHECK (invoiced_quantity >= 0),
            unit TEXT NOT NULL,
            unit_price REAL NOT NULL DEFAULT 0 CHECK (unit_price >= 0),
            discount REAL NOT NULL DEFAULT 0 CHECK (discount >= 0),
            tax_amount REAL NOT NULL DEFAULT 0 CHECK (tax_amount >= 0),
            line_total REAL NOT NULL DEFAULT 0 CHECK (line_total >= 0),
            received_quantity REAL CHECK (received_quantity IS NULL OR received_quantity >= 0),
            verification_status TEXT NOT NULL DEFAULT 'pending' CHECK (verification_status IN ('pending', 'verified', 'discrepancy', 'rejected')),
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now'))
          );
          INSERT INTO purchase_invoice_lines_clean SELECT * FROM purchase_invoice_lines;
          DROP TABLE purchase_invoice_lines;
          ALTER TABLE purchase_invoice_lines_clean RENAME TO purchase_invoice_lines;
        `);
      }

      // Rebuild stock_movements with structured movement_type and before/after balances
      const oldMovementCols = targetDb.prepare("PRAGMA table_info(stock_movements)").all().map((c) => c.name);
      const isLegacyMovements = !oldMovementCols.includes("movement_type");

      if (isLegacyMovements) {
        const legacyMovements = targetDb
          .prepare(`
            SELECT m.*, i.location AS item_location
            FROM stock_movements m
            LEFT JOIN inventory_items i ON i.id = m.item_id
            ORDER BY m.created_at ASC, m.rowid ASC
          `)
          .all();

        targetDb.exec(`
          CREATE TABLE stock_movements_v3 (
            id TEXT PRIMARY KEY,
            inventory_item_id TEXT NOT NULL REFERENCES inventory_items(id) ON DELETE CASCADE,
            movement_type TEXT NOT NULL CHECK (
              movement_type IN (
                'STOCK_IN', 'STOCK_OUT', 'ADJUSTMENT_IN', 'ADJUSTMENT_OUT',
                'TRANSFER_IN', 'TRANSFER_OUT', 'RETURN_IN', 'WASTAGE'
              )
            ),
            quantity REAL NOT NULL CHECK (quantity > 0),
            quantity_before REAL NOT NULL CHECK (quantity_before >= 0),
            quantity_after REAL NOT NULL CHECK (quantity_after >= 0),
            source_location TEXT,
            destination_location TEXT,
            reason TEXT NOT NULL,
            reference_type TEXT,
            reference_id TEXT,
            created_by TEXT NOT NULL,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            CHECK (
              (movement_type IN ('STOCK_IN', 'ADJUSTMENT_IN', 'TRANSFER_IN', 'RETURN_IN') AND ABS((quantity_after - quantity_before) - quantity) < 0.001)
              OR
              (movement_type IN ('STOCK_OUT', 'ADJUSTMENT_OUT', 'TRANSFER_OUT', 'WASTAGE') AND ABS((quantity_before - quantity_after) - quantity) < 0.001)
            )
          );
        `);

        const insertMovementV3 = targetDb.prepare(`
          INSERT INTO stock_movements_v3 (
            id, inventory_item_id, movement_type, quantity, quantity_before, quantity_after,
            source_location, destination_location, reason, reference_type, reference_id,
            created_by, created_at
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);

        const runningBalanceByItem = new Map();
        for (const row of legacyMovements) {
          const itemId = row.item_id;
          const prevQty = round2(Math.max(0, runningBalanceByItem.get(itemId) || 0));
          const rawDelta = round2(row.quantity_delta ?? 0);
          if (Math.abs(rawDelta) < 0.0001) {
            continue;
          }

          const nextQty = round2(Math.max(0, prevQty + rawDelta));
          const absChange = round2(Math.abs(nextQty - prevQty));
          if (absChange < 0.0001) {
            continue;
          }

          const reasonLower = String(row.reason || "").toLowerCase();
          let movementType;
          if (nextQty > prevQty) {
            movementType =
              reasonLower.includes("initial intake") || row.reference_id === itemId
                ? "STOCK_IN"
                : reasonLower.includes("return")
                  ? "RETURN_IN"
                  : "ADJUSTMENT_IN";
          } else {
            movementType = reasonLower.includes("wastage") ? "WASTAGE" : "ADJUSTMENT_OUT";
          }

          let referenceType = "MANUAL";
          if (row.reference_id) {
            const refStr = String(row.reference_id);
            if (refStr.startsWith("INV-")) referenceType = "PURCHASE_INVOICE";
            else if (refStr.startsWith("ITM-")) referenceType = "INVENTORY_INTAKE";
          }

          const isInbound = nextQty > prevQty;
          insertMovementV3.run(
            row.id,
            itemId,
            movementType,
            absChange,
            prevQty,
            nextQty,
            isInbound ? null : (row.item_location || null),
            isInbound ? (row.item_location || null) : null,
            row.reason || "Migrated movement",
            referenceType,
            row.reference_id || null,
            row.created_by || "system",
            row.created_at || new Date().toISOString()
          );
          runningBalanceByItem.set(itemId, nextQty);
        }

        targetDb.exec(`
          DROP TABLE stock_movements;
          ALTER TABLE stock_movements_v3 RENAME TO stock_movements;
        `);
      }

      // Indexes for normalized v3 schema
      targetDb.exec(`
        CREATE INDEX IF NOT EXISTS idx_suppliers_active_name
          ON suppliers (is_active, name);
        CREATE INDEX IF NOT EXISTS idx_purchase_invoices_supplier_date
          ON purchase_invoices (supplier_id, invoice_date DESC, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_purchase_invoices_status
          ON purchase_invoices (status, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_purchase_invoice_lines_invoice
          ON purchase_invoice_lines (invoice_id, created_at ASC);
        CREATE INDEX IF NOT EXISTS idx_purchase_invoice_lines_item
          ON purchase_invoice_lines (inventory_item_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_payments_invoice
          ON payments (invoice_id, payment_date);
        CREATE INDEX IF NOT EXISTS idx_stock_movements_item_created
          ON stock_movements (inventory_item_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_stock_movements_type
          ON stock_movements (movement_type, created_at DESC);
      `);
    },
    down: (targetDb) => {
      // Reversible downgrade from v3 -> v2 (retaining primary line per invoice)
      const invoices = targetDb
        .prepare(`
          SELECT
            pi.*,
            s.name AS supplier_name
          FROM purchase_invoices pi
          LEFT JOIN suppliers s ON s.id = pi.supplier_id
          ORDER BY pi.created_at ASC
        `)
        .all();

      const lines = targetDb
        .prepare("SELECT * FROM purchase_invoice_lines ORDER BY created_at ASC, rowid ASC")
        .all();
      const firstLineByInvoice = new Map();
      for (const line of lines) {
        if (!firstLineByInvoice.has(line.invoice_id)) {
          firstLineByInvoice.set(line.invoice_id, line);
        }
      }

      const payments = targetDb.prepare("SELECT * FROM payments ORDER BY created_at ASC").all();
      const movements = targetDb.prepare("SELECT * FROM stock_movements ORDER BY created_at ASC, rowid ASC").all();

      targetDb.exec(`
        CREATE TABLE purchase_invoices_v2 (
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
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          unit_price REAL,
          verified_quantity REAL,
          updated_at TEXT
        );

        CREATE TABLE payments_v2 (
          id TEXT PRIMARY KEY,
          invoice_id TEXT NOT NULL REFERENCES purchase_invoices_v2(id) ON DELETE CASCADE,
          payment_date TEXT NOT NULL,
          payment_method TEXT NOT NULL,
          payment_source TEXT NOT NULL,
          amount REAL NOT NULL CHECK (amount > 0),
          transaction_reference TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE stock_movements_v2 (
          id TEXT PRIMARY KEY,
          item_id TEXT NOT NULL REFERENCES inventory_items(id) ON DELETE CASCADE,
          quantity_delta REAL NOT NULL,
          reason TEXT NOT NULL,
          reference_id TEXT,
          created_by TEXT NOT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
      `);

      const insertInvV2 = targetDb.prepare(`
        INSERT INTO purchase_invoices_v2 (
          id, item_id, invoice_number, invoice_date, supplier, purchase_method,
          subtotal, discount, tax_amount, other_charges, total_amount, notes,
          created_by, created_at, unit_price, verified_quantity, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const inv of invoices) {
        const line = firstLineByInvoice.get(inv.id);
        if (!line) continue;
        insertInvV2.run(
          inv.id,
          line.inventory_item_id,
          inv.invoice_number,
          inv.invoice_date,
          inv.supplier_name || "Unspecified Supplier",
          inv.purchase_method,
          inv.subtotal,
          inv.discount,
          inv.tax_amount,
          inv.other_charges,
          inv.total_amount,
          inv.notes,
          inv.created_by,
          inv.created_at,
          line.unit_price,
          line.received_quantity,
          inv.updated_at
        );
      }

      const insertPayV2 = targetDb.prepare(`
        INSERT INTO payments_v2 (id, invoice_id, payment_date, payment_method, payment_source, amount, transaction_reference, created_at)
        SELECT ?, ?, ?, ?, ?, ?, ?, ?
        WHERE EXISTS (SELECT 1 FROM purchase_invoices_v2 WHERE id = ?)
      `);
      for (const p of payments) {
        insertPayV2.run(
          p.id,
          p.invoice_id,
          p.payment_date,
          p.payment_method,
          p.payment_source,
          p.amount,
          p.transaction_reference,
          p.created_at,
          p.invoice_id
        );
      }

      const insertMovV2 = targetDb.prepare(`
        INSERT INTO stock_movements_v2 (id, item_id, quantity_delta, reason, reference_id, created_by, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      for (const m of movements) {
        insertMovV2.run(
          m.id,
          m.inventory_item_id,
          round2(m.quantity_after - m.quantity_before),
          m.reason,
          m.reference_id,
          m.created_by,
          m.created_at
        );
      }

      targetDb.exec(`
        DROP TABLE payments;
        DROP TABLE purchase_invoice_lines;
        DROP TABLE purchase_invoices;
        DROP TABLE suppliers;
        DROP TABLE stock_movements;

        ALTER TABLE purchase_invoices_v2 RENAME TO purchase_invoices;
        ALTER TABLE payments_v2 RENAME TO payments;
        ALTER TABLE stock_movements_v2 RENAME TO stock_movements;

        CREATE INDEX IF NOT EXISTS idx_stock_movements_item ON stock_movements (item_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_purchase_invoices_item ON purchase_invoices (item_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_payments_invoice ON payments (invoice_id, payment_date);
      `);
    }
  },
  {
    version: 4,
    name: "004_idempotency_versioning_journal",
    requiresForeignKeysOff: false,
    up: (targetDb) => {
      const invCols = targetDb.prepare("PRAGMA table_info(inventory_items)").all().map((c) => c.name);
      if (!invCols.includes("version")) {
        targetDb.exec("ALTER TABLE inventory_items ADD COLUMN version INTEGER NOT NULL DEFAULT 1;");
      }

      const invoiceCols = targetDb.prepare("PRAGMA table_info(purchase_invoices)").all().map((c) => c.name);
      if (!invoiceCols.includes("version")) {
        targetDb.exec("ALTER TABLE purchase_invoices ADD COLUMN version INTEGER NOT NULL DEFAULT 1;");
      }

      targetDb.exec(`
        CREATE TABLE IF NOT EXISTS idempotency_keys (
          id TEXT PRIMARY KEY,
          idempotency_key TEXT NOT NULL,
          method TEXT NOT NULL,
          path TEXT NOT NULL,
          user_id TEXT NOT NULL,
          request_hash TEXT NOT NULL,
          status TEXT NOT NULL CHECK (status IN ('in_progress', 'completed', 'failed')),
          response_status INTEGER,
          response_body TEXT,
          error_message TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now')),
          expires_at TEXT NOT NULL,
          UNIQUE (user_id, method, path, idempotency_key)
        );

        CREATE INDEX IF NOT EXISTS idx_idempotency_keys_expires
          ON idempotency_keys (expires_at);

        CREATE TABLE IF NOT EXISTS operation_journal (
          id TEXT PRIMARY KEY,
          operation_type TEXT NOT NULL,
          entity_type TEXT,
          entity_id TEXT,
          idempotency_key TEXT,
          status TEXT NOT NULL CHECK (status IN ('pending', 'completed', 'failed', 'compensated', 'compensation_failed')),
          payload_json TEXT,
          error_message TEXT,
          created_by TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE INDEX IF NOT EXISTS idx_operation_journal_status
          ON operation_journal (status, created_at DESC);

        CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_invoice_txref
          ON payments (invoice_id, lower(trim(transaction_reference)))
          WHERE transaction_reference IS NOT NULL AND trim(transaction_reference) <> '';
      `);
    },
    down: (targetDb) => {
      targetDb.exec(`
        DROP INDEX IF EXISTS idx_payments_invoice_txref;
        DROP INDEX IF EXISTS idx_operation_journal_status;
        DROP INDEX IF EXISTS idx_idempotency_keys_expires;
        DROP TABLE IF EXISTS operation_journal;
        DROP TABLE IF EXISTS idempotency_keys;
      `);

      const invCols = targetDb.prepare("PRAGMA table_info(inventory_items)").all().map((c) => c.name);
      if (invCols.includes("version")) {
        targetDb.exec("ALTER TABLE inventory_items DROP COLUMN version;");
      }

      const invoiceCols = targetDb.prepare("PRAGMA table_info(purchase_invoices)").all().map((c) => c.name);
      if (invoiceCols.includes("version")) {
        targetDb.exec("ALTER TABLE purchase_invoices DROP COLUMN version;");
      }
    }
  },
  {
    version: 5,
    name: "005_security_roles_audit_logs",
    requiresForeignKeysOff: true,
    up: (targetDb) => {
      targetDb.exec(`
        CREATE TABLE users_v5 (
          id TEXT PRIMARY KEY,
          username TEXT NOT NULL UNIQUE,
          email TEXT NOT NULL UNIQUE,
          full_name TEXT NOT NULL,
          role TEXT NOT NULL CHECK (role IN ('admin', 'manager', 'category_user')),
          assigned_category TEXT,
          password_hash TEXT NOT NULL,
          is_active INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        INSERT INTO users_v5 (id, username, email, full_name, role, assigned_category, password_hash, is_active, created_at)
        SELECT id, username, email, full_name, role, assigned_category, password_hash, is_active, created_at
        FROM users;

        DROP TABLE users;
        ALTER TABLE users_v5 RENAME TO users;
      `);

      // Ensure an existing deployment with only a manager account has an initial admin
      const adminCount = targetDb.prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'admin'").get()?.count || 0;
      if (adminCount === 0) {
        const primary =
          targetDb.prepare("SELECT id FROM users WHERE id = 'usr_manager' AND role = 'manager'").get() ||
          targetDb.prepare("SELECT id FROM users WHERE role = 'manager' AND is_active = 1 ORDER BY created_at ASC, rowid ASC LIMIT 1").get();
        if (primary) {
          targetDb.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(primary.id);
        }
      }

      targetDb.exec(`
        CREATE TABLE IF NOT EXISTS audit_logs (
          id TEXT PRIMARY KEY,
          user_id TEXT,
          username TEXT,
          user_role TEXT,
          operation_type TEXT NOT NULL,
          entity_type TEXT,
          entity_id TEXT,
          category TEXT,
          previous_value_json TEXT,
          new_value_json TEXT,
          status TEXT NOT NULL CHECK (status IN ('success', 'failure')),
          error_message TEXT,
          ip_address TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE INDEX IF NOT EXISTS idx_audit_logs_created
          ON audit_logs (created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_audit_logs_user_op
          ON audit_logs (user_id, operation_type, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_audit_logs_entity
          ON audit_logs (entity_type, entity_id, created_at DESC);

        CREATE TRIGGER IF NOT EXISTS trg_audit_logs_no_update
        BEFORE UPDATE ON audit_logs
        BEGIN
          SELECT RAISE(ABORT, 'audit_logs is append-only and cannot be modified');
        END;

        CREATE TRIGGER IF NOT EXISTS trg_audit_logs_no_delete
        BEFORE DELETE ON audit_logs
        BEGIN
          SELECT RAISE(ABORT, 'audit_logs is append-only and cannot be deleted');
        END;
      `);
    },
    down: (targetDb) => {
      targetDb.exec(`
        DROP TRIGGER IF EXISTS trg_audit_logs_no_delete;
        DROP TRIGGER IF EXISTS trg_audit_logs_no_update;
        DROP INDEX IF EXISTS idx_audit_logs_entity;
        DROP INDEX IF EXISTS idx_audit_logs_user_op;
        DROP INDEX IF EXISTS idx_audit_logs_created;
        DROP TABLE IF EXISTS audit_logs;

        CREATE TABLE users_v4 (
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

        INSERT INTO users_v4 (id, username, email, full_name, role, assigned_category, password_hash, is_active, created_at)
        SELECT
          id,
          username,
          email,
          full_name,
          CASE WHEN role = 'admin' THEN 'manager' ELSE role END,
          assigned_category,
          password_hash,
          is_active,
          created_at
        FROM users;

        DROP TABLE users;
        ALTER TABLE users_v4 RENAME TO users;
      `);
    }
  }
,

  {
    version: 6,
    name: "006_finalized_inventory_intake",
    requiresForeignKeysOff: true,
    up: (targetDb) => {
      const columns = targetDb.prepare("PRAGMA table_info(inventory_items)").all().map((column) => column.name);
      const hasVersion = columns.includes("version");
      targetDb.exec(`
        CREATE TABLE inventory_items_v6 (
          id TEXT PRIMARY KEY,
          description TEXT NOT NULL,
          category TEXT NOT NULL REFERENCES categories(name) ON UPDATE CASCADE,
          subcategory TEXT NOT NULL,
          quantity REAL NOT NULL CHECK (quantity >= 0),
          unit TEXT NOT NULL,
          location TEXT NOT NULL,
          pack_dimension TEXT,
          status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'reconciled', 'finalized')),
          image TEXT,
          notes TEXT,
          entered_at TEXT NOT NULL,
          created_by TEXT NOT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now')),
          version INTEGER NOT NULL DEFAULT 1
        );
        INSERT INTO inventory_items_v6 (
          id, description, category, subcategory, quantity, unit, location, pack_dimension,
          status, image, notes, entered_at, created_by, created_at, updated_at, version
        )
        SELECT id, description, category, subcategory, quantity, unit, location, pack_dimension,
          CASE WHEN status = 'reconciled' THEN 'finalized' ELSE status END,
          image, notes, entered_at, created_by, created_at,
          COALESCE(updated_at, created_at), ${hasVersion ? "version" : "1"}
        FROM inventory_items;
        DROP TABLE inventory_items;
        ALTER TABLE inventory_items_v6 RENAME TO inventory_items;
        CREATE INDEX IF NOT EXISTS idx_inventory_items_status_cat_created
          ON inventory_items (status, category, created_at DESC);
      `);
    }
  }
,
  {
    version: 7,
    name: "007_intake_package_types",
    requiresForeignKeysOff: false,
    up: (targetDb) => {
      const columns = targetDb.prepare("PRAGMA table_info(inventory_items)").all().map((column) => column.name);
      targetDb.exec("CREATE TABLE IF NOT EXISTS package_types (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL COLLATE NOCASE UNIQUE, is_active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')), created_by TEXT);");
      if (!columns.includes("number_of_units")) targetDb.exec("ALTER TABLE inventory_items ADD COLUMN number_of_units INTEGER NOT NULL DEFAULT 1 CHECK (number_of_units > 0);");
      if (!columns.includes("package_type_id")) targetDb.exec("ALTER TABLE inventory_items ADD COLUMN package_type_id INTEGER REFERENCES package_types(id) ON DELETE RESTRICT;");
      if (!columns.includes("package_type_name_snapshot")) targetDb.exec("ALTER TABLE inventory_items ADD COLUMN package_type_name_snapshot TEXT;");
      const names = ["sealed plastic", "tin/bulk tin", "bosta/jute bag", "loose", "bottle/jug", "packaged box", "plastic box", "bucket", "plastic container"];
      const insert = targetDb.prepare("INSERT OR IGNORE INTO package_types (name) VALUES (?)");
      for (const name of names) insert.run(name);
      // Existing rows keep legacy pack_dimension values; no package type is inferred.
    }
  }
  ,{
    version: 11,
    name: "011_inventory_finalization_and_invoice_intake_queue",
    requiresForeignKeysOff: false,
    up: (targetDb) => {
      const inventoryCols = targetDb.prepare("PRAGMA table_info(inventory_items)").all().map((c) => c.name);
      if (!inventoryCols.includes("reconciled_at")) targetDb.exec("ALTER TABLE inventory_items ADD COLUMN reconciled_at TEXT;");
      targetDb.exec(`
        CREATE TABLE IF NOT EXISTS invoice_intakes (
          id TEXT PRIMARY KEY,
          intake_date TEXT NOT NULL,
          supplier_name TEXT,
          bill_image_path TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','reconciled')),
          reconciliation_date TEXT,
          invoice_number TEXT,
          invoice_date TEXT,
          purchase_method TEXT,
          subtotal REAL NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
          discount REAL NOT NULL DEFAULT 0 CHECK (discount >= 0),
          tax_amount REAL NOT NULL DEFAULT 0 CHECK (tax_amount >= 0),
          other_charges REAL NOT NULL DEFAULT 0 CHECK (other_charges >= 0),
          total_amount REAL NOT NULL DEFAULT 0 CHECK (total_amount >= 0),
          payments_json TEXT NOT NULL DEFAULT '[]',
          notes TEXT,
          created_by TEXT NOT NULL REFERENCES users(id),
          reconciled_by TEXT REFERENCES users(id),
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        CREATE INDEX IF NOT EXISTS idx_invoice_intakes_status_date
          ON invoice_intakes(status, intake_date DESC, created_at DESC);
      `);
    }
  }

];

export function runMigrationsOn(targetDb, options = {}) {
  const { maxVersion = Number.POSITIVE_INFINITY, filePath = null } = options;

  targetDb.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  const appliedStmt = targetDb.prepare("SELECT version FROM schema_migrations WHERE version = ?");
  const insertMigration = targetDb.prepare("INSERT INTO schema_migrations (version, name) VALUES (?, ?)");

  for (const migration of MIGRATIONS) {
    if (migration.version > maxVersion) continue;
    if (appliedStmt.get(migration.version)) continue;

    if (
      migration.version >= 3 &&
      filePath &&
      filePath !== ":memory:" &&
      existsSync(filePath) &&
      appliedStmt.get(1)
    ) {
      targetDb.raw.exec("PRAGMA wal_checkpoint(TRUNCATE);");
      const backupPath = `${filePath}.pre-v${migration.version}.bak`;
      if (!existsSync(backupPath)) {
        copyFileSync(filePath, backupPath);
      }
    }

    if (migration.requiresForeignKeysOff) {
      targetDb.raw.exec("PRAGMA foreign_keys = OFF;");
    }

    try {
      targetDb.transaction(() => {
        migration.up(targetDb);
        if (migration.requiresForeignKeysOff) {
          const fkErrors = targetDb.prepare("PRAGMA foreign_key_check;").all();
          if (fkErrors.length > 0) {
            throw new Error(`Foreign key check failed during migration v${migration.version}: ${JSON.stringify(fkErrors[0])}`);
          }
        }
        insertMigration.run(migration.version, migration.name);
      })();
    } finally {
      if (migration.requiresForeignKeysOff) {
        targetDb.raw.exec("PRAGMA foreign_keys = ON;");
      }
    }
  }
}

export function rollbackLastMigration(targetDb, targetVersion = 3) {
  const migration = MIGRATIONS.find((m) => m.version === targetVersion);
  if (!migration || typeof migration.down !== "function") {
    throw new Error(`No reversible down migration found for version ${targetVersion}`);
  }
  const applied = targetDb.prepare("SELECT version FROM schema_migrations WHERE version = ?").get(targetVersion);
  if (!applied) return false;

  if (migration.requiresForeignKeysOff) {
    targetDb.raw.exec("PRAGMA foreign_keys = OFF;");
  }
  try {
    targetDb.transaction(() => {
      migration.down(targetDb);
      const fkErrors = targetDb.prepare("PRAGMA foreign_key_check;").all();
      if (fkErrors.length > 0) {
        throw new Error(`Foreign key check failed during rollback v${targetVersion}: ${JSON.stringify(fkErrors[0])}`);
      }
      targetDb.prepare("DELETE FROM schema_migrations WHERE version = ?").run(targetVersion);
    })();
  } finally {
    if (migration.requiresForeignKeysOff) {
      targetDb.raw.exec("PRAGMA foreign_keys = ON;");
    }
  }
  return true;
}

export function seedInitialDataOn(targetDb, { includeSampleItems = true } = {}) {
  targetDb.transaction(() => {
    const categoryCount = targetDb.prepare("SELECT COUNT(*) AS count FROM categories").get()?.count || 0;
    if (categoryCount === 0) {
      const insertCategory = targetDb.prepare("INSERT INTO categories (name, description) VALUES (?, ?)");
      const insertSubcategory = targetDb.prepare("INSERT INTO subcategories (id, category_name, name) VALUES (?, ?, ?)");
      for (const [catName, subs] of Object.entries(SEED_SUBCATEGORIES)) {
        insertCategory.run(catName, `${catName} inventory category`);
        for (const subName of subs) {
          insertSubcategory.run(`SUB-${randomUUID().slice(0, 8).toUpperCase()}`, catName, subName);
        }
      }
    }

    const userCount = targetDb.prepare("SELECT COUNT(*) AS count FROM users").get()?.count || 0;
    if (userCount === 0) {
      const insertUser = targetDb.prepare(`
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
          "admin",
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

    const itemCount = targetDb.prepare("SELECT COUNT(*) AS count FROM inventory_items").get()?.count || 0;
    if (itemCount === 0 && includeSampleItems) {
      const insertItem = targetDb.prepare(`
        INSERT INTO inventory_items (id, description, category, subcategory, quantity, unit, location, pack_dimension, status, image, notes, entered_at, created_by, created_at)
        VALUES (@id, @description, @category, @subcategory, @quantity, @unit, @location, @pack_dimension, @status, @image, @notes, @entered_at, @created_by, @created_at)
      `);
      const movementCols = targetDb.prepare("PRAGMA table_info(stock_movements)").all().map((c) => c.name);
      const isV3Movements = movementCols.includes("movement_type");

      if (isV3Movements) {
        const insertMovement = targetDb.prepare(`
          INSERT INTO stock_movements (
            id, inventory_item_id, movement_type, quantity, quantity_before, quantity_after,
            source_location, destination_location, reason, reference_type, reference_id,
            created_by, created_at
          )
          VALUES (?, ?, 'STOCK_IN', ?, 0, ?, NULL, ?, 'initial intake', 'INVENTORY_INTAKE', ?, ?, ?)
        `);
        for (const item of SEED_ITEMS) {
          insertItem.run({ ...item, image: null, notes: null });
          insertMovement.run(
            randomUUID(),
            item.id,
            item.quantity,
            item.quantity,
            item.location,
            item.id,
            item.created_by,
            item.created_at
          );
        }
      } else {
        const insertMovement = targetDb.prepare(`
          INSERT INTO stock_movements (id, item_id, quantity_delta, reason, reference_id, created_by, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `);
        for (const item of SEED_ITEMS) {
          insertItem.run({ ...item, image: null, notes: null });
          insertMovement.run(randomUUID(), item.id, item.quantity, "initial intake", item.id, item.created_by, item.created_at);
        }
      }
    }
  })();
}

let cachedSqliteDb = null;

export function getSqliteDb() {
  if (cachedSqliteDb) return cachedSqliteDb;

  mkdirSync(dirname(dbPath), { recursive: true });
  const rawDb = new DatabaseSync(dbPath);
  rawDb.exec("PRAGMA journal_mode = WAL;");
  rawDb.exec("PRAGMA foreign_keys = ON;");
  rawDb.exec("PRAGMA busy_timeout = 5000;");

  const wrapper = createDbWrapper(rawDb);
  runMigrationsOn(wrapper, { filePath: dbPath });
  seedInitialDataOn(wrapper, { includeSampleItems: process.env.SEED_SAMPLE_DATA === "true" });
  cachedSqliteDb = wrapper;
  return cachedSqliteDb;
}
