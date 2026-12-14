import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { ConflictError, ValidationError } from "../../errors.js";

function escapeLikePattern(value) {
  return String(value || "").replace(/[\\%_]/g, "\\$&");
}

function mapSupplierRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    contactPerson: row.contact_person ?? null,
    phone: row.phone ?? null,
    email: row.email ?? null,
    address: row.address ?? null,
    taxId: row.tax_id ?? null,
    notes: row.notes ?? null,
    isActive: Boolean(row.is_active),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function mapInventoryRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    description: row.description,
    category: row.category,
    subcategory: row.subcategory,
    quantity: Number(row.quantity),
    unit: row.unit,
    location: row.location,
    pack_dimension: row.pack_dimension ?? null,
    packDimension: row.pack_dimension ?? null,
    numberOfUnits: Number(row.number_of_units ?? 1),
    packageTypeId: row.package_type_id ?? null,
    packageTypeName: row.package_type_name_snapshot ?? null,
    status: row.status,
    reconciledAt: row.reconciled_at ?? null,
    reconciled_at: row.reconciled_at ?? null,
    version: Number(row.version ?? 1),
    image: row.image ?? null,
    notes: row.notes ?? null,
    entered_at: row.entered_at,
    enteredAt: row.entered_at,
    created_by: row.created_by,
    createdBy: row.created_by,
    created_by_name: row.created_by_name ?? row.created_by,
    createdByName: row.created_by_name ?? row.created_by,
    created_at: row.created_at,
    createdAt: row.created_at,
    updated_at: row.updated_at,
    updatedAt: row.updated_at
  };
}

function mapStockMovementRow(row) {
  if (!row) return null;
  const delta = Math.round(((Number(row.quantity_after) - Number(row.quantity_before)) + Number.EPSILON) * 100) / 100;
  return {
    id: row.id,
    inventoryItemId: row.inventory_item_id,
    itemId: row.inventory_item_id,
    item_id: row.inventory_item_id,
    movementType: row.movement_type,
    quantity: Number(row.quantity),
    quantityDelta: delta,
    quantity_delta: delta,
    quantityBefore: Number(row.quantity_before),
    quantityAfter: Number(row.quantity_after),
    sourceLocation: row.source_location ?? null,
    destinationLocation: row.destination_location ?? null,
    reason: row.reason,
    referenceType: row.reference_type ?? null,
    referenceId: row.reference_id ?? null,
    reference_id: row.reference_id ?? null,
    createdBy: row.created_by,
    created_by: row.created_by,
    createdByName: row.created_by_name ?? row.created_by,
    createdAt: row.created_at,
    created_at: row.created_at
  };
}

function mapInvoiceRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    invoiceNumber: row.invoice_number,
    invoice_number: row.invoice_number,
    invoiceDate: row.invoice_date,
    invoice_date: row.invoice_date,
    supplierId: row.supplier_id,
    supplier: row.supplier_name ?? null,
    purchaseMethod: row.purchase_method,
    purchase_method: row.purchase_method,
    subtotal: Number(row.subtotal),
    discount: Number(row.discount),
    taxAmount: Number(row.tax_amount),
    tax_amount: Number(row.tax_amount),
    otherCharges: Number(row.other_charges),
    other_charges: Number(row.other_charges),
    totalAmount: Number(row.total_amount),
    total_amount: Number(row.total_amount),
    status: row.status,
    version: Number(row.version ?? 1),
    notes: row.notes ?? null,
    createdBy: row.created_by ?? null,
    created_by: row.created_by ?? null,
    createdAt: row.created_at,
    created_at: row.created_at,
    updatedAt: row.updated_at ?? null,
    updated_at: row.updated_at ?? null
  };
}

function mapInvoiceLineRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    invoiceId: row.invoice_id,
    inventoryItemId: row.inventory_item_id,
    description: row.description,
    invoicedQuantity: Number(row.invoiced_quantity),
    unit: row.unit,
    unitPrice: Number(row.unit_price),
    discount: Number(row.discount),
    taxAmount: Number(row.tax_amount),
    lineTotal: Number(row.line_total),
    receivedQuantity: row.received_quantity !== null && row.received_quantity !== undefined ? Number(row.received_quantity) : null,
    verificationStatus: row.verification_status,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function mapInvoiceIntakeRow(row) {
  if(!row)return null;
  return {
    id:row.id,intakeDate:row.intake_date,supplierName:row.supplier_name ?? null,
    billImagePath:row.bill_image_path,status:row.status,reconciliationDate:row.reconciliation_date ?? null,
    invoiceNumber:row.invoice_number ?? null,invoiceDate:row.invoice_date ?? null,purchaseMethod:row.purchase_method ?? null,
    subtotal:Number(row.subtotal || 0),discount:Number(row.discount || 0),taxAmount:Number(row.tax_amount || 0),
    otherCharges:Number(row.other_charges || 0),totalAmount:Number(row.total_amount || 0),
    payments:JSON.parse(row.payments_json || "[]"),notes:row.notes ?? null,
    createdBy:row.created_by,reconciledBy:row.reconciled_by ?? null,createdAt:row.created_at,updatedAt:row.updated_at
  };
}

function mapPaymentRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    invoiceId: row.invoice_id,
    invoice_id: row.invoice_id,
    paymentDate: row.payment_date,
    payment_date: row.payment_date,
    paymentMethod: row.payment_method,
    payment_method: row.payment_method,
    paymentSource: row.payment_source,
    payment_source: row.payment_source,
    amount: Number(row.amount),
    transactionReference: row.transaction_reference ?? null,
    transaction_reference: row.transaction_reference ?? null,
    createdBy: row.created_by ?? null,
    createdAt: row.created_at,
    created_at: row.created_at,
    updatedAt: row.updated_at ?? null
  };
}

