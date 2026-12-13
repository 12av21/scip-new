# SCIP Phase 10 — Integration, Security & Production Readiness Report

**Final Status:** `FUNCTIONAL WITH LIMITATIONS`  
**Follow-Up:** See [`docs/PHASE_11_ENVIRONMENT_REPORT.md`](./PHASE_11_ENVIRONMENT_REPORT.md) for live process startup (`:3001` & Vite proxy `:5173`), disk upload persistence, graceful `SIGTERM` shutdown, and full container environment inspection.

**Assessment Basis:** All claims below are backed strictly by commands executed in this container environment (`Node.js v22.23.5`, `npm 10.9.9`, Android Gradle Plugin `9.1.1` / Kotlin `2.2.21`). Unverified external runtimes (live Android emulator/ADB network loop, live PostgreSQL server, and headless browser visual automation) are explicitly marked as **NOT VERIFIED**.

---

## 1. Android Integration Results

| Area | Status | Notes |
| :--- | :--- | :--- |
| Native HTTP Sync Client (`ScipSyncClient.kt`) | **Implemented & Compiled** | Zero-dependency `HttpURLConnection` + `kotlinx.serialization` client supporting `/sync/schema-version`, `/auth/login`, `/auth/register`, `/auth/logout`, `/uploads` (multipart), `/sync/push`, and `/sync/pull`. |
| Transport Security (`network_security_config.xml`) | **Implemented & Compiled** | Enforces HTTPS for all remote hosts; allows cleartext HTTP strictly for local emulator/loopback (`10.0.2.2`, `127.0.0.1`, `localhost`). |
| Backup Hardening (`AndroidManifest.xml`) | **Implemented & Compiled** | Set `android:allowBackup="false"` to prevent unencrypted backup extraction of local Room records. |
| Stable Record IDs (`ScipRepository.kt`) | **Fixed & Compiled** | Replaced `REP-2026-${size + 1}` (which collided after deletions and with Web IDs) with UUID-based `REP-MOB-XXXXXXXX` identifiers. |
| ViewModel Sync Lifecycle (`ScipViewModel.kt`) | **Implemented & Compiled** | In-memory Bearer token storage (never persisted to disk), offline withdrawal queue, exponential-backoff retries on transient 5xx/IO errors, cursor tracking, and automatic token clearing on HTTP `401`. |
| CSV Export Hardening (`ScipRepository.kt`) | **Fixed & Compiled** | Neutralizes leading spreadsheet formula characters (`=`, `+`, `-`, `@`, `\t`) and escapes quotes/newlines. |
| Live Android Emulator / Physical Device Run | **NOT VERIFIED** | No Android Emulator / ADB device runtime is available in this container environment. |

---

## 2. Web Integration Results

- **Backend Typecheck (`tsc --noEmit`)**: Passed (0 errors).
- **Backend Build (`tsc -p tsconfig.json`)**: Passed (0 errors).
- **Frontend Typecheck (`tsc --noEmit`)**: Passed (0 errors).
- **Frontend Production Build (`tsc -b && vite build`)**: Passed (1,617 modules transformed; `dist/assets/index-Bzx1cS65.js` 727.61 kB, `dist/assets/index-BL4_g1b6.css` 25.30 kB).
- **Environment Alignment**: `SCIP_UPLOAD_DIR` is now honored in `web/backend/src/app.ts`; graceful `SIGTERM`/`SIGINT` shutdown added in `web/backend/src/index.ts`.
- **Health Endpoint**: `GET /api/v1/health` now reports `schemaVersion: 2`, storage mode, and live report/incident counts.
- **Interactive Browser E2E (Desktop/Tablet/Mobile viewports)**: **NOT VERIFIED** (no headless browser runner installed in this container).

---

## 3. Real Synchronization Results (Sync v1 Contract)

Verified end-to-end at the HTTP + SQLite persistence layer against a live Express server bound to `127.0.0.1`:

