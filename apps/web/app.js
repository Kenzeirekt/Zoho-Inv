const DEFAULT_SUBCATEGORIES = {
  "Food & Beverage": ["Grains & Pulses", "Oils", "Sweeteners", "Beverages", "Cereal", "Spices", "Dairy & Bakery", "Snacks"],
  "Garden Supplies": ["Fertilizers & Soil", "Seeds & Bulbs", "Tools & Equipment", "Pest Control", "Pots & Planters"],
  "Housekeeping": ["Cleaning Agents", "Paper & Disposables", "Linens & Towels", "Waste Management"],
  "Maintenance": ["Electrical", "Plumbing", "Hardware & Tools", "Paints & Solvents"]
};

const DEFAULT_ITEMS = [
  { id: "ITM-001", description: "Basmati Rice Premium (বাসমতী চাল)", category: "Food & Beverage", subcategory: "Grains & Pulses", quantity: 10, unit: "kg", location: "Main Warehouse", status: "pending", enteredAt: "2026-09-16", createdBy: "usr_manager", created_at: "2026-09-16T08:00:00.000Z" },
  { id: "ITM-002", description: "Sunflower Oil (সূর্যমুখী তেল)", category: "Food & Beverage", subcategory: "Oils", quantity: 5, unit: "L", location: "Main Warehouse", status: "pending", enteredAt: "2026-09-15", createdBy: "usr_manager", created_at: "2026-09-15T08:00:00.000Z" },
  { id: "ITM-003", description: "Masoor Dal (मसूर दाल)", category: "Food & Beverage", subcategory: "Grains & Pulses", quantity: 20, unit: "kg", location: "Main Warehouse", status: "pending", enteredAt: "2026-09-14", createdBy: "usr_manager", created_at: "2026-09-14T08:00:00.000Z" },
  { id: "ITM-004", description: "Sugar Refined (चीनी)", category: "Food & Beverage", subcategory: "Sweeteners", quantity: 25, unit: "kg", location: "Store Room A", status: "reconciled", enteredAt: "2026-09-14", createdBy: "usr_manager", created_at: "2026-09-14T07:30:00.000Z" },
  { id: "ITM-005", description: "Green Tea Leaves (সবুজ চা)", category: "Food & Beverage", subcategory: "Beverages", quantity: 2, unit: "kg", location: "Main Warehouse", status: "reconciled", enteredAt: "2026-09-12", createdBy: "usr_manager", created_at: "2026-09-12T08:00:00.000Z" },
  { id: "ITM-006", description: "Rolled Oats", category: "Food & Beverage", subcategory: "Cereal", quantity: 15, unit: "kg", location: "Store Room B", status: "pending", enteredAt: "2026-09-12", createdBy: "usr_manager", created_at: "2026-09-12T07:00:00.000Z" },
  { id: "ITM-007", description: "Turmeric Powder (हल्दी पाउडर)", category: "Food & Beverage", subcategory: "Spices", quantity: 5, unit: "kg", location: "Main Warehouse", status: "pending", enteredAt: "2026-09-11", createdBy: "usr_manager", created_at: "2026-09-11T08:00:00.000Z" }
];

const getDefaultDraft = () => ({
  entered: new Date().toISOString().split("T")[0],
  description: "",
  quantity: 10,
  unit: "kg",
  location: "Main Warehouse",
  pack: "",
  notes: ""
});

