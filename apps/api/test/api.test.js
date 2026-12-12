import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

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

describe("Stockwise API Integration Suite", () => {
  let managerToken = "";
  let categoryUserToken = "";
  let createdFoodItemId = "";
  let createdMaintItemId = "";
  const testInvoiceNumber = `INV-TEST-${Date.now()}`;

  before(async () => {
    serverProc = await startServer();
  });

  after(async () => {
    await stopServer(serverProc);
    rmSync(tempDir, { recursive: true, force: true });
  });

  test("SQLite initializes schema migrations, WAL mode, and seeded data", async () => {
    const health = await apiReq("/health");
    assert.equal(health.status, 200);
    assert.deepEqual(health.json, { ok: true, database: "sqlite" });

    const db = new DatabaseSync(testDbPath);
    const journal = db.prepare("PRAGMA journal_mode").get();
    assert.equal(journal.journal_mode, "wal");
    const migrations = db.prepare("SELECT version FROM schema_migrations ORDER BY version").all();
    assert.deepEqual(
      migrations.map((m) => m.version),
      [1, 2]
    );
    const count = db.prepare("SELECT COUNT(*) AS count FROM inventory_items").get().count;
    assert.equal(count, 7);
    db.close();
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
    assert.equal(created.json.createdBy, "usr_".concat(created.json.createdBy.slice(4)));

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
    assert.equal(detail.json.item.quantity, 8);
    assert.equal(detail.json.invoice.invoiceNumber, testInvoiceNumber);
    assert.equal(detail.json.payments.length, 2);
    assert.equal(detail.json.movements.length, 3);

    const subs = await apiReq("/api/subcategories", { headers: catAuth });
    assert.equal(subs.status, 200);
    assert.ok(subs.json["Food & Beverage"].includes("Organic Millets"));

    const logout = await apiReq("/api/auth/logout", { method: "POST", headers: catAuth });
    assert.equal(logout.status, 200);
    const afterLogout = await apiReq("/api/auth/me", { headers: catAuth });
    assert.equal(afterLogout.status, 401);
  });
});
