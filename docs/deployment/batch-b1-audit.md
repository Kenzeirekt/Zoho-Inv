# Batch B1 — Contract and schema parity audit

Audit date: 2026-12-13  
Branch: `deploy-readiness`  
Status: **In progress — not accepted; adapter must remain unwired.**

## Scope and evidence inspected

Repository files on `deploy-readiness`:

- `apps/api/src/repositories/contract.js`
- `apps/api/src/repositories/index.js`
- `apps/api/src/repositories/sqlite/createSqliteRepositories.js`
- `apps/api/src/repositories/postgres/createPostgresRepositories.js`
- `apps/api/src/database.js`
- PostgreSQL migrations:
  - `20261212192732_initial_stockwise_schema.sql`
  - `20261213120000_add_migration_ledger.sql`
  - `20261213130000_harden_subcategory_uniqueness.sql`
- Relevant auth, inventory, and purchasing service code.
- Live Supabase table/column/foreign-key/RLS metadata for project `ughsvdwnaxusnrkcgqne`.

The contract declares 11 namespaces and 56 required methods. The PostgreSQL adapter returns all 11 namespaces and its source contains the declared method implementations. This is a structural inspection only; it does not prove runtime or behavioural parity.

## Findings

### B1-01 — PostgreSQL adapter is not selectable by the application

**Status: Confirmed blocker**

`apps/api/src/repositories/index.js` imports only the SQLite and Catalyst adapters. Its adapter selection rejects PostgreSQL. The lazy repository proxy also documents only SQLite/Catalyst.

This is intentional for now. Do not wire PostgreSQL until B1–B3 acceptance.

### B1-02 — Deterministic ordering differs from SQLite insertion ordering

**Status: Confirmed compatibility difference; decision/test required**

SQLite uses `rowid` as a tie-breaker or relies on insertion order in several lists. PostgreSQL substitutes an ID or name ordering, or a timestamp/name ordering. Examples:

| Repository method | SQLite ordering | PostgreSQL ordering |
|---|---|---|
| users.listAll | created_at ASC | created_at ASC, id ASC |
| categories.listSubcategoriesMap | category/subcategory rowid ASC | created_at ASC plus name/id |
| suppliers.list | name COLLATE NOCASE ASC | lower(name) ASC, id ASC |
| inventory.search | created_at DESC, rowid DESC | created_at DESC, id DESC |
| purchaseInvoices.list | invoice_date DESC, created_at DESC, rowid DESC | invoice_date DESC, created_at DESC, id DESC |
| purchaseInvoices.listByItemId / findLatestByItemId | created_at DESC, rowid DESC | created_at DESC, id DESC |
| purchaseInvoices.listLinesByInvoiceId | created_at ASC, rowid ASC | created_at ASC, id ASC |
| purchaseInvoices.listLinesByItemId | created_at DESC, rowid DESC | created_at DESC, id DESC |
| purchaseInvoices.listPaymentsByInvoiceId | payment_date ASC, rowid ASC | payment_date ASC, created_at ASC, id ASC |
| operationJournal.listByStatus | created_at DESC, rowid DESC | created_at DESC, id DESC |
| auditLogs.list | created_at DESC, rowid DESC | created_at DESC, id DESC |

IDs are deterministic tie-breakers, but they do not necessarily preserve insertion order. Timestamp precision and concurrent inserts can make ties possible. Decide whether exact insertion order is an API requirement; if it is, add an explicit sequence/ordering column rather than assuming IDs encode insertion order.

### B1-03 — PostgreSQL enforces stricter username/email uniqueness

**Status: Confirmed intentional schema difference; compatibility decision required**

SQLite migration v5 uses ordinary UNIQUE constraints on username and email, which are case-sensitive under the default collation. PostgreSQL adds unique indexes on `lower(username)` and `lower(email)`.

Consequently, PostgreSQL rejects case-only variants that the existing SQLite schema may accept. This is likely a useful security/identity rule, but it is not strict parity. Decide whether to normalize/enforce case-insensitive uniqueness in SQLite too, or document PostgreSQL as the canonical stricter rule and ensure API validation is consistent.

### B1-04 — Boolean representation differs

**Status: Partially mitigated; test required**

SQLite stores `users.is_active` and `suppliers.is_active` as integer 0/1. PostgreSQL uses boolean columns. Auth's `sanitizeUser` converts `is_active` with `Boolean(...)`, so that path supports both. However, repository methods return raw user rows and PostgreSQL returns booleans where SQLite returns integers. Audit all consumers and normalize at the repository boundary or prove no caller depends on numeric values.