- **Schema & Capabilities (`GET /api/v1/sync/schema-version`)**: Returns `contractVersion: "v1.0.0"`, `roomSchemaVersion: 1`, `serverSchemaVersion: 2`, and `capabilities: ["idempotency_keys", "conflict_detection", "withdrawal_tombstones", "evidence_upload_refs"]`.
- **Android → Backend → Web**: Mobile client uploads a genuine PNG via `POST /api/v1/uploads`, pushes `REP-MOB-1001` via `POST /api/v1/sync/push` with `idempotencyKey`, and Web `GET /api/v1/reports/REP-MOB-1001` and `GET /api/v1/public/track/REP-MOB-1001` serve the exact persisted report (without PII on the public route).
- **Idempotency Replay**: Re-sending the same `idempotencyKey` returns `replayed: true` and creates **0** duplicate records.
- **Conflict Detection (`server-authoritative-updatedAt`)**: Pushing a record with `clientUpdatedAt` older than server `updatedAt` preserves the server record and returns `{ id, reason: "server_newer", serverUpdatedAt, clientUpdatedAt, serverStatus }` in `conflicts[]`.
- **Ownership Preservation**: Admin sync push updates preserve the original citizen's `citizenId`, `citizenName`, and `citizenEmail`.
- **Unauthorized Overwrite & Withdrawal Rejection**: Cross-citizen push/withdrawal returns explicit `rejected[]` entries (`forbidden_ownership`, `forbidden_withdrawal`) and writes `RBAC_ACCESS_DENIED` to `audit_logs`.
- **Withdrawal Tombstones**: Deleting a report via `DELETE /api/v1/reports/:id` (or `withdrawnIds[]` in `push`) records a tombstone in `deleted_records`; incremental `GET /api/v1/sync/pull?deviceId=...&since=<cursor>` returns `deletedReportIds` scoped strictly to owner/role.
- **Cursor Validation**: Malformed `since` timestamps return HTTP `400`.
- **Data Source Telemetry**: Sync push activates `SRC-ANDROID` and increments `record_count` and `last_sync_at`.
- **Live Emulator ↔ Backend Round-Trip**: **NOT VERIFIED** (no emulator attached; requires running `http://10.0.2.2:3001` from a local emulator or physical device).

---

## 4. Database Compatibility & Production Readiness

Verified against a file-backed SQLite database in an isolated temporary directory:

- **WAL Mode & Concurrency**: `PRAGMA journal_mode = WAL`, `PRAGMA synchronous = NORMAL`, `PRAGMA busy_timeout = 5000`. Five parallel HTTP `POST /api/v1/reports` requests completed with `201` and 5 unique monotonic IDs.
- **Foreign Keys & Constraints**: `PRAGMA foreign_keys = ON`; `PRAGMA foreign_key_check` returned `0` violations. Added `CHECK` constraints (`users.role`, `users.status`, `users.preferred_language`) and foreign keys on `incidents`, `reports`, `inspections`, `notifications`, and `sync_checkpoints`.
- **Schema Migrations**: Added `schema_migrations` table (currently at version `2`: `phase10_sync_idempotency_tombstones_token_revocation`).
- **Indexes**: Added 15 query-pattern indexes across `reports`, `incidents`, `inspections`, `notifications`, `audit_logs`, `deleted_records`, and `revoked_tokens`.
- **Transactions & Rollback**: Added `withTransaction` (`BEGIN IMMEDIATE` / `COMMIT` / `ROLLBACK`) around report creation, incident review cascades, and sync push batches. Verified simulated exception rolls back cleanly with 0 partial writes.
- **Monotonic ID Sequences**: Added `id_sequences` table so withdrawing the latest report never reuses its reference ID.
- **Audit Log Immutability**: Enforced at DB level via `BEFORE UPDATE` and `BEFORE DELETE` triggers (`trg_audit_logs_no_update`, `trg_audit_logs_no_delete`). Verified direct SQL `UPDATE`/`DELETE` throws `audit_logs are append-only and immutable`.
- **Backup & Restore**: Added `backupTo(path)` using online `VACUUM INTO ?`. Verified restored copy matches exact row counts across all 14 tables with 0 FK violations.

---

## 5. PostgreSQL Test Results

- **Schema Parity (`web/backend/src/db/postgresSchema.sql`)**: Updated to v2 parity with `DOUBLE PRECISION` coordinates, `BIGINT` token timestamps, all 15 indexes, `revoked_tokens`, `sync_idempotency`, `deleted_records`, `id_sequences`, `schema_migrations`, and PL/pgSQL append-only triggers for `audit_logs`.
- **Non-Destructive Migration Exporter (`web/backend/src/db/exportPostgresMigration.ts`, `npm --prefix web/backend run db:export-pg`)**: Tested against a temporary backup copy; opens SQLite read-only, runs `PRAGMA foreign_key_check` (0 violations), outputs a transactional idempotent SQL dump (`BEGIN; ... ON CONFLICT DO NOTHING; ... COMMIT;`) plus a `.manifest.json` containing SHA-256 checksum and exact per-table row counts.
- **Live PostgreSQL Execution**: **NOT VERIFIED** — neither `psql` nor `postgres` is installed in this execution container. PostgreSQL must NOT be marked operational until applied to and tested against a real PostgreSQL 15+ instance.

