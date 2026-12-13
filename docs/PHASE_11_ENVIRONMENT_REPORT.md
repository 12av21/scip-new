# SCIP Phase 11 — Real Environment Validation Report

**Final Status:** `FUNCTIONAL WITH LIMITATIONS`  
**Live Android Emulator Sync:** `BLOCKED` (no emulator binary / AVDs / hardware device attached in this container)  
**Live PostgreSQL Validation:** `BLOCKED` (`psql`, `postgres`, `pg_ctl`, `initdb`, and `docker` are not installed in this container)  
**Live Browser E2E (Playwright/Chromium):** `BLOCKED` (`playwright`, `chromium`, `google-chrome`, and `firefox` are not installed in this container)  
**Live Backend + Frontend Process Startup, Vite Proxy, Upload Persistence & Sync v1 HTTP Round-Trip:** `VERIFIED`

---

## 1. Environment Inspection

| Component | Status | Observed Version / Path |
| :--- | :---: | :--- |
| Operating System | Present | `Linux 4.19.0-gvisor x86_64` (gVisor sandboxed container) |
| Java (JDK) | Present | `OpenJDK 21.0.13.1` (`Temurin-21.0.13.1+2-LTS`) |
| Gradle | Present | `Gradle 9.3.1` |
| Android SDK (`ANDROID_SDK_ROOT`) | Present | `/opt/android/sdk` (`platforms`: `android-36`, `android-36.1`; `build-tools`: `36.0.0`) |
| Android Emulator Binary | Missing | `/opt/android/sdk/emulator/emulator` not installed |
| Android Virtual Devices (AVDs) | Missing | None (`~/.android/avd` empty/absent) |
| Node.js | Present | `v22.23.5` (includes built-in `node:sqlite`) |
| npm | Present | `10.9.9` |
| SQLite CLI | Present | `/opt/android/sdk/platform-tools/sqlite3` |
| PostgreSQL (`psql`, `postgres`, `pg_ctl`, `initdb`) | Missing | Not installed |
| Docker | Missing | Not installed |
| Browser Automation (`playwright`, `chromium`, `google-chrome`, `firefox`) | Missing | Not installed |

### Required Environment Variables (Presence Only — No Values Logged)

| Variable | State | Notes |
| :--- | :---: | :--- |
| `PORT` | `SET` | Overridden to `3001` during isolated live startup check |
| `NODE_ENV` | `SET` | Set to `production` for compiled backend check |
| `CORS_ORIGIN` | `UNSET` | Defaults to `http://localhost:5173,http://127.0.0.1:5173` |
| `SCIP_DB_PATH` | `UNSET` | Isolated temporary path used during validation |
| `SCIP_UPLOAD_DIR` | `UNSET` | Isolated temporary directory used during validation |
| `DATABASE_URL` | `UNSET` | Required only when connecting to external PostgreSQL |
| `SCIP_TOKEN_SECRET` | `UNSET` | Ephemeral CSPRNG key generated per process if unset; set in production |
| `SCIP_ADMIN_PASSCODE` | `UNSET` | Atomic first-run `/api/v1/auth/bootstrap-admin` claim flow active |
| `GEMINI_API_KEY` | `UNSET` | Decision Support Agent runs deterministic local fallback (`isLocalFallback: true`) |

---

## 2. Live Platform Startup Results

Executed against an isolated temporary SQLite database and temporary upload directory (`os.tmpdir()/scip-p11-live-*`):

- **Production Backend (`node web/backend/dist/index.js` on port `3001`)**:
  - Startup log: `SCIP Web Backend listening on http://localhost:3001 (schema v2)`.
  - `GET http://127.0.0.1:3001/api/v1/health` → `200 OK`, `{ status: "ok", schemaVersion: 2, reportsCount: 14, incidentsCount: 3 }`.
  - Database file created and seeded automatically on disk.
- **Compiled Frontend SPA (served by Express on port `3001`)**:
  - All 9 tested routes returned `200 OK` with `<div id="root"></div>`: `/`, `/about`, `/how-it-works`, `/track`, `/login`, `/register`, `/citizen/dashboard`, `/operations`, `/admin/users`.
  - Compiled JS and CSS asset bundles returned `200 OK`.
- **Vite Dev Server Proxy (`npx vite --port 5173 --host 127.0.0.1 --strictPort`)**:
  - `GET http://127.0.0.1:5173/` → `200 OK`.
  - Proxied `GET http://127.0.0.1:5173/api/v1/health` → `200 OK` (`{ status: "ok" }`).
- **Authentication & Evidence Persistence**:
  - `POST /api/v1/auth/bootstrap-admin` → `201 Created`.
  - `POST /api/v1/auth/register` → `201 Created` (citizen role enforced).
  - `POST /api/v1/uploads` (genuine PNG header bytes) → `201 Created`, written to temp `SCIP_UPLOAD_DIR` (`/uploads/<uuid>.png`), fetched back via `GET /uploads/<uuid>.png` with `200 OK`, `X-Content-Type-Options: nosniff`, and exact byte-for-byte match.
- **Graceful Shutdown**:
  - Sending `SIGTERM` to `node dist/index.js` logged `Received SIGTERM; shutting down SCIP Web Backend gracefully...` and exited cleanly with code `0`.