### B1-05 — Timestamp and date representations differ

**Status: Confirmed schema difference; test required**

SQLite stores timestamps/date values as TEXT (often `datetime('now')`); PostgreSQL uses `timestamptz` for timestamps and `date` for invoice/payment dates. The pg driver commonly returns timestamp values as JavaScript Date objects, whereas SQLite returns strings. The adapter currently returns several timestamp fields directly from pg rows.

Verify API JSON output, comparisons, expiry handling, sorting, and round-trip updates. In particular, test:
- `users.findById` and session lookups;
- session expiry deletion and auth expiry checks;
- inventory entered/created/updated timestamps;
- invoice/payment dates and timestamps;
- movement, journal, and audit timestamps.

If the API contract expects ISO strings, normalize consistently in repository row mappers.

### B1-06 — Search semantics differ

**Status: Confirmed SQL difference; test required**

SQLite uses `LIKE`; PostgreSQL uses `ILIKE`. Both adapters escape wildcard characters, but case-folding and Unicode behaviour can differ between SQLite's default LIKE behaviour and PostgreSQL's collation/ILIKE behaviour. Search inputs containing mixed case, non-ASCII text, percent, underscore, and backslash need parity tests.

### B1-07 — Migration ledger has RLS disabled in live Supabase

**Status: Security advisory; user decision required**

Live Supabase metadata reports RLS enabled on the 13 application tables but disabled on `public.app_schema_migrations`. Supabase returned a critical RLS-disabled advisory for that table.

The ledger migration revoked all privileges from `anon` and `authenticated`, but the table still has RLS disabled. Do not silently dismiss the advisory or automatically enable RLS. Decide whether to enable RLS without client policies (the server-side migration/administrative path must still be validated) or define an appropriate access policy. No schema change was made during this audit.

### B1-08 — Repository method behaviour still needs runtime verification

**Status: Open; move into B2 tests**

Structural review is not enough for these cases:

- Transaction rollback, failed COMMIT/ROLLBACK, connection release, nested transactions, and AsyncLocalStorage isolation.
- Atomicity across inventory updates and stock movements.
- Concurrent inventory updates with `expectedVersion`/`expectedQuantity`.
- Concurrent idempotency acquisition and retry after failed state.
- Case-insensitive subcategory creation under concurrent requests.
- Invoice line/payment replacement rollback behaviour.
- Exact return shapes and null handling for every repository method.
- Database constraint errors and their translation to application errors.
- Search escaping, timestamp conversion, and list ordering.

### B1-09 — PostgreSQL schema is a baseline, not a replay of SQLite migration history

**Status: Confirmed; documentation must remain explicit**

The PostgreSQL ledger records a single baseline version for the initial PostgreSQL schema, followed by PostgreSQL-specific migrations. It does not claim that SQLite migrations 1–5 were individually replayed. Preserve this distinction in future migration tooling and deployment checks.

## Preliminary schema comparison

The PostgreSQL baseline includes the 13 application tables represented by the current normalized SQLite schema after migrations 1–5:

- users, sessions, categories, subcategories
- inventory_items, suppliers, stock_movements
- purchase_invoices, purchase_invoice_lines, payments
- idempotency_keys, operation_journal, audit_logs

The main field/type differences identified so far are the boolean and timestamp/date representations above. PostgreSQL has corresponding core primary keys, foreign keys, status/quantity checks, and indexes in the migration source. This is not yet a complete constraint/index parity sign-off; all constraints, delete/update actions, and index definitions still need a dedicated checklist and live verification.

## B1 acceptance checklist

- [x] All 11 namespaces are returned by the PostgreSQL adapter.
- [x] Contract file inspected; required methods are structurally represented.
- [x] Live Supabase table/column/FK/RLS metadata inspected.
- [x] Current SQLite migrations 1–5 inspected.
- [ ] Complete method-by-method input/return/null/error comparison.
- [ ] Complete constraint, foreign-key action, trigger, and index comparison.
- [ ] Decide and document insertion-order compatibility.
- [ ] Decide and document case-insensitive username/email uniqueness.
- [ ] Verify boolean/timestamp/date API representations.
- [ ] Verify search semantics for wildcard and Unicode cases.
- [ ] Resolve migration-ledger RLS advisory with explicit approval.
- [ ] Produce final B1 acceptance review before starting B2.

## Current decision

**Do not wire the PostgreSQL adapter.** B1 remains open. No application code or live database schema was changed by this audit. Next, finish the method-by-method and constraint/index comparisons, then resolve the compatibility decisions before moving to B2.
