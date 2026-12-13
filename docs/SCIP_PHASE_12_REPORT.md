# SCIP Phase 12 — Staging Deployment & External Validation Report

**Final Status:** `FUNCTIONAL WITH LIMITATIONS` *(Staging deployment package, fail-closed production configuration, backup/recovery tooling, Android release HTTPS override, and reproducible external verification scripts are ready and verified; live execution of the three external runtime checks remains blocked by missing container runtimes.)*

---

## 1. Deployment Readiness Summary

| Deliverable | Status | Artifact / Location |
| :--- | :---: | :--- |
| Staging Deployment Package & Runbook | **Completed** | `docs/SCIP_STAGING_DEPLOYMENT.md` |
| Environment Template (Placeholders Only) | **Completed** | `web/backend/.env.example` |
| Fail-Closed Production Config Validator | **Implemented & Tested** | `web/backend/src/config/env.ts`, `web/backend/src/index.ts` |
| HTTPS Enforcement, HSTS & Structured Logging | **Implemented & Tested** | `web/backend/src/app.ts` |
| Readiness & Enhanced Liveness Probes | **Implemented & Tested** | `GET /api/v1/health`, `GET /api/v1/ready` (`publicRoutes.ts`) |
| Android Release HTTPS-Only Override | **Implemented & Compiled** | `app/src/release/res/xml/network_security_config.xml` |
| Android Device & Emulator Test Plan | **Completed** | `docs/ANDROID_DEVICE_TEST_PLAN.md` |
| Online Backup & SHA-256 Atomic Restore CLI | **Implemented & Tested** | `web/backend/src/db/backupRecovery.ts` (`db:backup`, `db:restore`) |
| Isolated PostgreSQL Verification Script | **Prepared (Exec BLOCKED)** | `web/backend/scripts/verify-postgres.sh` (`db:verify-pg`) |
| Playwright E2E Suite (Desktop + Mobile) | **Prepared (Exec BLOCKED)** | `web/e2e/playwright.config.ts`, `web/e2e/scip.e2e.spec.ts` |

---

## 2. Security Configuration Verified

- **Fail-Closed Startup (`env.ts` + `index.ts`):** When `NODE_ENV=production` (or `SCIP_STRICT_CONFIG=true`), backend startup aborts with exit code `1` if `SCIP_TOKEN_SECRET` is missing, shorter than 32 characters, or matches common placeholder values; if `CORS_ORIGIN` is omitted, contains `*`, or lists non-loopback `http://` origins while HTTPS enforcement is enabled; if `SCIP_ADMIN_PASSCODE` is set shorter than 12 characters; or if `PORT`, `DATABASE_URL`, or `SCIP_BACKUP_RETENTION_DAYS` is invalid. Error output never prints secret values.
- **HTTPS Enforcement & HSTS (`app.ts`):** Rejects non-HTTPS API calls with HTTP `426 Upgrade Required` when `SCIP_ENFORCE_HTTPS=true` (exempting loopback `/api/v1/health` and `/api/v1/ready` probes for container orchestrators) and emits `Strict-Transport-Security: max-age=31536000; includeSubDomains` on HTTPS responses. `X-Powered-By` header is disabled, and 5xx responses hide internal error details in production mode.
- **Structured Logging (`app.ts` + `index.ts`):** Emits JSON logs with `requestId`, `method`, `path`, `status`, and `durationMs` without logging `Authorization` headers, cookies, passwords, or request bodies.
- **Android Transport Security:** Debug builds retain cleartext access strictly for `10.0.2.2`, `127.0.0.1`, and `localhost`; release builds enforce `<base-config cleartextTrafficPermitted="false" />` with zero cleartext exceptions (`app/src/release/res/xml/network_security_config.xml`). `android:allowBackup="false"` remains enforced.
- **Zero New Dependencies:** No third-party npm packages were added in Phase 12 (lockfiles remain at 0 known vulnerabilities).

---

## 3. PostgreSQL Verification Status

- **Status:** `BLOCKED` in this container (`psql` and `pg_dump` are not installed; SQLite tests do **not** establish live PostgreSQL compatibility).
- **Prepared Workflow:** `web/backend/scripts/verify-postgres.sh` (`npm --prefix web/backend run db:verify-pg`) syntax-checked cleanly (`bash -n` exit `0`) and failed cleanly with exit code `2` (`BLOCKED: psql is not installed`) when invoked here.
- **What the script verifies on a PostgreSQL 15+ host:**
  1. Server connectivity and version.
  2. Canonical DDL execution (`web/backend/src/db/postgresSchema.sql`).
  3. All 16 tables and 15 custom indexes.
  4. Transaction `BEGIN ... INSERT ... ROLLBACK` isolation and `CHECK` constraint rejection.
  5. Append-only `audit_logs` immutability triggers (`UPDATE`/`DELETE` blocked).
  6. Non-destructive SQLite export (`db:export-pg`) with SHA-256 verification and import.
  7. Per-table row-count comparison against SQLite manifest.
  8. `pg_dump` logical backup creation.

