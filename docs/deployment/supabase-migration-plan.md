# Stockwise Supabase migration plan

Status: PostgreSQL repository adapter is now wired behind `REPOSITORY_ADAPTER=postgres`; CI is running on the wiring commits. Live PostgreSQL application-path testing, final adapter hardening, deployment configuration, and cutover are still pending. No application data has been migrated and no public deployment has been made.

## Selected target

- Frontend: Vercel static hosting (free tier).
- API: Render free web service for initial testing only; it may sleep and is not suitable for always-on production.
- Database: Supabase PostgreSQL free tier.
- Media: Supabase Storage free tier, private bucket with API-mediated access.
- Authentication: retain Stockwise's existing Express bearer-session authentication and password hashing. Do not enable Supabase Auth as a second identity system.
- Business scope: one resort, Digante Resorts, Mandarmoni; one shared database with existing category-based RBAC.

## Current Supabase project

- Project: `Stockwise` (ref: `ughsvdwnaxusnrkcgqne`), region `ap-northeast-1`, PostgreSQL 17.
- Project status verified as `ACTIVE_HEALTHY`.
- Initial migration `initial_stockwise_schema` applied; a separate `app_schema_migrations` ledger now records PostgreSQL baseline version 1 (`20261212192732_initial_stockwise_schema`).
- The migration ledger was added as a follow-up migration (`20261213120000_add_migration_ledger.sql`) because the original schema was already applied before a ledger existed. Do not mark the five SQLite migration versions as individually applied; this is a PostgreSQL baseline, not a replay of SQLite migration history.
- RLS is now enabled on `app_schema_migrations` with no client policies; `anon` and `authenticated` privileges are revoked. Latest critical security check returned no findings.
- 13 application tables created; RLS enabled on each; direct `anon`/`authenticated` table access revoked.
- Private Storage bucket `stockwise-media` created (5 MB image limit).
- Schema/table and migration history were re-read after application. Supabase security/performance/health issue checks completed with no reported issues after fixing the audit trigger search path.
- Database contains no application rows. No credentials or connection strings are committed here.

## Repository findings

- The API currently selects SQLite by default and opens the database through Node's built-in `node:sqlite` in `apps/api/src/database.js`.
- The SQLite repository implementation relies on SQLite-specific SQL, `BEGIN IMMEDIATE`, SQLite conflict handling, `rowid`, `datetime('now')`, and SQLite triggers/migrations.
- The repository contract is already separated in `apps/api/src/repositories/contract.js`, which is a useful seam for a PostgreSQL implementation.
- The existing Catalyst adapter is not a safe substitute for PostgreSQL transactions: it explicitly uses compensating operations because the Data Store API does not provide multi-table ACID transactions and has concurrency race windows.
- Media storage now has a Supabase private-bucket upload and signed-URL resolution path in `apps/api/src/storage/mediaStorage.js`; it is not active until `MEDIA_STORAGE_ADAPTER=supabase` and server-only `SUPABASE_URL`/`SUPABASE_SERVICE_ROLE_KEY` are configured. Replacement/deletion lifecycle and integration tests remain.
- Rate limiting currently uses an in-memory store, so limits reset on restart and are not shared between instances. This is acceptable only for an initial single-instance test deployment, not a scalable production control.

## Required migration work

1. PostgreSQL repository adapter now implements the 11 repository namespaces and is selectable using `REPOSITORY_ADAPTER=postgres`. It creates a server-side `pg` pool from `DATABASE_URL` (or `SUPABASE_DB_URL`) and closes it on SIGTERM/SIGINT. This is wiring, not runtime parity sign-off; the adapter still needs a real PostgreSQL integration test pass.
2. Add versioned PostgreSQL migrations for all entities:
   - users, sessions
   - categories, subcategories
   - suppliers
   - inventory_items, stock_movements
   - purchase_invoices, purchase_invoice_lines, payments
   - idempotency_keys, operation_journal, audit_logs
