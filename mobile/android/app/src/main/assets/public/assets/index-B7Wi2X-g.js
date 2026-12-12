(function(){const i=document.createElement("link").relList;if(i&&i.supports&&i.supports("modulepreload"))return;for(const o of document.querySelectorAll('link[rel="modulepreload"]'))a(o);new MutationObserver(o=>{for(const c of o)if(c.type==="childList")for(const m of c.addedNodes)m.tagName==="LINK"&&m.rel==="modulepreload"&&a(m)}).observe(document,{childList:!0,subtree:!0});function n(o){const c={};return o.integrity&&(c.integrity=o.integrity),o.referrerPolicy&&(c.referrerPolicy=o.referrerPolicy),o.crossOrigin==="use-credentials"?c.credentials="include":o.crossOrigin==="anonymous"?c.credentials="omit":c.credentials="same-origin",c}function a(o){if(o.ep)return;o.ep=!0;const c=n(o);fetch(o.href,c)}})();const J={"Food & Beverage":["Grains & Pulses","Oils","Sweeteners","Beverages","Cereal","Spices","Dairy & Bakery","Snacks"],"Garden Supplies":["Fertilizers & Soil","Seeds & Bulbs","Tools & Equipment","Pest Control","Pots & Planters"],Housekeeping:["Cleaning Agents","Paper & Disposables","Linens & Towels","Waste Management"],Maintenance:["Electrical","Plumbing","Hardware & Tools","Paints & Solvents"]},F=[{id:"ITM-001",description:"Basmati Rice Premium (বাসমতী চাল)",category:"Food & Beverage",subcategory:"Grains & Pulses",quantity:10,unit:"kg",location:"Main Warehouse",status:"pending",enteredAt:"2026-09-16",createdBy:"usr_manager",created_at:"2026-09-16T08:00:00.000Z"},{id:"ITM-002",description:"Sunflower Oil (সূর্যমুখী তেল)",category:"Food & Beverage",subcategory:"Oils",quantity:5,unit:"L",location:"Main Warehouse",status:"pending",enteredAt:"2026-09-15",createdBy:"usr_manager",created_at:"2026-09-15T08:00:00.000Z"},{id:"ITM-003",description:"Masoor Dal (मसूर दाल)",category:"Food & Beverage",subcategory:"Grains & Pulses",quantity:20,unit:"kg",location:"Main Warehouse",status:"pending",enteredAt:"2026-09-14",createdBy:"usr_manager",created_at:"2026-09-14T08:00:00.000Z"},{id:"ITM-004",description:"Sugar Refined (चीनी)",category:"Food & Beverage",subcategory:"Sweeteners",quantity:25,unit:"kg",location:"Store Room A",status:"reconciled",enteredAt:"2026-09-14",createdBy:"usr_manager",created_at:"2026-09-14T07:30:00.000Z"},{id:"ITM-005",description:"Green Tea Leaves (সবুজ চা)",category:"Food & Beverage",subcategory:"Beverages",quantity:2,unit:"kg",location:"Main Warehouse",status:"reconciled",enteredAt:"2026-09-12",createdBy:"usr_manager",created_at:"2026-09-12T08:00:00.000Z"},{id:"ITM-006",description:"Rolled Oats",category:"Food & Beverage",subcategory:"Cereal",quantity:15,unit:"kg",location:"Store Room B",status:"pending",enteredAt:"2026-09-12",createdBy:"usr_manager",created_at:"2026-09-12T07:00:00.000Z"},{id:"ITM-007",description:"Turmeric Powder (हल्दी पाउडर)",category:"Food & Beverage",subcategory:"Spices",quantity:5,unit:"kg",location:"Main Warehouse",status:"pending",enteredAt:"2026-09-11",createdBy:"usr_manager",created_at:"2026-09-11T08:00:00.000Z"}],Z=()=>({entered:new Date().toISOString().split("T")[0],description:"",quantity:10,unit:"kg",location:"Main Warehouse",pack:"",notes:""}),e={page:"dashboard",role:localStorage.getItem("stockwise-role")||"manager",items:[],selectedItem:null,payments:[],searchQuery:"",statusFilter:"all",subcategories:JSON.parse(JSON.stringify(J)),intakeCategory:"Food & Beverage",intakeSubcategory:"Grains & Pulses",intakeImage:null,intakeDraft:Z(),showSubcatCreator:!1,recording:{active:!1,target:null,timer:0,intervalId:null,recorder:null,chunks:[]},aiAnalyzing:!1},te=document.querySelector("#app"),b=t=>String(t??"").replace(/[&<>"']/g,i=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#039;"})[i]),N=t=>`₹ ${Number(t||0).toLocaleString("en-IN",{minimumFractionDigits:2,maximumFractionDigits:2})}`,_=()=>e.role==="manager"?e.items:e.items.filter(t=>t.category==="Food & Beverage");function K(t){return t.image?`<div class="item-thumb" style="overflow:hidden;padding:0;background:#e2e8f0"><img src="${t.image}" alt="Product" style="width:100%;height:100%;object-fit:cover;border-radius:10px" /></div>`:`<div class="item-thumb">${{"Grains & Pulses":"🌾",Oils:"🫗",Sweeteners:"🧂",Beverages:"🍵",Cereal:"🌰",Spices:"🟠","Dairy & Bakery":"🥛",Snacks:"🍿"}[t.subcategory]||"📦"}</div>`}const ae=(typeof window<"u"&&window.fetch?window.fetch:fetch).bind(window),ie=()=>{var t,i,n,a;return!!(typeof window<"u"&&((i=(t=window.Capacitor)==null?void 0:t.isNativePlatform)!=null&&i.call(t)||((n=window.Capacitor)==null?void 0:n.platform)==="android"||((a=window.Capacitor)==null?void 0:a.platform)==="ios"||window.location.protocol==="capacitor:"))},x={items:"stockwise-local-items-v1",subcategories:"stockwise-local-subcategories-v1",reconciliations:"stockwise-local-reconciliations-v1"};function A(t,i){try{const a=localStorage.getItem(t);if(a)return JSON.parse(a)}catch{}const n=JSON.parse(JSON.stringify(i));try{localStorage.setItem(t,JSON.stringify(n))}catch{}return n}function R(t,i){try{localStorage.setItem(t,JSON.stringify(i))}catch(n){console.warn("Local storage write warning:",n)}}async function j(t,i={}){const n=(i.method||"GET").toUpperCase(),a=i.body?JSON.parse(i.body):{},[o,c]=t.split("?");if(o==="/items"&&n==="GET"){let l=A(x.items,F);if(c){const u=new URLSearchParams(c),d=(u.get("search")||"").trim().toLowerCase(),v=u.get("status"),f=u.get("category");l=l.filter(w=>{var C,L,T;return!(d&&!(((C=w.description)==null?void 0:C.toLowerCase().includes(d))||((L=w.category)==null?void 0:L.toLowerCase().includes(d))||((T=w.location)==null?void 0:T.toLowerCase().includes(d)))||v&&v!=="all"&&w.status!==v||f&&w.category!==f)})}return l}if(o==="/items"&&n==="POST"){const l=A(x.items,F),d={id:`ITM-${Math.random().toString(36).slice(2,10).toUpperCase()}`,description:String(a.description||"").trim(),category:String(a.category||"Food & Beverage").trim(),subcategory:String(a.subcategory||"Grains & Pulses").trim(),quantity:Number(a.quantity||1),unit:String(a.unit||"kg").trim(),location:String(a.location||"Main Warehouse").trim(),enteredAt:a.enteredAt||new Date().toISOString().split("T")[0],createdBy:a.createdBy||"usr_manager",image:a.image||null,notes:a.notes||null,status:"pending",created_at:new Date().toISOString()};if(!d.description)throw new Error("Description is required");return l.unshift(d),R(x.items,l),d}const m=o.match(/^\/items\/([^/]+)$/);if(m&&n==="GET"){const l=decodeURIComponent(m[1]),d=A(x.items,F).find(w=>w.id===l);if(!d)throw new Error("Item not found");const f=A(x.reconciliations,{})[l]||{};return{item:d,invoice:f.invoice||null,payments:f.payments||[]}}const p=o.match(/^\/items\/([^/]+)\/reconciliation$/);if(p&&n==="POST"){const l=decodeURIComponent(p[1]),u=A(x.items,F),d=u.find(w=>w.id===l);if(!d)throw new Error("Item not found");d.status=a.status||"reconciled",R(x.items,u);const v=`INV-${Math.random().toString(36).slice(2,10).toUpperCase()}`,f=A(x.reconciliations,{});return f[l]={invoice:{id:v,item_id:l,invoice_number:a.invoiceNumber,invoice_date:a.invoiceDate,supplier:a.supplier,purchase_method:a.purchaseMethod,total_amount:a.totalAmount,notes:a.notes||null},payments:a.payments||[]},R(x.reconciliations,f),{itemId:l,invoiceId:v,status:d.status}}if(o==="/subcategories"&&n==="GET")return A(x.subcategories,J);if(o==="/subcategories"&&n==="POST"){const l=A(x.subcategories,J),u=String(a.category||"").trim(),d=String(a.subcategory||"").trim();if(!u||!d)throw new Error("Category and subcategory name are required");return l[u]||(l[u]=[]),l[u].includes(d)||l[u].push(d),R(x.subcategories,l),{category:u,subcategories:l[u],added:d}}if(o==="/ai/transcribe-voice"&&n==="POST")return{text:"বাসমতী চাল প্রিমিয়াম (Basmati Rice Premium 10kg)"};if(o==="/ai/analyze-voice"&&n==="POST")return{transcription:"দশ কেজি প্রিমিয়াম বাসমতী চাল মেইন ওয়্যারহাউস",description:"বাসমতী চাল প্রিমিয়াম (Basmati Rice)",category:"Food & Beverage",subcategory:"Grains & Pulses",quantity:10,unit:"kg",location:"Main Warehouse",notes:"Voice dictated receipt - quality approved"};if(o==="/ai/analyze-image"&&n==="POST")return{description:"সূর্যমুখী তেল রিফাইনড (Sunflower Oil 5L Can)",category:"Food & Beverage",subcategory:"Oils",quantity:5,unit:"L",location:"Store Room A",notes:"Scanned from product packaging label - seal intact"};throw new Error(`Unsupported offline route: ${o}`)}const E=async(t,i={})=>{const n=localStorage.getItem("stockwise-api-base")||"";if(ie()&&!n)return j(t,i);try{const a=await ae(`${n}/api${t}`,{headers:{"Content-Type":"application/json"},...i});if(!(a.headers.get("content-type")||"").toLowerCase().includes("application/json"))return j(t,i);const c=await a.json();if(!a.ok)throw new Error((c==null?void 0:c.error)||"Request failed");return c}catch(a){if(a instanceof TypeError||/Failed to fetch|NetworkError|Unexpected token/i.test(a.message||""))return j(t,i);throw a}},P=t=>S(t.message||"Something went wrong");function k(){if(e.page!=="intake")return;const t=document.querySelector("#intake-date"),i=document.querySelector("#intake-desc"),n=document.querySelector("#intake-qty-input"),a=document.querySelector("#intake-unit"),o=document.querySelector("#intake-location"),c=document.querySelector("#intake-pack"),m=document.querySelector("#intake-notes"),p=document.querySelector("#intake-subcategory-select");t&&(e.intakeDraft.entered=t.value),i&&(e.intakeDraft.description=i.value),n&&(e.intakeDraft.quantity=n.value),a&&(e.intakeDraft.unit=a.value),o&&(e.intakeDraft.location=o.value),c&&(e.intakeDraft.pack=c.value),m&&(e.intakeDraft.notes=m.value),p&&p.value&&(e.intakeSubcategory=p.value)}function g(){const t=_().filter(i=>i.status==="pending").length;te.innerHTML=`
    ${ne(t)}
    <div class="toast" id="toast"></div>
  `,ue()}function ne(t){const i={dashboard:"Overview",intake:"Stock Intake",selection:`Reconciliation (${t})`,reconciliation:"Reconcile Item"}[e.page]||"Overview";return`
    <div class="simulator-canvas">
      <div class="mobile-device-frame">
        <!-- Safe-area spacer below Android system status bar -->
        <div class="phone-top-spacer" aria-hidden="true"></div>

        <!-- Mobile App Bar Header -->
        <div class="mobile-topbar">
          <div class="mobile-topbar-title">
            ${e.page==="reconciliation"?'<button type="button" class="button secondary" style="min-height:32px;padding:4px 8px;font-size:12px" data-page="selection">←</button>':'<div class="brand-mark" style="width:28px;height:28px;font-size:13px;border-width:1.5px;flex-shrink:0">S</div>'}
            <div style="min-width:0">
              <div style="font-size:10px;opacity:0.8;font-weight:700;letter-spacing:0.5px;text-transform:uppercase">Stockwise</div>
              <h2>${i}</h2>
            </div>
          </div>
          <div class="mobile-topbar-actions">
            <select class="mobile-role-select" id="role-select" aria-label="Account role">
              <option value="manager" ${e.role==="manager"?"selected":""}>Admin</option>
              <option value="user" ${e.role==="user"?"selected":""}>User</option>
            </select>
            ${e.page!=="intake"?'<button class="button secondary" style="min-height:32px;padding:4px 10px;font-size:11px" data-page="intake">＋ Add</button>':""}
          </div>
        </div>

        <!-- Phone Scrollable Screen -->
        <div class="phone-screen" id="phone-screen">
          <div class="mobile-content">
            ${oe()}
          </div>
        </div>

        <!-- Fixed Bottom Tab Bar -->
        <nav class="mobile-tab-bar">
          <button class="tab-item ${e.page==="dashboard"?"active":""}" data-page="dashboard">
            <span class="tab-icon">⌂</span>
            <span class="tab-label">Home</span>
          </button>
          <button class="tab-item ${e.page==="intake"?"active":""}" data-page="intake">
            <span class="tab-icon">＋</span>
            <span class="tab-label">Intake</span>
          </button>
          <button class="tab-item ${e.page==="selection"||e.page==="reconciliation"?"active":""}" data-page="selection">
            <span class="tab-icon">☷</span>
            <span class="tab-label">Queue</span>
            ${t>0?`<span class="tab-badge">${t}</span>`:""}
          </button>
        </nav>

        <!-- Home Indicator Pill (Desktop Frame Preview Only) -->
        <div class="phone-home-indicator"></div>
      </div>
    </div>
  `}function oe(){switch(e.page){case"dashboard":return H();case"intake":return se();case"selection":return Y();case"reconciliation":return re();default:return H()}}function H(){const t=_(),i=t.filter(o=>o.status==="pending").length,n=[...new Set(t.map(o=>o.category))].length,a=t.reduce((o,c)=>o+Number(c.quantity||0),0);return`
    <div class="stats">
      <div class="stat-card">
        <span class="stat-label">Total inventory</span>
        <strong class="stat-value">${t.length}</strong>
        <div class="stat-note">Across warehouse</div>
      </div>
      <div class="stat-card">
        <span class="stat-label">Pending reconciliation</span>
        <strong class="stat-value" style="color:#ad6810">${i}</strong>
        <div class="stat-note">Needs invoice match</div>
      </div>
      <div class="stat-card">
        <span class="stat-label">Units in stock</span>
        <strong class="stat-value">${a.toLocaleString("en-IN")}</strong>
        <div class="stat-note">Current recorded qty</div>
      </div>
      <div class="stat-card">
        <span class="stat-label">Active categories</span>
        <strong class="stat-value">${n}</strong>
        <div class="stat-note">${e.role==="manager"?"Manager visibility":"Category visibility"}</div>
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
      ${t.filter(o=>o.status==="pending").slice(0,6).map(Q).join("")||'<div class="empty">All items are reconciled!</div>'}
    </div>
  `}function Q(t){return`
    <div class="mobile-item-card">
      <div class="mobile-card-top">
        <div style="display:flex;gap:11px;align-items:center;min-width:0">
          ${K(t)}
          <div style="min-width:0">
            <div class="item-name" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${b(t.description)}</div>
            <div class="item-meta">${b(t.category)} · ${b(t.subcategory)} · ${b(t.location)}</div>
          </div>
        </div>
        <span class="badge ${t.status}">${t.status==="pending"?"Pending":"Reconciled"}</span>
      </div>
      <div class="mobile-card-body">
        <div>
          <span style="font-size:11px;color:var(--muted);font-weight:600">Stock:</span>
          <strong style="font-size:14px;color:var(--ink)">${t.quantity} ${t.unit}</strong>
        </div>
        <button class="button ${t.status==="pending"?"primary":"secondary"}" style="min-height:34px;padding:5px 12px;font-size:12px" data-reconcile="${t.id}">
          ${t.status==="pending"?"Reconcile →":"View Invoice"}
        </button>
      </div>
    </div>
  `}function se(){const t=e.intakeDraft,i=e.subcategories[e.intakeCategory]||[];return`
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
        ${e.recording.active&&e.recording.target==="whole_intake"?`
          <div class="voice-recording-banner">
            <div style="display:flex;align-items:center;gap:7px">
              <span class="recording-pulse-dot"></span>
              <strong>Listening to full intake... (${e.recording.timer}s)</strong>
            </div>
            <button type="button" class="button primary" id="stop-voice-btn" style="min-height:28px;padding:2px 8px;font-size:11px;background:#dc2626">
              ⏹ Done / Process
            </button>
          </div>
        `:""}
      </div>

      <form id="intake-form">
        <!-- Image from Camera / Gallery Slot -->
        <div class="section-title">📷 Product Image (Camera / Gallery)</div>
        <input type="file" id="intake-file-input" accept="image/*" style="display:none" />
        
        <div class="image-upload-slot" id="upload-slot-area">
          ${e.intakeImage?`
            <div class="image-upload-preview">
              <img src="${e.intakeImage}" alt="Captured item photo" />
            </div>
            <div class="image-upload-btn-row">
              <button type="button" class="button primary" id="ai-analyze-img-btn" style="min-height:32px;padding:4px 10px;font-size:11.5px" ${e.aiAnalyzing?"disabled":""}>
                ${e.aiAnalyzing?"⏳ Analyzing Image...":"✨ AI Auto-Fill from Image"}
              </button>
              <button type="button" class="button secondary" id="reselect-image-btn" style="min-height:32px;padding:4px 10px;font-size:11.5px">
                Change Photo
              </button>
              <button type="button" class="button danger" id="remove-image-btn" style="min-height:32px;padding:4px 10px;font-size:11.5px">
                Remove
              </button>
            </div>
          `:`
            <div style="font-size:26px;margin-bottom:4px">📸</div>
            <strong style="font-size:13px;display:block">Take Photo or Upload from Gallery</strong>
            <div style="font-size:11px;color:var(--muted);margin-top:2px">Tap here to capture packaging, carton label, or receipt</div>
          `}
        </div>

        <div class="section-title">▦ Item Details</div>
        <div class="form-grid">
          <div class="field">
            <label>Date Received *</label>
            <input name="entered" id="intake-date" type="date" value="${b(t.entered)}" required>
          </div>
          <div class="field">
            <label>Recorded By</label>
            <input value="${e.role==="manager"?"Anirban Mukherjee (Manager / Admin)":"Riya Gardener (Category User)"}" disabled style="background:#f8faf9">
          </div>

          <!-- Category Select -->
          <div class="field">
            <label>Category *</label>
            <select name="category" id="intake-category-select" required>
              <option value="Food & Beverage" ${e.intakeCategory==="Food & Beverage"?"selected":""}>Food & Beverage</option>
              <option value="Garden Supplies" ${e.intakeCategory==="Garden Supplies"?"selected":""}>Garden Supplies</option>
              <option value="Housekeeping" ${e.intakeCategory==="Housekeeping"?"selected":""}>Housekeeping</option>
              <option value="Maintenance" ${e.intakeCategory==="Maintenance"?"selected":""}>Maintenance</option>
            </select>
          </div>

          <!-- Subcategory Dropdown (Manager/Admin configurable) -->
          <div class="field">
            <div class="subcat-label-row">
              <label style="margin:0">Subcategory *</label>
              ${e.role==="manager"?`
                <button type="button" class="subcat-manage-btn" id="toggle-subcat-creator">
                  ${e.showSubcatCreator?"✕ Close":"⚙ + Add Subcategory"}
                </button>
              `:'<small style="color:var(--muted);font-size:10px">Admin configured</small>'}
            </div>
            <select name="subcategory" id="intake-subcategory-select" required>
              ${i.map(n=>`<option value="${b(n)}" ${e.intakeSubcategory===n?"selected":""}>${b(n)}</option>`).join("")}
            </select>

            <!-- Inline Manager Subcategory Creator -->
            ${e.showSubcatCreator&&e.role==="manager"?`
              <div class="subcat-creator-box">
                <input id="new-subcat-input" placeholder="New subcategory name..." style="min-height:34px;padding:4px 8px;font-size:12px;flex:1" />
                <button type="button" class="button primary" id="save-new-subcat-btn" style="min-height:34px;padding:4px 10px;font-size:12px">Save</button>
              </div>
            `:""}
          </div>

          <!-- Description / Product Name in full Unicode with Voice Transcription -->
          <div class="field full">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:5px">
              <label style="margin:0">Description / Product Name (Supports Bengali, Hindi, English & Unicode) *</label>
              <span style="font-size:10.5px;color:var(--green);font-weight:700">🌐 Multilingual Unicode</span>
            </div>
            <div class="input-with-voice">
              <input name="description" id="intake-desc" value="${b(t.description)}" placeholder="e.g. বাসমতী চাল, Sunflower Oil, मसूर दाल" required>
              <button type="button" class="mic-btn ${e.recording.active&&e.recording.target==="description"?"recording":""}" id="voice-desc-btn" title="Voice record description">
                ${e.recording.active&&e.recording.target==="description"?"⏹":"🎙️"}
              </button>
            </div>
            ${e.recording.active&&e.recording.target==="description"?`
              <div class="voice-recording-banner">
                <div style="display:flex;align-items:center;gap:7px">
                  <span class="recording-pulse-dot"></span>
                  <strong>Recording product name... (${e.recording.timer}s)</strong>
                </div>
                <button type="button" class="button primary" id="stop-voice-btn" style="min-height:28px;padding:2px 8px;font-size:11px;background:#dc2626">
                  Stop & Transcribe
                </button>
              </div>
            `:""}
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
            <input name="quantity" id="intake-qty-input" type="number" min="0.1" step="0.1" value="${b(t.quantity)}" required>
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
              ${["kg","L","packet","piece","box"].map(n=>`<option value="${n}" ${t.unit===n?"selected":""}>${n}</option>`).join("")}
            </select>
          </div>

          <!-- Warehouse Location -->
          <div class="field">
            <label>Warehouse Location *</label>
            <select name="location" id="intake-location">
              ${["Main Warehouse","Store Room A","Store Room B","Cold Storage"].map(n=>`<option value="${n}" ${t.location===n?"selected":""}>${n}</option>`).join("")}
            </select>
          </div>

          <!-- Pack Dimension -->
          <div class="field">
            <label>Pack Dimension</label>
            <input name="pack" id="intake-pack" value="${b(t.pack)}" placeholder="e.g. 5x2kg Packets">
          </div>

          <!-- Special Notes with Voice Transcription -->
          <div class="field full">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:5px">
              <label style="margin:0">Special Notes / Inspection Comments</label>
              <button type="button" class="mic-btn" id="voice-notes-btn" style="position:static;transform:none;width:auto;height:26px;padding:2px 8px;font-size:11px" title="Voice record notes">
                ${e.recording.active&&e.recording.target==="notes"?"⏹ Stop":"🎙️ Dictate Notes"}
              </button>
            </div>
            <textarea name="notes" id="intake-notes" placeholder="Batch condition, quality seal check, vendor comments...">${b(t.notes)}</textarea>
            ${e.recording.active&&e.recording.target==="notes"?`
              <div class="voice-recording-banner">
                <div style="display:flex;align-items:center;gap:7px">
                  <span class="recording-pulse-dot"></span>
                  <strong>Recording notes... (${e.recording.timer}s)</strong>
                </div>
                <button type="button" class="button primary" id="stop-voice-btn" style="min-height:28px;padding:2px 8px;font-size:11px;background:#dc2626">
                  Stop & Transcribe
                </button>
              </div>
            `:""}
          </div>
        </div>

        <div class="form-actions" style="margin-top:20px">
          <button type="button" class="button secondary" data-page="dashboard" style="flex:1">Cancel</button>
          <button type="submit" class="button primary" style="flex:2">Save Inventory Item</button>
        </div>
      </form>
    </div>
  `}function Y(){const i=_().filter(n=>{var m,p,l;const a=(e.searchQuery||"").toLowerCase(),o=!a||((m=n.description)==null?void 0:m.toLowerCase().includes(a))||((p=n.category)==null?void 0:p.toLowerCase().includes(a))||((l=n.location)==null?void 0:l.toLowerCase().includes(a)),c=e.statusFilter==="all"||n.status===e.statusFilter;return o&&c});return`
    <div class="toolbar">
      <div>
        <div class="eyebrow">Inventory Queue</div>
        <h2>Select Item to Reconcile</h2>
      </div>
      <button class="button primary" data-page="intake">＋ Add Item</button>
    </div>

    <div class="panel" style="padding:15px">
      <div class="filters" style="margin-bottom:14px">
        <input class="search" id="item-search" placeholder="⌕ Search items, category, location (supports বাংলা/हिंदी)..." value="${b(e.searchQuery)}">
        <select id="status-filter" style="width:auto;min-width:140px">
          <option value="all" ${e.statusFilter==="all"?"selected":""}>All Statuses</option>
          <option value="pending" ${e.statusFilter==="pending"?"selected":""}>Pending Only</option>
          <option value="reconciled" ${e.statusFilter==="reconciled"?"selected":""}>Reconciled Only</option>
        </select>
      </div>

      <div id="item-list-container">
        ${i.length?i.map(Q).join(""):'<div class="empty">No inventory items match your search.</div>'}
      </div>
    </div>
  `}function re(){const t=e.selectedItem;if(!t)return Y();const n=120*(t.quantity||1),a=50,o=Number((n*.18).toFixed(2)),m=n-a+o+30;e.payments.length||(e.payments=[{date:"2026-09-16",method:"UPI",source:"Business Bank A/c",amount:Math.min(1e3,m)}]);const p=e.payments.reduce((u,d)=>u+Number(d.amount||0),0),l=Math.max(0,m-p);return`
    <div class="panel">
      <div class="detail-header">
        <div style="display:flex;align-items:center;gap:12px">
          ${K(t)}
          <div>
            <h2>Reconcile ${b(t.description)}</h2>
            <p>${b(t.category)} · ${b(t.subcategory)} · Current Stock: ${t.quantity} ${t.unit}</p>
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
            <input id="inv-number" value="INV-2026-${t.id.replace(/[^0-9]/g,"").slice(0,4)||"0916"}" required>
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
            <strong>${N(m)}</strong>
          </div>
          <div class="money-card">
            <small>Total Paid</small>
            <strong>${N(p)}</strong>
          </div>
          <div class="money-card outstanding">
            <small>Outstanding Balance</small>
            <strong>${N(l)}</strong>
          </div>
        </div>

        <div class="section-title purple" style="justify-content:space-between">
          <span>₹ Payment Details</span>
          <button type="button" class="button secondary" style="min-height:30px;padding:3px 9px;font-size:11px" id="add-payment-btn">＋ Add Split Payment</button>
        </div>
        <div class="payment-list">
          ${e.payments.map((u,d)=>`
            <div class="payment-row">
              <span><strong>#${d+1}</strong> ${u.date}</span>
              <span>${u.method}</span>
              <span>${u.source}</span>
              <strong style="color:var(--green-dark)">${N(u.amount)}</strong>
              <button type="button" class="button danger" style="min-height:28px;padding:2px 7px;font-size:11px" data-remove-payment="${d}">✕</button>
            </div>
          `).join("")}
        </div>

        <div class="section-title">✓ Reconciliation Status & Stock Match</div>
        <div class="form-grid">
          <div class="field">
            <label>Physical Quantity Verified *</label>
            <input value="${t.quantity}" type="number" step="0.1" required>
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
  `}function ce(t,i=800,n=.72){return new Promise((a,o)=>{const c=new FileReader;c.onerror=()=>o(new Error("Failed to read image")),c.onload=m=>{const p=new Image;p.onerror=()=>a(m.target.result),p.onload=()=>{const l=Math.min(1,i/Math.max(p.width||1,p.height||1)),u=Math.max(1,Math.round(p.width*l)),d=Math.max(1,Math.round(p.height*l)),v=document.createElement("canvas");v.width=u,v.height=d;const f=v.getContext("2d");if(!f)return a(m.target.result);f.drawImage(p,0,0,u,d),a(v.toDataURL("image/jpeg",n))},p.src=m.target.result},c.readAsDataURL(t)})}async function V(t){var i;k();try{if(!((i=navigator.mediaDevices)!=null&&i.getUserMedia)||typeof MediaRecorder>"u")throw new Error("Microphone recording unavailable in this WebView");const n=await navigator.mediaDevices.getUserMedia({audio:!0});e.recording.chunks=[];const a=new MediaRecorder(n);e.recording.recorder=a,e.recording.active=!0,e.recording.target=t,e.recording.timer=0,a.ondataavailable=o=>{o.data.size>0&&e.recording.chunks.push(o.data)},a.onstop=async()=>{clearInterval(e.recording.intervalId),n.getTracks().forEach(c=>c.stop());const o=new Blob(e.recording.chunks,{type:a.mimeType||"audio/webm"});await le(o,t)},a.start(),e.recording.intervalId=setInterval(()=>{k(),e.recording.timer+=1,g()},1e3),g()}catch(n){console.error("Microphone access error:",n),S("Microphone access denied or unavailable"),e.recording.active=!1,g()}}function z(){k(),e.recording.recorder&&e.recording.recorder.state!=="inactive"&&e.recording.recorder.stop(),e.recording.active=!1,clearInterval(e.recording.intervalId),g()}function X(t){if(t.description&&(e.intakeDraft.description=t.description),t.category&&e.subcategories[t.category]&&(e.intakeCategory=t.category),t.subcategory){const i=e.subcategories[e.intakeCategory]||[];i.includes(t.subcategory)||i.push(t.subcategory),e.intakeSubcategory=t.subcategory}t.quantity&&(e.intakeDraft.quantity=t.quantity),t.unit&&(e.intakeDraft.unit=t.unit),t.location&&(e.intakeDraft.location=t.location),t.notes&&(e.intakeDraft.notes=t.notes)}async function le(t,i){S("⏳ Transcribing audio...");try{const n=new FileReader;n.readAsDataURL(t),n.onloadend=async()=>{try{const a=n.result;if(i==="whole_intake"){const o=await E("/ai/analyze-voice",{method:"POST",body:JSON.stringify({audioData:a,mimeType:t.type})});X(o),S("✨ AI auto-populated intake fields from voice!"),g()}else{const o=await E("/ai/transcribe-voice",{method:"POST",body:JSON.stringify({audioData:a,mimeType:t.type})});i==="description"?e.intakeDraft.description=o.text||"":i==="notes"&&(e.intakeDraft.notes=o.text||""),S("✓ Voice transcribed"),g()}}catch(a){P(a)}}}catch(n){P(n)}}async function de(){if(e.intakeImage){k(),e.aiAnalyzing=!0,g(),S("🔍 AI analyzing product packaging/label...");try{const t=await E("/ai/analyze-image",{method:"POST",body:JSON.stringify({imageData:e.intakeImage,mimeType:"image/jpeg"})});X(t),S("✨ AI auto-filled fields from image!")}catch(t){P(t)}finally{e.aiAnalyzing=!1,g()}}}function ue(){var p,l,u,d,v,f,w,C,L,T,U,W;document.querySelectorAll("[data-page]").forEach(r=>{r.addEventListener("click",()=>{k(),e.page=r.dataset.page,g()})}),document.querySelectorAll("[data-reconcile]").forEach(r=>{r.addEventListener("click",()=>{const s=e.items.find(y=>y.id===r.dataset.reconcile);s&&(e.selectedItem=s,e.payments=[],e.page="reconciliation",g())})}),(p=document.querySelector("#role-select"))==null||p.addEventListener("change",r=>{k(),e.role=r.target.value,localStorage.setItem("stockwise-role",e.role),g()}),["#intake-date","#intake-desc","#intake-qty-input","#intake-unit","#intake-location","#intake-pack","#intake-notes","#intake-subcategory-select"].forEach(r=>{var s,y;(s=document.querySelector(r))==null||s.addEventListener("input",k),(y=document.querySelector(r))==null||y.addEventListener("change",k)}),document.querySelectorAll("[data-step]").forEach(r=>{r.addEventListener("click",()=>{const s=document.querySelector("#intake-qty-input");if(s){const y=parseFloat(r.dataset.step),I=parseFloat(s.value)||0,h=Math.max(.1,Number((I+y).toFixed(2)));s.value=h,e.intakeDraft.quantity=h}})});const t=document.querySelector("#intake-category-select");t&&t.addEventListener("change",r=>{k(),e.intakeCategory=r.target.value;const s=e.subcategories[e.intakeCategory]||[];e.intakeSubcategory=s[0]||"",g()}),(l=document.querySelector("#toggle-subcat-creator"))==null||l.addEventListener("click",()=>{k(),e.showSubcatCreator=!e.showSubcatCreator,g()}),(u=document.querySelector("#save-new-subcat-btn"))==null||u.addEventListener("click",async()=>{k();const r=document.querySelector("#new-subcat-input"),s=((r==null?void 0:r.value)||"").trim();if(!s)return S("Enter subcategory name");try{await E("/subcategories",{method:"POST",body:JSON.stringify({category:e.intakeCategory,subcategory:s})}),e.subcategories[e.intakeCategory].includes(s)||e.subcategories[e.intakeCategory].push(s),e.intakeSubcategory=s,e.showSubcatCreator=!1,g(),S(`Added subcategory "${s}"`)}catch(y){P(y)}});const i=document.querySelector("#intake-file-input"),n=document.querySelector("#upload-slot-area"),a=document.querySelector("#trigger-camera-btn"),o=()=>i==null?void 0:i.click();n&&!e.intakeImage&&n.addEventListener("click",o),a==null||a.addEventListener("click",o),(d=document.querySelector("#reselect-image-btn"))==null||d.addEventListener("click",o),i==null||i.addEventListener("change",async r=>{var y;const s=(y=r.target.files)==null?void 0:y[0];if(s){k();try{e.intakeImage=await ce(s),g(),S("Image loaded. Tap 'AI Auto-Fill' to extract details.")}catch(I){P(I)}}}),(v=document.querySelector("#remove-image-btn"))==null||v.addEventListener("click",()=>{k(),e.intakeImage=null,g()}),(f=document.querySelector("#ai-analyze-img-btn"))==null||f.addEventListener("click",de),document.querySelectorAll(".unicode-chip").forEach(r=>{r.addEventListener("click",()=>{const s=document.querySelector("#intake-desc");s&&(s.value=r.dataset.fill,e.intakeDraft.description=r.dataset.fill,s.focus())})}),(w=document.querySelector("#voice-desc-btn"))==null||w.addEventListener("click",()=>{e.recording.active?z():V("description")}),(C=document.querySelector("#voice-notes-btn"))==null||C.addEventListener("click",()=>{e.recording.active?z():V("notes")}),(L=document.querySelector("#ai-voice-all-btn"))==null||L.addEventListener("click",()=>{e.recording.active?z():V("whole_intake")}),document.querySelectorAll("#stop-voice-btn").forEach(r=>{r.addEventListener("click",z)});const c=document.querySelector("#item-search");c&&c.addEventListener("input",r=>{e.searchQuery=r.target.value;const s=document.querySelector("#item-list-container");if(s){const I=_().filter(h=>{var M,D,O;const $=(e.searchQuery||"").toLowerCase(),q=!$||((M=h.description)==null?void 0:M.toLowerCase().includes($))||((D=h.category)==null?void 0:D.toLowerCase().includes($))||((O=h.location)==null?void 0:O.toLowerCase().includes($)),G=e.statusFilter==="all"||h.status===e.statusFilter;return q&&G});s.innerHTML=I.length?I.map(Q).join(""):'<div class="empty">No inventory items match your search.</div>',s.querySelectorAll("[data-reconcile]").forEach(h=>{h.addEventListener("click",()=>{const $=e.items.find(q=>q.id===h.dataset.reconcile);$&&(e.selectedItem=$,e.payments=[],e.page="reconciliation",g())})})}});const m=document.querySelector("#status-filter");m&&m.addEventListener("change",r=>{e.statusFilter=r.target.value,g()}),(T=document.querySelector("#intake-form"))==null||T.addEventListener("submit",async r=>{r.preventDefault();try{const s=Object.fromEntries(new FormData(r.target)),y={description:s.description,category:s.category,subcategory:s.subcategory,quantity:Number(s.quantity),unit:s.unit,location:s.location,enteredAt:s.entered,image:e.intakeImage||null,notes:s.notes||null,createdBy:e.role==="manager"?"usr_manager":"usr_category_user"},I=await E("/items",{method:"POST",body:JSON.stringify(y)});e.items.unshift(I),e.intakeImage=null,e.intakeDraft=Z(),e.page="selection",g(),S("Inventory item saved to warehouse")}catch(s){P(s)}}),(U=document.querySelector("#reconcile-form"))==null||U.addEventListener("submit",async r=>{var s,y,I,h,$;if(r.preventDefault(),!!e.selectedItem)try{const q=document.querySelector("#reconcile-status").value,G=((s=document.querySelector("#inv-date"))==null?void 0:s.value)||"2026-09-16",M=((y=document.querySelector("#inv-number"))==null?void 0:y.value)||"INV-001",D=((I=document.querySelector("#inv-supplier"))==null?void 0:I.value)||"Sharma Traders",O=((h=document.querySelector("#inv-method"))==null?void 0:h.value)||"Local Market",ee=(($=document.querySelector("#reconcile-notes"))==null?void 0:$.value)||"";await E(`/items/${e.selectedItem.id}/reconciliation`,{method:"POST",body:JSON.stringify({invoiceNumber:M,invoiceDate:G,supplier:D,purchaseMethod:O,totalAmount:1400,notes:ee,status:q,payments:e.payments.map(B=>({paymentDate:B.date,paymentMethod:B.method,paymentSource:B.source,amount:B.amount}))})}),e.selectedItem.status=q,e.page="selection",g(),S(q==="reconciled"?"Reconciliation completed":"Saved as pending verification")}catch(q){P(q)}}),(W=document.querySelector("#add-payment-btn"))==null||W.addEventListener("click",()=>{e.payments.push({date:"2026-09-16",method:e.payments.length?"Cash":"UPI",source:e.payments.length?"Petty Cash":"Business Bank A/c",amount:200}),g()}),document.querySelectorAll("[data-remove-payment]").forEach(r=>{r.addEventListener("click",()=>{const s=Number(r.dataset.removePayment);e.payments.splice(s,1),g()})})}function S(t){const i=document.querySelector("#toast");i&&(i.textContent=t,i.classList.add("show"),setTimeout(()=>i.classList.remove("show"),3e3))}Promise.all([E("/items"),E("/subcategories").catch(()=>null)]).then(([t,i])=>{e.items=t,i&&(e.subcategories=i),g()}).catch(t=>{console.error("Initial load error:",t),g(),S("API connection error. Ensure server is active.")});
