import { randomUUID } from "node:crypto";
import { ConflictError } from "../../errors.js";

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
    status: row.status,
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
  const transactionManager = {
    runInTransaction(fn) {
      return db.transaction(fn)();
    }
  };

  const health = {
    ping() {
      db.prepare("SELECT 1 AS ok").get();
      return true;
    }
  };

  const users = {
    count() {
      return db.prepare("SELECT COUNT(*) AS count FROM users").get()?.count || 0;
    },
    findById(id) {
      return db
        .prepare("SELECT id, username, email, full_name, role, assigned_category, is_active, created_at FROM users WHERE id = ?")
        .get(id);
    },
    findByIdentifier(identifier) {
      return db
        .prepare("SELECT * FROM users WHERE lower(username) = lower(?) OR lower(email) = lower(?)")
        .get(identifier, identifier);
    },
    listAll() {
      return db
        .prepare("SELECT id, username, email, full_name, role, assigned_category, is_active, created_at FROM users ORDER BY created_at ASC")
        .all();
    },
    create({ id, username, email, fullName, role, assignedCategory, passwordHash }) {
      try {
        db.prepare(`
          INSERT INTO users (id, username, email, full_name, role, assigned_category, password_hash)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(id, username, email, fullName, role, assignedCategory ?? null, passwordHash);
        return this.findById(id);
      } catch (err) {
        if (err?.message?.includes("UNIQUE constraint failed: users")) {
          throw new ConflictError("A user with that username or email already exists");
        }
        throw err;
      }
    },
    purgeExpiredSessions(nowIso) {
      db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(nowIso);
    },
    createSession({ tokenHash, userId, expiresAt }) {
      db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)").run(
        tokenHash,
        userId,
        expiresAt
      );
    },
    findSessionWithUser(tokenHash) {
      return db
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
        .get(tokenHash);
    },
    deleteSession(tokenHash) {
      if (!tokenHash) return;
      db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(tokenHash);
    }
  };

  const categories = {
    exists(name) {
      return Boolean(db.prepare("SELECT name FROM categories WHERE name = ?").get(name));
    },
    listSubcategoriesMap() {
      const catRows = db.prepare("SELECT name FROM categories ORDER BY rowid ASC").all();
      const subRows = db.prepare("SELECT category_name, name FROM subcategories ORDER BY rowid ASC").all();
      const map = {};
      for (const cat of catRows) {
        map[cat.name] = [];
      }
      for (const row of subRows) {
        if (!map[row.category_name]) map[row.category_name] = [];
        map[row.category_name].push(row.name);
      }
      return map;
    },
    findCanonicalSubcategory(categoryName, subcategoryName) {
      const row = db
        .prepare("SELECT name FROM subcategories WHERE category_name = ? AND lower(name) = lower(?)")
        .get(String(categoryName || "").trim(), String(subcategoryName || "").trim());
      return row ? row.name : null;
    },
    addSubcategory(categoryName, subcategoryName) {
      return transactionManager.runInTransaction(() => {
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
      });
    }
  };

  const suppliers = {
    list({ search = "", activeOnly = false } = {}) {
      const cleanQuery = String(search || "").trim();
      const rows = db
        .prepare(`
          SELECT *
          FROM suppliers
          WHERE (@activeOnly = 0 OR is_active = 1)
            AND (@query = '' OR name LIKE @like OR COALESCE(contact_person, '') LIKE @like OR COALESCE(phone, '') LIKE @like OR COALESCE(email, '') LIKE @like OR COALESCE(tax_id, '') LIKE @like)
          ORDER BY name COLLATE NOCASE ASC
        `)
        .all({
          activeOnly: activeOnly ? 1 : 0,
          query: cleanQuery,
          like: `%${cleanQuery}%`
        });
      return rows.map(mapSupplierRow);
    },
    findById(id) {
      const row = db.prepare("SELECT * FROM suppliers WHERE id = ?").get(id);
      return mapSupplierRow(row);
    },
    findByName(name) {
      const cleanName = String(name || "").trim();
      if (!cleanName) return null;
      const row = db
        .prepare("SELECT * FROM suppliers WHERE lower(trim(name)) = lower(trim(?))")
        .get(cleanName);
      return mapSupplierRow(row);
    },
    create({ id, name, contactPerson = null, phone = null, email = null, address = null, taxId = null, notes = null, isActive = true }) {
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
        return this.findById(supId);
      } catch (err) {
        if (err?.message?.includes("UNIQUE constraint failed")) {
          throw new ConflictError(`Supplier '${String(name).trim()}' already exists`);
        }
        throw err;
      }
    },
    update(id, fields) {
      const existing = this.findById(id);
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
        return this.findById(id);
      } catch (err) {
        if (err?.message?.includes("UNIQUE constraint failed")) {
          throw new ConflictError(`Supplier '${String(fields.name).trim()}' already exists`);
        }
        throw err;
      }
    }
  };

  const inventory = {
    search({ query = "", status = null, category = null } = {}) {
      const cleanQuery = String(query || "").trim();
      const rows = db
        .prepare(`
          SELECT i.*, u.full_name AS created_by_name
          FROM inventory_items i
          LEFT JOIN users u ON u.id = i.created_by
          WHERE (@query = '' OR i.description LIKE @like OR i.category LIKE @like OR i.subcategory LIKE @like OR i.location LIKE @like OR COALESCE(i.notes, '') LIKE @like)
            AND (@status IS NULL OR i.status = @status)
            AND (@category IS NULL OR i.category = @category)
          ORDER BY i.created_at DESC, i.rowid DESC
        `)
        .all({
          query: cleanQuery,
          like: `%${cleanQuery}%`,
          status: status || null,
          category: category || null
        });
      return rows.map(mapInventoryRow);
    },
    findById(id) {
      const row = db
        .prepare(`
          SELECT i.*, u.full_name AS created_by_name
          FROM inventory_items i
          LEFT JOIN users u ON u.id = i.created_by
          WHERE i.id = ?
        `)
        .get(id);
      return mapInventoryRow(row);
    },
    create({
      id,
      description,
      category,
      subcategory,
      quantity = 0,
      unit,
      location,
      packDimension = null,
      status = "pending",
      image = null,
      notes = null,
      enteredAt,
      createdBy
    }) {
      db.prepare(`
        INSERT INTO inventory_items (
          id, description, category, subcategory, quantity, unit, location,
          pack_dimension, status, image, notes, entered_at, created_by
        )
        VALUES (
          @id, @description, @category, @subcategory, @quantity, @unit, @location,
          @packDimension, @status, @image, @notes, @enteredAt, @createdBy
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
        status,
        image: image || null,
        notes: notes || null,
        enteredAt,
        createdBy
      });
      return this.findById(id);
    },
    updateDetails(id, fields) {
      const existing = this.findById(id);
      if (!existing) return null;
      db.prepare(`
        UPDATE inventory_items
        SET description = ?,
            category = ?,
            subcategory = ?,
            unit = ?,
            location = ?,
            pack_dimension = ?,
            image = ?,
            notes = ?,
            updated_at = datetime('now')
        WHERE id = ?
      `).run(
        fields.description !== undefined ? fields.description : existing.description,
        fields.category !== undefined ? fields.category : existing.category,
        fields.subcategory !== undefined ? fields.subcategory : existing.subcategory,
        fields.unit !== undefined ? fields.unit : existing.unit,
        fields.location !== undefined ? fields.location : existing.location,
        fields.packDimension !== undefined ? fields.packDimension : existing.packDimension,
        fields.image !== undefined ? fields.image : existing.image,
        fields.notes !== undefined ? fields.notes : existing.notes,
        id
      );
      return this.findById(id);
    },
    setQuantityAndStatus(id, { quantity, status }) {
      const existing = this.findById(id);
      if (!existing) return null;
      db.prepare(`
        UPDATE inventory_items
        SET quantity = ?,
            status = COALESCE(?, status),
            updated_at = datetime('now')
        WHERE id = ?
      `).run(quantity, status ?? null, id);
      return this.findById(id);
    }
  };

  const stockMovements = {
    create({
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
      return this.findById(movId);
    },
    findById(id) {
      const row = db
        .prepare(`
          SELECT m.*, u.full_name AS created_by_name
          FROM stock_movements m
          LEFT JOIN users u ON u.id = m.created_by
          WHERE m.id = ?
        `)
        .get(id);
      return mapStockMovementRow(row);
    },
    listByItemId(inventoryItemId) {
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
    }
  };

  const purchaseInvoices = {
    list({ supplierId = null, status = null, search = "" } = {}) {
      const cleanSearch = String(search || "").trim();
      const rows = db
        .prepare(`
          SELECT pi.*, s.name AS supplier_name
          FROM purchase_invoices pi
          JOIN suppliers s ON s.id = pi.supplier_id
          WHERE (@supplierId IS NULL OR pi.supplier_id = @supplierId)
            AND (@status IS NULL OR pi.status = @status)
            AND (@search = '' OR pi.invoice_number LIKE @like OR s.name LIKE @like OR COALESCE(pi.notes, '') LIKE @like)
          ORDER BY pi.invoice_date DESC, pi.created_at DESC, pi.rowid DESC
        `)
        .all({
          supplierId: supplierId || null,
          status: status || null,
          search: cleanSearch,
          like: `%${cleanSearch}%`
        });
      return rows.map(mapInvoiceRow);
    },
    findById(id) {
      const row = db
        .prepare(`
          SELECT pi.*, s.name AS supplier_name
          FROM purchase_invoices pi
          JOIN suppliers s ON s.id = pi.supplier_id
          WHERE pi.id = ?
        `)
        .get(id);
      return mapInvoiceRow(row);
    },
    findByInvoiceNumber(invoiceNumber) {
      const row = db
        .prepare(`
          SELECT pi.*, s.name AS supplier_name
          FROM purchase_invoices pi
          JOIN suppliers s ON s.id = pi.supplier_id
          WHERE pi.invoice_number = ?
        `)
        .get(invoiceNumber);
      return mapInvoiceRow(row);
    },
    listByItemId(inventoryItemId) {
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
    },
    findLatestByItemId(inventoryItemId) {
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
    },
    create({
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
      const invId = id || `INV-${randomUUID().slice(0, 8).toUpperCase()}`;
      try {
        db.prepare(`
          INSERT INTO purchase_invoices (
            id, invoice_number, invoice_date, supplier_id, purchase_method,
            subtotal, discount, tax_amount, other_charges, total_amount,
            status, notes, created_by
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
        return this.findById(invId);
      } catch (err) {
        if (err?.message?.includes("UNIQUE constraint failed: purchase_invoices.invoice_number")) {
          throw new ConflictError("Duplicate invoice number: an invoice with this number already exists");
        }
        throw err;
      }
    },
    update(id, fields) {
      const existing = this.findById(id);
      if (!existing) return null;
      try {
        db.prepare(`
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
              updated_at = datetime('now')
          WHERE id = ?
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
          id
        );
        return this.findById(id);
      } catch (err) {
        if (err?.message?.includes("UNIQUE constraint failed: purchase_invoices.invoice_number")) {
          throw new ConflictError("Duplicate invoice number: an invoice with this number already exists");
        }
        throw err;
      }
    },
    listLinesByInvoiceId(invoiceId) {
      const rows = db
        .prepare("SELECT * FROM purchase_invoice_lines WHERE invoice_id = ? ORDER BY created_at ASC, rowid ASC")
        .all(invoiceId);
      return rows.map(mapInvoiceLineRow);
    },
    listLinesByItemId(inventoryItemId) {
      const rows = db
        .prepare("SELECT * FROM purchase_invoice_lines WHERE inventory_item_id = ? ORDER BY created_at DESC, rowid DESC")
        .all(inventoryItemId);
      return rows.map(mapInvoiceLineRow);
    },
    insertLines(invoiceId, lines) {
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
      return this.listLinesByInvoiceId(invoiceId);
    },
    replaceLines(invoiceId, lines) {
      db.prepare("DELETE FROM purchase_invoice_lines WHERE invoice_id = ?").run(invoiceId);
      return this.insertLines(invoiceId, lines);
    },
    listPaymentsByInvoiceId(invoiceId) {
      const rows = db
        .prepare("SELECT * FROM payments WHERE invoice_id = ? ORDER BY payment_date ASC, rowid ASC")
        .all(invoiceId);
      return rows.map(mapPaymentRow);
    },
    addPayment({
      id,
      invoiceId,
      paymentDate,
      paymentMethod,
      paymentSource,
      amount,
      transactionReference = null,
      createdBy = null
    }) {
      const payId = id || randomUUID();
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
      const row = db.prepare("SELECT * FROM payments WHERE id = ?").get(payId);
      return mapPaymentRow(row);
    },
    replacePayments(invoiceId, payments, createdBy = null) {
      db.prepare("DELETE FROM payments WHERE invoice_id = ?").run(invoiceId);
      for (const entry of payments) {
        this.addPayment({
          invoiceId,
          paymentDate: entry.paymentDate,
          paymentMethod: entry.paymentMethod,
          paymentSource: entry.paymentSource,
          amount: entry.amount,
          transactionReference: entry.transactionReference || null,
          createdBy: entry.createdBy ?? createdBy ?? null
        });
      }
      return this.listPaymentsByInvoiceId(invoiceId);
    }
  };

  return {
    transactionManager,
    health,
    users,
    categories,
    suppliers,
    inventory,
    stockMovements,
    purchaseInvoices
  };
}