export function createSqliteRepositories(db) {
  const txStorage = new AsyncLocalStorage();
  let txQueue = Promise.resolve();

  function runSerialized(fn) {
    if (txStorage.getStore()) {
      return Promise.resolve().then(fn);
    }
    const next = txQueue.then(fn, fn);
    txQueue = next.catch(() => {});
    return next;
  }

  const transactionManager = {
    async runInTransaction(fn) {
      if (txStorage.getStore()) {
        return await fn();
      }

      return runSerialized(async () => {
        db.raw.exec("BEGIN IMMEDIATE;");
        try {
          const result = await txStorage.run(true, () => fn());
          db.raw.exec("COMMIT;");
          return result;
        } catch (err) {
          try {
            db.raw.exec("ROLLBACK;");
          } catch (rollbackErr) {
            console.error("SQLite transaction ROLLBACK failed:", rollbackErr);
          }
          throw err;
        }
      });
    }
  };

  const health = {
    async ping() {
      return runSerialized(() => {
        db.prepare("SELECT 1 AS ok").get();
        return { ok: true, adapter: "sqlite" };
      });
    }
  };

  const users = {
    async count() {
      return runSerialized(() => db.prepare("SELECT COUNT(*) AS count FROM users").get()?.count || 0);
    },
    async countByRole(role, { activeOnly = true } = {}) {
      return runSerialized(() => {
        if (activeOnly) {
          return db.prepare("SELECT COUNT(*) AS count FROM users WHERE role = ? AND is_active = 1").get(role)?.count || 0;
        }
        return db.prepare("SELECT COUNT(*) AS count FROM users WHERE role = ?").get(role)?.count || 0;
      });
    },
    async findById(id) {
      return runSerialized(() =>
        db
          .prepare("SELECT id, username, email, full_name, role, assigned_category, is_active, created_at FROM users WHERE id = ?")
          .get(id)
      );
    },
    async findByIdentifier(identifier) {
      return runSerialized(() =>
        db
          .prepare("SELECT * FROM users WHERE lower(username) = lower(?) OR lower(email) = lower(?)")
          .get(identifier, identifier)
      );
    },
    async listAll() {
      return runSerialized(() =>
        db
          .prepare("SELECT id, username, email, full_name, role, assigned_category, is_active, created_at FROM users ORDER BY created_at ASC")
          .all()
      );
    },
    async create({ id, username, email, fullName, role, assignedCategory, passwordHash }) {
      return runSerialized(() => {
        try {
          db.prepare(`
            INSERT INTO users (id, username, email, full_name, role, assigned_category, password_hash)
            VALUES (?, ?, ?, ?, ?, ?, ?)
          `).run(id, username, email, fullName, role, assignedCategory ?? null, passwordHash);
          return db
            .prepare("SELECT id, username, email, full_name, role, assigned_category, is_active, created_at FROM users WHERE id = ?")
            .get(id);
        } catch (err) {
          if (err?.message?.includes("UNIQUE constraint failed: users")) {
            throw new ConflictError("A user with that username or email already exists");
          }
          throw err;
        }
      });
    },
    async update(id, fields) {
      return runSerialized(() => {
        const existing = db.prepare("SELECT * FROM users WHERE id = ?").get(id);
        if (!existing) return null;
        try {
          db.prepare(`
            UPDATE users
            SET full_name = ?,
                role = ?,
                assigned_category = ?,
                is_active = ?,
                password_hash = ?
            WHERE id = ?
          `).run(
            fields.fullName !== undefined ? fields.fullName : existing.full_name,
            fields.role !== undefined ? fields.role : existing.role,
            fields.assignedCategory !== undefined ? fields.assignedCategory : existing.assigned_category,
            fields.isActive !== undefined ? (fields.isActive ? 1 : 0) : existing.is_active,
            fields.passwordHash !== undefined ? fields.passwordHash : existing.password_hash,
            id
          );
          return db
            .prepare("SELECT id, username, email, full_name, role, assigned_category, is_active, created_at FROM users WHERE id = ?")
            .get(id);
        } catch (err) {
          if (err?.message?.includes("UNIQUE constraint failed: users")) {
            throw new ConflictError("A user with that username or email already exists");
          }
          throw err;
        }
      });
    },
    async purgeExpiredSessions(nowIso) {
      return runSerialized(() => {
        db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(nowIso);
      });
    },
    async createSession({ tokenHash, userId, expiresAt }) {
      return runSerialized(() => {
        db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)").run(
          tokenHash,
          userId,
          expiresAt
        );
      });
    },
    async findSessionWithUser(tokenHash) {
      return runSerialized(() =>
        db
          .prepare(`
            SELECT
              s.token_hash,
              s.expires_at,
              u.id,
              u.username,
              u.email,
              u.full_name,
              u.role,
              u.assigned_category,
              u.is_active,
              u.created_at
            FROM sessions s
            JOIN users u ON u.id = s.user_id
            WHERE s.token_hash = ?
          `)
          .get(tokenHash)
      );
    },
    async deleteSession(tokenHash) {
      if (!tokenHash) return;
      return runSerialized(() => {
        db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(tokenHash);
      });
    },
    async deleteSessionsByUserId(userId) {
      if (!userId) return;
      return runSerialized(() => {
        db.prepare("DELETE FROM sessions WHERE user_id = ?").run(userId);
      });
    }
  };

  const categories = {
    async exists(name) {
      return runSerialized(() => Boolean(db.prepare("SELECT name FROM categories WHERE lower(trim(name)) = lower(trim(?))").get(String(name || "").trim())));
    },
    async listCategories() {
      return runSerialized(() => {
        const rows = db.prepare(`
          SELECT c.name AS category_name, c.description, c.created_at,
            sc.id AS subcategory_id, sc.name AS subcategory_name
          FROM categories c
          LEFT JOIN subcategories sc ON sc.category_name = c.name
          ORDER BY c.rowid ASC, sc.rowid ASC
        `).all();
        const map = new Map();
        for (const row of rows) {
          if (!map.has(row.category_name)) map.set(row.category_name, {
            id: row.category_name, name: row.category_name, description: row.description ?? null,
            createdAt: row.created_at, subcategories: []
          });
          if (row.subcategory_id) map.get(row.category_name).subcategories.push({
            id: row.subcategory_id, name: row.subcategory_name
          });
        }
        return [...map.values()];
      });
    },
    async createCategory({ name, description = null }) {
      return runSerialized(() => {
        const cleanName = String(name || "").trim();
        try {
          db.prepare("INSERT INTO categories (name, description) VALUES (?, ?)").run(cleanName, description || null);
        } catch (error) {
          if (String(error.message || "").includes("UNIQUE")) throw new ConflictError(`Category '${cleanName}' already exists`);
          throw error;
        }
        return { id: cleanName, name: cleanName, description: description || null, subcategories: [] };
      });
    },
    async updateCategory(id, fields) {
      return transactionManager.runInTransaction(async () => runSerialized(() => {
        const oldName = String(id);
        const existing = db.prepare("SELECT name, description FROM categories WHERE name = ?").get(oldName);
        if (!existing) return null;
        const nextName = fields.name !== undefined ? String(fields.name).trim() : oldName;
        const nextDescription = fields.description !== undefined ? fields.description : existing.description;
        if (nextName !== oldName) {
          const duplicate = db.prepare("SELECT name FROM categories WHERE lower(trim(name)) = lower(trim(?))").get(nextName);
          if (duplicate) throw new ConflictError(`Category '${nextName}' already exists`);
          db.prepare("INSERT INTO categories (name, description) VALUES (?, ?)").run(nextName, nextDescription || null);
          db.prepare("UPDATE subcategories SET category_name = ? WHERE category_name = ?").run(nextName, oldName);
          db.prepare("UPDATE inventory_items SET category = ? WHERE category = ?").run(nextName, oldName);
          db.prepare("UPDATE users SET assigned_category = ? WHERE assigned_category = ?").run(nextName, oldName);
          db.prepare("DELETE FROM categories WHERE name = ?").run(oldName);
        } else {
          db.prepare("UPDATE categories SET description = ? WHERE name = ?").run(nextDescription || null, oldName);
        }
        return { id: nextName, name: nextName, description: nextDescription || null };
      }));
    },
    async deleteCategory(id) {
      return transactionManager.runInTransaction(async () => runSerialized(() => {
        const name = String(id);
        const existing = db.prepare("SELECT name, description FROM categories WHERE name = ?").get(name);
        if (!existing) return null;
        const usage = db.prepare("SELECT COUNT(*) AS count FROM inventory_items WHERE category = ?").get(name)?.count || 0;
        const assignments = db.prepare("SELECT COUNT(*) AS count FROM users WHERE assigned_category = ?").get(name)?.count || 0;
        if (Number(usage) > 0 || Number(assignments) > 0) throw new ConflictError("This category is still referenced by inventory items or team accounts and cannot be deleted.");
        db.prepare("DELETE FROM subcategories WHERE category_name = ?").run(name);
        db.prepare("DELETE FROM categories WHERE name = ?").run(name);
        return { id: name, ...existing };
      }));
    },
    async updateSubcategory(id, { name }) {
      return transactionManager.runInTransaction(async () => runSerialized(() => {
        const existing = db.prepare("SELECT id, category_name, name FROM subcategories WHERE id = ?").get(String(id));
        if (!existing) return null;
        const cleanName = String(name || "").trim();
        const duplicate = db.prepare("SELECT id FROM subcategories WHERE category_name = ? AND lower(trim(name)) = lower(trim(?)) AND id <> ?")
          .get(existing.category_name, cleanName, String(id));
        if (duplicate) throw new ConflictError("That subcategory already exists in this category.");
        db.prepare("UPDATE subcategories SET name = ? WHERE id = ?").run(cleanName, String(id));
        db.prepare("UPDATE inventory_items SET subcategory = ? WHERE category = ? AND subcategory = ?")
          .run(cleanName, existing.category_name, existing.name);
        return { id: String(id), name: cleanName, category: existing.category_name };
      }));
    },
    async deleteSubcategory(id) {
      return transactionManager.runInTransaction(async () => runSerialized(() => {
        const existing = db.prepare("SELECT id, category_name, name FROM subcategories WHERE id = ?").get(String(id));
        if (!existing) return null;
        const usage = db.prepare("SELECT COUNT(*) AS count FROM inventory_items WHERE category = ? AND subcategory = ?")
          .get(existing.category_name, existing.name)?.count || 0;
        if (Number(usage) > 0) throw new ConflictError("This subcategory is already used by inventory items and cannot be deleted.");
        db.prepare("DELETE FROM subcategories WHERE id = ?").run(String(id));
        return { id: String(id), name: existing.name, category: existing.category_name };
      }));
    },
    async listSubcategoriesMap() {
      return runSerialized(() => {
        const catRows = db.prepare("SELECT name FROM categories ORDER BY rowid ASC").all();
        const subRows = db.prepare("SELECT category_name, name FROM subcategories ORDER BY rowid ASC").all();
        const map = {};
        for (const cat of catRows) map[cat.name] = [];
        for (const row of subRows) {
          if (!map[row.category_name]) map[row.category_name] = [];
          map[row.category_name].push(row.name);
        }
        return map;
      });
    },
    async findCanonicalSubcategory(categoryName, subcategoryName) {
      return runSerialized(() => {
        const row = db
          .prepare("SELECT name FROM subcategories WHERE category_name = ? AND lower(name) = lower(?)")
          .get(String(categoryName || "").trim(), String(subcategoryName || "").trim());
        return row ? row.name : null;
      });
    },
    async addSubcategory(categoryName, subcategoryName) {
      return transactionManager.runInTransaction(async () => {
        const cleanCategory = String(categoryName || "").trim();
        const cleanSub = String(subcategoryName || "").trim();
        const categoryExists = await this.exists(cleanCategory);
        if (!categoryExists) throw new ValidationError(`Unknown category: ${cleanCategory}`);
        const existing = await this.findCanonicalSubcategory(cleanCategory, cleanSub);
        if (!existing) {
          db.prepare("INSERT INTO subcategories (id, category_name, name) VALUES (?, ?, ?)")
            .run(`SUB-${randomUUID().slice(0, 8).toUpperCase()}`, cleanCategory, cleanSub);
        }
        const list = db.prepare("SELECT name FROM subcategories WHERE category_name = ? ORDER BY rowid ASC")
          .all(cleanCategory).map((r) => r.name);
        return { category: cleanCategory, subcategories: list, added: existing || cleanSub, alreadyExists: Boolean(existing) };
      });
    }
  };

  const packageTypes = {
    async list({ activeOnly = true } = {}) {
      return runSerialized(() => db.prepare("SELECT id,name,is_active,created_at,updated_at FROM package_types WHERE (? = 0 OR is_active = 1) ORDER BY name COLLATE NOCASE").all(activeOnly ? 1 : 0).map(row => ({ id:Number(row.id), name:row.name, isActive:Boolean(row.is_active), createdAt:row.created_at, updatedAt:row.updated_at })));
    },
    async findActiveById(id) {
      return runSerialized(() => { const row=db.prepare("SELECT id,name,is_active FROM package_types WHERE id=? AND is_active=1").get(Number(id)); return row ? {id:Number(row.id),name:row.name,isActive:Boolean(row.is_active)} : null; });
    },
    async create({name,createdBy=null}) {
      return runSerialized(() => { try { const result=db.prepare("INSERT INTO package_types(name,created_by) VALUES(?,?)").run(String(name).trim(),createdBy); return {id:Number(result.lastInsertRowid),name:String(name).trim(),isActive:true}; } catch(err) { if(String(err.message||"").includes("UNIQUE")) throw new ConflictError("That package type already exists"); throw err; } });
    },
    async update(id,{name}) {
      return runSerialized(() => { try { const result=db.prepare("UPDATE package_types SET name=?,updated_at=datetime('now') WHERE id=?").run(String(name).trim(),Number(id)); if(!result.changes)return null; return {id:Number(id),name:String(name).trim(),isActive:true}; } catch(err) { if(String(err.message||"").includes("UNIQUE")) throw new ConflictError("That package type already exists"); throw err; } });
    },
    async deactivate(id) {
      return runSerialized(() => { const row=db.prepare("SELECT id,name FROM package_types WHERE id=?").get(Number(id)); if(!row)return null; db.prepare("UPDATE package_types SET is_active=0,updated_at=datetime('now') WHERE id=?").run(Number(id)); return {id:Number(row.id),name:row.name,isActive:false}; });
    }
  };
  const suppliers = {
    async list({ search = "", activeOnly = false } = {}) {
      return runSerialized(() => {
        const cleanQuery = String(search || "").trim();
        const rows = db
          .prepare(`
            SELECT *
            FROM suppliers
            WHERE (@activeOnly = 0 OR is_active = 1)
              AND (@query = '' OR name LIKE @like ESCAPE '\\' OR COALESCE(contact_person, '') LIKE @like ESCAPE '\\' OR COALESCE(phone, '') LIKE @like ESCAPE '\\' OR COALESCE(email, '') LIKE @like ESCAPE '\\' OR COALESCE(tax_id, '') LIKE @like ESCAPE '\\')
            ORDER BY name COLLATE NOCASE ASC
          `)
          .all({
            activeOnly: activeOnly ? 1 : 0,
            query: cleanQuery,
            like: `%${escapeLikePattern(cleanQuery)}%`
          });
        return rows.map(mapSupplierRow);
      });
    },
    async findById(id) {
      return runSerialized(() => {
        const row = db.prepare("SELECT * FROM suppliers WHERE id = ?").get(id);
        return mapSupplierRow(row);
      });
    },
    async findByName(name) {
      return runSerialized(() => {
        const cleanName = String(name || "").trim();
        if (!cleanName) return null;
        const row = db
          .prepare("SELECT * FROM suppliers WHERE lower(trim(name)) = lower(trim(?))")
          .get(cleanName);
        return mapSupplierRow(row);
      });
    },
    async create({ id, name, contactPerson = null, phone = null, email = null, address = null, taxId = null, notes = null, isActive = true }) {
      return runSerialized(() => {
        const supId = id || `SUP-${randomUUID().slice(0, 8).toUpperCase()}`;
        try {
          db.prepare(`
            INSERT INTO suppliers (id, name, contact_person, phone, email, address, tax_id, notes, is_active)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            supId,
            String(name).trim(),
            contactPerson || null,
            phone || null,
            email || null,
            address || null,
            taxId || null,
            notes || null,
            isActive ? 1 : 0
          );
          return mapSupplierRow(db.prepare("SELECT * FROM suppliers WHERE id = ?").get(supId));
        } catch (err) {
          if (err?.message?.includes("UNIQUE constraint failed")) {
            throw new ConflictError(`Supplier '${String(name).trim()}' already exists`);
          }
          throw err;
        }
      });
    },
    async update(id, fields) {
      return runSerialized(() => {
        const existing = mapSupplierRow(db.prepare("SELECT * FROM suppliers WHERE id = ?").get(id));
        if (!existing) return null;
        try {
          db.prepare(`
            UPDATE suppliers
            SET name = ?,
                contact_person = ?,
                phone = ?,
                email = ?,
                address = ?,
                tax_id = ?,
                notes = ?,
                is_active = ?,
                updated_at = datetime('now')
            WHERE id = ?
          `).run(
            fields.name !== undefined ? String(fields.name).trim() : existing.name,
            fields.contactPerson !== undefined ? fields.contactPerson : existing.contactPerson,
            fields.phone !== undefined ? fields.phone : existing.phone,
            fields.email !== undefined ? fields.email : existing.email,
            fields.address !== undefined ? fields.address : existing.address,
            fields.taxId !== undefined ? fields.taxId : existing.taxId,
            fields.notes !== undefined ? fields.notes : existing.notes,
            fields.isActive !== undefined ? (fields.isActive ? 1 : 0) : (existing.isActive ? 1 : 0),
            id
          );
          return mapSupplierRow(db.prepare("SELECT * FROM suppliers WHERE id = ?").get(id));
        } catch (err) {
          if (err?.message?.includes("UNIQUE constraint failed")) {
            throw new ConflictError(`Supplier '${String(fields.name).trim()}' already exists`);
          }
          throw err;
        }
      });
    }
  };

  const inventory = {
    async search({ query = "", status = null, category = null } = {}) {
      return runSerialized(() => {
        const cleanQuery = String(query || "").trim();
        const rows = db
          .prepare(`
            SELECT i.*, u.full_name AS created_by_name
            FROM inventory_items i
            LEFT JOIN users u ON u.id = i.created_by
            WHERE (@query = '' OR i.description LIKE @like ESCAPE '\\' OR i.category LIKE @like ESCAPE '\\' OR i.subcategory LIKE @like ESCAPE '\\' OR i.location LIKE @like ESCAPE '\\' OR COALESCE(i.notes, '') LIKE @like ESCAPE '\\')
              AND (@status IS NULL OR i.status = @status)
              AND (@category IS NULL OR i.category = @category)
            ORDER BY i.created_at DESC, i.rowid DESC
          `)
          .all({
            query: cleanQuery,
            like: `%${escapeLikePattern(cleanQuery)}%`,
            status: status || null,
            category: category || null
          });
        return rows.map(mapInventoryRow);
      });
    },
    async findById(id) {
      return runSerialized(() => {
        const row = db
          .prepare(`
            SELECT i.*, u.full_name AS created_by_name
            FROM inventory_items i
            LEFT JOIN users u ON u.id = i.created_by
            WHERE i.id = ?
          `)
          .get(id);
        return mapInventoryRow(row);
      });
    },
    async create({
      id,
      description,
      category,
      subcategory,
      quantity = 0,
      unit,
      location,
      packDimension = null,
      numberOfUnits = 1,
      packageTypeId = null,
      packageTypeName = null,
      status = "pending",
      image = null,
      notes = null,
      enteredAt,
      createdBy
    }) {
      return runSerialized(() => {
        db.prepare(`
          INSERT INTO inventory_items (
            id, description, category, subcategory, quantity, unit, location,
            pack_dimension, number_of_units, package_type_id, package_type_name_snapshot, status, version, image, notes, entered_at, created_by
          )
          VALUES (
            @id, @description, @category, @subcategory, @quantity, @unit, @location,
            @packDimension, @numberOfUnits, @packageTypeId, @packageTypeName, @status, 1, @image, @notes, @enteredAt, @createdBy
          )
        `).run({
          id,
          description,
          category,
          subcategory,
          quantity,
          unit,
          location,
          packDimension: packDimension || null,
          numberOfUnits,
          packageTypeId,
          packageTypeName,
          status,
          image: image || null,
          notes: notes || null,
          enteredAt,
          createdBy
        });
        return mapInventoryRow(
          db
            .prepare(`
              SELECT i.*, u.full_name AS created_by_name
              FROM inventory_items i
              LEFT JOIN users u ON u.id = i.created_by
              WHERE i.id = ?
            `)
            .get(id)
        );
      });
    },
    async updateDetails(id, fields) {
      return runSerialized(() => {
        const existing = mapInventoryRow(
          db
            .prepare(`
              SELECT i.*, u.full_name AS created_by_name
              FROM inventory_items i
              LEFT JOIN users u ON u.id = i.created_by
              WHERE i.id = ?
            `)
            .get(id)
        );
        if (!existing) return null;
        const result = db.prepare(`
          UPDATE inventory_items
          SET description = ?,
              category = ?,
              subcategory = ?,
              unit = ?,
              location = ?,
              pack_dimension = ?,
              number_of_units = COALESCE(?, number_of_units),
              package_type_id = COALESCE(?, package_type_id),
              package_type_name_snapshot = COALESCE(?, package_type_name_snapshot),
              image = ?,
              notes = ?,
              version = version + 1,
              updated_at = datetime('now')
          WHERE id = ?
            AND (? IS NULL OR version = ?)
        `).run(
          fields.description !== undefined ? fields.description : existing.description,
          fields.category !== undefined ? fields.category : existing.category,
          fields.subcategory !== undefined ? fields.subcategory : existing.subcategory,
          fields.unit !== undefined ? fields.unit : existing.unit,
          fields.location !== undefined ? fields.location : existing.location,
          fields.packDimension !== undefined ? fields.packDimension : existing.packDimension,
          fields.numberOfUnits !== undefined ? Number(fields.numberOfUnits) : null,
          fields.packageTypeId !== undefined ? fields.packageTypeId : null,
          fields.packageTypeName !== undefined ? fields.packageTypeName : null,
          fields.image !== undefined ? fields.image : existing.image,
          fields.notes !== undefined ? fields.notes : existing.notes,
          id,
          fields.expectedVersion !== undefined ? Number(fields.expectedVersion) : null,
          fields.expectedVersion !== undefined ? Number(fields.expectedVersion) : null
        );
        if (result.changes === 0) {
          throw new ConflictError("Concurrent item update detected; please retry");
        }
        return mapInventoryRow(
          db
            .prepare(`
              SELECT i.*, u.full_name AS created_by_name
              FROM inventory_items i
              LEFT JOIN users u ON u.id = i.created_by
              WHERE i.id = ?
            `)
            .get(id)
        );
      });
    },
    async setQuantityAndStatus(id, { quantity, status, reconciledAt = null, expectedQuantity = undefined, expectedVersion = undefined }) {
      return runSerialized(() => {
        const existing = mapInventoryRow(
          db
            .prepare(`
              SELECT i.*, u.full_name AS created_by_name
              FROM inventory_items i
              LEFT JOIN users u ON u.id = i.created_by
              WHERE i.id = ?
            `)
            .get(id)
        );
        if (!existing) return null;
        const result = db.prepare(`
          UPDATE inventory_items
          SET quantity = @quantity,
              status = COALESCE(@status, status),
              reconciled_at = CASE WHEN @status = 'reconciled' THEN COALESCE(@reconciledAt, reconciled_at, datetime('now')) ELSE reconciled_at END,
              version = version + 1,
              updated_at = datetime('now')
          WHERE id = @id
            AND (@expectedQuantity IS NULL OR ABS(quantity - @expectedQuantity) < 0.0001)
            AND (@expectedVersion IS NULL OR version = @expectedVersion)
        `).run({
          id,
          quantity,
          status: status ?? null,
          reconciledAt: reconciledAt || null,
          expectedQuantity: expectedQuantity !== undefined ? Number(expectedQuantity) : null,
          expectedVersion: expectedVersion !== undefined ? Number(expectedVersion) : null
        });
        if (result.changes === 0) {
          throw new ConflictError("Concurrent stock modification detected; please retry");
        }
        return mapInventoryRow(
          db
            .prepare(`
              SELECT i.*, u.full_name AS created_by_name
              FROM inventory_items i
              LEFT JOIN users u ON u.id = i.created_by
              WHERE i.id = ?
            `)
            .get(id)
        );
      });
    }
  };

  const stockMovements = {
    async create({
      id,
      inventoryItemId,
      movementType,
      quantity,
      quantityBefore,
      quantityAfter,
      sourceLocation = null,
      destinationLocation = null,
      reason,
      referenceType = null,
      referenceId = null,
      createdBy
    }) {
      return runSerialized(() => {
        const movId = id || randomUUID();
        db.prepare(`
          INSERT INTO stock_movements (
            id, inventory_item_id, movement_type, quantity, quantity_before, quantity_after,
            source_location, destination_location, reason, reference_type, reference_id, created_by
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          movId,
          inventoryItemId,
          movementType,
          quantity,
          quantityBefore,
          quantityAfter,
          sourceLocation || null,
          destinationLocation || null,
          reason,
          referenceType || null,
          referenceId || null,
          createdBy
        );
        const row = db
          .prepare(`
            SELECT m.*, u.full_name AS created_by_name
            FROM stock_movements m
            LEFT JOIN users u ON u.id = m.created_by
            WHERE m.id = ?
          `)
          .get(movId);
        return mapStockMovementRow(row);
      });
    },
    async findById(id) {
      return runSerialized(() => {
        const row = db
          .prepare(`
            SELECT m.*, u.full_name AS created_by_name
            FROM stock_movements m
            LEFT JOIN users u ON u.id = m.created_by
            WHERE m.id = ?
          `)
          .get(id);
        return mapStockMovementRow(row);
      });
    },
    async listByItemId(inventoryItemId) {
      return runSerialized(() => {
        const rows = db
          .prepare(`
            SELECT m.*, u.full_name AS created_by_name
            FROM stock_movements m
            LEFT JOIN users u ON u.id = m.created_by
            WHERE m.inventory_item_id = ?
            ORDER BY m.created_at DESC, m.rowid DESC
          `)
          .all(inventoryItemId);
        return rows.map(mapStockMovementRow);
      });
    }
  };

  const purchaseInvoices = {
    async list({ supplierId = null, status = null, search = "" } = {}) {
      return runSerialized(() => {
        const cleanSearch = String(search || "").trim();
        const rows = db
          .prepare(`
            SELECT pi.*, s.name AS supplier_name
            FROM purchase_invoices pi
            JOIN suppliers s ON s.id = pi.supplier_id
            WHERE (@supplierId IS NULL OR pi.supplier_id = @supplierId)
              AND (@status IS NULL OR pi.status = @status)
              AND (@search = '' OR pi.invoice_number LIKE @like ESCAPE '\\' OR s.name LIKE @like ESCAPE '\\' OR COALESCE(pi.notes, '') LIKE @like ESCAPE '\\')
            ORDER BY pi.invoice_date DESC, pi.created_at DESC, pi.rowid DESC
          `)
          .all({
            supplierId: supplierId || null,
            status: status || null,
            search: cleanSearch,
            like: `%${escapeLikePattern(cleanSearch)}%`
          });
        return rows.map(mapInvoiceRow);
      });
    },
    async findById(id) {
      return runSerialized(() => {
        const row = db
          .prepare(`
            SELECT pi.*, s.name AS supplier_name
            FROM purchase_invoices pi
            JOIN suppliers s ON s.id = pi.supplier_id
            WHERE pi.id = ?
          `)
          .get(id);
        return mapInvoiceRow(row);
      });
    },
    async findByInvoiceNumber(invoiceNumber) {
      return runSerialized(() => {
        const row = db
          .prepare(`
            SELECT pi.*, s.name AS supplier_name
            FROM purchase_invoices pi
            JOIN suppliers s ON s.id = pi.supplier_id
            WHERE pi.invoice_number = ?
          `)
          .get(invoiceNumber);
        return mapInvoiceRow(row);
      });
    },
    async listByItemId(inventoryItemId) {
      return runSerialized(() => {
        const rows = db
          .prepare(`
            SELECT DISTINCT pi.*, s.name AS supplier_name
            FROM purchase_invoices pi
            JOIN suppliers s ON s.id = pi.supplier_id
            JOIN purchase_invoice_lines l ON l.invoice_id = pi.id
            WHERE l.inventory_item_id = ?
            ORDER BY pi.created_at DESC, pi.rowid DESC
          `)
          .all(inventoryItemId);
        return rows.map(mapInvoiceRow);
      });
    },
    async findLatestByItemId(inventoryItemId) {
      return runSerialized(() => {
        const row = db
          .prepare(`
            SELECT pi.*, s.name AS supplier_name
            FROM purchase_invoices pi
            JOIN suppliers s ON s.id = pi.supplier_id
            JOIN purchase_invoice_lines l ON l.invoice_id = pi.id
            WHERE l.inventory_item_id = ?
            ORDER BY pi.created_at DESC, pi.rowid DESC
            LIMIT 1
          `)
          .get(inventoryItemId);
        return mapInvoiceRow(row);
      });
    },
    async create({
      id,
      invoiceNumber,
      invoiceDate,
      supplierId,
      purchaseMethod,
      subtotal,
      discount,
      taxAmount,
      otherCharges,
      totalAmount,
      status = "pending",
      notes = null,
      createdBy = null
    }) {
      return runSerialized(() => {
        const invId = id || `INV-${randomUUID().slice(0, 8).toUpperCase()}`;
        try {
          db.prepare(`
            INSERT INTO purchase_invoices (
              id, invoice_number, invoice_date, supplier_id, purchase_method,
              subtotal, discount, tax_amount, other_charges, total_amount,
              status, version, notes, created_by
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
          `).run(
            invId,
            invoiceNumber,
            invoiceDate,
            supplierId,
            purchaseMethod,
            subtotal,
            discount,
            taxAmount,
            otherCharges,
            totalAmount,
            status,
            notes || null,
            createdBy || null
          );
          const row = db
            .prepare(`
              SELECT pi.*, s.name AS supplier_name
              FROM purchase_invoices pi
              JOIN suppliers s ON s.id = pi.supplier_id
              WHERE pi.id = ?
            `)
            .get(invId);
          return mapInvoiceRow(row);
        } catch (err) {
          if (err?.message?.includes("UNIQUE constraint failed: purchase_invoices.invoice_number")) {
            throw new ConflictError("Duplicate invoice number: an invoice with this number already exists");
          }
          throw err;
        }
      });
    },
    async update(id, fields) {
      return runSerialized(() => {
        const existingRow = db
          .prepare(`
            SELECT pi.*, s.name AS supplier_name
            FROM purchase_invoices pi
            JOIN suppliers s ON s.id = pi.supplier_id
            WHERE pi.id = ?
          `)
          .get(id);
        const existing = mapInvoiceRow(existingRow);
        if (!existing) return null;
        try {
          const expectedVersion = fields.expectedVersion !== undefined ? Number(fields.expectedVersion) : null;
          const result = db.prepare(`
            UPDATE purchase_invoices
            SET invoice_number = ?,
                invoice_date = ?,
                supplier_id = ?,
                purchase_method = ?,
                subtotal = ?,
                discount = ?,
                tax_amount = ?,
                other_charges = ?,
                total_amount = ?,
                status = ?,
                notes = ?,
                version = version + 1,
                updated_at = datetime('now')
            WHERE id = ?
              AND (? IS NULL OR version = ?)
          `).run(
            fields.invoiceNumber !== undefined ? fields.invoiceNumber : existing.invoiceNumber,
            fields.invoiceDate !== undefined ? fields.invoiceDate : existing.invoiceDate,
            fields.supplierId !== undefined ? fields.supplierId : existing.supplierId,
            fields.purchaseMethod !== undefined ? fields.purchaseMethod : existing.purchaseMethod,
            fields.subtotal !== undefined ? fields.subtotal : existing.subtotal,
            fields.discount !== undefined ? fields.discount : existing.discount,
            fields.taxAmount !== undefined ? fields.taxAmount : existing.taxAmount,
            fields.otherCharges !== undefined ? fields.otherCharges : existing.otherCharges,
            fields.totalAmount !== undefined ? fields.totalAmount : existing.totalAmount,
            fields.status !== undefined ? fields.status : existing.status,
            fields.notes !== undefined ? fields.notes : existing.notes,
            id,
            expectedVersion,
            expectedVersion
          );
          if (result.changes === 0) {
            throw new ConflictError("Concurrent invoice modification detected; please retry");
          }
          const updatedRow = db
            .prepare(`
              SELECT pi.*, s.name AS supplier_name
              FROM purchase_invoices pi
              JOIN suppliers s ON s.id = pi.supplier_id
              WHERE pi.id = ?
            `)
            .get(id);
          return mapInvoiceRow(updatedRow);
        } catch (err) {
          if (err?.message?.includes("UNIQUE constraint failed: purchase_invoices.invoice_number")) {
            throw new ConflictError("Duplicate invoice number: an invoice with this number already exists");
          }
          throw err;
        }
      });
    },
    async listLinesByInvoiceId(invoiceId) {
      return runSerialized(() => {
        const rows = db
          .prepare("SELECT * FROM purchase_invoice_lines WHERE invoice_id = ? ORDER BY created_at ASC, rowid ASC")
          .all(invoiceId);
        return rows.map(mapInvoiceLineRow);
      });
    },
    async listLinesByItemId(inventoryItemId) {
      return runSerialized(() => {
        const rows = db
          .prepare("SELECT * FROM purchase_invoice_lines WHERE inventory_item_id = ? ORDER BY created_at DESC, rowid DESC")
          .all(inventoryItemId);
        return rows.map(mapInvoiceLineRow);
      });
    },
    async insertLines(invoiceId, lines) {
      return transactionManager.runInTransaction(async () => {
        const stmt = db.prepare(`
          INSERT INTO purchase_invoice_lines (
            id, invoice_id, inventory_item_id, description, invoiced_quantity, unit,
            unit_price, discount, tax_amount, line_total, received_quantity, verification_status
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const line of lines) {
          stmt.run(
            line.id || `LINE-${randomUUID().slice(0, 8).toUpperCase()}`,
            invoiceId,
            line.inventoryItemId,
            line.description,
            line.invoicedQuantity,
            line.unit,
            line.unitPrice,
            line.discount ?? 0,
            line.taxAmount ?? 0,
            line.lineTotal,
            line.receivedQuantity ?? null,
            line.verificationStatus || "pending"
          );
        }
        return db
          .prepare("SELECT * FROM purchase_invoice_lines WHERE invoice_id = ? ORDER BY created_at ASC, rowid ASC")
          .all(invoiceId)
          .map(mapInvoiceLineRow);
      });
    },
    async replaceLines(invoiceId, lines) {
      return transactionManager.runInTransaction(async () => {
        db.prepare("DELETE FROM purchase_invoice_lines WHERE invoice_id = ?").run(invoiceId);
        return this.insertLines(invoiceId, lines);
      });
    },
    async listPaymentsByInvoiceId(invoiceId) {
      return runSerialized(() => {
        const rows = db
          .prepare("SELECT * FROM payments WHERE invoice_id = ? ORDER BY payment_date ASC, rowid ASC")
          .all(invoiceId);
        return rows.map(mapPaymentRow);
      });
    },
    async addPayment({
      id,
      invoiceId,
      paymentDate,
      paymentMethod,
      paymentSource,
      amount,
      transactionReference = null,
      createdBy = null
    }) {
      return runSerialized(() => {
        const payId = id || randomUUID();
        try {
          db.prepare(`
            INSERT INTO payments (
              id, invoice_id, payment_date, payment_method, payment_source,
              amount, transaction_reference, created_by
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            payId,
            invoiceId,
            paymentDate,
            paymentMethod,
            paymentSource,
            amount,
            transactionReference || null,
            createdBy || null
          );
        } catch (err) {
          if (err?.message?.includes("UNIQUE constraint failed")) {
            throw new ConflictError(
              `Duplicate payment transaction reference '${transactionReference}' already exists on this invoice`
            );
          }
          throw err;
        }
        const row = db.prepare("SELECT * FROM payments WHERE id = ?").get(payId);
        return mapPaymentRow(row);
      });
    },
    async replacePayments(invoiceId, payments, createdBy = null) {
      return transactionManager.runInTransaction(async () => {
        db.prepare("DELETE FROM payments WHERE invoice_id = ?").run(invoiceId);
        for (const entry of payments) {
          await this.addPayment({
            invoiceId,
            paymentDate: entry.paymentDate,
            paymentMethod: entry.paymentMethod,
            paymentSource: entry.paymentSource,
            amount: entry.amount,
            transactionReference: entry.transactionReference || null,
            createdBy: entry.createdBy ?? createdBy ?? null
          });
        }
        return db
          .prepare("SELECT * FROM payments WHERE invoice_id = ? ORDER BY payment_date ASC, rowid ASC")
          .all(invoiceId)
          .map(mapPaymentRow);
      });
    }
    ,
    async createInvoiceIntake(data) {
      return runSerialized(() => {
        const id=data.id || `IINT-${randomUUID().slice(0,10).toUpperCase()}`;
        db.prepare(`INSERT INTO invoice_intakes (id,intake_date,supplier_name,bill_image_path,created_by)
          VALUES (@id,@intakeDate,@supplierName,@billImagePath,@createdBy)`).run({
          id,intakeDate:data.intakeDate,supplierName:data.supplierName || null,
          billImagePath:data.billImagePath,createdBy:data.createdBy
        });
        return this.findInvoiceIntakeById(id);
      });
    },
    async listInvoiceIntakes({status=null,search=""}={}) {
      return runSerialized(() => {
        const q=String(search || "").trim();
        const rows=db.prepare(`SELECT * FROM invoice_intakes
          WHERE (@status IS NULL OR status=@status)
            AND (@search='' OR COALESCE(supplier_name,'') LIKE @like OR id LIKE @like)
          ORDER BY intake_date DESC,created_at DESC`).all({
          status:status || null,search:q,like:`%${q}%`
        });
        return rows.map(mapInvoiceIntakeRow);
      });
    },
    async findInvoiceIntakeById(id) {
      return runSerialized(() => mapInvoiceIntakeRow(db.prepare("SELECT * FROM invoice_intakes WHERE id=?").get(id)));
    },
    async reconcileInvoiceIntake(id,data,userId) {
      return runSerialized(() => {
        const result=db.prepare(`UPDATE invoice_intakes SET status='reconciled',
          reconciliation_date=datetime('now'),invoice_number=@invoiceNumber,invoice_date=@invoiceDate,
          purchase_method=@purchaseMethod,subtotal=@subtotal,discount=@discount,tax_amount=@taxAmount,
          other_charges=@otherCharges,total_amount=@totalAmount,payments_json=@paymentsJson,
          notes=@notes,supplier_name=COALESCE(@supplierName,supplier_name),reconciled_by=@userId,updated_at=datetime('now')
          WHERE id=@id AND status='pending'`).run({
          id,invoiceNumber:data.invoiceNumber,invoiceDate:data.invoiceDate,purchaseMethod:data.purchaseMethod,
          subtotal:data.subtotal,discount:data.discount,taxAmount:data.taxAmount,otherCharges:data.otherCharges,
          totalAmount:data.totalAmount,supplierName:data.supplierName || null,paymentsJson:JSON.stringify(data.payments || []),notes:data.notes || null,userId
        });
        if(!result.changes){
          const existing=this.findInvoiceIntakeById(id);
          if(!existing)return null;
          throw new ConflictError("This invoice intake has already been reconciled");
        }
        return this.findInvoiceIntakeById(id);
      });
    }
  };

  const idempotency = {
    async acquire({ key, method, path, userId, requestHash, ttlSeconds = 86400 }) {
      return transactionManager.runInTransaction(async () => {
        const nowIso = new Date().toISOString();
        const expiresAt = new Date(Date.now() + ttlSeconds * 1000).toISOString();
        db.prepare("DELETE FROM idempotency_keys WHERE expires_at <= ?").run(nowIso);

        const existing = db
          .prepare(`
            SELECT * FROM idempotency_keys
            WHERE user_id = ? AND method = ? AND path = ? AND idempotency_key = ?
          `)
          .get(userId, method, path, key);

        if (existing) {
          if (existing.request_hash !== requestHash) {
            return { state: "conflict" };
          }
          if (existing.status === "completed") {
            return {
              state: "replay",
              statusCode: Number(existing.response_status || 200),
              body: existing.response_body ? JSON.parse(existing.response_body) : null
            };
          }
          if (existing.status === "in_progress") {
            return { state: "in_progress" };
          }
          db.prepare(`
            UPDATE idempotency_keys
            SET status = 'in_progress', error_message = NULL, updated_at = datetime('now'), expires_at = ?
            WHERE id = ?
          `).run(expiresAt, existing.id);
          return { state: "acquired", id: existing.id };
        }

        const id = `IDEM-${randomUUID().slice(0, 12).toUpperCase()}`;
        db.prepare(`
          INSERT INTO idempotency_keys (
            id, idempotency_key, method, path, user_id, request_hash, status, expires_at
          )
          VALUES (?, ?, ?, ?, ?, ?, 'in_progress', ?)
        `).run(id, key, method, path, userId, requestHash, expiresAt);

        return { state: "acquired", id };
      });
    },
    async complete({ key, method, path, userId, responseStatus, responseBody }) {
      return runSerialized(() => {
        db.prepare(`
          UPDATE idempotency_keys
          SET status = 'completed',
              response_status = ?,
              response_body = ?,
              error_message = NULL,
              updated_at = datetime('now')
          WHERE user_id = ? AND method = ? AND path = ? AND idempotency_key = ?
        `).run(
          Number(responseStatus || 200),
          JSON.stringify(responseBody ?? null),
          userId,
          method,
          path,
          key
        );
      });
    },
    async fail({ key, method, path, userId, errorMessage = null }) {
      return runSerialized(() => {
        db.prepare(`
          UPDATE idempotency_keys
          SET status = 'failed',
              error_message = ?,
              updated_at = datetime('now')
          WHERE user_id = ? AND method = ? AND path = ? AND idempotency_key = ? AND status = 'in_progress'
        `).run(errorMessage ? String(errorMessage).slice(0, 500) : null, userId, method, path, key);
      });
    }
  };

  function mapJournalRow(row) {
    if (!row) return null;
    return {
      id: row.id,
      operationType: row.operation_type,
      entityType: row.entity_type ?? null,
      entityId: row.entity_id ?? null,
      idempotencyKey: row.idempotency_key ?? null,
      status: row.status,
      payload: row.payload_json ? JSON.parse(row.payload_json) : null,
      errorMessage: row.error_message ?? null,
      createdBy: row.created_by ?? null,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  const operationJournal = {
    async begin({
      id = `OP-${randomUUID().slice(0, 12).toUpperCase()}`,
      operationType,
      entityType = null,
      entityId = null,
      idempotencyKey = null,
      payload = null,
      createdBy = null
    }) {
      return runSerialized(() => {
        db.prepare(`
          INSERT INTO operation_journal (
            id, operation_type, entity_type, entity_id, idempotency_key, status, payload_json, created_by
          )
          VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)
        `).run(
          id,
          operationType,
          entityType,
          entityId,
          idempotencyKey,
          payload ? JSON.stringify(payload) : null,
          createdBy
        );
        return mapJournalRow(db.prepare("SELECT * FROM operation_journal WHERE id = ?").get(id));
      });
    },
    async markCompleted(id) {
      return runSerialized(() => {
        db.prepare(`
          UPDATE operation_journal
          SET status = 'completed', error_message = NULL, updated_at = datetime('now')
          WHERE id = ?
        `).run(id);
        return mapJournalRow(db.prepare("SELECT * FROM operation_journal WHERE id = ?").get(id));
      });
    },
    async markCompensated(id, errorMessage = null) {
      return runSerialized(() => {
        db.prepare(`
          UPDATE operation_journal
          SET status = 'compensated', error_message = ?, updated_at = datetime('now')
          WHERE id = ?
        `).run(errorMessage ? String(errorMessage).slice(0, 1000) : null, id);
        return mapJournalRow(db.prepare("SELECT * FROM operation_journal WHERE id = ?").get(id));
      });
    },
    async markCompensationFailed(id, errorMessage = null) {
      return runSerialized(() => {
        db.prepare(`
          UPDATE operation_journal
          SET status = 'compensation_failed', error_message = ?, updated_at = datetime('now')
          WHERE id = ?
        `).run(errorMessage ? String(errorMessage).slice(0, 1000) : null, id);
        return mapJournalRow(db.prepare("SELECT * FROM operation_journal WHERE id = ?").get(id));
      });
    },
    async findById(id) {
      return runSerialized(() => mapJournalRow(db.prepare("SELECT * FROM operation_journal WHERE id = ?").get(id)));
    },
    async listByStatus(status = null) {
      return runSerialized(() => {
        const rows = status
          ? db.prepare("SELECT * FROM operation_journal WHERE status = ? ORDER BY created_at DESC, rowid DESC").all(status)
          : db.prepare("SELECT * FROM operation_journal ORDER BY created_at DESC, rowid DESC").all();
        return rows.map(mapJournalRow);
      });
    }
  };

  function mapAuditRow(row) {
    if (!row) return null;
    return {
      id: row.id,
      userId: row.user_id ?? null,
      username: row.username ?? null,
      userRole: row.user_role ?? null,
      operationType: row.operation_type,
      entityType: row.entity_type ?? null,
      entityId: row.entity_id ?? null,
      category: row.category ?? null,
      previousValue: row.previous_value_json ? JSON.parse(row.previous_value_json) : null,
      newValue: row.new_value_json ? JSON.parse(row.new_value_json) : null,
      status: row.status,
      errorMessage: row.error_message ?? null,
      ipAddress: row.ip_address ?? null,
      createdAt: row.created_at
    };
  }

  const auditLogs = {
    async record({
      id = `AUD-${randomUUID().slice(0, 12).toUpperCase()}`,
      userId = null,
      username = null,
      userRole = null,
      operationType,
      entityType = null,
      entityId = null,
      category = null,
      previousValue = null,
      newValue = null,
      status = "success",
      errorMessage = null,
      ipAddress = null
    }) {
      return runSerialized(() => {
        db.prepare(`
          INSERT INTO audit_logs (
            id, user_id, username, user_role, operation_type, entity_type, entity_id,
            category, previous_value_json, new_value_json, status, error_message, ip_address
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          id,
          userId,
          username,
          userRole,
          operationType,
          entityType,
          entityId,
          category,
          previousValue !== null && previousValue !== undefined ? JSON.stringify(previousValue) : null,
          newValue !== null && newValue !== undefined ? JSON.stringify(newValue) : null,
          status === "failure" ? "failure" : "success",
          errorMessage ? String(errorMessage).slice(0, 500) : null,
          ipAddress ? String(ipAddress).slice(0, 100) : null
        );
        return mapAuditRow(db.prepare("SELECT * FROM audit_logs WHERE id = ?").get(id));
      });
    },
    async list({ userId = null, operationType = null, entityType = null, entityId = null, status = null, limit = 100 } = {}) {
      return runSerialized(() => {
        const cappedLimit = Math.min(500, Math.max(1, Number(limit || 100)));
        const rows = db
          .prepare(`
            SELECT *
            FROM audit_logs
            WHERE (@userId IS NULL OR user_id = @userId)
              AND (@operationType IS NULL OR operation_type = @operationType)
              AND (@entityType IS NULL OR entity_type = @entityType)
              AND (@entityId IS NULL OR entity_id = @entityId)
              AND (@status IS NULL OR status = @status)
            ORDER BY created_at DESC, rowid DESC
            LIMIT @limit
          `)
          .all({
            userId: userId || null,
            operationType: operationType || null,
            entityType: entityType || null,
            entityId: entityId || null,
            status: status || null,
            limit: cappedLimit
          });
        return rows.map(mapAuditRow);
      });
    }
  };

  return {
    transactionManager,
    health,
    users,
    categories,
    suppliers,
    inventory,
    packageTypes,
    stockMovements,
    purchaseInvoices,
    idempotency,
    operationJournal,
    auditLogs
  };
}