const state = {
  page: "dashboard",
  role: localStorage.getItem("stockwise-role") || "manager",
  items: [],
  selectedItem: null,
  payments: [],
  searchQuery: "",
  statusFilter: "all",
  subcategories: JSON.parse(JSON.stringify(DEFAULT_SUBCATEGORIES)),
  intakeCategory: "Food & Beverage",
  intakeSubcategory: "Grains & Pulses",
  intakeImage: null,
  intakeDraft: getDefaultDraft(),
  showSubcatCreator: false,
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
const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" })[char]);
const money = (value) => `₹ ${Number(value || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const visibleItems = () => state.role === "manager" ? state.items : state.items.filter((item) => item.category === "Food & Beverage");

function renderItemThumbnail(item) {
  if (item.image) {
    return `<div class="item-thumb" style="overflow:hidden;padding:0;background:#e2e8f0"><img src="${item.image}" alt="Product" style="width:100%;height:100%;object-fit:cover;border-radius:10px" /></div>`;
  }
  const defaultEmoji = { "Grains & Pulses": "🌾", Oils: "🫗", Sweeteners: "🧂", Beverages: "🍵", Cereal: "🌰", Spices: "🟠", "Dairy & Bakery": "🥛", Snacks: "🍿" }[item.subcategory] || "📦";
  return `<div class="item-thumb">${defaultEmoji}</div>`;
}

const safeFetch = (typeof window !== "undefined" && window.fetch ? window.fetch : fetch).bind(window);

const isCapacitorNative = () =>
  Boolean(
    typeof window !== "undefined" &&
    (window.Capacitor?.isNativePlatform?.() ||
      window.Capacitor?.platform === "android" ||
      window.Capacitor?.platform === "ios" ||
      window.location.protocol === "capacitor:")
  );

// Offline-first local persistence store for standalone Android APK & offline fallback
const LOCAL_KEYS = {
  items: "stockwise-local-items-v1",
  subcategories: "stockwise-local-subcategories-v1",
  reconciliations: "stockwise-local-reconciliations-v1"
};

function readLocalStore(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (raw) return JSON.parse(raw);
  } catch (_) {}
  const cloned = JSON.parse(JSON.stringify(fallback));
  try {
    localStorage.setItem(key, JSON.stringify(cloned));
  } catch (_) {}
  return cloned;
}

function writeLocalStore(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (err) {
    console.warn("Local storage write warning:", err);
  }
}

async function localApi(path, options = {}) {
  const method = (options.method || "GET").toUpperCase();
  const body = options.body ? JSON.parse(options.body) : {};
  const [cleanPath, queryString] = path.split("?");

  if (cleanPath === "/items" && method === "GET") {
    let items = readLocalStore(LOCAL_KEYS.items, DEFAULT_ITEMS);
    if (queryString) {
      const params = new URLSearchParams(queryString);
      const q = (params.get("search") || "").trim().toLowerCase();
      const status = params.get("status");
      const category = params.get("category");
      items = items.filter((item) => {
        if (q) {
          const hit =
            item.description?.toLowerCase().includes(q) ||
            item.category?.toLowerCase().includes(q) ||
            item.location?.toLowerCase().includes(q);
          if (!hit) return false;
        }
        if (status && status !== "all" && item.status !== status) return false;
        if (category && item.category !== category) return false;
        return true;
      });
    }
    return items;
  }

  if (cleanPath === "/items" && method === "POST") {
    const items = readLocalStore(LOCAL_KEYS.items, DEFAULT_ITEMS);
    const id = `ITM-${Math.random().toString(36).slice(2, 10).toUpperCase()}`;
    const created = {
      id,
      description: String(body.description || "").trim(),
      category: String(body.category || "Food & Beverage").trim(),
      subcategory: String(body.subcategory || "Grains & Pulses").trim(),
      quantity: Number(body.quantity || 1),
      unit: String(body.unit || "kg").trim(),
      location: String(body.location || "Main Warehouse").trim(),
      enteredAt: body.enteredAt || new Date().toISOString().split("T")[0],
      createdBy: body.createdBy || "usr_manager",
      image: body.image || null,
      notes: body.notes || null,
      status: "pending",
      created_at: new Date().toISOString()
    };
    if (!created.description) throw new Error("Description is required");
    items.unshift(created);
    writeLocalStore(LOCAL_KEYS.items, items);
    return created;
  }

  const itemDetailMatch = cleanPath.match(/^\/items\/([^/]+)$/);
  if (itemDetailMatch && method === "GET") {
    const itemId = decodeURIComponent(itemDetailMatch[1]);
    const items = readLocalStore(LOCAL_KEYS.items, DEFAULT_ITEMS);
    const item = items.find((i) => i.id === itemId);
    if (!item) throw new Error("Item not found");
    const reconciliations = readLocalStore(LOCAL_KEYS.reconciliations, {});
    const rec = reconciliations[itemId] || {};
    return { item, invoice: rec.invoice || null, payments: rec.payments || [] };
  }

  const reconcileMatch = cleanPath.match(/^\/items\/([^/]+)\/reconciliation$/);
  if (reconcileMatch && method === "POST") {
    const itemId = decodeURIComponent(reconcileMatch[1]);
    const items = readLocalStore(LOCAL_KEYS.items, DEFAULT_ITEMS);
    const item = items.find((i) => i.id === itemId);
    if (!item) throw new Error("Item not found");
    item.status = body.status || "reconciled";
    writeLocalStore(LOCAL_KEYS.items, items);

    const invoiceId = `INV-${Math.random().toString(36).slice(2, 10).toUpperCase()}`;
    const reconciliations = readLocalStore(LOCAL_KEYS.reconciliations, {});
    reconciliations[itemId] = {
      invoice: {
        id: invoiceId,
        item_id: itemId,
        invoice_number: body.invoiceNumber,
        invoice_date: body.invoiceDate,
        supplier: body.supplier,
        purchase_method: body.purchaseMethod,
        total_amount: body.totalAmount,
        notes: body.notes || null
      },
      payments: body.payments || []
    };
    writeLocalStore(LOCAL_KEYS.reconciliations, reconciliations);
    return { itemId, invoiceId, status: item.status };
  }

  if (cleanPath === "/subcategories" && method === "GET") {
    return readLocalStore(LOCAL_KEYS.subcategories, DEFAULT_SUBCATEGORIES);
  }

  if (cleanPath === "/subcategories" && method === "POST") {
    const subs = readLocalStore(LOCAL_KEYS.subcategories, DEFAULT_SUBCATEGORIES);
    const category = String(body.category || "").trim();
    const cleanSub = String(body.subcategory || "").trim();
    if (!category || !cleanSub) throw new Error("Category and subcategory name are required");
    if (!subs[category]) subs[category] = [];
    if (!subs[category].includes(cleanSub)) subs[category].push(cleanSub);
    writeLocalStore(LOCAL_KEYS.subcategories, subs);
    return { category, subcategories: subs[category], added: cleanSub };
  }

  if (cleanPath === "/ai/transcribe-voice" && method === "POST") {
    return { text: "বাসমতী চাল প্রিমিয়াম (Basmati Rice Premium 10kg)" };
  }

  if (cleanPath === "/ai/analyze-voice" && method === "POST") {
    return {
      transcription: "দশ কেজি প্রিমিয়াম বাসমতী চাল মেইন ওয়্যারহাউস",
      description: "বাসমতী চাল প্রিমিয়াম (Basmati Rice)",
      category: "Food & Beverage",
      subcategory: "Grains & Pulses",
      quantity: 10,
      unit: "kg",
      location: "Main Warehouse",
      notes: "Voice dictated receipt - quality approved"
    };
  }

  if (cleanPath === "/ai/analyze-image" && method === "POST") {
    return {
      description: "সূর্যমুখী তেল রিফাইনড (Sunflower Oil 5L Can)",
      category: "Food & Beverage",
      subcategory: "Oils",
      quantity: 5,
      unit: "L",
      location: "Store Room A",
      notes: "Scanned from product packaging label - seal intact"
    };
  }

  throw new Error(`Unsupported offline route: ${cleanPath}`);
}

const api = async (path, options = {}) => {
  const customBase = localStorage.getItem("stockwise-api-base") || "";
  if (isCapacitorNative() && !customBase) {
    return localApi(path, options);
  }

  try {
    const response = await safeFetch(`${customBase}/api${path}`, {
      headers: { "Content-Type": "application/json" },
      ...options
    });
    const contentType = (response.headers.get("content-type") || "").toLowerCase();

    // If Capacitor/static server returned index.html instead of JSON, seamlessly use local device storage
    if (!contentType.includes("application/json")) {
      return localApi(path, options);
    }

    const payload = await response.json();
    if (!response.ok) {
      throw new Error(payload?.error || "Request failed");
    }
    return payload;
  } catch (err) {
    if (err instanceof TypeError || /Failed to fetch|NetworkError|Unexpected token/i.test(err.message || "")) {
      return localApi(path, options);
    }
    throw err;
  }
};

const showError = (error) => showToast(error.message || "Something went wrong");

function syncIntakeDraftFromDom() {
  if (state.page !== "intake") return;
  const dateEl = document.querySelector("#intake-date");
  const descEl = document.querySelector("#intake-desc");
  const qtyEl = document.querySelector("#intake-qty-input");
  const unitEl = document.querySelector("#intake-unit");
  const locEl = document.querySelector("#intake-location");
  const packEl = document.querySelector("#intake-pack");
  const notesEl = document.querySelector("#intake-notes");
  const subEl = document.querySelector("#intake-subcategory-select");

  if (dateEl) state.intakeDraft.entered = dateEl.value;
  if (descEl) state.intakeDraft.description = descEl.value;
  if (qtyEl) state.intakeDraft.quantity = qtyEl.value;
  if (unitEl) state.intakeDraft.unit = unitEl.value;
  if (locEl) state.intakeDraft.location = locEl.value;
  if (packEl) state.intakeDraft.pack = packEl.value;
  if (notesEl) state.intakeDraft.notes = notesEl.value;
  if (subEl && subEl.value) state.intakeSubcategory = subEl.value;
}

function render() {
  const pendingCount = visibleItems().filter((item) => item.status === "pending").length;

  app.innerHTML = `
    ${renderMobileApp(pendingCount)}
    <div class="toast" id="toast"></div>
  `;

  bindEvents();
}

function renderMobileApp(pendingCount) {
  const pageTitle = {
    dashboard: "Overview",
    intake: "Stock Intake",
    selection: `Reconciliation (${pendingCount})`,
    reconciliation: "Reconcile Item"
  }[state.page] || "Overview";

  return `
    <div class="simulator-canvas">
      <div class="mobile-device-frame">
        <!-- Safe-area spacer below Android system status bar -->
        <div class="phone-top-spacer" aria-hidden="true"></div>

        <!-- Mobile App Bar Header -->
        <div class="mobile-topbar">
          <div class="mobile-topbar-title">
            ${state.page === "reconciliation" ? `<button type="button" class="button secondary" style="min-height:32px;padding:4px 8px;font-size:12px" data-page="selection">←</button>` : `<div class="brand-mark" style="width:28px;height:28px;font-size:13px;border-width:1.5px;flex-shrink:0">S</div>`}
            <div style="min-width:0">
              <div style="font-size:10px;opacity:0.8;font-weight:700;letter-spacing:0.5px;text-transform:uppercase">Stockwise</div>
              <h2>${pageTitle}</h2>
            </div>
          </div>
          <div class="mobile-topbar-actions">
            <select class="mobile-role-select" id="role-select" aria-label="Account role">
              <option value="manager" ${state.role === "manager" ? "selected" : ""}>Admin</option>
              <option value="user" ${state.role === "user" ? "selected" : ""}>User</option>
            </select>
            ${state.page !== "intake" ? `<button class="button secondary" style="min-height:32px;padding:4px 10px;font-size:11px" data-page="intake">＋ Add</button>` : ""}
          </div>
        </div>

        <!-- Phone Scrollable Screen -->
        <div class="phone-screen" id="phone-screen">
          <div class="mobile-content">
            ${renderCurrentPage()}
          </div>
        </div>

        <!-- Fixed Bottom Tab Bar -->
        <nav class="mobile-tab-bar">
          <button class="tab-item ${state.page === "dashboard" ? "active" : ""}" data-page="dashboard">
            <span class="tab-icon">⌂</span>
            <span class="tab-label">Home</span>
          </button>
          <button class="tab-item ${state.page === "intake" ? "active" : ""}" data-page="intake">
            <span class="tab-icon">＋</span>
            <span class="tab-label">Intake</span>
          </button>
          <button class="tab-item ${state.page === "selection" || state.page === "reconciliation" ? "active" : ""}" data-page="selection">
            <span class="tab-icon">☷</span>
            <span class="tab-label">Queue</span>
            ${pendingCount > 0 ? `<span class="tab-badge">${pendingCount}</span>` : ""}
          </button>
        </nav>

        <!-- Home Indicator Pill (Desktop Frame Preview Only) -->
        <div class="phone-home-indicator"></div>
      </div>
    </div>
  `;
}

function renderCurrentPage() {
  switch (state.page) {
    case "dashboard": return dashboardPage();
    case "intake": return intakePage();
    case "selection": return selectionPage();
    case "reconciliation": return reconciliationPage();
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
        <div class="stat-note">${state.role === "manager" ? "Manager visibility" : "Category visibility"}</div>
      </div>
    </div>

    <div class="toolbar">
      <div>
        <div class="eyebrow">Attention Required</div>
        <h2>Items Needing Reconciliation</h2>
      </div>
      <button class="button secondary" data-page="selection">View all items →</button>
    </div>

    <div class="panel" style="padding:14px">
      ${items.filter((item) => item.status === "pending").slice(0, 6).map(mobileItemRow).join("") || '<div class="empty">All items are reconciled!</div>'}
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
            <div class="item-meta">${esc(item.category)} · ${esc(item.subcategory)} · ${esc(item.location)}</div>
          </div>
        </div>
        <span class="badge ${item.status}">${item.status === "pending" ? "Pending" : "Reconciled"}</span>
      </div>
      <div class="mobile-card-body">
        <div>
          <span style="font-size:11px;color:var(--muted);font-weight:600">Stock:</span>
          <strong style="font-size:14px;color:var(--ink)">${item.quantity} ${item.unit}</strong>
        </div>
        <button class="button ${item.status === "pending" ? "primary" : "secondary"}" style="min-height:34px;padding:5px 12px;font-size:12px" data-reconcile="${item.id}">
          ${item.status === "pending" ? "Reconcile →" : "View Invoice"}
        </button>
      </div>
    </div>
  `;
}

