import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  createDbWrapper,
  rollbackLastMigration,
  runMigrationsOn,
  seedInitialDataOn
} from "../src/database.js";
import {
  AuditPersistenceError,
  CompensationFailedError,
  ConflictError,
  RateLimitError
} from "../src/errors.js";
import { createCatalystRepositories, CatalystNotConfiguredError } from "../src/repositories/catalyst/createCatalystRepositories.js";
import { assertRepositoryContract } from "../src/repositories/contract.js";
import { createSqliteRepositories } from "../src/repositories/sqlite/createSqliteRepositories.js";
import { createAuditService } from "../src/services/auditService.js";
import { createPurchasingService } from "../src/services/purchasingService.js";
import { MOVEMENT_TYPES, createStockMovementService } from "../src/services/stockMovementService.js";
import { createSupplierService } from "../src/services/supplierService.js";
import { createMediaStorage } from "../src/storage/mediaStorage.js";
import {
  InMemoryRateLimiterStore,
  createRateLimiter,
  parseBoundedPositiveInt,
  parseRateLimitConfig
} from "../src/utils/rateLimiter.js";
import {
  isHttpsRequiredForConnection,
  normalizeServerUrl,
  resolveInitialServerUrl
} from "../../web/serverUrlUtils.js";
import {
  createScopedQueueEntry,
  filterQueueForUser,
  processScopedSyncQueue
} from "../../web/syncQueueUtils.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "../../..");
const serverEntry = resolve(repoRoot, "apps/api/src/server.js");

const tempDir = mkdtempSync(join(tmpdir(), "stockwise-test-"));
const testDbPath = join(tempDir, "stockwise-test.db");
const testPort = 3400 + Math.floor(Math.random() * 400);
const baseUrl = `http://127.0.0.1:${testPort}`;

let serverProc = null;

async function startServer(extraEnv = {}, targetPort = testPort, targetBaseUrl = baseUrl) {
  const child = spawn("node", [serverEntry], {
    cwd: repoRoot,
    env: {
      ...process.env,
      PORT: String(targetPort),
      DB_PATH: testDbPath,
      SEED_SAMPLE_DATA: "true",
      GEMINI_API_KEY: "",
      DEFAULT_MANAGER_PASSWORD: "",
      DEFAULT_USER_PASSWORD: "",
      AUTH_RATE_LIMIT_MAX: "50",
      ...extraEnv
    },
    stdio: ["ignore", "pipe", "pipe"]
  });

  for (let i = 0; i < 40; i += 1) {
    try {
      const res = await fetch(`${targetBaseUrl}/health`);
      if (res.ok) return child;
    } catch (_) {}
    await new Promise((r) => setTimeout(r, 150));
  }
  child.kill("SIGTERM");
  throw new Error("Test server failed to start");
}

async function stopServer(child) {
  if (!child || child.killed) return;
  await new Promise((resolveExit) => {
    const timeout = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch (_) {}
      resolveExit();
    }, 3000);
    child.once("exit", () => {
      clearTimeout(timeout);
      resolveExit();
    });
    child.kill("SIGTERM");
  });
}

