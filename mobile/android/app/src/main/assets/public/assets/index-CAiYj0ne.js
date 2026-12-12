(function(){const a=document.createElement("link").relList;if(a&&a.supports&&a.supports("modulepreload"))return;for(const n of document.querySelectorAll('link[rel="modulepreload"]'))s(n);new MutationObserver(n=>{for(const r of n)if(r.type==="childList")for(const d of r.addedNodes)d.tagName==="LINK"&&d.rel==="modulepreload"&&s(d)}).observe(document,{childList:!0,subtree:!0});function i(n){const r={};return n.integrity&&(r.integrity=n.integrity),n.referrerPolicy&&(r.referrerPolicy=n.referrerPolicy),n.crossOrigin==="use-credentials"?r.credentials="include":n.crossOrigin==="anonymous"?r.credentials="omit":r.credentials="same-origin",r}function s(n){if(n.ep)return;n.ep=!0;const r=i(n);fetch(n.href,r)}})();const ze=["stockwise-cache-items-v1","stockwise-cache-subcategories-v1","stockwise-sync-queue-v1"];function Ie(t){return t?`stockwise-sync-queue-v2:${t}`:null}function ae(t){return t?`stockwise-cache-items-v2:${t}`:null}function Ae(t){return t?`stockwise-cache-subcategories-v2:${t}`:null}function Q(t,a){return!a||!Array.isArray(t)?[]:t.filter(i=>i&&i.ownerUserId===a)}function Qe({ownerUserId:t,idempotencyKey:a,type:i,method:s,path:n,body:r,label:d,id:y=null,createdAt:m=new Date().toISOString()}){if(!t)throw new Error("Cannot queue offline action without an authenticated user");return{id:y||`Q-${Date.now()}-${Math.random().toString(36).slice(2,6).toUpperCase()}`,ownerUserId:t,idempotencyKey:a,type:i,method:s,path:n,body:r,label:d,createdAt:m,lastError:null,authBlocked:!1}}async function je({queue:t,activeUserId:a,sendRequest:i,generateIdempotencyKey:s}){if(!a||!Array.isArray(t)||t.length===0)return{syncedCount:0,remaining:[],sessionExpired:!1};let n=0,r=!1;const d=[];for(let y=0;y<t.length;y+=1){const m=t[y];if(!m||m.ownerUserId!==a)continue;if(m.authBlocked){d.push(m);continue}const b=m.idempotencyKey?m:{...m,idempotencyKey:s()};try{await i(b),n+=1}catch(f){if((f==null?void 0:f.status)===401){r=!0,d.push({...b,lastError:"Session expired — sign in again as this user to sync"});const E=Q(t.slice(y+1),a);d.push(...E);break}if(f!=null&&f.isNetworkError){const E=Q(t.slice(y),a);d.push(...E);break}if((f==null?void 0:f.status)===403){d.push({...b,authBlocked:!0,lastError:f.message||"Permission denied for this queued action"});continue}d.push({...b,lastError:(f==null?void 0:f.message)||"Sync failed"})}}return{syncedCount:n,remaining:d,sessionExpired:r}}function De(t){const a=String(t||"").trim().toLowerCase();return a==="localhost"||a==="127.0.0.1"||a==="[::1]"}function G(t){return/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(String(t||"").trim().replace(/\/+$/,""))}function Le({isNative:t=!1,pageProtocol:a="https:",pageHostname:i=""}={}){return t||String(a||"").toLowerCase()!=="http:"?!0:!De(i)}function Y(t,a={}){const i=String(t||"").trim().replace(/\/+$/,"");if(!i)return"";let s;try{s=new URL(i)}catch{throw new Error("Server URL must be a valid URL starting with https:// or http://")}if(s.protocol!=="https:"&&s.protocol!=="http:")throw new Error("Server URL must use https:// (or http://localhost in local development)");if(s.username||s.password)throw new Error("Server URL must not contain embedded credentials");if(s.protocol==="http:"&&!(!Le(a)&&De(s.hostname)))throw new Error("Production and Android configurations require an HTTPS backend URL (https://...).");const n=s.pathname==="/"?"":s.pathname.replace(/\/+$/,"");return`${s.origin}${n}`}function Fe({savedUrl:t="",envUrl:a="",runtimeContext:i={}}={}){let s=!1;if(t&&String(t).trim())try{const n=Y(t,i);if(n)return{apiBaseUrl:n,clearedInvalidSavedUrl:s}}catch{s=!0}if(a&&String(a).trim())try{const n=Y(a,i);if(n)return{apiBaseUrl:n,clearedInvalidSavedUrl:s}}catch{}return{apiBaseUrl:"",clearedInvalidSavedUrl:s}}const H={},Re={"Food & Beverage":["Grains & Pulses","Oils","Sweeteners","Beverages","Cereal","Spices","Dairy & Bakery","Snacks"],"Garden Supplies":["Fertilizers & Soil","Seeds & Bulbs","Tools & Equipment","Pest Control","Pots & Planters"],Housekeeping:["Cleaning Agents","Paper & Disposables","Linens & Towels","Waste Management"],Maintenance:["Electrical","Plumbing","Hardware & Tools","Paints & Solvents"]},O={apiBase:"stockwise-api-base"},U=()=>new Date().toISOString().split("T")[0],A=t=>Math.round((Number(t||0)+Number.EPSILON)*100)/100,X=(t="Food & Beverage")=>({entered:U(),description:"",quantity:10,unit:"kg",location:"Main Warehouse",pack:"",notes:"",category:t}),e={authChecked:!1,setupRequired:!1,authToken:null,user:null,usersList:[],page:"dashboard",items:[],selectedItem:null,selectedDetail:null,reconcileDraft:null,payments:[],searchQuery:"",statusFilter:"all",subcategories:JSON.parse(JSON.stringify(Re)),intakeCategory:"Food & Beverage",intakeSubcategory:"Grains & Pulses",intakeImage:null,intakeDraft:X(),showSubcatCreator:!1,apiBaseUrl:"",syncQueue:[],syncing:!1,connectionTestResult:null,recording:{active:!1,target:null,timer:0,intervalId:null,recorder:null,chunks:[]},aiAnalyzing:!1},_e=document.querySelector("#app"),o=t=>String(t??"").replace(/[&<>"']/g,a=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#039;"})[a]),P=t=>`₹ ${Number(t||0).toLocaleString("en-IN",{minimumFractionDigits:2,maximumFractionDigits:2})}`,Ne=(typeof window<"u"&&window.fetch?window.fetch:fetch).bind(window),L=()=>{var t,a,i,s;return!!(typeof window<"u"&&((a=(t=window.Capacitor)==null?void 0:t.isNativePlatform)!=null&&a.call(t)||((i=window.Capacitor)==null?void 0:i.platform)==="android"||((s=window.Capacitor)==null?void 0:s.platform)==="ios"||window.location.protocol==="capacitor:"))},ne=()=>({isNative:L(),pageProtocol:typeof window<"u"?window.location.protocol:"https:",pageHostname:typeof window<"u"?window.location.hostname:""}),Pe=()=>typeof window<"u"&&!L()&&window.location.protocol==="https:"&&!["localhost","127.0.0.1"].includes(window.location.hostname);function Ke(){let t="";try{t=typeof localStorage<"u"&&localStorage.getItem(O.apiBase)||""}catch{}const a=typeof import.meta<"u"&&(H==null?void 0:H.VITE_STOCKWISE_API_BASE)||"",i=Fe({savedUrl:t,envUrl:a,runtimeContext:ne()});if(i.clearedInvalidSavedUrl)try{localStorage.removeItem(O.apiBase)}catch{}return i.apiBaseUrl}e.apiBaseUrl=Ke();function Z(t,a){try{const i=localStorage.getItem(t);if(i)return JSON.parse(i)}catch{}return JSON.parse(JSON.stringify(a))}function j(t,a){try{localStorage.setItem(t,JSON.stringify(a))}catch(i){console.warn("Storage write warning:",i)}}function Je(){try{for(const t of ze)localStorage.removeItem(t)}catch{}}function ee(){var a;Je();const t=Ie((a=e.user)==null?void 0:a.id);if(!t){e.syncQueue=[];return}e.syncQueue=Q(Z(t,[]),e.user.id)}function ie(t=(i=>(i=e.user)==null?void 0:i.id)(),a=e.syncQueue){const s=Ie(t);s&&j(s,Q(a,t))}function se({clearOfflineCaches:t=!1}={}){var i;const a=(i=e.user)==null?void 0:i.id;if(e.authToken=null,e.user=null,e.items=[],e.usersList=[],e.selectedItem=null,e.selectedDetail=null,e.reconcileDraft=null,e.payments=[],e.syncQueue=[],e.subcategories=JSON.parse(JSON.stringify(Re)),e.page="dashboard",t&&a)try{localStorage.removeItem(ae(a)),localStorage.removeItem(Ae(a))}catch{}}function _(t=e.user){return!!(t&&t.role==="admin")}function K(t=e.user){return!!(t&&(t.role==="admin"||t.role==="manager"))}function Te(t){return Y(t,ne())}function He(){return`${(e.apiBaseUrl||"").trim().replace(/\/+$/,"")}/api`}function Ve(){return`${(e.apiBaseUrl||"").trim().replace(/\/+$/,"")}/health`}function J(){return e.user?K()?e.items:e.items.filter(t=>t.category===e.user.assignedCategory):[]}function Ue(t){return t.image&&(/^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(t.image)||/^https:\/\//i.test(t.image))?`<div class="item-thumb" style="overflow:hidden;padding:0;background:#e2e8f0"><img src="${o(t.image)}" alt="${o(t.description||"Product")}" referrerpolicy="no-referrer" style="width:100%;height:100%;object-fit:cover;border-radius:10px" /></div>`:`<div class="item-thumb">${{"Grains & Pulses":"🌾",Oils:"🫗",Sweeteners:"🧂",Beverages:"🍵",Cereal:"🌰",Spices:"🟠","Dairy & Bakery":"🥛",Snacks:"🍿"}[t.subcategory]||"📦"}</div>`}function N(){if(typeof crypto<"u"&&typeof crypto.randomUUID=="function")return crypto.randomUUID();const t=new Uint8Array(16);if(typeof crypto<"u"&&typeof crypto.getRandomValues=="function")crypto.getRandomValues(t);else for(let a=0;a<t.length;a+=1)t[a]=Math.floor(Math.random()*256);return Array.from(t,a=>a.toString(16).padStart(2,"0")).join("")}async function S(t,a={}){const{idempotencyKey:i,...s}=a,n={"Content-Type":"application/json",...s.headers||{}};e.authToken&&!n.Authorization&&(n.Authorization=`Bearer ${e.authToken}`),i&&!n["Idempotency-Key"]&&(n["Idempotency-Key"]=i);const r=(e.apiBaseUrl||"").trim().replace(/\/+$/,"");if(L()&&!r)throw new Error("Configure your Stockwise Server URL in Server & Sync before connecting.");let d;try{d=await Ne(`${He()}${t}`,{...s,headers:n})}catch{const f=new Error("Unable to reach server. Check network or Server URL.");throw f.isNetworkError=!0,f}if(!(d.headers.get("content-type")||"").toLowerCase().includes("application/json")){const b=new Error("Unexpected server response (non-JSON). Verify Server URL.");throw b.isNetworkError=!0,b}const m=await d.json();if(!d.ok){const b=new Error((m==null?void 0:m.error)||`Request failed (${d.status})`);throw b.status=d.status,b.code=m==null?void 0:m.code,d.status===401&&t!=="/auth/login"&&t!=="/auth/setup"&&!e.syncing&&(se(),v()),b}return m}function B({type:t,method:a,path:i,body:s,label:n,idempotencyKey:r=null}){var d;if(!((d=e.user)!=null&&d.id))throw new Error("Sign in before queueing offline changes.");e.syncQueue.push(Qe({ownerUserId:e.user.id,idempotencyKey:r||N(),type:t,method:a,path:i,body:s,label:n})),ie()}async function z(){var n;const t=(n=e.user)==null?void 0:n.id;if(e.syncing||!e.authToken||!t||e.syncQueue.length===0)return;e.syncing=!0,v();const{syncedCount:a,remaining:i,sessionExpired:s}=await je({queue:e.syncQueue,activeUserId:t,generateIdempotencyKey:N,sendRequest:r=>S(r.path,{method:r.method,body:JSON.stringify(r.body),idempotencyKey:r.idempotencyKey})});if(ie(t,i),e.syncing=!1,s){se(),v(),h("Session expired. Sign in again as the same user to finish syncing.");return}e.syncQueue=i,a>0?(await R().catch(()=>{}),h(`Synced ${a} offline action${a>1?"s":""}`)):i.some(r=>r.lastError)&&h("Some queued changes need attention in Sync Queue"),v()}async function R(){var n,r;if(!e.authToken||!((n=e.user)!=null&&n.id))return;const t=e.user.id,a=ae(t),i=Ae(t);try{const[d,y]=await Promise.all([S("/items"),S("/subcategories").catch(()=>null)]);e.items=d,a&&j(a,d),y&&(e.subcategories=y,i&&j(i,y)),_()?e.usersList=await S("/users").catch(()=>[]):e.usersList=[]}catch(d){if(d.isNetworkError)e.items=a?Z(a,e.items):e.items,e.subcategories=i?Z(i,e.subcategories):e.subcategories,h("Offline mode: showing cached inventory");else throw d}((r=e.user)==null?void 0:r.role)==="category_user"&&e.user.assignedCategory&&(e.intakeCategory=e.user.assignedCategory);const s=e.subcategories[e.intakeCategory]||[];s.includes(e.intakeSubcategory)||(e.intakeSubcategory=s[0]||"")}function q(t){h((t==null?void 0:t.message)||"Something went wrong")}function I(){if(e.page!=="intake")return;const t=document.querySelector("#intake-date"),a=document.querySelector("#intake-desc"),i=document.querySelector("#intake-qty-input"),s=document.querySelector("#intake-unit"),n=document.querySelector("#intake-location"),r=document.querySelector("#intake-pack"),d=document.querySelector("#intake-notes"),y=document.querySelector("#intake-subcategory-select");t&&(e.intakeDraft.entered=t.value),a&&(e.intakeDraft.description=a.value),i&&(e.intakeDraft.quantity=i.value),s&&(e.intakeDraft.unit=s.value),n&&(e.intakeDraft.location=n.value),r&&(e.intakeDraft.pack=r.value),d&&(e.intakeDraft.notes=d.value),y&&y.value&&(e.intakeSubcategory=y.value)}function F(){const t=e.reconcileDraft;if(!t)return{subtotal:0,total:0,paid:0,outstanding:0};const a=A(t.subtotal),i=A(t.discount),s=A(t.taxAmount),n=A(t.otherCharges),r=A(Math.max(0,a-i+s+n)),d=A(e.payments.reduce((m,b)=>m+Number(b.amount||0),0)),y=A(r-d);return{subtotal:a,total:r,paid:d,outstanding:y}}function qe(){const{total:t,paid:a,outstanding:i}=F(),s=document.querySelector("#rec-summary-total"),n=document.querySelector("#rec-summary-paid"),r=document.querySelector("#rec-summary-outstanding"),d=document.querySelector("#rec-qty-variance");if(s&&(s.textContent=P(t)),n&&(n.textContent=P(a)),r&&(r.textContent=P(i),r.style.color=i<-.01?"var(--danger)":""),d&&e.selectedItem&&e.reconcileDraft){const y=A(Number(e.reconcileDraft.verifiedQuantity||0)-Number(e.selectedItem.quantity||0));d.textContent=Math.abs(y)>1e-4?`Variance vs recorded (${e.selectedItem.quantity} ${e.selectedItem.unit}): ${y>0?"+":""}${y} ${e.selectedItem.unit} (logged automatically on save)`:"Matches recorded intake quantity"}}function v(){const t=J().filter(a=>a.status==="pending").length;_e.innerHTML=`
    ${We(t)}
    <div class="toast" id="toast"></div>
  `,st()}function We(t){var n;if(!e.authChecked)return`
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
    `;if(!e.authToken||!e.user)return Ge();const a={dashboard:"Overview",intake:"Stock Intake",selection:`Reconciliation (${t})`,reconciliation:(n=e.reconcileDraft)!=null&&n.hasExistingInvoice?"Invoice & Audit":"Reconcile Item",account:"Account & Sync"}[e.page]||"Overview",i=(e.user.fullName||e.user.username||"Account").split(" ")[0],s=e.syncQueue.length>0?` (${e.syncQueue.length})`:"";return`
    <div class="simulator-canvas">
      <div class="mobile-device-frame">
        <div class="phone-top-spacer" aria-hidden="true"></div>

        <div class="mobile-topbar">
          <div class="mobile-topbar-title">
            ${e.page==="reconciliation"?'<button type="button" class="button secondary" style="min-height:32px;padding:4px 8px;font-size:12px" data-page="selection">←</button>':'<div class="brand-mark" style="width:28px;height:28px;font-size:13px;border-width:1.5px;flex-shrink:0">S</div>'}
            <div style="min-width:0">
              <div style="font-size:10px;opacity:0.8;font-weight:700;letter-spacing:0.5px;text-transform:uppercase">Stockwise</div>
              <h2>${o(a)}</h2>
            </div>
          </div>
          <div class="mobile-topbar-actions">
            <button type="button" class="user-chip-btn" data-page="account" title="Account and Sync Settings">
              <span>${o(i)}${o(s)}</span>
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
            ${Ye()}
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
  `}function Ge(){return`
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
                <span style="font-size:11px;color:var(--muted)">${L()?"Android Remote API":"API Endpoint"}</span>
              </div>
              <div class="field" style="margin-bottom:10px">
                <label>${Le(ne())?"Backend Server URL (HTTPS required in production/Android; blank = same-origin web)":"Backend Server URL (leave blank for same-origin web)"}</label>
                <input id="auth-api-base" value="${o(e.apiBaseUrl)}" placeholder="Blank = current server (or enter https://... for mobile)" />
              </div>
              <div style="display:flex;gap:8px;flex-wrap:wrap">
                <button type="button" class="button secondary" id="save-api-base-btn" style="flex:1">Save URL</button>
                <button type="button" class="button secondary" id="test-api-base-btn" style="flex:1">Test Server</button>
                ${!L()&&e.apiBaseUrl?'<button type="button" class="button secondary" id="reset-api-base-btn" style="flex-basis:100%">Use Same-Origin (Web)</button>':""}
              </div>
              ${e.connectionTestResult?`
                <div style="margin-top:10px;font-size:12px;color:${e.connectionTestResult.ok?"var(--green-dark)":"var(--danger)"};font-weight:600">
                  ${o(e.connectionTestResult.message)}
                </div>
              `:""}
            </div>
          </div>
        </div>
        <div class="phone-home-indicator"></div>
      </div>
    </div>
  `}function Ye(){switch(e.page){case"dashboard":return Ce();case"intake":return Xe();case"selection":return Oe();case"reconciliation":return Ze();case"account":return et();default:return Ce()}}function Ce(){const t=J(),a=t.filter(n=>n.status==="pending").length,i=[...new Set(t.map(n=>n.category))].length,s=t.reduce((n,r)=>n+Number(r.quantity||0),0);return`
    <div class="stats">
      <div class="stat-card">
        <span class="stat-label">Total inventory</span>
        <strong class="stat-value">${t.length}</strong>
        <div class="stat-note">Across warehouse</div>
      </div>
      <div class="stat-card">
        <span class="stat-label">Pending reconciliation</span>
        <strong class="stat-value" style="color:#ad6810">${a}</strong>
        <div class="stat-note">Needs invoice match</div>
      </div>
      <div class="stat-card">
        <span class="stat-label">Units in stock</span>
        <strong class="stat-value">${s.toLocaleString("en-IN")}</strong>
        <div class="stat-note">Current recorded qty</div>
      </div>
      <div class="stat-card">
        <span class="stat-label">Active categories</span>
        <strong class="stat-value">${i}</strong>
        <div class="stat-note">${_()?"Admin visibility":K()?"Manager visibility":o(e.user.assignedCategory||"Category scope")}</div>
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
      ${t.filter(n=>n.status==="pending").slice(0,6).map(oe).join("")||'<div class="empty">All items are reconciled!</div>'}
    </div>
  `}function oe(t){return`
    <div class="mobile-item-card">
      <div class="mobile-card-top">
        <div style="display:flex;gap:11px;align-items:center;min-width:0">
          ${Ue(t)}
          <div style="min-width:0">
            <div class="item-name" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${o(t.description)}</div>
            <div class="item-meta">${o(t.category)} · ${o(t.subcategory)} · ${o(t.location)}${t.packDimension?` · ${o(t.packDimension)}`:""}</div>
          </div>
        </div>
        <span class="badge ${t.status}">${t.status==="pending"?"Pending":"Reconciled"}</span>
      </div>
      <div class="mobile-card-body">
        <div>
          <span style="font-size:11px;color:var(--muted);font-weight:600">Stock:</span>
          <strong style="font-size:14px;color:var(--ink);font-variant-numeric:tabular-nums">${t.quantity} ${o(t.unit)}</strong>
        </div>
        <button type="button" class="button ${t.status==="pending"?"primary":"secondary"}" style="min-height:36px;padding:5px 12px;font-size:12px" data-reconcile="${o(t.id)}">
          ${t.status==="pending"?"Reconcile →":"View Invoice"}
        </button>
      </div>
    </div>
  `}function Xe(){const t=e.intakeDraft,a=K(),i=a?Object.keys(e.subcategories):[e.user.assignedCategory||e.intakeCategory],s=e.subcategories[e.intakeCategory]||[];return`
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
              <img src="${o(e.intakeImage)}" alt="Captured item photo" referrerpolicy="no-referrer" />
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
            <input name="entered" id="intake-date" type="date" value="${o(t.entered)}" required>
          </div>
          <div class="field">
            <label>Recorded By</label>
            <input value="${o(e.user.fullName)} (${_()?"Admin":a?"Manager":o(e.user.assignedCategory||"Category User")})" disabled style="background:#f8faf9">
          </div>

          <div class="field">
            <label>Category *</label>
            <select name="category" id="intake-category-select" required ${a?"":"disabled"}>
              ${i.map(n=>`<option value="${o(n)}" ${e.intakeCategory===n?"selected":""}>${o(n)}</option>`).join("")}
            </select>
            ${a?"":`<input type="hidden" name="category" value="${o(e.intakeCategory)}" />`}
          </div>

          <div class="field">
            <div class="subcat-label-row">
              <label style="margin:0">Subcategory *</label>
              ${a?`
                <button type="button" class="subcat-manage-btn" id="toggle-subcat-creator">
                  ${e.showSubcatCreator?"✕ Close":"⚙ + Add Subcategory"}
                </button>
              `:'<small style="color:var(--muted);font-size:10px">Manager configured</small>'}
            </div>
            <select name="subcategory" id="intake-subcategory-select" required>
              ${s.map(n=>`<option value="${o(n)}" ${e.intakeSubcategory===n?"selected":""}>${o(n)}</option>`).join("")}
            </select>

            ${e.showSubcatCreator&&a?`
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
              <input name="description" id="intake-desc" value="${o(t.description)}" placeholder="e.g. বাসমতী চাল, Sunflower Oil, मसूर दाल" required>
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
            <input name="quantity" id="intake-qty-input" type="number" min="0.1" step="0.1" value="${o(t.quantity)}" required>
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
              ${["kg","L","packet","piece","box"].map(n=>`<option value="${n}" ${t.unit===n?"selected":""}>${n}</option>`).join("")}
            </select>
          </div>

          <div class="field">
            <label>Warehouse Location *</label>
            <select name="location" id="intake-location">
              ${["Main Warehouse","Store Room A","Store Room B","Cold Storage"].map(n=>`<option value="${n}" ${t.location===n?"selected":""}>${n}</option>`).join("")}
            </select>
          </div>

          <div class="field">
            <label>Pack Dimension</label>
            <input name="pack" id="intake-pack" value="${o(t.pack)}" placeholder="e.g. 5x2kg Packets">
          </div>

          <div class="field full">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:5px">
              <label style="margin:0">Special Notes / Inspection Comments</label>
              <button type="button" class="mic-btn" id="voice-notes-btn" style="position:static;transform:none;width:auto;height:30px;padding:2px 8px;font-size:11px" title="Voice record notes">
                ${e.recording.active&&e.recording.target==="notes"?"⏹ Stop":"🎙️ Dictate Notes"}
              </button>
            </div>
            <textarea name="notes" id="intake-notes" placeholder="Batch condition, quality seal check, vendor comments...">${o(t.notes)}</textarea>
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
  `}function Oe(){const a=J().filter(i=>{var d,y,m,b,f;const s=(e.searchQuery||"").toLowerCase(),n=!s||((d=i.description)==null?void 0:d.toLowerCase().includes(s))||((y=i.category)==null?void 0:y.toLowerCase().includes(s))||((m=i.subcategory)==null?void 0:m.toLowerCase().includes(s))||((b=i.location)==null?void 0:b.toLowerCase().includes(s))||((f=i.notes)==null?void 0:f.toLowerCase().includes(s)),r=e.statusFilter==="all"||i.status===e.statusFilter;return n&&r});return`
    <div class="toolbar">
      <div>
        <div class="eyebrow">Inventory Queue</div>
        <h2>Select Item to Reconcile</h2>
      </div>
      <button type="button" class="button primary" data-page="intake">＋ Add Item</button>
    </div>

    <div class="panel" style="padding:15px">
      <div class="filters" style="margin-bottom:14px">
        <input class="search" id="item-search" placeholder="Search items, subcategory, location, notes..." value="${o(e.searchQuery)}">
        <select id="status-filter" style="width:auto;min-width:140px">
          <option value="all" ${e.statusFilter==="all"?"selected":""}>All Statuses</option>
          <option value="pending" ${e.statusFilter==="pending"?"selected":""}>Pending Only</option>
          <option value="reconciled" ${e.statusFilter==="reconciled"?"selected":""}>Reconciled Only</option>
        </select>
      </div>

      <div id="item-list-container">
        ${a.length?a.map(oe).join(""):'<div class="empty">No inventory items match your search.</div>'}
      </div>
    </div>
  `}function Ze(){var y;const t=e.selectedItem,a=e.reconcileDraft;if(!t||!a)return Oe();const{total:i,paid:s,outstanding:n}=F(),r=((y=e.selectedDetail)==null?void 0:y.movements)||[],d=A(Number(a.verifiedQuantity||0)-Number(t.quantity||0));return`
    <div class="panel">
      <div class="detail-header">
        <div style="display:flex;align-items:center;gap:12px">
          ${Ue(t)}
          <div>
            <h2>${a.hasExistingInvoice?"Invoice & Audit:":"Reconcile:"} ${o(t.description)}</h2>
            <p>${o(t.category)} · ${o(t.subcategory)} · Current Stock: <strong>${t.quantity} ${o(t.unit)}</strong>${t.packDimension?` · ${o(t.packDimension)}`:""}</p>
          </div>
        </div>
        <button type="button" class="button secondary" data-page="selection">← Back to Queue</button>
      </div>

      <form id="reconcile-form" style="margin-top:14px">
        <div class="section-title blue">Supplier & Invoice Details</div>
        <div class="form-grid">
          <div class="field">
            <label>Invoice Date *</label>
            <input id="inv-date" type="date" value="${o(a.invoiceDate)}" required>
          </div>
          <div class="field">
            <label>Invoice Number *</label>
            <input id="inv-number" value="${o(a.invoiceNumber)}" placeholder="e.g. INV-2026-1001" required>
          </div>
          <div class="field">
            <label>Supplier / Vendor *</label>
            <input id="inv-supplier" list="supplier-presets" value="${o(a.supplier)}" placeholder="Enter supplier name" required>
            <datalist id="supplier-presets">
              <option value="Sharma Traders Pvt Ltd"></option>
              <option value="Fresh Mart Wholesale"></option>
              <option value="National Agro Supplies"></option>
            </datalist>
          </div>
          <div class="field">
            <label>Purchase Method *</label>
            <select id="inv-method">
              ${["Direct Supplier","Local Market","Online Marketplace","Wholesale Distributor"].map(m=>`<option value="${o(m)}" ${a.purchaseMethod===m?"selected":""}>${o(m)}</option>`).join("")}
            </select>
          </div>
        </div>

        <div class="section-title amber">Financial Breakdown</div>
        <div class="form-grid">
          <div class="field">
            <label>Unit Price (₹ / ${o(t.unit)})</label>
            <input id="rec-unit-price" type="number" min="0" step="0.01" value="${a.unitPrice===""?"":o(a.unitPrice)}" placeholder="Optional rate">
          </div>
          <div class="field">
            <label>Subtotal (₹) *</label>
            <input id="rec-subtotal" type="number" min="0" step="0.01" value="${o(a.subtotal)}" required>
          </div>
          <div class="field">
            <label>Discount (₹)</label>
            <input id="rec-discount" type="number" min="0" step="0.01" value="${o(a.discount)}">
          </div>
          <div class="field">
            <label>Tax / GST (₹)</label>
            <input id="rec-tax" type="number" min="0" step="0.01" value="${o(a.taxAmount)}">
          </div>
          <div class="field full">
            <label>Other Charges / Freight (₹)</label>
            <input id="rec-other" type="number" min="0" step="0.01" value="${o(a.otherCharges)}">
          </div>
        </div>

        <div class="financial-summary">
          <div class="money-card total">
            <small>Total Invoice Amount</small>
            <strong id="rec-summary-total">${P(i)}</strong>
          </div>
          <div class="money-card">
            <small>Total Paid</small>
            <strong id="rec-summary-paid">${P(s)}</strong>
          </div>
          <div class="money-card outstanding">
            <small>Outstanding Balance</small>
            <strong id="rec-summary-outstanding" style="${n<-.01?"color:var(--danger)":""}">${P(n)}</strong>
          </div>
        </div>

        <div class="section-title purple" style="justify-content:space-between">
          <span>Payment Details</span>
          <button type="button" class="button secondary" style="min-height:36px;padding:4px 10px;font-size:11.5px" id="add-payment-btn">＋ Add Split Payment</button>
        </div>
        <div class="payment-list" id="payment-list-container">
          ${e.payments.length===0?'<div class="empty" style="padding:18px 10px">No payments added yet. Add a payment entry before marking as reconciled.</div>':e.payments.map((m,b)=>`
            <div class="payment-edit-card" data-payment-idx="${b}">
              <div class="payment-edit-head">
                <span>Payment #${b+1}</span>
                <button type="button" class="button danger" style="min-height:34px;padding:3px 9px;font-size:11px" data-remove-payment="${b}">Remove</button>
              </div>
              <div class="form-grid">
                <div class="field">
                  <label>Date *</label>
                  <input type="date" data-pay-field="paymentDate" data-idx="${b}" value="${o(m.paymentDate)}" required>
                </div>
                <div class="field">
                  <label>Amount (₹) *</label>
                  <input type="number" min="0.01" step="0.01" data-pay-field="amount" data-idx="${b}" value="${o(m.amount)}" required>
                </div>
                <div class="field">
                  <label>Method *</label>
                  <select data-pay-field="paymentMethod" data-idx="${b}">
                    ${["UPI","NEFT","Bank Transfer","Cash","Card","Cheque"].map(f=>`<option value="${o(f)}" ${m.paymentMethod===f?"selected":""}>${o(f)}</option>`).join("")}
                  </select>
                </div>
                <div class="field">
                  <label>Source *</label>
                  <input data-pay-field="paymentSource" data-idx="${b}" value="${o(m.paymentSource)}" placeholder="e.g. Business Bank A/c" required>
                </div>
                <div class="field full">
                  <label>Transaction Reference</label>
                  <input data-pay-field="transactionReference" data-idx="${b}" value="${o(m.transactionReference||"")}" placeholder="UTR / Receipt / Cheque #">
                </div>
              </div>
            </div>
          `).join("")}
        </div>

        <div class="section-title">Reconciliation Status & Stock Match</div>
        <div class="form-grid">
          <div class="field">
            <label>Physical Quantity Verified (${o(t.unit)}) *</label>
            <input id="rec-verified-qty" value="${o(a.verifiedQuantity)}" type="number" min="0" step="0.01" required>
            <div class="variance-note" id="rec-qty-variance">
              ${Math.abs(d)>1e-4?`Variance vs recorded (${t.quantity} ${o(t.unit)}): ${d>0?"+":""}${d} ${o(t.unit)} (logged automatically on save)`:"Matches recorded intake quantity"}
            </div>
          </div>
          <div class="field">
            <label>Update Status to *</label>
            <select id="reconcile-status">
              <option value="reconciled" ${a.status==="reconciled"?"selected":""}>Reconciled (Matched & Paid)</option>
              <option value="pending" ${a.status==="pending"?"selected":""}>Pending Further Verification</option>
            </select>
          </div>
          <div class="field full">
            <label>Reconciliation Notes</label>
            <textarea id="reconcile-notes" placeholder="Invoice match remarks, quality seal verification...">${o(a.notes)}</textarea>
          </div>
        </div>

        <div class="form-actions">
          <button type="button" class="button secondary" data-page="selection" style="flex:1">Cancel</button>
          <button type="submit" class="button primary" style="flex:2">
            ${a.hasExistingInvoice?"Update Reconciliation":"Confirm & Save Reconciliation"}
          </button>
        </div>
      </form>

      <div class="section-title blue" style="margin-top:26px">Stock Adjustment & Movement History</div>
      <form id="stock-adjust-form" style="margin-bottom:14px">
        <div class="form-grid">
          <div class="field">
            <label>Quantity Change (+/- ${o(t.unit)}) *</label>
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
        ${r.length===0?'<div class="empty" style="padding:14px">No stock movements recorded.</div>':r.map(m=>{const b=Number(m.quantityDelta??m.quantity_delta??0);return`
            <div class="movement-row">
              <div>
                <strong>${o(m.reason)}</strong>
                <div style="font-size:11px;color:var(--muted)">${o(m.createdAt||m.created_at||"")}${m.referenceId?` · Ref: ${o(m.referenceId)}`:""}</div>
              </div>
              <span class="movement-delta ${b>=0?"pos":"neg"}">${b>=0?"+":""}${b} ${o(t.unit)}</span>
            </div>
          `}).join("")}
      </div>
    </div>
  `}function et(){const t=_(),a=t?"Administrator":e.user.role==="manager"?"Warehouse Manager":`Category User (${o(e.user.assignedCategory)})`,i=Object.keys(e.subcategories);return`
    <div class="panel" style="margin-bottom:16px">
      <div class="detail-header">
        <div>
          <h2>${o(e.user.fullName)}</h2>
          <p>${o(e.user.username)} · ${o(e.user.email)} · ${a}</p>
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
        <input id="settings-api-base" value="${o(e.apiBaseUrl)}" placeholder="https://your-stockwise-api.run.app (blank = same-origin)" />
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
          ${o(e.connectionTestResult.message)}
        </div>
      `:""}

      ${e.syncQueue.length===0?`
        <div style="font-size:12.5px;color:var(--muted)">All mutations are synced with the SQLite server.</div>
      `:e.syncQueue.map((s,n)=>`
        <div class="queue-item-card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
            <strong>${o(s.label||s.type)}</strong>
            <button type="button" class="button danger" style="min-height:30px;padding:2px 8px;font-size:11px" data-discard-queue="${n}">Discard</button>
          </div>
          <div style="color:var(--muted);margin-top:3px">${o(s.method)} ${o(s.path)} · ${o(s.createdAt)}</div>
          ${s.lastError?`<div style="color:var(--danger);margin-top:4px;font-weight:600">Error: ${o(s.lastError)}</div>`:""}
        </div>
      `).join("")}
    </div>

    ${t?`
      <div class="panel">
        <h3 style="margin-bottom:12px">Team Accounts (Admin Only)</h3>
        <div style="margin-bottom:16px">
          ${e.usersList.map(s=>{const n=s.role==="admin"?"Admin":s.role==="manager"?"Manager":"Category User",r=s.role==="category_user"?`Category: ${o(s.assignedCategory||"-")}`:n;return`
            <div class="movement-row">
              <div>
                <strong>${o(s.fullName)}</strong> (${o(s.username)})${s.isActive===!1?' <span style="color:var(--danger);font-size:11px">[Deactivated]</span>':""}
                <div style="font-size:11px;color:var(--muted)">${o(s.email)} · ${r}</div>
              </div>
              <span class="badge ${s.role==="category_user"?"review":"reconciled"}">${n}</span>
            </div>
          `}).join("")}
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
                ${i.map(s=>`<option value="${o(s)}">${o(s)}</option>`).join("")}
              </select>
            </div>
          </div>
          <div style="margin-top:12px;display:flex;justify-content:flex-end">
            <button type="submit" class="button primary">Create Account</button>
          </div>
        </form>
      </div>
    `:""}
  `}function tt(t,a=800,i=.72){return new Promise((s,n)=>{const r=new FileReader;r.onerror=()=>n(new Error("Failed to read image")),r.onload=d=>{const y=new Image;y.onerror=()=>s(d.target.result),y.onload=()=>{const m=Math.min(1,a/Math.max(y.width||1,y.height||1)),b=Math.max(1,Math.round(y.width*m)),f=Math.max(1,Math.round(y.height*m)),E=document.createElement("canvas");E.width=b,E.height=f;const T=E.getContext("2d");if(!T)return s(d.target.result);T.drawImage(y,0,0,b,f),s(E.toDataURL("image/jpeg",i))},y.src=d.target.result},r.readAsDataURL(t)})}async function V(t){var a;I();try{if(!((a=navigator.mediaDevices)!=null&&a.getUserMedia)||typeof MediaRecorder>"u")throw new Error("Microphone recording unavailable in this WebView");const i=await navigator.mediaDevices.getUserMedia({audio:!0});e.recording.chunks=[];const s=new MediaRecorder(i);e.recording.recorder=s,e.recording.active=!0,e.recording.target=t,e.recording.timer=0,s.ondataavailable=n=>{n.data.size>0&&e.recording.chunks.push(n.data)},s.onstop=async()=>{clearInterval(e.recording.intervalId),i.getTracks().forEach(r=>r.stop());const n=new Blob(e.recording.chunks,{type:s.mimeType||"audio/webm"});await at(n,t)},s.start(),v(),e.recording.intervalId=setInterval(()=>{e.recording.timer+=1;const n=document.querySelector("#voice-recording-timer");n&&(n.textContent=String(e.recording.timer))},1e3)}catch(i){console.error("Microphone access error:",i),h("Microphone access denied or unavailable"),e.recording.active=!1,v()}}function M(){I(),e.recording.recorder&&e.recording.recorder.state!=="inactive"&&e.recording.recorder.stop(),e.recording.active=!1,clearInterval(e.recording.intervalId),v()}function Be(t){if(t.description&&(e.intakeDraft.description=t.description),K()&&t.category&&e.subcategories[t.category]&&(e.intakeCategory=t.category),t.subcategory){const i=(e.subcategories[e.intakeCategory]||[]).find(s=>s.toLowerCase()===String(t.subcategory).toLowerCase());i&&(e.intakeSubcategory=i)}t.quantity&&(e.intakeDraft.quantity=t.quantity),t.unit&&(e.intakeDraft.unit=t.unit),t.location&&(e.intakeDraft.location=t.location),t.notes&&(e.intakeDraft.notes=t.notes)}async function at(t,a){h("Transcribing audio...");try{const i=new FileReader;i.readAsDataURL(t),i.onloadend=async()=>{try{const s=i.result;if(a==="whole_intake"){const n=await S("/ai/analyze-voice",{method:"POST",body:JSON.stringify({audioData:s,mimeType:t.type})});Be(n),h("AI auto-populated intake fields from voice"),v()}else{const n=await S("/ai/transcribe-voice",{method:"POST",body:JSON.stringify({audioData:s,mimeType:t.type})});a==="description"?e.intakeDraft.description=n.text||"":a==="notes"&&(e.intakeDraft.notes=n.text||""),h("Voice transcribed"),v()}}catch(s){q(s)}}}catch(i){q(i)}}async function nt(){if(e.intakeImage){I(),e.aiAnalyzing=!0,v(),h("AI analyzing product packaging/label...");try{const t=await S("/ai/analyze-image",{method:"POST",body:JSON.stringify({imageData:e.intakeImage,mimeType:"image/jpeg"})});Be(t),h("AI auto-filled fields from image")}catch(t){q(t)}finally{e.aiAnalyzing=!1,v()}}}async function W(t){const a=e.items.find(i=>i.id===t);if(a){e.selectedItem=a;try{const i=await S(`/items/${encodeURIComponent(t)}`);e.selectedDetail=i;const s=i.item;e.selectedItem=s;const n=i.invoice;n?(e.reconcileDraft={hasExistingInvoice:!0,invoiceNumber:n.invoiceNumber||n.invoice_number||"",invoiceDate:n.invoiceDate||n.invoice_date||U(),supplier:n.supplier||"",purchaseMethod:n.purchaseMethod||n.purchase_method||"Direct Supplier",unitPrice:n.unitPrice??n.unit_price??"",subtotal:Number(n.subtotal??n.totalAmount??n.total_amount??0),discount:Number(n.discount??0),taxAmount:Number(n.taxAmount??n.tax_amount??0),otherCharges:Number(n.otherCharges??n.other_charges??0),verifiedQuantity:Number(n.verifiedQuantity??n.verified_quantity??s.quantity),notes:n.notes||"",status:s.status||"reconciled"},e.payments=(i.payments||[]).map(r=>({paymentDate:r.paymentDate||r.payment_date||U(),paymentMethod:r.paymentMethod||r.payment_method||"UPI",paymentSource:r.paymentSource||r.payment_source||"Business Bank A/c",amount:Number(r.amount||0),transactionReference:r.transactionReference||r.transaction_reference||""}))):(e.reconcileDraft={hasExistingInvoice:!1,invoiceNumber:"",invoiceDate:U(),supplier:"",purchaseMethod:"Direct Supplier",unitPrice:"",subtotal:0,discount:0,taxAmount:0,otherCharges:0,verifiedQuantity:Number(s.quantity||0),notes:"",status:"reconciled"},e.payments=[]),e.page="reconciliation",v()}catch(i){q(i)}}}async function te(t){const a=document.querySelector(t);try{const i=Te((a==null?void 0:a.value)||"");if(L()&&!i)throw new Error("Android production builds require an HTTPS backend URL (https://...).");if(Pe()&&G(i))throw new Error("Cannot reach http://localhost from a hosted HTTPS web page. Clear the URL (leave blank) for same-origin web.");e.apiBaseUrl=i,localStorage.setItem(O.apiBase,i);const s=await Ne(Ve()),n=await s.json();if(!s.ok||!(n!=null&&n.ok))throw new Error((n==null?void 0:n.error)||`Server returned HTTP ${s.status}`);e.connectionTestResult={ok:!0,message:`Connected (${n.database||"sqlite"})`},await Me()}catch(i){const s=(i==null?void 0:i.message)||"Connection failed",n=s==="Failed to fetch"&&G((a==null?void 0:a.value)||e.apiBaseUrl)?"Cannot reach localhost:3000 from this device/browser. Clear the field for same-origin web, or use your https://... server URL on Android.":s;e.connectionTestResult={ok:!1,message:n},v()}}function Ee(t){const a=document.querySelector(t);try{const i=Te((a==null?void 0:a.value)||"");if(L()&&!i)throw new Error("Android production builds require an HTTPS backend URL (https://...).");if(Pe()&&G(i))throw new Error("Leave Backend Server URL blank on hosted web preview (localhost:3000 is blocked on HTTPS pages).");e.apiBaseUrl=i,localStorage.setItem(O.apiBase,i),e.connectionTestResult={ok:!0,message:i?`Saved: ${i}`:"Using same-origin server"},v(),h("Server URL saved")}catch(i){e.connectionTestResult={ok:!1,message:i.message||"Invalid Server URL"},v(),q(i)}}async function it(){e.apiBaseUrl="";try{localStorage.removeItem(O.apiBase)}catch{}const t=document.querySelector("#auth-api-base");t&&(t.value=""),await te("#auth-api-base")}function st(){var s,n,r,d,y,m,b,f,E,T,re,ce,le,de,ue,pe,me,ye,ge,ve,be,fe,he,Se,we,ke,xe;(s=document.querySelector("#setup-form"))==null||s.addEventListener("submit",async l=>{l.preventDefault();try{const c={fullName:document.querySelector("#setup-fullname").value.trim(),username:document.querySelector("#setup-username").value.trim(),email:document.querySelector("#setup-email").value.trim(),password:document.querySelector("#setup-password").value},p=await S("/auth/setup",{method:"POST",body:JSON.stringify(c)});e.authToken=p.token,e.user=p.user,e.setupRequired=!1,e.page="dashboard",ee(),await R(),v(),h(`Welcome, ${p.user.fullName}`)}catch(c){q(c)}}),(n=document.querySelector("#login-form"))==null||n.addEventListener("submit",async l=>{l.preventDefault();try{const c=document.querySelector("#login-identifier").value.trim(),p=document.querySelector("#login-password").value,g=await S("/auth/login",{method:"POST",body:JSON.stringify({identifier:c,password:p})});e.authToken=g.token,e.user=g.user,e.page="dashboard",ee(),await R(),v(),e.syncQueue.length>0&&z().catch(()=>{}),h(`Signed in as ${g.user.fullName}`)}catch(c){q(c)}}),(r=document.querySelector("#save-api-base-btn"))==null||r.addEventListener("click",()=>Ee("#auth-api-base")),(d=document.querySelector("#test-api-base-btn"))==null||d.addEventListener("click",()=>te("#auth-api-base")),(y=document.querySelector("#reset-api-base-btn"))==null||y.addEventListener("click",it),(m=document.querySelector("#settings-save-url-btn"))==null||m.addEventListener("click",()=>Ee("#settings-api-base")),(b=document.querySelector("#settings-test-url-btn"))==null||b.addEventListener("click",()=>te("#settings-api-base")),(f=document.querySelector("#settings-sync-now-btn"))==null||f.addEventListener("click",z),(E=document.querySelector("#banner-sync-btn"))==null||E.addEventListener("click",z),document.querySelectorAll("[data-discard-queue]").forEach(l=>{l.addEventListener("click",()=>{const c=Number(l.dataset.discardQueue);e.syncQueue.splice(c,1),ie(),v()})}),(T=document.querySelector("#logout-btn"))==null||T.addEventListener("click",async()=>{try{await S("/auth/logout",{method:"POST"}).catch(()=>{})}finally{se({clearOfflineCaches:!0}),v(),h("Signed out")}}),(re=document.querySelector("#create-user-form"))==null||re.addEventListener("submit",async l=>{l.preventDefault();try{const c=document.querySelector("#new-user-role").value,p={fullName:document.querySelector("#new-user-fullname").value.trim(),username:document.querySelector("#new-user-username").value.trim(),email:document.querySelector("#new-user-email").value.trim(),password:document.querySelector("#new-user-password").value,role:c,assignedCategory:c==="category_user"?document.querySelector("#new-user-category").value:null};await S("/users",{method:"POST",body:JSON.stringify(p)}),e.usersList=await S("/users"),v(),h(`Created account ${p.username}`)}catch(c){q(c)}}),document.querySelectorAll("[data-page]").forEach(l=>{l.addEventListener("click",()=>{I(),e.page=l.dataset.page,v()})}),document.querySelectorAll("[data-reconcile]").forEach(l=>{l.addEventListener("click",()=>W(l.dataset.reconcile))}),["#intake-date","#intake-desc","#intake-qty-input","#intake-unit","#intake-location","#intake-pack","#intake-notes","#intake-subcategory-select"].forEach(l=>{var c,p;(c=document.querySelector(l))==null||c.addEventListener("input",I),(p=document.querySelector(l))==null||p.addEventListener("change",I)}),document.querySelectorAll("[data-step]").forEach(l=>{l.addEventListener("click",()=>{const c=document.querySelector("#intake-qty-input");if(c){const p=parseFloat(l.dataset.step),g=parseFloat(c.value)||0,u=Math.max(.1,Number((g+p).toFixed(2)));c.value=u,e.intakeDraft.quantity=u}})}),(ce=document.querySelector("#intake-category-select"))==null||ce.addEventListener("change",l=>{I(),e.intakeCategory=l.target.value;const c=e.subcategories[e.intakeCategory]||[];e.intakeSubcategory=c[0]||"",v()}),(le=document.querySelector("#toggle-subcat-creator"))==null||le.addEventListener("click",()=>{I(),e.showSubcatCreator=!e.showSubcatCreator,v()}),(de=document.querySelector("#save-new-subcat-btn"))==null||de.addEventListener("click",async()=>{I();const l=document.querySelector("#new-subcat-input"),c=((l==null?void 0:l.value)||"").trim();if(!c)return h("Enter subcategory name");const p={category:e.intakeCategory,subcategory:c},g=N();try{await S("/subcategories",{method:"POST",body:JSON.stringify(p),idempotencyKey:g}),await R(),e.intakeSubcategory=c,e.showSubcatCreator=!1,v(),h(`Added subcategory "${c}"`)}catch(u){if(u.isNetworkError){B({type:"create_subcategory",method:"POST",path:"/subcategories",body:p,label:`Subcategory: ${c}`,idempotencyKey:g}),e.subcategories[e.intakeCategory]||(e.subcategories[e.intakeCategory]=[]),e.subcategories[e.intakeCategory].includes(c)||e.subcategories[e.intakeCategory].push(c),e.intakeSubcategory=c,e.showSubcatCreator=!1,v(),h("Offline: queued subcategory for sync");return}q(u)}});const t=document.querySelector("#intake-file-input"),a=document.querySelector("#upload-slot-area"),i=()=>t==null?void 0:t.click();if(a&&!e.intakeImage&&a.addEventListener("click",i),(ue=document.querySelector("#trigger-camera-btn"))==null||ue.addEventListener("click",i),(pe=document.querySelector("#reselect-image-btn"))==null||pe.addEventListener("click",i),t==null||t.addEventListener("change",async l=>{var p;const c=(p=l.target.files)==null?void 0:p[0];if(c){I();try{e.intakeImage=await tt(c),v(),h("Image loaded. Tap 'AI Auto-Fill' to extract details.")}catch(g){q(g)}}}),(me=document.querySelector("#remove-image-btn"))==null||me.addEventListener("click",()=>{I(),e.intakeImage=null,v()}),(ye=document.querySelector("#ai-analyze-img-btn"))==null||ye.addEventListener("click",nt),document.querySelectorAll(".unicode-chip").forEach(l=>{l.addEventListener("click",()=>{const c=document.querySelector("#intake-desc");c&&(c.value=l.dataset.fill,e.intakeDraft.description=l.dataset.fill,c.focus())})}),(ge=document.querySelector("#voice-desc-btn"))==null||ge.addEventListener("click",()=>{e.recording.active?M():V("description")}),(ve=document.querySelector("#voice-notes-btn"))==null||ve.addEventListener("click",()=>{e.recording.active?M():V("notes")}),(be=document.querySelector("#ai-voice-all-btn"))==null||be.addEventListener("click",()=>{e.recording.active?M():V("whole_intake")}),document.querySelectorAll("#stop-voice-btn").forEach(l=>{l.addEventListener("click",M)}),(fe=document.querySelector("#item-search"))==null||fe.addEventListener("input",l=>{e.searchQuery=l.target.value;const c=document.querySelector("#item-list-container");if(c){const p=(e.searchQuery||"").toLowerCase(),g=J().filter(u=>{var w,k,D,x,$e;const C=!p||((w=u.description)==null?void 0:w.toLowerCase().includes(p))||((k=u.category)==null?void 0:k.toLowerCase().includes(p))||((D=u.subcategory)==null?void 0:D.toLowerCase().includes(p))||((x=u.location)==null?void 0:x.toLowerCase().includes(p))||(($e=u.notes)==null?void 0:$e.toLowerCase().includes(p)),$=e.statusFilter==="all"||u.status===e.statusFilter;return C&&$});c.innerHTML=g.length?g.map(oe).join(""):'<div class="empty">No inventory items match your search.</div>',c.querySelectorAll("[data-reconcile]").forEach(u=>{u.addEventListener("click",()=>W(u.dataset.reconcile))})}}),(he=document.querySelector("#status-filter"))==null||he.addEventListener("change",l=>{e.statusFilter=l.target.value,v()}),(Se=document.querySelector("#intake-form"))==null||Se.addEventListener("submit",async l=>{var $;l.preventDefault();const c=l.target;if(c.dataset.submitting==="true")return;c.dataset.submitting="true";const p=c.querySelector('button[type="submit"]');p&&(p.disabled=!0);const g=Object.fromEntries(new FormData(c)),u={description:g.description,category:g.category||e.intakeCategory,subcategory:g.subcategory,quantity:Number(g.quantity),unit:g.unit,location:g.location,packDimension:g.pack?g.pack.trim():null,enteredAt:g.entered,image:e.intakeImage||null,notes:g.notes?g.notes.trim():null},C=N();try{const w=await S("/items",{method:"POST",body:JSON.stringify(u),idempotencyKey:C});e.items.unshift(w);const k=ae(($=e.user)==null?void 0:$.id);k&&j(k,e.items),e.intakeImage=null,e.intakeDraft=X(e.intakeCategory),e.page="selection",v(),h("Inventory item saved")}catch(w){if(w.isNetworkError){B({type:"create_item",method:"POST",path:"/items",body:u,label:`Intake: ${u.description}`,idempotencyKey:C}),e.intakeImage=null,e.intakeDraft=X(e.intakeCategory),e.page="account",v(),h("Offline: intake queued for server sync");return}q(w)}finally{c.dataset.submitting="false",p&&(p.disabled=!1)}}),e.page==="reconciliation"&&e.reconcileDraft){const l=(c,p,g=!1)=>{const u=document.querySelector(c);if(!u)return;const C=()=>{if(e.reconcileDraft){if(e.reconcileDraft[p]=g?u.value===""?"":Number(u.value):u.value,(p==="unitPrice"||p==="verifiedQuantity")&&e.reconcileDraft.unitPrice!==""&&e.reconcileDraft.unitPrice!==null){const $=Number(e.reconcileDraft.verifiedQuantity||0),w=Number(e.reconcileDraft.unitPrice||0),k=A($*w);e.reconcileDraft.subtotal=k;const D=document.querySelector("#rec-subtotal");D&&(D.value=k)}qe()}};u.addEventListener("input",C),u.addEventListener("change",C)};l("#inv-date","invoiceDate"),l("#inv-number","invoiceNumber"),l("#inv-supplier","supplier"),l("#inv-method","purchaseMethod"),l("#rec-unit-price","unitPrice",!0),l("#rec-subtotal","subtotal",!0),l("#rec-discount","discount",!0),l("#rec-tax","taxAmount",!0),l("#rec-other","otherCharges",!0),l("#rec-verified-qty","verifiedQuantity",!0),l("#reconcile-status","status"),l("#reconcile-notes","notes"),document.querySelectorAll("[data-pay-field]").forEach(c=>{const p=()=>{const g=Number(c.dataset.idx),u=c.dataset.payField;e.payments[g]&&(e.payments[g][u]=u==="amount"?Number(c.value||0):c.value,qe())};c.addEventListener("input",p),c.addEventListener("change",p)}),(we=document.querySelector("#add-payment-btn"))==null||we.addEventListener("click",()=>{const{outstanding:c}=F();e.payments.push({paymentDate:U(),paymentMethod:e.payments.length?"Cash":"UPI",paymentSource:e.payments.length?"Petty Cash":"Business Bank A/c",amount:c>0?c:0,transactionReference:""}),v()}),document.querySelectorAll("[data-remove-payment]").forEach(c=>{c.addEventListener("click",()=>{e.payments.splice(Number(c.dataset.removePayment),1),v()})}),(ke=document.querySelector("#reconcile-form"))==null||ke.addEventListener("submit",async c=>{if(c.preventDefault(),!e.selectedItem||!e.reconcileDraft)return;const p=c.target;if(p.dataset.submitting==="true")return;p.dataset.submitting="true";const g=p.querySelector('button[type="submit"]');g&&(g.disabled=!0);const u=e.reconcileDraft,{total:C}=F(),$={invoiceNumber:String(u.invoiceNumber||"").trim(),invoiceDate:u.invoiceDate,supplier:String(u.supplier||"").trim(),purchaseMethod:u.purchaseMethod,unitPrice:u.unitPrice===""||u.unitPrice===null?null:Number(u.unitPrice),subtotal:Number(u.subtotal||0),discount:Number(u.discount||0),taxAmount:Number(u.taxAmount||0),otherCharges:Number(u.otherCharges||0),totalAmount:C,verifiedQuantity:Number(u.verifiedQuantity),notes:u.notes?String(u.notes).trim():null,status:u.status,payments:e.payments.map(x=>({paymentDate:x.paymentDate,paymentMethod:x.paymentMethod,paymentSource:String(x.paymentSource||"").trim(),amount:Number(x.amount),transactionReference:x.transactionReference?String(x.transactionReference).trim():null}))},w=u.hasExistingInvoice?"PUT":"POST",k=`/items/${encodeURIComponent(e.selectedItem.id)}/reconciliation`,D=N();try{const x=await S(k,{method:w,body:JSON.stringify($),idempotencyKey:D});await R(),e.selectedDetail=null,e.reconcileDraft=null,e.page="selection",v(),h(x.status==="reconciled"?"Reconciliation completed":"Invoice saved as pending")}catch(x){if(x.isNetworkError){B({type:"reconcile_item",method:w,path:k,body:$,label:`Reconcile ${e.selectedItem.description} (${$.invoiceNumber})`,idempotencyKey:D}),e.page="account",v(),h("Offline: reconciliation queued for sync");return}q(x)}finally{p.dataset.submitting="false",g&&(g.disabled=!1)}}),(xe=document.querySelector("#stock-adjust-form"))==null||xe.addEventListener("submit",async c=>{if(c.preventDefault(),!e.selectedItem)return;const p=c.target;if(p.dataset.submitting==="true")return;p.dataset.submitting="true";const g=p.querySelector('button[type="submit"]');g&&(g.disabled=!0);const u=Number(document.querySelector("#adj-delta").value),C=document.querySelector("#adj-reason").value.trim(),$=`/items/${encodeURIComponent(e.selectedItem.id)}/adjustments`,w=N();try{await S($,{method:"POST",body:JSON.stringify({quantityDelta:u,reason:C}),idempotencyKey:w}),await R(),await W(e.selectedItem.id),h("Stock adjustment recorded")}catch(k){if(k.isNetworkError){B({type:"adjust_stock",method:"POST",path:$,body:{quantityDelta:u,reason:C},label:`Stock adjustment (${u})`,idempotencyKey:w}),v(),h("Offline: adjustment queued for sync");return}q(k)}finally{p.dataset.submitting="false",g&&(g.disabled=!1)}})}}function h(t){const a=document.querySelector("#toast");a&&(a.textContent=t,a.classList.add("show"),setTimeout(()=>a.classList.remove("show"),3200))}async function Me(){ee();try{const t=await S("/auth/status");e.setupRequired=!!t.setupRequired,e.authChecked=!0,v()}catch(t){e.authChecked=!0,v(),h(t.message||"Unable to connect to Stockwise server")}}typeof window<"u"&&window.addEventListener("online",()=>{e.authToken&&e.syncQueue.length>0&&z().catch(()=>{})});Me();