3. Preserve critical transaction boundaries:
   - first-admin setup must be race-safe;
   - inventory changes and stock movements must commit together;
   - invoice, invoice-line, payment, inventory-receipt and audit changes must commit together;
   - idempotency state and the corresponding mutation must commit together;
   - audit failure must roll back critical mutations.
4. Use PostgreSQL constraints and indexes for unique usernames/emails, invoice numbers, foreign keys, category relations, and lookup paths.
5. Finish and test Supabase Storage integration for images with private bucket access. The upload/signing path has been added; persist object keys in PostgreSQL, not base64 image payloads, and add safe replacement/deletion lifecycle handling.
6. Keep API authorization authoritative. Never expose the Supabase service-role key to Vite, browser code, or the Android app. Clients continue to call the Express API.
7. Add PostgreSQL integration tests for concurrency, transaction rollback, idempotency, role/category isolation, invoice/payment reconciliation and audit integrity.
8. Add explicit environment validation and a deployment health check that verifies PostgreSQL connectivity and required schema version without leaking credentials.
9. Create a one-time SQLite export/import tool with row counts, checksums, dry-run mode and a rollback/backup plan before moving any real data.
10. Add a production-grade shared rate-limit store before scaling beyond one API instance.

## Free-tier deployment constraints

- Supabase free projects may pause after inactivity and have limited database/storage/egress capacity. Do not treat the free tier as a guaranteed always-on production SLA.
- Render free services can sleep and their local filesystem is ephemeral. Store no authoritative data on the Render filesystem.
- The Vercel frontend must contain only the public Supabase project URL/anon key if it ever needs them; with the chosen architecture, the frontend should call the Express API and need not access Supabase directly.
- Keep secrets only in the hosting provider's environment settings.
- Maintain independent encrypted database exports/backups because the free tier does not provide the same backup guarantees as paid plans.

## Render API environment (when ready to deploy)

Set these values in the Render service environment, never in source control:

- `REPOSITORY_ADAPTER=postgres`
- `DATABASE_URL` = Supabase PostgreSQL connection string using the project's Session Pooler host/port and database user. Keep the password only in Render secrets.
- `PGSSLMODE=require`
- `PG_POOL_MAX=5`
- `MEDIA_STORAGE_ADAPTER=supabase`
- `SUPABASE_URL=https://ughsvdwnaxusnrkcgqne.supabase.co`
- `SUPABASE_SERVICE_ROLE_KEY` = server-only Supabase service-role/secret key.
- `SEED_SAMPLE_DATA=false`
- `CORS_ORIGINS` = exact deployed Vercel frontend origin(s), comma-separated.

Do not set `DATABASE_URL` or `SUPABASE_SERVICE_ROLE_KEY` as Vercel `VITE_` variables. The browser and APK must communicate only with the Express API. Render's `PORT` is supplied by the platform. Use the Supabase Session Pooler connection details shown in the Supabase dashboard; do not paste the connection string into chat or commit it.

## Safe rollout sequence

A. Build and test PostgreSQL adapter locally against a disposable Supabase project.
B. Run the full existing SQLite test suite unchanged to guard current behavior, then add PostgreSQL-specific integration coverage.
C. Run the same end-to-end workflows against PostgreSQL: setup/login, all role scopes, inventory CRUD, adjustment/transfer/reversal, supplier/invoice/payment flows, audit rollback, idempotent retries.
D. Deploy API with PostgreSQL configured but do not import live data yet.
E. Validate health, HTTPS, CORS, setup flow, image upload, session persistence and APK connectivity.
F. Export/import any required existing SQLite data with reconciliation reports and verified backup.
G. Build APK with the deployed HTTPS API URL and perform phone acceptance testing.
H. Only then consider production cutover. Keep SQLite backup untouched until acceptance is complete.

## Explicit non-goals for this phase

- Do not change authentication to Supabase Auth.
- Do not switch to the Catalyst Data Store adapter.
- Do not use ephemeral local SQLite as the hosted source of truth.
- Do not place service-role credentials in the client.
- Do not deploy real resort data before migration validation.