---

## 6. Security Findings & Fixes

| Area | Severity | File | Remediation | Verification |
| :--- | :--- | :--- | :--- | :--- |
| Cross-department inspection verification bypass | High | `web/backend/src/routes/operationsRoutes.ts` | Enforce fail-closed `scopeIncidentsForActor` check + `RBAC_ACCESS_DENIED` audit log on `PATCH /operations/inspections/:id/verify`. | Tested (`roadsDeptToken` → `403`, `waterDeptToken` → `200`). |
| Unscoped field officer inspection creation | Medium | `web/backend/src/routes/operationsRoutes.ts` | Verify incident is within officer scope on `POST /operations/inspections` and use collision-resistant IDs. | Tested in integration suite. |
| Fail-open `dept_officer` review & cross-dept reassignment | Medium | `web/backend/src/routes/operationsRoutes.ts` | Fail closed when `departmentId` is null, block `dept_officer` reassigning to another department, and validate `assignedOfficerId` is an active officer/desk officer. | Tested (`403` on cross-dept reassignment). |
| Spreadsheet formula injection in CSV export | Medium | `web/backend/src/security/auth.ts`, `operationsRoutes.ts`, `ScipRepository.kt` | Prefix cells starting with `=`, `+`, `-`, `@`, `\t` with `'` and apply RFC 4180 quoting. | Tested (`=HYPERLINK(...)` and `+Sector 5` neutralized). |
| Arbitrary image URL injection | High | `security/auth.ts`, `citizenAndReportRoutes.ts`, `operationsRoutes.ts`, `adminAndSyncRoutes.ts` | Strictly validate `images[]` / `evidencePhotos[]` against `/uploads/<uuid>.(jpg|jpeg|png|webp)`. | Tested (`javascript:alert(1)` → `400`). |
| Active session replay after logout / password reset | High | `security/auth.ts`, `authRoutes.ts`, `adminAndSyncRoutes.ts`, `database.ts` | Persist revoked token nonces in `revoked_tokens` on logout; set `token_not_before_ms` on password/role/status change. | Tested (old token → `401` immediately). |
| Multi-byte UTF-8 `timingSafeEqual` length crash | Medium | `security/auth.ts`, `authRoutes.ts` | Compare UTF-8 `Buffer.length` instead of JS string `.length` before `crypto.timingSafeEqual`. | Tested (`éééééééé` vs `abcd1234` → `401`). |
| Admin self-lockout / last-admin demotion | Medium | `adminAndSyncRoutes.ts` | Block self-suspension and demotion/suspension of the last active admin; enforce `dept_officer` department requirement on `PATCH /admin/users/:id`. | Tested (`400`). |
| Ownership hijack on admin sync push | Medium | `adminAndSyncRoutes.ts` | Preserve existing report's `citizenId`, `citizenName`, and `citizenEmail` when an admin syncs an existing record. | Tested. |
| Audit log tampering risk | Medium | `database.ts`, `postgresSchema.sql` | Added DB-level `BEFORE UPDATE` and `BEFORE DELETE` immutability triggers on `audit_logs`. | Tested (`UPDATE`/`DELETE` aborted). |
| Android cleartext / backup exposure | Low | `AndroidManifest.xml`, `network_security_config.xml` | Disabled `allowBackup` and restricted cleartext HTTP to loopback/emulator hosts only. | Compiled into debug APK. |

- **Dependency Audits**: `npm --prefix web/backend audit` → **0 vulnerabilities** (118 packages). `npm --prefix web/frontend audit` → **0 vulnerabilities** (164 packages).
- **Static DOM/Storage Scan**: Zero occurrences of `dangerouslySetInnerHTML`, `innerHTML`, `outerHTML`, `document.write`, `localStorage`, `sessionStorage`, `eval(`, `new Function`, or `javascript:` across `web/frontend/src` and `web/backend/src`.

---

## 7. AI Engine Test Results

All seven engines were exercised with controlled labelled fixtures in `web/backend/tests/phase10.test.ts`:

