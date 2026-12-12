# Stockwise Inventory — Digante Resorts, Mandarmoni

Stockwise is a centralized inventory, stock movement, supplier, purchase invoice, and payment reconciliation system for **Digante Resorts, Mandarmoni**, structured as a monorepo with a unified resort database.

## Repository layout

```text
apps/
  web/       Vite web frontend (browser & mobile WebView UI)
  api/       Express API + SQLite persistence (Catalyst adapter ready)
mobile/      Capacitor Android packaging workspace
```

## Local development

Requirements: Node.js 20+ and npm 10+.

```bash
npm install
npm run dev
```

- Web / API server: `http://localhost:3000`
- Health check: `http://localhost:3000/health`
- SQLite database: `apps/api/data/stockwise.db`

The SQLite database runs in WAL mode with foreign keys enabled and versioned migrations in `apps/api/src/database.js`. Repository contracts in `apps/api/src/repositories/` keep business services independent of SQLite so the deployment adapter can switch cleanly later.

## Authentication, roles, and access control

- **Server-backed bearer sessions**: Random 256-bit tokens hashed with SHA-256 on the server (`SESSION_TTL_HOURS=24`, clamped between `1` and `168` hours). Passwords are hashed using Node `crypto.scryptSync` (`N=16384, r=8, p=1`) with per-user salts and constant-time comparison.
- **Role hierarchy**:
  - `admin`: Full resort-wide access plus team account creation/updates (`GET/POST/PATCH /api/users`) and audit log inspection (`GET /api/audit-logs`).
  - `manager`: Resort-wide inventory, subcategories, suppliers, multi-line purchase invoices, payments, movement reversals, and audit log inspection. Cannot manage user accounts.
  - `category_user`: Restricted strictly to their assigned inventory category (`Food & Beverage`, `Garden Supplies`, `Housekeeping`, or `Maintenance`). Can view read-only suppliers and single-category invoices within their category, manage stock items/adjustments/transfers within their category, and reverse only movements they created. Mixed-category invoices and resort-wide supplier/invoice writes are blocked server-side (`403`).
- **Audit logging**: Critical mutations (inventory creation, stock adjustments/transfers, movement reversals, purchase invoice creation/updates, payments, reconciliation, and user role/category/status changes) write to `audit_logs` inside the same database transaction (`auditService.recordStrict`) so an audit write failure rolls back the operation rather than reporting false success. `audit_logs` rows remain append-only via SQLite update/delete triggers.
- **Rate limiting**: Sliding-window rate limiters (`apps/api/src/utils/rateLimiter.js`) enforce finite, bounded integer config (`AUTH_RATE_LIMIT_MAX`, `AUTH_RATE_LIMIT_WINDOW_MS`, `API_RATE_LIMIT_MAX`, `AI_RATE_LIMIT_MAX`) and use a pluggable `store` abstraction (`InMemoryRateLimiterStore`). Note that `InMemoryRateLimiterStore` tracks limits per Node.js process; swap in a shared Redis/database store when scaling across multiple workers.

## Mobile packaging & production security notes

```bash
npm run build --workspace apps/web
npm run sync --workspace mobile
npm run android --workspace mobile
```

- The offline sync queue and cached inventory in `apps/web` are scoped per signed-in `user.id`, and queued sync halts immediately on `401` / `403` responses without replaying mutations under another user's session.
- `mobile/capacitor.config.json` sets `server.cleartext: false` (`androidScheme: "https"`) and `mobile/android/app/src/main/AndroidManifest.xml` sets `android:allowBackup="false"`. Production web and Android builds require an HTTPS backend API URL (`VITE_STOCKWISE_API_BASE` or Server Connection), while local HTTP loopback development remains usable. Avoid persisting bearer tokens outside encrypted Android Keystore storage for public Play Store releases.
