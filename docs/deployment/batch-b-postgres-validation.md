# Batch B — PostgreSQL validation and adapter readiness

Status: Planned. No application adapter switch or production deployment is authorized by this plan.

Branch: `deploy-readiness`

## Objective

Prove that the new PostgreSQL repository adapter matches the existing SQLite repository contract and preserves Stockwise's data-integrity, transaction, concurrency, and authorization behaviour before enabling it in the application.

The existing GitHub Actions workflow passing is not sufficient evidence for PostgreSQL: it currently exercises the SQLite-backed API tests and build pipeline, not the PostgreSQL adapter against Supabase.

## Guardrails

- Keep all work on `deploy-readiness`; do not merge to `main`.
- Do not switch the live application to PostgreSQL until the PostgreSQL-specific suite passes.
- Use the existing Express bearer-session authentication. Do not introduce Supabase Auth.
- Never expose the Supabase service-role key or database password to frontend, Android, logs, commits, or chat.
- Use isolated test records with unique test identifiers. Never truncate tables or run broad destructive cleanup against the project.
- Do not import resort data or deploy the public app as part of this batch.
- Keep SQLite as the default adapter until the final wiring gate is explicitly met.

## B1 — Contract and schema parity audit

1. Compare every method in `apps/api/src/repositories/contract.js` against both SQLite and PostgreSQL implementations.
2. Compare PostgreSQL table columns, types, defaults, constraints, indexes, foreign keys, and triggers against:
   - the current SQLite schema after all five SQLite migrations;
   - the PostgreSQL baseline and subsequent PostgreSQL migrations.
3. Verify every repository method's input shape, return shape, null behaviour, ordering, and error semantics.
4. Resolve compatibility differences, including PostgreSQL booleans versus SQLite integer flags and timestamp/JSON representations.
5. Review transaction boundaries in service code and identify every operation that must be atomic across repositories.
6. Record any intentional differences and their API-level implications.

Acceptance:
- A method-by-method contract checklist is complete.
- Every schema difference is either fixed or documented with a reason.
- No repository namespace or contract method is missing.

## B2 — PostgreSQL integration test harness

1. Add a separate PostgreSQL test suite; do not replace or weaken the existing SQLite suite.
2. Configure it to run only when a dedicated test database URL/secret is provided.
3. Use unique test IDs and names for every test run. Avoid fixed production-like usernames, invoice numbers, or item IDs.
4. Ensure test cleanup deletes only records created by that test run, in foreign-key-safe order. Cleanup must run in a finally/teardown path.
5. Add a non-destructive preflight that confirms the target database/project and required schema version before tests run.
6. Add CI wiring that skips PostgreSQL tests safely when secrets are absent and runs them when repository secrets are configured.

Required coverage:
- All 11 repository namespaces and their contract methods.
- Transaction commit, rollback, rollback failure handling, and nested transaction behaviour.
- Inventory optimistic version checks and concurrent quantity updates.
- Stock movement and inventory mutation atomicity.
- Concurrent idempotency acquisition, completion, failure, and retry/reacquisition.
- Concurrent case-insensitive subcategory creation.
- User uniqueness, session creation/expiry/deletion, and active/inactive behaviour.
- Supplier search escaping, uniqueness, updates, and inactive filtering.
- Invoice, invoice-line, payment, and reconciliation operations.
- Operation journal state transitions.
- Audit log recording, append-only enforcement, and rollback when audit recording fails.
- Foreign-key and constraint behaviour.

Acceptance:
- The PostgreSQL-specific suite runs against the intended Supabase project using a server-side secret.
- Test results show all required cases passing.
- The test run leaves no test records behind.
- Existing SQLite tests continue to pass unchanged.

## B3 — Adapter hardening

Fix issues discovered by B1/B2. Particular review targets:

- Transaction rollback and connection release behaviour when BEGIN, callback, COMMIT, or ROLLBACK fails.
- Nested transaction semantics and AsyncLocalStorage context isolation.
- Atomic inventory quantity/status updates under concurrent requests.
- Exact SQLite/PostgreSQL return-value parity for user and invoice methods.
- Idempotency state transitions under concurrent requests and expired records.
- JSON parsing/serialization edge cases.
- Search escaping and case-insensitive uniqueness.
- Correct handling of missing records and constraint errors.

Acceptance:
- Each fix has a regression test.
- No known data-integrity issue remains open.

## B4 — Application adapter wiring (gated)

Only after B1–B3 acceptance:

1. Add PostgreSQL selection to `apps/api/src/repositories/index.js`.
2. Create and configure the `pg.Pool` from server-only environment variables.
3. Validate required environment configuration at startup without printing secret values.
4. Add a readiness check that verifies database connectivity and the required PostgreSQL schema version.
5. Ensure the existing API health endpoint distinguishes process liveness from database readiness.
6. Add graceful shutdown that stops accepting requests, closes the pool, and closes any active resources safely.
7. Keep SQLite as the default when no explicit PostgreSQL adapter is selected.
8. Add a startup/API integration test proving that the app can boot and authenticate against PostgreSQL.

Acceptance:
- PostgreSQL can be selected explicitly through server environment configuration.
- SQLite remains the default and its existing test suite remains green.
- Missing or invalid PostgreSQL configuration fails clearly and safely.
- No secrets appear in logs or client bundles.

## B5 — Verification and handoff

1. Run the complete existing SQLite test suite.
2. Run the PostgreSQL integration suite against Supabase.
3. Run API startup/readiness/authentication tests with PostgreSQL selected.
4. Run frontend build and Android debug APK build to detect regressions.
5. Inspect the latest GitHub Actions jobs and logs; report exactly which tests ran against which database.
6. Update the deployment plan with verified results and remaining risks.

Acceptance:
- All required checks pass, with PostgreSQL-specific evidence clearly distinguished from SQLite CI evidence.
- No production data has been imported.
- No public deployment or main-branch merge has occurred.

## Explicitly deferred to later batches

- Supabase Storage replacement/deletion lifecycle, signed-URL expiry behaviour, and end-to-end image tests.
- SQLite export/import tooling, checksums, dry-run reconciliation, backup, and rollback procedure.
- Render/Vercel deployment, environment setup, CORS/HTTPS validation, and phone acceptance testing.
- Shared/distributed rate limiting for multiple API instances.
- Production cutover and any import of resort data.

## Recommended execution order

B1 → B2 → B3 → acceptance review → B4 → B5.

Do not skip the acceptance review between B3 and B4. If PostgreSQL integration tests cannot be run safely against the configured project, keep the adapter unwired and report the blocker rather than substituting SQLite test results.
