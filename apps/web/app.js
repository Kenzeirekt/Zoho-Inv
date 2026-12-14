import {
  LEGACY_UNSCOPED_STORAGE_KEYS,
  createScopedQueueEntry,
  filterQueueForUser,
  getCachedItemsStorageKey,
  getCachedSubcategoriesStorageKey,
  getSyncQueueStorageKey,
  processScopedSyncQueue
} from "./syncQueueUtils.js";
import {
  isHttpsRequiredForConnection,
  isLocalhostUrl,
  normalizeServerUrl,
  resolveInitialServerUrl
} from "./serverUrlUtils.js";

const DEFAULT_SUBCATEGORIES = {
  "Food & Beverage": ["Grains & Pulses", "Oils", "Sweeteners", "Beverages", "Cereal", "Spices", "Dairy & Bakery", "Snacks"],
  "Garden Supplies": ["Fertilizers & Soil", "Seeds & Bulbs", "Tools & Equipment", "Pest Control", "Pots & Planters"],
  "Housekeeping": ["Cleaning Agents", "Paper & Disposables", "Linens & Towels", "Waste Management"],
  "Maintenance": ["Electrical", "Plumbing", "Hardware & Tools", "Paints & Solvents"]
};

const STORAGE_KEYS = {
  apiBase: "stockwise-api-base"
};

const todayDate = () => new Date().toISOString().split("T")[0];
const round2 = (value) => Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;

const getDefaultDraft = (category = "Food & Beverage") => ({
  entered: todayDate(),
  description: "",
  quantity: 10,
  unit: "kg",
  location: "Main Warehouse",
  pack: "",
  numberOfUnits: 1,
  packageTypeId: "",
  notes: "",
  category
});

const state = {
  authChecked: false,
  setupRequired: false,
  authToken: null,
  user: null,
  usersList: [],
  categories: [],
  packageTypes: [],
  selectedItemIds: [],
  batchQueue: [],
  page: "dashboard",
  items: [],
  selectedItem: null,
  selectedDetail: null,
  reconcileDraft: null,
  payments: [],
  batchInvoiceDraft: null,
  batchPayments: [],
  queueTab: "items",
  invoiceIntakes: [],
  invoiceBillImage: null,
  selectedInvoiceIntake: null,
  invoiceIntakeDraft: null,
  invoiceIntakePayments: [],
  searchQuery: "",
  statusFilter: "all",
  subcategories: JSON.parse(JSON.stringify(DEFAULT_SUBCATEGORIES)),
  intakeCategory: "Food & Beverage",
  intakeSubcategory: "Grains & Pulses",
  intakeImage: null,
  intakeDraft: getDefaultDraft(),
  showSubcatCreator: false,
  apiBaseUrl: "",
  syncQueue: [],
  syncing: false,
  connectionTestResult: null,
  recording: {
    active: false,
    target: null,
    timer: 0,
    intervalId: null,
    recorder: null,
    chunks: []
  },
  aiAnalyzing: false
};

const app = document.querySelector("#app");
const esc = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;"
  })[char]);

