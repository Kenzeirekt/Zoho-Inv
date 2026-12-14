import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { ConflictError, ValidationError } from "../../errors.js";

function escapeLikePattern(value) {
  return String(value || "").replace(/[\\%_]/g, "\\$&");
}

function mapSupplierRow(row) {
  if (!row) return null;
  return {
    id: row.id, name: row.name, contactPerson: row.contact_person ?? null,
    phone: row.phone ?? null, email: row.email ?? null, address: row.address ?? null,
    taxId: row.tax_id ?? null, notes: row.notes ?? null, isActive: Boolean(row.is_active),
    createdAt: row.created_at, updatedAt: row.updated_at
  };
}

function mapInventoryRow(row) {
  if (!row) return null;
  return {
    id: row.id, description: row.description, category: row.category,
    subcategory: row.subcategory, quantity: Number(row.quantity), unit: row.unit,
    location: row.location, pack_dimension: row.pack_dimension ?? null,
    packDimension: row.pack_dimension ?? null,
    numberOfUnits: Number(row.number_of_units ?? 1),
    packageTypeId: row.package_type_id ?? null,
    packageTypeName: row.package_type_name_snapshot ?? null,
    status: row.status,
    reconciledAt: row.reconciled_at ?? null,
    reconciled_at: row.reconciled_at ?? null,
    version: Number(row.version ?? 1), image: row.image ?? null, notes: row.notes ?? null,
    entered_at: row.entered_at, enteredAt: row.entered_at, created_by: row.created_by,
    createdBy: row.created_by, created_by_name: row.created_by_name ?? row.created_by,
    createdByName: row.created_by_name ?? row.created_by, created_at: row.created_at,
    createdAt: row.created_at, updated_at: row.updated_at, updatedAt: row.updated_at
  };
}

function mapStockMovementRow(row) {
  if (!row) return null;
  const delta = Math.round(((Number(row.quantity_after) - Number(row.quantity_before)) + Number.EPSILON) * 100) / 100;
  return {
    id: row.id, inventoryItemId: row.inventory_item_id, itemId: row.inventory_item_id,
    item_id: row.inventory_item_id, movementType: row.movement_type,
    quantity: Number(row.quantity), quantityDelta: delta, quantity_delta: delta,
    quantityBefore: Number(row.quantity_before), quantityAfter: Number(row.quantity_after),
    sourceLocation: row.source_location ?? null, destinationLocation: row.destination_location ?? null,
    reason: row.reason, referenceType: row.reference_type ?? null,
    referenceId: row.reference_id ?? null, reference_id: row.reference_id ?? null,
    createdBy: row.created_by, created_by: row.created_by,
    createdByName: row.created_by_name ?? row.created_by,
    createdAt: row.created_at, created_at: row.created_at
  };
}

function mapInvoiceRow(row) {
  if (!row) return null;
  return {
    id: row.id, invoiceNumber: row.invoice_number, invoice_number: row.invoice_number,
    invoiceDate: row.invoice_date, invoice_date: row.invoice_date, supplierId: row.supplier_id,
    supplier: row.supplier_name ?? null, purchaseMethod: row.purchase_method,
    purchase_method: row.purchase_method, subtotal: Number(row.subtotal),
    discount: Number(row.discount), taxAmount: Number(row.tax_amount),
    tax_amount: Number(row.tax_amount), otherCharges: Number(row.other_charges),
    other_charges: Number(row.other_charges), totalAmount: Number(row.total_amount),
    total_amount: Number(row.total_amount), status: row.status, version: Number(row.version ?? 1),
    notes: row.notes ?? null, createdBy: row.created_by ?? null,
    created_by: row.created_by ?? null, createdAt: row.created_at, created_at: row.created_at,
    updatedAt: row.updated_at ?? null, updated_at: row.updated_at ?? null
  };
}

function mapInvoiceLineRow(row) {
  if (!row) return null;
  return {
    id: row.id, invoiceId: row.invoice_id, inventoryItemId: row.inventory_item_id,
    description: row.description, invoicedQuantity: Number(row.invoiced_quantity),
    unit: row.unit, unitPrice: Number(row.unit_price), discount: Number(row.discount),
    taxAmount: Number(row.tax_amount), lineTotal: Number(row.line_total),
    receivedQuantity: row.received_quantity === null || row.received_quantity === undefined
      ? null : Number(row.received_quantity),
    verificationStatus: row.verification_status, createdAt: row.created_at, updatedAt: row.updated_at
  };
}

function mapInvoiceIntakeRow(row) {
  if (!row) return null;
  return {
    id:row.id,intakeDate:row.intake_date,supplierName:row.supplier_name ?? null,
    billImagePath:row.bill_image_path,status:row.status,
    reconciliationDate:row.reconciliation_date ?? null,invoiceNumber:row.invoice_number ?? null,
    invoiceDate:row.invoice_date ?? null,purchaseMethod:row.purchase_method ?? null,
    subtotal:Number(row.subtotal || 0),discount:Number(row.discount || 0),
    taxAmount:Number(row.tax_amount || 0),otherCharges:Number(row.other_charges || 0),
    totalAmount:Number(row.total_amount || 0),
    payments:Array.isArray(row.payments)?row.payments:JSON.parse(row.payments || "[]"),
    notes:row.notes ?? null,createdBy:row.created_by,reconciledBy:row.reconciled_by ?? null,
    createdAt:row.created_at,updatedAt:row.updated_at
  };
}

function mapPaymentRow(row) {
  if (!row) return null;
  return {
    id: row.id, invoiceId: row.invoice_id, invoice_id: row.invoice_id,
    paymentDate: row.payment_date, payment_date: row.payment_date,
    paymentMethod: row.payment_method, payment_method: row.payment_method,
    paymentSource: row.payment_source, payment_source: row.payment_source,
    amount: Number(row.amount), transactionReference: row.transaction_reference ?? null,
    transaction_reference: row.transaction_reference ?? null, createdBy: row.created_by ?? null,
    createdAt: row.created_at, created_at: row.created_at, updatedAt: row.updated_at ?? null
  };
}