async function apiReq(path, opts = {}, targetBaseUrl = baseUrl) {
  const res = await fetch(`${targetBaseUrl}${path}`, {
    ...opts,
    headers: {
      "Content-Type": "application/json",
      ...(opts.headers || {})
    }
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch (_) {}
  return { status: res.status, json, text, headers: res.headers };
}

describe("Stockwise Data Model, Migration & API Integration Suite", () => {
  let adminToken = "";
  let managerToken = "";
  let categoryUserToken = "";
  let adminUserId = "";
  let managerUserId = "";
  let categoryUserId = "";
  let createdFoodItemId = "";
  let secondFoodItemId = "";
  let createdMaintItemId = "";
  let createdSupplierId = "";
  let multiLineInvoiceId = "";
  const testInvoiceNumber = `INV-TEST-${Date.now()}`;

  before(async () => {
    serverProc = await startServer();
  });

  after(async () => {
    await stopServer(serverProc);
    rmSync(tempDir, { recursive: true, force: true });
  });

  test("SQLite initializes v3 schema migrations, WAL mode, and seeded data", async () => {
    const health = await apiReq("/health");
    assert.equal(health.status, 200);
    assert.deepEqual(health.json, { ok: true, database: "sqlite" });

    const db = new DatabaseSync(testDbPath);
    const journal = db.prepare("PRAGMA journal_mode").get();
    assert.equal(journal.journal_mode, "wal");
    const migrations = db.prepare("SELECT version FROM schema_migrations ORDER BY version").all();
    assert.deepEqual(
      migrations.map((m) => m.version),
      [1, 2, 3, 4, 5, 6, 7]
    );
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all()
      .map((r) => r.name);
    for (const requiredTable of [
      "suppliers",
      "purchase_invoices",
      "purchase_invoice_lines",
      "payments",
      "stock_movements",
      "idempotency_keys",
      "operation_journal",
      "audit_logs"
    ]) {
      assert.ok(tables.includes(requiredTable), `Missing table: ${requiredTable}`);
    }
    const triggers = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'trigger'")
      .all()
      .map((r) => r.name);
    assert.ok(triggers.includes("trg_audit_logs_no_update"));
    assert.ok(triggers.includes("trg_audit_logs_no_delete"));
    const count = db.prepare("SELECT COUNT(*) AS count FROM inventory_items").get().count;
    assert.equal(count, 7);
    db.close();
  });

  test("Migration v2 -> v3 preserves existing invoices, suppliers, payments, and movements + supports rollback", () => {
    const legacyDbPath = join(tempDir, "legacy-v2.db");
    const raw = new DatabaseSync(legacyDbPath);
    raw.exec("PRAGMA journal_mode = WAL;");
    raw.exec("PRAGMA foreign_keys = ON;");
    const wrapper = createDbWrapper(raw);

    // Bootstrap schema strictly up to v2
    runMigrationsOn(wrapper, { maxVersion: 2, filePath: legacyDbPath });
    seedInitialDataOn(wrapper);

    // Insert legacy v2 invoice, payments, and stock adjustments for ITM-001
    wrapper.prepare(`
      INSERT INTO stock_movements (id, item_id, quantity_delta, reason, reference_id, created_by, created_at)
      VALUES ('mov-adj-1', 'ITM-001', 5, 'Extra delivery', NULL, 'usr_manager', '2026-09-17T10:00:00.000Z')
    `).run();
    wrapper.prepare(`
      INSERT INTO stock_movements (id, item_id, quantity_delta, reason, reference_id, created_by, created_at)
      VALUES ('mov-adj-2', 'ITM-001', -2, 'Damaged wastage', NULL, 'usr_manager', '2026-09-18T10:00:00.000Z')
    `).run();
    wrapper.prepare("UPDATE inventory_items SET quantity = 13, status = 'reconciled' WHERE id = 'ITM-001'").run();

    wrapper.prepare(`
      INSERT INTO purchase_invoices (
        id, item_id, invoice_number, invoice_date, supplier, purchase_method,
        subtotal, discount, tax_amount, other_charges, total_amount,
        unit_price, verified_quantity, notes, created_by, created_at, updated_at
      )
      VALUES (
        'INV-LEGACY-1', 'ITM-001', 'LEG-001', '2026-09-17', 'Bengal Wholesale Co', 'Direct Supplier',
        1300, 50, 65, 25, 1340,
        100, 13, 'Legacy note', 'usr_manager', '2026-09-17T11:00:00.000Z', '2026-09-17T11:00:00.000Z'
      )
    `).run();

    wrapper.prepare(`
      INSERT INTO payments (id, invoice_id, payment_date, payment_method, payment_source, amount, transaction_reference, created_at)
      VALUES ('PAY-LEG-1', 'INV-LEGACY-1', '2026-09-17', 'UPI', 'Bank A/c', 800, 'UTR-111', '2026-09-17T11:05:00.000Z')
    `).run();
    wrapper.prepare(`
      INSERT INTO payments (id, invoice_id, payment_date, payment_method, payment_source, amount, transaction_reference, created_at)
      VALUES ('PAY-LEG-2', 'INV-LEGACY-1', '2026-09-18', 'Cash', 'Petty Cash', 540, NULL, '2026-09-18T09:00:00.000Z')
    `).run();

    // Run migration v3 on populated legacy DB
    runMigrationsOn(wrapper, { filePath: legacyDbPath });

    // Verify recovery backup file created
    assert.ok(existsSync(`${legacyDbPath}.pre-v3.bak`), "Expected .pre-v3.bak safety backup file");

    // Verify suppliers created & linked
    const sup = wrapper.prepare("SELECT * FROM suppliers WHERE name = 'Bengal Wholesale Co'").get();
    assert.ok(sup);
    const inv = wrapper.prepare("SELECT * FROM purchase_invoices WHERE id = 'INV-LEGACY-1'").get();
    assert.equal(inv.supplier_id, sup.id);
    assert.equal(inv.invoice_number, "LEG-001");
    assert.equal(inv.total_amount, 1340);
    assert.equal(inv.status, "reconciled");

    // Verify invoice line created from legacy single-item invoice
    const line = wrapper.prepare("SELECT * FROM purchase_invoice_lines WHERE invoice_id = 'INV-LEGACY-1'").get();
    assert.ok(line);
    assert.equal(line.inventory_item_id, "ITM-001");
    assert.equal(line.description, "Basmati Rice Premium (বাসমতী চাল)");
    assert.equal(line.invoiced_quantity, 13);
    assert.equal(line.received_quantity, 13);
    assert.equal(line.unit_price, 100);
    assert.equal(line.verification_status, "verified");

    // Verify payments preserved
    const payments = wrapper.prepare("SELECT * FROM payments WHERE invoice_id = 'INV-LEGACY-1' ORDER BY payment_date").all();
    assert.equal(payments.length, 2);
    assert.equal(payments[0].amount + payments[1].amount, 1340);
    assert.equal(payments[0].created_by, "usr_manager");

    // Verify stock movements preserved with accurate before/after running balances
    const movements = wrapper
      .prepare("SELECT * FROM stock_movements WHERE inventory_item_id = 'ITM-001' ORDER BY created_at ASC, rowid ASC")
      .all();
    assert.equal(movements.length, 3);
    assert.deepEqual(
      movements.map((m) => ({
        type: m.movement_type,
        qty: m.quantity,
        before: m.quantity_before,
        after: m.quantity_after
      })),
      [
        { type: "STOCK_IN", qty: 10, before: 0, after: 10 },
        { type: "ADJUSTMENT_IN", qty: 5, before: 10, after: 15 },
        { type: "WASTAGE", qty: 2, before: 15, after: 13 }
      ]
    );

    // Verify reversible rollback v3 -> v2 and clean re-upgrade
    const rolledBack = rollbackLastMigration(wrapper, 3);
    assert.equal(rolledBack, true);
    const v2Cols = wrapper.prepare("PRAGMA table_info(purchase_invoices)").all().map((c) => c.name);
    assert.ok(v2Cols.includes("item_id"));
    assert.equal(wrapper.prepare("SELECT supplier FROM purchase_invoices WHERE id = 'INV-LEGACY-1'").get().supplier, "Bengal Wholesale Co");

    // Re-apply v3 cleanly
    runMigrationsOn(wrapper, { filePath: legacyDbPath });
    assert.equal(wrapper.prepare("SELECT COUNT(*) AS count FROM purchase_invoice_lines").get().count, 1);
    wrapper.close();
  });

  test("Transaction rollback guarantees atomicity and optimistic concurrency prevents lost updates", async () => {
    const rollbackDbPath = join(tempDir, "rollback-test.db");
    const raw = new DatabaseSync(rollbackDbPath);
    raw.exec("PRAGMA foreign_keys = ON;");
    const wrapper = createDbWrapper(raw);
    runMigrationsOn(wrapper, { filePath: rollbackDbPath });
    seedInitialDataOn(wrapper);

    const repos = createSqliteRepositories(wrapper);
    const stockSvc = createStockMovementService(repos);

    const beforeItem = await repos.inventory.findById("ITM-001");
    const beforeCount = (await repos.stockMovements.listByItemId("ITM-001")).length;

    await assert.rejects(
      () =>
        repos.transactionManager.runInTransaction(async () => {
          await stockSvc.recordMovement({
            inventoryItemId: "ITM-001",
            movementType: MOVEMENT_TYPES.ADJUSTMENT_IN,
            quantity: 7,
            reason: "Atomic rollback test",
            createdBy: "usr_manager"
          });
          throw new Error("Simulated mid-transaction failure");
        }),
      /Simulated mid-transaction failure/
    );

    const afterItem = await repos.inventory.findById("ITM-001");
    const afterCount = (await repos.stockMovements.listByItemId("ITM-001")).length;
    assert.equal(afterItem.quantity, beforeItem.quantity);
    assert.equal(afterCount, beforeCount);

    await assert.rejects(
      () =>
        repos.inventory.setQuantityAndStatus("ITM-001", {
          quantity: 99,
          expectedQuantity: beforeItem.quantity + 123
        }),
      ConflictError
    );

    wrapper.close();
  });

  test("Cloud adapter readiness: SQLite & Catalyst implement identical contracts and fail closed without runtime", async () => {
    const sqliteDbPath = join(tempDir, "contract-test.db");
    const raw = new DatabaseSync(sqliteDbPath);
    const wrapper = createDbWrapper(raw);
    runMigrationsOn(wrapper, { filePath: sqliteDbPath });
    const sqliteRepos = createSqliteRepositories(wrapper);
    const catalystRepos = createCatalystRepositories({ getCatalystApp: () => null });

    assert.equal(assertRepositoryContract(sqliteRepos, "sqlite"), true);
    assert.equal(assertRepositoryContract(catalystRepos, "catalyst"), true);

    await assert.rejects(() => catalystRepos.health.ping(), CatalystNotConfiguredError);
    await assert.rejects(() => catalystRepos.users.count(), CatalystNotConfiguredError);

    const stratusStorage = createMediaStorage({ adapter: "stratus", getCatalystApp: () => null });
    await assert.rejects(
      () => stratusStorage.persistItemImage("data:image/png;base64,AAAA", "ITM-001"),
      (err) => err.statusCode === 503 && err.code === "STRATUS_NOT_CONFIGURED"
    );

    wrapper.close();
  });

  test("First-run admin setup, user creation (manager & category_user), and session authentication flow", async () => {
    const unauth = await apiReq("/api/items");
    assert.equal(unauth.status, 401);

    const status = await apiReq("/api/auth/status");
    assert.equal(status.status, 200);
    assert.equal(status.json.setupRequired, true);

    const setup = await apiReq("/api/auth/setup", {
      method: "POST",
      body: JSON.stringify({
        username: "digante_admin",
        email: "admin@diganteresorts.test",
        fullName: "Digante Admin",
        password: "AdminPassword#2026"
      })
    });
    assert.equal(setup.status, 201);
    assert.equal(setup.json.user.role, "admin");
    adminToken = setup.json.token;
    adminUserId = setup.json.user.id;

    const repeatSetup = await apiReq("/api/auth/setup", {
      method: "POST",
      body: JSON.stringify({
        username: "other_admin",
        email: "other@test.local",
        fullName: "Other",
        password: "AdminPassword#2026"
      })
    });
    assert.equal(repeatSetup.status, 409);

    const badLogin = await apiReq("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ identifier: "digante_admin", password: "wrong-password" })
    });
    assert.equal(badLogin.status, 401);

    const createMgrUser = await apiReq("/api/users", {
      method: "POST",
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        username: "anirban_mgr",
        email: "anirban@test.local",
        fullName: "Anirban Mukherjee",
        role: "manager",
        password: "ManagerPassword#2026"
      })
    });
    assert.equal(createMgrUser.status, 201);
    assert.equal(createMgrUser.json.user.role, "manager");
    managerUserId = createMgrUser.json.user.id;

    const mgrLogin = await apiReq("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ identifier: "anirban_mgr", password: "ManagerPassword#2026" })
    });
    assert.equal(mgrLogin.status, 200);
    managerToken = mgrLogin.json.token;

    const createCatUser = await apiReq("/api/users", {
      method: "POST",
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        username: "riya_cat",
        email: "riya@test.local",
        fullName: "Riya Chef",
        role: "category_user",
        assignedCategory: "Food & Beverage",
        password: "CategoryUser#2026"
      })
    });
    assert.equal(createCatUser.status, 201);
    categoryUserId = createCatUser.json.user.id;

    const catLogin = await apiReq("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ identifier: "riya@test.local", password: "CategoryUser#2026" })
    });
    assert.equal(catLogin.status, 200);
    categoryUserToken = catLogin.json.token;

    const me = await apiReq("/api/auth/me", {
      headers: { Authorization: `Bearer ${categoryUserToken}` }
    });
    assert.equal(me.status, 200);
    assert.equal(me.json.user.assignedCategory, "Food & Beverage");
  });

  test("CORS accepts the Stockwise branch alias and unique Vercel deployment URLs", async () => {
    const origins = [
      "https://stockwise-j8bkvs70y-eemon-mukherjees-projects.vercel.app",
      "https://stockwise-git-deploy-readiness-eemon-mukherjees-projects.vercel.app"
    ];
    for (const origin of origins) {
      const preflight = await apiReq("/health", {
        method: "OPTIONS",
        headers: {
          Origin: origin,
          "Access-Control-Request-Method": "GET",
          "Access-Control-Request-Headers": "authorization"
        }
      });
      assert.equal(preflight.status, 204);
      assert.equal(preflight.headers.get("access-control-allow-origin"), origin);
    }
  });

  test("Admin-only category and subcategory CRUD preserves references and audits changes", async () => {
    const adminAuth = { Authorization: `Bearer ${adminToken}` };
    const managerAuth = { Authorization: `Bearer ${managerToken}` };

    const forbidden = await apiReq("/api/categories", {
      method: "POST", headers: managerAuth,
      body: JSON.stringify({ name: "Manager Must Not Create" })
    });
    assert.equal(forbidden.status, 403);

    const created = await apiReq("/api/categories", {
      method: "POST", headers: adminAuth,
      body: JSON.stringify({ name: "Temporary Catalog", description: "CRUD integration test" })
    });
    assert.equal(created.status, 201);
    const categoryId = created.json.id;

    const listed = await apiReq("/api/categories", { headers: adminAuth });
    assert.ok(listed.json.some((category) => String(category.id) === String(categoryId)));

    const subcategory = await apiReq("/api/subcategories", {
      method: "POST", headers: adminAuth,
      body: JSON.stringify({ category: "Temporary Catalog", subcategory: "Temporary Subcategory" })
    });
    assert.equal(subcategory.status, 201);

    const afterSubcategoryCreate = await apiReq("/api/categories", { headers: adminAuth });
    const createdSubcategory = afterSubcategoryCreate.json
      .find((category) => String(category.id) === String(categoryId))
      .subcategories[0];

    const renamedSubcategory = await apiReq(`/api/subcategories/${createdSubcategory.id}`, {
      method: "PATCH", headers: adminAuth,
      body: JSON.stringify({ name: "Renamed Temporary Subcategory" })
    });
    assert.equal(renamedSubcategory.status, 200);
    assert.equal(renamedSubcategory.json.name, "Renamed Temporary Subcategory");

    const renamedCategory = await apiReq(`/api/categories/${categoryId}`, {
      method: "PATCH", headers: adminAuth,
      body: JSON.stringify({ name: "Temporary Catalog Renamed" })
    });
    assert.equal(renamedCategory.status, 200);
    assert.equal(renamedCategory.json.name, "Temporary Catalog Renamed");
    const renamedCategoryId = renamedCategory.json.id;

    const deletedSubcategory = await apiReq(`/api/subcategories/${createdSubcategory.id}`, {
      method: "DELETE", headers: adminAuth
    });
    assert.equal(deletedSubcategory.status, 200);

    const deletedCategory = await apiReq(`/api/categories/${renamedCategoryId}`, {
      method: "DELETE", headers: adminAuth
    });
    assert.equal(deletedCategory.status, 200);
    assert.equal(deletedCategory.json.deleted, true);
  });

  test("RBAC enforces manager-only routes and category scoping", async () => {
    const catAuth = { Authorization: `Bearer ${categoryUserToken}` };
    const mgrAuth = { Authorization: `Bearer ${managerToken}` };

    assert.equal((await apiReq("/api/users", { headers: catAuth })).status, 403);
    assert.equal(
      (
        await apiReq("/api/subcategories", {
          method: "POST",
          headers: catAuth,
          body: JSON.stringify({ category: "Food & Beverage", subcategory: "Blocked Subcat" })
        })
      ).status,
      403
    );

    const mgrSub = await apiReq("/api/subcategories", {
      method: "POST",
      headers: mgrAuth,
      body: JSON.stringify({ category: "Food & Beverage", subcategory: "Organic Millets" })
    });
    assert.equal(mgrSub.status, 201);

    const maintItem = await apiReq("/api/items", {
      method: "POST",
      headers: mgrAuth,
      body: JSON.stringify({
        description: "Industrial Pipe Wrench",
        category: "Maintenance",
        subcategory: "Plumbing",
        quantity: 4,
        unit: "piece",
        location: "Store Room B",
        packDimension: "4x1 Box",
        enteredAt: "2026-12-12"
      })
    });
    assert.equal(maintItem.status, 201);
    createdMaintItemId = maintItem.json.id;

    assert.equal((await apiReq(`/api/items/${createdMaintItemId}`, { headers: catAuth })).status, 403);
    assert.equal((await apiReq("/api/items?category=Maintenance", { headers: catAuth })).status, 403);
    assert.equal(
      (
        await apiReq("/api/items", {
          method: "POST",
          headers: catAuth,
          body: JSON.stringify({
            description: "Unauthorized Wrench",
            category: "Maintenance",
            subcategory: "Plumbing",
            quantity: 2,
            unit: "piece",
            location: "Main Warehouse",
            enteredAt: "2026-12-12"
          })
        })
      ).status,
      403
    );
  });

  test("Inventory intake validation, Unicode search, and packDimension persistence", async () => {
    const catAuth = { Authorization: `Bearer ${categoryUserToken}` };

    const invalidSub = await apiReq("/api/items", {
      method: "POST",
      headers: catAuth,
      body: JSON.stringify({
        description: "Mismatched Subcat Item",
        category: "Food & Beverage",
        subcategory: "Electrical",
        quantity: 5,
        unit: "kg",
        location: "Main Warehouse",
        enteredAt: "2026-12-12"
      })
    });
    assert.equal(invalidSub.status, 400);

    const badImg = await apiReq("/api/items", {
      method: "POST",
      headers: catAuth,
      body: JSON.stringify({
        description: "Bad Image Item",
        category: "Food & Beverage",
        subcategory: "Grains & Pulses",
        quantity: 5,
        unit: "kg",
        location: "Main Warehouse",
        enteredAt: "2026-12-12",
        image: "javascript:alert(1)"
      })
    });
    assert.equal(badImg.status, 400);

    const created = await apiReq("/api/items", {
      method: "POST",
      headers: catAuth,
      body: JSON.stringify({
        description: "বাসমতী চাল (Suite Test)",
        category: "Food & Beverage",
        subcategory: "organic millets",
        quantity: 10,
        unit: "kg",
        location: "Main Warehouse",
        packDimension: "5x2kg Pouches",
        enteredAt: "2026-12-12",
        createdBy: "spoofed",
        notes: "BatchSuiteSearchMarker"
      })
    });
    assert.equal(created.status, 201);
    createdFoodItemId = created.json.id;
    assert.equal(created.json.packDimension, "5x2kg Pouches");
    assert.equal(created.json.subcategory, "Organic Millets");
    assert.ok(created.json.createdBy.startsWith("usr_"));

    const second = await apiReq("/api/items", {
      method: "POST",
      headers: catAuth,
      body: JSON.stringify({
        description: "Cold Pressed Mustard Oil",
        category: "Food & Beverage",
        subcategory: "Oils",
        quantity: 12,
        unit: "L",
        location: "Main Warehouse",
        enteredAt: "2026-12-12"
      })
    });
    assert.equal(second.status, 201);
    secondFoodItemId = second.json.id;

    const unicodeSearch = await apiReq(
      `/api/items?search=${encodeURIComponent("বাসমতী")}`,
      { headers: catAuth }
    );
    assert.equal(unicodeSearch.status, 200);
    assert.ok(unicodeSearch.json.some((item) => item.id === createdFoodItemId));

    const noteSearch = await apiReq("/api/items?search=BatchSuiteSearchMarker", {
      headers: catAuth
    });
    assert.equal(noteSearch.status, 200);
    assert.ok(noteSearch.json.some((item) => item.id === createdFoodItemId));
  });

  test("Reconciliation math, atomic updates, duplicate invoice rejection, and adjustments", async () => {
    const catAuth = { Authorization: `Bearer ${categoryUserToken}` };
    const mgrAuth = { Authorization: `Bearer ${managerToken}` };

    const mismatch = await apiReq(`/api/items/${createdFoodItemId}/reconciliation`, {
      method: "POST",
      headers: catAuth,
      body: JSON.stringify({
        invoiceNumber: testInvoiceNumber,
        invoiceDate: "2026-12-12",
        supplier: "Sharma Traders",
        purchaseMethod: "Direct Supplier",
        subtotal: 1000,
        discount: 50,
        taxAmount: 180,
        otherCharges: 30,
        totalAmount: 9999,
        status: "pending",
        payments: []
      })
    });
    assert.equal(mismatch.status, 400);

    const partialReconciled = await apiReq(`/api/items/${createdFoodItemId}/reconciliation`, {
      method: "POST",
      headers: catAuth,
      body: JSON.stringify({
        invoiceNumber: testInvoiceNumber,
        invoiceDate: "2026-12-12",
        supplier: "Sharma Traders",
        purchaseMethod: "Direct Supplier",
        unitPrice: 100,
        discount: 50,
        taxAmount: 180,
        otherCharges: 30,
        status: "reconciled",
        payments: [
          { paymentDate: "2026-12-12", paymentMethod: "UPI", paymentSource: "Bank", amount: 500 }
        ]
      })
    });
    assert.equal(partialReconciled.status, 400);

    const pendingSave = await apiReq(`/api/items/${createdFoodItemId}/reconciliation`, {
      method: "POST",
      headers: catAuth,
      body: JSON.stringify({
        invoiceNumber: testInvoiceNumber,
        invoiceDate: "2026-12-12",
        supplier: "Sharma Traders",
        purchaseMethod: "Direct Supplier",
        unitPrice: 100,
        discount: 50,
        taxAmount: 180,
        otherCharges: 30,
        status: "pending",
        payments: [
          { paymentDate: "2026-12-12", paymentMethod: "UPI", paymentSource: "Bank", amount: 500 }
        ]
      })
    });
    assert.equal(pendingSave.status, 201);
    assert.equal(pendingSave.json.totalAmount, 1160);
    assert.equal(pendingSave.json.outstandingBalance, 660);

    const dupInv = await apiReq(`/api/items/${createdMaintItemId}/reconciliation`, {
      method: "POST",
      headers: mgrAuth,
      body: JSON.stringify({
        invoiceNumber: testInvoiceNumber,
        invoiceDate: "2026-12-12",
        supplier: "Hardware Co",
        purchaseMethod: "Cash",
        totalAmount: 400,
        status: "pending",
        payments: []
      })
    });
    assert.equal(dupInv.status, 409);

    const putComplete = await apiReq(`/api/items/${createdFoodItemId}/reconciliation`, {
      method: "PUT",
      headers: catAuth,
      body: JSON.stringify({
        invoiceNumber: testInvoiceNumber,
        invoiceDate: "2026-12-12",
        supplier: "Sharma Traders",
        purchaseMethod: "Direct Supplier",
        unitPrice: 100,
        discount: 0,
        taxAmount: 100,
        otherCharges: 0,
        verifiedQuantity: 9,
        status: "reconciled",
        payments: [
          { paymentDate: "2026-12-12", paymentMethod: "UPI", paymentSource: "Bank", amount: 500 },
          { paymentDate: "2026-12-12", paymentMethod: "Cash", paymentSource: "Petty Cash", amount: 500 }
        ]
      })
    });
    assert.equal(putComplete.status, 200);
    assert.equal(putComplete.json.totalAmount, 1000);
    assert.equal(putComplete.json.outstandingBalance, 0);

    // Once reconciled, neither item-specific reconciliation method nor the
    // generic invoice update route may rewrite the original intake.
    const finalizedDetail = await apiReq(`/api/items/${createdFoodItemId}`, { headers: catAuth });
    assert.equal(finalizedDetail.status, 200);
    assert.equal(finalizedDetail.json.item.status, "reconciled");
    const blockedMetadataEdit = await apiReq(`/api/items/${createdFoodItemId}`, {
      method: "PATCH",
      headers: mgrAuth,
      body: JSON.stringify({ description: "Attempted finalized intake edit" })
    });
    assert.equal(blockedMetadataEdit.status, 409);
    const finalizedInvoice = finalizedDetail.json.invoices.find((invoice) => invoice.status === "reconciled");
    assert.ok(finalizedInvoice, "Expected reconciled invoice for finalized intake");

    for (const method of ["POST", "PUT"]) {
      const blockedReconciliation = await apiReq(`/api/items/${createdFoodItemId}/reconciliation`, {
        method,
        headers: catAuth,
        body: JSON.stringify({
          invoiceNumber: testInvoiceNumber,
          invoiceDate: "2026-12-12",
          supplier: "Sharma Traders",
          purchaseMethod: "Direct Supplier",
          unitPrice: 100,
          verifiedQuantity: 10,
          status: "pending",
          payments: []
        })
      });
      assert.equal(blockedReconciliation.status, 409);
    }

    const blockedInvoiceEdit = await apiReq(`/api/invoices/${finalizedInvoice.id}`, {
      method: "PUT",
      headers: mgrAuth,
      body: JSON.stringify({ notes: "Attempted post-finalization edit" })
    });
    assert.equal(blockedInvoiceEdit.status, 409);

    const badAdj = await apiReq(`/api/items/${createdFoodItemId}/adjustments`, {
      method: "POST",
      headers: catAuth,
      body: JSON.stringify({ quantityDelta: -20, reason: "Spoilage" })
    });
    assert.equal(badAdj.status, 400);

    const goodAdj = await apiReq(`/api/items/${createdFoodItemId}/adjustments`, {
      method: "POST",
      headers: catAuth,
      body: JSON.stringify({ quantityDelta: -1, reason: "Quality sample" })
    });
    assert.equal(goodAdj.status, 201);
    assert.equal(goodAdj.json.item.quantity, 8);
    assert.equal(goodAdj.json.movement.movementType, "ADJUSTMENT_OUT");
    assert.equal(goodAdj.json.movement.quantityBefore, 9);
    assert.equal(goodAdj.json.movement.quantityAfter, 8);
  });

  test("Suppliers, multi-line invoices, multiple payments, multiple invoices per item, and historical line immutability", async () => {
    const catAuth = { Authorization: `Bearer ${categoryUserToken}` };
    const mgrAuth = { Authorization: `Bearer ${managerToken}` };

    // Supplier CRUD & duplicate conflict (Manager/Admin authorized; category_user denied)
    const createSup = await apiReq("/api/suppliers", {
      method: "POST",
      headers: mgrAuth,
      body: JSON.stringify({
        name: "Eastern Agro Distributors",
        contactPerson: "S. Sen",
        phone: "+91-9830000001",
        email: "orders@easternagro.test",
        address: "Kolkata APMC Hub",
        taxId: "19AABCE1234F1Z5",
        notes: "Primary rice & oil vendor"
      })
    });
    assert.equal(createSup.status, 201);
    createdSupplierId = createSup.json.id;

    const dupSup = await apiReq("/api/suppliers", {
      method: "POST",
      headers: mgrAuth,
      body: JSON.stringify({ name: "  eastern agro distributors " })
    });
    assert.equal(dupSup.status, 409);

    const updateSup = await apiReq(`/api/suppliers/${createdSupplierId}`, {
      method: "PUT",
      headers: mgrAuth,
      body: JSON.stringify({ phone: "+91-9830000002" })
    });
    assert.equal(updateSup.status, 200);
    assert.equal(updateSup.json.phone, "+91-9830000002");

    // Create multi-line invoice referencing both createdFoodItemId and secondFoodItemId
    const multiInvNumber = `INV-MULTI-${Date.now()}`;
    const createInv = await apiReq("/api/invoices", {
      method: "POST",
      headers: mgrAuth,
      body: JSON.stringify({
        invoiceNumber: multiInvNumber,
        invoiceDate: "2026-12-12",
        supplierId: createdSupplierId,
        purchaseMethod: "Bank Transfer",
        otherCharges: 50,
        receiveIntoStock: true,
        notes: "Combined weekly grocery delivery",
        lines: [
          {
            inventoryItemId: createdFoodItemId,
            invoicedQuantity: 5,
            unitPrice: 120,
            discount: 20,
            taxAmount: 30,
            receivedQuantity: 5
          },
          {
            inventoryItemId: secondFoodItemId,
            invoicedQuantity: 4,
            unitPrice: 200,
            discount: 0,
            taxAmount: 40,
            receivedQuantity: 4
          }
        ],
        payments: [
          {
            paymentDate: "2026-12-12",
            paymentMethod: "NEFT",
            paymentSource: "Corporate Bank",
            amount: 700,
            transactionReference: "NEFT-1001"
          }
        ]
      })
    });
    assert.equal(createInv.status, 201);
    multiLineInvoiceId = createInv.json.invoice.id;
    assert.equal(createInv.json.lines.length, 2);
    // Line 1: 5*120 - 20 + 30 = 610; Line 2: 4*200 - 0 + 40 = 840; Subtotal = 1450; Total = 1500
    assert.equal(createInv.json.invoice.subtotal, 1450);
    assert.equal(createInv.json.invoice.totalAmount, 1500);
    assert.equal(createInv.json.invoice.status, "partially_paid");
    assert.equal(createInv.json.outstandingBalance, 800);

    // Reject overpayment on invoice
    const overpay = await apiReq(`/api/invoices/${multiLineInvoiceId}/payments`, {
      method: "POST",
      headers: mgrAuth,
      body: JSON.stringify({
        paymentDate: "2026-12-12",
        paymentMethod: "UPI",
        paymentSource: "Bank",
        amount: 900
      })
    });
    assert.equal(overpay.status, 400);

    // Add second payment to settle invoice
    const secondPay = await apiReq(`/api/invoices/${multiLineInvoiceId}/payments`, {
      method: "POST",
      headers: mgrAuth,
      body: JSON.stringify({
        paymentDate: "2026-12-12",
        paymentMethod: "UPI",
        paymentSource: "Bank",
        amount: 800,
        transactionReference: "UPI-2002"
      })
    });
    assert.equal(secondPay.status, 201);
    assert.equal(secondPay.json.payments.length, 2);
    assert.equal(secondPay.json.outstandingBalance, 0);
    assert.equal(secondPay.json.invoice.status, "paid");

    // Verify createdFoodItemId now appears on multiple invoices and received +5 stock via stockMovementService (8 -> 13)
    const itemDetailBeforeRename = await apiReq(`/api/items/${createdFoodItemId}`, { headers: catAuth });
    assert.equal(itemDetailBeforeRename.status, 200);
    assert.equal(itemDetailBeforeRename.json.item.quantity, 13);
    assert.equal(itemDetailBeforeRename.json.invoices.length, 2);
    assert.equal(itemDetailBeforeRename.json.lines.length, 2);

    // Reject direct quantity overwrite on PATCH /api/items/:id
    const directQtyBlocked = await apiReq(`/api/items/${createdFoodItemId}`, {
      method: "PATCH",
      headers: catAuth,
      body: JSON.stringify({ quantity: 999 })
    });
    assert.equal(directQtyBlocked.status, 400);

    // Update item description & unit and confirm historical invoice lines retain original snapshot
    const renameItem = await apiReq(`/api/items/${createdFoodItemId}`, {
      method: "PATCH",
      headers: catAuth,
      body: JSON.stringify({ description: "Basmati Rice Renamed v2", unit: "sack" })
    });
    assert.equal(renameItem.status, 409);
    assert.match(renameItem.json.error || renameItem.json.message || "", /finalized/i);
    const itemAfterBlockedRename = await apiReq(`/api/items/${createdFoodItemId}`, { headers: catAuth });
    assert.equal(itemAfterBlockedRename.status, 200);
    assert.equal(itemAfterBlockedRename.json.item.description, "বাসমতী চাল (Suite Test)");
    assert.equal(itemAfterBlockedRename.json.item.unit, "kg");

    const invAfterRename = await apiReq(`/api/invoices/${multiLineInvoiceId}`, { headers: catAuth });
    assert.equal(invAfterRename.status, 200);
    const lineForItem = invAfterRename.json.lines.find((l) => l.inventoryItemId === createdFoodItemId);
    assert.equal(lineForItem.description, "বাসমতী চাল (Suite Test)");
    assert.equal(lineForItem.unit, "kg");
  });

  test("Central stockMovementService handles structured types and non-destructive movement reversals", async () => {
    const catAuth = { Authorization: `Bearer ${categoryUserToken}` };

    const wastage = await apiReq(`/api/items/${createdFoodItemId}/adjustments`, {
      method: "POST",
      headers: catAuth,
      body: JSON.stringify({
        movementType: "WASTAGE",
        quantity: 2,
        reason: "Torn bag during handling"
      })
    });
    assert.equal(wastage.status, 201);
    assert.equal(wastage.json.item.quantity, 11);
    assert.equal(wastage.json.movement.movementType, "WASTAGE");
    assert.equal(wastage.json.movement.quantityBefore, 13);
    assert.equal(wastage.json.movement.quantityAfter, 11);

    const transferOut = await apiReq(`/api/items/${createdFoodItemId}/adjustments`, {
      method: "POST",
      headers: catAuth,
      body: JSON.stringify({
        movementType: "TRANSFER_OUT",
        quantity: 3,
        destinationLocation: "Store Room A",
        reason: "Move to kitchen prep store"
      })
    });
    assert.equal(transferOut.status, 201);
    assert.equal(transferOut.json.item.quantity, 8);
    assert.equal(transferOut.json.movement.sourceLocation, "Main Warehouse");
    assert.equal(transferOut.json.movement.destinationLocation, "Store Room A");

    // Reverse the wastage movement instead of deleting history
    const movementsBeforeRev = await apiReq(`/api/items/${createdFoodItemId}/movements`, { headers: catAuth });
    assert.equal(movementsBeforeRev.status, 200);
    const countBeforeRev = movementsBeforeRev.json.length;

    const rev = await apiReq(`/api/movements/${wastage.json.movement.id}/reverse`, {
      method: "POST",
      headers: catAuth,
      body: JSON.stringify({ reason: "Bag was actually intact and recovered" })
    });
    assert.equal(rev.status, 201);
    assert.equal(rev.json.item.quantity, 10);
    assert.equal(rev.json.movement.movementType, "ADJUSTMENT_IN");
    assert.equal(rev.json.movement.referenceType, "MOVEMENT_REVERSAL");
    assert.equal(rev.json.movement.referenceId, wastage.json.movement.id);

    const movementsAfterRev = await apiReq(`/api/items/${createdFoodItemId}/movements`, { headers: catAuth });
    assert.equal(movementsAfterRev.json.length, countBeforeRev + 1);
  });

  test("AI routes return explicit 503 error when GEMINI_API_KEY is missing", async () => {
    const catAuth = { Authorization: `Bearer ${categoryUserToken}` };
    for (const [path, payload] of [
      ["/api/ai/transcribe-voice", { audioData: "AAAA", mimeType: "audio/webm" }],
      ["/api/ai/analyze-voice", { audioData: "AAAA", mimeType: "audio/webm" }],
      ["/api/ai/analyze-image", { imageData: "AAAA", mimeType: "image/jpeg" }]
    ]) {
      const res = await apiReq(path, {
        method: "POST",
        headers: catAuth,
        body: JSON.stringify(payload)
      });
      assert.equal(res.status, 503);
      assert.equal(res.json.code, "GEMINI_NOT_CONFIGURED");
    }
  });

  test("SQLite records and sessions persist across server restart, and logout revokes token", async () => {
    await stopServer(serverProc);
    serverProc = await startServer();

    const catAuth = { Authorization: `Bearer ${categoryUserToken}` };
    const detail = await apiReq(`/api/items/${createdFoodItemId}`, { headers: catAuth });
    assert.equal(detail.status, 200);
    assert.equal(detail.json.item.status, "reconciled");
    assert.equal(detail.json.item.quantity, 10);
    assert.equal(detail.json.invoices.length, 2);
    assert.ok(detail.json.movements.length >= 6);

    const subs = await apiReq("/api/subcategories", { headers: catAuth });
    assert.equal(subs.status, 200);
    assert.ok(subs.json["Food & Beverage"].includes("Organic Millets"));

    const logout = await apiReq("/api/auth/logout", { method: "POST", headers: catAuth });
    assert.equal(logout.status, 200);
    const afterLogout = await apiReq("/api/auth/me", { headers: catAuth });
    assert.equal(afterLogout.status, 401);
  });

  test("Migration v3 -> v4 adds version, idempotency_keys, operation_journal with backup and rollback", () => {
    const v3DbPath = join(tempDir, "legacy-v3.db");
    const raw = new DatabaseSync(v3DbPath);
    raw.exec("PRAGMA journal_mode = WAL;");
    raw.exec("PRAGMA foreign_keys = ON;");
    const wrapper = createDbWrapper(raw);

    runMigrationsOn(wrapper, { maxVersion: 3, filePath: v3DbPath });
    seedInitialDataOn(wrapper);
    assert.deepEqual(
      wrapper.prepare("SELECT version FROM schema_migrations ORDER BY version").all().map((r) => r.version),
      [1, 2, 3]
    );

    runMigrationsOn(wrapper, { maxVersion: 4, filePath: v3DbPath });
    assert.ok(existsSync(`${v3DbPath}.pre-v4.bak`), "Expected .pre-v4.bak safety backup file");

    const itemRow = wrapper.prepare("SELECT version FROM inventory_items WHERE id = 'ITM-001'").get();
    assert.equal(itemRow.version, 1);

    const invCols = wrapper.prepare("PRAGMA table_info(purchase_invoices)").all().map((c) => c.name);
    assert.ok(invCols.includes("version"));

    const rolledBack = rollbackLastMigration(wrapper, 4);
    assert.equal(rolledBack, true);
    const v3Tables = wrapper.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name);
    assert.equal(v3Tables.includes("idempotency_keys"), false);
    assert.equal(v3Tables.includes("operation_journal"), false);

    runMigrationsOn(wrapper, { maxVersion: 4, filePath: v3DbPath });
    assert.deepEqual(
      wrapper.prepare("SELECT version FROM schema_migrations ORDER BY version").all().map((r) => r.version),
      [1, 2, 3, 4]
    );
    wrapper.close();
  });

  test("Batch 2: Optimistic version lock, parallel adjustments (no lost updates), and concurrent payment race guard", async () => {
    const concDbPath = join(tempDir, "concurrency-test.db");
    const raw = new DatabaseSync(concDbPath);
    raw.exec("PRAGMA foreign_keys = ON;");
    const wrapper = createDbWrapper(raw);
    runMigrationsOn(wrapper, { filePath: concDbPath });
    seedInitialDataOn(wrapper);
    const repos = createSqliteRepositories(wrapper);

    // Direct version mismatch throws ConflictError
    const before = await repos.inventory.findById("ITM-001");
    await assert.rejects(
      () =>
        repos.inventory.setQuantityAndStatus("ITM-001", {
          quantity: before.quantity + 1,
          expectedQuantity: before.quantity,
          expectedVersion: before.version + 99
        }),
      ConflictError
    );
    await assert.rejects(
      () =>
        repos.inventory.updateDetails("ITM-001", {
          notes: "stale",
          expectedVersion: before.version + 99
        }),
      ConflictError
    );
    wrapper.close();

    // HTTP-level parallel adjustments on fresh manager session
    const login = await apiReq("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ identifier: "anirban_mgr", password: "ManagerPassword#2026" })
    });
    assert.equal(login.status, 200);
    const mgrAuth = { Authorization: `Bearer ${login.json.token}` };

    const concItem = await apiReq("/api/items", {
      method: "POST",
      headers: mgrAuth,
      body: JSON.stringify({
        description: "Concurrency Test Item",
        category: "Food & Beverage",
        subcategory: "Grains & Pulses",
        quantity: 20,
        unit: "kg",
        location: "Main Warehouse",
        enteredAt: "2026-12-12"
      })
    });
    assert.equal(concItem.status, 201);
    const itemId = concItem.json.id;

    // Fire 10 parallel +1 adjustments simultaneously
    const adjResults = await Promise.all(
      Array.from({ length: 10 }, (_, idx) =>
        apiReq(`/api/items/${itemId}/adjustments`, {
          method: "POST",
          headers: mgrAuth,
          body: JSON.stringify({
            quantityDelta: 1,
            reason: `Parallel count #${idx + 1}`
          })
        })
      )
    );
    for (const r of adjResults) {
      assert.equal(r.status, 201, `Expected 201, got ${r.status}: ${r.text}`);
    }

    const detail = await apiReq(`/api/items/${itemId}`, { headers: mgrAuth });
    assert.equal(detail.json.item.quantity, 30);
    assert.equal(detail.json.item.version, 12); // 1 create + 1 initial intake movement + 10 parallel adjustments
    const ascMovements = [...detail.json.movements].reverse();
    for (let i = 1; i < ascMovements.length; i += 1) {
      assert.equal(
        ascMovements[i].quantityBefore,
        ascMovements[i - 1].quantityAfter,
        "Movement ledger chain must remain strictly contiguous under concurrent updates"
      );
    }

    // Concurrent invoice payments exceeding total balance must never allow overpayment
    const sup = await apiReq("/api/suppliers", {
      method: "POST",
      headers: mgrAuth,
      body: JSON.stringify({ name: `Race Vendor ${Date.now()}` })
    });
    assert.equal(sup.status, 201);

    const raceInv = await apiReq("/api/invoices", {
      method: "POST",
      headers: mgrAuth,
      body: JSON.stringify({
        invoiceNumber: `INV-RACE-${Date.now()}`,
        invoiceDate: "2026-12-12",
        supplierId: sup.json.id,
        purchaseMethod: "Bank Transfer",
        lines: [{ inventoryItemId: itemId, invoicedQuantity: 5, unitPrice: 200 }],
        payments: []
      })
    });
    assert.equal(raceInv.status, 201);
    const raceInvId = raceInv.json.invoice.id;

    const [p1, p2] = await Promise.all([
      apiReq(`/api/invoices/${raceInvId}/payments`, {
        method: "POST",
        headers: mgrAuth,
        body: JSON.stringify({
          paymentDate: "2026-12-12",
          paymentMethod: "UPI",
          paymentSource: "Bank",
          amount: 700,
          transactionReference: "RACE-PAY-1"
        })
      }),
      apiReq(`/api/invoices/${raceInvId}/payments`, {
        method: "POST",
        headers: mgrAuth,
        body: JSON.stringify({
          paymentDate: "2026-12-12",
          paymentMethod: "NEFT",
          paymentSource: "Bank",
          amount: 600,
          transactionReference: "RACE-PAY-2"
        })
      })
    ]);

    const payStatuses = [p1.status, p2.status].sort();
    assert.deepEqual(payStatuses, [201, 400]);

    const invCheck = await apiReq(`/api/invoices/${raceInvId}`, { headers: mgrAuth });
    assert.equal(invCheck.json.payments.length, 1);
    assert.ok(invCheck.json.totalPaid <= 1000);
    assert.ok(invCheck.json.outstandingBalance >= 0);

    // Duplicate non-empty transactionReference on same invoice returns 409
    const dupTxRef = await apiReq(`/api/invoices/${raceInvId}/payments`, {
      method: "POST",
      headers: mgrAuth,
      body: JSON.stringify({
        paymentDate: "2026-12-12",
        paymentMethod: "UPI",
        paymentSource: "Bank",
        amount: 100,
        transactionReference: invCheck.json.payments[0].transactionReference
      })
    });
    assert.equal(dupTxRef.status, 409);
  });

  test("Batch 2: Mid-transaction invoice rollback, two-sided atomic stock transfers, and Idempotency-Key enforcement", async () => {
    const atomDbPath = join(tempDir, "atomicity-test.db");
    const raw = new DatabaseSync(atomDbPath);
    raw.exec("PRAGMA foreign_keys = ON;");
    const wrapper = createDbWrapper(raw);
    runMigrationsOn(wrapper, { filePath: atomDbPath });
    seedInitialDataOn(wrapper);
    const repos = createSqliteRepositories(wrapper);
    const stockSvc = createStockMovementService(repos);
    const supSvc = createSupplierService(repos);
    const purchSvc = createPurchasingService(repos, supSvc, stockSvc);

    const beforeItem = await repos.inventory.findById("ITM-001");
    const beforeMoves = (await repos.stockMovements.listByItemId("ITM-001")).length;
    const beforeInvoices = (await repos.purchaseInvoices.list()).length;

    // Multi-line invoice where line 2 fails -> line 1 stock receipt, invoice header, and payments MUST roll back
    await assert.rejects(
      () =>
        purchSvc.createInvoice(
          {
            invoiceNumber: "INV-ROLLBACK-MULTI",
            invoiceDate: "2026-12-12",
            supplier: "Rollback Test Supplier",
            purchaseMethod: "Cash",
            receiveIntoStock: true,
            lines: [
              { inventoryItemId: "ITM-001", invoicedQuantity: 5, unitPrice: 100 },
              { inventoryItemId: "ITM-DOES-NOT-EXIST", invoicedQuantity: 2, unitPrice: 50 }
            ],
            payments: [
              { paymentDate: "2026-12-12", paymentMethod: "Cash", paymentSource: "Till", amount: 200 }
            ]
          },
          { id: "usr_manager", role: "manager" }
        ),
      /Inventory item not found/
    );

    assert.equal((await repos.inventory.findById("ITM-001")).quantity, beforeItem.quantity);
    assert.equal((await repos.stockMovements.listByItemId("ITM-001")).length, beforeMoves);
    assert.equal((await repos.purchaseInvoices.list()).length, beforeInvoices);
    wrapper.close();

    // HTTP-level two-sided stock transfer + Idempotency-Key
    const login = await apiReq("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ identifier: "anirban_mgr", password: "ManagerPassword#2026" })
    });
    const mgrAuth = { Authorization: `Bearer ${login.json.token}` };

    const srcCreate = await apiReq("/api/items", {
      method: "POST",
      headers: { ...mgrAuth, "Idempotency-Key": "idem-create-src-1" },
      body: JSON.stringify({
        description: "Mandarmoni Bath Towels",
        category: "Housekeeping",
        subcategory: "Linens & Towels",
        quantity: 25,
        unit: "piece",
        location: "Main Warehouse",
        enteredAt: "2026-12-12"
      })
    });
    assert.equal(srcCreate.status, 201);
    const srcId = srcCreate.json.id;

    // Replay same Idempotency-Key -> returns identical item, no duplicate created
    const srcReplay = await apiReq("/api/items", {
      method: "POST",
      headers: { ...mgrAuth, "Idempotency-Key": "idem-create-src-1" },
      body: JSON.stringify({
        description: "Mandarmoni Bath Towels",
        category: "Housekeeping",
        subcategory: "Linens & Towels",
        quantity: 25,
        unit: "piece",
        location: "Main Warehouse",
        enteredAt: "2026-12-12"
      })
    });
    assert.equal(srcReplay.status, 201);
    assert.equal(srcReplay.json.id, srcId);

    // Same Idempotency-Key with modified payload -> 409 Conflict
    const srcConflict = await apiReq("/api/items", {
      method: "POST",
      headers: { ...mgrAuth, "Idempotency-Key": "idem-create-src-1" },
      body: JSON.stringify({
        description: "Mandarmoni Bath Towels MODIFIED",
        category: "Housekeeping",
        subcategory: "Linens & Towels",
        quantity: 25,
        unit: "piece",
        location: "Main Warehouse",
        enteredAt: "2026-12-12"
      })
    });
    assert.equal(srcConflict.status, 409);

    // Standalone TRANSFER_IN adjustment is blocked
    const blockedTransferIn = await apiReq(`/api/items/${srcId}/adjustments`, {
      method: "POST",
      headers: mgrAuth,
      body: JSON.stringify({
        movementType: "TRANSFER_IN",
        quantity: 5,
        reason: "Standalone transfer in"
      })
    });
    assert.equal(blockedTransferIn.status, 400);

    // Failed transfer (> available stock) does not mutate stock & marks idempotency key failed so retry works
    const badTransfer = await apiReq(`/api/items/${srcId}/transfer`, {
      method: "POST",
      headers: { ...mgrAuth, "Idempotency-Key": "idem-transfer-fail-then-retry" },
      body: JSON.stringify({
        destinationLocation: "Store Room A",
        quantity: 999,
        reason: "Exceeds stock"
      })
    });
    assert.equal(badTransfer.status, 400);
    assert.equal((await apiReq(`/api/items/${srcId}`, { headers: mgrAuth })).json.item.quantity, 25);

    // Atomic two-sided transfer + replay
    const transferBody = JSON.stringify({
      destinationLocation: "Store Room A",
      quantity: 10,
      reason: "Stock resort cottage linen room"
    });
    const trf1 = await apiReq(`/api/items/${srcId}/transfer`, {
      method: "POST",
      headers: { ...mgrAuth, "Idempotency-Key": "idem-transfer-1" },
      body: transferBody
    });
    assert.equal(trf1.status, 201);
    assert.equal(trf1.json.sourceItem.quantity, 15);
    assert.equal(trf1.json.destinationItem.quantity, 10);
    assert.equal(trf1.json.destinationItem.location, "Store Room A");
    assert.equal(trf1.json.outboundMovement.movementType, "TRANSFER_OUT");
    assert.equal(trf1.json.inboundMovement.movementType, "TRANSFER_IN");
    assert.equal(trf1.json.outboundMovement.referenceId, trf1.json.transferId);
    assert.equal(trf1.json.inboundMovement.referenceId, trf1.json.transferId);

    const trfReplay = await apiReq(`/api/items/${srcId}/transfer`, {
      method: "POST",
      headers: { ...mgrAuth, "Idempotency-Key": "idem-transfer-1" },
      body: transferBody
    });
    assert.equal(trfReplay.status, 201);
    assert.equal(trfReplay.json.transferId, trf1.json.transferId);
    assert.equal((await apiReq(`/api/items/${srcId}`, { headers: mgrAuth })).json.item.quantity, 15);
    assert.equal((await apiReq(`/api/items/${trf1.json.destinationItem.id}`, { headers: mgrAuth })).json.item.quantity, 10);

    // Idempotent adjustment replay
    const adjBody = JSON.stringify({ quantityDelta: 4, reason: "Idempotent count check" });
    const adj1 = await apiReq(`/api/items/${srcId}/adjustments`, {
      method: "POST",
      headers: { ...mgrAuth, "Idempotency-Key": "idem-adj-1" },
      body: adjBody
    });
    const adj2 = await apiReq(`/api/items/${srcId}/adjustments`, {
      method: "POST",
      headers: { ...mgrAuth, "Idempotency-Key": "idem-adj-1" },
      body: adjBody
    });
    assert.equal(adj1.status, 201);
    assert.equal(adj2.status, 201);
    assert.equal(adj2.json.movement.id, adj1.json.movement.id);
    assert.equal((await apiReq(`/api/items/${srcId}`, { headers: mgrAuth })).json.item.quantity, 19);

    // Idempotent invoice creation & payment replay
    const idemInvBody = JSON.stringify({
      invoiceNumber: `INV-IDEM-${Date.now()}`,
      invoiceDate: "2026-12-12",
      supplier: "Idempotent Supplier Co",
      purchaseMethod: "UPI",
      receiveIntoStock: true,
      lines: [{ inventoryItemId: srcId, invoicedQuantity: 5, unitPrice: 100 }],
      payments: []
    });
    const inv1 = await apiReq("/api/invoices", {
      method: "POST",
      headers: { ...mgrAuth, "Idempotency-Key": "idem-inv-1" },
      body: idemInvBody
    });
    const inv2 = await apiReq("/api/invoices", {
      method: "POST",
      headers: { ...mgrAuth, "Idempotency-Key": "idem-inv-1" },
      body: idemInvBody
    });
    assert.equal(inv1.status, 201);
    assert.equal(inv2.status, 201);
    assert.equal(inv2.json.invoice.id, inv1.json.invoice.id);
    assert.equal((await apiReq(`/api/items/${srcId}`, { headers: mgrAuth })).json.item.quantity, 24);

    const payBody = JSON.stringify({
      paymentDate: "2026-12-12",
      paymentMethod: "UPI",
      paymentSource: "Resort Bank",
      amount: 250,
      transactionReference: "UTR-IDEM-250"
    });
    const pay1 = await apiReq(`/api/invoices/${inv1.json.invoice.id}/payments`, {
      method: "POST",
      headers: { ...mgrAuth, "Idempotency-Key": "idem-pay-1" },
      body: payBody
    });
    const pay2 = await apiReq(`/api/invoices/${inv1.json.invoice.id}/payments`, {
      method: "POST",
      headers: { ...mgrAuth, "Idempotency-Key": "idem-pay-1" },
      body: payBody
    });
    assert.equal(pay1.status, 201);
    assert.equal(pay2.status, 201);
    assert.equal(pay2.json.payments.length, 1);
    assert.equal(pay2.json.outstandingBalance, 250);
  });

  test("Batch 2: Catalyst compensating rollback, journal tracking, and CompensationFailedError surfacing", async () => {
    const store = {
      inventory_items: [
        {
          ROWID: "101",
          external_id: "ITM-CAT-1",
          description: "Catalyst Rice",
          category: "Food & Beverage",
          subcategory: "Grains & Pulses",
          quantity: 10,
          unit: "kg",
          location: "Main Warehouse",
          pack_dimension: null,
          status: "pending",
          version: 1,
          image: null,
          notes: null,
          entered_at: "2026-12-12",
          created_by: "usr_manager",
          CREATEDTIME: "2026-12-12T00:00:00Z",
          MODIFIEDTIME: "2026-12-12T00:00:00Z"
        }
      ],
      stock_movements: [],
      operation_journal: [],
      idempotency_keys: []
    };
    let nextRowId = 200;
    let failOnDeleteMovement = false;

    const fakeApp = {
      datastore() {
        return {
          table(name) {
            if (!store[name]) store[name] = [];
            return {
              async insertRow(row) {
                const inserted = {
                  ROWID: String(++nextRowId),
                  CREATEDTIME: new Date().toISOString(),
                  MODIFIEDTIME: new Date().toISOString(),
                  ...row
                };
                store[name].push(inserted);
                return { ...inserted };
              },
              async updateRow(patch) {
                const idx = store[name].findIndex((r) => String(r.ROWID) === String(patch.ROWID));
                if (idx === -1) throw new Error(`Row ${patch.ROWID} not found in ${name}`);
                store[name][idx] = {
                  ...store[name][idx],
                  ...patch,
                  MODIFIEDTIME: new Date().toISOString()
                };
                return { ...store[name][idx] };
              },
              async deleteRow(rowId) {
                if (name === "stock_movements" && failOnDeleteMovement) {
                  throw new Error("Simulated Catalyst deleteRow failure during rollback");
                }
                const idx = store[name].findIndex((r) => String(r.ROWID) === String(rowId));
                if (idx === -1) throw new Error(`Row ${rowId} not found in ${name}`);
                store[name].splice(idx, 1);
                return { ROWID: rowId };
              }
            };
          }
        };
      },
      zcql() {
        return {
          async executeZCQLQuery(sql) {
            const fromMatch = sql.match(/FROM\s+([a-zA-Z0-9_]+)/i);
            const tableName = fromMatch?.[1];
            if (!tableName || !store[tableName]) return [];
            let rows = [...store[tableName]];

            const extMatch = sql.match(/WHERE\s+external_id\s*=\s*'([^']*)'/i);
            if (extMatch) {
              rows = rows.filter((r) => r.external_id === extMatch[1]);
            }
            const statusMatch = sql.match(/WHERE\s+status\s*=\s*'([^']*)'/i);
            if (statusMatch) {
              rows = rows.filter((r) => r.status === statusMatch[1]);
            }
            const itemMatch = sql.match(/WHERE\s+inventory_item_id\s*=\s*'([^']*)'/i);
            if (itemMatch) {
              rows = rows.filter((r) => r.inventory_item_id === itemMatch[1]);
            }
            return rows.map((r) => ({ [tableName]: { ...r } }));
          }
        };
      }
    };

    const catalystRepos = createCatalystRepositories({ getCatalystApp: () => fakeApp });
    const stockSvc = createStockMovementService(catalystRepos);

    // 1. Mid-transaction failure triggers LIFO compensation & records 'compensated' in operation_journal
    await assert.rejects(
      () =>
        catalystRepos.transactionManager.runInTransaction(async () => {
          await stockSvc.recordMovement({
            inventoryItemId: "ITM-CAT-1",
            movementType: MOVEMENT_TYPES.ADJUSTMENT_IN,
            quantity: 5,
            reason: "Catalyst undo test",
            createdBy: "usr_manager"
          });
          throw new Error("Simulated mid-flight AppSail error");
        }),
      /Simulated mid-flight AppSail error/
    );

    assert.equal(store.inventory_items[0].quantity, 10);
    assert.equal(store.inventory_items[0].version, 1);
    assert.equal(store.stock_movements.length, 0);
    const compensatedEntries = await catalystRepos.operationJournal.listByStatus("compensated");
    assert.equal(compensatedEntries.length, 1);

    // 2. If compensating undo itself fails, Catalyst throws CompensationFailedError and logs 'compensation_failed'
    failOnDeleteMovement = true;
    await assert.rejects(
      () =>
        catalystRepos.transactionManager.runInTransaction(async () => {
          await stockSvc.recordMovement({
            inventoryItemId: "ITM-CAT-1",
            movementType: MOVEMENT_TYPES.ADJUSTMENT_IN,
            quantity: 3,
            reason: "Catalyst broken undo test",
            createdBy: "usr_manager"
          });
          throw new Error("Primary failure before broken undo");
        }),
      (err) => err instanceof CompensationFailedError && err.statusCode === 500 && err.code === "COMPENSATION_FAILED"
    );

    const failedCompEntries = await catalystRepos.operationJournal.listByStatus("compensation_failed");
    assert.equal(failedCompEntries.length, 1);
    // Item quantity still rolled back by item undo step, while movement delete failed and was flagged
    assert.equal(store.inventory_items[0].quantity, 10);
  });

  test("Batch 3: Unauthenticated protection, security headers, malformed JSON, uniform login errors, and password policy", async () => {
    // 1. All protected GET & mutation routes reject unauthenticated access (401)
    for (const [method, path, body] of [
      ["GET", "/api/items"],
      ["GET", `/api/items/${createdFoodItemId}`],
      ["GET", "/api/suppliers"],
      ["GET", "/api/invoices"],
      ["GET", "/api/users"],
      ["GET", "/api/audit-logs"],
      ["GET", "/api/subcategories"],
      ["POST", "/api/items", { description: "x" }],
      ["POST", "/api/suppliers", { name: "x" }],
      ["POST", "/api/invoices", { invoiceNumber: "x" }],
      ["POST", "/api/users", { username: "x" }],
      ["POST", "/api/ai/analyze-image", { imageData: "AAAA" }]
    ]) {
      const r = await apiReq(path, {
        method,
        ...(body ? { body: JSON.stringify(body) } : {})
      });
      assert.equal(r.status, 401, `Expected 401 on unauthenticated ${method} ${path}, got ${r.status}`);
    }

    // 2. Security headers & Cache-Control: no-store on API responses
    const adminAuth = { Authorization: `Bearer ${adminToken}` };
    const hdrRes = await apiReq("/api/items", { headers: adminAuth });
    assert.equal(hdrRes.status, 200);
    assert.equal(hdrRes.headers.get("x-powered-by"), null);
    assert.equal(hdrRes.headers.get("x-content-type-options"), "nosniff");
    assert.equal(hdrRes.headers.get("referrer-policy"), "strict-origin-when-cross-origin");
    assert.ok((hdrRes.headers.get("cache-control") || "").includes("no-store"));

    const htmlRes = await fetch(`${baseUrl}/`);
    assert.equal(htmlRes.headers.get("x-content-type-options"), "nosniff");
    assert.ok((htmlRes.headers.get("content-security-policy") || "").includes("default-src 'self'"));

    // 3. Malformed JSON returns 400 INVALID_JSON instead of 500
    const badJsonRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{bad-json"
    });
    assert.equal(badJsonRes.status, 400);
    const badJsonBody = await badJsonRes.json();
    assert.equal(badJsonBody.code, "INVALID_JSON");

    // 4. Invalid Idempotency-Key characters rejected with 400
    const badIdem = await apiReq(`/api/items/${createdFoodItemId}/adjustments`, {
      method: "POST",
      headers: { ...adminAuth, "Idempotency-Key": "bad key with spaces; drop" },
      body: JSON.stringify({ quantityDelta: 1, reason: "Idem format check" })
    });
    assert.equal(badIdem.status, 400);

    // 5. Weak password rejected on user creation (400)
    const weakUser = await apiReq("/api/users", {
      method: "POST",
      headers: adminAuth,
      body: JSON.stringify({
        username: "weak_pw_user",
        email: "weak@test.local",
        fullName: "Weak Password",
        role: "manager",
        password: "password123"
      })
    });
    assert.equal(weakUser.status, 400);

    // 6. Uniform 401 message for unknown user vs wrong password (no username enumeration)
    const unknownLogin = await apiReq("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ identifier: "nonexistent_user_xyz", password: "WrongPassword#1" })
    });
    const wrongPwLogin = await apiReq("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ identifier: "digante_admin", password: "WrongPassword#1" })
    });
    assert.equal(unknownLogin.status, 401);
    assert.equal(wrongPwLogin.status, 401);
    assert.equal(unknownLogin.json.error, wrongPwLogin.json.error);
  });

  test("Batch 3: Strict RBAC (admin vs manager vs category_user), last-admin protection, user deactivation & session expiry", async () => {
    const adminAuth = { Authorization: `Bearer ${adminToken}` };
    const mgrAuth = { Authorization: `Bearer ${managerToken}` };

    // Fresh F&B category user session
    const fbLogin = await apiReq("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ identifier: "riya_cat", password: "CategoryUser#2026" })
    });
    assert.equal(fbLogin.status, 200);
    const fbToken = fbLogin.json.token;
    const fbAuth = { Authorization: `Bearer ${fbToken}` };

    // Manager can read audit-logs & manage suppliers/invoices/subcategories, but CANNOT access /api/users*
    assert.equal((await apiReq("/api/audit-logs", { headers: mgrAuth })).status, 200);
    assert.equal((await apiReq("/api/users", { headers: mgrAuth })).status, 403);
    assert.equal(
      (
        await apiReq("/api/users", {
          method: "POST",
          headers: mgrAuth,
          body: JSON.stringify({
            username: "rogue_admin",
            email: "rogue@test.local",
            fullName: "Rogue Admin",
            role: "admin",
            password: "RoguePassword#2026"
          })
        })
      ).status,
      403
    );
    assert.equal(
      (
        await apiReq(`/api/users/${managerUserId}`, {
          method: "PATCH",
          headers: mgrAuth,
          body: JSON.stringify({ role: "admin" })
        })
      ).status,
      403
    );

    // Category user is blocked from /api/users*, /api/audit-logs, /api/subcategories POST, /api/suppliers write, /api/invoices write, /payments
    assert.equal((await apiReq("/api/users", { headers: fbAuth })).status, 403);
    assert.equal((await apiReq("/api/audit-logs", { headers: fbAuth })).status, 403);
    assert.equal(
      (
        await apiReq("/api/subcategories", {
          method: "POST",
          headers: fbAuth,
          body: JSON.stringify({ category: "Food & Beverage", subcategory: "Unauthorized Sub" })
        })
      ).status,
      403
    );
    assert.equal(
      (
        await apiReq("/api/suppliers", {
          method: "POST",
          headers: fbAuth,
          body: JSON.stringify({ name: "Unauthorized Supplier" })
        })
      ).status,
      403
    );
    assert.equal(
      (
        await apiReq(`/api/suppliers/${createdSupplierId}`, {
          method: "PUT",
          headers: fbAuth,
          body: JSON.stringify({ phone: "0000" })
        })
      ).status,
      403
    );
    assert.equal(
      (
        await apiReq("/api/invoices", {
          method: "POST",
          headers: fbAuth,
          body: JSON.stringify({
            invoiceNumber: `UNAUTH-INV-${Date.now()}`,
            invoiceDate: "2026-12-12",
            supplierId: createdSupplierId,
            purchaseMethod: "Cash",
            lines: [{ inventoryItemId: createdFoodItemId, invoicedQuantity: 1, unitPrice: 10 }]
          })
        })
      ).status,
      403
    );
    assert.equal(
      (
        await apiReq(`/api/invoices/${multiLineInvoiceId}`, {
          method: "PATCH",
          headers: fbAuth,
          body: JSON.stringify({ notes: "Tampered" })
        })
      ).status,
      403
    );
    assert.equal(
      (
        await apiReq(`/api/invoices/${multiLineInvoiceId}/payments`, {
          method: "POST",
          headers: fbAuth,
          body: JSON.stringify({
            paymentDate: "2026-12-12",
            paymentMethod: "Cash",
            paymentSource: "Till",
            amount: 1
          })
        })
      ).status,
      403
    );

    // Admin CANNOT demote or deactivate the sole active admin
    const demoteLastAdmin = await apiReq(`/api/users/${adminUserId}`, {
      method: "PATCH",
      headers: adminAuth,
      body: JSON.stringify({ role: "manager" })
    });
    assert.equal(demoteLastAdmin.status, 409);

    const deactivateLastAdmin = await apiReq(`/api/users/${adminUserId}`, {
      method: "PATCH",
      headers: adminAuth,
      body: JSON.stringify({ isActive: false })
    });
    assert.equal(deactivateLastAdmin.status, 409);

    // Temporary user lifecycle: create -> login -> deactivate -> verify active session invalidated & login returns uniform 401
    const tempCreate = await apiReq("/api/users", {
      method: "POST",
      headers: adminAuth,
      body: JSON.stringify({
        username: "temp_hk_user",
        email: "temphk@test.local",
        fullName: "Temp Housekeeper",
        role: "category_user",
        assignedCategory: "Housekeeping",
        password: "TempUser#2026"
      })
    });
    assert.equal(tempCreate.status, 201);
    const tempId = tempCreate.json.user.id;

    const tempLogin = await apiReq("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ identifier: "temp_hk_user", password: "TempUser#2026" })
    });
    assert.equal(tempLogin.status, 200);
    const tempAuth = { Authorization: `Bearer ${tempLogin.json.token}` };
    assert.equal((await apiReq("/api/auth/me", { headers: tempAuth })).status, 200);

    const deactivate = await apiReq(`/api/users/${tempId}`, {
      method: "PATCH",
      headers: adminAuth,
      body: JSON.stringify({ isActive: false })
    });
    assert.equal(deactivate.status, 200);
    assert.equal(deactivate.json.user.isActive, false);

    // Previously issued session must be revoked immediately
    assert.equal((await apiReq("/api/auth/me", { headers: tempAuth })).status, 401);

    // Deactivated login returns uniform 401 (does NOT leak account status)
    const deactivatedLogin = await apiReq("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ identifier: "temp_hk_user", password: "TempUser#2026" })
    });
    assert.equal(deactivatedLogin.status, 401);
    assert.equal(deactivatedLogin.json.error, "Invalid username/email or password");

    // Expired session rejected (401) and purged from sessions table
    const expireLogin = await apiReq("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ identifier: "riya_cat", password: "CategoryUser#2026" })
    });
    assert.equal(expireLogin.status, 200);
    const expireToken = expireLogin.json.token;

    const { createHash } = await import("node:crypto");
    const expireTokenHash = createHash("sha256").update(expireToken).digest("hex");

    const db = new DatabaseSync(testDbPath);
    db.prepare("UPDATE sessions SET expires_at = '2000-01-01T00:00:00.000Z' WHERE token_hash = ?").run(
      expireTokenHash
    );
    db.close();

    const expiredRes = await apiReq("/api/auth/me", {
      headers: { Authorization: `Bearer ${expireToken}` }
    });
    assert.equal(expiredRes.status, 401);

    const dbVerify = new DatabaseSync(testDbPath);
    const remainingRow = dbVerify
      .prepare("SELECT * FROM sessions WHERE token_hash = ?")
      .get(expireTokenHash);
    assert.equal(remainingRow, undefined);
    dbVerify.close();
  });

  test("Batch 3: Category isolation, mixed-category invoice leak prevention, cross-category transfer guard, reversal ownership, and LIKE escaping", async () => {
    const mgrAuth = { Authorization: `Bearer ${managerToken}` };
    const fbLogin = await apiReq("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ identifier: "riya_cat", password: "CategoryUser#2026" })
    });
    assert.equal(fbLogin.status, 200);
    const fbAuth = { Authorization: `Bearer ${fbLogin.json.token}` };

    // 1. F&B category user cannot view, edit, adjust, transfer, or reconcile Maintenance item
    assert.equal((await apiReq(`/api/items/${createdMaintItemId}`, { headers: fbAuth })).status, 403);
    assert.equal((await apiReq(`/api/items/${createdMaintItemId}/movements`, { headers: fbAuth })).status, 403);
    assert.equal(
      (
        await apiReq(`/api/items/${createdMaintItemId}`, {
          method: "PATCH",
          headers: fbAuth,
          body: JSON.stringify({ notes: "Cross-category hijack" })
        })
      ).status,
      403
    );
    assert.equal(
      (
        await apiReq(`/api/items/${createdMaintItemId}/adjustments`, {
          method: "POST",
          headers: fbAuth,
          body: JSON.stringify({ quantityDelta: -1, reason: "Unauthorized adj" })
        })
      ).status,
      403
    );
    assert.equal(
      (
        await apiReq(`/api/items/${createdMaintItemId}/transfer`, {
          method: "POST",
          headers: fbAuth,
          body: JSON.stringify({ destinationLocation: "Store Room A", quantity: 1, reason: "Unauthorized" })
        })
      ).status,
      403
    );
    assert.equal(
      (
        await apiReq(`/api/items/${createdMaintItemId}/reconciliation`, {
          method: "POST",
          headers: fbAuth,
          body: JSON.stringify({
            invoiceNumber: `UNAUTH-REC-${Date.now()}`,
            invoiceDate: "2026-12-12",
            supplier: "Bad Vendor",
            purchaseMethod: "Cash",
            totalAmount: 10,
            status: "pending",
            payments: []
          })
        })
      ).status,
      403
    );

    // 2. Category user cannot move an authorized item into an unauthorized category via PATCH
    assert.equal(
      (
        await apiReq(`/api/items/${createdFoodItemId}`, {
          method: "PATCH",
          headers: fbAuth,
          body: JSON.stringify({ category: "Maintenance", subcategory: "Plumbing" })
        })
      ).status,
      403
    );

    // 3. Cross-category destinationItemId transfer probe MUST return 403 (not unit-mismatch 400)
    const probeTransfer = await apiReq(`/api/items/${createdFoodItemId}/transfer`, {
      method: "POST",
      headers: fbAuth,
      body: JSON.stringify({
        destinationItemId: createdMaintItemId,
        quantity: 1,
        reason: "Cross category destination probe"
      })
    });
    assert.equal(probeTransfer.status, 403);

    // 4. Movement reversal ownership: Manager records movement on F&B item -> F&B user gets 403 reversing it
    const mgrAdj = await apiReq(`/api/items/${createdFoodItemId}/adjustments`, {
      method: "POST",
      headers: mgrAuth,
      body: JSON.stringify({ quantityDelta: 2, reason: "Manager audit add" })
    });
    assert.equal(mgrAdj.status, 201);
    const mgrMovementId = mgrAdj.json.movement.id;

    const fbReverseMgrMove = await apiReq(`/api/movements/${mgrMovementId}/reverse`, {
      method: "POST",
      headers: fbAuth,
      body: JSON.stringify({ reason: "Attempt reverse manager movement" })
    });
    assert.equal(fbReverseMgrMove.status, 403);

    // F&B user CAN reverse a movement they created themselves
    const fbSelfAdj = await apiReq(`/api/items/${createdFoodItemId}/adjustments`, {
      method: "POST",
      headers: fbAuth,
      body: JSON.stringify({ quantityDelta: 1, reason: "Self adjustment" })
    });
    assert.equal(fbSelfAdj.status, 201);
    const fbReverseSelf = await apiReq(`/api/movements/${fbSelfAdj.json.movement.id}/reverse`, {
      method: "POST",
      headers: fbAuth,
      body: JSON.stringify({ reason: "Reverse own adjustment" })
    });
    assert.equal(fbReverseSelf.status, 201);

    // 5. Mixed-category invoice isolation across /api/invoices AND /api/items/:id
    const mixedInvRes = await apiReq("/api/invoices", {
      method: "POST",
      headers: mgrAuth,
      body: JSON.stringify({
        invoiceNumber: `INV-MIXED-${Date.now()}`,
        invoiceDate: "2026-12-12",
        supplierId: createdSupplierId,
        purchaseMethod: "Bank Transfer",
        lines: [
          { inventoryItemId: createdFoodItemId, invoicedQuantity: 2, unitPrice: 100 },
          { inventoryItemId: createdMaintItemId, invoicedQuantity: 1, unitPrice: 950 }
        ],
        payments: [
          {
            paymentDate: "2026-12-12",
            paymentMethod: "NEFT",
            paymentSource: "Resort Main Bank",
            amount: 500,
            transactionReference: `MIXED-PAY-${Date.now()}`
          }
        ]
      })
    });
    assert.equal(mixedInvRes.status, 201);
    const mixedInvId = mixedInvRes.json.invoice.id;

    // Manager CAN view mixed-category invoice
    assert.equal((await apiReq(`/api/invoices/${mixedInvId}`, { headers: mgrAuth })).status, 200);

    // F&B category user CANNOT view mixed-category invoice directly or in list
    assert.equal((await apiReq(`/api/invoices/${mixedInvId}`, { headers: fbAuth })).status, 403);
    const fbInvList = await apiReq("/api/invoices", { headers: fbAuth });
    assert.equal(fbInvList.status, 200);
    assert.equal(fbInvList.json.some((inv) => inv.id === mixedInvId), false);
    assert.equal(fbInvList.json.some((inv) => inv.id === multiLineInvoiceId), true);

    // F&B category user viewing createdFoodItemId MUST NOT see mixedInvId in invoices, latestInvoice, lines, or payments
    const fbItemDetail = await apiReq(`/api/items/${createdFoodItemId}`, { headers: fbAuth });
    assert.equal(fbItemDetail.status, 200);
    assert.equal(fbItemDetail.json.invoices.some((inv) => inv.id === mixedInvId), false);
    assert.notEqual(fbItemDetail.json.invoice?.id, mixedInvId);
    assert.equal(fbItemDetail.json.lines.some((line) => line.invoiceId === mixedInvId), false);

    // Manager viewing createdFoodItemId DOES see mixedInvId
    const mgrItemDetail = await apiReq(`/api/items/${createdFoodItemId}`, { headers: mgrAuth });
    assert.equal(mgrItemDetail.status, 200);
    assert.equal(mgrItemDetail.json.invoices.some((inv) => inv.id === mixedInvId), true);

    // 6. LIKE wildcard escaping prevents '%' or '_' from acting as wildcards
    const wildcardSearch = await apiReq("/api/items?search=%25", { headers: fbAuth });
    assert.equal(wildcardSearch.status, 200);
    assert.equal(wildcardSearch.json.length, 0);
  });

  test("Batch 3: Login rate limiting (429), audit logs coverage & immutability, and migration v4 -> v5", async () => {
    // 1. Dedicated strict rate-limiter server instance
    const rlPort = testPort + 50;
    const rlUrl = `http://127.0.0.1:${rlPort}`;
    const rlProc = await startServer({ AUTH_RATE_LIMIT_MAX: "3" }, rlPort, rlUrl);
    try {
      for (let i = 0; i < 3; i += 1) {
        const fail = await apiReq(
          "/api/auth/login",
          {
            method: "POST",
            body: JSON.stringify({ identifier: "digante_admin", password: "WrongPassword#1" })
          },
          rlUrl
        );
        assert.equal(fail.status, 401);
      }
      const blocked = await apiReq(
        "/api/auth/login",
        {
          method: "POST",
          body: JSON.stringify({ identifier: "digante_admin", password: "WrongPassword#1" })
        },
        rlUrl
      );
      assert.equal(blocked.status, 429);
      assert.ok(Number(blocked.headers.get("retry-after")) >= 1);
      assert.equal(blocked.json.code, "RATE_LIMITED");
    } finally {
      await stopServer(rlProc);
    }

    // 2. Audit logs capture auth, mutations, and 403 denials without leaking secrets
    const adminAuth = { Authorization: `Bearer ${adminToken}` };
    const auditRes = await apiReq("/api/audit-logs?limit=200", { headers: adminAuth });
    assert.equal(auditRes.status, 200);
    const logs = auditRes.json.logs;
    assert.ok(Array.isArray(logs) && logs.length >= 10);

    const opTypes = new Set(logs.map((l) => l.operationType));
    for (const expectedOp of [
      "AUTH_SETUP",
      "AUTH_LOGIN_SUCCESS",
      "AUTH_LOGIN_FAILURE",
      "USER_CREATE",
      "USER_UPDATE",
      "AUTHZ_DENIED",
      "INVOICE_CREATE",
      "PAYMENT_RECORD",
      "STOCK_ADJUSTMENT"
    ]) {
      assert.ok(opTypes.has(expectedOp), `Missing audit log operationType: ${expectedOp}`);
    }

    const serializedLogs = JSON.stringify(logs);
    assert.equal(serializedLogs.includes("AdminPassword#2026"), false);
    assert.equal(serializedLogs.includes("ManagerPassword#2026"), false);
    assert.equal(serializedLogs.includes("CategoryUser#2026"), false);
    assert.equal(serializedLogs.includes("password_hash"), false);

    // No write/delete HTTP endpoints exist for audit logs
    assert.equal(
      (await apiReq("/api/audit-logs", { method: "POST", headers: adminAuth, body: "{}" })).status,
      404
    );
    assert.equal(
      (await apiReq("/api/audit-logs", { method: "DELETE", headers: adminAuth })).status,
      404
    );

    // SQLite triggers reject UPDATE and DELETE directly on audit_logs
    const db = new DatabaseSync(testDbPath);
    const anyAuditId = logs[0].id;
    assert.throws(() => {
      db.prepare("UPDATE audit_logs SET status = 'tampered' WHERE id = ?").run(anyAuditId);
    }, /append-only/);
    assert.throws(() => {
      db.prepare("DELETE FROM audit_logs WHERE id = ?").run(anyAuditId);
    }, /append-only/);
    db.close();

    // 3. Migration v4 -> v5 promotes legacy usr_manager to admin, creates audit_logs + triggers, and supports rollback
    const v4DbPath = join(tempDir, "legacy-v4.db");
    const raw = new DatabaseSync(v4DbPath);
    raw.exec("PRAGMA journal_mode = WAL;");
    raw.exec("PRAGMA foreign_keys = ON;");
    const wrapper = createDbWrapper(raw);
    runMigrationsOn(wrapper, { maxVersion: 4, filePath: v4DbPath });
    wrapper
      .prepare(`
        INSERT INTO users (id, username, email, full_name, role, assigned_category, password_hash)
        VALUES ('usr_manager', 'legacy_mgr', 'leg@test.local', 'Legacy Manager', 'manager', NULL, 'hash')
      `)
      .run();

    runMigrationsOn(wrapper, { maxVersion: 5, filePath: v4DbPath });
    assert.ok(existsSync(`${v4DbPath}.pre-v5.bak`), "Expected .pre-v5.bak safety backup file");
    assert.equal(wrapper.prepare("SELECT role FROM users WHERE id = 'usr_manager'").get().role, "admin");
    assert.deepEqual(
      wrapper.prepare("SELECT version FROM schema_migrations ORDER BY version").all().map((r) => r.version),
      [1, 2, 3, 4, 5]
    );

    assert.equal(rollbackLastMigration(wrapper, 5), true);
    assert.deepEqual(
      wrapper.prepare("SELECT version FROM schema_migrations ORDER BY version").all().map((r) => r.version),
      [1, 2, 3, 4]
    );
    const v4Tables = wrapper.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name);
    assert.equal(v4Tables.includes("audit_logs"), false);
    wrapper.close();
  });

  test("Batch 3: Client offline sync queue scopes entries per user and halts cleanly on 401/403", async () => {
    const entryA1 = createScopedQueueEntry({
      ownerUserId: "usr_a",
      idempotencyKey: "k-a-1",
      type: "adjust_stock",
      method: "POST",
      path: "/items/ITM-001/adjustments",
      body: { quantityDelta: 1, reason: "Offline A1" },
      label: "Offline A1"
    });
    const entryA2 = createScopedQueueEntry({
      ownerUserId: "usr_a",
      idempotencyKey: "k-a-2",
      type: "adjust_stock",
      method: "POST",
      path: "/items/ITM-001/adjustments",
      body: { quantityDelta: 2, reason: "Offline A2" },
      label: "Offline A2"
    });

    // User B signing into the same device must never see or replay User A's queue
    assert.deepEqual(filterQueueForUser([entryA1, entryA2], "usr_b"), []);
    const sentPathsByB = [];
    const resB = await processScopedSyncQueue({
      queue: [entryA1, entryA2],
      activeUserId: "usr_b",
      generateIdempotencyKey: () => "gen-b",
      sendRequest: async (e) => sentPathsByB.push(e.path)
    });
    assert.equal(sentPathsByB.length, 0);
    assert.equal(resB.syncedCount, 0);

    // When User A's token expires mid-flush (401), flushing halts immediately & preserves remaining items
    let callCount = 0;
    const res401 = await processScopedSyncQueue({
      queue: [entryA1, entryA2],
      activeUserId: "usr_a",
      generateIdempotencyKey: () => "gen-a",
      sendRequest: async () => {
        callCount += 1;
        const err = new Error("Session expired");
        err.status = 401;
        throw err;
      }
    });
    assert.equal(callCount, 1);
    assert.equal(res401.sessionExpired, true);
    assert.equal(res401.remaining.length, 2);
    assert.match(res401.remaining[0].lastError, /Session expired/);

    // 403 response marks item authBlocked so it won't loop endlessly
    const res403 = await processScopedSyncQueue({
      queue: [entryA1],
      activeUserId: "usr_a",
      generateIdempotencyKey: () => "gen-a2",
      sendRequest: async () => {
        const err = new Error("Insufficient permissions");
        err.status = 403;
        throw err;
      }
    });
    assert.equal(res403.sessionExpired, false);
    assert.equal(res403.remaining.length, 1);
    assert.equal(res403.remaining[0].authBlocked, true);
  });

  test("Batch 3.1: Critical audit failure rolls back mutations, blocks false success, and preserves idempotency retry", async () => {
    const adminAuth = { Authorization: `Bearer ${adminToken}` };
    const mgrAuth = { Authorization: `Bearer ${managerToken}` };

    // 1. Service-level contract: recordStrict throws AuditPersistenceError; recordBestEffort logs & returns null
    const strictFailSvc = createAuditService({
      auditLogs: {
        record: async () => {
          throw new Error("Disk full");
        },
        list: async () => []
      }
    });
    await assert.rejects(
      () =>
        strictFailSvc.recordStrict({
          user: { id: "usr_admin", username: "admin", role: "admin" },
          operationType: "STOCK_ADJUSTMENT"
        }),
      AuditPersistenceError
    );
    const nullReturnSvc = createAuditService({
      auditLogs: {
        record: async () => null,
        list: async () => []
      }
    });
    await assert.rejects(
      () =>
        nullReturnSvc.recordStrict({
          user: { id: "usr_admin", username: "admin", role: "admin" },
          operationType: "PAYMENT_RECORD"
        }),
      AuditPersistenceError
    );
    assert.equal(
      await strictFailSvc.recordBestEffort({
        user: null,
        operationType: "AUTH_LOGIN_FAILURE",
        status: "failure"
      }),
      null
    );

    // 2. HTTP end-to-end rollback checks against real Express + SQLite
    const riyaLogin = await apiReq("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ identifier: "riya_cat", password: "CategoryUser#2026" })
    });
    assert.equal(riyaLogin.status, 200);
    const riyaAuth = { Authorization: `Bearer ${riyaLogin.json.token}` };

    const invDetailBefore = await apiReq(`/api/invoices/${multiLineInvoiceId}`, { headers: mgrAuth });
    assert.equal(invDetailBefore.status, 200);
    const itemsBefore = await apiReq("/api/items", { headers: mgrAuth });
    assert.equal(itemsBefore.status, 200);
    const targetItemBefore = await apiReq(`/api/items/${createdFoodItemId}`, { headers: mgrAuth });
    assert.equal(targetItemBefore.status, 200);
    const firstMoveId = targetItemBefore.json.movements[0].id;

    // Create a fresh unpaid invoice for payment rollback testing
    const unpaidInvRes = await apiReq("/api/invoices", {
      method: "POST",
      headers: mgrAuth,
      body: JSON.stringify({
        invoiceNumber: `INV-AUD-TEST-${Date.now()}`,
        invoiceDate: "2026-12-12",
        supplierId: createdSupplierId,
        purchaseMethod: "Cash",
        lines: [{ inventoryItemId: createdFoodItemId, invoicedQuantity: 1, unitPrice: 300 }],
        payments: []
      })
    });
    assert.equal(unpaidInvRes.status, 201);
    const unpaidInvId = unpaidInvRes.json.invoice.id;

    const triggerDb = new DatabaseSync(testDbPath);
    try {
      triggerDb.exec(`
        CREATE TRIGGER trg_test_block_critical_audit
        BEFORE INSERT ON audit_logs
        WHEN NEW.operation_type IN (
          'ITEM_CREATE',
          'ITEM_METADATA_UPDATE',
          'STOCK_ADJUSTMENT',
          'STOCK_TRANSFER',
          'MOVEMENT_REVERSAL',
          'INVOICE_CREATE',
          'INVOICE_UPDATE',
          'PAYMENT_RECORD',
          'USER_UPDATE'
        )
        BEGIN
          SELECT RAISE(ABORT, 'Simulated audit subsystem failure');
        END;
      `);

      // a) Stock creation fails & rolls back (with Idempotency-Key so retry can also be verified)
      const createRes = await apiReq("/api/items", {
        method: "POST",
        headers: { ...mgrAuth, "Idempotency-Key": "audit-rollback-create-1" },
        body: JSON.stringify({
          description: "Should Rollback Item",
          category: "Food & Beverage",
          subcategory: "Grains & Pulses",
          quantity: 12,
          unit: "kg",
          location: "Main Warehouse",
          enteredAt: "2026-12-12"
        })
      });
      assert.equal(createRes.status, 500);
      assert.equal(createRes.json.code, "AUDIT_PERSISTENCE_FAILED");

      // b) Stock adjustment fails & rolls back
      const adjRes = await apiReq(`/api/items/${createdFoodItemId}/adjustments`, {
        method: "POST",
        headers: { ...mgrAuth, "Idempotency-Key": "audit-rollback-adj-1" },
        body: JSON.stringify({ quantityDelta: 9, reason: "Audit fail rollback check" })
      });
      assert.equal(adjRes.status, 500);
      assert.equal(adjRes.json.code, "AUDIT_PERSISTENCE_FAILED");

      // c) Stock transfer fails & rolls back both sides
      const trfRes = await apiReq(`/api/items/${createdFoodItemId}/transfer`, {
        method: "POST",
        headers: mgrAuth,
        body: JSON.stringify({ destinationLocation: "Cold Storage", quantity: 1, reason: "Transfer rollback" })
      });
      assert.equal(trfRes.status, 500);
      assert.equal(trfRes.json.code, "AUDIT_PERSISTENCE_FAILED");

      // d) Movement reversal fails & rolls back
      const revRes = await apiReq(`/api/movements/${firstMoveId}/reverse`, {
        method: "POST",
        headers: mgrAuth,
        body: JSON.stringify({ reason: "Reversal rollback" })
      });
      assert.equal(revRes.status, 500);
      assert.equal(revRes.json.code, "AUDIT_PERSISTENCE_FAILED");

      // e) Invoice create fails & rolls back
      const invCreateRes = await apiReq("/api/invoices", {
        method: "POST",
        headers: mgrAuth,
        body: JSON.stringify({
          invoiceNumber: `INV-FAIL-${Date.now()}`,
          invoiceDate: "2026-12-12",
          supplierId: createdSupplierId,
          purchaseMethod: "Cash",
          receiveIntoStock: true,
          lines: [{ inventoryItemId: createdFoodItemId, invoicedQuantity: 3, unitPrice: 100 }],
          payments: []
        })
      });
      assert.equal(invCreateRes.status, 500);
      assert.equal(invCreateRes.json.code, "AUDIT_PERSISTENCE_FAILED");

      // f) Invoice update fails & rolls back
      const invUpdateRes = await apiReq(`/api/invoices/${unpaidInvId}`, {
        method: "PATCH",
        headers: mgrAuth,
        body: JSON.stringify({ notes: "MUST_NOT_COMMIT" })
      });
      assert.equal(invUpdateRes.status, 500);
      assert.equal(invUpdateRes.json.code, "AUDIT_PERSISTENCE_FAILED");

      // g) Payment fails & rolls back
      const payRes = await apiReq(`/api/invoices/${unpaidInvId}/payments`, {
        method: "POST",
        headers: mgrAuth,
        body: JSON.stringify({
          paymentDate: "2026-12-12",
          paymentMethod: "UPI",
          paymentSource: "Bank",
          amount: 150,
          transactionReference: "FAIL-TX-1"
        })
      });
      assert.equal(payRes.status, 500);
      assert.equal(payRes.json.code, "AUDIT_PERSISTENCE_FAILED");

      // h) User role/category/status update fails & rolls back (including session revocation!)
      const userPatchRes = await apiReq(`/api/users/${categoryUserId}`, {
        method: "PATCH",
        headers: adminAuth,
        body: JSON.stringify({ role: "manager", isActive: false })
      });
      assert.equal(userPatchRes.status, 500);
      assert.equal(userPatchRes.json.code, "AUDIT_PERSISTENCE_FAILED");

      // Verify ZERO rolled-back state mutated
      const itemsAfter = await apiReq("/api/items", { headers: mgrAuth });
      assert.equal(itemsAfter.json.some((i) => i.description === "Should Rollback Item"), false);

      const targetItemAfter = await apiReq(`/api/items/${createdFoodItemId}`, { headers: mgrAuth });
      assert.equal(targetItemAfter.json.item.quantity, targetItemBefore.json.item.quantity);
      assert.equal(targetItemAfter.json.movements.length, targetItemBefore.json.movements.length);

      const unpaidAfter = await apiReq(`/api/invoices/${unpaidInvId}`, { headers: mgrAuth });
      assert.equal(unpaidAfter.json.invoice.notes, null);
      assert.equal(unpaidAfter.json.invoice.status, "pending");
      assert.equal(unpaidAfter.json.payments.length, 0);

      // Riya's role, category, active flag, and existing session remain intact
      const riyaMe = await apiReq("/api/auth/me", { headers: riyaAuth });
      assert.equal(riyaMe.status, 200);
      assert.equal(riyaMe.json.user.role, "category_user");
      assert.equal(riyaMe.json.user.assignedCategory, "Food & Beverage");
      assert.equal(riyaMe.json.user.isActive, true);
    } finally {
      triggerDb.exec("DROP TRIGGER IF EXISTS trg_test_block_critical_audit;");
      triggerDb.close();
    }

    // Retrying the previously failed Idempotency-Key after audit recovery succeeds cleanly & persists audit log
    const retryCreate = await apiReq("/api/items", {
      method: "POST",
      headers: { ...mgrAuth, "Idempotency-Key": "audit-rollback-create-1" },
      body: JSON.stringify({
        description: "Should Rollback Item",
        category: "Food & Beverage",
        subcategory: "Grains & Pulses",
        quantity: 12,
        unit: "kg",
        location: "Main Warehouse",
        enteredAt: "2026-12-12"
      })
    });
    assert.equal(retryCreate.status, 201);
    const retryAudit = await apiReq(`/api/audit-logs?entityId=${encodeURIComponent(retryCreate.json.id)}`, {
      headers: adminAuth
    });
    assert.equal(retryAudit.status, 200);
    assert.ok(retryAudit.json.logs.some((l) => l.operationType === "ITEM_CREATE"));
  });

  test("Batch 3.1: Rate-limiter bounded config defaults and pluggable store abstraction", async () => {
    const fallback = { default: 10, min: 1, max: 500 };
    assert.equal(parseBoundedPositiveInt(undefined, fallback), 10);
    assert.equal(parseBoundedPositiveInt("abc", fallback), 10);
    assert.equal(parseBoundedPositiveInt("0", fallback), 10);
    assert.equal(parseBoundedPositiveInt("-25", fallback), 10);
    assert.equal(parseBoundedPositiveInt("Infinity", fallback), 10);
    assert.equal(parseBoundedPositiveInt("NaN", fallback), 10);
    assert.equal(parseBoundedPositiveInt("999999", fallback), 500);
    assert.equal(parseBoundedPositiveInt("7.9", fallback), 7);

    const parsed = parseRateLimitConfig({
      AUTH_RATE_LIMIT_WINDOW_MS: "-100",
      AUTH_RATE_LIMIT_MAX: "not-a-number",
      API_RATE_LIMIT_MAX: "9999999",
      AI_RATE_LIMIT_MAX: "0"
    });
    assert.equal(parsed.authWindowMs, 900_000);
    assert.equal(parsed.authMax, 10);
    assert.equal(parsed.apiMax, 10_000);
    assert.equal(parsed.aiMax, 20);

    // Custom async shared-store implementation works seamlessly with createRateLimiter
    const counts = new Map();
    const customAsyncStore = {
      async consume(key, { max }) {
        const next = (counts.get(key) || 0) + 1;
        counts.set(key, next);
        if (next > max) {
          return { allowed: false, remaining: 0, retryAfterSeconds: 12 };
        }
        return { allowed: true, remaining: max - next, retryAfterSeconds: 0 };
      },
      async reset(key) {
        counts.delete(key);
      }
    };

    const limiter = createRateLimiter({ windowMs: 60_000, max: 2, store: customAsyncStore });
    assert.deepEqual(await limiter.check("ip:1.2.3.4"), { remaining: 1 });
    assert.deepEqual(await limiter.check("ip:1.2.3.4"), { remaining: 0 });
    await assert.rejects(() => limiter.check("ip:1.2.3.4", "Custom limit"), RateLimitError);
    await limiter.reset("ip:1.2.3.4");
    assert.deepEqual(await limiter.check("ip:1.2.3.4"), { remaining: 1 });

    // Default InMemoryRateLimiterStore enforces sliding limits and reset cleanly
    const memLimiter = createRateLimiter({ windowMs: 60_000, max: 1, store: new InMemoryRateLimiterStore() });
    await memLimiter.check("k1");
    await assert.rejects(() => memLimiter.check("k1"), RateLimitError);
    await memLimiter.reset("k1");
    await memLimiter.check("k1");
  });

  test("Batch 3.1: Android production security flags and HTTPS server URL enforcement", () => {
    const capacitorCfg = JSON.parse(
      readFileSync(resolve(repoRoot, "mobile/capacitor.config.json"), "utf8")
    );
    assert.equal(capacitorCfg.server.androidScheme, "https");
    assert.equal(capacitorCfg.server.cleartext, false);

    const manifestXml = readFileSync(
      resolve(repoRoot, "mobile/android/app/src/main/AndroidManifest.xml"),
      "utf8"
    );
    assert.match(manifestXml, /android:allowBackup="false"/);
    assert.doesNotMatch(manifestXml, /android:allowBackup="true"/);

    // Runtime HTTPS policy checks
    assert.equal(
      isHttpsRequiredForConnection({ isNative: true, isDebugBuild: false, pageProtocol: "https:", pageHostname: "localhost" }),
      true
    );
    assert.equal(
      isHttpsRequiredForConnection({ isNative: false, pageProtocol: "https:", pageHostname: "stockwise.example.com" }),
      true
    );
    assert.equal(
      isHttpsRequiredForConnection({ isNative: false, pageProtocol: "http:", pageHostname: "localhost" }),
      false
    );

    // Android native & HTTPS production reject cleartext HTTP URLs
    assert.throws(
      () => normalizeServerUrl("http://localhost:3000", { isNative: true, pageProtocol: "https:", pageHostname: "localhost" }),
      /HTTPS/
    );
    assert.throws(
      () => normalizeServerUrl("http://api.example.com", { isNative: false, pageProtocol: "https:", pageHostname: "app.example.com" }),
      /HTTPS/
    );
    assert.equal(
      normalizeServerUrl("https://api.digante.example.com/", { isNative: true, pageProtocol: "https:", pageHostname: "localhost" }),
      "https://api.digante.example.com"
    );

    // Local HTTP browser dev remains usable without hardcoded URLs
    assert.equal(
      normalizeServerUrl("", { isNative: false, pageProtocol: "http:", pageHostname: "localhost" }),
      ""
    );
    assert.equal(
      normalizeServerUrl("http://localhost:3000/", { isNative: false, pageProtocol: "http:", pageHostname: "localhost" }),
      "http://localhost:3000"
    );
    // Remote non-loopback HTTP still rejected even in local dev
    assert.throws(
      () => normalizeServerUrl("http://192.168.1.50:3000", { isNative: false, pageProtocol: "http:", pageHostname: "localhost" }),
      /Production and hosted web configurations require an HTTPS backend URL/
    );

    // Initial URL resolver clears insecure saved HTTP URL when running on Android or HTTPS web
    const resolvedNative = resolveInitialServerUrl({
      savedUrl: "http://localhost:3000",
      envUrl: "",
      runtimeContext: { isNative: true, isDebugBuild: false, pageProtocol: "https:", pageHostname: "localhost" }
    });
    assert.equal(resolvedNative.apiBaseUrl, "");
    assert.equal(resolvedNative.clearedInvalidSavedUrl, true);

    // Android Debug APK: permits HTTP LAN IPv4 or loopback
    assert.equal(
      isHttpsRequiredForConnection({ isNative: true, isDebugBuild: true, pageProtocol: "https:", pageHostname: "localhost" }),
      false
    );
    assert.equal(
      normalizeServerUrl("http://192.168.1.50:3000/", { isNative: true, isDebugBuild: true }),
      "http://192.168.1.50:3000"
    );
    assert.equal(
      normalizeServerUrl("http://10.0.2.2:3000", { isNative: true, isDebugBuild: true }),
      "http://10.0.2.2:3000"
    );

    // Android Release APK: rejects HTTP LAN and requires HTTPS
    assert.throws(
      () => normalizeServerUrl("http://192.168.1.50:3000", { isNative: true, isDebugBuild: false }),
      /HTTPS/
    );
    assert.equal(
      normalizeServerUrl("https://api.resort.local", { isNative: true, isDebugBuild: false }),
      "https://api.resort.local"
    );
  });
});