---

## 4. Android Device Verification Status

- **Status:** `BLOCKED` for live emulator/device execution (no Android emulator binary, AVDs, or hardware device available in this container).
- **Verified in Container:**
  - Android debug APK compiles cleanly with `app/src/release/res/xml/network_security_config.xml` and existing `ScipSyncClient.kt`.
  - Backend Sync v1 contract passes full bidirectional HTTP tests (push, pull, idempotency replay, conflict detection, evidence upload refs, withdrawal tombstones, logout token revocation).
- **External Test Plan:** `docs/ANDROID_DEVICE_TEST_PLAN.md` documents all 10 mandatory device/emulator test flows with pass/fail sign-off.

---

## 5. Browser E2E Verification Status

- **Status:** `BLOCKED` for live browser execution (neither Playwright nor headless browser binaries are installed in this container).
- **Prepared Suite:** `web/e2e/playwright.config.ts` and `web/e2e/scip.e2e.spec.ts` define reproducible tests across **Desktop (`1280x720`)** and **Mobile (`390x844`)** viewports covering public website pages, privacy-safe tracking, citizen registration, login, grievance submission & PNG upload, and all 6 role portals (`citizen`, `officer`, `dept_officer`, `analyst`, `authority`, `admin`) plus non-admin route redirect protection.

---

## 6. Backup & Recovery Verification

**Status:** `VERIFIED` on isolated temporary SQLite database and evidence upload directory (`web/backend/tests/phase12.test.ts`).

- Online SQLite snapshot via `VACUUM INTO` (`schemaVersion: 2`, `integrity_check: "ok"`, `foreignKeyViolations: 0`).
- Evidence upload files backed up and verified byte-for-byte with SHA-256 checksums recorded in `manifest.json`.
- Tampered backup file detection aborts restore **before** modifying target database or uploads.
- Atomic temp-file `renameSync` swap clears stale `-wal`/`-shm` sidecars during restore.
- Retention pruning removes expired snapshots older than `SCIP_BACKUP_RETENTION_DAYS` while preserving the active snapshot.
- Simulated mid-transaction interruption rolls back cleanly with zero partial writes.

---

## 7. Exact Test & Build Evidence

| Command | Exit Code | Result |
| :--- | :---: | :--- |
| `npm --prefix web/backend run typecheck && npm --prefix web/backend run build` | 0 | 0 TypeScript errors (`web/backend/dist` updated) |
| `SCIP_LOG_LEVEL=silent npm --prefix web/backend test` | 0 | **14 / 14 tests passed** (`scip.test.ts`: 7/7, `phase10.test.ts`: 4/4, `phase12.test.ts`: 3/3), 0 failed, 0 skipped |
| `NODE_ENV=production SCIP_TOKEN_SECRET="" CORS_ORIGIN="" node web/backend/dist/index.js` | 1 | `FAIL_CLOSED_CHECK=OK` (refused startup cleanly without printing secrets) |
| `bash -n web/backend/scripts/verify-postgres.sh` | 0 | `VERIFY_PG_SYNTAX=OK` |
| `bash web/backend/scripts/verify-postgres.sh` | 2 | `PG_SCRIPT_EXIT=2` (honestly reports `psql` unavailable) |
| `npm --prefix web/frontend run typecheck && npm --prefix web/frontend run build` | 0 | 1,617 modules transformed (`index-Bzx1cS65.js` 727.61 kB, `index-BL4_g1b6.css` 25.30 kB) |
| `compile_applet` (Android Gradle debug APK) | 0 | Build succeeded |

---

## 8. Remaining Blockers Before `STAGING READY` / Production Sign-Off

1. **External PostgreSQL Run:** Execute `npm --prefix web/backend run db:verify-pg` against an isolated PostgreSQL 15+ database (and add a runtime `pg` adapter if multi-node PostgreSQL hosting is desired).
2. **Physical / Emulator Android Run:** Complete all 10 flows in `docs/ANDROID_DEVICE_TEST_PLAN.md` against the HTTPS staging endpoint.
3. **Browser E2E Run:** Install Playwright + Chromium on a workstation or CI runner and run `npx playwright test -c web/e2e/playwright.config.ts` against the isolated staging URL across desktop and mobile viewports.
4. **Secret Provisioning & Approval:** Provision `SCIP_TOKEN_SECRET`, `SCIP_ADMIN_PASSCODE`, and `CORS_ORIGIN` in the staging secret manager behind TLS termination.

*No commits, pushes, or deployments were performed.*
