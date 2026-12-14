import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { AppError, CompensationFailedError, ConflictError } from "../../errors.js";

export class CatalystNotConfiguredError extends AppError {
  constructor(message = "Zoho Catalyst Data Store adapter is not configured in this environment") {
    super(message, 503, "CATALYST_NOT_CONFIGURED");
  }
}

export const CATALYST_TABLES = Object.freeze({
  users: "users",
  sessions: "sessions",
  categories: "categories",
  subcategories: "subcategories",
  suppliers: "suppliers",
  inventoryItems: "inventory_items",
  stockMovements: "stock_movements",
  purchaseInvoices: "purchase_invoices",
  purchaseInvoiceLines: "purchase_invoice_lines",
  payments: "payments",
  idempotencyKeys: "idempotency_keys",
  operationJournal: "operation_journal",
  auditLogs: "audit_logs"
});

const ZCQL_PAGE_SIZE = 300;

function escapeZcqlLiteral(value) {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "boolean") return value ? "true" : "false";
  return `'${String(value)
    .replace(/\0/g, "")
    .replace(/\\/g, "\\\\")
    .replace(/'/g, "''")
    .replace(/\r/g, "\\r")
    .replace(/\n/g, "\\n")}'`;
}

/**
 * Zoho Catalyst CloudScale Data Store Repository Adapter.
 *
 * Implements the exact same async repository contract as `createSqliteRepositories`,
 * mapping Stockwise domain IDs (`external_id`) to Catalyst Data Store `ROWID` keys
 * and enforcing LIFO compensating rollbacks + an operation journal inside `transactionManager`.
 *
 * IMPORTANT PLATFORM LIMITATIONS (Zoho Catalyst Data Store / ZCQL):
 * - Catalyst Data Store has NO multi-table SQL ACID transactions (`BEGIN`/`COMMIT`/`ROLLBACK`).
 * - SDK `table.updateRow()` targets `ROWID` only and lacks native conditional `WHERE version = ...`
 *   predicates, leaving a TOCTOU window under concurrent AppSail workers compared to SQLite/PostgreSQL.
 * - Crash mid-flight leaves an `'pending'` entry in `operation_journal`; failed compensations leave
 *   `'compensation_failed'` and throw `CompensationFailedError` instead of swallowing errors.
 */