const money = (value) =>
  `₹ ${Number(value || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const safeFetch = (typeof window !== "undefined" && window.fetch ? window.fetch : fetch).bind(window);

const isCapacitorNative = () =>
  Boolean(
    typeof window !== "undefined" &&
    (window.Capacitor?.isNativePlatform?.() ||
      window.Capacitor?.platform === "android" ||
      window.Capacitor?.platform === "ios" ||
      window.location.protocol === "capacitor:")
  );

const getWebRuntimeContext = () => {
  let isDebug = false;
  try {
    if (typeof window !== "undefined" && window.StockwiseAndroidBuild?.isDebugBuild) {
      isDebug = Boolean(window.StockwiseAndroidBuild.isDebugBuild());
    }
  } catch (_) {}
  return {
    isNative: isCapacitorNative(),
    isDebugBuild: isDebug,
    pageProtocol: typeof window !== "undefined" ? window.location.protocol : "https:",
    pageHostname: typeof window !== "undefined" ? window.location.hostname : ""
  };
};

const isHostedRemoteWeb = () =>
  typeof window !== "undefined" &&
  !isCapacitorNative() &&
  window.location.protocol === "https:" &&
  !["localhost", "127.0.0.1"].includes(window.location.hostname);

function resolveInitialApiBaseUrl() {
  let saved = "";
  try {
    saved = (typeof localStorage !== "undefined" && localStorage.getItem(STORAGE_KEYS.apiBase)) || "";
  } catch (_) {}

  const envBase = (typeof import.meta !== "undefined" && import.meta.env?.VITE_STOCKWISE_API_BASE) || "";
  const runtimeContext = getWebRuntimeContext();
  // On native installs, the API URL compiled into the APK is authoritative.
  // This prevents stale per-device settings from sending an updated APK to an old server.
  const resolved = resolveInitialServerUrl({
    savedUrl: runtimeContext.isNative ? "" : saved,
    envUrl: envBase || (runtimeContext.isNative ? saved : ""),
    runtimeContext
  });

  if (resolved.clearedInvalidSavedUrl) {
    try {
      localStorage.removeItem(STORAGE_KEYS.apiBase);
    } catch (_) {}
  }
  return resolved.apiBaseUrl;
}

state.apiBaseUrl = resolveInitialApiBaseUrl();

function readJsonStorage(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (raw) return JSON.parse(raw);
  } catch (_) {}
  return JSON.parse(JSON.stringify(fallback));
}

function writeJsonStorage(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (err) {
    console.warn("Storage write warning:", err);
  }
}

function purgeLegacyUnscopedStorage() {
  try {
    for (const key of LEGACY_UNSCOPED_STORAGE_KEYS) {
      localStorage.removeItem(key);
    }
  } catch (_) {}
}

function loadSyncQueue() {
  purgeLegacyUnscopedStorage();
  const key = getSyncQueueStorageKey(state.user?.id);
  if (!key) {
    state.syncQueue = [];
    return;
  }
  state.syncQueue = filterQueueForUser(readJsonStorage(key, []), state.user.id);
}

function saveSyncQueue(targetUserId = state.user?.id, entries = state.syncQueue) {
  const key = getSyncQueueStorageKey(targetUserId);
  if (!key) return;
  writeJsonStorage(key, filterQueueForUser(entries, targetUserId));
}

function clearUserSessionState({ clearOfflineCaches = false } = {}) {
  const prevUserId = state.user?.id;
  state.authToken = null;
  state.user = null;
  state.items = [];
  state.usersList = [];
  state.categories = [];
  state.selectedItem = null;
  state.selectedDetail = null;
  state.reconcileDraft = null;
  state.payments = [];
  state.syncQueue = [];
  state.subcategories = JSON.parse(JSON.stringify(DEFAULT_SUBCATEGORIES));
  state.page = "dashboard";
  if (clearOfflineCaches && prevUserId) {
    try {
      localStorage.removeItem(getCachedItemsStorageKey(prevUserId));
      localStorage.removeItem(getCachedSubcategoriesStorageKey(prevUserId));
    } catch (_) {}
  }
}

function isAdminUser(user = state.user) {
  return Boolean(user && user.role === "admin");
}

function hasBusinessWideAccess(user = state.user) {
  return Boolean(user && (user.role === "admin" || user.role === "manager"));
}

function normalizeApiBase(url) {
  return normalizeServerUrl(url, getWebRuntimeContext());
}

function getApiRoot() {
  const base = (state.apiBaseUrl || "").trim().replace(/\/+$/, "");
  return `${base}/api`;
}

function getHealthUrl() {
  const base = (state.apiBaseUrl || "").trim().replace(/\/+$/, "");
  return `${base}/health`;
}

function visibleItems() {
  if (!state.user) return [];
  if (hasBusinessWideAccess()) return state.items;
  return state.items.filter((item) => item.category === state.user.assignedCategory);
}

function renderItemThumbnail(item) {
  if (item.image && (/^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(item.image) || /^https:\/\//i.test(item.image))) {
    return `<div class="item-thumb" style="overflow:hidden;padding:0;background:#e2e8f0"><img src="${esc(item.image)}" alt="${esc(item.description || "Product")}" referrerpolicy="no-referrer" style="width:100%;height:100%;object-fit:cover;border-radius:10px" /></div>`;
  }
  const defaultEmoji = {
    "Grains & Pulses": "🌾",
    Oils: "🫗",
    Sweeteners: "🧂",
    Beverages: "🍵",
    Cereal: "🌰",
    Spices: "🟠",
    "Dairy & Bakery": "🥛",
    Snacks: "🍿"
  }[item.subcategory] || "📦";
  return `<div class="item-thumb">${defaultEmoji}</div>`;
}

function createIdempotencyKey() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function api(path, options = {}) {
  const { idempotencyKey, ...fetchOptions } = options;
  const headers = {
    "Content-Type": "application/json",
    ...(fetchOptions.headers || {})
  };
  if (state.authToken && !headers.Authorization) {
    headers.Authorization = `Bearer ${state.authToken}`;
  }
  if (idempotencyKey && !headers["Idempotency-Key"]) {
    headers["Idempotency-Key"] = idempotencyKey;
  }

  const base = (state.apiBaseUrl || "").trim().replace(/\/+$/, "");
  if (isCapacitorNative() && !base) {
    throw new Error("Configure your Stockwise Server URL in Server & Sync before connecting.");
  }

  let response;
  try {
    response = await safeFetch(`${getApiRoot()}${path}`, {
      ...fetchOptions,
      headers
    });
  } catch (networkErr) {
    const err = new Error("Unable to reach server. Check network or Server URL.");
    err.isNetworkError = true;
    throw err;
  }

  const contentType = (response.headers.get("content-type") || "").toLowerCase();
  if (!contentType.includes("application/json")) {
    const err = new Error("Unexpected server response (non-JSON). Verify Server URL.");
    err.isNetworkError = true;
    throw err;
  }

  const payload = await response.json();
  if (!response.ok) {
    const err = new Error(payload?.error || `Request failed (${response.status})`);
    err.status = response.status;
    err.code = payload?.code;
    if (response.status === 401 && path !== "/auth/login" && path !== "/auth/setup" && !state.syncing) {
      clearUserSessionState();
      render();
    }
    throw err;
  }
  return payload;
}

function queueOfflineMutation({ type, method, path, body, label, idempotencyKey = null }) {
  if (!state.user?.id) {
    throw new Error("Sign in before queueing offline changes.");
  }
  state.syncQueue.push(
    createScopedQueueEntry({
      ownerUserId: state.user.id,
      idempotencyKey: idempotencyKey || createIdempotencyKey(),
      type,
      method,
      path,
      body,
      label
    })
  );
  saveSyncQueue();
}

async function flushSyncQueue() {
  const activeUserId = state.user?.id;
  if (state.syncing || !state.authToken || !activeUserId || state.syncQueue.length === 0) return;
  state.syncing = true;
  render();

  const { syncedCount, remaining, sessionExpired } = await processScopedSyncQueue({
    queue: state.syncQueue,
    activeUserId,
    generateIdempotencyKey: createIdempotencyKey,
    sendRequest: (entry) =>
      api(entry.path, {
        method: entry.method,
        body: JSON.stringify(entry.body),
        idempotencyKey: entry.idempotencyKey
      })
  });

  saveSyncQueue(activeUserId, remaining);
  state.syncing = false;

  if (sessionExpired) {
    clearUserSessionState();
    render();
    showToast("Session expired. Sign in again as the same user to finish syncing.");
    return;
  }

  state.syncQueue = remaining;
  if (syncedCount > 0) {
    await refreshAppData().catch(() => {});
    showToast(`Synced ${syncedCount} offline action${syncedCount > 1 ? "s" : ""}`);
  } else if (remaining.some((r) => r.lastError)) {
    showToast("Some queued changes need attention in Sync Queue");
  }
  render();
}

async function refreshAppData() {
  if (!state.authToken || !state.user?.id) return;
  const userId = state.user.id;
  const cachedItemsKey = getCachedItemsStorageKey(userId);
  const cachedSubKey = getCachedSubcategoriesStorageKey(userId);
  try {
    const [items, subs, categories, packageTypes, invoiceIntakes] = await Promise.all([
      api("/items"), api("/subcategories").catch(() => null), api("/categories").catch(() => null), api("/package-types").catch(() => []), api("/invoice-intakes").catch(() => [])
    ]);
    state.items = items;
    state.invoiceIntakes = Array.isArray(invoiceIntakes) ? invoiceIntakes : [];
    if (cachedItemsKey) writeJsonStorage(cachedItemsKey, items);
    if (subs) {
      state.subcategories = subs;
      if (cachedSubKey) writeJsonStorage(cachedSubKey, subs);
    }
    if (categories) state.categories = categories;
    state.packageTypes = Array.isArray(packageTypes) ? packageTypes : [];
    if (isAdminUser()) {
      state.usersList = await api("/users").catch(() => []);
    } else {
      state.usersList = [];
    }
  } catch (err) {
    if (err.isNetworkError) {
      state.items = cachedItemsKey ? readJsonStorage(cachedItemsKey, state.items) : state.items;
      state.subcategories = cachedSubKey
        ? readJsonStorage(cachedSubKey, state.subcategories)
        : state.subcategories;
      showToast("Offline mode: showing cached inventory");
    } else {
      throw err;
    }
  }
  if (state.user?.role === "category_user" && state.user.assignedCategory) {
    state.intakeCategory = state.user.assignedCategory;
  }
  const activeSubs = state.subcategories[state.intakeCategory] || [];
  if (!activeSubs.includes(state.intakeSubcategory)) {
    state.intakeSubcategory = activeSubs[0] || "";
  }
}

function showError(error) {
  showToast(error?.message || "Something went wrong");
}

function syncIntakeDraftFromDom() {
  if (state.page !== "intake") return;
  const dateEl = document.querySelector("#intake-date");
  const descEl = document.querySelector("#intake-desc");
  const qtyEl = document.querySelector("#intake-qty-input");
  const unitEl = document.querySelector("#intake-unit");
  const locEl = document.querySelector("#intake-location");
  const unitsEl = document.querySelector("#intake-number-units");
  const packageTypeEl = document.querySelector("#intake-package-type");
  const notesEl = document.querySelector("#intake-notes");
  const subEl = document.querySelector("#intake-subcategory-select");

  if (dateEl) state.intakeDraft.entered = dateEl.value;
  if (descEl) state.intakeDraft.description = descEl.value;
  if (qtyEl) state.intakeDraft.quantity = qtyEl.value;
  if (unitEl) state.intakeDraft.unit = unitEl.value;
  if (locEl) state.intakeDraft.location = locEl.value;
  if (unitsEl) state.intakeDraft.numberOfUnits = unitsEl.value;
  if (packageTypeEl) state.intakeDraft.packageTypeId = packageTypeEl.value;
  if (notesEl) state.intakeDraft.notes = notesEl.value;
  if (subEl && subEl.value) state.intakeSubcategory = subEl.value;
}

function computeReconcileTotals() {
  const d = state.reconcileDraft;
  if (!d) return { subtotal: 0, total: 0, paid: 0, outstanding: 0 };
  const subtotal = round2(d.subtotal);
  const discount = round2(d.discount);
  const tax = round2(d.taxAmount);
  const other = round2(d.otherCharges);
  const total = round2(Math.max(0, subtotal - discount + tax + other));
  const paid = round2(state.payments.reduce((sum, p) => sum + Number(p.amount || 0), 0));
  const outstanding = round2(total - paid);
  return { subtotal, total, paid, outstanding };
}

function updateReconcileSummaryDom() {
  const { total, paid, outstanding } = computeReconcileTotals();
  const totalEl = document.querySelector("#rec-summary-total");
  const paidEl = document.querySelector("#rec-summary-paid");
  const outEl = document.querySelector("#rec-summary-outstanding");
  const varEl = document.querySelector("#rec-qty-variance");

  if (totalEl) totalEl.textContent = money(total);
  if (paidEl) paidEl.textContent = money(paid);
  if (outEl) {
    outEl.textContent = money(outstanding);
    outEl.style.color = outstanding < -0.01 ? "var(--danger)" : "";
  }
  if (varEl && state.selectedItem && state.reconcileDraft) {
    const diff = round2(Number(state.reconcileDraft.verifiedQuantity || 0) - Number(state.selectedItem.quantity || 0));
    varEl.textContent =
      Math.abs(diff) > 0.0001
        ? `Variance vs recorded (${state.selectedItem.quantity} ${state.selectedItem.unit}): ${diff > 0 ? "+" : ""}${diff} ${state.selectedItem.unit} (logged automatically on save)`
        : "Matches recorded intake quantity";
  }
}

function render() {
  const pendingCount = visibleItems().filter((item) => item.status === "pending").length;

  app.innerHTML = `
    ${renderMobileShell(pendingCount)}
    <div class="toast" id="toast"></div>
  `;

  bindEvents();
}

function renderMobileShell(pendingCount) {
  if (!state.authChecked) {
    return `
      <div class="simulator-canvas">
        <div class="mobile-device-frame">
          <div class="phone-top-spacer" aria-hidden="true"></div>
          <div class="mobile-topbar">
            <div class="mobile-topbar-title">
              <div class="brand-mark" style="width:28px;height:28px;font-size:13px;border-width:1.5px;flex-shrink:0">S</div>
              <div>
                <div style="font-size:10px;opacity:0.8;font-weight:700;letter-spacing:0.5px;text-transform:uppercase">Stockwise</div>
                <h2>Connecting</h2>
              </div>
            </div>
          </div>
          <div class="phone-screen">
            <div class="mobile-content">
              <div class="auth-card">
                <h2>Checking server session...</h2>
                <p class="auth-subtitle">Connecting to Stockwise API and checking workspace status.</p>
              </div>
            </div>
          </div>
          <div class="phone-home-indicator"></div>
        </div>
      </div>
    `;
  }

  if (!state.authToken || !state.user) {
    return renderAuthScreen();
  }

  const pageTitle = {
    dashboard: "Overview",
    intake: "Inventory Intake",
    "bulk-intake": "Bulk Intake",
    "invoice-intake": "Invoice Intake",
    "running-intake": "Running Intake",
    selection: `Queue (${pendingCount})`,
    inventory: "Inventory",
    "invoice-reconciliation": "Invoice Reconciliation",
    "batch-invoice": "Batch Reconcile to Single Invoice",
    reconciliation: state.reconcileDraft?.hasExistingInvoice ? "Invoice & Audit" : "Reconcile Item",
    account: "Settings"
  }[state.page] || "Overview";

  const firstName = (state.user.fullName || state.user.username || "Account").split(" ")[0];
  const queueBadge = state.syncQueue.length > 0 ? ` (${state.syncQueue.length})` : "";

  return `
    <div class="simulator-canvas">
      <div class="mobile-device-frame">
        <div class="phone-top-spacer" aria-hidden="true"></div>

        <div class="mobile-topbar">
          <div class="desktop-brand" aria-label="Stockwise">
            <div class="brand-mark">S</div>
            <span>Stockwise</span>
          </div>
          <div class="mobile-topbar-title">
            ${state.page === "reconciliation"
              ? `<button type="button" class="button secondary" style="min-height:32px;padding:4px 8px;font-size:12px" data-page="selection">←</button>`
              : `<div class="brand-mark" style="width:28px;height:28px;font-size:13px;border-width:1.5px;flex-shrink:0">S</div>`}
            <div style="min-width:0">
              <div style="font-size:10px;opacity:0.8;font-weight:700;letter-spacing:0.5px;text-transform:uppercase">Stockwise</div>
              <h2>${esc(pageTitle)}</h2>
            </div>
          </div>
          <div class="mobile-topbar-actions">
            <button type="button" class="user-chip-btn" data-page="account" title="Settings">
              <span>${esc(firstName)}${esc(queueBadge)}</span>
            </button>
            ${state.page !== "intake" ? `<button type="button" class="button secondary" style="min-height:32px;padding:4px 10px;font-size:11px" data-page="intake">＋ Add</button>` : ""}
          </div>
        </div>

        <div class="phone-screen" id="phone-screen">
          <div class="mobile-content">
            ${state.syncQueue.length > 0 && state.page !== "account" ? `
              <div class="sync-banner">
                <span><strong>${state.syncQueue.length}</strong> offline change${state.syncQueue.length > 1 ? "s" : ""} queued</span>
                <button type="button" class="button primary" id="banner-sync-btn" style="min-height:32px;padding:4px 10px;font-size:11.5px" ${state.syncing ? "disabled" : ""}>
                  ${state.syncing ? "Syncing..." : "Sync Now"}
                </button>
              </div>
            ` : ""}
            ${renderCurrentPage()}
          </div>
        </div>

        <nav class="mobile-tab-bar">
          <button type="button" class="tab-item ${state.page === "dashboard" ? "active" : ""}" data-page="dashboard"><span class="tab-icon">⌂</span><span class="tab-label">Home</span></button>
          <button type="button" class="tab-item ${state.page === "intake" ? "active" : ""}" data-page="intake"><span class="tab-icon">＋</span><span class="tab-label">Inventory Intake</span></button>
          <button type="button" class="tab-item ${state.page === "bulk-intake" || state.page === "invoice-intake" ? "active" : ""}" data-page="bulk-intake"><span class="tab-icon">▤</span><span class="tab-label">Bulk Intake</span></button>
          <button type="button" class="tab-item ${state.page === "selection" || state.page === "reconciliation" || state.page === "batch-invoice" || state.page === "invoice-reconciliation" ? "active" : ""}" data-page="selection"><span class="tab-icon">☷</span><span class="tab-label">Queue</span>${pendingCount > 0 ? `<span class="tab-badge">${pendingCount}</span>` : ""}</button>
          <button type="button" class="tab-item ${state.page === "inventory" ? "active" : ""}" data-page="inventory"><span class="tab-icon">▦</span><span class="tab-label">Inventory</span></button>
          <button type="button" class="tab-item ${state.page === "account" ? "active" : ""}" data-page="account"><span class="tab-icon">⚙</span><span class="tab-label">Settings</span></button>
        </nav>

        <div class="phone-home-indicator"></div>
      </div>
    </div>
  `;
}

function renderAuthScreen() {
  return `
    <div class="simulator-canvas">
      <div class="mobile-device-frame">
        <div class="phone-top-spacer" aria-hidden="true"></div>
        <div class="mobile-topbar">
          <div class="mobile-topbar-title">
            <div class="brand-mark" style="width:28px;height:28px;font-size:13px;border-width:1.5px;flex-shrink:0">S</div>
            <div>
              <div style="font-size:10px;opacity:0.8;font-weight:700;letter-spacing:0.5px;text-transform:uppercase">Stockwise</div>
              <h2>${state.setupRequired ? "Initial Setup" : "Sign In"}</h2>
            </div>
          </div>
        </div>
        <div class="phone-screen">
          <div class="mobile-content">
            ${state.setupRequired ? `
              <div class="auth-card">
                <h2>Create Admin Account</h2>
                <p class="auth-subtitle">First-run setup: create the primary Stockwise administrator account for Digante Resorts.</p>
                <form id="setup-form">
                  <div class="field" style="margin-bottom:12px">
                    <label>Full Name *</label>
                    <input id="setup-fullname" placeholder="e.g. Anirban Mukherjee" required />
                  </div>
                  <div class="field" style="margin-bottom:12px">
                    <label>Username *</label>
                    <input id="setup-username" placeholder="e.g. anirban" minlength="3" required />
                  </div>
                  <div class="field" style="margin-bottom:12px">
                    <label>Email *</label>
                    <input id="setup-email" type="email" placeholder="admin@diganteresorts.com" required />
                  </div>
                  <div class="field" style="margin-bottom:16px">
                    <label>Password (8+ chars, upper, lower, number/symbol) *</label>
                    <input id="setup-password" type="password" minlength="8" required />
                  </div>
                  <button type="submit" class="button primary" style="width:100%">Create Admin & Continue</button>
                </form>
              </div>
            ` : `
              <div class="auth-card">
                <h2>Welcome back</h2>
                <p class="auth-subtitle">Sign in with your Stockwise account to access inventory, invoices, and reconciliation.</p>
                <form id="login-form">
                  <div class="field" style="margin-bottom:12px">
                    <label>Username or Email *</label>
                    <input id="login-identifier" autocomplete="username" placeholder="anirban or riya" required />
                  </div>
                  <div class="field" style="margin-bottom:16px">
                    <label>Password *</label>
                    <input id="login-password" type="password" autocomplete="current-password" placeholder="Enter password" required />
                  </div>
                  <button type="submit" class="button primary" style="width:100%">Sign In</button>
                </form>
              </div>
            `}

            <div class="auth-card" style="margin-top:14px">
              <div class="subcat-label-row" style="margin-bottom:8px">
                <strong style="font-size:13px">Server Connection</strong>
                <span style="font-size:11px;color:var(--muted)">${isCapacitorNative() ? "Android Remote API" : "API Endpoint"}</span>
              </div>
              <div class="field" style="margin-bottom:10px">
                <label>${isHttpsRequiredForConnection(getWebRuntimeContext()) ? "Backend Server URL (HTTPS required in production/Android; blank = same-origin web)" : "Backend Server URL (leave blank for same-origin web)"}</label>
                <input id="auth-api-base" value="${esc(state.apiBaseUrl)}" placeholder="Blank = current server (or enter https://... for mobile)" />
              </div>
              <div style="display:flex;gap:8px;flex-wrap:wrap">
                <button type="button" class="button secondary" id="save-api-base-btn" style="flex:1">Save URL</button>
                <button type="button" class="button secondary" id="test-api-base-btn" style="flex:1">Test Server</button>
                ${!isCapacitorNative() && state.apiBaseUrl ? `<button type="button" class="button secondary" id="reset-api-base-btn" style="flex-basis:100%">Use Same-Origin (Web)</button>` : ""}
              </div>
              ${state.connectionTestResult ? `
                <div style="margin-top:10px;font-size:12px;color:${state.connectionTestResult.ok ? "var(--green-dark)" : "var(--danger)"};font-weight:600">
                  ${esc(state.connectionTestResult.message)}
                </div>
              ` : ""}
            </div>
          </div>
        </div>
        <div class="phone-home-indicator"></div>
      </div>
    </div>
  `;
}

function renderCurrentPage() {
  switch (state.page) {
    case "dashboard": return dashboardPage();
    case "intake": return intakePage();
    case "bulk-intake": return bulkIntakePage();
    case "running-intake": return runningIntakePage();
    case "invoice-intake": return invoiceIntakePage();
    case "selection": return selectionPage();
    case "reconciliation": return reconciliationPage();
    case "batch-invoice": return batchInvoicePage();
    case "inventory": return inventoryPage();
    case "invoice-reconciliation": return invoiceIntakeReconciliationPage();
    case "account": return accountPage();
    default: return dashboardPage();
  }
}

function dashboardPage() {
  const items = visibleItems();
  const pending = items.filter((item) => item.status === "pending").length;
  const categories = [...new Set(items.map((item) => item.category))].length;
  const totalUnits = items.reduce((sum, item) => sum + Number(item.quantity || 0), 0);

  return `
    <div class="stats">
      <div class="stat-card">
        <span class="stat-label">Total inventory</span>
        <strong class="stat-value">${items.length}</strong>
        <div class="stat-note">Across warehouse</div>
      </div>
      <div class="stat-card">
        <span class="stat-label">Pending reconciliation</span>
        <strong class="stat-value" style="color:#ad6810">${pending}</strong>
        <div class="stat-note">Needs invoice match</div>
      </div>
      <div class="stat-card">
        <span class="stat-label">Units in stock</span>
        <strong class="stat-value">${totalUnits.toLocaleString("en-IN")}</strong>
        <div class="stat-note">Current recorded qty</div>
      </div>
      <div class="stat-card">
        <span class="stat-label">Active categories</span>
        <strong class="stat-value">${categories}</strong>
        <div class="stat-note">${isAdminUser() ? "Admin visibility" : hasBusinessWideAccess() ? "Manager visibility" : esc(state.user.assignedCategory || "Category scope")}</div>
      </div>
    </div>

    <div class="toolbar">
      <div>
        <div class="eyebrow">Attention Required</div>
        <h2>Items Needing Reconciliation</h2>
      </div>
      <button type="button" class="button secondary" data-page="selection">View all items →</button>
    </div>

    <div class="panel" style="padding:14px">
      ${items.filter((item) => item.status === "pending").slice(0, 6).map(mobileItemRow).join("") || '<div class="empty">All intake items are finalized!</div>'}
    </div>
  `;
}

function mobileItemRow(item) {
  return `
    <div class="mobile-item-card">
      <div class="mobile-card-top">
        <div style="display:flex;gap:11px;align-items:center;min-width:0">
          ${renderItemThumbnail(item)}
          <div style="min-width:0">
            <div class="item-name" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(item.description)}</div>
            <div class="item-meta">${esc(item.category)} · ${esc(item.subcategory)} · ${esc(item.location)}${item.numberOfUnits ? ` · ${item.numberOfUnits} × ` : ""}${item.packageTypeName ? esc(item.packageTypeName) : item.packDimension ? esc(item.packDimension) : ""}</div>
          </div>
        </div>
        <span class="badge ${item.status === "pending" ? "pending" : "reconciled"}">${item.status === "pending" ? "Pending" : "Finalized"}</span>
      </div>
      <div class="mobile-card-body">
        <div>
          <span style="font-size:11px;color:var(--muted);font-weight:600">Stock:</span>
          <strong style="font-size:14px;color:var(--ink);font-variant-numeric:tabular-nums">${item.quantity} ${esc(item.unit)}</strong>
          <div style="font-size:10px;color:var(--muted);margin-top:4px">Intake date: ${esc((item.enteredAt || item.entered_at || "").slice(0,10) || "—")}${item.status !== "pending" ? ` · Reconciliation date: ${esc((item.reconciledAt || item.reconciled_at || "").slice(0,10) || "—")}` : ""}</div>
        </div>
        <button type="button" class="button ${item.status === "pending" ? "primary" : "secondary"}" style="min-height:36px;padding:5px 12px;font-size:12px" data-reconcile="${esc(item.id)}" ${item.status !== "pending" ? "disabled" : ""}>
          ${item.status === "pending" ? "Reconcile →" : "Finalized"}
        </button>
      </div>
    </div>
  `;
}

function intakePage() {
  const draft = state.intakeDraft;
  const canSelectAnyCategory = hasBusinessWideAccess();
  const canManageCatalog = hasBusinessWideAccess();
  const categoryOptions = canSelectAnyCategory
    ? Object.keys(state.subcategories)
    : [state.user.assignedCategory || state.intakeCategory];
  const activeSubs = state.subcategories[state.intakeCategory] || [];

  return `
    <div class="panel">
      <div class="detail-header">
        <div>
          <h2>Add Inventory Item</h2>
          <p>Capture received stock with photos, voice transcription & smart auto-fill.</p>
        </div>
        <span class="badge pending">Pending</span>
      </div>

      <div class="ai-smart-banner" style="margin-top:14px">
        <div class="ai-smart-header">
          <strong>AI Multimodal Intake Assistant</strong>
          <span style="font-size:10px;background:#c2e8da;color:#0e5a47;padding:2px 6px;border-radius:4px;font-weight:700">Gemini</span>
        </div>
        <div style="font-size:11.5px;color:#28564b">
          Speak in Bengali, Hindi, or English, or upload packaging photos to auto-populate fields.
        </div>
        <div class="ai-smart-actions">
          <button type="button" class="button primary" id="ai-voice-all-btn" style="min-height:36px;padding:5px 11px;font-size:11.5px">
            🎙️ Speak Full Intake (AI Fill)
          </button>
          <button type="button" class="button secondary" id="trigger-camera-btn" style="min-height:36px;padding:5px 11px;font-size:11.5px">
            📷 Camera / Gallery Scan
          </button>
        </div>
        ${state.recording.active && state.recording.target === "whole_intake" ? `
          <div class="voice-recording-banner">
            <div style="display:flex;align-items:center;gap:7px">
              <span class="recording-pulse-dot"></span>
              <strong>Listening to full intake... (<span id="voice-recording-timer">${state.recording.timer}</span>s)</strong>
            </div>
            <button type="button" class="button primary" id="stop-voice-btn" style="min-height:32px;padding:2px 8px;font-size:11px;background:#dc2626">
              ⏹ Done / Process
            </button>
          </div>
        ` : ""}
      </div>

      <form id="intake-form">
        <div class="section-title">Product Image (Camera / Gallery)</div>
        <input type="file" id="intake-file-input" accept="image/*" style="display:none" />

        <div class="image-upload-slot" id="upload-slot-area">
          ${state.intakeImage && /^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(state.intakeImage) ? `
            <div class="image-upload-preview">
              <img src="${esc(state.intakeImage)}" alt="Captured item photo" referrerpolicy="no-referrer" />
            </div>
            <div class="image-upload-btn-row">
              <button type="button" class="button primary" id="ai-analyze-img-btn" style="min-height:36px;padding:4px 10px;font-size:11.5px" ${state.aiAnalyzing ? "disabled" : ""}>
                ${state.aiAnalyzing ? "⏳ Analyzing Image..." : "✨ AI Auto-Fill from Image"}
              </button>
              <button type="button" class="button secondary" id="reselect-image-btn" style="min-height:36px;padding:4px 10px;font-size:11.5px">
                Change Photo
              </button>
              <button type="button" class="button danger" id="remove-image-btn" style="min-height:36px;padding:4px 10px;font-size:11.5px">
                Remove
              </button>
            </div>
          ` : `
            <div style="font-size:26px;margin-bottom:4px">📸</div>
            <strong style="font-size:13px;display:block">Take Photo or Upload from Gallery</strong>
            <div style="font-size:11px;color:var(--muted);margin-top:2px">Tap here to capture packaging, carton label, or receipt</div>
          `}
        </div>

        <div class="section-title">Item Details</div>
        <div class="form-grid">
          <div class="field">
            <label>Date Received *</label>
            <input name="entered" id="intake-date" type="date" value="${esc(draft.entered)}" required>
          </div>
          <div class="field">
            <label>Recorded By</label>
            <input value="${esc(state.user.fullName)} (${isAdminUser() ? "Admin" : canManageCatalog ? "Manager" : esc(state.user.assignedCategory || "Category User")})" disabled style="background:#f8faf9">
          </div>

          <div class="field">
            <label>Category *</label>
            <select name="category" id="intake-category-select" required ${canSelectAnyCategory ? "" : "disabled"}>
              ${categoryOptions.map((cat) => `<option value="${esc(cat)}" ${state.intakeCategory === cat ? "selected" : ""}>${esc(cat)}</option>`).join("")}
            </select>
            ${!canSelectAnyCategory ? `<input type="hidden" name="category" value="${esc(state.intakeCategory)}" />` : ""}
          </div>

          <div class="field">
            <div class="subcat-label-row">
              <label style="margin:0">Subcategory *</label>
              ${canManageCatalog ? `
                <button type="button" class="subcat-manage-btn" id="toggle-subcat-creator">
                  ${state.showSubcatCreator ? "✕ Close" : "⚙ + Add Subcategory"}
                </button>
              ` : `<small style="color:var(--muted);font-size:10px">Manager configured</small>`}
            </div>
            <select name="subcategory" id="intake-subcategory-select" required>
              ${activeSubs.map((sub) => `<option value="${esc(sub)}" ${state.intakeSubcategory === sub ? "selected" : ""}>${esc(sub)}</option>`).join("")}
            </select>

            ${state.showSubcatCreator && canManageCatalog ? `
              <div class="subcat-creator-box">
                <input id="new-subcat-input" placeholder="New subcategory name..." style="min-height:36px;padding:4px 8px;font-size:12px;flex:1" />
                <button type="button" class="button primary" id="save-new-subcat-btn" style="min-height:36px;padding:4px 10px;font-size:12px">Save</button>
              </div>
            ` : ""}
          </div>

          <div class="field full">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:5px">
              <label style="margin:0">Description / Product Name *</label>
              <span style="font-size:10.5px;color:var(--green);font-weight:700">Multilingual Unicode</span>
            </div>
            <div class="input-with-voice">
              <input name="description" id="intake-desc" value="${esc(draft.description)}" placeholder="e.g. বাসমতী চাল, Sunflower Oil, मसूर दाल" required>
              <button type="button" class="mic-btn ${state.recording.active && state.recording.target === "description" ? "recording" : ""}" id="voice-desc-btn" title="Voice record description">
                ${state.recording.active && state.recording.target === "description" ? "⏹" : "🎙️"}
              </button>
            </div>
            ${state.recording.active && state.recording.target === "description" ? `
              <div class="voice-recording-banner">
                <div style="display:flex;align-items:center;gap:7px">
                  <span class="recording-pulse-dot"></span>
                  <strong>Recording product name... (<span id="voice-recording-timer">${state.recording.timer}</span>s)</strong>
                </div>
                <button type="button" class="button primary" id="stop-voice-btn" style="min-height:32px;padding:2px 8px;font-size:11px;background:#dc2626">
                  Stop & Transcribe
                </button>
              </div>
            ` : ""}
            <div class="unicode-chips">
              <span class="unicode-chip" data-fill="বাসমতী চাল (Basmati Rice)">বাসমতী চাল</span>
              <span class="unicode-chip" data-fill="সূর্যমুখী তেল (Sunflower Oil)">সূর্যমুখী তেল</span>
              <span class="unicode-chip" data-fill="मसूर दाल (Masoor Dal)">मसूर दाल</span>
              <span class="unicode-chip" data-fill="দার্জিলিং চা (Darjeeling Tea)">দার্জিলিং চা</span>
              <span class="unicode-chip" data-fill="हल्दी पाउडर (Turmeric Powder)">हल्दी पाउडर</span>
            </div>
          </div>

          <div class="field">
            <label>Quantity *</label>
            <input name="quantity" id="intake-qty-input" type="number" min="0.1" step="0.1" value="${esc(draft.quantity)}" required>
            <div class="stepper-container">
              <button type="button" class="stepper-btn" data-step="-5">-5</button>
              <button type="button" class="stepper-btn" data-step="-1">-1</button>
              <button type="button" class="stepper-btn" data-step="+1">+1</button>
              <button type="button" class="stepper-btn" data-step="+5">+5</button>
            </div>
          </div>

          <div class="field">
            <label>Unit of Measure *</label>
            <select name="unit" id="intake-unit">
              ${["kg", "L", "packet", "piece", "box"].map((u) => `<option value="${u}" ${draft.unit === u ? "selected" : ""}>${u}</option>`).join("")}
            </select>
          </div>

          <div class="field">
            <label>Number of Units *</label>
            <input name="numberOfUnits" id="intake-number-units" type="number" min="1" step="1" value="${esc(draft.numberOfUnits || 1)}" required>
          </div>
          <div class="field">
            <label>Package Type *</label>
            <select name="packageTypeId" id="intake-package-type" required>
              <option value="">Select package type</option>
              ${state.packageTypes.map((p) => `<option value="${p.id}" ${String(draft.packageTypeId) === String(p.id) ? "selected" : ""}>${esc(p.name)}</option>`).join("")}
            </select>
          </div>
          <div class="field">
            <label>Warehouse Location *</label>
            <select name="location" id="intake-location">
              ${["Main Warehouse", "Store Room A", "Store Room B", "Cold Storage"].map((loc) => `<option value="${loc}" ${draft.location === loc ? "selected" : ""}>${loc}</option>`).join("")}
            </select>
          </div>


          <div class="field full">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:5px">
              <label style="margin:0">Special Notes / Inspection Comments</label>
              <button type="button" class="mic-btn" id="voice-notes-btn" style="position:static;transform:none;width:auto;height:30px;padding:2px 8px;font-size:11px" title="Voice record notes">
                ${state.recording.active && state.recording.target === "notes" ? "⏹ Stop" : "🎙️ Dictate Notes"}
              </button>
            </div>
            <textarea name="notes" id="intake-notes" placeholder="Batch condition, quality seal check, vendor comments...">${esc(draft.notes)}</textarea>
            ${state.recording.active && state.recording.target === "notes" ? `
              <div class="voice-recording-banner">
                <div style="display:flex;align-items:center;gap:7px">
                  <span class="recording-pulse-dot"></span>
                  <strong>Recording notes... (<span id="voice-recording-timer">${state.recording.timer}</span>s)</strong>
                </div>
                <button type="button" class="button primary" id="stop-voice-btn" style="min-height:32px;padding:2px 8px;font-size:11px;background:#dc2626">
                  Stop & Transcribe
                </button>
              </div>
            ` : ""}
          </div>
        </div>

        <div class="form-actions" style="margin-top:20px">
          <button type="button" class="button secondary" data-page="dashboard" style="flex:1">Cancel</button>
          <button type="submit" class="button primary" style="flex:2">Save Inventory Item</button>
        </div>
      </form>
    </div>
  `;
}

function bulkIntakePage() {
  return \`
    <div class="toolbar"><div><div class="eyebrow">Bulk Intake</div><h2>Choose Intake Type</h2><p>Capture supplier bills separately from individual stock-item intake.</p></div></div>
    <div class="grid" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:14px">
      <button type="button" class="panel" data-bulk-mode="invoice" style="text-align:left;cursor:pointer;border:1px solid var(--line);padding:22px">
        <div style="font-size:28px;margin-bottom:12px">🧾</div><h3>Invoice Intake</h3><p>Upload a bill image and record its intake date and optional supplier. Reconcile it later from Queue → Invoices.</p><span class="button primary">Start Invoice Intake →</span>
      </button>
      <button type="button" class="panel" data-bulk-mode="running" style="text-align:left;cursor:pointer;border:1px solid var(--line);padding:22px">
        <div style="font-size:28px;margin-bottom:12px">📋</div><h3>Running Intake</h3><p>Reserved for a future running-intake workflow.</p><span class="button secondary">Coming later</span>
      </button>
    </div>\`;
}

function runningIntakePage() {
  return `<div class="panel"><div class="detail-header"><div><h2>Running Intake</h2><p>This workflow is reserved for a future implementation.</p></div><button class="button secondary" data-page="bulk-intake">← Back</button></div></div>`;
}

function invoiceIntakePage() {
  return \`
    <div class="panel">
      <div class="detail-header"><div><h2>Invoice Intake</h2><p>Upload the supplier bill now. Invoice details and payment information can be reconciled later.</p></div><button class="button secondary" data-page="bulk-intake">← Back</button></div>
      <form id="invoice-intake-form" style="margin-top:14px">
        <div class="form-grid">
          <div class="field"><label>Intake Date *</label><input type="date" name="intakeDate" value="\${todayDate()}" required></div>
          <div class="field"><label>Supplier / Vendor</label><input name="supplierName" maxlength="160" placeholder="Optional supplier name"></div>
          <div class="field full"><label>Bill Image *</label><input id="invoice-bill-image" type="file" accept="image/*"><small style="color:var(--muted)">Take a photo with your camera or choose an existing image from your gallery. Maximum 5 MB.</small></div>
        </div>
        \${state.invoiceBillImage?\`<div style="margin-top:12px"><img src="\${state.invoiceBillImage}" alt="Bill preview" style="max-width:100%;max-height:360px;object-fit:contain;border:1px solid var(--line);border-radius:10px"><button type="button" class="button secondary" id="remove-invoice-bill" style="margin-top:8px">Remove image</button></div>\`:""}
        <div class="form-actions"><button type="button" class="button secondary" data-page="bulk-intake">Cancel</button><button type="submit" class="button primary" \${state.invoiceBillImage?"":"disabled"}>Save Invoice Intake</button></div>
      </form>
    </div>\`;
}

function getInvoiceIntakeDraft(row) {
  if(!state.invoiceIntakeDraft || state.invoiceIntakeDraft.id!==row.id) {
    state.invoiceIntakeDraft={id:row.id,supplierName:row.supplierName||"",invoiceNumber:"",invoiceDate:row.intakeDate||todayDate(),purchaseMethod:"Direct Supplier",subtotal:0,discount:0,taxAmount:0,otherCharges:0,notes:""};
    state.invoiceIntakePayments=[];
  }
  return state.invoiceIntakeDraft;
}

function invoiceIntakeTotals() {
  const d=state.invoiceIntakeDraft||{};
  const subtotal=round2(d.subtotal),discount=round2(d.discount),tax=round2(d.taxAmount),other=round2(d.otherCharges);
  const total=round2(Math.max(0,subtotal-discount+tax+other));
  const paid=round2(state.invoiceIntakePayments.reduce((sum,p)=>sum+Number(p.amount||0),0));
  return {subtotal,total,paid,outstanding:round2(total-paid)};
}

function invoiceIntakeReconciliationPage() {
  const row=state.selectedInvoiceIntake;
  if(!row)return invoiceQueuePage();
  const d=getInvoiceIntakeDraft(row),{total,paid,outstanding}=invoiceIntakeTotals();
  return \`
    <div class="panel">
      <div class="detail-header"><div><h2>Invoice Reconciliation</h2><p>Intake date: \${esc(row.intakeDate)} · \${esc(row.supplierName||"Supplier not specified")}</p></div><button class="button secondary" data-page="selection">← Back to Queue</button></div>
      \${row.billImageUrl?\`<div style="margin:12px 0"><a href="\${esc(row.billImageUrl)}" target="_blank" rel="noopener">Open uploaded bill image</a><br><img src="\${esc(row.billImageUrl)}" alt="Uploaded supplier bill" style="max-width:100%;max-height:320px;object-fit:contain;border:1px solid var(--line);border-radius:10px;margin-top:8px"></div>\`:""}
      <form id="invoice-intake-reconcile-form">
        <div class="section-title blue">Supplier & Invoice Details</div>
        <div class="form-grid">
          <div class="field"><label>Supplier / Vendor *</label><input name="supplier" value="\${esc(row.supplierName||"")}" required></div>
          <div class="field"><label>Invoice Date *</label><input type="date" name="invoiceDate" value="\${esc(d.invoiceDate)}" required></div>
          <div class="field"><label>Invoice Number *</label><input name="invoiceNumber" value="\${esc(d.invoiceNumber)}" required></div>
          <div class="field"><label>Purchase Method *</label><select name="purchaseMethod">\${["Direct Supplier","Local Market","Online Marketplace","Wholesale Distributor"].map(x=>\`<option value="\${esc(x)}" \${d.purchaseMethod===x?"selected":""}>\${esc(x)}</option>\`).join("")}</select></div>
        </div>
        <div class="section-title amber">Financial Breakdown</div>
        <div class="form-grid">
          <div class="field"><label>Subtotal (₹) *</label><input name="subtotal" type="number" min="0" step="0.01" value="\${esc(d.subtotal)}" required></div>
          <div class="field"><label>Discount (₹)</label><input name="discount" type="number" min="0" step="0.01" value="\${esc(d.discount)}"></div>
          <div class="field"><label>Tax / GST (₹)</label><input name="taxAmount" type="number" min="0" step="0.01" value="\${esc(d.taxAmount)}"></div>
          <div class="field"><label>Other Charges / Freight (₹)</label><input name="otherCharges" type="number" min="0" step="0.01" value="\${esc(d.otherCharges)}"></div>
        </div>
        <div class="financial-summary">
          <div class="money-card total"><small>Total Invoice Amount</small><strong id="invoice-intake-total">\${money(total)}</strong></div>
          <div class="money-card"><small>Total Paid</small><strong id="invoice-intake-paid">\${money(paid)}</strong></div>
          <div class="money-card outstanding"><small>Outstanding Balance</small><strong id="invoice-intake-outstanding">\${money(outstanding)}</strong></div>
        </div>
        <div class="section-title purple" style="justify-content:space-between"><span>Payment Details</span><button type="button" class="button secondary" id="invoice-intake-add-payment">＋ Add Split Payment</button></div>
        <div id="invoice-intake-payments">
          \${state.invoiceIntakePayments.length?state.invoiceIntakePayments.map((p,i)=>\`
            <div class="payment-edit-card" style="margin-bottom:10px">
              <div class="payment-edit-head"><span>Payment #\${i+1}</span><button type="button" class="button danger" data-invoice-intake-remove-payment="\${i}">Remove</button></div>
              <div class="form-grid">
                <div class="field"><label>Date *</label><input type="date" data-invoice-pay-field="paymentDate" data-idx="\${i}" value="\${esc(p.paymentDate)}" required></div>
                <div class="field"><label>Amount (₹) *</label><input type="number" min="0.01" step="0.01" data-invoice-pay-field="amount" data-idx="\${i}" value="\${esc(p.amount)}" required></div>
                <div class="field"><label>Method *</label><select data-invoice-pay-field="paymentMethod" data-idx="\${i}">\${["UPI","NEFT","Bank Transfer","Cash","Card","Cheque"].map(x=>\`<option value="\${x}" \${p.paymentMethod===x?"selected":""}>\${x}</option>\`).join("")}</select></div>
                <div class="field"><label>Source *</label><input data-invoice-pay-field="paymentSource" data-idx="\${i}" value="\${esc(p.paymentSource)}" required></div>
                <div class="field full"><label>Transaction Reference</label><input data-invoice-pay-field="transactionReference" data-idx="\${i}" value="\${esc(p.transactionReference||"")}"></div>
              </div>
            </div>\`).join(""):'<div class="empty">No payments recorded yet. Add a payment if the bill has already been paid.</div>'}
        </div>
        <div class="field" style="margin-top:12px"><label>Invoice Notes</label><textarea name="notes">\${esc(d.notes)}</textarea></div>
        <div class="form-actions"><button type="button" class="button secondary" data-page="selection">Cancel</button><button type="submit" class="button primary">Save Invoice Reconciliation</button></div>
      </form>
    </div>\`;
}

function selectionPage() {
  if (state.queueTab === "invoices") return invoiceQueuePage();
  const items = visibleItems().filter(item => item.status === "pending");
  const q = (state.searchQuery || "").toLowerCase();
  const filtered = items.filter(item => !q || [item.description,item.category,item.subcategory,item.location,item.notes].some(v=>String(v||"").toLowerCase().includes(q)));
  const eligible = filtered;
  const selectedCount = state.selectedItemIds.length;
  const allSelected = eligible.length > 0 && eligible.every(item => state.selectedItemIds.includes(item.id));
  return `
    <div class="toolbar"><div><div class="eyebrow">Inventory Queue</div><h2>Items Awaiting Reconciliation</h2></div><button type="button" class="button primary" data-page="intake">＋ Add Item</button></div>
    <div class="panel" style="padding:15px">
      <div style="display:flex;gap:8px;margin-bottom:14px">
        <button class="button ${state.queueTab==="items"?"primary":"secondary"}" data-queue-tab="items">Items</button>
        <button class="button ${state.queueTab==="invoices"?"primary":"secondary"}" data-queue-tab="invoices">Invoices (${state.invoiceIntakes.filter(x=>x.status==="pending").length})</button>
      </div>
      <div class="filters" style="margin-bottom:14px"><input class="search" id="item-search" placeholder="Search pending items..." value="${esc(state.searchQuery)}"></div>
      ${hasBusinessWideAccess() ? `
        <div style="display:flex;align-items:center;gap:8px;margin-bottom:10px">
          <label style="display:flex;align-items:center;gap:7px;font-size:12px;font-weight:600"><input type="checkbox" data-select-all ${allSelected?"checked":""} ${eligible.length?"":"disabled"}> Select all eligible</label>
        </div>
        ${selectedCount ? `
          <div class="batch-toolbar" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:12px;padding:10px;background:#f5f8f7;border:1px solid var(--line);border-radius:10px">
            <button class="button secondary" data-batch-action="count">View Selected Count (${selectedCount})</button>
            <button class="button secondary" data-batch-action="individual">Reconcile Selected</button>
            <button class="button primary" data-batch-action="single-invoice">Batch Reconcile to Single Invoice</button>
            <button class="button secondary" data-batch-action="clear">Clear Selection</button>
          </div>` : ""}
      ` : ""}
      <div id="item-list-container">
        ${filtered.length ? filtered.map(item=>`<div style="display:flex;align-items:stretch;gap:8px">${hasBusinessWideAccess()? `<label style="display:flex;align-items:center;padding:0 4px"><input type="checkbox" data-select-item="${esc(item.id)}" ${state.selectedItemIds.includes(item.id)?"checked":""} aria-label="Select ${esc(item.description)}"></label>`:""}<div style="flex:1;min-width:0">${mobileItemRow(item)}</div></div>`).join("") : '<div class="empty">No items are awaiting reconciliation.</div>'}
      </div>
    </div>`;
}

function invoiceQueuePage() {
  const rows=state.invoiceIntakes.filter(x=>x.status==="pending");
  return `
    <div class="toolbar"><div><div class="eyebrow">Inventory Queue</div><h2>Invoices Awaiting Reconciliation</h2></div></div>
    <div class="panel" style="padding:15px">
      <div style="display:flex;gap:8px;margin-bottom:14px">
        <button class="button secondary" data-queue-tab="items">Items</button>
        <button class="button primary" data-queue-tab="invoices">Invoices (${rows.length})</button>
      </div>
      ${rows.length?rows.map(row=>`
        <div class="mobile-item-card" style="margin-bottom:10px">
          <div class="mobile-card-top"><div><div class="item-name">Invoice intake · ${esc(row.id)}</div><div class="item-meta">${esc(row.supplierName || "Supplier not specified")}</div></div><span class="badge pending">Pending</span></div>
          <div class="mobile-card-body"><div><div style="font-size:11px;color:var(--muted)">Intake date</div><strong>${esc(row.intakeDate)}</strong></div><button class="button primary" data-reconcile-invoice-intake="${esc(row.id)}">Reconcile Invoice →</button></div>
        </div>`).join(""):'<div class="empty">No invoices are awaiting reconciliation.</div>'}
    </div>`;
}

function inventoryPage() {
  const items=visibleItems().filter(item=>item.status==="reconciled"||item.status==="finalized");
  const q=(state.searchQuery||"").toLowerCase();
  const filtered=items.filter(item=>!q||[item.description,item.category,item.subcategory,item.location].some(v=>String(v||"").toLowerCase().includes(q)));
  return `
    <div class="toolbar"><div><div class="eyebrow">Finalized Stock</div><h2>Inventory</h2><p>Reconciled items available in stock.</p></div></div>
    <div class="panel" style="padding:15px"><div class="filters" style="margin-bottom:14px"><input class="search" id="item-search" placeholder="Search inventory..." value="${esc(state.searchQuery)}"></div>
      ${filtered.length?filtered.map(mobileItemRow).join(""):'<div class="empty">No finalized inventory items yet. Reconciled queue items will appear here.</div>'}
    </div>`;
}

function getBatchInvoiceDraft(selected) {
  const selectedIds = selected.map(item => item.id);
  if (!state.batchInvoiceDraft || JSON.stringify(state.batchInvoiceDraft.selectedIds) !== JSON.stringify(selectedIds)) {
    state.batchInvoiceDraft = {
      selectedIds, invoiceDate: todayDate(), reconciliationDate: todayDate(), invoiceNumber: "", supplier: "",
      purchaseMethod: "Direct Supplier", discount: 0, taxAmount: 0, otherCharges: 0, notes: "",
      lines: selected.map(item => ({ inventoryItemId:item.id, invoiceQuantity:Number(item.quantity||0), verifiedQuantity:Number(item.quantity||0), unitPrice:0 }))
    };
    state.batchPayments = [];
  }
  return state.batchInvoiceDraft;
}

function computeBatchInvoiceTotals() {
  const draft=state.batchInvoiceDraft;
  if(!draft)return {subtotal:0,total:0,paid:0,outstanding:0};
  const subtotal=round2(draft.lines.reduce((sum,line)=>sum+Number(line.invoiceQuantity||0)*Number(line.unitPrice||0),0));
  const total=round2(Math.max(0,subtotal-round2(draft.discount)+round2(draft.taxAmount)+round2(draft.otherCharges)));
  const paid=round2(state.batchPayments.reduce((sum,p)=>sum+Number(p.amount||0),0));
  return {subtotal,total,paid,outstanding:round2(total-paid)};
}

function syncBatchInvoiceDraftFromDom() {
  const draft=state.batchInvoiceDraft,form=document.querySelector("#batch-invoice-form");
  if(!draft||!form)return;
  const data=new FormData(form);
  for(const field of ["invoiceDate","reconciliationDate","invoiceNumber","supplier","purchaseMethod","discount","taxAmount","otherCharges","notes"])
    if(data.has(field))draft[field]=["discount","taxAmount","otherCharges"].includes(field)?Number(data.get(field)||0):data.get(field);
  draft.lines.forEach((line,index)=>{
    line.invoiceQuantity=Number(data.get("invoiceQty-"+index)||0);
    line.verifiedQuantity=Number(data.get("verifiedQty-"+index)||0);
    line.unitPrice=Number(data.get("unitPrice-"+index)||0);
  });
  document.querySelectorAll("[data-batch-pay-field]").forEach(el=>{
    const index=Number(el.dataset.idx),field=el.dataset.batchPayField;
    if(state.batchPayments[index])state.batchPayments[index][field]=field==="amount"?Number(el.value||0):el.value;
  });
}

function updateBatchInvoiceSummaryDom() {
  const {subtotal,total,paid,outstanding}=computeBatchInvoiceTotals();
  const sub=document.querySelector("#batch-invoice-subtotal");
  if(sub)sub.value=money(subtotal);
  const values={"#batch-summary-total":money(total),"#batch-summary-paid":money(paid),"#batch-summary-outstanding":money(outstanding)};
  Object.entries(values).forEach(([selector,value])=>{const el=document.querySelector(selector);if(el)el.textContent=value;});
}

function batchInvoicePage() {
  const selected=state.items.filter(item=>state.selectedItemIds.includes(item.id)&&item.status==="pending");
  if(!selected.length)return selectionPage();
  const draft=getBatchInvoiceDraft(selected),{subtotal,total,paid,outstanding}=computeBatchInvoiceTotals();
  return `
    <div class="panel"><div class="detail-header"><div><h2>Batch Reconcile to Single Invoice</h2><p>${selected.length} entries will be reconciled against one supplier bill.</p></div><button class="button secondary" data-page="selection">← Back</button></div>
      <form id="batch-invoice-form">
        <div class="section-title blue">Supplier & Invoice Details</div>
        <div class="form-grid">
          <div class="field"><label>Invoice Date *</label><input name="invoiceDate" type="date" value="${esc(draft.invoiceDate)}" required></div>
          <div class="field"><label>Reconciliation Date *</label><input name="reconciliationDate" type="date" value="${esc(draft.reconciliationDate||todayDate())}" required></div>
          <div class="field"><label>Invoice Number *</label><input name="invoiceNumber" value="${esc(draft.invoiceNumber)}" required></div>
          <div class="field"><label>Supplier / Vendor *</label><input name="supplier" value="${esc(draft.supplier)}" placeholder="Enter supplier name" required></div>
          <div class="field"><label>Purchase Method *</label><select name="purchaseMethod">${["Direct Supplier","Local Market","Online Marketplace","Wholesale Distributor"].map(x=>`<option value="${esc(x)}" ${draft.purchaseMethod===x?"selected":""}>${esc(x)}</option>`).join("")}</select></div>
        </div>
        <div class="section-title amber">Invoice Lines & Physical Verification</div>
        <p style="font-size:12px;color:var(--muted)">Enter the bill quantity, physically verified quantity and unit price for each item. Differences are posted as separate stock adjustments.</p>
        ${selected.map((item,i)=>{const line=draft.lines[i];return `<div class="payment-edit-card" style="margin-bottom:10px"><strong>${esc(item.description)}</strong><div style="font-size:11px;color:var(--muted);margin:3px 0 9px">Current stock: ${item.quantity} ${esc(item.unit)}</div><div class="form-grid">
          <div class="field"><label>Invoice Quantity (${esc(item.unit)}) *</label><input name="invoiceQty-${i}" type="number" min="0.001" step="0.001" value="${esc(line.invoiceQuantity)}" required></div>
          <div class="field"><label>Verified Quantity (${esc(item.unit)}) *</label><input name="verifiedQty-${i}" type="number" min="0" step="0.001" value="${esc(line.verifiedQuantity)}" required></div>
          <div class="field"><label>Unit Price (₹ / ${esc(item.unit)}) *</label><input name="unitPrice-${i}" type="number" min="0" step="0.01" value="${esc(line.unitPrice)}" required></div>
        </div></div>`;}).join("")}
        <div class="field" style="margin-top:12px"><label>Invoice Notes</label><textarea name="notes">${esc(draft.notes)}</textarea></div>
        <div class="section-title amber">Financial Breakdown</div>
        <div class="form-grid">
          <div class="field"><label>Subtotal (₹)</label><input id="batch-invoice-subtotal" value="${money(subtotal)}" readonly></div>
          <div class="field"><label>Discount (₹)</label><input name="discount" type="number" min="0" step="0.01" value="${esc(draft.discount)}"></div>
          <div class="field"><label>Tax / GST (₹)</label><input name="taxAmount" type="number" min="0" step="0.01" value="${esc(draft.taxAmount)}"></div>
          <div class="field full"><label>Other Charges / Freight (₹)</label><input name="otherCharges" type="number" min="0" step="0.01" value="${esc(draft.otherCharges)}"></div>
        </div>
        <div class="financial-summary">
          <div class="money-card total"><small>Total Invoice Amount</small><strong id="batch-summary-total">${money(total)}</strong></div>
          <div class="money-card"><small>Total Paid</small><strong id="batch-summary-paid">${money(paid)}</strong></div>
          <div class="money-card outstanding"><small>Outstanding Balance</small><strong id="batch-summary-outstanding" style="${outstanding < -0.01 ? "color:var(--danger)" : ""}">${money(outstanding)}</strong></div>
        </div>
        <div class="section-title purple" style="justify-content:space-between"><span>Payment Details</span><button type="button" class="button secondary" style="min-height:36px;padding:4px 10px;font-size:11.5px" id="batch-add-payment-btn">＋ Add Split Payment</button></div>
        <div class="payment-list" id="batch-payment-list-container">
          ${state.batchPayments.length===0?`<div class="empty" style="padding:18px 10px">No payments added yet. Add payment entries for amounts paid against this shared invoice.</div>`:state.batchPayments.map((payment,idx)=>`
            <div class="payment-edit-card" data-batch-payment-idx="${idx}">
              <div class="payment-edit-head"><span>Payment #${idx+1}</span><button type="button" class="button danger" style="min-height:34px;padding:3px 9px;font-size:11px" data-batch-remove-payment="${idx}">Remove</button></div>
              <div class="form-grid">
                <div class="field"><label>Date *</label><input type="date" data-batch-pay-field="paymentDate" data-idx="${idx}" value="${esc(payment.paymentDate)}" required></div>
                <div class="field"><label>Amount (₹) *</label><input type="number" min="0.01" step="0.01" data-batch-pay-field="amount" data-idx="${idx}" value="${esc(payment.amount)}" required></div>
                <div class="field"><label>Method *</label><select data-batch-pay-field="paymentMethod" data-idx="${idx}">${["UPI","NEFT","Bank Transfer","Cash","Card","Cheque"].map(m=>`<option value="${esc(m)}" ${payment.paymentMethod===m?"selected":""}>${esc(m)}</option>`).join("")}</select></div>
                <div class="field"><label>Source *</label><input data-batch-pay-field="paymentSource" data-idx="${idx}" value="${esc(payment.paymentSource)}" placeholder="e.g. Business Bank A/c" required></div>
                <div class="field full"><label>Transaction Reference</label><input data-batch-pay-field="transactionReference" data-idx="${idx}" value="${esc(payment.transactionReference||"")}" placeholder="UTR / Receipt / Cheque #"></div>
              </div>
            </div>`).join("")}
        </div>
        <div class="form-actions"><button type="button" class="button secondary" data-page="selection">Cancel</button><button type="submit" class="button primary">Save Invoice & Reconcile ${selected.length} Entries</button></div>
      </form>
    </div>`;
}

function reconciliationPage() {
  const item = state.selectedItem;
  const d = state.reconcileDraft;
  if (!item || !d) return selectionPage();

  const { total, paid, outstanding } = computeReconcileTotals();
  const movements = state.selectedDetail?.movements || [];
  const diff = round2(Number(d.verifiedQuantity || 0) - Number(item.quantity || 0));

  return `
    <div class="panel">
      <div class="detail-header">
        <div style="display:flex;align-items:center;gap:12px">
          ${renderItemThumbnail(item)}
          <div>
            <h2>${d.hasExistingInvoice ? "Invoice & Audit:" : "Reconcile:"} ${esc(item.description)}</h2>
            <p>Intake Date: ${esc((item.enteredAt || item.entered_at || "").slice(0,10) || "—")} · ${esc(item.category)} · ${esc(item.subcategory)} · Current Stock: <strong>${item.quantity} ${esc(item.unit)}</strong>${item.packDimension ? ` · ${esc(item.packDimension)}` : ""}</p>
          </div>
        </div>
        <button type="button" class="button secondary" data-page="selection">← Back to Queue</button>
      </div>

      <form id="reconcile-form" style="margin-top:14px">
        <div class="section-title blue">Supplier & Invoice Details</div>
        <div class="form-grid">
          <div class="field">
            <label>Invoice Date *</label>
            <input id="inv-date" type="date" value="${esc(d.invoiceDate)}" required>
            <label style="margin-top:8px">Reconciliation Date *</label>
            <input id="rec-date" type="date" value="${esc(d.reconciliationDate||todayDate())}" required>
          </div>
          <div class="field">
            <label>Invoice Number *</label>
            <input id="inv-number" value="${esc(d.invoiceNumber)}" placeholder="e.g. INV-2026-1001" required>
          </div>
          <div class="field">
            <label>Supplier / Vendor *</label>
            <input id="inv-supplier" list="supplier-presets" value="${esc(d.supplier)}" placeholder="Enter supplier name" required>
            <datalist id="supplier-presets">
              <option value="Sharma Traders Pvt Ltd"></option>
              <option value="Fresh Mart Wholesale"></option>
              <option value="National Agro Supplies"></option>
            </datalist>
          </div>
          <div class="field">
            <label>Purchase Method *</label>
            <select id="inv-method">
              ${["Direct Supplier", "Local Market", "Online Marketplace", "Wholesale Distributor"].map(
                (m) => `<option value="${esc(m)}" ${d.purchaseMethod === m ? "selected" : ""}>${esc(m)}</option>`
              ).join("")}
            </select>
          </div>
        </div>

        <div class="section-title amber">Financial Breakdown</div>
        <div class="form-grid">
          <div class="field">
            <label>Unit Price (₹ / ${esc(item.unit)})</label>
            <input id="rec-unit-price" type="number" min="0" step="0.01" value="${d.unitPrice === "" ? "" : esc(d.unitPrice)}" placeholder="Optional rate">
          </div>
          <div class="field">
            <label>Subtotal (₹) *</label>
            <input id="rec-subtotal" type="number" min="0" step="0.01" value="${esc(d.subtotal)}" required>
          </div>
          <div class="field">
            <label>Discount (₹)</label>
            <input id="rec-discount" type="number" min="0" step="0.01" value="${esc(d.discount)}">
          </div>
          <div class="field">
            <label>Tax / GST (₹)</label>
            <input id="rec-tax" type="number" min="0" step="0.01" value="${esc(d.taxAmount)}">
          </div>
          <div class="field full">
            <label>Other Charges / Freight (₹)</label>
            <input id="rec-other" type="number" min="0" step="0.01" value="${esc(d.otherCharges)}">
          </div>
        </div>

        <div class="financial-summary">
          <div class="money-card total">
            <small>Total Invoice Amount</small>
            <strong id="rec-summary-total">${money(total)}</strong>
          </div>
          <div class="money-card">
            <small>Total Paid</small>
            <strong id="rec-summary-paid">${money(paid)}</strong>
          </div>
          <div class="money-card outstanding">
            <small>Outstanding Balance</small>
            <strong id="rec-summary-outstanding" style="${outstanding < -0.01 ? "color:var(--danger)" : ""}">${money(outstanding)}</strong>
          </div>
        </div>

        <div class="section-title purple" style="justify-content:space-between">
          <span>Payment Details</span>
          <button type="button" class="button secondary" style="min-height:36px;padding:4px 10px;font-size:11.5px" id="add-payment-btn">＋ Add Split Payment</button>
        </div>
        <div class="payment-list" id="payment-list-container">
          ${state.payments.length === 0 ? `<div class="empty" style="padding:18px 10px">No payments added yet. Add a payment entry before marking as reconciled.</div>` : state.payments.map((p, idx) => `
            <div class="payment-edit-card" data-payment-idx="${idx}">
              <div class="payment-edit-head">
                <span>Payment #${idx + 1}</span>
                <button type="button" class="button danger" style="min-height:34px;padding:3px 9px;font-size:11px" data-remove-payment="${idx}">Remove</button>
              </div>
              <div class="form-grid">
                <div class="field">
                  <label>Date *</label>
                  <input type="date" data-pay-field="paymentDate" data-idx="${idx}" value="${esc(p.paymentDate)}" required>
                </div>
                <div class="field">
                  <label>Amount (₹) *</label>
                  <input type="number" min="0.01" step="0.01" data-pay-field="amount" data-idx="${idx}" value="${esc(p.amount)}" required>
                </div>
                <div class="field">
                  <label>Method *</label>
                  <select data-pay-field="paymentMethod" data-idx="${idx}">
                    ${["UPI", "NEFT", "Bank Transfer", "Cash", "Card", "Cheque"].map(
                      (m) => `<option value="${esc(m)}" ${p.paymentMethod === m ? "selected" : ""}>${esc(m)}</option>`
                    ).join("")}
                  </select>
                </div>
                <div class="field">
                  <label>Source *</label>
                  <input data-pay-field="paymentSource" data-idx="${idx}" value="${esc(p.paymentSource)}" placeholder="e.g. Business Bank A/c" required>
                </div>
                <div class="field full">
                  <label>Transaction Reference</label>
                  <input data-pay-field="transactionReference" data-idx="${idx}" value="${esc(p.transactionReference || "")}" placeholder="UTR / Receipt / Cheque #">
                </div>
              </div>
            </div>
          `).join("")}
        </div>

        <div class="section-title">Reconciliation Status & Stock Match</div>
        <div class="form-grid">
          <div class="field">
            <label>Physical Quantity Verified (${esc(item.unit)}) *</label>
            <input id="rec-verified-qty" value="${esc(d.verifiedQuantity)}" type="number" min="0" step="0.01" required>
            <div class="variance-note" id="rec-qty-variance">
              ${Math.abs(diff) > 0.0001
                ? `Variance vs recorded (${item.quantity} ${esc(item.unit)}): ${diff > 0 ? "+" : ""}${diff} ${esc(item.unit)} (logged automatically on save)`
                : "Matches recorded intake quantity"}
            </div>
          </div>
          <div class="field">
            <label>Update Status to *</label>
            <select id="reconcile-status">
              <option value="reconciled" ${d.status === "reconciled" ? "selected" : ""}>Reconciled (Matched & Paid)</option>
              <option value="pending" ${d.status === "pending" ? "selected" : ""}>Pending Further Verification</option>
            </select>
          </div>
          <div class="field full">
            <label>Reconciliation Notes</label>
            <textarea id="reconcile-notes" placeholder="Invoice match remarks, quality seal verification...">${esc(d.notes)}</textarea>
          </div>
        </div>

        <div class="form-actions">
          <button type="button" class="button secondary" data-page="selection" style="flex:1">Cancel</button>
          <button type="submit" class="button primary" style="flex:2">
            ${d.hasExistingInvoice ? "Update Reconciliation" : "Confirm & Save Reconciliation"}
          </button>
        </div>
      </form>

      <div class="section-title blue" style="margin-top:26px">Stock Adjustment & Movement History</div>
      <form id="stock-adjust-form" style="margin-bottom:14px">
        <div class="form-grid">
          <div class="field">
            <label>Quantity Change (+/- ${esc(item.unit)}) *</label>
            <input id="adj-delta" type="number" step="0.1" placeholder="e.g. -2 or +5" required>
          </div>
          <div class="field">
            <label>Reason *</label>
            <input id="adj-reason" placeholder="e.g. Spoilage, Audit count, Restock" required>
          </div>
        </div>
        <div style="margin-top:10px;display:flex;justify-content:flex-end">
          <button type="submit" class="button secondary">Record Stock Adjustment</button>
        </div>
      </form>

      <div>
        ${movements.length === 0 ? `<div class="empty" style="padding:14px">No stock movements recorded.</div>` : movements.map((m) => {
          const delta = Number(m.quantityDelta ?? m.quantity_delta ?? 0);
          return `
            <div class="movement-row">
              <div>
                <strong>${esc(m.reason)}</strong>
                <div style="font-size:11px;color:var(--muted)">${esc(m.createdAt || m.created_at || "")}${m.referenceId ? ` · Ref: ${esc(m.referenceId)}` : ""}</div>
              </div>
              <span class="movement-delta ${delta >= 0 ? "pos" : "neg"}">${delta >= 0 ? "+" : ""}${delta} ${esc(item.unit)}</span>
            </div>
          `;
        }).join("")}
      </div>
    </div>
  `;
}

function adminCategoriesPanel() {
  if (!isAdminUser()) return "";
  const categories = state.categories || [];
  return `
    <div class="panel" style="margin-bottom:16px">
      <div class="detail-header" style="margin-bottom:12px">
        <div>
          <h3>Admin Panel · Categories</h3>
          <p style="font-size:12px;color:var(--muted)">Manage the live category and subcategory master data.</p>
        </div>
        <span class="badge reconciled">Admin only</span>
      </div>
      <form id="create-category-form" class="form-grid" style="margin-bottom:16px">
        <div class="field">
          <label>New category name *</label>
          <input name="categoryName" maxlength="80" required placeholder="e.g. Front Office Supplies" />
        </div>
        <div class="field">
          <label>Description</label>
          <input name="categoryDescription" maxlength="500" placeholder="Optional description" />
        </div>
        <div class="field full" style="display:flex;justify-content:flex-end">
          <button type="submit" class="button primary">＋ Add Category</button>
        </div>
      </form>
      <div style="display:grid;gap:12px">
        ${categories.length ? categories.map((category) => `
          <section class="category-admin-card" style="border:1px solid var(--line);border-radius:12px;padding:14px;background:#fbfdfc">
            <form data-category-update-form="${esc(category.id)}" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:8px;align-items:end">
              <div class="field">
                <label>Category name</label>
                <input name="categoryName" maxlength="80" required value="${esc(category.name)}" />
              </div>
              <div class="field">
                <label>Description</label>
                <input name="categoryDescription" maxlength="500" value="${esc(category.description || "")}" />
              </div>
              <div style="display:flex;gap:7px;flex-wrap:wrap">
                <button type="submit" class="button secondary">Save Category</button>
                <button type="button" class="button danger" data-delete-category="${esc(category.id)}" data-category-label="${esc(category.name)}">Delete</button>
              </div>
            </form>
            <div style="margin:13px 0 8px;font-size:12px;font-weight:700;color:var(--muted)">SUBCATEGORIES · ${category.subcategories.length}</div>
            <form data-subcategory-create-form="${esc(category.name)}" style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px">
              <input name="subcategoryName" maxlength="100" required placeholder="New subcategory name" style="flex:1;min-width:180px" />
              <button type="submit" class="button secondary">＋ Add</button>
            </form>
            <div style="display:grid;gap:7px">
              ${category.subcategories.map((subcategory) => `
                <form data-subcategory-update-form="${esc(subcategory.id)}" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
                  <input name="subcategoryName" maxlength="100" required value="${esc(subcategory.name)}" style="flex:1;min-width:160px" />
                  <button type="submit" class="button secondary" style="min-height:36px;padding:7px 10px">Save</button>
                  <button type="button" class="button danger" style="min-height:36px;padding:7px 10px" data-delete-subcategory="${esc(subcategory.id)}" data-subcategory-label="${esc(subcategory.name)}">Delete</button>
                </form>
              `).join("")}
            </div>
          </section>
        `).join("") : '<div class="empty">No categories exist yet. Add your first category above.</div>'}
      </div>
      <p style="margin-top:12px;font-size:11.5px;color:var(--muted)">Deletion is blocked when inventory items or team assignments still reference a category or subcategory. All changes are audited.</p>
    </div>
  `;
}

function accountPage() {
  const isAdmin = isAdminUser();
  const roleLabel = isAdmin
    ? "Administrator"
    : state.user.role === "manager"
      ? "Warehouse Manager"
      : `Category User (${esc(state.user.assignedCategory)})`;
  const categoryOptions = Object.keys(state.subcategories);

  return `
    <div class="panel" style="margin-bottom:16px">
      <div class="detail-header">
        <div>
          <h2>${esc(state.user.fullName)}</h2>
          <p>${esc(state.user.username)} · ${esc(state.user.email)} · ${roleLabel}</p>
        </div>
        <button type="button" class="button danger" id="logout-btn">Sign Out</button>
      </div>
    </div>

    <div class="panel" style="margin-bottom:16px">
      <div class="subcat-label-row" style="margin-bottom:10px">
        <strong style="font-size:15px">Remote API & Offline Sync Queue</strong>
        <span style="font-size:11.5px;color:var(--muted)">${state.syncQueue.length} pending</span>
      </div>
      <div class="field" style="margin-bottom:10px">
        <label>Remote Backend API URL (for Android APK / remote server)</label>
        <input id="settings-api-base" value="${esc(state.apiBaseUrl)}" placeholder="https://your-stockwise-api.run.app (blank = same-origin)" />
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px">
        <button type="button" class="button secondary" id="settings-save-url-btn" style="flex:1">Save URL</button>
        <button type="button" class="button secondary" id="settings-test-url-btn" style="flex:1">Test Connection</button>
        <button type="button" class="button primary" id="settings-sync-now-btn" style="flex:1" ${state.syncing || state.syncQueue.length === 0 ? "disabled" : ""}>
          ${state.syncing ? "Syncing..." : `Sync Queue (${state.syncQueue.length})`}
        </button>
      </div>
      ${state.connectionTestResult ? `
        <div style="margin-bottom:12px;font-size:12px;font-weight:600;color:${state.connectionTestResult.ok ? "var(--green-dark)" : "var(--danger)"}">
          ${esc(state.connectionTestResult.message)}
        </div>
      ` : ""}

      ${state.syncQueue.length === 0 ? `
        <div style="font-size:12.5px;color:var(--muted)">All mutations are synced with the SQLite server.</div>
      ` : state.syncQueue.map((q, idx) => `
        <div class="queue-item-card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
            <strong>${esc(q.label || q.type)}</strong>
            <button type="button" class="button danger" style="min-height:30px;padding:2px 8px;font-size:11px" data-discard-queue="${idx}">Discard</button>
          </div>
          <div style="color:var(--muted);margin-top:3px">${esc(q.method)} ${esc(q.path)} · ${esc(q.createdAt)}</div>
          ${q.lastError ? `<div style="color:var(--danger);margin-top:4px;font-weight:600">Error: ${esc(q.lastError)}</div>` : ""}
        </div>
      `).join("")}
    </div>

    ${isAdmin ? adminCategoriesPanel() : ""}
    ${isAdmin ? `<div class="panel" style="margin-bottom:16px"><h3 style="margin-bottom:10px">Package Types (Admin Only)</h3>
      ${state.packageTypes.map(p=>`<div class="movement-row"><strong>${esc(p.name)}</strong><div style="display:flex;gap:6px"><button class="button secondary" data-package-edit="${p.id}">Rename</button><button class="button danger" data-package-disable="${p.id}">Deactivate</button></div></div>`).join("")}
      <form id="create-package-type-form" style="display:flex;gap:8px;margin-top:12px"><input name="name" placeholder="New package type" required maxlength="80"><button class="button primary" type="submit">Add</button></form></div>` : ""}
    ${isAdmin ? `
      <div class="panel">
        <h3 style="margin-bottom:12px">Team Accounts (Admin Only)</h3>
        <div style="margin-bottom:16px">
          ${state.usersList.map((u) => {
            const uRole = u.role === "admin" ? "Admin" : u.role === "manager" ? "Manager" : "Category User";
            const uScope = u.role === "category_user" ? `Category: ${esc(u.assignedCategory || "-")}` : uRole;
            return `
            <div class="movement-row">
              <div>
                <strong>${esc(u.fullName)}</strong> (${esc(u.username)})${u.isActive === false ? ' <span style="color:var(--danger);font-size:11px">[Deactivated]</span>' : ""}
                <div style="font-size:11px;color:var(--muted)">${esc(u.email)} · ${uScope}</div>
              </div>
              <span class="badge ${u.role === "category_user" ? "review" : "reconciled"}">${uRole}</span>
            </div>
          `;
          }).join("")}
        </div>

        <h4 style="margin:0 0 10px;font-size:13.5px">Add New Team Member</h4>
        <form id="create-user-form">
          <div class="form-grid">
            <div class="field">
              <label>Full Name *</label>
              <input id="new-user-fullname" required />
            </div>
            <div class="field">
              <label>Username *</label>
              <input id="new-user-username" minlength="3" required />
            </div>
            <div class="field">
              <label>Email *</label>
              <input id="new-user-email" type="email" required />
            </div>
            <div class="field">
              <label>Password (8+ chars, upper, lower, number/symbol) *</label>
              <input id="new-user-password" type="password" minlength="8" required />
            </div>
            <div class="field">
              <label>Role *</label>
              <select id="new-user-role">
                <option value="category_user">Category User</option>
                <option value="manager">Manager</option>
                <option value="admin">Admin</option>
              </select>
            </div>
            <div class="field">
              <label>Assigned Category</label>
              <select id="new-user-category">
                ${categoryOptions.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join("")}
              </select>
            </div>
          </div>
          <div style="margin-top:12px;display:flex;justify-content:flex-end">
            <button type="submit" class="button primary">Create Account</button>
          </div>
        </form>
      </div>
    ` : ""}
  `;
}

// Media Audio Recording & Image Compression
function compressImageFile(file, maxDim = 800, quality = 0.72) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Failed to read image"));
    reader.onload = (ev) => {
      const img = new Image();
      img.onerror = () => resolve(ev.target.result);
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) return resolve(ev.target.result);
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL("image/jpeg", quality));
      };
      img.src = ev.target.result;
    };
    reader.readAsDataURL(file);
  });
}

async function startVoiceRecording(targetField) {
  syncIntakeDraftFromDom();
  try {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      throw new Error("Microphone recording unavailable in this WebView");
    }
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    state.recording.chunks = [];
    const mediaRecorder = new MediaRecorder(stream);
    state.recording.recorder = mediaRecorder;
    state.recording.active = true;
    state.recording.target = targetField;
    state.recording.timer = 0;

    mediaRecorder.ondataavailable = (e) => {
      if (e.data.size > 0) state.recording.chunks.push(e.data);
    };

    mediaRecorder.onstop = async () => {
      clearInterval(state.recording.intervalId);
      stream.getTracks().forEach((track) => track.stop());
      const audioBlob = new Blob(state.recording.chunks, { type: mediaRecorder.mimeType || "audio/webm" });
      await processRecordedAudio(audioBlob, targetField);
    };

    mediaRecorder.start();
    render();
    state.recording.intervalId = setInterval(() => {
      state.recording.timer += 1;
      const timerEl = document.querySelector("#voice-recording-timer");
      if (timerEl) {
        timerEl.textContent = String(state.recording.timer);
      }
    }, 1000);
  } catch (err) {
    console.error("Microphone access error:", err);
    showToast("Microphone access denied or unavailable");
    state.recording.active = false;
    render();
  }
}

function stopVoiceRecording() {
  syncIntakeDraftFromDom();
  if (state.recording.recorder && state.recording.recorder.state !== "inactive") {
    state.recording.recorder.stop();
  }
  state.recording.active = false;
  clearInterval(state.recording.intervalId);
  render();
}

function applyAiIntakeFields(result) {
  if (result.description) state.intakeDraft.description = result.description;
  if (
    hasBusinessWideAccess() &&
    result.category &&
    state.subcategories[result.category]
  ) {
    state.intakeCategory = result.category;
  }
  if (result.subcategory) {
    const subs = state.subcategories[state.intakeCategory] || [];
    const match = subs.find((s) => s.toLowerCase() === String(result.subcategory).toLowerCase());
    if (match) state.intakeSubcategory = match;
  }
  if (result.quantity) state.intakeDraft.quantity = result.quantity;
  if (result.unit) state.intakeDraft.unit = result.unit;
  if (result.location) state.intakeDraft.location = result.location;
  if (result.notes) state.intakeDraft.notes = result.notes;
}

async function processRecordedAudio(audioBlob, targetField) {
  showToast("Transcribing audio...");
  try {
    const reader = new FileReader();
    reader.readAsDataURL(audioBlob);
    reader.onloadend = async () => {
      try {
        const base64Audio = reader.result;
        if (targetField === "whole_intake") {
          const result = await api("/ai/analyze-voice", {
            method: "POST",
            body: JSON.stringify({ audioData: base64Audio, mimeType: audioBlob.type })
          });
          applyAiIntakeFields(result);
          showToast("AI auto-populated intake fields from voice");
          render();
        } else {
          const result = await api("/ai/transcribe-voice", {
            method: "POST",
            body: JSON.stringify({ audioData: base64Audio, mimeType: audioBlob.type })
          });
          if (targetField === "description") {
            state.intakeDraft.description = result.text || "";
          } else if (targetField === "notes") {
            state.intakeDraft.notes = result.text || "";
          }
          showToast("Voice transcribed");
          render();
        }
      } catch (innerErr) {
        showError(innerErr);
      }
    };
  } catch (err) {
    showError(err);
  }
}

async function analyzeUploadedImage() {
  if (!state.intakeImage) return;
  syncIntakeDraftFromDom();
  state.aiAnalyzing = true;
  render();
  showToast("AI analyzing product packaging/label...");

  try {
    const result = await api("/ai/analyze-image", {
      method: "POST",
      body: JSON.stringify({ imageData: state.intakeImage, mimeType: "image/jpeg" })
    });
    applyAiIntakeFields(result);
    showToast("AI auto-filled fields from image");
  } catch (err) {
    showError(err);
  } finally {
    state.aiAnalyzing = false;
    render();
  }
}

async function openReconciliationForItem(itemId) {
  const found = state.items.find((item) => item.id === itemId);
  if (!found) return;
  state.selectedItem = found;

  try {
    const detail = await api(`/items/${encodeURIComponent(itemId)}`);
    state.selectedDetail = detail;
    const item = detail.item;
    state.selectedItem = item;
    const inv = detail.invoice;

    if (inv) {
      state.reconcileDraft = {
        hasExistingInvoice: true,
        invoiceNumber: inv.invoiceNumber || inv.invoice_number || "",
        invoiceDate: inv.invoiceDate || inv.invoice_date || todayDate(),
        reconciliationDate: (item.reconciledAt || item.reconciled_at || todayDate()).slice(0,10),
        supplier: inv.supplier || "",
        purchaseMethod: inv.purchaseMethod || inv.purchase_method || "Direct Supplier",
        unitPrice: inv.unitPrice ?? inv.unit_price ?? "",
        subtotal: Number(inv.subtotal ?? inv.totalAmount ?? inv.total_amount ?? 0),
        discount: Number(inv.discount ?? 0),
        taxAmount: Number(inv.taxAmount ?? inv.tax_amount ?? 0),
        otherCharges: Number(inv.otherCharges ?? inv.other_charges ?? 0),
        verifiedQuantity: Number(inv.verifiedQuantity ?? inv.verified_quantity ?? item.quantity),
        notes: inv.notes || "",
        status: item.status || "reconciled"
      };
      state.payments = (detail.payments || []).map((p) => ({
        paymentDate: p.paymentDate || p.payment_date || todayDate(),
        paymentMethod: p.paymentMethod || p.payment_method || "UPI",
        paymentSource: p.paymentSource || p.payment_source || "Business Bank A/c",
        amount: Number(p.amount || 0),
        transactionReference: p.transactionReference || p.transaction_reference || ""
      }));
    } else {
      state.reconcileDraft = {
        hasExistingInvoice: false,
        invoiceNumber: "",
        invoiceDate: todayDate(),
        reconciliationDate: todayDate(),
        supplier: "",
        purchaseMethod: "Direct Supplier",
        unitPrice: "",
        subtotal: 0,
        discount: 0,
        taxAmount: 0,
        otherCharges: 0,
        verifiedQuantity: Number(item.quantity || 0),
        notes: "",
        status: "reconciled"
      };
      state.payments = [];
    }

    state.page = "reconciliation";
    render();
  } catch (err) {
    showError(err);
  }
}

async function testServerConnection(inputSelector) {
  const input = document.querySelector(inputSelector);
  try {
    const normalized = normalizeApiBase(input?.value || "");
    if (isCapacitorNative() && !normalized) {
      throw new Error("Android production builds require an HTTPS backend URL (https://...).");
    }
    if (isHostedRemoteWeb() && isLocalhostUrl(normalized)) {
      throw new Error("Cannot reach http://localhost from a hosted HTTPS web page. Clear the URL (leave blank) for same-origin web.");
    }
    state.apiBaseUrl = normalized;
    localStorage.setItem(STORAGE_KEYS.apiBase, normalized);
    const res = await safeFetch(getHealthUrl());
    const data = await res.json();
    if (!res.ok || !data?.ok) {
      throw new Error(data?.error || `Server returned HTTP ${res.status}`);
    }
    state.connectionTestResult = { ok: true, message: `Connected (${data.database || "sqlite"})` };
    await bootstrapAuthState();
  } catch (err) {
    const rawMsg = err?.message || "Connection failed";
    const friendlyMsg =
      rawMsg === "Failed to fetch" && isLocalhostUrl(input?.value || state.apiBaseUrl)
        ? "Cannot reach localhost:3000 from this device/browser. Clear the field for same-origin web, or use your https://... server URL on Android."
        : rawMsg;
    state.connectionTestResult = { ok: false, message: friendlyMsg };
    render();
  }
}

function saveServerBaseUrl(inputSelector) {
  const input = document.querySelector(inputSelector);
  try {
    const normalized = normalizeApiBase(input?.value || "");
    if (isCapacitorNative() && !normalized) {
      throw new Error("Android production builds require an HTTPS backend URL (https://...).");
    }
    if (isHostedRemoteWeb() && isLocalhostUrl(normalized)) {
      throw new Error("Leave Backend Server URL blank on hosted web preview (localhost:3000 is blocked on HTTPS pages).");
    }
    state.apiBaseUrl = normalized;
    localStorage.setItem(STORAGE_KEYS.apiBase, normalized);
    state.connectionTestResult = { ok: true, message: normalized ? `Saved: ${normalized}` : "Using same-origin server" };
    render();
    showToast("Server URL saved");
  } catch (err) {
    state.connectionTestResult = { ok: false, message: err.message || "Invalid Server URL" };
    render();
    showError(err);
  }
}

async function resetToSameOriginWeb() {
  state.apiBaseUrl = "";
  try {
    localStorage.removeItem(STORAGE_KEYS.apiBase);
  } catch (_) {}
  const authInput = document.querySelector("#auth-api-base");
  if (authInput) authInput.value = "";
  await testServerConnection("#auth-api-base");
}

function bindEvents() {
  // Auth / Setup Forms
  document.querySelector("#setup-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const payload = {
        fullName: document.querySelector("#setup-fullname").value.trim(),
        username: document.querySelector("#setup-username").value.trim(),
        email: document.querySelector("#setup-email").value.trim(),
        password: document.querySelector("#setup-password").value
      };
      const res = await api("/auth/setup", { method: "POST", body: JSON.stringify(payload) });
      state.authToken = res.token;
      state.user = res.user;
      state.setupRequired = false;
      state.page = "dashboard";
      loadSyncQueue();
      await refreshAppData();
      render();
      showToast(`Welcome, ${res.user.fullName}`);
    } catch (err) {
      showError(err);
    }
  });

  document.querySelector("#login-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const identifier = document.querySelector("#login-identifier").value.trim();
      const password = document.querySelector("#login-password").value;
      const res = await api("/auth/login", {
        method: "POST",
        body: JSON.stringify({ identifier, password })
      });
      state.authToken = res.token;
      state.user = res.user;
      state.page = "dashboard";
      loadSyncQueue();
      await refreshAppData();
      render();
      if (state.syncQueue.length > 0) {
        flushSyncQueue().catch(() => {});
      }
      showToast(`Signed in as ${res.user.fullName}`);
    } catch (err) {
      showError(err);
    }
  });

  document.querySelector("#save-api-base-btn")?.addEventListener("click", () => saveServerBaseUrl("#auth-api-base"));
  document.querySelector("#test-api-base-btn")?.addEventListener("click", () => testServerConnection("#auth-api-base"));
  document.querySelector("#reset-api-base-btn")?.addEventListener("click", resetToSameOriginWeb);
  document.querySelector("#settings-save-url-btn")?.addEventListener("click", () => saveServerBaseUrl("#settings-api-base"));
  document.querySelector("#settings-test-url-btn")?.addEventListener("click", () => testServerConnection("#settings-api-base"));
  document.querySelector("#settings-sync-now-btn")?.addEventListener("click", flushSyncQueue);
  document.querySelector("#banner-sync-btn")?.addEventListener("click", flushSyncQueue);

  document.querySelectorAll("[data-discard-queue]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = Number(btn.dataset.discardQueue);
      state.syncQueue.splice(idx, 1);
      saveSyncQueue();
      render();
    });
  });

  document.querySelector("#logout-btn")?.addEventListener("click", async () => {
    try {
      await api("/auth/logout", { method: "POST" }).catch(() => {});
    } finally {
      clearUserSessionState({ clearOfflineCaches: true });
      render();
      showToast("Signed out");
    }
  });

  document.querySelector("#create-package-type-form")?.addEventListener("submit",async e=>{e.preventDefault();try{const name=new FormData(e.target).get("name");await api("/package-types",{method:"POST",body:JSON.stringify({name})});await refreshAppData();render();showToast("Package type added");}catch(err){showError(err);}});
  document.querySelectorAll("[data-package-edit]").forEach(btn=>btn.addEventListener("click",async()=>{const p=state.packageTypes.find(x=>String(x.id)===String(btn.dataset.packageEdit));const name=window.prompt("Rename package type",p?.name||"");if(!name?.trim())return;try{await api(`/package-types/${btn.dataset.packageEdit}`,{method:"PATCH",body:JSON.stringify({name:name.trim()})});await refreshAppData();render();}catch(err){showError(err);}}));
  document.querySelectorAll("[data-package-disable]").forEach(btn=>btn.addEventListener("click",async()=>{if(!window.confirm("Deactivate this package type? Historical records will be preserved."))return;try{await api(`/package-types/${btn.dataset.packageDisable}`,{method:"DELETE"});await refreshAppData();render();}catch(err){showError(err);}}));
  document.querySelector("#create-user-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const role = document.querySelector("#new-user-role").value;
      const payload = {
        fullName: document.querySelector("#new-user-fullname").value.trim(),
        username: document.querySelector("#new-user-username").value.trim(),
        email: document.querySelector("#new-user-email").value.trim(),
        password: document.querySelector("#new-user-password").value,
        role,
        assignedCategory: role === "category_user" ? document.querySelector("#new-user-category").value : null
      };
      await api("/users", { method: "POST", body: JSON.stringify(payload) });
      state.usersList = await api("/users");
      render();
      showToast(`Created account ${payload.username}`);
    } catch (err) {
      showError(err);
    }
  });

  // Admin category and subcategory master-data actions
  document.querySelector("#create-category-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const name = form.querySelector('[name="categoryName"]').value.trim();
    const description = form.querySelector('[name="categoryDescription"]').value.trim();
    try {
      await api("/categories", { method: "POST", body: JSON.stringify({ name, description: description || null }) });
      await refreshAppData();
      render();
      showToast(`Created category "${name}"`);
    } catch (err) { showError(err); }
  });

  document.querySelectorAll("[data-category-update-form]").forEach((form) => {
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const id = form.dataset.categoryUpdateForm;
      const name = form.querySelector('[name="categoryName"]').value.trim();
      const description = form.querySelector('[name="categoryDescription"]').value.trim();
      try {
        await api(`/categories/${encodeURIComponent(id)}`, {
          method: "PATCH", body: JSON.stringify({ name, description: description || null })
        });
        await refreshAppData();
        render();
        showToast(`Updated category "${name}"`);
      } catch (err) { showError(err); }
    });
  });

  document.querySelectorAll("[data-delete-category]").forEach((button) => {
    button.addEventListener("click", async () => {
      const id = button.dataset.deleteCategory;
      const label = button.dataset.categoryLabel || "this category";
      if (!window.confirm(`Delete "${label}"? This is allowed only when no inventory items or team assignments use it.`)) return;
      try {
        await api(`/categories/${encodeURIComponent(id)}`, { method: "DELETE" });
        await refreshAppData();
        render();
        showToast(`Deleted category "${label}"`);
      } catch (err) { showError(err); }
    });
  });

  document.querySelectorAll("[data-subcategory-create-form]").forEach((form) => {
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const category = form.dataset.subcategoryCreateForm;
      const subcategory = form.querySelector('[name="subcategoryName"]').value.trim();
      try {
        await api("/subcategories", { method: "POST", body: JSON.stringify({ category, subcategory }) });
        await refreshAppData();
        render();
        showToast(`Added "${subcategory}" to ${category}`);
      } catch (err) { showError(err); }
    });
  });

  document.querySelectorAll("[data-subcategory-update-form]").forEach((form) => {
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const id = form.dataset.subcategoryUpdateForm;
      const name = form.querySelector('[name="subcategoryName"]').value.trim();
      try {
        await api(`/subcategories/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ name }) });
        await refreshAppData();
        render();
        showToast(`Updated subcategory "${name}"`);
      } catch (err) { showError(err); }
    });
  });

  document.querySelectorAll("[data-delete-subcategory]").forEach((button) => {
    button.addEventListener("click", async () => {
      const id = button.dataset.deleteSubcategory;
      const label = button.dataset.subcategoryLabel || "this subcategory";
      if (!window.confirm(`Delete subcategory "${label}"? This is allowed only when no inventory items use it.`)) return;
      try {
        await api(`/subcategories/${encodeURIComponent(id)}`, { method: "DELETE" });
        await refreshAppData();
        render();
        showToast(`Deleted subcategory "${label}"`);
      } catch (err) { showError(err); }
    });
  });

  // Navigation
  document.querySelectorAll("[data-page]").forEach((btn) => {
    btn.addEventListener("click", () => {
      syncIntakeDraftFromDom();
      state.page = btn.dataset.page;
      render();
    });
  });

  document.querySelectorAll("[data-queue-tab]").forEach(btn=>btn.addEventListener("click",()=>{
    state.queueTab=btn.dataset.queueTab;state.selectedItemIds=[];render();
  }));
  document.querySelectorAll("[data-bulk-mode]").forEach(btn=>btn.addEventListener("click",()=>{
    state.page=btn.dataset.bulkMode==="invoice"?"invoice-intake":"running-intake";render();
  }));
  document.querySelector("#invoice-bill-image")?.addEventListener("change",async e=>{
    const file=e.target.files?.[0];
    if(!file)return;
    if(!file.type.startsWith("image/")){showToast("Please choose an image file.");e.target.value="";return;}
    if(file.size>5*1024*1024){showToast("Bill image must be 5 MB or smaller.");e.target.value="";return;}
    state.invoiceBillImage=await new Promise((resolve,reject)=>{
      const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=reject;reader.readAsDataURL(file);
    });
    render();
  });
  document.querySelector("#remove-invoice-bill")?.addEventListener("click",()=>{state.invoiceBillImage=null;render();});
  document.querySelector("#invoice-intake-form")?.addEventListener("submit",async e=>{
    e.preventDefault();
    if(!state.invoiceBillImage){showToast("Upload the bill image before saving.");return;}
    const form=e.target;if(form.dataset.submitting==="true")return;form.dataset.submitting="true";
    const button=form.querySelector('button[type="submit"]');if(button)button.disabled=true;
    const data=Object.fromEntries(new FormData(form));
    try{
      await api("/invoice-intakes",{method:"POST",idempotencyKey:createIdempotencyKey(),body:JSON.stringify({
        intakeDate:data.intakeDate,supplierName:data.supplierName?.trim()||null,billImage:state.invoiceBillImage
      })});
      state.invoiceBillImage=null;state.page="selection";state.queueTab="invoices";
      await refreshAppData();render();showToast("Invoice added to the reconciliation queue.");
    }catch(err){showError(err);}
    finally{form.dataset.submitting="false";if(button)button.disabled=false;}
  });
  document.querySelectorAll("[data-reconcile-invoice-intake]").forEach(btn=>btn.addEventListener("click",async()=>{
    try{
      const row=await api("/invoice-intakes/"+encodeURIComponent(btn.dataset.reconcileInvoiceIntake));
      state.selectedInvoiceIntake=row;state.invoiceIntakeDraft=null;state.invoiceIntakePayments=[];
      state.page="invoice-reconciliation";render();
    }catch(err){showError(err);}
  }));
  const invoiceRecForm=document.querySelector("#invoice-intake-reconcile-form");
  if(invoiceRecForm){
    const sync=()=>{
      const d=state.invoiceIntakeDraft;if(!d)return;
      const fd=new FormData(invoiceRecForm);
      for(const key of ["supplierName","invoiceNumber","invoiceDate","purchaseMethod","notes"])if(fd.has(key))d[key]=fd.get(key);
      for(const key of ["subtotal","discount","taxAmount","otherCharges"])if(fd.has(key))d[key]=Number(fd.get(key)||0);
      document.querySelectorAll("[data-invoice-pay-field]").forEach(el=>{
        const i=Number(el.dataset.idx),key=el.dataset.invoicePayField;
        if(state.invoiceIntakePayments[i])state.invoiceIntakePayments[i][key]=key==="amount"?Number(el.value||0):el.value;
      });
      const totals=invoiceIntakeTotals();
      const ids={"#invoice-intake-total":money(totals.total),"#invoice-intake-paid":money(totals.paid),"#invoice-intake-outstanding":money(totals.outstanding)};
      Object.entries(ids).forEach(([sel,val])=>{const el=document.querySelector(sel);if(el)el.textContent=val;});
    };
    invoiceRecForm.querySelectorAll("input,select,textarea").forEach(el=>{el.addEventListener("input",sync);el.addEventListener("change",sync);});
    document.querySelector("#invoice-intake-add-payment")?.addEventListener("click",()=>{
      sync();const totals=invoiceIntakeTotals();
      state.invoiceIntakePayments.push({paymentDate:todayDate(),paymentMethod:"UPI",paymentSource:"Business Bank A/c",amount:Math.max(0,totals.outstanding),transactionReference:""});
      render();
    });
    document.querySelectorAll("[data-invoice-pay-field]").forEach(el=>{el.addEventListener("input",sync);el.addEventListener("change",sync);});
    document.querySelectorAll("[data-invoice-intake-remove-payment]").forEach(btn=>btn.addEventListener("click",()=>{
      sync();state.invoiceIntakePayments.splice(Number(btn.dataset.invoiceIntakeRemovePayment),1);render();
    }));
    invoiceRecForm.addEventListener("submit",async e=>{
      e.preventDefault();if(e.target.dataset.submitting==="true")return;sync();
      const d=state.invoiceIntakeDraft,totals=invoiceIntakeTotals();
      if(totals.paid>totals.total+0.01){showToast("Total payments cannot exceed the invoice amount.");return;}
      e.target.dataset.submitting="true";const submit=e.target.querySelector('button[type="submit"]');if(submit)submit.disabled=true;
      try{
        await api("/invoice-intakes/"+encodeURIComponent(d.id)+"/reconcile",{method:"PUT",idempotencyKey:createIdempotencyKey(),body:JSON.stringify({
          supplierName:String(d.supplierName||"").trim()||null,
          invoiceNumber:d.invoiceNumber,invoiceDate:d.invoiceDate,purchaseMethod:d.purchaseMethod,
          subtotal:totals.subtotal,discount:Number(d.discount||0),taxAmount:Number(d.taxAmount||0),
          otherCharges:Number(d.otherCharges||0),totalAmount:totals.total,
          payments:state.invoiceIntakePayments.map(p=>({...p,amount:Number(p.amount)})),notes:d.notes||null
        })});
        await refreshAppData();state.selectedInvoiceIntake=null;state.invoiceIntakeDraft=null;state.invoiceIntakePayments=[];
        state.page="selection";state.queueTab="invoices";render();showToast("Invoice reconciliation saved.");
      }catch(err){showError(err);}
      finally{e.target.dataset.submitting="false";if(submit)submit.disabled=false;}
    });
  }

  document.querySelectorAll("[data-reconcile]").forEach((btn) => btn.addEventListener("click", () => openReconciliationForItem(btn.dataset.reconcile)));
  document.querySelectorAll("[data-select-item]").forEach(el => el.addEventListener("change", () => {
    const id=el.dataset.selectItem; state.selectedItemIds=el.checked?[...new Set([...state.selectedItemIds,id])]:state.selectedItemIds.filter(x=>x!==id); render();
  }));
  document.querySelector("[data-select-all]")?.addEventListener("change",e=>{
    const q=(state.searchQuery||"").toLowerCase();
    const ids=visibleItems().filter(item=>item.status==="pending"&&(!q||[item.description,item.category,item.subcategory,item.location,item.notes].some(v=>String(v||"").toLowerCase().includes(q)))).map(item=>item.id);
    state.selectedItemIds=e.target.checked?[...new Set([...state.selectedItemIds,...ids])]:state.selectedItemIds.filter(id=>!ids.includes(id));render();
  });
  document.querySelectorAll("[data-batch-action]").forEach(btn=>btn.addEventListener("click",async()=>{
    const action=btn.dataset.batchAction;
    if(action==="count"){showToast(`${state.selectedItemIds.length} entries selected`);return;}
    if(action==="clear"){state.selectedItemIds=[];render();return;}
    const ids=state.selectedItemIds.filter(id=>state.items.some(item=>item.id===id&&item.status==="pending"));
    if(!ids.length){state.selectedItemIds=[];render();return;}
    if(action==="single-invoice"){state.page="batch-invoice";render();return;}
    state.batchQueue=ids.slice();const first=state.batchQueue.shift();if(first)await openReconciliationForItem(first);
  }));
  const batchForm=document.querySelector("#batch-invoice-form");
  if(batchForm){
    const syncAndUpdate=()=>{syncBatchInvoiceDraftFromDom();updateBatchInvoiceSummaryDom();};
    batchForm.querySelectorAll("input,select,textarea").forEach(el=>{
      el.addEventListener("input",syncAndUpdate);
      el.addEventListener("change",syncAndUpdate);
    });
    document.querySelector("#batch-add-payment-btn")?.addEventListener("click",()=>{
      syncBatchInvoiceDraftFromDom();
      const {outstanding}=computeBatchInvoiceTotals();
      state.batchPayments.push({
        paymentDate:todayDate(),
        paymentMethod:state.batchPayments.length?"Cash":"UPI",
        paymentSource:state.batchPayments.length?"Petty Cash":"Business Bank A/c",
        amount:outstanding>0?outstanding:0,
        transactionReference:""
      });
      render();
    });
    document.querySelectorAll("[data-batch-pay-field]").forEach(el=>{
      const update=()=>{syncBatchInvoiceDraftFromDom();updateBatchInvoiceSummaryDom();};
      el.addEventListener("input",update);
      el.addEventListener("change",update);
    });
    document.querySelectorAll("[data-batch-remove-payment]").forEach(btn=>{
      btn.addEventListener("click",()=>{
        syncBatchInvoiceDraftFromDom();
        state.batchPayments.splice(Number(btn.dataset.batchRemovePayment),1);
        render();
      });
    });
  }

  batchForm?.addEventListener("submit",async e=>{
    e.preventDefault();
    const form=e.target;
    if(form.dataset.submitting==="true")return;
    syncBatchInvoiceDraftFromDom();
    const draft=state.batchInvoiceDraft;
    const selected=state.items.filter(item=>draft?.selectedIds.includes(item.id)&&item.status==="pending");
    if(!draft||!selected.length){showToast("The selected queue entries are no longer available.");return;}
    form.dataset.submitting="true";
    const submit=form.querySelector('button[type="submit"]');if(submit)submit.disabled=true;
    try{
      const subtotal=round2(draft.lines.reduce((sum,line)=>sum+Number(line.invoiceQuantity||0)*Number(line.unitPrice||0),0));
      const discount=round2(draft.discount),taxAmount=round2(draft.taxAmount),otherCharges=round2(draft.otherCharges);
      const totalAmount=round2(subtotal-discount+taxAmount+otherCharges);
      if(totalAmount<0)throw new Error("Discount cannot exceed the invoice charges.");
      const payments=state.batchPayments.map(p=>({
        paymentDate:p.paymentDate,
        paymentMethod:p.paymentMethod,
        paymentSource:String(p.paymentSource||"").trim(),
        amount:Number(p.amount),
        transactionReference:p.transactionReference?String(p.transactionReference).trim():null
      }));
      const lines=selected.map(item=>{
        const line=draft.lines.find(x=>x.inventoryItemId===item.id);
        if(!line)throw new Error("A selected item is missing its invoice line.");
        return {
          inventoryItemId:item.id,
          invoicedQuantity:Number(line.invoiceQuantity),
          receivedQuantity:Number(line.verifiedQuantity),
          unit:item.unit,
          unitPrice:Number(line.unitPrice),
          verificationStatus:Math.abs(Number(line.verifiedQuantity)-Number(line.invoiceQuantity))<0.0001?"verified":"discrepancy"
        };
      });
      await api("/invoices",{
        method:"POST",
        idempotencyKey:createIdempotencyKey(),
        body:JSON.stringify({
          invoiceNumber:String(draft.invoiceNumber||"").trim(),
          invoiceDate:draft.invoiceDate,
          reconciliationDate:draft.reconciliationDate || todayDate(),
          supplier:String(draft.supplier||"").trim(),
          purchaseMethod:draft.purchaseMethod,
          subtotal,discount,taxAmount,otherCharges,totalAmount,
          notes:draft.notes?String(draft.notes).trim():null,
          lines,payments,finalizeItems:true
        })
      });
      await refreshAppData();
      state.selectedItemIds=[];state.batchQueue=[];state.batchInvoiceDraft=null;state.batchPayments=[];state.page="selection";render();
      showToast("Shared invoice, payments and reconciliation saved");
    }catch(err){showError(err);}
    finally{form.dataset.submitting="false";if(submit)submit.disabled=false;}
  });

  // Intake bindings
  ["#intake-date", "#intake-desc", "#intake-qty-input", "#intake-unit", "#intake-location", "#intake-number-units", "#intake-package-type", "#intake-notes", "#intake-subcategory-select"].forEach((sel) => {
    document.querySelector(sel)?.addEventListener("input", syncIntakeDraftFromDom);
    document.querySelector(sel)?.addEventListener("change", syncIntakeDraftFromDom);
  });

  document.querySelectorAll("[data-step]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const input = document.querySelector("#intake-qty-input");
      if (input) {
        const delta = parseFloat(btn.dataset.step);
        const current = parseFloat(input.value) || 0;
        const next = Math.max(0.1, Number((current + delta).toFixed(2)));
        input.value = next;
        state.intakeDraft.quantity = next;
      }
    });
  });

  document.querySelector("#intake-category-select")?.addEventListener("change", (e) => {
    syncIntakeDraftFromDom();
    state.intakeCategory = e.target.value;
    const subs = state.subcategories[state.intakeCategory] || [];
    state.intakeSubcategory = subs[0] || "";
    render();
  });

  document.querySelector("#toggle-subcat-creator")?.addEventListener("click", () => {
    syncIntakeDraftFromDom();
    state.showSubcatCreator = !state.showSubcatCreator;
    render();
  });

  document.querySelector("#save-new-subcat-btn")?.addEventListener("click", async () => {
    syncIntakeDraftFromDom();
    const input = document.querySelector("#new-subcat-input");
    const name = (input?.value || "").trim();
    if (!name) return showToast("Enter subcategory name");

    const payload = { category: state.intakeCategory, subcategory: name };
    const idempotencyKey = createIdempotencyKey();
    try {
      await api("/subcategories", { method: "POST", body: JSON.stringify(payload), idempotencyKey });
      await refreshAppData();
      state.intakeSubcategory = name;
      state.showSubcatCreator = false;
      render();
      showToast(`Added subcategory "${name}"`);
    } catch (err) {
      if (err.isNetworkError) {
        queueOfflineMutation({
          type: "create_subcategory",
          method: "POST",
          path: "/subcategories",
          body: payload,
          label: `Subcategory: ${name}`,
          idempotencyKey
        });
        if (!state.subcategories[state.intakeCategory]) state.subcategories[state.intakeCategory] = [];
        if (!state.subcategories[state.intakeCategory].includes(name)) {
          state.subcategories[state.intakeCategory].push(name);
        }
        state.intakeSubcategory = name;
        state.showSubcatCreator = false;
        render();
        showToast("Offline: queued subcategory for sync");
        return;
      }
      showError(err);
    }
  });

  const fileInput = document.querySelector("#intake-file-input");
  const uploadArea = document.querySelector("#upload-slot-area");
  const openFilePicker = () => fileInput?.click();
  if (uploadArea && !state.intakeImage) {
    uploadArea.addEventListener("click", openFilePicker);
  }
  document.querySelector("#trigger-camera-btn")?.addEventListener("click", openFilePicker);
  document.querySelector("#reselect-image-btn")?.addEventListener("click", openFilePicker);

  fileInput?.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (file) {
      syncIntakeDraftFromDom();
      try {
        state.intakeImage = await compressImageFile(file);
        render();
        showToast("Image loaded. Tap 'AI Auto-Fill' to extract details.");
      } catch (err) {
        showError(err);
      }
    }
  });

  document.querySelector("#remove-image-btn")?.addEventListener("click", () => {
    syncIntakeDraftFromDom();
    state.intakeImage = null;
    render();
  });

  document.querySelector("#ai-analyze-img-btn")?.addEventListener("click", analyzeUploadedImage);

  document.querySelectorAll(".unicode-chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      const input = document.querySelector("#intake-desc");
      if (input) {
        input.value = chip.dataset.fill;
        state.intakeDraft.description = chip.dataset.fill;
        input.focus();
      }
    });
  });

  document.querySelector("#voice-desc-btn")?.addEventListener("click", () => {
    if (state.recording.active) stopVoiceRecording();
    else startVoiceRecording("description");
  });
  document.querySelector("#voice-notes-btn")?.addEventListener("click", () => {
    if (state.recording.active) stopVoiceRecording();
    else startVoiceRecording("notes");
  });
  document.querySelector("#ai-voice-all-btn")?.addEventListener("click", () => {
    if (state.recording.active) stopVoiceRecording();
    else startVoiceRecording("whole_intake");
  });
  document.querySelectorAll("#stop-voice-btn").forEach((btn) => {
    btn.addEventListener("click", stopVoiceRecording);
  });

  // Search & Filter
  document.querySelector("#item-search")?.addEventListener("input", (e) => {
    state.searchQuery = e.target.value;
    const listContainer = document.querySelector("#item-list-container");
    if (listContainer) {
      const q = (state.searchQuery || "").toLowerCase();
      const filtered = visibleItems().filter((item) => {
        const matchesQuery =
          !q ||
          item.description?.toLowerCase().includes(q) ||
          item.category?.toLowerCase().includes(q) ||
          item.subcategory?.toLowerCase().includes(q) ||
          item.location?.toLowerCase().includes(q) ||
          item.notes?.toLowerCase().includes(q);
        const matchesStatus = state.statusFilter === "all" || item.status === state.statusFilter;
        return matchesQuery && matchesStatus;
      });
      listContainer.innerHTML = filtered.length ? filtered.map(mobileItemRow).join("") : '<div class="empty">No inventory items match your search.</div>';
      listContainer.querySelectorAll("[data-reconcile]").forEach((btn) => {
        btn.addEventListener("click", () => openReconciliationForItem(btn.dataset.reconcile));
      });
    }
  });

  document.querySelector("#status-filter")?.addEventListener("change", (e) => {
    state.statusFilter = e.target.value;
    render();
  });

  // Intake Form Submit (with idempotency key, double-submit guard, and offline sync queue fallback)
  document.querySelector("#intake-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.target;
    if (form.dataset.submitting === "true") return;
    form.dataset.submitting = "true";
    const submitBtn = form.querySelector('button[type="submit"]');
    if (submitBtn) submitBtn.disabled = true;

    const data = Object.fromEntries(new FormData(form));
    const payload = {
      description: data.description,
      category: data.category || state.intakeCategory,
      subcategory: data.subcategory,
      quantity: Number(data.quantity),
      unit: data.unit,
      location: data.location,
      numberOfUnits: Number(data.numberOfUnits),
      packageTypeId: Number(data.packageTypeId),
      enteredAt: data.entered,
      image: state.intakeImage || null,
      notes: data.notes ? data.notes.trim() : null
    };
    const idempotencyKey = createIdempotencyKey();

    try {
      const created = await api("/items", {
        method: "POST",
        body: JSON.stringify(payload),
        idempotencyKey
      });
      state.items.unshift(created);
      const cachedItemsKey = getCachedItemsStorageKey(state.user?.id);
      if (cachedItemsKey) writeJsonStorage(cachedItemsKey, state.items);
      state.intakeImage = null;
      state.intakeDraft = getDefaultDraft(state.intakeCategory);
      state.page = "selection";
      render();
      showToast("Inventory item saved");
    } catch (err) {
      if (err.isNetworkError) {
        queueOfflineMutation({
          type: "create_item",
          method: "POST",
          path: "/items",
          body: payload,
          label: `Intake: ${payload.description}`,
          idempotencyKey
        });
        state.intakeImage = null;
        state.intakeDraft = getDefaultDraft(state.intakeCategory);
        state.page = "account";
        render();
        showToast("Offline: intake queued for server sync");
        return;
      }
      showError(err);
    } finally {
      form.dataset.submitting = "false";
      if (submitBtn) submitBtn.disabled = false;
    }
  });

  // Reconciliation live inputs (in-place DOM total calculation, no focus loss)
  if (state.page === "reconciliation" && state.reconcileDraft) {
    const syncRecField = (id, key, isNumber = false) => {
      const el = document.querySelector(id);
      if (!el) return;
      const handler = () => {
        if (!state.reconcileDraft) return;
        state.reconcileDraft[key] = isNumber ? (el.value === "" ? "" : Number(el.value)) : el.value;
        if ((key === "unitPrice" || key === "verifiedQuantity") && state.reconcileDraft.unitPrice !== "" && state.reconcileDraft.unitPrice !== null) {
          const qty = Number(state.reconcileDraft.verifiedQuantity || 0);
          const rate = Number(state.reconcileDraft.unitPrice || 0);
          const computedSub = round2(qty * rate);
          state.reconcileDraft.subtotal = computedSub;
          const subEl = document.querySelector("#rec-subtotal");
          if (subEl) subEl.value = computedSub;
        }
        updateReconcileSummaryDom();
      };
      el.addEventListener("input", handler);
      el.addEventListener("change", handler);
    };

    syncRecField("#inv-date", "invoiceDate");
    syncRecField("#inv-number", "invoiceNumber");
    syncRecField("#inv-supplier", "supplier");
    syncRecField("#inv-method", "purchaseMethod");
    syncRecField("#rec-unit-price", "unitPrice", true);
    syncRecField("#rec-subtotal", "subtotal", true);
    syncRecField("#rec-discount", "discount", true);
    syncRecField("#rec-tax", "taxAmount", true);
    syncRecField("#rec-other", "otherCharges", true);
    syncRecField("#rec-verified-qty", "verifiedQuantity", true);
    syncRecField("#reconcile-status", "status");
    syncRecField("#reconcile-notes", "notes");

    document.querySelectorAll("[data-pay-field]").forEach((el) => {
      const updatePayment = () => {
        const idx = Number(el.dataset.idx);
        const field = el.dataset.payField;
        if (!state.payments[idx]) return;
        state.payments[idx][field] = field === "amount" ? Number(el.value || 0) : el.value;
        updateReconcileSummaryDom();
      };
      el.addEventListener("input", updatePayment);
      el.addEventListener("change", updatePayment);
    });

    document.querySelector("#add-payment-btn")?.addEventListener("click", () => {
      const { outstanding } = computeReconcileTotals();
      state.payments.push({
        paymentDate: todayDate(),
        paymentMethod: state.payments.length ? "Cash" : "UPI",
        paymentSource: state.payments.length ? "Petty Cash" : "Business Bank A/c",
        amount: outstanding > 0 ? outstanding : 0,
        transactionReference: ""
      });
      render();
    });

    document.querySelectorAll("[data-remove-payment]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.payments.splice(Number(btn.dataset.removePayment), 1);
        render();
      });
    });

    document.querySelector("#reconcile-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!state.selectedItem || !state.reconcileDraft) return;
      const form = e.target;
      if (form.dataset.submitting === "true") return;
      form.dataset.submitting = "true";
      const submitBtn = form.querySelector('button[type="submit"]');
      if (submitBtn) submitBtn.disabled = true;

      const d = state.reconcileDraft;
      const { total } = computeReconcileTotals();

      const payload = {
        invoiceNumber: String(d.invoiceNumber || "").trim(),
        invoiceDate: d.invoiceDate,
        reconciliationDate: document.querySelector("#rec-date")?.value || d.reconciliationDate || todayDate(),
        supplier: String(d.supplier || "").trim(),
        purchaseMethod: d.purchaseMethod,
        unitPrice: d.unitPrice === "" || d.unitPrice === null ? null : Number(d.unitPrice),
        subtotal: Number(d.subtotal || 0),
        discount: Number(d.discount || 0),
        taxAmount: Number(d.taxAmount || 0),
        otherCharges: Number(d.otherCharges || 0),
        totalAmount: total,
        verifiedQuantity: Number(d.verifiedQuantity),
        notes: d.notes ? String(d.notes).trim() : null,
        status: d.status,
        payments: state.payments.map((p) => ({
          paymentDate: p.paymentDate,
          paymentMethod: p.paymentMethod,
          paymentSource: String(p.paymentSource || "").trim(),
          amount: Number(p.amount),
          transactionReference: p.transactionReference ? String(p.transactionReference).trim() : null
        }))
      };

      const method = d.hasExistingInvoice ? "PUT" : "POST";
      const path = `/items/${encodeURIComponent(state.selectedItem.id)}/reconciliation`;
      const idempotencyKey = createIdempotencyKey();

      try {
        const res = await api(path, {
          method,
          body: JSON.stringify(payload),
          idempotencyKey
        });
        await refreshAppData();
        const completedId = state.selectedItem?.id;
        state.selectedDetail = null;
        state.reconcileDraft = null;
        state.selectedItemIds = state.selectedItemIds.filter(id => id !== completedId);
        if (state.batchQueue.length) {
          const nextId = state.batchQueue.shift();
          await openReconciliationForItem(nextId);
        } else {
          state.batchQueue = [];
          state.page = "selection";
          render();
        }
        showToast(res.status === "reconciled" ? "Reconciliation completed" : "Invoice saved as pending");
      } catch (err) {
        if (err.isNetworkError) {
          queueOfflineMutation({
            type: "reconcile_item",
            method,
            path,
            body: payload,
            label: `Reconcile ${state.selectedItem.description} (${payload.invoiceNumber})`,
            idempotencyKey
          });
          state.page = "account";
          render();
          showToast("Offline: reconciliation queued for sync");
          return;
        }
        showError(err);
      } finally {
        form.dataset.submitting = "false";
        if (submitBtn) submitBtn.disabled = false;
      }
    });

    document.querySelector("#stock-adjust-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!state.selectedItem) return;
      const form = e.target;
      if (form.dataset.submitting === "true") return;
      form.dataset.submitting = "true";
      const submitBtn = form.querySelector('button[type="submit"]');
      if (submitBtn) submitBtn.disabled = true;

      const delta = Number(document.querySelector("#adj-delta").value);
      const reason = document.querySelector("#adj-reason").value.trim();
      const path = `/items/${encodeURIComponent(state.selectedItem.id)}/adjustments`;
      const idempotencyKey = createIdempotencyKey();

      try {
        await api(path, {
          method: "POST",
          body: JSON.stringify({ quantityDelta: delta, reason }),
          idempotencyKey
        });
        await refreshAppData();
        await openReconciliationForItem(state.selectedItem.id);
        showToast("Stock adjustment recorded");
      } catch (err) {
        if (err.isNetworkError) {
          queueOfflineMutation({
            type: "adjust_stock",
            method: "POST",
            path,
            body: { quantityDelta: delta, reason },
            label: `Stock adjustment (${delta})`,
            idempotencyKey
          });
          render();
          showToast("Offline: adjustment queued for sync");
          return;
        }
        showError(err);
      } finally {
        form.dataset.submitting = "false";
        if (submitBtn) submitBtn.disabled = false;
      }
    });
  }
}

function showToast(message) {
  const toast = document.querySelector("#toast");
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add("show");
  setTimeout(() => toast.classList.remove("show"), 3200);
}

async function bootstrapAuthState() {
  loadSyncQueue();
  try {
    const status = await api("/auth/status");
    state.setupRequired = Boolean(status.setupRequired);
    state.authChecked = true;
    render();
  } catch (err) {
    state.authChecked = true;
    render();
    showToast(err.message || "Unable to connect to Stockwise server");
  }
}

if (typeof window !== "undefined") {
  const resumeSync = () => {
    if (document.visibilityState === "hidden") return;
    if (state.authToken && state.user?.id) {
      refreshAppData()
        .then(() => {
          if (state.syncQueue.length > 0) return flushSyncQueue();
          render();
        })
        .catch(() => {});
    }
  };
  window.addEventListener("online", resumeSync);
  window.addEventListener("focus", resumeSync);
  window.addEventListener("pageshow", resumeSync);
  document.addEventListener("visibilitychange", resumeSync);
}

bootstrapAuthState();