function mapJournalRow(row) {
  if (!row) return null;
  return {
    id: row.id, operationType: row.operation_type, entityType: row.entity_type ?? null,
    entityId: row.entity_id ?? null, idempotencyKey: row.idempotency_key ?? null,
    status: row.status, payload: row.payload_json ? JSON.parse(row.payload_json) : null,
    errorMessage: row.error_message ?? null, createdBy: row.created_by ?? null,
    createdAt: row.created_at, updatedAt: row.updated_at
  };
}

function mapAuditRow(row) {
  if (!row) return null;
  return {
    id: row.id, userId: row.user_id ?? null, username: row.username ?? null,
    userRole: row.user_role ?? null, operationType: row.operation_type,
    entityType: row.entity_type ?? null, entityId: row.entity_id ?? null,
    category: row.category ?? null,
    previousValue: row.previous_value_json ? JSON.parse(row.previous_value_json) : null,
    newValue: row.new_value_json ? JSON.parse(row.new_value_json) : null,
    status: row.status, errorMessage: row.error_message ?? null,
    ipAddress: row.ip_address ?? null, createdAt: row.created_at
  };
}

function isUniqueViolation(error) {
  return error?.code === "23505";
}

const USER_COLUMNS = "id, username, email, full_name, role, assigned_category, is_active, created_at";
const INVENTORY_SELECT = `SELECT i.*, c.name AS category, sc.name AS subcategory, u.full_name AS created_by_name
  FROM inventory_items i
  JOIN categories c ON c.catagoryid = i.categoryid
  JOIN subcategories sc ON sc.subcategoryid = i.subcategoryid AND sc.catagoryid = i.categoryid
  LEFT JOIN users u ON u.id = i.created_by`;
const MOVEMENT_SELECT = `SELECT m.*, u.full_name AS created_by_name
  FROM stock_movements m LEFT JOIN users u ON u.id = m.created_by`;
const INVOICE_SELECT = `SELECT pi.*, s.name AS supplier_name
  FROM purchase_invoices pi JOIN suppliers s ON s.id = pi.supplier_id`;