export function createCatalystRepositories({ getCatalystApp, tables = CATALYST_TABLES } = {}) {
  const txStorage = new AsyncLocalStorage();

  function requireCatalystApp() {
    const catalystApp = typeof getCatalystApp === "function" ? getCatalystApp() : null;
    if (!catalystApp) {
      throw new CatalystNotConfiguredError(
        "Zoho Catalyst AppSail request context (zcatalyst-sdk-node) is unavailable. Keep REPOSITORY_ADAPTER=sqlite locally or deploy inside Catalyst AppSail."
      );
    }
    return catalystApp;
  }

  function getTable(tableName) {
    return requireCatalystApp().datastore().table(tableName);
  }

  async function queryZcql(sql) {
    const zcql = requireCatalystApp().zcql();
    const rows = await zcql.executeZCQLQuery(sql);
    return Array.isArray(rows) ? rows : [];
  }

  async function queryAllPaginated(baseSql) {
    const results = [];
    let offset = 0;
    while (true) {
      const page = await queryZcql(`${baseSql} LIMIT ${offset}, ${ZCQL_PAGE_SIZE}`);
      results.push(...page);
      if (page.length < ZCQL_PAGE_SIZE) break;
      offset += ZCQL_PAGE_SIZE;
    }
    return results;
  }

  function registerCompensation(undoFn, label = "compensation") {
    const ctx = txStorage.getStore();
    if (ctx) {
      ctx.undoStack.push({ label, undoFn });
    }
  }

  async function safeBeginJournalIfNeeded(ctx) {
    if (!ctx || ctx.journalId || ctx.journalDisabled) return;
    try {
      const entry = await operationJournal.begin({
        id: `OP-${randomUUID().slice(0, 12).toUpperCase()}`,
        operationType: ctx.operationType || "CATALYST_TX",
        entityType: ctx.entityType || null,
        entityId: ctx.entityId || null,
        idempotencyKey: ctx.idempotencyKey || null,
        createdBy: ctx.createdBy || null
      });
      ctx.journalId = entry.id;
    } catch (err) {
      if (err instanceof CatalystNotConfiguredError) throw err;
      ctx.journalDisabled = true;
    }
  }

  const transactionManager = {
    async runInTransaction(fn, meta = {}) {
      const existing = txStorage.getStore();
      if (existing) {
        return await fn();
      }
      const ctx = {
        undoStack: [],
        journalId: null,
        journalDisabled: false,
        operationType: meta.operationType || "CATALYST_TX",
        entityType: meta.entityType || null,
        entityId: meta.entityId || null,
        idempotencyKey: meta.idempotencyKey || null,
        createdBy: meta.createdBy || null
      };
      try {
        const result = await txStorage.run(ctx, async () => {
          const out = await fn();
          return out;
        });
        if (ctx.journalId) {
          await operationJournal.markCompleted(ctx.journalId).catch((jErr) => {
            console.error("Catalyst operationJournal.markCompleted failed:", jErr);
          });
        }
        return result;
      } catch (err) {
        const compensationErrors = [];
        for (let i = ctx.undoStack.length - 1; i >= 0; i -= 1) {
          const step = ctx.undoStack[i];
          try {
            await step.undoFn();
          } catch (undoErr) {
            compensationErrors.push({
              step: step.label,
              error: undoErr?.message || String(undoErr)
            });
          }
        }

        if (compensationErrors.length > 0) {
          console.error("Catalyst compensating rollback failed:", {
            primaryError: err?.message || String(err),
            compensationErrors
          });
          if (ctx.journalId) {
            await operationJournal
              .markCompensationFailed(
                ctx.journalId,
                JSON.stringify({ primaryError: err?.message, compensationErrors })
              )
              .catch(() => {});
          }
          throw new CompensationFailedError(
            `Operation failed (${err?.message || "unknown error"}) and compensating rollback partially failed`,
            {
              primaryError: err?.message || String(err),
              compensationErrors,
              journalId: ctx.journalId
            }
          );
        }

        if (ctx.journalId) {
          await operationJournal.markCompensated(ctx.journalId, err?.message || String(err)).catch(() => {});
        }
        throw err;
      }
    }
  };

  const health = {
    async ping() {
      await queryZcql(`SELECT ROWID FROM ${tables.categories} LIMIT 0, 1`);
      return { ok: true, adapter: "catalyst-datastore" };
    }
  };

  const users = {
    async count() {
      const rows = await queryZcql(`SELECT COUNT(ROWID) AS total FROM ${tables.users}`);
      return Number(rows[0]?.[tables.users]?.total ?? rows[0]?.total ?? 0);
    },
    async countByRole(role, { activeOnly = true } = {}) {
      const activeClause = activeOnly ? " AND is_active = true" : "";
      const rows = await queryZcql(
        `SELECT COUNT(ROWID) AS total FROM ${tables.users} WHERE role = ${escapeZcqlLiteral(role)}${activeClause}`
      );
      return Number(rows[0]?.[tables.users]?.total ?? rows[0]?.total ?? 0);
    },
    async findById(id) {
      const rows = await queryZcql(
        `SELECT * FROM ${tables.users} WHERE external_id = ${escapeZcqlLiteral(id)} LIMIT 0, 1`
      );
      const row = rows[0]?.[tables.users] || null;
      return row ? { ...row, id: row.external_id } : null;
    },
    async findByIdentifier(identifier) {
      const clean = String(identifier || "").trim().toLowerCase();
      const rows = await queryZcql(
        `SELECT * FROM ${tables.users} WHERE username = ${escapeZcqlLiteral(clean)} OR email = ${escapeZcqlLiteral(clean)} LIMIT 0, 1`
      );
      const row = rows[0]?.[tables.users] || null;
      return row ? { ...row, id: row.external_id } : null;
    },
    async listAll() {
      const rows = await queryAllPaginated(
        `SELECT ROWID, external_id, username, email, full_name, role, assigned_category, is_active, CREATEDTIME FROM ${tables.users} ORDER BY CREATEDTIME ASC`
      );
      return rows.map((r) => {
        const u = r[tables.users];
        return { ...u, id: u.external_id, created_at: u.CREATEDTIME };
      });
    },
    async create(user) {
      const existing = await this.findByIdentifier(user.username) || await this.findByIdentifier(user.email);
      if (existing) {
        throw new ConflictError("A user with that username or email already exists");
      }
      const table = getTable(tables.users);
      await safeBeginJournalIfNeeded(txStorage.getStore());
      const inserted = await table.insertRow({
        external_id: user.id,
        username: user.username.toLowerCase(),
        email: user.email.toLowerCase(),
        full_name: user.fullName,
        role: user.role,
        assigned_category: user.assignedCategory ?? null,
        password_hash: user.passwordHash,
        is_active: true
      });
      registerCompensation(() => table.deleteRow(inserted.ROWID), `delete user ${user.id}`);
      return { ...inserted, id: inserted.external_id, created_at: inserted.CREATEDTIME };
    },
    async update(id, fields) {
      const existing = await this.findById(id);
      if (!existing) return null;
      const table = getTable(tables.users);
      await safeBeginJournalIfNeeded(txStorage.getStore());
      const snapshot = { ...existing };
      await table.updateRow({
        ROWID: existing.ROWID,
        full_name: fields.fullName !== undefined ? fields.fullName : existing.full_name,
        role: fields.role !== undefined ? fields.role : existing.role,
        assigned_category: fields.assignedCategory !== undefined ? fields.assignedCategory : existing.assigned_category,
        is_active: fields.isActive !== undefined ? Boolean(fields.isActive) : Boolean(existing.is_active),
        password_hash: fields.passwordHash !== undefined ? fields.passwordHash : existing.password_hash
      });
      registerCompensation(
        () =>
          table.updateRow({
            ROWID: snapshot.ROWID,
            full_name: snapshot.full_name,
            role: snapshot.role,
            assigned_category: snapshot.assigned_category,
            is_active: Boolean(snapshot.is_active),
            password_hash: snapshot.password_hash
          }),
        `restore user ${id}`
      );
      return this.findById(id);
    },
    async purgeExpiredSessions(nowIso) {
      const rows = await queryAllPaginated(
        `SELECT ROWID FROM ${tables.sessions} WHERE expires_at <= ${escapeZcqlLiteral(nowIso)}`
      );
      if (rows.length > 0) {
        const table = getTable(tables.sessions);
        for (const r of rows) {
          await table.deleteRow(r[tables.sessions].ROWID);
        }
      }
    },
    async createSession({ tokenHash, userId, expiresAt }) {
      const userRow = await queryZcql(
        `SELECT ROWID FROM ${tables.users} WHERE external_id = ${escapeZcqlLiteral(userId)} LIMIT 0, 1`
      );
      const userRowId = userRow[0]?.[tables.users]?.ROWID;
      if (!userRowId) {
        throw new Error(`User not found in Catalyst Data Store: ${userId}`);
      }
      const table = getTable(tables.sessions);
      await safeBeginJournalIfNeeded(txStorage.getStore());
      const inserted = await table.insertRow({
        token_hash: tokenHash,
        user_rowid: userRowId,
        user_id: userId,
        expires_at: expiresAt
      });
      registerCompensation(() => table.deleteRow(inserted.ROWID), "delete session");
    },
    async findSessionWithUser(tokenHash) {
      const rows = await queryZcql(
        `SELECT s.token_hash, s.expires_at, u.* FROM ${tables.sessions} s INNER JOIN ${tables.users} u ON s.user_rowid = u.ROWID WHERE s.token_hash = ${escapeZcqlLiteral(tokenHash)} LIMIT 0, 1`
      );
      if (!rows[0]) return null;
      const s = rows[0][tables.sessions];
      const u = rows[0][tables.users];
      return {
        token_hash: s.token_hash,
        expires_at: s.expires_at,
        id: u.external_id,
        username: u.username,
        email: u.email,
        full_name: u.full_name,
        role: u.role,
        assigned_category: u.assigned_category,
        is_active: u.is_active,
        created_at: u.CREATEDTIME
      };
    },
    async deleteSession(tokenHash) {
      if (!tokenHash) return;
      const rows = await queryZcql(
        `SELECT ROWID FROM ${tables.sessions} WHERE token_hash = ${escapeZcqlLiteral(tokenHash)} LIMIT 0, 1`
      );
      if (rows[0]?.[tables.sessions]?.ROWID) {
        await getTable(tables.sessions).deleteRow(rows[0][tables.sessions].ROWID);
      }
    },
    async deleteSessionsByUserId(userId) {
      if (!userId) return;
      const rows = await queryAllPaginated(
        `SELECT ROWID FROM ${tables.sessions} WHERE user_id = ${escapeZcqlLiteral(userId)}`
      );
      if (rows.length > 0) {
        const table = getTable(tables.sessions);
        for (const r of rows) {
          await table.deleteRow(r[tables.sessions].ROWID);
        }
      }
    }
  };

  const categories = {
    async exists(name) {
      const rows = await queryZcql(
        `SELECT ROWID FROM ${tables.categories} WHERE name = ${escapeZcqlLiteral(name)} LIMIT 0, 1`
      );
      return rows.length > 0;
    },
    async listSubcategoriesMap() {
      const catRows = await queryAllPaginated(`SELECT name FROM ${tables.categories}`);
      const subRows = await queryAllPaginated(`SELECT category_name, name FROM ${tables.subcategories}`);
      const map = {};
      for (const r of catRows) {
        map[r[tables.categories].name] = [];
      }
      for (const r of subRows) {
        const sub = r[tables.subcategories];
        if (!map[sub.category_name]) map[sub.category_name] = [];
        map[sub.category_name].push(sub.name);
      }
      return map;
    },
    async findCanonicalSubcategory(categoryName, subcategoryName) {
      const rows = await queryAllPaginated(
        `SELECT name FROM ${tables.subcategories} WHERE category_name = ${escapeZcqlLiteral(categoryName)}`
      );
      const target = String(subcategoryName || "").trim().toLowerCase();
      const match = rows.find((r) => String(r[tables.subcategories].name || "").toLowerCase() === target);
      return match ? match[tables.subcategories].name : null;
    },
    async addSubcategory(categoryName, subcategoryName) {
      return transactionManager.runInTransaction(async () => {
        const cleanCategory = String(categoryName || "").trim();
        const cleanSub = String(subcategoryName || "").trim();
        await safeBeginJournalIfNeeded(txStorage.getStore());
        if (!(await this.exists(cleanCategory))) {
          const catTable = getTable(tables.categories);
          const insertedCat = await catTable.insertRow({
            name: cleanCategory,
            description: `${cleanCategory} inventory category`
          });
          registerCompensation(() => catTable.deleteRow(insertedCat.ROWID), `delete category ${cleanCategory}`);
        }
        const existing = await this.findCanonicalSubcategory(cleanCategory, cleanSub);
        if (!existing) {
          const subTable = getTable(tables.subcategories);
          const insertedSub = await subTable.insertRow({
            external_id: `SUB-${randomUUID().slice(0, 8).toUpperCase()}`,
            category_name: cleanCategory,
            name: cleanSub
          });
          registerCompensation(() => subTable.deleteRow(insertedSub.ROWID), `delete subcategory ${cleanSub}`);
        }
        const map = await this.listSubcategoriesMap();
        return {
          category: cleanCategory,
          subcategories: map[cleanCategory] || [],
          added: existing || cleanSub,
          alreadyExists: Boolean(existing)
        };
      });
    }
  };

  const suppliers = {
    async list({ search = "", activeOnly = false } = {}) {
      const clauses = [];
      if (activeOnly) clauses.push("is_active = true");
      const where = clauses.length ? ` WHERE ${clauses.join(" AND ")}` : "";
      const rows = await queryAllPaginated(`SELECT * FROM ${tables.suppliers}${where}`);
      const q = String(search || "").trim().toLowerCase();
      return rows
        .map((r) => r[tables.suppliers])
        .filter((s) =>
          !q ||
          [s.name, s.contact_person, s.phone, s.email, s.tax_id].some((v) =>
            String(v || "").toLowerCase().includes(q)
          )
        )
        .map((s) => ({
          id: s.external_id,
          name: s.name,
          contactPerson: s.contact_person ?? null,
          phone: s.phone ?? null,
          email: s.email ?? null,
          address: s.address ?? null,
          taxId: s.tax_id ?? null,
          notes: s.notes ?? null,
          isActive: Boolean(s.is_active),
          createdAt: s.CREATEDTIME,
          updatedAt: s.MODIFIEDTIME
        }));
    },
    async findById(id) {
      const rows = await queryZcql(
        `SELECT * FROM ${tables.suppliers} WHERE external_id = ${escapeZcqlLiteral(id)} LIMIT 0, 1`
      );
      const s = rows[0]?.[tables.suppliers];
      if (!s) return null;
      return {
        id: s.external_id,
        _rowId: s.ROWID,
        name: s.name,
        contactPerson: s.contact_person ?? null,
        phone: s.phone ?? null,
        email: s.email ?? null,
        address: s.address ?? null,
        taxId: s.tax_id ?? null,
        notes: s.notes ?? null,
        isActive: Boolean(s.is_active),
        createdAt: s.CREATEDTIME,
        updatedAt: s.MODIFIEDTIME
      };
    },
    async findByName(name) {
      const target = String(name || "").trim().toLowerCase();
      if (!target) return null;
      const all = await this.list();
      return all.find((s) => s.name.trim().toLowerCase() === target) || null;
    },
    async create(data) {
      const dup = await this.findByName(data.name);
      if (dup) throw new ConflictError(`Supplier '${String(data.name).trim()}' already exists`);
      const supId = data.id || `SUP-${randomUUID().slice(0, 8).toUpperCase()}`;
      const table = getTable(tables.suppliers);
      await safeBeginJournalIfNeeded(txStorage.getStore());
      const inserted = await table.insertRow({
        external_id: supId,
        name: String(data.name).trim(),
        contact_person: data.contactPerson ?? null,
        phone: data.phone ?? null,
        email: data.email ?? null,
        address: data.address ?? null,
        tax_id: data.taxId ?? null,
        notes: data.notes ?? null,
        is_active: data.isActive !== undefined ? Boolean(data.isActive) : true
      });
      registerCompensation(() => table.deleteRow(inserted.ROWID), `delete supplier ${supId}`);
      return this.findById(supId);
    },
    async update(id, fields) {
      const existing = await this.findById(id);
      if (!existing) return null;
      if (fields.name !== undefined) {
        const dup = await this.findByName(fields.name);
        if (dup && dup.id !== id) {
          throw new ConflictError(`Supplier '${String(fields.name).trim()}' already exists`);
        }
      }
      const table = getTable(tables.suppliers);
      const snapshot = { ...existing };
      await safeBeginJournalIfNeeded(txStorage.getStore());
      await table.updateRow({
        ROWID: existing._rowId,
        name: fields.name !== undefined ? String(fields.name).trim() : existing.name,
        contact_person: fields.contactPerson !== undefined ? fields.contactPerson : existing.contactPerson,
        phone: fields.phone !== undefined ? fields.phone : existing.phone,
        email: fields.email !== undefined ? fields.email : existing.email,
        address: fields.address !== undefined ? fields.address : existing.address,
        tax_id: fields.taxId !== undefined ? fields.taxId : existing.taxId,
        notes: fields.notes !== undefined ? fields.notes : existing.notes,
        is_active: fields.isActive !== undefined ? Boolean(fields.isActive) : existing.isActive
      });
      registerCompensation(
        () =>
          table.updateRow({
            ROWID: snapshot._rowId,
            name: snapshot.name,
            contact_person: snapshot.contactPerson,
            phone: snapshot.phone,
            email: snapshot.email,
            address: snapshot.address,
            tax_id: snapshot.taxId,
            notes: snapshot.notes,
            is_active: snapshot.isActive
          }),
        `restore supplier ${id}`
      );
      return this.findById(id);
    }
  };

  const inventory = {
    async search({ query = "", status = null, category = null } = {}) {
      const clauses = [];
      if (status) clauses.push(`status = ${escapeZcqlLiteral(status)}`);
      if (category) clauses.push(`category = ${escapeZcqlLiteral(category)}`);
      const where = clauses.length ? ` WHERE ${clauses.join(" AND ")}` : "";
      const rows = await queryAllPaginated(
        `SELECT * FROM ${tables.inventoryItems}${where} ORDER BY CREATEDTIME DESC`
      );
      const q = String(query || "").trim().toLowerCase();
      return rows
        .map((r) => r[tables.inventoryItems])
        .filter((item) =>
          !q ||
          [item.description, item.category, item.subcategory, item.location, item.notes].some((v) =>
            String(v || "").toLowerCase().includes(q)
          )
        )
        .map((i) => ({
          id: i.external_id,
          description: i.description,
          category: i.category,
          subcategory: i.subcategory,
          quantity: Number(i.quantity),
          unit: i.unit,
          location: i.location,
          packDimension: i.pack_dimension ?? null,
          status: i.status,
          version: Number(i.version ?? 1),
          image: i.image ?? null,
          notes: i.notes ?? null,
          enteredAt: i.entered_at,
          createdBy: i.created_by,
          createdByName: i.created_by_name ?? i.created_by,
          createdAt: i.CREATEDTIME,
          updatedAt: i.MODIFIEDTIME
        }));
    },
    async findById(id) {
      const rows = await queryZcql(
        `SELECT * FROM ${tables.inventoryItems} WHERE external_id = ${escapeZcqlLiteral(id)} LIMIT 0, 1`
      );
      const i = rows[0]?.[tables.inventoryItems];
      if (!i) return null;
      return {
        id: i.external_id,
        _rowId: i.ROWID,
        description: i.description,
        category: i.category,
        subcategory: i.subcategory,
        quantity: Number(i.quantity),
        unit: i.unit,
        location: i.location,
        packDimension: i.pack_dimension ?? null,
        status: i.status,
        version: Number(i.version ?? 1),
        image: i.image ?? null,
        notes: i.notes ?? null,
        enteredAt: i.entered_at,
        createdBy: i.created_by,
        createdByName: i.created_by_name ?? i.created_by,
        createdAt: i.CREATEDTIME,
        updatedAt: i.MODIFIEDTIME
      };
    },
    async create(item) {
      const table = getTable(tables.inventoryItems);
      await safeBeginJournalIfNeeded(txStorage.getStore());
      const inserted = await table.insertRow({
        external_id: item.id,
        description: item.description,
        category: item.category,
        subcategory: item.subcategory,
        quantity: item.quantity ?? 0,
        unit: item.unit,
        location: item.location,
        pack_dimension: item.packDimension ?? null,
        status: item.status || "pending",
        version: 1,
        image: item.image ?? null,
        notes: item.notes ?? null,
        entered_at: item.enteredAt,
        created_by: item.createdBy
      });
      registerCompensation(() => table.deleteRow(inserted.ROWID), `delete inventory item ${item.id}`);
      return this.findById(item.id);
    },
    async updateDetails(id, fields) {
      const existing = await this.findById(id);
      if (!existing) return null;
      if (fields.expectedVersion !== undefined && Number(existing.version) !== Number(fields.expectedVersion)) {
        throw new ConflictError("Concurrent item update detected; please retry");
      }
      const table = getTable(tables.inventoryItems);
      const snapshot = { ...existing };
      const nextVersion = Number(existing.version || 1) + 1;
      await safeBeginJournalIfNeeded(txStorage.getStore());
      await table.updateRow({
        ROWID: existing._rowId,
        description: fields.description ?? existing.description,
        category: fields.category ?? existing.category,
        subcategory: fields.subcategory ?? existing.subcategory,
        unit: fields.unit ?? existing.unit,
        location: fields.location ?? existing.location,
        pack_dimension: fields.packDimension !== undefined ? fields.packDimension : existing.packDimension,
        image: fields.image !== undefined ? fields.image : existing.image,
        notes: fields.notes !== undefined ? fields.notes : existing.notes,
        version: nextVersion
      });
      registerCompensation(
        () =>
          table.updateRow({
            ROWID: snapshot._rowId,
            description: snapshot.description,
            category: snapshot.category,
            subcategory: snapshot.subcategory,
            unit: snapshot.unit,
            location: snapshot.location,
            pack_dimension: snapshot.packDimension,
            image: snapshot.image,
            notes: snapshot.notes,
            version: snapshot.version
          }),
        `restore item details ${id}`
      );
      return this.findById(id);
    },
    async setQuantityAndStatus(id, { quantity, status, expectedQuantity = undefined, expectedVersion = undefined }) {
      const existing = await this.findById(id);
      if (!existing) return null;
      if (
        expectedQuantity !== undefined &&
        Math.abs(Number(existing.quantity) - Number(expectedQuantity)) >= 0.0001
      ) {
        throw new ConflictError("Concurrent stock modification detected; please retry");
      }
      if (expectedVersion !== undefined && Number(existing.version) !== Number(expectedVersion)) {
        throw new ConflictError("Concurrent stock version modification detected; please retry");
      }
      const table = getTable(tables.inventoryItems);
      const prevQuantity = existing.quantity;
      const prevStatus = existing.status;
      const prevVersion = Number(existing.version || 1);
      await safeBeginJournalIfNeeded(txStorage.getStore());
      await table.updateRow({
        ROWID: existing._rowId,
        quantity,
        status: status ?? existing.status,
        version: prevVersion + 1
      });
      registerCompensation(
        () =>
          table.updateRow({
            ROWID: existing._rowId,
            quantity: prevQuantity,
            status: prevStatus,
            version: prevVersion
          }),
        `restore stock ${id} (${prevQuantity})`
      );
      return this.findById(id);
    }
  };

  const stockMovements = {
    async create(movement) {
      const item = await inventory.findById(movement.inventoryItemId);
      if (!item) throw new Error(`Inventory item missing: ${movement.inventoryItemId}`);
      const movId = movement.id || randomUUID();
      const table = getTable(tables.stockMovements);
      await safeBeginJournalIfNeeded(txStorage.getStore());
      const inserted = await table.insertRow({
        external_id: movId,
        inventory_item_rowid: item._rowId,
        inventory_item_id: movement.inventoryItemId,
        movement_type: movement.movementType,
        quantity: movement.quantity,
        quantity_before: movement.quantityBefore,
        quantity_after: movement.quantityAfter,
        source_location: movement.sourceLocation ?? null,
        destination_location: movement.destinationLocation ?? null,
        reason: movement.reason,
        reference_type: movement.referenceType ?? null,
        reference_id: movement.referenceId ?? null,
        created_by: movement.createdBy
      });
      registerCompensation(() => table.deleteRow(inserted.ROWID), `delete stock movement ${movId}`);
      return this.findById(movId);
    },
    async findById(id) {
      const rows = await queryZcql(
        `SELECT * FROM ${tables.stockMovements} WHERE external_id = ${escapeZcqlLiteral(id)} LIMIT 0, 1`
      );
      const m = rows[0]?.[tables.stockMovements];
      if (!m) return null;
      const delta = Math.round(((Number(m.quantity_after) - Number(m.quantity_before)) + Number.EPSILON) * 100) / 100;
      return {
        id: m.external_id,
        inventoryItemId: m.inventory_item_id,
        itemId: m.inventory_item_id,
        movementType: m.movement_type,
        quantity: Number(m.quantity),
        quantityDelta: delta,
        quantityBefore: Number(m.quantity_before),
        quantityAfter: Number(m.quantity_after),
        sourceLocation: m.source_location ?? null,
        destinationLocation: m.destination_location ?? null,
        reason: m.reason,
        referenceType: m.reference_type ?? null,
        referenceId: m.reference_id ?? null,
        createdBy: m.created_by,
        createdAt: m.CREATEDTIME
      };
    },
    async listByItemId(inventoryItemId) {
      const rows = await queryAllPaginated(
        `SELECT * FROM ${tables.stockMovements} WHERE inventory_item_id = ${escapeZcqlLiteral(inventoryItemId)} ORDER BY CREATEDTIME DESC`
      );
      return rows.map((r) => {
        const m = r[tables.stockMovements];
        const delta = Math.round(((Number(m.quantity_after) - Number(m.quantity_before)) + Number.EPSILON) * 100) / 100;
        return {
          id: m.external_id,
          inventoryItemId: m.inventory_item_id,
          itemId: m.inventory_item_id,
          movementType: m.movement_type,
          quantity: Number(m.quantity),
          quantityDelta: delta,
          quantityBefore: Number(m.quantity_before),
          quantityAfter: Number(m.quantity_after),
          sourceLocation: m.source_location ?? null,
          destinationLocation: m.destination_location ?? null,
          reason: m.reason,
          referenceType: m.reference_type ?? null,
          referenceId: m.reference_id ?? null,
          createdBy: m.created_by,
          createdAt: m.CREATEDTIME
        };
      });
    }
  };

  const purchaseInvoices = {
    async list({ supplierId = null, status = null, search = "" } = {}) {
      const clauses = [];
      if (supplierId) clauses.push(`supplier_id = ${escapeZcqlLiteral(supplierId)}`);
      if (status) clauses.push(`status = ${escapeZcqlLiteral(status)}`);
      const where = clauses.length ? ` WHERE ${clauses.join(" AND ")}` : "";
      const rows = await queryAllPaginated(
        `SELECT pi.*, s.name FROM ${tables.purchaseInvoices} pi INNER JOIN ${tables.suppliers} s ON pi.supplier_rowid = s.ROWID${where} ORDER BY pi.invoice_date DESC`
      );
      const q = String(search || "").trim().toLowerCase();
      return rows
        .map((r) => ({ pi: r[tables.purchaseInvoices], s: r[tables.suppliers] }))
        .filter(({ pi, s }) =>
          !q ||
          [pi.invoice_number, s?.name, pi.notes].some((v) => String(v || "").toLowerCase().includes(q))
        )
        .map(({ pi, s }) => ({
          id: pi.external_id,
          invoiceNumber: pi.invoice_number,
          invoiceDate: pi.invoice_date,
          supplierId: pi.supplier_id,
          supplier: s?.name ?? null,
          purchaseMethod: pi.purchase_method,
          subtotal: Number(pi.subtotal),
          discount: Number(pi.discount),
          taxAmount: Number(pi.tax_amount),
          otherCharges: Number(pi.other_charges),
          totalAmount: Number(pi.total_amount),
          status: pi.status,
          version: Number(pi.version ?? 1),
          notes: pi.notes ?? null,
          createdBy: pi.created_by ?? null,
          createdAt: pi.CREATEDTIME,
          updatedAt: pi.MODIFIEDTIME
        }));
    },
    async findById(id) {
      const rows = await queryZcql(
        `SELECT pi.*, s.name FROM ${tables.purchaseInvoices} pi INNER JOIN ${tables.suppliers} s ON pi.supplier_rowid = s.ROWID WHERE pi.external_id = ${escapeZcqlLiteral(id)} LIMIT 0, 1`
      );
      if (!rows[0]) return null;
      const pi = rows[0][tables.purchaseInvoices];
      const s = rows[0][tables.suppliers];
      return {
        id: pi.external_id,
        _rowId: pi.ROWID,
        invoiceNumber: pi.invoice_number,
        invoiceDate: pi.invoice_date,
        supplierId: pi.supplier_id,
        supplier: s?.name ?? null,
        purchaseMethod: pi.purchase_method,
        subtotal: Number(pi.subtotal),
        discount: Number(pi.discount),
        taxAmount: Number(pi.tax_amount),
        otherCharges: Number(pi.other_charges),
        totalAmount: Number(pi.total_amount),
        status: pi.status,
        version: Number(pi.version ?? 1),
        notes: pi.notes ?? null,
        createdBy: pi.created_by ?? null,
        createdAt: pi.CREATEDTIME,
        updatedAt: pi.MODIFIEDTIME
      };
    },
    async findByInvoiceNumber(invoiceNumber) {
      const rows = await queryZcql(
        `SELECT pi.*, s.name FROM ${tables.purchaseInvoices} pi INNER JOIN ${tables.suppliers} s ON pi.supplier_rowid = s.ROWID WHERE pi.invoice_number = ${escapeZcqlLiteral(invoiceNumber)} LIMIT 0, 1`
      );
      if (!rows[0]) return null;
      return this.findById(rows[0][tables.purchaseInvoices].external_id);
    },
    async listByItemId(inventoryItemId) {
      const lineRows = await this.listLinesByItemId(inventoryItemId);
      const seen = new Set();
      const invoices = [];
      for (const line of lineRows) {
        if (!seen.has(line.invoiceId)) {
          seen.add(line.invoiceId);
          const inv = await this.findById(line.invoiceId);
          if (inv) invoices.push(inv);
        }
      }
      return invoices;
    },
    async findLatestByItemId(inventoryItemId) {
      const all = await this.listByItemId(inventoryItemId);
      return all[0] || null;
    },
    async create(data) {
      const dup = await this.findByInvoiceNumber(data.invoiceNumber);
      if (dup) throw new ConflictError("Duplicate invoice number: an invoice with this number already exists");
      const supplier = await suppliers.findById(data.supplierId);
      if (!supplier) throw new Error(`Supplier not found: ${data.supplierId}`);
      const invId = data.id || `INV-${randomUUID().slice(0, 8).toUpperCase()}`;
      const table = getTable(tables.purchaseInvoices);
      await safeBeginJournalIfNeeded(txStorage.getStore());
      const inserted = await table.insertRow({
        external_id: invId,
        invoice_number: data.invoiceNumber,
        invoice_date: data.invoiceDate,
        supplier_rowid: supplier._rowId,
        supplier_id: supplier.id,
        purchase_method: data.purchaseMethod,
        subtotal: data.subtotal,
        discount: data.discount,
        tax_amount: data.taxAmount,
        other_charges: data.otherCharges,
        total_amount: data.totalAmount,
        status: data.status || "pending",
        version: 1,
        notes: data.notes ?? null,
        created_by: data.createdBy ?? null
      });
      registerCompensation(() => table.deleteRow(inserted.ROWID), `delete invoice ${invId}`);
      return this.findById(invId);
    },
    async update(id, fields) {
      const existing = await this.findById(id);
      if (!existing) return null;
      if (fields.expectedVersion !== undefined && Number(existing.version) !== Number(fields.expectedVersion)) {
        throw new ConflictError("Concurrent invoice modification detected; please retry");
      }
      let supplierRowId;
      if (fields.supplierId !== undefined) {
        const sup = await suppliers.findById(fields.supplierId);
        if (!sup) throw new Error(`Supplier not found: ${fields.supplierId}`);
        supplierRowId = sup._rowId;
      } else {
        const sup = await suppliers.findById(existing.supplierId);
        supplierRowId = sup._rowId;
      }
      const prevSup = await suppliers.findById(existing.supplierId);
      const table = getTable(tables.purchaseInvoices);
      const snapshot = { ...existing, supplierRowId: prevSup?._rowId || supplierRowId };
      const nextVersion = Number(existing.version || 1) + 1;
      await safeBeginJournalIfNeeded(txStorage.getStore());
      await table.updateRow({
        ROWID: existing._rowId,
        invoice_number: fields.invoiceNumber ?? existing.invoiceNumber,
        invoice_date: fields.invoiceDate ?? existing.invoiceDate,
        supplier_rowid: supplierRowId,
        supplier_id: fields.supplierId ?? existing.supplierId,
        purchase_method: fields.purchaseMethod ?? existing.purchaseMethod,
        subtotal: fields.subtotal ?? existing.subtotal,
        discount: fields.discount ?? existing.discount,
        tax_amount: fields.taxAmount ?? existing.taxAmount,
        other_charges: fields.otherCharges ?? existing.otherCharges,
        total_amount: fields.totalAmount ?? existing.totalAmount,
        status: fields.status ?? existing.status,
        notes: fields.notes !== undefined ? fields.notes : existing.notes,
        version: nextVersion
      });
      registerCompensation(
        () =>
          table.updateRow({
            ROWID: snapshot._rowId,
            invoice_number: snapshot.invoiceNumber,
            invoice_date: snapshot.invoiceDate,
            supplier_rowid: snapshot.supplierRowId,
            supplier_id: snapshot.supplierId,
            purchase_method: snapshot.purchaseMethod,
            subtotal: snapshot.subtotal,
            discount: snapshot.discount,
            tax_amount: snapshot.taxAmount,
            other_charges: snapshot.otherCharges,
            total_amount: snapshot.totalAmount,
            status: snapshot.status,
            notes: snapshot.notes,
            version: snapshot.version
          }),
        `restore invoice ${id}`
      );
      return this.findById(id);
    },
    async listLinesByInvoiceId(invoiceId) {
      const rows = await queryAllPaginated(
        `SELECT * FROM ${tables.purchaseInvoiceLines} WHERE invoice_id = ${escapeZcqlLiteral(invoiceId)} ORDER BY CREATEDTIME ASC`
      );
      return rows.map((r) => {
        const l = r[tables.purchaseInvoiceLines];
        return {
          id: l.external_id,
          _rowId: l.ROWID,
          _inventoryItemRowId: l.inventory_item_rowid,
          _invoiceRowId: l.invoice_rowid,
          invoiceId: l.invoice_id,
          inventoryItemId: l.inventory_item_id,
          description: l.description,
          invoicedQuantity: Number(l.invoiced_quantity),
          unit: l.unit,
          unitPrice: Number(l.unit_price),
          discount: Number(l.discount),
          taxAmount: Number(l.tax_amount),
          lineTotal: Number(l.line_total),
          receivedQuantity: l.received_quantity !== null && l.received_quantity !== undefined ? Number(l.received_quantity) : null,
          verificationStatus: l.verification_status,
          createdAt: l.CREATEDTIME,
          updatedAt: l.MODIFIEDTIME
        };
      });
    },
    async listLinesByItemId(inventoryItemId) {
      const rows = await queryAllPaginated(
        `SELECT * FROM ${tables.purchaseInvoiceLines} WHERE inventory_item_id = ${escapeZcqlLiteral(inventoryItemId)} ORDER BY CREATEDTIME DESC`
      );
      return rows.map((r) => {
        const l = r[tables.purchaseInvoiceLines];
        return {
          id: l.external_id,
          invoiceId: l.invoice_id,
          inventoryItemId: l.inventory_item_id,
          description: l.description,
          invoicedQuantity: Number(l.invoiced_quantity),
          unit: l.unit,
          unitPrice: Number(l.unit_price),
          discount: Number(l.discount),
          taxAmount: Number(l.tax_amount),
          lineTotal: Number(l.line_total),
          receivedQuantity: l.received_quantity !== null && l.received_quantity !== undefined ? Number(l.received_quantity) : null,
          verificationStatus: l.verification_status,
          createdAt: l.CREATEDTIME,
          updatedAt: l.MODIFIEDTIME
        };
      });
    },
    async insertLines(invoiceId, lines) {
      const invoice = await this.findById(invoiceId);
      if (!invoice) throw new Error(`Invoice not found: ${invoiceId}`);
      const table = getTable(tables.purchaseInvoiceLines);
      await safeBeginJournalIfNeeded(txStorage.getStore());
      for (const line of lines) {
        const item = await inventory.findById(line.inventoryItemId);
        if (!item) throw new Error(`Item not found: ${line.inventoryItemId}`);
        const inserted = await table.insertRow({
          external_id: line.id || `LINE-${randomUUID().slice(0, 8).toUpperCase()}`,
          invoice_rowid: invoice._rowId,
          invoice_id: invoiceId,
          inventory_item_rowid: item._rowId,
          inventory_item_id: line.inventoryItemId,
          description: line.description,
          invoiced_quantity: line.invoicedQuantity,
          unit: line.unit,
          unit_price: line.unitPrice,
          discount: line.discount ?? 0,
          tax_amount: line.taxAmount ?? 0,
          line_total: line.lineTotal,
          received_quantity: line.receivedQuantity ?? null,
          verification_status: line.verificationStatus || "pending"
        });
        registerCompensation(() => table.deleteRow(inserted.ROWID), `delete invoice line ${inserted.external_id}`);
      }
      return this.listLinesByInvoiceId(invoiceId);
    },
    async replaceLines(invoiceId, lines) {
      const existing = await this.listLinesByInvoiceId(invoiceId);
      const table = getTable(tables.purchaseInvoiceLines);
      await safeBeginJournalIfNeeded(txStorage.getStore());
      for (const row of existing) {
        await table.deleteRow(row._rowId);
        registerCompensation(
          () =>
            table.insertRow({
              external_id: row.id,
              invoice_rowid: row._invoiceRowId,
              invoice_id: row.invoiceId,
              inventory_item_rowid: row._inventoryItemRowId,
              inventory_item_id: row.inventoryItemId,
              description: row.description,
              invoiced_quantity: row.invoicedQuantity,
              unit: row.unit,
              unit_price: row.unitPrice,
              discount: row.discount,
              tax_amount: row.taxAmount,
              line_total: row.lineTotal,
              received_quantity: row.receivedQuantity,
              verification_status: row.verificationStatus
            }),
          `restore deleted invoice line ${row.id}`
        );
      }
      return this.insertLines(invoiceId, lines);
    },
    async listPaymentsByInvoiceId(invoiceId) {
      const rows = await queryAllPaginated(
        `SELECT * FROM ${tables.payments} WHERE invoice_id = ${escapeZcqlLiteral(invoiceId)} ORDER BY payment_date ASC`
      );
      return rows.map((r) => {
        const p = r[tables.payments];
        return {
          id: p.external_id,
          _rowId: p.ROWID,
          _invoiceRowId: p.invoice_rowid,
          invoiceId: p.invoice_id,
          paymentDate: p.payment_date,
          paymentMethod: p.payment_method,
          paymentSource: p.payment_source,
          amount: Number(p.amount),
          transactionReference: p.transaction_reference ?? null,
          createdBy: p.created_by ?? null,
          createdAt: p.CREATEDTIME,
          updatedAt: p.MODIFIEDTIME
        };
      });
    },
    async addPayment(entry) {
      const invoice = await this.findById(entry.invoiceId);
      if (!invoice) throw new Error(`Invoice not found: ${entry.invoiceId}`);
      const cleanRef = entry.transactionReference ? String(entry.transactionReference).trim() : null;
      if (cleanRef) {
        const existingPayments = await this.listPaymentsByInvoiceId(entry.invoiceId);
        if (
          existingPayments.some(
            (p) => p.transactionReference && p.transactionReference.trim().toLowerCase() === cleanRef.toLowerCase()
          )
        ) {
          throw new ConflictError(
            `Duplicate payment transaction reference '${cleanRef}' already exists on this invoice`
          );
        }
      }
      const payId = entry.id || randomUUID();
      const table = getTable(tables.payments);
      await safeBeginJournalIfNeeded(txStorage.getStore());
      const inserted = await table.insertRow({
        external_id: payId,
        invoice_rowid: invoice._rowId,
        invoice_id: entry.invoiceId,
        payment_date: entry.paymentDate,
        payment_method: entry.paymentMethod,
        payment_source: entry.paymentSource,
        amount: entry.amount,
        transaction_reference: cleanRef,
        created_by: entry.createdBy ?? null
      });
      registerCompensation(() => table.deleteRow(inserted.ROWID), `delete payment ${payId}`);
      return {
        id: inserted.external_id,
        invoiceId: inserted.invoice_id,
        paymentDate: inserted.payment_date,
        paymentMethod: inserted.payment_method,
        paymentSource: inserted.payment_source,
        amount: Number(inserted.amount),
        transactionReference: inserted.transaction_reference ?? null,
        createdBy: inserted.created_by ?? null,
        createdAt: inserted.CREATEDTIME,
        updatedAt: inserted.MODIFIEDTIME
      };
    },
    async replacePayments(invoiceId, payments, createdBy = null) {
      const existing = await this.listPaymentsByInvoiceId(invoiceId);
      const table = getTable(tables.payments);
      await safeBeginJournalIfNeeded(txStorage.getStore());
      for (const row of existing) {
        await table.deleteRow(row._rowId);
        registerCompensation(
          () =>
            table.insertRow({
              external_id: row.id,
              invoice_rowid: row._invoiceRowId,
              invoice_id: row.invoiceId,
              payment_date: row.paymentDate,
              payment_method: row.paymentMethod,
              payment_source: row.paymentSource,
              amount: row.amount,
              transaction_reference: row.transactionReference ?? null,
              created_by: row.createdBy ?? null
            }),
          `restore deleted payment ${row.id}`
        );
      }
      for (const entry of payments) {
        await this.addPayment({
          invoiceId,
          paymentDate: entry.paymentDate,
          paymentMethod: entry.paymentMethod,
          paymentSource: entry.paymentSource,
          amount: entry.amount,
          transactionReference: entry.transactionReference ?? null,
          createdBy: entry.createdBy ?? createdBy ?? null
        });
      }
      return this.listPaymentsByInvoiceId(invoiceId);
    }
    ,
    async createInvoiceIntake() { throw new Error("Invoice intake queue is not supported by the Catalyst repository adapter yet"); },
    async listInvoiceIntakes() { throw new Error("Invoice intake queue is not supported by the Catalyst repository adapter yet"); },
    async findInvoiceIntakeById() { throw new Error("Invoice intake queue is not supported by the Catalyst repository adapter yet"); },
    async reconcileInvoiceIntake() { throw new Error("Invoice intake queue is not supported by the Catalyst repository adapter yet"); }
  };

  const idempotency = {
    async acquire({ key, method, path, userId, requestHash, ttlSeconds = 86400 }) {
      const nowIso = new Date().toISOString();
      const expiresAt = new Date(Date.now() + ttlSeconds * 1000).toISOString();
      const rows = await queryZcql(
        `SELECT * FROM ${tables.idempotencyKeys} WHERE user_id = ${escapeZcqlLiteral(userId)} AND method = ${escapeZcqlLiteral(method)} AND path = ${escapeZcqlLiteral(path)} AND idempotency_key = ${escapeZcqlLiteral(key)} LIMIT 0, 1`
      );
      const existing = rows[0]?.[tables.idempotencyKeys];
      const table = getTable(tables.idempotencyKeys);

      if (existing) {
        if (existing.expires_at && existing.expires_at <= nowIso) {
          await table.deleteRow(existing.ROWID);
        } else {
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
          await table.updateRow({
            ROWID: existing.ROWID,
            status: "in_progress",
            error_message: null,
            expires_at: expiresAt
          });
          return { state: "acquired", id: existing.external_id };
        }
      }

      const id = `IDEM-${randomUUID().slice(0, 12).toUpperCase()}`;
      await table.insertRow({
        external_id: id,
        idempotency_key: key,
        method,
        path,
        user_id: userId,
        request_hash: requestHash,
        status: "in_progress",
        expires_at: expiresAt
      });
      return { state: "acquired", id };
    },
    async complete({ key, method, path, userId, responseStatus, responseBody }) {
      const rows = await queryZcql(
        `SELECT * FROM ${tables.idempotencyKeys} WHERE user_id = ${escapeZcqlLiteral(userId)} AND method = ${escapeZcqlLiteral(method)} AND path = ${escapeZcqlLiteral(path)} AND idempotency_key = ${escapeZcqlLiteral(key)} LIMIT 0, 1`
      );
      const existing = rows[0]?.[tables.idempotencyKeys];
      if (!existing) return;
      await getTable(tables.idempotencyKeys).updateRow({
        ROWID: existing.ROWID,
        status: "completed",
        response_status: Number(responseStatus || 200),
        response_body: JSON.stringify(responseBody ?? null),
        error_message: null
      });
    },
    async fail({ key, method, path, userId, errorMessage = null }) {
      const rows = await queryZcql(
        `SELECT * FROM ${tables.idempotencyKeys} WHERE user_id = ${escapeZcqlLiteral(userId)} AND method = ${escapeZcqlLiteral(method)} AND path = ${escapeZcqlLiteral(path)} AND idempotency_key = ${escapeZcqlLiteral(key)} LIMIT 0, 1`
      );
      const existing = rows[0]?.[tables.idempotencyKeys];
      if (!existing || existing.status !== "in_progress") return;
      await getTable(tables.idempotencyKeys).updateRow({
        ROWID: existing.ROWID,
        status: "failed",
        error_message: errorMessage ? String(errorMessage).slice(0, 500) : null
      });
    }
  };

  function mapCatalystJournal(j) {
    if (!j) return null;
    return {
      id: j.external_id,
      _rowId: j.ROWID,
      operationType: j.operation_type,
      entityType: j.entity_type ?? null,
      entityId: j.entity_id ?? null,
      idempotencyKey: j.idempotency_key ?? null,
      status: j.status,
      payload: j.payload_json ? JSON.parse(j.payload_json) : null,
      errorMessage: j.error_message ?? null,
      createdBy: j.created_by ?? null,
      createdAt: j.CREATEDTIME,
      updatedAt: j.MODIFIEDTIME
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
      const inserted = await getTable(tables.operationJournal).insertRow({
        external_id: id,
        operation_type: operationType,
        entity_type: entityType,
        entity_id: entityId,
        idempotency_key: idempotencyKey,
        status: "pending",
        payload_json: payload ? JSON.stringify(payload) : null,
        created_by: createdBy
      });
      return mapCatalystJournal(inserted);
    },
    async markCompleted(id) {
      const existing = await this.findById(id);
      if (!existing) return null;
      await getTable(tables.operationJournal).updateRow({
        ROWID: existing._rowId,
        status: "completed",
        error_message: null
      });
      return this.findById(id);
    },
    async markCompensated(id, errorMessage = null) {
      const existing = await this.findById(id);
      if (!existing) return null;
      await getTable(tables.operationJournal).updateRow({
        ROWID: existing._rowId,
        status: "compensated",
        error_message: errorMessage ? String(errorMessage).slice(0, 1000) : null
      });
      return this.findById(id);
    },
    async markCompensationFailed(id, errorMessage = null) {
      const existing = await this.findById(id);
      if (!existing) return null;
      await getTable(tables.operationJournal).updateRow({
        ROWID: existing._rowId,
        status: "compensation_failed",
        error_message: errorMessage ? String(errorMessage).slice(0, 1000) : null
      });
      return this.findById(id);
    },
    async findById(id) {
      const rows = await queryZcql(
        `SELECT * FROM ${tables.operationJournal} WHERE external_id = ${escapeZcqlLiteral(id)} LIMIT 0, 1`
      );
      return mapCatalystJournal(rows[0]?.[tables.operationJournal]);
    },
    async listByStatus(status = null) {
      const where = status ? ` WHERE status = ${escapeZcqlLiteral(status)}` : "";
      const rows = await queryAllPaginated(
        `SELECT * FROM ${tables.operationJournal}${where} ORDER BY CREATEDTIME DESC`
      );
      return rows.map((r) => mapCatalystJournal(r[tables.operationJournal]));
    }
  };

  function mapCatalystAuditRow(row) {
    if (!row) return null;
    return {
      id: row.external_id,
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
      createdAt: row.CREATEDTIME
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
      const inserted = await getTable(tables.auditLogs).insertRow({
        external_id: id,
        user_id: userId,
        username,
        user_role: userRole,
        operation_type: operationType,
        entity_type: entityType,
        entity_id: entityId,
        category,
        previous_value_json: previousValue !== null && previousValue !== undefined ? JSON.stringify(previousValue) : null,
        new_value_json: newValue !== null && newValue !== undefined ? JSON.stringify(newValue) : null,
        status: status === "failure" ? "failure" : "success",
        error_message: errorMessage ? String(errorMessage).slice(0, 500) : null,
        ip_address: ipAddress ? String(ipAddress).slice(0, 100) : null
      });
      if (inserted?.ROWID) {
        registerCompensation(async () => {
          await getTable(tables.auditLogs).deleteRow(inserted.ROWID);
        }, `delete audit_logs ${id}`);
      }
      return mapCatalystAuditRow(inserted);
    },
    async list({ userId = null, operationType = null, entityType = null, entityId = null, status = null, limit = 100 } = {}) {
      const clauses = [];
      if (userId) clauses.push(`user_id = ${escapeZcqlLiteral(userId)}`);
      if (operationType) clauses.push(`operation_type = ${escapeZcqlLiteral(operationType)}`);
      if (entityType) clauses.push(`entity_type = ${escapeZcqlLiteral(entityType)}`);
      if (entityId) clauses.push(`entity_id = ${escapeZcqlLiteral(entityId)}`);
      if (status) clauses.push(`status = ${escapeZcqlLiteral(status)}`);
      const where = clauses.length ? ` WHERE ${clauses.join(" AND ")}` : "";
      const cappedLimit = Math.min(500, Math.max(1, Number(limit || 100)));
      const rows = await queryZcql(
        `SELECT * FROM ${tables.auditLogs}${where} ORDER BY CREATEDTIME DESC LIMIT 0, ${cappedLimit}`
      );
      return rows.map((r) => mapCatalystAuditRow(r[tables.auditLogs]));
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
    purchaseInvoices,
    idempotency,
    operationJournal,
    auditLogs
  };
}