function intakePage() {
  const draft = state.intakeDraft;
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

      <!-- AI Smart Intake Assistant Banner -->
      <div class="ai-smart-banner" style="margin-top:14px">
        <div class="ai-smart-header">
          <strong>✨ AI Multimodal Intake Assistant</strong>
          <span style="font-size:10px;background:#c2e8da;color:#0e5a47;padding:2px 6px;border-radius:4px;font-weight:700">Gemini 3.8 Flash</span>
        </div>
        <div style="font-size:11.5px;color:#28564b">
          Speak in Bengali, Hindi, or English, or upload packaging photos to auto-populate all fields.
        </div>
        <div class="ai-smart-actions">
          <button type="button" class="button primary" id="ai-voice-all-btn" style="min-height:34px;padding:5px 11px;font-size:11.5px">
            🎙️ Speak Full Intake (AI Fill)
          </button>
          <button type="button" class="button secondary" id="trigger-camera-btn" style="min-height:34px;padding:5px 11px;font-size:11.5px">
            📷 Camera / Gallery Scan
          </button>
        </div>
        ${state.recording.active && state.recording.target === "whole_intake" ? `
          <div class="voice-recording-banner">
            <div style="display:flex;align-items:center;gap:7px">
              <span class="recording-pulse-dot"></span>
              <strong>Listening to full intake... (${state.recording.timer}s)</strong>
            </div>
            <button type="button" class="button primary" id="stop-voice-btn" style="min-height:28px;padding:2px 8px;font-size:11px;background:#dc2626">
              ⏹ Done / Process
            </button>
          </div>
        ` : ""}
      </div>

      <form id="intake-form">
        <!-- Image from Camera / Gallery Slot -->
        <div class="section-title">📷 Product Image (Camera / Gallery)</div>
        <input type="file" id="intake-file-input" accept="image/*" style="display:none" />
        
        <div class="image-upload-slot" id="upload-slot-area">
          ${state.intakeImage ? `
            <div class="image-upload-preview">
              <img src="${state.intakeImage}" alt="Captured item photo" />
            </div>
            <div class="image-upload-btn-row">
              <button type="button" class="button primary" id="ai-analyze-img-btn" style="min-height:32px;padding:4px 10px;font-size:11.5px" ${state.aiAnalyzing ? "disabled" : ""}>
                ${state.aiAnalyzing ? "⏳ Analyzing Image..." : "✨ AI Auto-Fill from Image"}
              </button>
              <button type="button" class="button secondary" id="reselect-image-btn" style="min-height:32px;padding:4px 10px;font-size:11.5px">
                Change Photo
              </button>
              <button type="button" class="button danger" id="remove-image-btn" style="min-height:32px;padding:4px 10px;font-size:11.5px">
                Remove
              </button>
            </div>
          ` : `
            <div style="font-size:26px;margin-bottom:4px">📸</div>
            <strong style="font-size:13px;display:block">Take Photo or Upload from Gallery</strong>
            <div style="font-size:11px;color:var(--muted);margin-top:2px">Tap here to capture packaging, carton label, or receipt</div>
          `}
        </div>

        <div class="section-title">▦ Item Details</div>
        <div class="form-grid">
          <div class="field">
            <label>Date Received *</label>
            <input name="entered" id="intake-date" type="date" value="${esc(draft.entered)}" required>
          </div>
          <div class="field">
            <label>Recorded By</label>
            <input value="${state.role === "manager" ? "Anirban Mukherjee (Manager / Admin)" : "Riya Gardener (Category User)"}" disabled style="background:#f8faf9">
          </div>

          <!-- Category Select -->
          <div class="field">
            <label>Category *</label>
            <select name="category" id="intake-category-select" required>
              <option value="Food & Beverage" ${state.intakeCategory === "Food & Beverage" ? "selected" : ""}>Food & Beverage</option>
              <option value="Garden Supplies" ${state.intakeCategory === "Garden Supplies" ? "selected" : ""}>Garden Supplies</option>
              <option value="Housekeeping" ${state.intakeCategory === "Housekeeping" ? "selected" : ""}>Housekeeping</option>
              <option value="Maintenance" ${state.intakeCategory === "Maintenance" ? "selected" : ""}>Maintenance</option>
            </select>
          </div>

          <!-- Subcategory Dropdown (Manager/Admin configurable) -->
          <div class="field">
            <div class="subcat-label-row">
              <label style="margin:0">Subcategory *</label>
              ${state.role === "manager" ? `
                <button type="button" class="subcat-manage-btn" id="toggle-subcat-creator">
                  ${state.showSubcatCreator ? "✕ Close" : "⚙ + Add Subcategory"}
                </button>
              ` : `<small style="color:var(--muted);font-size:10px">Admin configured</small>`}
            </div>
            <select name="subcategory" id="intake-subcategory-select" required>
              ${activeSubs.map((sub) => `<option value="${esc(sub)}" ${state.intakeSubcategory === sub ? "selected" : ""}>${esc(sub)}</option>`).join("")}
            </select>

            <!-- Inline Manager Subcategory Creator -->
            ${state.showSubcatCreator && state.role === "manager" ? `
              <div class="subcat-creator-box">
                <input id="new-subcat-input" placeholder="New subcategory name..." style="min-height:34px;padding:4px 8px;font-size:12px;flex:1" />
                <button type="button" class="button primary" id="save-new-subcat-btn" style="min-height:34px;padding:4px 10px;font-size:12px">Save</button>
              </div>
            ` : ""}
          </div>

          <!-- Description / Product Name in full Unicode with Voice Transcription -->
          <div class="field full">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:5px">
              <label style="margin:0">Description / Product Name (Supports Bengali, Hindi, English & Unicode) *</label>
              <span style="font-size:10.5px;color:var(--green);font-weight:700">🌐 Multilingual Unicode</span>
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
                  <strong>Recording product name... (${state.recording.timer}s)</strong>
                </div>
                <button type="button" class="button primary" id="stop-voice-btn" style="min-height:28px;padding:2px 8px;font-size:11px;background:#dc2626">
                  Stop & Transcribe
                </button>
              </div>
            ` : ""}
            <div class="unicode-chips">
              <span class="unicode-chip" data-fill="বাসমতী চাল (Basmati Rice)">🌾 বাসমতী চাল</span>
              <span class="unicode-chip" data-fill="সূর্যমুখী তেল (Sunflower Oil)">🫗 সূর্যমুখী তেল</span>
              <span class="unicode-chip" data-fill="मसूर दाल (Masoor Dal)">🌾 मसूर दाल</span>
              <span class="unicode-chip" data-fill="দার্জিলিং চা (Darjeeling Tea)">🍵 দার্জিলিং চা</span>
              <span class="unicode-chip" data-fill="हल्दी पाउडर (Turmeric Powder)">🟠 हल्दी पाउडर</span>
            </div>
          </div>

          <!-- Quantity with Touch Stepper -->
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

          <!-- Unit of Measure -->
          <div class="field">
            <label>Unit of Measure *</label>
            <select name="unit" id="intake-unit">
              ${["kg", "L", "packet", "piece", "box"].map((u) => `<option value="${u}" ${draft.unit === u ? "selected" : ""}>${u}</option>`).join("")}
            </select>
          </div>

          <!-- Warehouse Location -->
          <div class="field">
            <label>Warehouse Location *</label>
            <select name="location" id="intake-location">
              ${["Main Warehouse", "Store Room A", "Store Room B", "Cold Storage"].map((loc) => `<option value="${loc}" ${draft.location === loc ? "selected" : ""}>${loc}</option>`).join("")}
            </select>
          </div>

          <!-- Pack Dimension -->
          <div class="field">
            <label>Pack Dimension</label>
            <input name="pack" id="intake-pack" value="${esc(draft.pack)}" placeholder="e.g. 5x2kg Packets">
          </div>

          <!-- Special Notes with Voice Transcription -->
          <div class="field full">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:5px">
              <label style="margin:0">Special Notes / Inspection Comments</label>
              <button type="button" class="mic-btn" id="voice-notes-btn" style="position:static;transform:none;width:auto;height:26px;padding:2px 8px;font-size:11px" title="Voice record notes">
                ${state.recording.active && state.recording.target === "notes" ? "⏹ Stop" : "🎙️ Dictate Notes"}
              </button>
            </div>
            <textarea name="notes" id="intake-notes" placeholder="Batch condition, quality seal check, vendor comments...">${esc(draft.notes)}</textarea>
            ${state.recording.active && state.recording.target === "notes" ? `
              <div class="voice-recording-banner">
                <div style="display:flex;align-items:center;gap:7px">
                  <span class="recording-pulse-dot"></span>
                  <strong>Recording notes... (${state.recording.timer}s)</strong>
                </div>
                <button type="button" class="button primary" id="stop-voice-btn" style="min-height:28px;padding:2px 8px;font-size:11px;background:#dc2626">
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

function selectionPage() {
  const items = visibleItems();
  const filtered = items.filter((item) => {
    const q = (state.searchQuery || "").toLowerCase();
    const matchesQuery = !q || item.description?.toLowerCase().includes(q) || item.category?.toLowerCase().includes(q) || item.location?.toLowerCase().includes(q);
    const matchesStatus = state.statusFilter === "all" || item.status === state.statusFilter;
    return matchesQuery && matchesStatus;
  });

  return `
    <div class="toolbar">
      <div>
        <div class="eyebrow">Inventory Queue</div>
        <h2>Select Item to Reconcile</h2>
      </div>
      <button class="button primary" data-page="intake">＋ Add Item</button>
    </div>

    <div class="panel" style="padding:15px">
      <div class="filters" style="margin-bottom:14px">
        <input class="search" id="item-search" placeholder="⌕ Search items, category, location (supports বাংলা/हिंदी)..." value="${esc(state.searchQuery)}">
        <select id="status-filter" style="width:auto;min-width:140px">
          <option value="all" ${state.statusFilter === "all" ? "selected" : ""}>All Statuses</option>
          <option value="pending" ${state.statusFilter === "pending" ? "selected" : ""}>Pending Only</option>
          <option value="reconciled" ${state.statusFilter === "reconciled" ? "selected" : ""}>Reconciled Only</option>
        </select>
      </div>

      <div id="item-list-container">
        ${filtered.length ? filtered.map(mobileItemRow).join("") : '<div class="empty">No inventory items match your search.</div>'}
      </div>
    </div>
  `;
}

function reconciliationPage() {
  const item = state.selectedItem;
  if (!item) return selectionPage();

  const unitPrice = 120.00;
  const subtotal = unitPrice * (item.quantity || 1);
  const discount = 50.00;
  const tax = Number((subtotal * 0.18).toFixed(2));
  const other = 30.00;
  const total = subtotal - discount + tax + other;

  if (!state.payments.length) {
    state.payments = [
      { date: "2026-09-16", method: "UPI", source: "Business Bank A/c", amount: Math.min(1000, total) }
    ];
  }

  const paid = state.payments.reduce((sum, p) => sum + Number(p.amount || 0), 0);
  const outstanding = Math.max(0, total - paid);

  return `
    <div class="panel">
      <div class="detail-header">
        <div style="display:flex;align-items:center;gap:12px">
          ${renderItemThumbnail(item)}
          <div>
            <h2>Reconcile ${esc(item.description)}</h2>
            <p>${esc(item.category)} · ${esc(item.subcategory)} · Current Stock: ${item.quantity} ${item.unit}</p>
          </div>
        </div>
        <button class="button secondary" data-page="selection">← Back to Queue</button>
      </div>

      <form id="reconcile-form" style="margin-top:14px">
        <div class="section-title blue">▣ Supplier & Invoice Details</div>
        <div class="form-grid">
          <div class="field">
            <label>Invoice Date *</label>
            <input id="inv-date" type="date" value="2026-09-16" required>
          </div>
          <div class="field">
            <label>Invoice Number *</label>
            <input id="inv-number" value="INV-2026-${item.id.replace(/[^0-9]/g, "").slice(0, 4) || "0916"}" required>
          </div>
          <div class="field">
            <label>Supplier / Vendor *</label>
            <select id="inv-supplier">
              <option>Sharma Traders Pvt Ltd</option>
              <option>Fresh Mart Wholesale</option>
              <option>National Agro Supplies</option>
            </select>
          </div>
          <div class="field">
            <label>Purchase Method *</label>
            <select id="inv-method">
              <option>Local Market</option>
              <option>Direct Supplier</option>
              <option>Online Marketplace</option>
            </select>
          </div>
        </div>

        <div class="section-title amber">▤ Financial Details</div>
        <div class="financial-summary">
          <div class="money-card total">
            <small>Total Invoice Amount</small>
            <strong>${money(total)}</strong>
          </div>
          <div class="money-card">
            <small>Total Paid</small>
            <strong>${money(paid)}</strong>
          </div>
          <div class="money-card outstanding">
            <small>Outstanding Balance</small>
            <strong>${money(outstanding)}</strong>
          </div>
        </div>

        <div class="section-title purple" style="justify-content:space-between">
          <span>₹ Payment Details</span>
          <button type="button" class="button secondary" style="min-height:30px;padding:3px 9px;font-size:11px" id="add-payment-btn">＋ Add Split Payment</button>
        </div>
        <div class="payment-list">
          ${state.payments.map((p, idx) => `
            <div class="payment-row">
              <span><strong>#${idx + 1}</strong> ${p.date}</span>
              <span>${p.method}</span>
              <span>${p.source}</span>
              <strong style="color:var(--green-dark)">${money(p.amount)}</strong>
              <button type="button" class="button danger" style="min-height:28px;padding:2px 7px;font-size:11px" data-remove-payment="${idx}">✕</button>
            </div>
          `).join("")}
        </div>

        <div class="section-title">✓ Reconciliation Status & Stock Match</div>
        <div class="form-grid">
          <div class="field">
            <label>Physical Quantity Verified *</label>
            <input value="${item.quantity}" type="number" step="0.1" required>
          </div>
          <div class="field">
            <label>Update Status to *</label>
            <select id="reconcile-status">
              <option value="reconciled" selected>Reconciled (Matched)</option>
              <option value="pending">Pending Further Verification</option>
            </select>
          </div>
          <div class="field full">
            <label>Reconciliation Notes (Optional)</label>
            <textarea id="reconcile-notes" placeholder="Invoice matches physical stock intake. Quality approved."></textarea>
          </div>
        </div>

        <div class="form-actions">
          <button type="button" class="button secondary" data-page="selection" style="flex:1">Cancel</button>
          <button type="submit" class="button primary" style="flex:2">Confirm & Save Reconciliation</button>
        </div>
      </form>
    </div>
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
    state.recording.intervalId = setInterval(() => {
      syncIntakeDraftFromDom();
      state.recording.timer += 1;
      render();
    }, 1000);
    render();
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
  if (result.category && state.subcategories[result.category]) {
    state.intakeCategory = result.category;
  }
  if (result.subcategory) {
    const subs = state.subcategories[state.intakeCategory] || [];
    if (!subs.includes(result.subcategory)) subs.push(result.subcategory);
    state.intakeSubcategory = result.subcategory;
  }
  if (result.quantity) state.intakeDraft.quantity = result.quantity;
  if (result.unit) state.intakeDraft.unit = result.unit;
  if (result.location) state.intakeDraft.location = result.location;
  if (result.notes) state.intakeDraft.notes = result.notes;
}

async function processRecordedAudio(audioBlob, targetField) {
  showToast("⏳ Transcribing audio...");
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
          showToast("✨ AI auto-populated intake fields from voice!");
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
          showToast("✓ Voice transcribed");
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

// AI Image Scanner
async function analyzeUploadedImage() {
  if (!state.intakeImage) return;
  syncIntakeDraftFromDom();
  state.aiAnalyzing = true;
  render();
  showToast("🔍 AI analyzing product packaging/label...");

  try {
    const result = await api("/ai/analyze-image", {
      method: "POST",
      body: JSON.stringify({ imageData: state.intakeImage, mimeType: "image/jpeg" })
    });
    applyAiIntakeFields(result);
    showToast("✨ AI auto-filled fields from image!");
  } catch (err) {
    showError(err);
  } finally {
    state.aiAnalyzing = false;
    render();
  }
}

function bindEvents() {
  document.querySelectorAll("[data-page]").forEach((btn) => {
    btn.addEventListener("click", () => {
      syncIntakeDraftFromDom();
      state.page = btn.dataset.page;
      render();
    });
  });

  document.querySelectorAll("[data-reconcile]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const found = state.items.find((item) => item.id === btn.dataset.reconcile);
      if (found) {
        state.selectedItem = found;
        state.payments = [];
        state.page = "reconciliation";
        render();
      }
    });
  });

  document.querySelector("#role-select")?.addEventListener("change", (e) => {
    syncIntakeDraftFromDom();
    state.role = e.target.value;
    localStorage.setItem("stockwise-role", state.role);
    render();
  });

  // Sync draft on input edits so re-renders preserve user entries
  ["#intake-date", "#intake-desc", "#intake-qty-input", "#intake-unit", "#intake-location", "#intake-pack", "#intake-notes", "#intake-subcategory-select"].forEach((sel) => {
    document.querySelector(sel)?.addEventListener("input", syncIntakeDraftFromDom);
    document.querySelector(sel)?.addEventListener("change", syncIntakeDraftFromDom);
  });

  // Steppers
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

  // Category select change -> update subcategory options
  const catSelect = document.querySelector("#intake-category-select");
  if (catSelect) {
    catSelect.addEventListener("change", (e) => {
      syncIntakeDraftFromDom();
      state.intakeCategory = e.target.value;
      const subs = state.subcategories[state.intakeCategory] || [];
      state.intakeSubcategory = subs[0] || "";
      render();
    });
  }

  // Manager subcategory toggle & creation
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

    try {
      await api("/subcategories", {
        method: "POST",
        body: JSON.stringify({ category: state.intakeCategory, subcategory: name })
      });
      if (!state.subcategories[state.intakeCategory].includes(name)) {
        state.subcategories[state.intakeCategory].push(name);
      }
      state.intakeSubcategory = name;
      state.showSubcatCreator = false;
      render();
      showToast(`Added subcategory "${name}"`);
    } catch (err) {
      showError(err);
    }
  });

  // Image Upload & Camera Capture handlers
  const fileInput = document.querySelector("#intake-file-input");
  const uploadArea = document.querySelector("#upload-slot-area");
  const triggerCameraBtn = document.querySelector("#trigger-camera-btn");

  const openFilePicker = () => fileInput?.click();
  if (uploadArea && !state.intakeImage) {
    uploadArea.addEventListener("click", openFilePicker);
  }
  triggerCameraBtn?.addEventListener("click", openFilePicker);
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

  // Unicode chip quick-fills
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

  // Voice Recording handlers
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
  const searchInput = document.querySelector("#item-search");
  if (searchInput) {
    searchInput.addEventListener("input", (e) => {
      state.searchQuery = e.target.value;
      const listContainer = document.querySelector("#item-list-container");
      if (listContainer) {
        const items = visibleItems();
        const filtered = items.filter((item) => {
          const q = (state.searchQuery || "").toLowerCase();
          const matchesQuery = !q || item.description?.toLowerCase().includes(q) || item.category?.toLowerCase().includes(q) || item.location?.toLowerCase().includes(q);
          const matchesStatus = state.statusFilter === "all" || item.status === state.statusFilter;
          return matchesQuery && matchesStatus;
        });
        listContainer.innerHTML = filtered.length ? filtered.map(mobileItemRow).join("") : '<div class="empty">No inventory items match your search.</div>';
        listContainer.querySelectorAll("[data-reconcile]").forEach((btn) => {
          btn.addEventListener("click", () => {
            const found = state.items.find((item) => item.id === btn.dataset.reconcile);
            if (found) {
              state.selectedItem = found;
              state.payments = [];
              state.page = "reconciliation";
              render();
            }
          });
        });
      }
    });
  }

  const statusFilterSelect = document.querySelector("#status-filter");
  if (statusFilterSelect) {
    statusFilterSelect.addEventListener("change", (e) => {
      state.statusFilter = e.target.value;
      render();
    });
  }

  // Intake Form Submit
  document.querySelector("#intake-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const data = Object.fromEntries(new FormData(e.target));
      const payload = {
        description: data.description,
        category: data.category,
        subcategory: data.subcategory,
        quantity: Number(data.quantity),
        unit: data.unit,
        location: data.location,
        enteredAt: data.entered,
        image: state.intakeImage || null,
        notes: data.notes || null,
        createdBy: state.role === "manager" ? "usr_manager" : "usr_category_user"
      };
      const created = await api("/items", { method: "POST", body: JSON.stringify(payload) });
      state.items.unshift(created);
      state.intakeImage = null;
      state.intakeDraft = getDefaultDraft();
      state.page = "selection";
      render();
      showToast("Inventory item saved to warehouse");
    } catch (err) {
      showError(err);
    }
  });

  // Reconcile Form Submit
  document.querySelector("#reconcile-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!state.selectedItem) return;
    try {
      const status = document.querySelector("#reconcile-status").value;
      const invDate = document.querySelector("#inv-date")?.value || "2026-09-16";
      const invNumber = document.querySelector("#inv-number")?.value || "INV-001";
      const supplier = document.querySelector("#inv-supplier")?.value || "Sharma Traders";
      const method = document.querySelector("#inv-method")?.value || "Local Market";
      const notes = document.querySelector("#reconcile-notes")?.value || "";

      await api(`/items/${state.selectedItem.id}/reconciliation`, {
        method: "POST",
        body: JSON.stringify({
          invoiceNumber: invNumber,
          invoiceDate: invDate,
          supplier,
          purchaseMethod: method,
          totalAmount: 1400,
          notes,
          status,
          payments: state.payments.map((p) => ({
            paymentDate: p.date,
            paymentMethod: p.method,
            paymentSource: p.source,
            amount: p.amount
          }))
        })
      });

      state.selectedItem.status = status;
      state.page = "selection";
      render();
      showToast(status === "reconciled" ? "Reconciliation completed" : "Saved as pending verification");
    } catch (err) {
      showError(err);
    }
  });

  document.querySelector("#add-payment-btn")?.addEventListener("click", () => {
    state.payments.push({
      date: "2026-09-16",
      method: state.payments.length ? "Cash" : "UPI",
      source: state.payments.length ? "Petty Cash" : "Business Bank A/c",
      amount: 200
    });
    render();
  });

  document.querySelectorAll("[data-remove-payment]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = Number(btn.dataset.removePayment);
      state.payments.splice(idx, 1);
      render();
    });
  });
}

function showToast(message) {
  const toast = document.querySelector("#toast");
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add("show");
  setTimeout(() => toast.classList.remove("show"), 3000);
}

// Initial Data Fetch
Promise.all([
  api("/items"),
  api("/subcategories").catch(() => null)
]).then(([items, subs]) => {
  state.items = items;
  if (subs) state.subcategories = subs;
  render();
}).catch((err) => {
  console.error("Initial load error:", err);
  render();
  showToast("API connection error. Ensure server is active.");
});
