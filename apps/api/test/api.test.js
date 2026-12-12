import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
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
import { createSqliteRepositories } from "../src/repositories/sqlite/createSqliteRepositories.js";
import { MOVEMENT_TYPES, createStockMovementService } from "../src/services/stockMovementService.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "../../..");
const serverEntry = resolve(repoRoot, "apps/api/src/server.js");

const tempDir = mkdtempSync(join(tmpdir(), "stockwise-test-"));
const testDbPath = join(tempDir, "stockwise-test.db");
const testPort = 3400 + Math.floor(Math.random() * 400);
const baseUrl = `http://127.0.0.1:${testPort}`;

let serverProc = null;

async function startServer() {
  const child = spawn("node", [serverEntry], {
    cwd: repoRoot,
    env: {
      ...process.env,
      PORT: String(testPort),
      DB_PATH: testDbPath,
      GEMINI_API_KEY: "",
      DEFAULT_MANAGER_PASSWORD: "",
      DEFAULT_USER_PASSWORD: ""
    },
    stdio: ["ignore", "pipe", "pipe"]
  });

  for (let i = 0; i < 40; i += 1) {
    try {
      const res = await fetch(`${baseUrl}/health`);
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

async function apiReq(path, opts = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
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
  return { status: res.status, json, text };
}

describe("Stockwise Data Model, Migration & API Integration Suite", () => {
  let managerToken = "";
  let categoryUserToken = "";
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
      [1, 2, 3]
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
      "stock_movements"
    ]) {
      assert.ok(tables.includes(requiredTable), `Missing table: ${requiredTable}`);
    }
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

  test("Transaction rollback guarantees atomicity if stock movement creation fails mid-transaction", () => {
    const rollbackDbPath = join(tempDir, "rollback-test.db");
    const raw = new DatabaseSync(rollbackDbPath);
    raw.exec("PRAGMA foreign_keys = ON;");
    const wrapper = createDbWrapper(raw);
    runMigrationsOn(wrapper, { filePath: rollbackDbPath });
    seedInitialDataOn(wrapper);

    const repos = createSqliteRepositories(wrapper);
    const stockSvc = createStockMovementService(repos);

    const beforeItem = repos.inventory.findById("ITM-001");
    const beforeCount = repos.stockMovements.listByItemId("ITM-001").length;

    assert.throws(() => {
      repos.transactionManager.runInTransaction(() => {
        stockSvc.recordMovement({
          inventoryItemId: "ITM-001",
          movementType: MOVEMENT_TYPES.ADJUSTMENT_IN,
          quantity: 7,
          reason: "Atomic rollback test",
          createdBy: "usr_manager"
        });
        throw new Error("Simulated mid-transaction failure");
      });
    }, /Simulated mid-transaction failure/);

    const afterItem = repos.inventory.findById("ITM-001");
    const afterCount = repos.stockMovements.listByItemId("ITM-001").length;
    assert.equal(afterItem.quantity, beforeItem.quantity);
    assert.equal(afterCount, beforeCount);
    wrapper.close();
  });

  test("First-run manager setup and session authentication flow", async () => {
    const unauth = await apiReq("/api/items");
    assert.equal(unauth.status, 401);

    const status = await apiReq("/api/auth/status");
    assert.equal(status.status, 200);
    assert.equal(status.json.setupRequired, true);

    const setup = await apiReq("/api/auth/setup", {
      method: "POST",
      body: JSON.stringify({
        username: "anirban_mgr",
        email: "anirban@test.local",
        fullName: "Anirban Mukherjee",
        password: "ManagerPassword#2026"
      })
    });
    assert.equal(setup.status, 201);
    assert.equal(setup.json.user.role, "manager");
    managerToken = setup.json.token;

    const repeatSetup = await apiReq("/api/auth/setup", {
      method: "POST",
      body: JSON.stringify({
        username: "other_mgr",
        email: "other@test.local",
        fullName: "Other",
        password: "ManagerPassword#2026"
      })
    });
    assert.equal(repeatSetup.status, 409);

    const badLogin = await apiReq("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ identifier: "anirban_mgr", password: "wrong-password" })
    });
    assert.equal(badLogin.status, 401);

    const createCatUser = await apiReq("/api/users", {
      method: "POST",
      headers: { Authorization: `Bearer ${managerToken}` },
      body: JSON.stringify({
        username: "riya_cat",
        email: "riya@test.local",
        fullName: "Riya Gardener",
        role: "category_user",
        assignedCategory: "Food & Beverage",
        password: "CategoryUser#2026"
      })
    });
    assert.equal(createCatUser.status, 201);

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

    // Supplier CRUD & duplicate conflict
    const createSup = await apiReq("/api/suppliers", {
      method: "POST",
      headers: catAuth,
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
      headers: catAuth,
      body: JSON.stringify({ name: "  eastern agro distributors " })
    });
    assert.equal(dupSup.status, 409);

    const updateSup = await apiReq(`/api/suppliers/${createdSupplierId}`, {
      method: "PUT",
      headers: catAuth,
      body: JSON.stringify({ phone: "+91-9830000002" })
    });
    assert.equal(updateSup.status, 200);
    assert.equal(updateSup.json.phone, "+91-9830000002");

    // Create multi-line invoice referencing both createdFoodItemId and secondFoodItemId
    const multiInvNumber = `INV-MULTI-${Date.now()}`;
    const createInv = await apiReq("/api/invoices", {
      method: "POST",
      headers: catAuth,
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
      headers: catAuth,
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
      headers: catAuth,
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
    assert.equal(renameItem.status, 200);
    assert.equal(renameItem.json.description, "Basmati Rice Renamed v2");
    assert.equal(renameItem.json.unit, "sack");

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
});