*(Note on harness teardown: after all assertions and `SIGTERM` passed and printed output, the wrapper shell waited on `npx vite`'s detached child stdio handle until timeout; all live checks had already completed and passed.)*

---

## 3. Android ↔ Web Synchronization Results

| Verification Layer | Status | Details |
| :--- | :---: | :--- |
| Live HTTP Bidirectional Sync v1 (`127.0.0.1:3001`) | **PASSED** | Verified `POST /api/v1/sync/push` (`REP-MOB-LIVE01` with uploaded PNG ref), idempotent retry (`replayed: true`, 0 duplicates), Web `GET /api/v1/reports/REP-MOB-LIVE01`, PII-safe `GET /api/v1/public/track/REP-MOB-LIVE01`, stale `clientUpdatedAt` conflict (`reason: "server_newer"`), Web `PATCH /api/v1/operations/incidents/INC-2026-001/review` (`in_progress`) pulled incrementally via `GET /api/v1/sync/pull?since=<cursor>`, withdrawal tombstone (`deletedReportIds: ["REP-MOB-LIVE01"]`), and token revocation after `POST /api/v1/auth/logout` (`401`). |
| Native Android APK Compilation (`ScipSyncClient.kt`) | **PASSED** | `compile_applet` succeeded with `ScipSyncClient`, `network_security_config.xml`, `REP-MOB-*` IDs, and `ScipViewModel` sync lifecycle. |
| Live Android Emulator / Physical Device Run | **BLOCKED** | No Android emulator binary or AVD exists in this container. Must be executed on a local machine with an emulator (`http://10.0.2.2:3001`) or physical device over LAN/HTTPS. |

---

## 4. PostgreSQL Verification Results

- **Status:** `BLOCKED` — `psql`, `postgres`, `pg_ctl`, `initdb`, and `docker` are not installed in this execution container.
- SQLite tests do **not** establish live PostgreSQL compatibility.
- On a host with PostgreSQL 15+ installed, run:
  ```bash
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f web/backend/src/db/postgresSchema.sql
  npm --prefix web/backend run db:export-pg -- --source ./data/scip_shared.db --out ./data/scip_postgres_export.sql
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f ./data/scip_postgres_export.sql
  ```
  Then compare row counts against `./data/scip_postgres_export.sql.manifest.json`.

---

## 5. Browser E2E Testing Results

- **Status:** `BLOCKED` — Neither Playwright nor any headless browser binary (`chromium`, `google-chrome`, `firefox`) is available in this container.
- All underlying backend endpoints for Public, Citizen, Field Officer, Department Desk Officer, Analyst, Authority, and Administrator workflows are covered by automated HTTP integration tests (`11/11` passing), and SPA static routing + asset bundles + Vite proxy were verified live over HTTP.

---

## 6. Final Integration Regression & Executed Commands

| Command | Exit Code | Result |
| :--- | :---: | :--- |
| `npm --prefix web/backend ci --no-audit --no-fund` | 0 | 92 packages installed cleanly from lockfile |
| `npm --prefix web/frontend ci --no-audit --no-fund` | 0 | 90 packages installed cleanly from lockfile |
| `npm --prefix web/backend run typecheck && npm --prefix web/backend run build` | 0 | 0 TypeScript errors (`web/backend/dist` built) |
| `npm --prefix web/frontend run typecheck && npm --prefix web/frontend run build` | 0 | 1,617 modules transformed (`index-Bzx1cS65.js` 727.61 kB, `index-BL4_g1b6.css` 25.30 kB) |
| Live startup + SPA + Vite proxy + Sync v1 + upload + `SIGTERM` script | n/a* | All 6 live checks printed `PASS` (`backend_startup_health`, `spa_static_routes`, `vite_dev_proxy`, `evidence_upload_persistence`, `live_sync_roundtrip`, `graceful_shutdown` exit 0) |
| `npm --prefix web/backend test` | 0 | **11 / 11 tests passed** across **2 suites** (`scip.test.ts`: 7/7, `phase10.test.ts`: 4/4), 0 failed |
| `compile_applet` (Android Gradle debug APK) | 0 | Build succeeded |

*\*See Section 2 note regarding `npx vite` child stdio handle after all `PASS` assertions and backend `SIGTERM` exit `0` completed.*

---

## 7. Defects Fixed in Phase 11

- No application code defects were uncovered during Phase 11 live validation; all backend/frontend builds, live startup checks, Vite proxy checks, upload persistence, bidirectional Sync v1 HTTP checks, security regressions, and Android APK compilation passed on the first run after installing `node_modules` and building `dist/`.
- **Operational note:** Because this cloud environment resets ephemeral `node_modules/` and `dist/` outputs across container restarts, `npm ci` + `npm run build` must be run before invoking `node dist/index.js`.

---

## 8. Remaining Blockers Before `PRODUCTION READY — VERIFIED`

1. Execute live interactive Android ↔ Backend ↔ Web sync on a workstation with an Android emulator (`http://10.0.2.2:3001`) or physical device (including offline toggle, reconnect, duplicate retry, conflict dialog, and withdrawal tombstone).
2. Provision and test against a real PostgreSQL 15+ instance (and add a `pg` runtime database adapter if multi-node PostgreSQL execution is required in production).
3. Run automated Playwright/browser E2E tests across desktop and mobile viewports covering all 6 user roles.
4. Set production secrets (`SCIP_TOKEN_SECRET`, `SCIP_ADMIN_PASSCODE`, `CORS_ORIGIN`, and optional `GEMINI_API_KEY`) outside source control behind TLS termination.
