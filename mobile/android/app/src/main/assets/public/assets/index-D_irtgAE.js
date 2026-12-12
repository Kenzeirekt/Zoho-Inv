(function(){const i=document.createElement("link").relList;if(i&&i.supports&&i.supports("modulepreload"))return;for(const a of document.querySelectorAll('link[rel="modulepreload"]'))o(a);new MutationObserver(a=>{for(const d of a)if(d.type==="childList")for(const m of d.addedNodes)m.tagName==="LINK"&&m.rel==="modulepreload"&&o(m)}).observe(document,{childList:!0,subtree:!0});function n(a){const d={};return a.integrity&&(d.integrity=a.integrity),a.referrerPolicy&&(d.referrerPolicy=a.referrerPolicy),a.crossOrigin==="use-credentials"?d.credentials="include":a.crossOrigin==="anonymous"?d.credentials="omit":d.credentials="same-origin",d}function o(a){if(a.ep)return;a.ep=!0;const d=n(a);fetch(a.href,d)}})();const j={},xe={"Food & Beverage":["Grains & Pulses","Oils","Sweeteners","Beverages","Cereal","Spices","Dairy & Bakery","Snacks"],"Garden Supplies":["Fertilizers & Soil","Seeds & Bulbs","Tools & Equipment","Pest Control","Pots & Planters"],Housekeeping:["Cleaning Agents","Paper & Disposables","Linens & Towels","Waste Management"],Maintenance:["Electrical","Plumbing","Hardware & Tools","Paints & Solvents"]},C={apiBase:"stockwise-api-base",cachedItems:"stockwise-cache-items-v1",cachedSubcategories:"stockwise-cache-subcategories-v1",syncQueue:"stockwise-sync-queue-v1"},R=()=>new Date().toISOString().split("T")[0],q=t=>Math.round((Number(t||0)+Number.EPSILON)*100)/100,_=(t="Food & Beverage")=>({entered:R(),description:"",quantity:10,unit:"kg",location:"Main Warehouse",pack:"",notes:"",category:t}),e={authChecked:!1,setupRequired:!1,authToken:null,user:null,usersList:[],page:"dashboard",items:[],selectedItem:null,selectedDetail:null,reconcileDraft:null,payments:[],searchQuery:"",statusFilter:"all",subcategories:JSON.parse(JSON.stringify(xe)),intakeCategory:"Food & Beverage",intakeSubcategory:"Grains & Pulses",intakeImage:null,intakeDraft:_(),showSubcatCreator:!1,apiBaseUrl:typeof localStorage<"u"&&localStorage.getItem(C.apiBase)||typeof import.meta<"u"&&(j==null?void 0:j.VITE_STOCKWISE_API_BASE)||"",syncQueue:[],syncing:!1,connectionTestResult:null,recording:{active:!1,target:null,timer:0,intervalId:null,recorder:null,chunks:[]},aiAnalyzing:!1},$e=document.querySelector("#app"),s=t=>String(t??"").replace(/[&<>"']/g,i=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#039;"})[i]),N=t=>`₹ ${Number(t||0).toLocaleString("en-IN",{minimumFractionDigits:2,maximumFractionDigits:2})}`,ye=(typeof window<"u"&&window.fetch?window.fetch:fetch).bind(window),be=()=>{var t,i,n,o;return!!(typeof window<"u"&&((i=(t=window.Capacitor)==null?void 0:t.isNativePlatform)!=null&&i.call(t)||((n=window.Capacitor)==null?void 0:n.platform)==="android"||((o=window.Capacitor)==null?void 0:o.platform)==="ios"||window.location.protocol==="capacitor:"))};function J(t,i){try{const n=localStorage.getItem(t);if(n)return JSON.parse(n)}catch{}return JSON.parse(JSON.stringify(i))}function z(t,i){try{localStorage.setItem(t,JSON.stringify(i))}catch(n){console.warn("Storage write warning:",n)}}function qe(){e.syncQueue=J(C.syncQueue,[])}function V(){z(C.syncQueue,e.syncQueue)}function fe(t){const i=String(t||"").trim().replace(/\/+$/,"");if(!i)return"";if(!/^https?:\/\//i.test(i))throw new Error("Server URL must start with http:// or https://");return i}function Ce(){return`${(e.apiBaseUrl||"").trim().replace(/\/+$/,"")}/api`}function Ee(){return`${(e.apiBaseUrl||"").trim().replace(/\/+$/,"")}/health`}function U(){return e.user?e.user.role==="manager"?e.items:e.items.filter(t=>t.category===e.user.assignedCategory):[]}function he(t){return t.image&&(/^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(t.image)||/^https:\/\//i.test(t.image))?`<div class="item-thumb" style="overflow:hidden;padding:0;background:#e2e8f0"><img src="${s(t.image)}" alt="${s(t.description||"Product")}" referrerpolicy="no-referrer" style="width:100%;height:100%;object-fit:cover;border-radius:10px" /></div>`:`<div class="item-thumb">${{"Grains & Pulses":"🌾",Oils:"🫗",Sweeteners:"🧂",Beverages:"🍵",Cereal:"🌰",Spices:"🟠","Dairy & Bakery":"🥛",Snacks:"🍿"}[t.subcategory]||"📦"}</div>`}async function h(t,i={}){const n={"Content-Type":"application/json",...i.headers||{}};e.authToken&&!n.Authorization&&(n.Authorization=`Bearer ${e.authToken}`);const o=(e.apiBaseUrl||"").trim().replace(/\/+$/,"");if(be()&&!o)throw new Error("Configure your Stockwise Server URL in Server & Sync before connecting.");let a;try{a=await ye(`${Ce()}${t}`,{...i,headers:n})}catch{const v=new Error("Unable to reach server. Check network or Server URL.");throw v.isNetworkError=!0,v}if(!(a.headers.get("content-type")||"").toLowerCase().includes("application/json")){const u=new Error("Unexpected server response (non-JSON). Verify Server URL.");throw u.isNetworkError=!0,u}const m=await a.json();if(!a.ok){const u=new Error((m==null?void 0:m.error)||`Request failed (${a.status})`);throw u.status=a.status,u.code=m==null?void 0:m.code,a.status===401&&t!=="/auth/login"&&t!=="/auth/setup"&&(e.authToken=null,e.user=null,p()),u}return m}function T({type:t,method:i,path:n,body:o,label:a}){e.syncQueue.push({id:`Q-${Date.now()}-${Math.random().toString(36).slice(2,6).toUpperCase()}`,type:t,method:i,path:n,body:o,label:a,createdAt:new Date().toISOString(),lastError:null}),V()}async function O(){if(e.syncing||!e.authToken||e.syncQueue.length===0)return;e.syncing=!0,p();let t=0;const i=[];for(let n=0;n<e.syncQueue.length;n+=1){const o=e.syncQueue[n];try{await h(o.path,{method:o.method,body:JSON.stringify(o.body)}),t+=1}catch(a){if(a.isNetworkError){i.push(...e.syncQueue.slice(n));break}i.push({...o,lastError:a.message})}}e.syncQueue=i,V(),e.syncing=!1,t>0?(await D().catch(()=>{}),b(`Synced ${t} offline action${t>1?"s":""}`)):i.some(n=>n.lastError)&&b("Some queued changes need attention in Sync Queue"),p()}async function D(){var i,n;if(!e.authToken)return;try{const[o,a]=await Promise.all([h("/items"),h("/subcategories").catch(()=>null)]);e.items=o,z(C.cachedItems,o),a&&(e.subcategories=a,z(C.cachedSubcategories,a)),((i=e.user)==null?void 0:i.role)==="manager"&&(e.usersList=await h("/users").catch(()=>[]))}catch(o){if(o.isNetworkError)e.items=J(C.cachedItems,e.items),e.subcategories=J(C.cachedSubcategories,e.subcategories),b("Offline mode: showing cached inventory");else throw o}((n=e.user)==null?void 0:n.role)==="category_user"&&e.user.assignedCategory&&(e.intakeCategory=e.user.assignedCategory);const t=e.subcategories[e.intakeCategory]||[];t.includes(e.intakeSubcategory)||(e.intakeSubcategory=t[0]||"")}function k(t){b((t==null?void 0:t.message)||"Something went wrong")}function x(){if(e.page!=="intake")return;const t=document.querySelector("#intake-date"),i=document.querySelector("#intake-desc"),n=document.querySelector("#intake-qty-input"),o=document.querySelector("#intake-unit"),a=document.querySelector("#intake-location"),d=document.querySelector("#intake-pack"),m=document.querySelector("#intake-notes"),u=document.querySelector("#intake-subcategory-select");t&&(e.intakeDraft.entered=t.value),i&&(e.intakeDraft.description=i.value),n&&(e.intakeDraft.quantity=n.value),o&&(e.intakeDraft.unit=o.value),a&&(e.intakeDraft.location=a.value),d&&(e.intakeDraft.pack=d.value),m&&(e.intakeDraft.notes=m.value),u&&u.value&&(e.intakeSubcategory=u.value)}function Q(){const t=e.reconcileDraft;if(!t)return{subtotal:0,total:0,paid:0,outstanding:0};const i=q(t.subtotal),n=q(t.discount),o=q(t.taxAmount),a=q(t.otherCharges),d=q(Math.max(0,i-n+o+a)),m=q(e.payments.reduce((v,f)=>v+Number(f.amount||0),0)),u=q(d-m);return{subtotal:i,total:d,paid:m,outstanding:u}}function pe(){const{total:t,paid:i,outstanding:n}=Q(),o=document.querySelector("#rec-summary-total"),a=document.querySelector("#rec-summary-paid"),d=document.querySelector("#rec-summary-outstanding"),m=document.querySelector("#rec-qty-variance");if(o&&(o.textContent=N(t)),a&&(a.textContent=N(i)),d&&(d.textContent=N(n),d.style.color=n<-.01?"var(--danger)":""),m&&e.selectedItem&&e.reconcileDraft){const u=q(Number(e.reconcileDraft.verifiedQuantity||0)-Number(e.selectedItem.quantity||0));m.textContent=Math.abs(u)>1e-4?`Variance vs recorded (${e.selectedItem.quantity} ${e.selectedItem.unit}): ${u>0?"+":""}${u} ${e.selectedItem.unit} (logged automatically on save)`:"Matches recorded intake quantity"}}function p(){const t=U().filter(i=>i.status==="pending").length;$e.innerHTML=`
    ${Ie(t)}
    <div class="toast" id="toast"></div>
  `,Oe()}function Ie(t){var a;if(!e.authChecked)return`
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
    `;if(!e.authToken||!e.user)return De();const i={dashboard:"Overview",intake:"Stock Intake",selection:`Reconciliation (${t})`,reconciliation:(a=e.reconcileDraft)!=null&&a.hasExistingInvoice?"Invoice & Audit":"Reconcile Item",account:"Account & Sync"}[e.page]||"Overview",n=(e.user.fullName||e.user.username||"Account").split(" ")[0],o=e.syncQueue.length>0?` (${e.syncQueue.length})`:"";return`
    <div class="simulator-canvas">
      <div class="mobile-device-frame">
        <div class="phone-top-spacer" aria-hidden="true"></div>

        <div class="mobile-topbar">
          <div class="mobile-topbar-title">
            ${e.page==="reconciliation"?'<button type="button" class="button secondary" style="min-height:32px;padding:4px 8px;font-size:12px" data-page="selection">←</button>':'<div class="brand-mark" style="width:28px;height:28px;font-size:13px;border-width:1.5px;flex-shrink:0">S</div>'}
            <div style="min-width:0">
              <div style="font-size:10px;opacity:0.8;font-weight:700;letter-spacing:0.5px;text-transform:uppercase">Stockwise</div>
              <h2>${s(i)}</h2>
            </div>
          </div>
          <div class="mobile-topbar-actions">
            <button type="button" class="user-chip-btn" data-page="account" title="Account and Sync Settings">
              <span>${s(n)}${s(o)}</span>
            </button>
            ${e.page!=="intake"?'<button type="button" class="button secondary" style="min-height:32px;padding:4px 10px;font-size:11px" data-page="intake">＋ Add</button>':""}
          </div>
        </div>

        <div class="phone-screen" id="phone-screen">
          <div class="mobile-content">
            ${e.syncQueue.length>0&&e.page!=="account"?`
              <div class="sync-banner">
                <span><strong>${e.syncQueue.length}</strong> offline change${e.syncQueue.length>1?"s":""} queued</span>
                <button type="button" class="button primary" id="banner-sync-btn" style="min-height:32px;padding:4px 10px;font-size:11.5px" ${e.syncing?"disabled":""}>
                  ${e.syncing?"Syncing...":"Sync Now"}
                </button>
              </div>
            `:""}
            ${Ne()}
          </div>
        </div>

        <nav class="mobile-tab-bar">
          <button type="button" class="tab-item ${e.page==="dashboard"?"active":""}" data-page="dashboard">
            <span class="tab-icon">⌂</span>
            <span class="tab-label">Home</span>
          </button>
          <button type="button" class="tab-item ${e.page==="intake"?"active":""}" data-page="intake">
            <span class="tab-icon">＋</span>
            <span class="tab-label">Intake</span>
          </button>
          <button type="button" class="tab-item ${e.page==="selection"||e.page==="reconciliation"?"active":""}" data-page="selection">
            <span class="tab-icon">☷</span>
            <span class="tab-label">Queue</span>
            ${t>0?`<span class="tab-badge">${t}</span>`:""}
          </button>
        </nav>

        <div class="phone-home-indicator"></div>
      </div>
    </div>
  `}function De(){return`
    <div class="simulator-canvas">
      <div class="mobile-device-frame">
        <div class="phone-top-spacer" aria-hidden="true"></div>
        <div class="mobile-topbar">
          <div class="mobile-topbar-title">
            <div class="brand-mark" style="width:28px;height:28px;font-size:13px;border-width:1.5px;flex-shrink:0">S</div>
            <div>
              <div style="font-size:10px;opacity:0.8;font-weight:700;letter-spacing:0.5px;text-transform:uppercase">Stockwise</div>
              <h2>${e.setupRequired?"Initial Setup":"Sign In"}</h2>
            </div>
          </div>
        </div>
        <div class="phone-screen">
          <div class="mobile-content">
            ${e.setupRequired?`
              <div class="auth-card">
                <h2>Create Manager Account</h2>
                <p class="auth-subtitle">First-run setup: create the primary warehouse manager account to unlock Stockwise.</p>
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
                    <input id="setup-email" type="email" placeholder="manager@company.com" required />
                  </div>
                  <div class="field" style="margin-bottom:16px">
                    <label>Password (min 8 characters) *</label>
                    <input id="setup-password" type="password" minlength="8" required />
                  </div>
                  <button type="submit" class="button primary" style="width:100%">Create Manager & Continue</button>
                </form>
              </div>
            `:`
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
                <span style="font-size:11px;color:var(--muted)">${be()?"Android Remote API":"API Endpoint"}</span>
              </div>
              <div class="field" style="margin-bottom:10px">
                <label>Backend Server URL (leave blank for same-origin web)</label>
                <input id="auth-api-base" value="${s(e.apiBaseUrl)}" placeholder="https://your-stockwise-api.run.app" />
              </div>
              <div style="display:flex;gap:8px">
                <button type="button" class="button secondary" id="save-api-base-btn" style="flex:1">Save URL</button>
                <button type="button" class="button secondary" id="test-api-base-btn" style="flex:1">Test Server</button>
              </div>
              ${e.connectionTestResult?`
                <div style="margin-top:10px;font-size:12px;color:${e.connectionTestResult.ok?"var(--green-dark)":"var(--danger)"};font-weight:600">
                  ${s(e.connectionTestResult.message)}
                </div>
              `:""}
            </div>
          </div>
        </div>
        <div class="phone-home-indicator"></div>
      </div>
    </div>
  `}function Ne(){switch(e.page){case"dashboard":return me();case"intake":return Ae();case"selection":return Se();case"reconciliation":return Le();case"account":return Pe();default:return me()}}function me(){const t=U(),i=t.filter(a=>a.status==="pending").length,n=[...new Set(t.map(a=>a.category))].length,o=t.reduce((a,d)=>a+Number(d.quantity||0),0);return`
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
        <strong class="stat-value">${o.toLocaleString("en-IN")}</strong>
        <div class="stat-note">Current recorded qty</div>
      </div>
      <div class="stat-card">
        <span class="stat-label">Active categories</span>
        <strong class="stat-value">${n}</strong>
        <div class="stat-note">${e.user.role==="manager"?"Manager visibility":s(e.user.assignedCategory||"Category scope")}</div>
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
      ${t.filter(a=>a.status==="pending").slice(0,6).map(G).join("")||'<div class="empty">All items are reconciled!</div>'}
    </div>
  `}function G(t){return`
    <div class="mobile-item-card">
      <div class="mobile-card-top">
        <div style="display:flex;gap:11px;align-items:center;min-width:0">
          ${he(t)}
          <div style="min-width:0">
            <div class="item-name" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${s(t.description)}</div>
            <div class="item-meta">${s(t.category)} · ${s(t.subcategory)} · ${s(t.location)}${t.packDimension?` · ${s(t.packDimension)}`:""}</div>
          </div>
        </div>
        <span class="badge ${t.status}">${t.status==="pending"?"Pending":"Reconciled"}</span>
      </div>
      <div class="mobile-card-body">
        <div>
          <span style="font-size:11px;color:var(--muted);font-weight:600">Stock:</span>
          <strong style="font-size:14px;color:var(--ink);font-variant-numeric:tabular-nums">${t.quantity} ${s(t.unit)}</strong>
        </div>
        <button type="button" class="button ${t.status==="pending"?"primary":"secondary"}" style="min-height:36px;padding:5px 12px;font-size:12px" data-reconcile="${s(t.id)}">
          ${t.status==="pending"?"Reconcile →":"View Invoice"}
        </button>
      </div>
    </div>
  `}function Ae(){const t=e.intakeDraft,i=e.user.role==="manager",n=i?Object.keys(e.subcategories):[e.user.assignedCategory||e.intakeCategory],o=e.subcategories[e.intakeCategory]||[];return`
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
        ${e.recording.active&&e.recording.target==="whole_intake"?`
          <div class="voice-recording-banner">
            <div style="display:flex;align-items:center;gap:7px">
              <span class="recording-pulse-dot"></span>
              <strong>Listening to full intake... (<span id="voice-recording-timer">${e.recording.timer}</span>s)</strong>
            </div>
            <button type="button" class="button primary" id="stop-voice-btn" style="min-height:32px;padding:2px 8px;font-size:11px;background:#dc2626">
              ⏹ Done / Process
            </button>
          </div>
        `:""}
      </div>

      <form id="intake-form">
        <div class="section-title">Product Image (Camera / Gallery)</div>
        <input type="file" id="intake-file-input" accept="image/*" style="display:none" />

        <div class="image-upload-slot" id="upload-slot-area">
          ${e.intakeImage&&/^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(e.intakeImage)?`
            <div class="image-upload-preview">
              <img src="${s(e.intakeImage)}" alt="Captured item photo" referrerpolicy="no-referrer" />
            </div>
            <div class="image-upload-btn-row">
              <button type="button" class="button primary" id="ai-analyze-img-btn" style="min-height:36px;padding:4px 10px;font-size:11.5px" ${e.aiAnalyzing?"disabled":""}>
                ${e.aiAnalyzing?"⏳ Analyzing Image...":"✨ AI Auto-Fill from Image"}
              </button>
              <button type="button" class="button secondary" id="reselect-image-btn" style="min-height:36px;padding:4px 10px;font-size:11.5px">
                Change Photo
              </button>
              <button type="button" class="button danger" id="remove-image-btn" style="min-height:36px;padding:4px 10px;font-size:11.5px">
                Remove
              </button>
            </div>
          `:`
            <div style="font-size:26px;margin-bottom:4px">📸</div>
            <strong style="font-size:13px;display:block">Take Photo or Upload from Gallery</strong>
            <div style="font-size:11px;color:var(--muted);margin-top:2px">Tap here to capture packaging, carton label, or receipt</div>
          `}
        </div>

        <div class="section-title">Item Details</div>
        <div class="form-grid">
          <div class="field">
            <label>Date Received *</label>
            <input name="entered" id="intake-date" type="date" value="${s(t.entered)}" required>
          </div>
          <div class="field">
            <label>Recorded By</label>
            <input value="${s(e.user.fullName)} (${i?"Manager":s(e.user.assignedCategory||"Category User")})" disabled style="background:#f8faf9">
          </div>

          <div class="field">
            <label>Category *</label>
            <select name="category" id="intake-category-select" required ${i?"":"disabled"}>
              ${n.map(a=>`<option value="${s(a)}" ${e.intakeCategory===a?"selected":""}>${s(a)}</option>`).join("")}
            </select>
            ${i?"":`<input type="hidden" name="category" value="${s(e.intakeCategory)}" />`}
          </div>

          <div class="field">
            <div class="subcat-label-row">
              <label style="margin:0">Subcategory *</label>
              ${i?`
                <button type="button" class="subcat-manage-btn" id="toggle-subcat-creator">
                  ${e.showSubcatCreator?"✕ Close":"⚙ + Add Subcategory"}
                </button>
              `:'<small style="color:var(--muted);font-size:10px">Manager configured</small>'}
            </div>
            <select name="subcategory" id="intake-subcategory-select" required>
              ${o.map(a=>`<option value="${s(a)}" ${e.intakeSubcategory===a?"selected":""}>${s(a)}</option>`).join("")}
            </select>

            ${e.showSubcatCreator&&i?`
              <div class="subcat-creator-box">
                <input id="new-subcat-input" placeholder="New subcategory name..." style="min-height:36px;padding:4px 8px;font-size:12px;flex:1" />
                <button type="button" class="button primary" id="save-new-subcat-btn" style="min-height:36px;padding:4px 10px;font-size:12px">Save</button>
              </div>
            `:""}
          </div>

          <div class="field full">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:5px">
              <label style="margin:0">Description / Product Name *</label>
              <span style="font-size:10.5px;color:var(--green);font-weight:700">Multilingual Unicode</span>
            </div>
            <div class="input-with-voice">
              <input name="description" id="intake-desc" value="${s(t.description)}" placeholder="e.g. বাসমতী চাল, Sunflower Oil, मसूर दाल" required>
              <button type="button" class="mic-btn ${e.recording.active&&e.recording.target==="description"?"recording":""}" id="voice-desc-btn" title="Voice record description">
                ${e.recording.active&&e.recording.target==="description"?"⏹":"🎙️"}
              </button>
            </div>
            ${e.recording.active&&e.recording.target==="description"?`
              <div class="voice-recording-banner">
                <div style="display:flex;align-items:center;gap:7px">
                  <span class="recording-pulse-dot"></span>
                  <strong>Recording product name... (<span id="voice-recording-timer">${e.recording.timer}</span>s)</strong>
                </div>
                <button type="button" class="button primary" id="stop-voice-btn" style="min-height:32px;padding:2px 8px;font-size:11px;background:#dc2626">
                  Stop & Transcribe
                </button>
              </div>
            `:""}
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
            <input name="quantity" id="intake-qty-input" type="number" min="0.1" step="0.1" value="${s(t.quantity)}" required>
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
              ${["kg","L","packet","piece","box"].map(a=>`<option value="${a}" ${t.unit===a?"selected":""}>${a}</option>`).join("")}
            </select>
          </div>

          <div class="field">
            <label>Warehouse Location *</label>
            <select name="location" id="intake-location">
              ${["Main Warehouse","Store Room A","Store Room B","Cold Storage"].map(a=>`<option value="${a}" ${t.location===a?"selected":""}>${a}</option>`).join("")}
            </select>
          </div>

          <div class="field">
            <label>Pack Dimension</label>
            <input name="pack" id="intake-pack" value="${s(t.pack)}" placeholder="e.g. 5x2kg Packets">
          </div>

          <div class="field full">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:5px">
              <label style="margin:0">Special Notes / Inspection Comments</label>
              <button type="button" class="mic-btn" id="voice-notes-btn" style="position:static;transform:none;width:auto;height:30px;padding:2px 8px;font-size:11px" title="Voice record notes">
                ${e.recording.active&&e.recording.target==="notes"?"⏹ Stop":"🎙️ Dictate Notes"}
              </button>
            </div>
            <textarea name="notes" id="intake-notes" placeholder="Batch condition, quality seal check, vendor comments...">${s(t.notes)}</textarea>
            ${e.recording.active&&e.recording.target==="notes"?`
              <div class="voice-recording-banner">
                <div style="display:flex;align-items:center;gap:7px">
                  <span class="recording-pulse-dot"></span>
                  <strong>Recording notes... (<span id="voice-recording-timer">${e.recording.timer}</span>s)</strong>
                </div>
                <button type="button" class="button primary" id="stop-voice-btn" style="min-height:32px;padding:2px 8px;font-size:11px;background:#dc2626">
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
  `}function Se(){const i=U().filter(n=>{var m,u,v,f,w;const o=(e.searchQuery||"").toLowerCase(),a=!o||((m=n.description)==null?void 0:m.toLowerCase().includes(o))||((u=n.category)==null?void 0:u.toLowerCase().includes(o))||((v=n.subcategory)==null?void 0:v.toLowerCase().includes(o))||((f=n.location)==null?void 0:f.toLowerCase().includes(o))||((w=n.notes)==null?void 0:w.toLowerCase().includes(o)),d=e.statusFilter==="all"||n.status===e.statusFilter;return a&&d});return`
    <div class="toolbar">
      <div>
        <div class="eyebrow">Inventory Queue</div>
        <h2>Select Item to Reconcile</h2>
      </div>
      <button type="button" class="button primary" data-page="intake">＋ Add Item</button>
    </div>

    <div class="panel" style="padding:15px">
      <div class="filters" style="margin-bottom:14px">
        <input class="search" id="item-search" placeholder="Search items, subcategory, location, notes..." value="${s(e.searchQuery)}">
        <select id="status-filter" style="width:auto;min-width:140px">
          <option value="all" ${e.statusFilter==="all"?"selected":""}>All Statuses</option>
          <option value="pending" ${e.statusFilter==="pending"?"selected":""}>Pending Only</option>
          <option value="reconciled" ${e.statusFilter==="reconciled"?"selected":""}>Reconciled Only</option>
        </select>
      </div>

      <div id="item-list-container">
        ${i.length?i.map(G).join(""):'<div class="empty">No inventory items match your search.</div>'}
      </div>
    </div>
  `}function Le(){var u;const t=e.selectedItem,i=e.reconcileDraft;if(!t||!i)return Se();const{total:n,paid:o,outstanding:a}=Q(),d=((u=e.selectedDetail)==null?void 0:u.movements)||[],m=q(Number(i.verifiedQuantity||0)-Number(t.quantity||0));return`
    <div class="panel">
      <div class="detail-header">
        <div style="display:flex;align-items:center;gap:12px">
          ${he(t)}
          <div>
            <h2>${i.hasExistingInvoice?"Invoice & Audit:":"Reconcile:"} ${s(t.description)}</h2>
            <p>${s(t.category)} · ${s(t.subcategory)} · Current Stock: <strong>${t.quantity} ${s(t.unit)}</strong>${t.packDimension?` · ${s(t.packDimension)}`:""}</p>
          </div>
        </div>
        <button type="button" class="button secondary" data-page="selection">← Back to Queue</button>
      </div>

      <form id="reconcile-form" style="margin-top:14px">
        <div class="section-title blue">Supplier & Invoice Details</div>
        <div class="form-grid">
          <div class="field">
            <label>Invoice Date *</label>
            <input id="inv-date" type="date" value="${s(i.invoiceDate)}" required>
          </div>
          <div class="field">
            <label>Invoice Number *</label>
            <input id="inv-number" value="${s(i.invoiceNumber)}" placeholder="e.g. INV-2026-1001" required>
          </div>
          <div class="field">
            <label>Supplier / Vendor *</label>
            <input id="inv-supplier" list="supplier-presets" value="${s(i.supplier)}" placeholder="Enter supplier name" required>
            <datalist id="supplier-presets">
              <option value="Sharma Traders Pvt Ltd"></option>
              <option value="Fresh Mart Wholesale"></option>
              <option value="National Agro Supplies"></option>
            </datalist>
          </div>
          <div class="field">
            <label>Purchase Method *</label>
            <select id="inv-method">
              ${["Direct Supplier","Local Market","Online Marketplace","Wholesale Distributor"].map(v=>`<option value="${s(v)}" ${i.purchaseMethod===v?"selected":""}>${s(v)}</option>`).join("")}
            </select>
          </div>
        </div>

        <div class="section-title amber">Financial Breakdown</div>
        <div class="form-grid">
          <div class="field">
            <label>Unit Price (₹ / ${s(t.unit)})</label>
            <input id="rec-unit-price" type="number" min="0" step="0.01" value="${i.unitPrice===""?"":s(i.unitPrice)}" placeholder="Optional rate">
          </div>
          <div class="field">
            <label>Subtotal (₹) *</label>
            <input id="rec-subtotal" type="number" min="0" step="0.01" value="${s(i.subtotal)}" required>
          </div>
          <div class="field">
            <label>Discount (₹)</label>
            <input id="rec-discount" type="number" min="0" step="0.01" value="${s(i.discount)}">
          </div>
          <div class="field">
            <label>Tax / GST (₹)</label>
            <input id="rec-tax" type="number" min="0" step="0.01" value="${s(i.taxAmount)}">
          </div>
          <div class="field full">
            <label>Other Charges / Freight (₹)</label>
            <input id="rec-other" type="number" min="0" step="0.01" value="${s(i.otherCharges)}">
          </div>
        </div>

        <div class="financial-summary">
          <div class="money-card total">
            <small>Total Invoice Amount</small>
            <strong id="rec-summary-total">${N(n)}</strong>
          </div>
          <div class="money-card">
            <small>Total Paid</small>
            <strong id="rec-summary-paid">${N(o)}</strong>
          </div>
          <div class="money-card outstanding">
            <small>Outstanding Balance</small>
            <strong id="rec-summary-outstanding" style="${a<-.01?"color:var(--danger)":""}">${N(a)}</strong>
          </div>
        </div>

        <div class="section-title purple" style="justify-content:space-between">
          <span>Payment Details</span>
          <button type="button" class="button secondary" style="min-height:36px;padding:4px 10px;font-size:11.5px" id="add-payment-btn">＋ Add Split Payment</button>
        </div>
        <div class="payment-list" id="payment-list-container">
          ${e.payments.length===0?'<div class="empty" style="padding:18px 10px">No payments added yet. Add a payment entry before marking as reconciled.</div>':e.payments.map((v,f)=>`
            <div class="payment-edit-card" data-payment-idx="${f}">
              <div class="payment-edit-head">
                <span>Payment #${f+1}</span>
                <button type="button" class="button danger" style="min-height:34px;padding:3px 9px;font-size:11px" data-remove-payment="${f}">Remove</button>
              </div>
              <div class="form-grid">
                <div class="field">
                  <label>Date *</label>
                  <input type="date" data-pay-field="paymentDate" data-idx="${f}" value="${s(v.paymentDate)}" required>
                </div>
                <div class="field">
                  <label>Amount (₹) *</label>
                  <input type="number" min="0.01" step="0.01" data-pay-field="amount" data-idx="${f}" value="${s(v.amount)}" required>
                </div>
                <div class="field">
                  <label>Method *</label>
                  <select data-pay-field="paymentMethod" data-idx="${f}">
                    ${["UPI","NEFT","Bank Transfer","Cash","Card","Cheque"].map(w=>`<option value="${s(w)}" ${v.paymentMethod===w?"selected":""}>${s(w)}</option>`).join("")}
                  </select>
                </div>
                <div class="field">
                  <label>Source *</label>
                  <input data-pay-field="paymentSource" data-idx="${f}" value="${s(v.paymentSource)}" placeholder="e.g. Business Bank A/c" required>
                </div>
                <div class="field full">
                  <label>Transaction Reference</label>
                  <input data-pay-field="transactionReference" data-idx="${f}" value="${s(v.transactionReference||"")}" placeholder="UTR / Receipt / Cheque #">
                </div>
              </div>
            </div>
          `).join("")}
        </div>

        <div class="section-title">Reconciliation Status & Stock Match</div>
        <div class="form-grid">
          <div class="field">
            <label>Physical Quantity Verified (${s(t.unit)}) *</label>
            <input id="rec-verified-qty" value="${s(i.verifiedQuantity)}" type="number" min="0" step="0.01" required>
            <div class="variance-note" id="rec-qty-variance">
              ${Math.abs(m)>1e-4?`Variance vs recorded (${t.quantity} ${s(t.unit)}): ${m>0?"+":""}${m} ${s(t.unit)} (logged automatically on save)`:"Matches recorded intake quantity"}
            </div>
          </div>
          <div class="field">
            <label>Update Status to *</label>
            <select id="reconcile-status">
              <option value="reconciled" ${i.status==="reconciled"?"selected":""}>Reconciled (Matched & Paid)</option>
              <option value="pending" ${i.status==="pending"?"selected":""}>Pending Further Verification</option>
            </select>
          </div>
          <div class="field full">
            <label>Reconciliation Notes</label>
            <textarea id="reconcile-notes" placeholder="Invoice match remarks, quality seal verification...">${s(i.notes)}</textarea>
          </div>
        </div>

        <div class="form-actions">
          <button type="button" class="button secondary" data-page="selection" style="flex:1">Cancel</button>
          <button type="submit" class="button primary" style="flex:2">
            ${i.hasExistingInvoice?"Update Reconciliation":"Confirm & Save Reconciliation"}
          </button>
        </div>
      </form>

      <div class="section-title blue" style="margin-top:26px">Stock Adjustment & Movement History</div>
      <form id="stock-adjust-form" style="margin-bottom:14px">
        <div class="form-grid">
          <div class="field">
            <label>Quantity Change (+/- ${s(t.unit)}) *</label>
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
        ${d.length===0?'<div class="empty" style="padding:14px">No stock movements recorded.</div>':d.map(v=>{const f=Number(v.quantityDelta??v.quantity_delta??0);return`
            <div class="movement-row">
              <div>
                <strong>${s(v.reason)}</strong>
                <div style="font-size:11px;color:var(--muted)">${s(v.createdAt||v.created_at||"")}${v.referenceId?` · Ref: ${s(v.referenceId)}`:""}</div>
              </div>
              <span class="movement-delta ${f>=0?"pos":"neg"}">${f>=0?"+":""}${f} ${s(t.unit)}</span>
            </div>
          `}).join("")}
      </div>
    </div>
  `}function Pe(){const t=e.user.role==="manager",i=Object.keys(e.subcategories);return`
    <div class="panel" style="margin-bottom:16px">
      <div class="detail-header">
        <div>
          <h2>${s(e.user.fullName)}</h2>
          <p>${s(e.user.username)} · ${s(e.user.email)} · ${t?"Warehouse Manager":`Category User (${s(e.user.assignedCategory)})`}</p>
        </div>
        <button type="button" class="button danger" id="logout-btn">Sign Out</button>
      </div>
    </div>

    <div class="panel" style="margin-bottom:16px">
      <div class="subcat-label-row" style="margin-bottom:10px">
        <strong style="font-size:15px">Remote API & Offline Sync Queue</strong>
        <span style="font-size:11.5px;color:var(--muted)">${e.syncQueue.length} pending</span>
      </div>
      <div class="field" style="margin-bottom:10px">
        <label>Remote Backend API URL (for Android APK / remote server)</label>
        <input id="settings-api-base" value="${s(e.apiBaseUrl)}" placeholder="https://your-stockwise-api.run.app (blank = same-origin)" />
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px">
        <button type="button" class="button secondary" id="settings-save-url-btn" style="flex:1">Save URL</button>
        <button type="button" class="button secondary" id="settings-test-url-btn" style="flex:1">Test Connection</button>
        <button type="button" class="button primary" id="settings-sync-now-btn" style="flex:1" ${e.syncing||e.syncQueue.length===0?"disabled":""}>
          ${e.syncing?"Syncing...":`Sync Queue (${e.syncQueue.length})`}
        </button>
      </div>
      ${e.connectionTestResult?`
        <div style="margin-bottom:12px;font-size:12px;font-weight:600;color:${e.connectionTestResult.ok?"var(--green-dark)":"var(--danger)"}">
          ${s(e.connectionTestResult.message)}
        </div>
      `:""}

      ${e.syncQueue.length===0?`
        <div style="font-size:12.5px;color:var(--muted)">All mutations are synced with the SQLite server.</div>
      `:e.syncQueue.map((n,o)=>`
        <div class="queue-item-card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
            <strong>${s(n.label||n.type)}</strong>
            <button type="button" class="button danger" style="min-height:30px;padding:2px 8px;font-size:11px" data-discard-queue="${o}">Discard</button>
          </div>
          <div style="color:var(--muted);margin-top:3px">${s(n.method)} ${s(n.path)} · ${s(n.createdAt)}</div>
          ${n.lastError?`<div style="color:var(--danger);margin-top:4px;font-weight:600">Error: ${s(n.lastError)}</div>`:""}
        </div>
      `).join("")}
    </div>

    ${t?`
      <div class="panel">
        <h3 style="margin-bottom:12px">Team Accounts (Manager Only)</h3>
        <div style="margin-bottom:16px">
          ${e.usersList.map(n=>`
            <div class="movement-row">
              <div>
                <strong>${s(n.fullName)}</strong> (${s(n.username)})
                <div style="font-size:11px;color:var(--muted)">${s(n.email)} · ${n.role==="manager"?"Manager":`Category: ${s(n.assignedCategory||"-")}`}</div>
              </div>
              <span class="badge ${n.role==="manager"?"reconciled":"review"}">${n.role==="manager"?"Manager":"Category User"}</span>
            </div>
          `).join("")}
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
              <label>Password (min 8 chars) *</label>
              <input id="new-user-password" type="password" minlength="8" required />
            </div>
            <div class="field">
              <label>Role *</label>
              <select id="new-user-role">
                <option value="category_user">Category User</option>
                <option value="manager">Manager</option>
              </select>
            </div>
            <div class="field">
              <label>Assigned Category</label>
              <select id="new-user-category">
                ${i.map(n=>`<option value="${s(n)}">${s(n)}</option>`).join("")}
              </select>
            </div>
          </div>
          <div style="margin-top:12px;display:flex;justify-content:flex-end">
            <button type="submit" class="button primary">Create Account</button>
          </div>
        </form>
      </div>
    `:""}
  `}function Re(t,i=800,n=.72){return new Promise((o,a)=>{const d=new FileReader;d.onerror=()=>a(new Error("Failed to read image")),d.onload=m=>{const u=new Image;u.onerror=()=>o(m.target.result),u.onload=()=>{const v=Math.min(1,i/Math.max(u.width||1,u.height||1)),f=Math.max(1,Math.round(u.width*v)),w=Math.max(1,Math.round(u.height*v)),E=document.createElement("canvas");E.width=f,E.height=w;const A=E.getContext("2d");if(!A)return o(m.target.result);A.drawImage(u,0,0,f,w),o(E.toDataURL("image/jpeg",n))},u.src=m.target.result},d.readAsDataURL(t)})}async function B(t){var i;x();try{if(!((i=navigator.mediaDevices)!=null&&i.getUserMedia)||typeof MediaRecorder>"u")throw new Error("Microphone recording unavailable in this WebView");const n=await navigator.mediaDevices.getUserMedia({audio:!0});e.recording.chunks=[];const o=new MediaRecorder(n);e.recording.recorder=o,e.recording.active=!0,e.recording.target=t,e.recording.timer=0,o.ondataavailable=a=>{a.data.size>0&&e.recording.chunks.push(a.data)},o.onstop=async()=>{clearInterval(e.recording.intervalId),n.getTracks().forEach(d=>d.stop());const a=new Blob(e.recording.chunks,{type:o.mimeType||"audio/webm"});await Te(a,t)},o.start(),p(),e.recording.intervalId=setInterval(()=>{e.recording.timer+=1;const a=document.querySelector("#voice-recording-timer");a&&(a.textContent=String(e.recording.timer))},1e3)}catch(n){console.error("Microphone access error:",n),b("Microphone access denied or unavailable"),e.recording.active=!1,p()}}function M(){x(),e.recording.recorder&&e.recording.recorder.state!=="inactive"&&e.recording.recorder.stop(),e.recording.active=!1,clearInterval(e.recording.intervalId),p()}function ke(t){var i;if(t.description&&(e.intakeDraft.description=t.description),((i=e.user)==null?void 0:i.role)==="manager"&&t.category&&e.subcategories[t.category]&&(e.intakeCategory=t.category),t.subcategory){const o=(e.subcategories[e.intakeCategory]||[]).find(a=>a.toLowerCase()===String(t.subcategory).toLowerCase());o&&(e.intakeSubcategory=o)}t.quantity&&(e.intakeDraft.quantity=t.quantity),t.unit&&(e.intakeDraft.unit=t.unit),t.location&&(e.intakeDraft.location=t.location),t.notes&&(e.intakeDraft.notes=t.notes)}async function Te(t,i){b("Transcribing audio...");try{const n=new FileReader;n.readAsDataURL(t),n.onloadend=async()=>{try{const o=n.result;if(i==="whole_intake"){const a=await h("/ai/analyze-voice",{method:"POST",body:JSON.stringify({audioData:o,mimeType:t.type})});ke(a),b("AI auto-populated intake fields from voice"),p()}else{const a=await h("/ai/transcribe-voice",{method:"POST",body:JSON.stringify({audioData:o,mimeType:t.type})});i==="description"?e.intakeDraft.description=a.text||"":i==="notes"&&(e.intakeDraft.notes=a.text||""),b("Voice transcribed"),p()}}catch(o){k(o)}}}catch(n){k(n)}}async function Me(){if(e.intakeImage){x(),e.aiAnalyzing=!0,p(),b("AI analyzing product packaging/label...");try{const t=await h("/ai/analyze-image",{method:"POST",body:JSON.stringify({imageData:e.intakeImage,mimeType:"image/jpeg"})});ke(t),b("AI auto-filled fields from image")}catch(t){k(t)}finally{e.aiAnalyzing=!1,p()}}}async function F(t){const i=e.items.find(n=>n.id===t);if(i){e.selectedItem=i;try{const n=await h(`/items/${encodeURIComponent(t)}`);e.selectedDetail=n;const o=n.item;e.selectedItem=o;const a=n.invoice;a?(e.reconcileDraft={hasExistingInvoice:!0,invoiceNumber:a.invoiceNumber||a.invoice_number||"",invoiceDate:a.invoiceDate||a.invoice_date||R(),supplier:a.supplier||"",purchaseMethod:a.purchaseMethod||a.purchase_method||"Direct Supplier",unitPrice:a.unitPrice??a.unit_price??"",subtotal:Number(a.subtotal??a.totalAmount??a.total_amount??0),discount:Number(a.discount??0),taxAmount:Number(a.taxAmount??a.tax_amount??0),otherCharges:Number(a.otherCharges??a.other_charges??0),verifiedQuantity:Number(a.verifiedQuantity??a.verified_quantity??o.quantity),notes:a.notes||"",status:o.status||"reconciled"},e.payments=(n.payments||[]).map(d=>({paymentDate:d.paymentDate||d.payment_date||R(),paymentMethod:d.paymentMethod||d.payment_method||"UPI",paymentSource:d.paymentSource||d.payment_source||"Business Bank A/c",amount:Number(d.amount||0),transactionReference:d.transactionReference||d.transaction_reference||""}))):(e.reconcileDraft={hasExistingInvoice:!1,invoiceNumber:"",invoiceDate:R(),supplier:"",purchaseMethod:"Direct Supplier",unitPrice:"",subtotal:0,discount:0,taxAmount:0,otherCharges:0,verifiedQuantity:Number(o.quantity||0),notes:"",status:"reconciled"},e.payments=[]),e.page="reconciliation",p()}catch(n){k(n)}}}async function ve(t){const i=document.querySelector(t);try{const n=fe((i==null?void 0:i.value)||"");e.apiBaseUrl=n,localStorage.setItem(C.apiBase,n);const o=await ye(Ee()),a=await o.json();if(!o.ok||!(a!=null&&a.ok))throw new Error((a==null?void 0:a.error)||`Server returned HTTP ${o.status}`);e.connectionTestResult={ok:!0,message:`Connected (${a.database||"sqlite"})`},await we()}catch(n){e.connectionTestResult={ok:!1,message:n.message||"Connection failed"},p()}}function ge(t){const i=document.querySelector(t);try{const n=fe((i==null?void 0:i.value)||"");e.apiBaseUrl=n,localStorage.setItem(C.apiBase,n),e.connectionTestResult={ok:!0,message:n?`Saved: ${n}`:"Using same-origin server"},p(),b("Server URL saved")}catch(n){k(n)}}function Oe(){var o,a,d,m,u,v,f,w,E,A,W,H,K,Y,X,Z,ee,te,ae,ne,ie,se,oe,re,ce,le;(o=document.querySelector("#setup-form"))==null||o.addEventListener("submit",async l=>{l.preventDefault();try{const r={fullName:document.querySelector("#setup-fullname").value.trim(),username:document.querySelector("#setup-username").value.trim(),email:document.querySelector("#setup-email").value.trim(),password:document.querySelector("#setup-password").value},c=await h("/auth/setup",{method:"POST",body:JSON.stringify(r)});e.authToken=c.token,e.user=c.user,e.setupRequired=!1,e.page="dashboard",await D(),p(),b(`Welcome, ${c.user.fullName}`)}catch(r){k(r)}}),(a=document.querySelector("#login-form"))==null||a.addEventListener("submit",async l=>{l.preventDefault();try{const r=document.querySelector("#login-identifier").value.trim(),c=document.querySelector("#login-password").value,y=await h("/auth/login",{method:"POST",body:JSON.stringify({identifier:r,password:c})});e.authToken=y.token,e.user=y.user,e.page="dashboard",await D(),p(),e.syncQueue.length>0&&O().catch(()=>{}),b(`Signed in as ${y.user.fullName}`)}catch(r){k(r)}}),(d=document.querySelector("#save-api-base-btn"))==null||d.addEventListener("click",()=>ge("#auth-api-base")),(m=document.querySelector("#test-api-base-btn"))==null||m.addEventListener("click",()=>ve("#auth-api-base")),(u=document.querySelector("#settings-save-url-btn"))==null||u.addEventListener("click",()=>ge("#settings-api-base")),(v=document.querySelector("#settings-test-url-btn"))==null||v.addEventListener("click",()=>ve("#settings-api-base")),(f=document.querySelector("#settings-sync-now-btn"))==null||f.addEventListener("click",O),(w=document.querySelector("#banner-sync-btn"))==null||w.addEventListener("click",O),document.querySelectorAll("[data-discard-queue]").forEach(l=>{l.addEventListener("click",()=>{const r=Number(l.dataset.discardQueue);e.syncQueue.splice(r,1),V(),p()})}),(E=document.querySelector("#logout-btn"))==null||E.addEventListener("click",async()=>{try{await h("/auth/logout",{method:"POST"}).catch(()=>{})}finally{e.authToken=null,e.user=null,e.items=[],e.usersList=[],e.selectedItem=null,e.selectedDetail=null,e.reconcileDraft=null,e.page="dashboard",p(),b("Signed out")}}),(A=document.querySelector("#create-user-form"))==null||A.addEventListener("submit",async l=>{l.preventDefault();try{const r=document.querySelector("#new-user-role").value,c={fullName:document.querySelector("#new-user-fullname").value.trim(),username:document.querySelector("#new-user-username").value.trim(),email:document.querySelector("#new-user-email").value.trim(),password:document.querySelector("#new-user-password").value,role:r,assignedCategory:r==="category_user"?document.querySelector("#new-user-category").value:null};await h("/users",{method:"POST",body:JSON.stringify(c)}),e.usersList=await h("/users"),p(),b(`Created account ${c.username}`)}catch(r){k(r)}}),document.querySelectorAll("[data-page]").forEach(l=>{l.addEventListener("click",()=>{x(),e.page=l.dataset.page,p()})}),document.querySelectorAll("[data-reconcile]").forEach(l=>{l.addEventListener("click",()=>F(l.dataset.reconcile))}),["#intake-date","#intake-desc","#intake-qty-input","#intake-unit","#intake-location","#intake-pack","#intake-notes","#intake-subcategory-select"].forEach(l=>{var r,c;(r=document.querySelector(l))==null||r.addEventListener("input",x),(c=document.querySelector(l))==null||c.addEventListener("change",x)}),document.querySelectorAll("[data-step]").forEach(l=>{l.addEventListener("click",()=>{const r=document.querySelector("#intake-qty-input");if(r){const c=parseFloat(l.dataset.step),y=parseFloat(r.value)||0,g=Math.max(.1,Number((y+c).toFixed(2)));r.value=g,e.intakeDraft.quantity=g}})}),(W=document.querySelector("#intake-category-select"))==null||W.addEventListener("change",l=>{x(),e.intakeCategory=l.target.value;const r=e.subcategories[e.intakeCategory]||[];e.intakeSubcategory=r[0]||"",p()}),(H=document.querySelector("#toggle-subcat-creator"))==null||H.addEventListener("click",()=>{x(),e.showSubcatCreator=!e.showSubcatCreator,p()}),(K=document.querySelector("#save-new-subcat-btn"))==null||K.addEventListener("click",async()=>{x();const l=document.querySelector("#new-subcat-input"),r=((l==null?void 0:l.value)||"").trim();if(!r)return b("Enter subcategory name");const c={category:e.intakeCategory,subcategory:r};try{await h("/subcategories",{method:"POST",body:JSON.stringify(c)}),await D(),e.intakeSubcategory=r,e.showSubcatCreator=!1,p(),b(`Added subcategory "${r}"`)}catch(y){if(y.isNetworkError){T({type:"create_subcategory",method:"POST",path:"/subcategories",body:c,label:`Subcategory: ${r}`}),e.subcategories[e.intakeCategory]||(e.subcategories[e.intakeCategory]=[]),e.subcategories[e.intakeCategory].includes(r)||e.subcategories[e.intakeCategory].push(r),e.intakeSubcategory=r,e.showSubcatCreator=!1,p(),b("Offline: queued subcategory for sync");return}k(y)}});const t=document.querySelector("#intake-file-input"),i=document.querySelector("#upload-slot-area"),n=()=>t==null?void 0:t.click();if(i&&!e.intakeImage&&i.addEventListener("click",n),(Y=document.querySelector("#trigger-camera-btn"))==null||Y.addEventListener("click",n),(X=document.querySelector("#reselect-image-btn"))==null||X.addEventListener("click",n),t==null||t.addEventListener("change",async l=>{var c;const r=(c=l.target.files)==null?void 0:c[0];if(r){x();try{e.intakeImage=await Re(r),p(),b("Image loaded. Tap 'AI Auto-Fill' to extract details.")}catch(y){k(y)}}}),(Z=document.querySelector("#remove-image-btn"))==null||Z.addEventListener("click",()=>{x(),e.intakeImage=null,p()}),(ee=document.querySelector("#ai-analyze-img-btn"))==null||ee.addEventListener("click",Me),document.querySelectorAll(".unicode-chip").forEach(l=>{l.addEventListener("click",()=>{const r=document.querySelector("#intake-desc");r&&(r.value=l.dataset.fill,e.intakeDraft.description=l.dataset.fill,r.focus())})}),(te=document.querySelector("#voice-desc-btn"))==null||te.addEventListener("click",()=>{e.recording.active?M():B("description")}),(ae=document.querySelector("#voice-notes-btn"))==null||ae.addEventListener("click",()=>{e.recording.active?M():B("notes")}),(ne=document.querySelector("#ai-voice-all-btn"))==null||ne.addEventListener("click",()=>{e.recording.active?M():B("whole_intake")}),document.querySelectorAll("#stop-voice-btn").forEach(l=>{l.addEventListener("click",M)}),(ie=document.querySelector("#item-search"))==null||ie.addEventListener("input",l=>{e.searchQuery=l.target.value;const r=document.querySelector("#item-list-container");if(r){const c=(e.searchQuery||"").toLowerCase(),y=U().filter(g=>{var S,L,P,de,ue;const $=!c||((S=g.description)==null?void 0:S.toLowerCase().includes(c))||((L=g.category)==null?void 0:L.toLowerCase().includes(c))||((P=g.subcategory)==null?void 0:P.toLowerCase().includes(c))||((de=g.location)==null?void 0:de.toLowerCase().includes(c))||((ue=g.notes)==null?void 0:ue.toLowerCase().includes(c)),I=e.statusFilter==="all"||g.status===e.statusFilter;return $&&I});r.innerHTML=y.length?y.map(G).join(""):'<div class="empty">No inventory items match your search.</div>',r.querySelectorAll("[data-reconcile]").forEach(g=>{g.addEventListener("click",()=>F(g.dataset.reconcile))})}}),(se=document.querySelector("#status-filter"))==null||se.addEventListener("change",l=>{e.statusFilter=l.target.value,p()}),(oe=document.querySelector("#intake-form"))==null||oe.addEventListener("submit",async l=>{l.preventDefault();const r=Object.fromEntries(new FormData(l.target)),c={description:r.description,category:r.category||e.intakeCategory,subcategory:r.subcategory,quantity:Number(r.quantity),unit:r.unit,location:r.location,packDimension:r.pack?r.pack.trim():null,enteredAt:r.entered,image:e.intakeImage||null,notes:r.notes?r.notes.trim():null};try{const y=await h("/items",{method:"POST",body:JSON.stringify(c)});e.items.unshift(y),z(C.cachedItems,e.items),e.intakeImage=null,e.intakeDraft=_(e.intakeCategory),e.page="selection",p(),b("Inventory item saved")}catch(y){if(y.isNetworkError){T({type:"create_item",method:"POST",path:"/items",body:c,label:`Intake: ${c.description}`}),e.intakeImage=null,e.intakeDraft=_(e.intakeCategory),e.page="account",p(),b("Offline: intake queued for server sync");return}k(y)}}),e.page==="reconciliation"&&e.reconcileDraft){const l=(r,c,y=!1)=>{const g=document.querySelector(r);if(!g)return;const $=()=>{if(e.reconcileDraft){if(e.reconcileDraft[c]=y?g.value===""?"":Number(g.value):g.value,(c==="unitPrice"||c==="verifiedQuantity")&&e.reconcileDraft.unitPrice!==""&&e.reconcileDraft.unitPrice!==null){const I=Number(e.reconcileDraft.verifiedQuantity||0),S=Number(e.reconcileDraft.unitPrice||0),L=q(I*S);e.reconcileDraft.subtotal=L;const P=document.querySelector("#rec-subtotal");P&&(P.value=L)}pe()}};g.addEventListener("input",$),g.addEventListener("change",$)};l("#inv-date","invoiceDate"),l("#inv-number","invoiceNumber"),l("#inv-supplier","supplier"),l("#inv-method","purchaseMethod"),l("#rec-unit-price","unitPrice",!0),l("#rec-subtotal","subtotal",!0),l("#rec-discount","discount",!0),l("#rec-tax","taxAmount",!0),l("#rec-other","otherCharges",!0),l("#rec-verified-qty","verifiedQuantity",!0),l("#reconcile-status","status"),l("#reconcile-notes","notes"),document.querySelectorAll("[data-pay-field]").forEach(r=>{const c=()=>{const y=Number(r.dataset.idx),g=r.dataset.payField;e.payments[y]&&(e.payments[y][g]=g==="amount"?Number(r.value||0):r.value,pe())};r.addEventListener("input",c),r.addEventListener("change",c)}),(re=document.querySelector("#add-payment-btn"))==null||re.addEventListener("click",()=>{const{outstanding:r}=Q();e.payments.push({paymentDate:R(),paymentMethod:e.payments.length?"Cash":"UPI",paymentSource:e.payments.length?"Petty Cash":"Business Bank A/c",amount:r>0?r:0,transactionReference:""}),p()}),document.querySelectorAll("[data-remove-payment]").forEach(r=>{r.addEventListener("click",()=>{e.payments.splice(Number(r.dataset.removePayment),1),p()})}),(ce=document.querySelector("#reconcile-form"))==null||ce.addEventListener("submit",async r=>{if(r.preventDefault(),!e.selectedItem||!e.reconcileDraft)return;const c=e.reconcileDraft,{total:y}=Q(),g={invoiceNumber:String(c.invoiceNumber||"").trim(),invoiceDate:c.invoiceDate,supplier:String(c.supplier||"").trim(),purchaseMethod:c.purchaseMethod,unitPrice:c.unitPrice===""||c.unitPrice===null?null:Number(c.unitPrice),subtotal:Number(c.subtotal||0),discount:Number(c.discount||0),taxAmount:Number(c.taxAmount||0),otherCharges:Number(c.otherCharges||0),totalAmount:y,verifiedQuantity:Number(c.verifiedQuantity),notes:c.notes?String(c.notes).trim():null,status:c.status,payments:e.payments.map(S=>({paymentDate:S.paymentDate,paymentMethod:S.paymentMethod,paymentSource:String(S.paymentSource||"").trim(),amount:Number(S.amount),transactionReference:S.transactionReference?String(S.transactionReference).trim():null}))},$=c.hasExistingInvoice?"PUT":"POST",I=`/items/${encodeURIComponent(e.selectedItem.id)}/reconciliation`;try{const S=await h(I,{method:$,body:JSON.stringify(g)});await D(),e.selectedDetail=null,e.reconcileDraft=null,e.page="selection",p(),b(S.status==="reconciled"?"Reconciliation completed":"Invoice saved as pending")}catch(S){if(S.isNetworkError){T({type:"reconcile_item",method:$,path:I,body:g,label:`Reconcile ${e.selectedItem.description} (${g.invoiceNumber})`}),e.page="account",p(),b("Offline: reconciliation queued for sync");return}k(S)}}),(le=document.querySelector("#stock-adjust-form"))==null||le.addEventListener("submit",async r=>{if(r.preventDefault(),!e.selectedItem)return;const c=Number(document.querySelector("#adj-delta").value),y=document.querySelector("#adj-reason").value.trim(),g=`/items/${encodeURIComponent(e.selectedItem.id)}/adjustments`;try{await h(g,{method:"POST",body:JSON.stringify({quantityDelta:c,reason:y})}),await D(),await F(e.selectedItem.id),b("Stock adjustment recorded")}catch($){if($.isNetworkError){T({type:"adjust_stock",method:"POST",path:g,body:{quantityDelta:c,reason:y},label:`Stock adjustment (${c})`}),p(),b("Offline: adjustment queued for sync");return}k($)}})}}function b(t){const i=document.querySelector("#toast");i&&(i.textContent=t,i.classList.add("show"),setTimeout(()=>i.classList.remove("show"),3200))}async function we(){qe();try{const t=await h("/auth/status");e.setupRequired=!!t.setupRequired,e.authChecked=!0,p()}catch(t){e.authChecked=!0,p(),b(t.message||"Unable to connect to Stockwise server")}}typeof window<"u"&&window.addEventListener("online",()=>{e.authToken&&e.syncQueue.length>0&&O().catch(()=>{})});we();