export function createPostgresRepositories(pool) {
  if (!pool || typeof pool.connect !== "function" || typeof pool.query !== "function") {
    throw new TypeError("createPostgresRepositories requires a pg Pool instance");
  }

  const txStorage = new AsyncLocalStorage();

  async function query(text, values = []) {
    const client = txStorage.getStore();
    return (client || pool).query(text, values);
  }

  const transactionManager = {
    async runInTransaction(fn) {
      if (txStorage.getStore()) return await fn();
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const result = await txStorage.run(client, fn);
        await client.query("COMMIT");
        return result;
      } catch (error) {
        try { await client.query("ROLLBACK"); }
        catch (rollbackError) {
          error.rollbackError = rollbackError;
          console.error("PostgreSQL transaction ROLLBACK failed:", rollbackError);
        }
        throw error;
      } finally {
        client.release();
      }
    }
  };

  const health = {
    async ping() {
      await query("SELECT 1 AS ok");
      return { ok: true, adapter: "postgres" };
    }
  };

  const users = {
    async count() {
      const r = await query("SELECT COUNT(*)::int AS count FROM users");
      return Number(r.rows[0]?.count || 0);
    },
    async countByRole(role, { activeOnly = true } = {}) {
      const r = await query(
        `SELECT COUNT(*)::int AS count FROM users WHERE role = $1 AND ($2::boolean = false OR is_active = true)`,
        [role, activeOnly]
      );
      return Number(r.rows[0]?.count || 0);
    },
    async findById(id) {
      const r = await query(`SELECT ${USER_COLUMNS} FROM users WHERE id = $1`, [id]);
      return r.rows[0] || null;
    },
    async findByIdentifier(identifier) {
      const r = await query("SELECT * FROM users WHERE lower(username) = lower($1) OR lower(email) = lower($1) LIMIT 1", [identifier]);
      return r.rows[0] || null;
    },
    async listAll() {
      const r = await query(`SELECT ${USER_COLUMNS} FROM users ORDER BY created_at ASC, id ASC`);
      return r.rows;
    },
    async create({ id, username, email, fullName, role, assignedCategory, passwordHash }) {
      try {
        const r = await query(`
          INSERT INTO users (id, username, email, full_name, role, assigned_category, password_hash)
          VALUES ($1, $2, $3, $4, $5, $6, $7)
          RETURNING ${USER_COLUMNS}`,
        [id, username, email, fullName, role, assignedCategory ?? null, passwordHash]);
        return r.rows[0];
      } catch (error) {
        if (isUniqueViolation(error)) throw new ConflictError("A user with that username or email already exists");
        throw error;
      }
    },
    async update(id, fields) {
      const existingResult = await query("SELECT * FROM users WHERE id = $1", [id]);
      const existing = existingResult.rows[0];
      if (!existing) return null;
      try {
        const r = await query(`
          UPDATE users SET full_name = $1, role = $2, assigned_category = $3,
            is_active = $4, password_hash = $5
          WHERE id = $6 RETURNING ${USER_COLUMNS}`,
        [
          fields.fullName !== undefined ? fields.fullName : existing.full_name,
          fields.role !== undefined ? fields.role : existing.role,
          fields.assignedCategory !== undefined ? fields.assignedCategory : existing.assigned_category,
          fields.isActive !== undefined ? Boolean(fields.isActive) : existing.is_active,
          fields.passwordHash !== undefined ? fields.passwordHash : existing.password_hash,
          id
        ]);
        return r.rows[0] || null;
      } catch (error) {
        if (isUniqueViolation(error)) throw new ConflictError("A user with that username or email already exists");
        throw error;
      }
    },
    async purgeExpiredSessions(nowIso) {
      await query("DELETE FROM sessions WHERE expires_at <= $1", [nowIso]);
    },
    async createSession({ tokenHash, userId, expiresAt }) {
      await query("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)", [tokenHash, userId, expiresAt]);
    },
    async findSessionWithUser(tokenHash) {
      const r = await query(`
        SELECT s.token_hash, s.expires_at, u.id, u.username, u.email, u.full_name,
          u.role, u.assigned_category, u.is_active, u.created_at
        FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = $1`, [tokenHash]);
      return r.rows[0] || null;
    },
    async deleteSession(tokenHash) {
      if (tokenHash) await query("DELETE FROM sessions WHERE token_hash = $1", [tokenHash]);
    },
    async deleteSessionsByUserId(userId) {
      if (userId) await query("DELETE FROM sessions WHERE user_id = $1", [userId]);
    }
  };

  const categories = {
    async exists(name) {
      const r = await query("SELECT 1 FROM categories WHERE lower(trim(name)) = lower(trim($1)) LIMIT 1", [String(name || "").trim()]);
      return r.rowCount > 0;
    },
    async listCategories() {
      const r = await query(`
        SELECT c.catagoryid AS id, c.name, c.description, c.created_at,
          sc.subcategoryid, sc.name AS subcategory_name
        FROM categories c
        LEFT JOIN subcategories sc ON sc.catagoryid = c.catagoryid
        ORDER BY c.created_at ASC, c.catagoryid ASC, sc.created_at ASC, sc.subcategoryid ASC`);
      const result = new Map();
      for (const row of r.rows) {
        if (!result.has(row.id)) result.set(row.id, {
          id: row.id, name: row.name, description: row.description ?? null,
          createdAt: row.created_at, subcategories: []
        });
        if (row.subcategoryid !== null) {
          result.get(row.id).subcategories.push({ id: row.subcategoryid, name: row.subcategory_name });
        }
      }
      return [...result.values()];
    },
    async createCategory({ name, description = null }) {
      try {
        const r = await query(
          "INSERT INTO categories (name, description) VALUES ($1, $2) RETURNING catagoryid AS id, name, description, created_at",
          [String(name || "").trim(), description || null]
        );
        return { ...r.rows[0], createdAt: r.rows[0].created_at, subcategories: [] };
      } catch (error) {
        if (isUniqueViolation(error)) throw new ConflictError(`Category '${String(name).trim()}' already exists`);
        throw error;
      }
    },
    async updateCategory(id, fields) {
      const existingResult = await query("SELECT catagoryid AS id, name, description, created_at FROM categories WHERE catagoryid = $1", [Number(id)]);
      const existing = existingResult.rows[0];
      if (!existing) return null;
      const name = fields.name !== undefined ? String(fields.name).trim() : existing.name;
      const description = fields.description !== undefined ? fields.description : existing.description;
      try {
        const r = await query(
          "UPDATE categories SET name = $1, description = $2 WHERE catagoryid = $3 RETURNING catagoryid AS id, name, description, created_at",
          [name, description || null, Number(id)]
        );
        if (name !== existing.name) {
          await query("UPDATE users SET assigned_category = $1 WHERE assigned_category = $2", [name, existing.name]);
        }
        return { ...r.rows[0], createdAt: r.rows[0].created_at };
      } catch (error) {
        if (isUniqueViolation(error)) throw new ConflictError(`Category '${name}' already exists`);
        throw error;
      }
    },
    async deleteCategory(id) {
      const categoryId = Number(id);
      const found = await query("SELECT catagoryid AS id, name, description FROM categories WHERE catagoryid = $1", [categoryId]);
      if (!found.rowCount) return null;
      const usage = await query("SELECT COUNT(*)::int AS count FROM inventory_items WHERE categoryid = $1", [categoryId]);
      const assignments = await query("SELECT COUNT(*)::int AS count FROM users WHERE assigned_category = $1", [found.rows[0].name]);
      if (Number(usage.rows[0]?.count || 0) > 0 || Number(assignments.rows[0]?.count || 0) > 0) {
        throw new ConflictError("This category is still referenced by inventory items or team accounts and cannot be deleted.");
      }
      await query("DELETE FROM subcategories WHERE catagoryid = $1", [categoryId]);
      await query("DELETE FROM categories WHERE catagoryid = $1", [categoryId]);
      return found.rows[0];
    },
    async updateSubcategory(id, { name }) {
      const subcategoryId = Number(id);
      const existing = await query(`
        SELECT sc.subcategoryid AS id, sc.name, c.name AS category
        FROM subcategories sc JOIN categories c ON c.catagoryid = sc.catagoryid
        WHERE sc.subcategoryid = $1`, [subcategoryId]);
      if (!existing.rowCount) return null;
      try {
        const updated = await query(
          "UPDATE subcategories SET name = $1 WHERE subcategoryid = $2 RETURNING subcategoryid AS id, name",
          [String(name || "").trim(), subcategoryId]
        );
        return { ...updated.rows[0], category: existing.rows[0].category };
      } catch (error) {
        if (isUniqueViolation(error)) throw new ConflictError("That subcategory already exists in this category.");
        throw error;
      }
    },
    async deleteSubcategory(id) {
      const subcategoryId = Number(id);
      const found = await query(`
        SELECT sc.subcategoryid AS id, sc.name, c.name AS category
        FROM subcategories sc JOIN categories c ON c.catagoryid = sc.catagoryid
        WHERE sc.subcategoryid = $1`, [subcategoryId]);
      if (!found.rowCount) return null;
      const usage = await query("SELECT COUNT(*)::int AS count FROM inventory_items WHERE subcategoryid = $1", [subcategoryId]);
      if (Number(usage.rows[0]?.count || 0) > 0) {
        throw new ConflictError("This subcategory is already used by inventory items and cannot be deleted.");
      }
      await query("DELETE FROM subcategories WHERE subcategoryid = $1", [subcategoryId]);
      return found.rows[0];
    },
    async listSubcategoriesMap() {
      const r = await query(`
        SELECT c.name AS category_name, sc.name AS subcategory_name
        FROM categories c
        LEFT JOIN subcategories sc ON sc.catagoryid = c.catagoryid
        ORDER BY c.created_at ASC, c.name ASC, sc.created_at ASC, sc.subcategoryid ASC`);
      const result = {};
      for (const row of r.rows) {
        if (!result[row.category_name]) result[row.category_name] = [];
        if (row.subcategory_name) result[row.category_name].push(row.subcategory_name);
      }
      return result;
    },
    async findCanonicalSubcategory(categoryName, subcategoryName) {
      const r = await query(`
        SELECT sc.name
        FROM subcategories sc
        JOIN categories c ON c.catagoryid = sc.catagoryid
        WHERE lower(trim(c.name)) = lower(trim($1))
          AND lower(trim(sc.name)) = lower(trim($2))
        LIMIT 1`,
      [String(categoryName || "").trim(), String(subcategoryName || "").trim()]);
      return r.rows[0]?.name ?? null;
    },
    async addSubcategory(categoryName, subcategoryName) {
      return transactionManager.runInTransaction(async () => {
        const category = String(categoryName || "").trim();
        const subcategory = String(subcategoryName || "").trim();
        const found = await query("SELECT catagoryid FROM categories WHERE lower(trim(name)) = lower(trim($1)) LIMIT 1", [category]);
        if (!found.rowCount) throw new ValidationError(`Unknown category: ${category}`);
        const categoryId = found.rows[0].catagoryid;
        const inserted = await query(`
          INSERT INTO subcategories (catagoryid, name)
          VALUES ($1, $2)
          ON CONFLICT DO NOTHING
          RETURNING name`, [categoryId, subcategory]);
        const canonical = inserted.rows[0] || (await query(
          "SELECT name FROM subcategories WHERE catagoryid = $1 AND lower(trim(name)) = lower(trim($2)) LIMIT 1",
          [categoryId, subcategory]
        )).rows[0];
        const list = await query(
          "SELECT name FROM subcategories WHERE catagoryid = $1 ORDER BY created_at ASC, subcategoryid ASC",
          [categoryId]
        );
        return {
          category, subcategories: list.rows.map((row) => row.name),
          added: canonical?.name || subcategory, alreadyExists: inserted.rowCount === 0
        };
      });
    }
  };

  const packageTypes = {
    async list({ activeOnly = true } = {}) {
      const r = await query("SELECT id,name,is_active,created_at,updated_at FROM package_types WHERE ($1::boolean = false OR is_active = true) ORDER BY lower(name),id", [activeOnly]);
      return r.rows.map(row => ({ id:Number(row.id), name:row.name, isActive:Boolean(row.is_active), createdAt:row.created_at, updatedAt:row.updated_at }));
    },
    async findActiveById(id) {
      const r = await query("SELECT id,name,is_active FROM package_types WHERE id=$1 AND is_active=true", [Number(id)]);
      const row=r.rows[0]; return row ? {id:Number(row.id),name:row.name,isActive:Boolean(row.is_active)} : null;
    },
    async create({name,createdBy=null}) {
      try { const r=await query("INSERT INTO package_types(name,created_by) VALUES($1,$2) RETURNING id,name,is_active,created_at,updated_at",[String(name).trim(),createdBy]); const row=r.rows[0]; return {id:Number(row.id),name:row.name,isActive:Boolean(row.is_active),createdAt:row.created_at,updatedAt:row.updated_at}; }
      catch(error) { if(isUniqueViolation(error)) throw new ConflictError("That package type already exists"); throw error; }
    },
    async update(id,{name}) {
      try { const r=await query("UPDATE package_types SET name=$1,updated_at=now() WHERE id=$2 RETURNING id,name,is_active,created_at,updated_at",[String(name).trim(),Number(id)]); const row=r.rows[0]; return row?{id:Number(row.id),name:row.name,isActive:Boolean(row.is_active),createdAt:row.created_at,updatedAt:row.updated_at}:null; }
      catch(error) { if(isUniqueViolation(error)) throw new ConflictError("That package type already exists"); throw error; }
    },
    async deactivate(id) {
      const r=await query("UPDATE package_types SET is_active=false,updated_at=now() WHERE id=$1 RETURNING id,name,is_active",[Number(id)]); const row=r.rows[0]; return row?{id:Number(row.id),name:row.name,isActive:Boolean(row.is_active)}:null;
    }
  };
  const suppliers = {
    async list({ search = "", activeOnly = false } = {}) {
      const clean = String(search || "").trim();
      const pattern = `%${escapeLikePattern(clean)}%`;
      const r = await query(`
        SELECT * FROM suppliers
        WHERE ($1::boolean = false OR is_active = true)
          AND ($2 = '' OR name ILIKE $3 ESCAPE E'\\\\'
            OR COALESCE(contact_person, '') ILIKE $3 ESCAPE E'\\\\'
            OR COALESCE(phone, '') ILIKE $3 ESCAPE E'\\\\'
            OR COALESCE(email, '') ILIKE $3 ESCAPE E'\\\\'
            OR COALESCE(tax_id, '') ILIKE $3 ESCAPE E'\\\\')
        ORDER BY lower(name) ASC, id ASC`, [activeOnly, clean, pattern]);
      return r.rows.map(mapSupplierRow);
    },
    async findById(id) {
      const r = await query("SELECT * FROM suppliers WHERE id = $1", [id]);
      return mapSupplierRow(r.rows[0]);
    },
    async findByName(name) {
      const clean = String(name || "").trim();
      if (!clean) return null;
      const r = await query("SELECT * FROM suppliers WHERE lower(trim(name)) = lower(trim($1)) LIMIT 1", [clean]);
      return mapSupplierRow(r.rows[0]);
    },
    async create({ id, name, contactPerson = null, phone = null, email = null, address = null, taxId = null, notes = null, isActive = true }) {
      const supplierId = id || `SUP-${randomUUID().slice(0, 8).toUpperCase()}`;
      try {
        const r = await query(`
          INSERT INTO suppliers (id, name, contact_person, phone, email, address, tax_id, notes, is_active)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
        [supplierId, String(name).trim(), contactPerson || null, phone || null, email || null, address || null, taxId || null, notes || null, Boolean(isActive)]);
        return mapSupplierRow(r.rows[0]);
      } catch (error) {
        if (isUniqueViolation(error)) throw new ConflictError(`Supplier '${String(name).trim()}' already exists`);
        throw error;
      }
    },
    async update(id, fields) {
      const found = await query("SELECT * FROM suppliers WHERE id = $1", [id]);
      const existing = mapSupplierRow(found.rows[0]);
      if (!existing) return null;
      try {
        const r = await query(`
          UPDATE suppliers SET name=$1, contact_person=$2, phone=$3, email=$4, address=$5,
            tax_id=$6, notes=$7, is_active=$8, updated_at=now()
          WHERE id=$9 RETURNING *`,
        [
          fields.name !== undefined ? String(fields.name).trim() : existing.name,
          fields.contactPerson !== undefined ? fields.contactPerson : existing.contactPerson,
          fields.phone !== undefined ? fields.phone : existing.phone,
          fields.email !== undefined ? fields.email : existing.email,
          fields.address !== undefined ? fields.address : existing.address,
          fields.taxId !== undefined ? fields.taxId : existing.taxId,
          fields.notes !== undefined ? fields.notes : existing.notes,
          fields.isActive !== undefined ? Boolean(fields.isActive) : existing.isActive,
          id
        ]);
        return mapSupplierRow(r.rows[0]);
      } catch (error) {
        if (isUniqueViolation(error)) throw new ConflictError(`Supplier '${String(fields.name ?? existing.name).trim()}' already exists`);
        throw error;
      }
    }
  };

  const inventory = {
    async search({ query: searchText = "", status = null, category = null } = {}) {
      const clean = String(searchText || "").trim();
      const pattern = `%${escapeLikePattern(clean)}%`;
      const r = await query(`
        ${INVENTORY_SELECT}
        WHERE ($1 = '' OR i.description ILIKE $2 ESCAPE E'\\\\' OR c.name ILIKE $2 ESCAPE E'\\\\'
          OR sc.name ILIKE $2 ESCAPE E'\\\\' OR i.location ILIKE $2 ESCAPE E'\\\\'
          OR COALESCE(i.notes, '') ILIKE $2 ESCAPE E'\\\\')
          AND ($3::text IS NULL OR i.status = $3)
          AND ($4::text IS NULL OR c.name = $4)
        ORDER BY i.created_at DESC, i.id DESC`, [clean, pattern, status || null, category || null]);
      return r.rows.map(mapInventoryRow);
    },
    async findById(id) {
      const r = await query(`${INVENTORY_SELECT} WHERE i.id = $1`, [id]);
      return mapInventoryRow(r.rows[0]);
    },
    async create({ id, description, category, subcategory, quantity = 0, unit, location, packDimension = null, numberOfUnits = 1, packageTypeId = null, packageTypeName = null, status = "pending", image = null, notes = null, enteredAt, createdBy }) {
      const pair = await query(`
        SELECT c.catagoryid AS categoryid, sc.subcategoryid AS subcategoryid
        FROM categories c
        JOIN subcategories sc ON sc.catagoryid = c.catagoryid
        WHERE lower(trim(c.name)) = lower(trim($1))
          AND lower(trim(sc.name)) = lower(trim($2))
        LIMIT 1`, [category, subcategory]);
      if (!pair.rowCount) throw new ConflictError("Selected subcategory does not belong to the selected category");
      await query(`
        INSERT INTO inventory_items
          (id, description, categoryid, subcategoryid, quantity, unit, location, pack_dimension, number_of_units, package_type_id, package_type_name_snapshot,
           status, version, image, notes, entered_at, created_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,1,$13,$14,$15,$16)`,
      [id, description, pair.rows[0].categoryid, pair.rows[0].subcategoryid, quantity, unit, location, packDimension || null, numberOfUnits, packageTypeId, packageTypeName || null, status, image || null, notes || null, enteredAt, createdBy]);
      return this.findById(id);
    },
    async updateDetails(id, fields) {
      const existing = await this.findById(id);
      if (!existing) return null;
      const nextCategory = fields.category !== undefined ? fields.category : existing.category;
      const nextSubcategory = fields.subcategory !== undefined ? fields.subcategory : existing.subcategory;
      const pair = await query(`
        SELECT c.catagoryid AS categoryid, sc.subcategoryid AS subcategoryid
        FROM categories c
        JOIN subcategories sc ON sc.catagoryid = c.catagoryid
        WHERE lower(trim(c.name)) = lower(trim($1))
          AND lower(trim(sc.name)) = lower(trim($2))
        LIMIT 1`, [nextCategory, nextSubcategory]);
      if (!pair.rowCount) throw new ConflictError("Selected subcategory does not belong to the selected category");
      const values = [
        fields.description !== undefined ? fields.description : existing.description,
        pair.rows[0].categoryid, pair.rows[0].subcategoryid,
        fields.unit !== undefined ? fields.unit : existing.unit,
        fields.location !== undefined ? fields.location : existing.location,
        fields.packDimension !== undefined ? fields.packDimension : existing.packDimension,
        fields.image !== undefined ? fields.image : existing.image,
        fields.notes !== undefined ? fields.notes : existing.notes,
        id,
        fields.expectedVersion !== undefined ? Number(fields.expectedVersion) : null,
        fields.numberOfUnits !== undefined ? Number(fields.numberOfUnits) : null,
        fields.packageTypeId !== undefined ? fields.packageTypeId : null,
        fields.packageTypeName !== undefined ? fields.packageTypeName : null
      ];
      const r = await query(`
        UPDATE inventory_items SET description=$1, categoryid=$2, subcategoryid=$3, unit=$4,
          location=$5, pack_dimension=$6, number_of_units=COALESCE($11,number_of_units), package_type_id=COALESCE($12,package_type_id), package_type_name_snapshot=COALESCE($13,package_type_name_snapshot), image=$7, notes=$8, version=version+1, updated_at=now()
        WHERE id=$9 AND ($10::integer IS NULL OR version=$10) RETURNING id`, values);
      if (!r.rowCount) {
        if (!(await this.findById(id))) return null;
        throw new ConflictError("Concurrent item update detected; please retry");
      }
      return this.findById(id);
    },
    async setQuantityAndStatus(id, { quantity, status, reconciledAt = null, expectedQuantity = undefined, expectedVersion = undefined }) {
      const r = await query(`
        UPDATE inventory_items SET quantity=$1, status=COALESCE($2,status),
          reconciled_at=CASE WHEN $2='reconciled' THEN COALESCE($3::timestamptz,reconciled_at,now()) ELSE reconciled_at END,
          version=version+1, updated_at=now()
        WHERE id=$4
          AND ($5::double precision IS NULL OR abs(quantity-$5) < 0.0001)
          AND ($6::integer IS NULL OR version=$6)
        RETURNING id`,
      [quantity, status ?? null, reconciledAt || null, id,
        expectedQuantity !== undefined ? Number(expectedQuantity) : null,
        expectedVersion !== undefined ? Number(expectedVersion) : null]);
      if (!r.rowCount) {
        if (!(await this.findById(id))) return null;
        throw new ConflictError("Concurrent stock modification detected; please retry");
      }
      return this.findById(id);
    }
  };

  const stockMovements = {
    async create({ id, inventoryItemId, movementType, quantity, quantityBefore, quantityAfter, sourceLocation = null, destinationLocation = null, reason, referenceType = null, referenceId = null, createdBy }) {
      const movementId = id || randomUUID();
      await query(`
        INSERT INTO stock_movements
          (id, inventory_item_id, movement_type, quantity, quantity_before, quantity_after,
           source_location, destination_location, reason, reference_type, reference_id, created_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [movementId, inventoryItemId, movementType, quantity, quantityBefore, quantityAfter,
        sourceLocation || null, destinationLocation || null, reason, referenceType || null, referenceId || null, createdBy]);
      return this.findById(movementId);
    },
    async findById(id) {
      const r = await query(`${MOVEMENT_SELECT} WHERE m.id=$1`, [id]);
      return mapStockMovementRow(r.rows[0]);
    },
    async listByItemId(inventoryItemId) {
      const r = await query(`${MOVEMENT_SELECT} WHERE m.inventory_item_id=$1 ORDER BY m.created_at DESC, m.id DESC`, [inventoryItemId]);
      return r.rows.map(mapStockMovementRow);
    }
  };

  const purchaseInvoices = {
    async list({ supplierId = null, status = null, search = "" } = {}) {
      const clean = String(search || "").trim();
      const pattern = `%${escapeLikePattern(clean)}%`;
      const r = await query(`
        ${INVOICE_SELECT}
        WHERE ($1::text IS NULL OR pi.supplier_id=$1)
          AND ($2::text IS NULL OR pi.status=$2)
          AND ($3='' OR pi.invoice_number ILIKE $4 ESCAPE E'\\\\'
            OR s.name ILIKE $4 ESCAPE E'\\\\' OR COALESCE(pi.notes,'') ILIKE $4 ESCAPE E'\\\\')
        ORDER BY pi.invoice_date DESC, pi.created_at DESC, pi.id DESC`,
      [supplierId || null, status || null, clean, pattern]);
      return r.rows.map(mapInvoiceRow);
    },
    async findById(id) {
      const r = await query(`${INVOICE_SELECT} WHERE pi.id=$1`, [id]);
      return mapInvoiceRow(r.rows[0]);
    },
    async findByInvoiceNumber(invoiceNumber) {
      const r = await query(`${INVOICE_SELECT} WHERE pi.invoice_number=$1`, [invoiceNumber]);
      return mapInvoiceRow(r.rows[0]);
    },
    async listByItemId(inventoryItemId) {
      const r = await query(`
        SELECT DISTINCT pi.*, s.name AS supplier_name
        FROM purchase_invoices pi JOIN suppliers s ON s.id=pi.supplier_id
        JOIN purchase_invoice_lines l ON l.invoice_id=pi.id
        WHERE l.inventory_item_id=$1
        ORDER BY pi.created_at DESC, pi.id DESC`, [inventoryItemId]);
      return r.rows.map(mapInvoiceRow);
    },
    async findLatestByItemId(inventoryItemId) {
      const r = await query(`
        SELECT pi.*, s.name AS supplier_name
        FROM purchase_invoices pi JOIN suppliers s ON s.id=pi.supplier_id
        JOIN purchase_invoice_lines l ON l.invoice_id=pi.id
        WHERE l.inventory_item_id=$1
        ORDER BY pi.created_at DESC, pi.id DESC LIMIT 1`, [inventoryItemId]);
      return mapInvoiceRow(r.rows[0]);
    },
    async create({ id, invoiceNumber, invoiceDate, supplierId, purchaseMethod, subtotal, discount, taxAmount, otherCharges, totalAmount, status = "pending", notes = null, createdBy = null }) {
      const invoiceId = id || `INV-${randomUUID().slice(0, 8).toUpperCase()}`;
      try {
        await query(`
          INSERT INTO purchase_invoices
            (id, invoice_number, invoice_date, supplier_id, purchase_method, subtotal, discount,
             tax_amount, other_charges, total_amount, status, version, notes, created_by)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,1,$12,$13)`,
        [invoiceId, invoiceNumber, invoiceDate, supplierId, purchaseMethod, subtotal, discount, taxAmount, otherCharges, totalAmount, status, notes || null, createdBy || null]);
        return this.findById(invoiceId);
      } catch (error) {
        if (isUniqueViolation(error)) throw new ConflictError("Duplicate invoice number: an invoice with this number already exists");
        throw error;
      }
    },
    async update(id, fields) {
      const existing = await this.findById(id);
      if (!existing) return null;
      try {
        const r = await query(`
          UPDATE purchase_invoices SET invoice_number=$1, invoice_date=$2, supplier_id=$3,
            purchase_method=$4, subtotal=$5, discount=$6, tax_amount=$7, other_charges=$8,
            total_amount=$9, status=$10, notes=$11, version=version+1, updated_at=now()
          WHERE id=$12 AND ($13::integer IS NULL OR version=$13) RETURNING id`,
        [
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
          id, fields.expectedVersion !== undefined ? Number(fields.expectedVersion) : null
        ]);
        if (!r.rowCount) {
          if (!(await this.findById(id))) return null;
          throw new ConflictError("Concurrent invoice modification detected; please retry");
        }
        return this.findById(id);
      } catch (error) {
        if (isUniqueViolation(error)) throw new ConflictError("Duplicate invoice number: an invoice with this number already exists");
        throw error;
      }
    },
    async listLinesByInvoiceId(invoiceId) {
      const r = await query("SELECT * FROM purchase_invoice_lines WHERE invoice_id=$1 ORDER BY created_at ASC, id ASC", [invoiceId]);
      return r.rows.map(mapInvoiceLineRow);
    },
    async listLinesByItemId(inventoryItemId) {
      const r = await query("SELECT * FROM purchase_invoice_lines WHERE inventory_item_id=$1 ORDER BY created_at DESC, id DESC", [inventoryItemId]);
      return r.rows.map(mapInvoiceLineRow);
    },
    async insertLines(invoiceId, lines) {
      return transactionManager.runInTransaction(async () => {
        for (const line of lines) {
          await query(`
            INSERT INTO purchase_invoice_lines
              (id, invoice_id, inventory_item_id, description, invoiced_quantity, unit,
               unit_price, discount, tax_amount, line_total, received_quantity, verification_status)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
          [line.id || `LINE-${randomUUID().slice(0, 8).toUpperCase()}`, invoiceId,
            line.inventoryItemId, line.description, line.invoicedQuantity, line.unit,
            line.unitPrice, line.discount ?? 0, line.taxAmount ?? 0, line.lineTotal,
            line.receivedQuantity ?? null, line.verificationStatus || "pending"]);
        }
        return this.listLinesByInvoiceId(invoiceId);
      });
    },
    async replaceLines(invoiceId, lines) {
      return transactionManager.runInTransaction(async () => {
        await query("DELETE FROM purchase_invoice_lines WHERE invoice_id=$1", [invoiceId]);
        return this.insertLines(invoiceId, lines);
      });
    },
    async listPaymentsByInvoiceId(invoiceId) {
      const r = await query("SELECT * FROM payments WHERE invoice_id=$1 ORDER BY payment_date ASC, created_at ASC, id ASC", [invoiceId]);
      return r.rows.map(mapPaymentRow);
    },
    async addPayment({ id, invoiceId, paymentDate, paymentMethod, paymentSource, amount, transactionReference = null, createdBy = null }) {
      const paymentId = id || randomUUID();
      try {
        await query(`
          INSERT INTO payments
            (id, invoice_id, payment_date, payment_method, payment_source, amount, transaction_reference, created_by)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [paymentId, invoiceId, paymentDate, paymentMethod, paymentSource, amount, transactionReference || null, createdBy || null]);
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new ConflictError(`Duplicate payment transaction reference '${transactionReference}' already exists on this invoice`);
        }
        throw error;
      }
      const r = await query("SELECT * FROM payments WHERE id=$1", [paymentId]);
      return mapPaymentRow(r.rows[0]);
    },
    async replacePayments(invoiceId, payments, createdBy = null) {
      return transactionManager.runInTransaction(async () => {
        await query("DELETE FROM payments WHERE invoice_id=$1", [invoiceId]);
        for (const entry of payments) {
          await this.addPayment({
            invoiceId, paymentDate: entry.paymentDate, paymentMethod: entry.paymentMethod,
            paymentSource: entry.paymentSource, amount: entry.amount,
            transactionReference: entry.transactionReference || null,
            createdBy: entry.createdBy ?? createdBy ?? null
          });
        }
        return this.listPaymentsByInvoiceId(invoiceId);
      });
    }
    ,
    async createInvoiceIntake(data) {
      const id = data.id || `IINT-${randomUUID().slice(0, 10).toUpperCase()}`;
      const r = await query(`
        INSERT INTO invoice_intakes (id,intake_date,supplier_name,bill_image_path,created_by)
        VALUES ($1,$2,$3,$4,$5) RETURNING *
      `, [id,data.intakeDate,data.supplierName || null,data.billImagePath,data.createdBy]);
      return mapInvoiceIntakeRow(r.rows[0]);
    },
    async listInvoiceIntakes({status = null, search = ""} = {}) {
      const q = String(search || "").trim();
      const r = await query(`
        SELECT * FROM invoice_intakes
        WHERE ($1::text IS NULL OR status=$1)
          AND ($2='' OR COALESCE(supplier_name,'') ILIKE $3 OR id ILIKE $3)
        ORDER BY intake_date DESC, created_at DESC
      `, [status || null,q,`%${q}%`]);
      return r.rows.map(mapInvoiceIntakeRow);
    },
    async findInvoiceIntakeById(id) {
      const r = await query("SELECT * FROM invoice_intakes WHERE id=$1",[id]);
      return mapInvoiceIntakeRow(r.rows[0]);
    },
    async reconcileInvoiceIntake(id, data, userId) {
      const r = await query(`
        UPDATE invoice_intakes SET status='reconciled', reconciliation_date=now(),
          invoice_number=$1, invoice_date=$2, purchase_method=$3, subtotal=$4,
          discount=$5, tax_amount=$6, other_charges=$7, total_amount=$8,
          payments=$9::jsonb, notes=$10, supplier_name=COALESCE($11,supplier_name), reconciled_by=$12, updated_at=now()
        WHERE id=$13 AND status='pending' RETURNING *
      `, [data.invoiceNumber,data.invoiceDate,data.purchaseMethod,data.subtotal,data.discount,
        data.taxAmount,data.otherCharges,data.totalAmount,JSON.stringify(data.payments || []),
        data.notes || null,data.supplierName || null,userId,id]);
      if (!r.rowCount) {
        const existing=await this.findInvoiceIntakeById(id);
        if (!existing) return null;
        throw new ConflictError("This invoice intake has already been reconciled");
      }
      return mapInvoiceIntakeRow(r.rows[0]);
    }
  };

  const idempotency = {
    async acquire({ key, method, path, userId, requestHash, ttlSeconds = 86400 }) {
      return transactionManager.runInTransaction(async () => {
        const expiresAt = new Date(Date.now() + ttlSeconds * 1000);
        await query("DELETE FROM idempotency_keys WHERE expires_at <= now()");
        const existingResult = await query(`
          SELECT * FROM idempotency_keys
          WHERE user_id=$1 AND method=$2 AND path=$3 AND idempotency_key=$4
          FOR UPDATE`, [userId, method, path, key]);
        const existing = existingResult.rows[0];
        if (existing) {
          if (existing.request_hash !== requestHash) return { state: "conflict" };
          if (existing.status === "completed") {
            return {
              state: "replay", statusCode: Number(existing.response_status || 200),
              body: existing.response_body ? JSON.parse(existing.response_body) : null
            };
          }
          if (existing.status === "in_progress") return { state: "in_progress" };
          await query(`
            UPDATE idempotency_keys SET status='in_progress', error_message=NULL,
              updated_at=now(), expires_at=$1 WHERE id=$2`, [expiresAt, existing.id]);
          return { state: "acquired", id: existing.id };
        }
        const id = `IDEM-${randomUUID().slice(0, 12).toUpperCase()}`;
        const inserted = await query(`
          INSERT INTO idempotency_keys
            (id, idempotency_key, method, path, user_id, request_hash, status, expires_at)
          VALUES ($1,$2,$3,$4,$5,$6,'in_progress',$7)
          ON CONFLICT (user_id, method, path, idempotency_key) DO NOTHING
          RETURNING id`, [id, key, method, path, userId, requestHash, expiresAt]);
        if (inserted.rows[0]) return { state: "acquired", id };
        const raced = await query(`
          SELECT * FROM idempotency_keys
          WHERE user_id=$1 AND method=$2 AND path=$3 AND idempotency_key=$4
          FOR UPDATE`, [userId, method, path, key]);
        const row = raced.rows[0];
        if (!row || row.request_hash !== requestHash) return { state: "conflict" };
        if (row.status === "completed") {
          return { state: "replay", statusCode: Number(row.response_status || 200), body: row.response_body ? JSON.parse(row.response_body) : null };
        }
        if (row.status === "in_progress") return { state: "in_progress" };
        await query(
          `UPDATE idempotency_keys SET status='in_progress', error_message=NULL,
            updated_at=now(), expires_at=$1 WHERE id=$2`,
          [expiresAt, row.id]
        );
        return { state: "acquired", id: row.id };
      });
    },
    async complete({ key, method, path, userId, responseStatus, responseBody }) {
      await query(`
        UPDATE idempotency_keys SET status='completed', response_status=$1, response_body=$2,
          error_message=NULL, updated_at=now()
        WHERE user_id=$3 AND method=$4 AND path=$5 AND idempotency_key=$6`,
      [Number(responseStatus || 200), JSON.stringify(responseBody ?? null), userId, method, path, key]);
    },
    async fail({ key, method, path, userId, errorMessage = null }) {
      await query(`
        UPDATE idempotency_keys SET status='failed', error_message=$1, updated_at=now()
        WHERE user_id=$2 AND method=$3 AND path=$4 AND idempotency_key=$5 AND status='in_progress'`,
      [errorMessage ? String(errorMessage).slice(0, 500) : null, userId, method, path, key]);
    }
  };

  const operationJournal = {
    async begin({ id = `OP-${randomUUID().slice(0, 12).toUpperCase()}`, operationType, entityType = null, entityId = null, idempotencyKey = null, payload = null, createdBy = null }) {
      await query(`
        INSERT INTO operation_journal
          (id, operation_type, entity_type, entity_id, idempotency_key, status, payload_json, created_by)
        VALUES ($1,$2,$3,$4,$5,'pending',$6,$7)`,
      [id, operationType, entityType, entityId, idempotencyKey, payload ? JSON.stringify(payload) : null, createdBy]);
      const r = await query("SELECT * FROM operation_journal WHERE id=$1", [id]);
      return mapJournalRow(r.rows[0]);
    },
    async markCompleted(id) {
      const r = await query("UPDATE operation_journal SET status='completed', error_message=NULL, updated_at=now() WHERE id=$1 RETURNING *", [id]);
      return mapJournalRow(r.rows[0]);
    },
    async markCompensated(id, errorMessage = null) {
      const r = await query("UPDATE operation_journal SET status='compensated', error_message=$1, updated_at=now() WHERE id=$2 RETURNING *", [errorMessage ? String(errorMessage).slice(0, 1000) : null, id]);
      return mapJournalRow(r.rows[0]);
    },
    async markCompensationFailed(id, errorMessage = null) {
      const r = await query("UPDATE operation_journal SET status='compensation_failed', error_message=$1, updated_at=now() WHERE id=$2 RETURNING *", [errorMessage ? String(errorMessage).slice(0, 1000) : null, id]);
      return mapJournalRow(r.rows[0]);
    },
    async findById(id) {
      const r = await query("SELECT * FROM operation_journal WHERE id=$1", [id]);
      return mapJournalRow(r.rows[0]);
    },
    async listByStatus(status = null) {
      const r = status
        ? await query("SELECT * FROM operation_journal WHERE status=$1 ORDER BY created_at DESC, id DESC", [status])
        : await query("SELECT * FROM operation_journal ORDER BY created_at DESC, id DESC");
      return r.rows.map(mapJournalRow);
    }
  };

  const auditLogs = {
    async record({ id = `AUD-${randomUUID().slice(0, 12).toUpperCase()}`, userId = null, username = null, userRole = null, operationType, entityType = null, entityId = null, category = null, previousValue = null, newValue = null, status = "success", errorMessage = null, ipAddress = null }) {
      await query(`
        INSERT INTO audit_logs
          (id, user_id, username, user_role, operation_type, entity_type, entity_id, category,
           previous_value_json, new_value_json, status, error_message, ip_address)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [id, userId, username, userRole, operationType, entityType, entityId, category,
        previousValue !== null && previousValue !== undefined ? JSON.stringify(previousValue) : null,
        newValue !== null && newValue !== undefined ? JSON.stringify(newValue) : null,
        status === "failure" ? "failure" : "success",
        errorMessage ? String(errorMessage).slice(0, 500) : null,
        ipAddress ? String(ipAddress).slice(0, 100) : null]);
      const r = await query("SELECT * FROM audit_logs WHERE id=$1", [id]);
      return mapAuditRow(r.rows[0]);
    },
    async list({ userId = null, operationType = null, entityType = null, entityId = null, status = null, limit = 100 } = {}) {
      const capped = Math.min(500, Math.max(1, Number(limit || 100)));
      const r = await query(`
        SELECT * FROM audit_logs
        WHERE ($1::text IS NULL OR user_id=$1)
          AND ($2::text IS NULL OR operation_type=$2)
          AND ($3::text IS NULL OR entity_type=$3)
          AND ($4::text IS NULL OR entity_id=$4)
          AND ($5::text IS NULL OR status=$5)
        ORDER BY created_at DESC, id DESC LIMIT $6`,
      [userId || null, operationType || null, entityType || null, entityId || null, status || null, capped]);
      return r.rows.map(mapAuditRow);
    }
  };

  return {
    transactionManager, health, users, categories, suppliers, inventory, packageTypes,
    stockMovements, purchaseInvoices, idempotency, operationJournal, auditLogs
  };
}