- **TF-IDF Classifier (`classifier.ts`, `tfidf.ts`, `preprocessor.ts`)**: Achieved `>= 7/8` accuracy across all 8 civic categories including English + Hinglish terms (`paani`, `nala`, `kachra`, `bijli`).
- **Entity Extraction**: Extracted infrastructure/location tokens from structured civic text.
- **Duplicate Detector**: Near-duplicate close report scored `>= 0.45`; distant unrelated report scored `< 0.35` (no false positive).
- **5-Factor Risk Scorer**: Confirmed `locationSource: 'unverified'` / `preset` produces the **exact same** risk score and priority tier as GPS-verified observations (missing GPS never downgrades emergency priority).
- **DBSCAN Clustering (`incidentClustering.ts`)**: Verified active clusters only merge same-category or explicitly configured related civic domains (`Water & Drainage` ↔ `Roads & Traffic`, `Power & Lighting` ↔ `Parks & Environment`), and distant reports never cluster (`0` clusters). *(Note: `docs/AI_ARCHITECTURE.md` briefly described clustering as same-category only; actual implementation intentionally allows these two related domain pairs for flooded roads and tree-on-wire incidents.)*
- **India Civic Intelligence Engine**: Verified 6-digit Indian PIN validation (`110001` valid; `011001` and `11001` rejected), applicable government schemes, and `escalationPath`.
- **Decision Support Agent**: Verified `isLocalFallback: true`, explicit `"not Gemini"` disclaimer, and strict department isolation (Water `dept_officer` receives zero mentions of out-of-department `INC-2026-002`).

---

## 8. Executed Commands & Exact Test Counts

| Command | Exit Code | Result |
| :--- | :---: | :--- |
| `npm --prefix web/backend audit --audit-level=moderate --json` | 0 | 0 vulnerabilities (118 packages) |
| `npm --prefix web/frontend audit --audit-level=moderate --json` | 0 | 0 vulnerabilities (164 packages) |
| `npm --prefix web/backend run typecheck && npm --prefix web/backend run build` | 0 | Clean compile (`dist/` generated) |
| `npm --prefix web/frontend run typecheck && npm --prefix web/frontend run build` | 0 | Clean Vite production build (`dist/` generated) |
| `npm --prefix web/backend test` | 0 | **11 / 11 tests passed** across **2 suites** (`scip.test.ts`: 7/7, `phase10.test.ts`: 4/4), 0 failed, 0 skipped |
| `compile_applet` (Gradle debug APK) | 0 | Build succeeded |

---

## 9. Build Results

- **Android Debug APK**: Built successfully with zero Kotlin/KSP errors.
- **Web Backend (`web/backend/dist`)**: Built successfully via TypeScript `5.7.3`.
- **Web Frontend (`web/frontend/dist`)**: Built successfully via Vite `6.4.6` (note: single main JS chunk is 727.61 kB minified / 181.70 kB gzipped; code-splitting with `React.lazy` is recommended for future optimization).

---

## 10. Remaining Limitations

1. **No Live Android Emulator Run**: `ScipSyncClient.kt` is implemented and compiled, and `/api/v1/sync/*` passes full HTTP contract tests, but a live Android emulator/device network sync session must be verified on a workstation with an emulator or physical device connected to the backend.
2. **No Live PostgreSQL Runtime Verification**: `postgresSchema.sql` and `exportPostgresMigration.ts` are updated and tested against SQLite copies, but no PostgreSQL server daemon exists in this container.
3. **No Automated Browser UI Test Run**: Headless browser E2E checks across desktop, tablet, and mobile viewports were not executed in this container.
4. **Deterministic AI Narrative Fallback**: Without `GEMINI_API_KEY` and external LLM narrative wiring, `DecisionSupportAgent` runs real permission-checked tool queries and labels its synthesis as a deterministic local fallback.
5. **Single-Node Rate Limiter**: `createRateLimiter` uses an in-memory `Map` (sufficient for single-node deployments; multi-replica production deployments should move rate-limiting state to Redis).

---

## 11. Deployment Readiness

- **Single-Node Staging / Pilot (SQLite WAL)**: **Ready** once `SCIP_TOKEN_SECRET`, `SCIP_ADMIN_PASSCODE`, and `CORS_ORIGIN` are configured via environment secrets and TLS termination is placed in front of Express.
- **Multi-Node Production (PostgreSQL)**: **Blocked pending external PostgreSQL verification** (run `psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f web/backend/src/db/postgresSchema.sql`, run a runtime `pg` adapter migration, and validate exported data checksums from `npm --prefix web/backend run db:export-pg`).
- **Deployment Action Taken**: None (as instructed, no commits, pushes, or deployments were performed).
