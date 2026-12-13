# SCIP Phase 13 — External Validation & Staging Release Gate Report

**Final Release Decision:** `VERIFIED WITH LIMITATIONS`  
*(Approved for **isolated single-node staging deployment** using SQLite WAL only after provisioning production secrets behind TLS termination. **NOT approved** for multi-node production or unverified public launch until the three externally `BLOCKED` checks below are completed on a host with PostgreSQL, Android Emulator/Device, and Chromium/Playwright.)*

---

## 1. Executive Summary

Phase 13 audited the complete SCIP repository (`app/`, `web/backend/`, `web/frontend/`, `web/e2e/`, `docs/`), built and verified the **Android Release APK** (`app-release-unsigned.apk`, confirming release builds block all cleartext traffic), executed a **live production-mode 7-step Backup & Recovery Drill** against an isolated temporary instance, re-verified all backend and frontend builds and automated tests (**14 / 14 passing**), and checked external runtime availability.

- **Locally Verified:** Backend typecheck/build, frontend typecheck/build, backend test suite (`14/14`), Android debug & release APK builds, packaged release HTTPS-only network security configuration, fail-closed production startup, live production-mode CLI backup/restore recovery drill (`SIGTERM` exit `0`, SHA-256 verification, byte-exact PNG restore, FK & integrity checks).
- **Externally Blocked (Missing Container Runtimes):**
  1. Live PostgreSQL 15+ validation (`psql`, `postgres`, `pg_ctl`, `pg_dump`, `initdb`, `docker` unavailable).
  2. Live Android physical-device / emulator sync validation (no Android emulator binary, AVDs, or hardware device attached).
  3. Live Playwright desktop/mobile browser E2E validation (`playwright`, `chromium`, `google-chrome`, `firefox` unavailable).

No application code defects were introduced or hidden; no security assertions were weakened; no commits, pushes, or deployments were performed.

---

## 2. Starting & Ending Git Status

- **Repository VCS State:** `NO_GIT_REPO` — this cloud container workspace does not contain a `.git` directory, so `git status` is unavailable.
- **Files Created / Modified in Phase 13:**
  - Created `docs/SCIP_PHASE_13_REPORT.md`
  - Updated `README.md` (linked `docs/SCIP_PHASE_13_REPORT.md`)
  - Generated untracked build output `app/build/outputs/apk/release/app-release-unsigned.apk` (`19M`, from `gradle :app:assembleRelease`)
- **Unchanged Core Application Code:** All existing Android, Web Frontend, Backend, AI, and Database source files remain preserved untouched from Phase 12.

---

## 3. PostgreSQL Environment & Results

- **Status:** `BLOCKED`
- **Observed Environment:** `psql`, `postgres`, `pg_ctl`, `pg_dump`, `initdb`, and `docker` are all `MISSING` in this container (`Linux 4.19.0-gvisor x86_64`).
- **Script Verification:** Executing `bash web/backend/scripts/verify-postgres.sh` exited cleanly with code `2` (`BLOCKED: psql is not installed on this host`).
- **Important Architectural Distinction:**
  - SQLite tests do **not** prove PostgreSQL compatibility.
  - `web/backend/src/db/postgresSchema.sql` (v2 parity, 16 tables, 15 custom indexes, `CHECK` constraints, FKs, PL/pgSQL append-only `audit_logs` triggers) and `web/backend/src/db/exportPostgresMigration.ts` (`db:export-pg`) support schema creation and non-destructive export/import.
  - **Runtime Adapter Gap:** `web/backend/src/db/database.ts` currently executes against Node 22 built-in `node:sqlite` (`DatabaseSync`). `DATABASE_URL` is validated in `env.ts`, but Express does **not** yet have a runtime `pg` driver adapter to boot directly against PostgreSQL. That adapter must be added and tested before multi-node PostgreSQL production deployment.
- **Reproducible External Command (PostgreSQL 15+ host, empty isolated DB only):**
  ```bash
  DATABASE_URL="postgresql://scip_test@127.0.0.1:5432/scip_verify" \
    npm --prefix web/backend run db:verify-pg
  ```

---

## 4. Android Device & Sync Test Results

- **Release APK Build Status:** `VERIFIED` (unsigned artifact)
  - Command: `gradle :app:assembleRelease --console=plain` → **`BUILD SUCCESSFUL in 2m 29s`** (50 tasks executed, including `lintVitalRelease`).
  - Output: `app/build/outputs/apk/release/app-release-unsigned.apk` (`19M`).
  - **Signing Note:** `app/build.gradle.kts` leaves `release.signingConfig` unset by design (debug keystore was not touched). Production/Play distribution requires signing externally with a dedicated release keystore and enabling `isMinifyEnabled = true` after verifying ProGuard/Kotlinx Serialization keep rules.
  - **Cleartext Traffic Verification (Packaged Release Resource):** Verified `app/build/intermediates/packaged_res/release/packageReleaseResources/xml/network_security_config.xml` contains strictly:
    ```xml
    <network-security-config>
        <!-- Release builds enforce HTTPS unconditionally for all hosts, including loopback -->
        <base-config cleartextTrafficPermitted="false" />
    </network-security-config>
    ```
    Zero cleartext domains are permitted in the release APK. `AndroidManifest.xml` enforces `android:allowBackup="false"`.
  - **Sync Client Review (`ScipSyncClient.kt`):** Uses `HttpURLConnection` + `kotlinx.serialization`, no hardcoded credentials, in-memory Bearer token clearing on HTTP `401`, idempotency keys on push, exponential backoff on transient failures, and `validateBaseUrl()` rejecting remote `http://` URLs. *(Optional future hardening: gate `LOCAL_CLEARTEXT_HOSTS` inside `validateBaseUrl()` behind `BuildConfig.DEBUG` to mirror the OS-level release XML policy.)*
  - **Compiler Warnings Observed:** Two non-blocking Material 3 deprecation warnings in `SubmitReportScreen.kt` (`MenuAnchorType` → `ExposedDropdownMenuAnchorType`).
- **Live Physical Device / Emulator Execution Status:** `BLOCKED`
  - `/opt/android/sdk/emulator/emulator` is not installed and no hardware device is attached in this container.
  - Follow all 10 mandatory flows in [`docs/ANDROID_DEVICE_TEST_PLAN.md`](./ANDROID_DEVICE_TEST_PLAN.md) against an emulator (`http://10.0.2.2:3001`, debug APK) and physical device over HTTPS staging (signed release APK).

---

## 5. Playwright Desktop / Mobile E2E Results

- **Status:** `BLOCKED`
- **Observed Environment:** `playwright`, `chromium`, `chromium-browser`, `google-chrome`, and `firefox` are all `MISSING` in this container.
- **Prepared Suite:** `web/e2e/playwright.config.ts` (projects: `desktop-chromium` `1280x720`, `mobile-chromium` `390x844`; trace/screenshot capture on failure) and `web/e2e/scip.e2e.spec.ts` covering public website pages, privacy-safe tracking, citizen registration/login/submission/PNG upload, and all 6 RBAC portals + non-admin redirect checks.
- **Reproducible External Setup & Run Commands (isolated staging instance only):**
  ```bash
  npm install --no-save @playwright/test
  npx playwright install chromium
  SCIP_E2E_BASE_URL="https://staging.scip.example.gov" \
  SCIP_E2E_ADMIN_PASS="<staging-test-admin-password>" \
    npx playwright test -c web/e2e/playwright.config.ts
  ```
- **Gaps to Expand During External Run:** Add explicit UI assertions for form validation error banners, citizen report withdrawal modal, logout token revocation reload behavior, and automated axe-core accessibility checks once Playwright runs on a browser-capable host.

---

## 6. Recovery Drill Results (Isolated Production-Mode Instance)

- **Status:** `VERIFIED`
- **Target:** Ephemeral isolated temp directory (`os.tmpdir()/scip-p13-drill-*`), `NODE_ENV=production`, `SCIP_ENFORCE_HTTPS=true`, port `3413`, generated ephemeral `SCIP_TOKEN_SECRET` (never logged), destroyed automatically at drill completion.

| Step | Action | Observed Result |
| :-: | :--- | :--- |
| 1 | Start compiled `web/backend/dist/index.js` in production mode; probe `/api/v1/ready` and plain HTTP `/api/v1/public/overview` | `PASS` — `/ready` returned `200`; plain HTTP rejected with `426` |
| 2 | Bootstrap admin, register citizen, upload genuine PNG (`3acd80bb-bb24-4f44-953c-5df2048ea913.png`), submit 2 reports (`REP-2026-015`, `REP-2026-016`), review `INC-2026-001` → `in_progress` | `PASS` — all records persisted live |
| 3 | Run online CLI `npm --prefix web/backend run db:backup` while server was running | `PASS` — `scip-backup-2026-12-06T18-15-13-020Z-60b7b0` created (`reports=16`, `uploads=1`, `integrityCheck="ok"`, `foreignKeyViolations=0`) |
| 4 | Independently compute SHA-256 of SQLite snapshot and evidence PNG vs `manifest.json` | `PASS` — exact hash match (`dbSha=f3989d162894...`, `imgSha=c414cd0e204d...`) |
| 5 | Send `SIGTERM`, overwrite live SQLite DB with corrupt bytes, delete uploaded PNG file | `PASS` — clean `SIGTERM` exit `0`; DB corrupted and evidence removed |
| 6 | Run CLI `npm --prefix web/backend run db:restore` + direct SQLite `PRAGMA` checks | `PASS` — restored 16 tables + 1 upload; `integrity_check="ok"`, `foreign_key_check=0` |
| 7 | Restart `node web/backend/dist/index.js`, check `/health`, `/ready`, re-login citizen, read `REP-2026-015`, read `INC-2026-001`, download PNG, send `SIGTERM` | `PASS` — `reportsCount=16`, HSTS header present, `INC-2026-001="in_progress"`, PNG byte-exact with `X-Content-Type-Options: nosniff`, `SIGTERM` exit `0` |

---

## 7. Security & Staging Readiness Review

| Area | Status | Notes / Single-Node Staging Risks |
| :--- | :---: | :--- |
| Production Env Validation | **Pass** | Fail-closed startup in `env.ts` / `index.ts`; rejects missing/short/placeholder secrets & wildcard CORS without printing values. |
| Secret Management | **Action Before Deploy** | Operator must inject `SCIP_TOKEN_SECRET` (`>= 32` chars), `SCIP_ADMIN_PASSCODE` (`>= 12` chars), and `CORS_ORIGIN` via secret manager / `0600` env file. |
| HTTPS & HSTS | **Pass** | Rejects non-HTTPS API traffic (`426`), sets `Strict-Transport-Security: max-age=31536000; includeSubDomains`, disables `X-Powered-By`. |
| Auth, Sessions & RBAC | **Pass** | `scrypt` hashing, timing-safe comparison, in-memory Bearer tokens, persistent `revoked_tokens`, `token_not_before_ms`, 6-role isolation, append-only `audit_logs` triggers. |
| Upload Storage & Permissions | **Pass (Manual Mount)** | Magic-byte validation (`JPEG`/`PNG`/`WEBP`), `nosniff`, strict UUID filename regex; staging host must mount `/var/lib/scip/uploads` (`0750`). |
| Rate Limiting (Single-Node Risk) | **Note** | In-memory `Map` sliding window resets on restart and is not shared across replicas. Acceptable for single-node staging; use Redis for multi-node. |
| SQLite Concurrency (Single-Node Risk) | **Note** | WAL mode supports single-host staging cleanly, but cannot scale horizontally across multiple backend containers. |
| Disk Capacity & Retention | **Pass** | Container disk `503G` free (`1%` used). Backup retention defaults to `14` days (`SCIP_BACKUP_RETENTION_DAYS`). |
| Logging & Process Restart | **Pass** | Structured JSON logs exclude `Authorization`, cookies, and request bodies; `SIGTERM`/`SIGINT` graceful shutdown verified (exit `0`). |
| Frontend Bundle Size | **Note** | Single JS chunk `727.61 kB` (`181.70 kB` gzipped); route-level `React.lazy` splitting recommended in a future polish pass. |

---

## 8. Defects Discovered & Fixes Made

- **Application Code Defects:** None discovered during Phase 13 validation.
- **Test Harness Note (Self-Corrected):** Initial recovery drill script sent `reviewNotes` instead of `notes` to `PATCH /api/v1/operations/incidents/:id/review`; Zod correctly rejected the invalid payload with HTTP `400`, confirming strict server-side input validation. Updating the drill payload to `notes` succeeded (`200`).

---

## 9. Exact Commands Used

1. Environment & VCS probe: `for bin in psql postgres pg_ctl pg_dump initdb docker playwright chromium chromium-browser google-chrome firefox; ...` + `df -h .` + `node -v && npm -v && java -version && gradle -v`
2. Android release build & packaged config inspection: `gradle :app:assembleRelease --console=plain` and `find app/build/intermediates -path "*release*" -name "network_security_config.xml" -exec cat {} \;`
3. Backend verification: `npm --prefix web/backend run typecheck && npm --prefix web/backend run build && SCIP_LOG_LEVEL=silent npm --prefix web/backend test`
4. Frontend verification: `npm --prefix web/frontend run typecheck && npm --prefix web/frontend run build`
5. PostgreSQL gate check: `bash web/backend/scripts/verify-postgres.sh`
6. Live 7-step recovery drill: Node ESM harness invoking `node web/backend/dist/index.js`, `npm --prefix web/backend run --silent db:backup`, and `npm --prefix web/backend run --silent db:restore` against `os.tmpdir()/scip-p13-drill-*`.

---

## 10. Test Counts & Build Results

| Check | Exit Code | Result |
| :--- | :---: | :--- |
| Backend `typecheck` & `build` | 0 | 0 TypeScript errors |
| Backend automated tests (`npm --prefix web/backend test`) | 0 | **14 / 14 passed** (`scip.test.ts`: 7/7, `phase10.test.ts`: 4/4, `phase12.test.ts`: 3/3), 0 failed, 0 skipped |
| Frontend `typecheck` & `build` | 0 | 1,617 modules transformed (`index-Bzx1cS65.js` 727.61 kB, `index-BL4_g1b6.css` 25.30 kB) |
| Frontend unit tests | n/a | No frontend unit test script configured; UI verified via Vite/TS build + Playwright spec prepared |
| Android release build (`:app:assembleRelease`) | 0 | `BUILD SUCCESSFUL in 2m 29s` (`app-release-unsigned.apk`, 19 MB, HTTPS-only config verified) |
| Live 7-step production-mode recovery drill | 0 | **7 / 7 steps passed** (`DRILL_STEP_1_BOOT` through `DRILL_STEP_7_RESTART_AND_VERIFY`) |
| `verify-postgres.sh` | 2 | `BLOCKED` (`psql` not installed) |
| Android device/emulator sync run | n/a | `BLOCKED` (no emulator/device attached) |
| Playwright desktop/mobile E2E run | n/a | `BLOCKED` (no Playwright/browser binaries installed) |

---

## 11. Screenshots / Log References

- No browser screenshots or Android logcat captures exist because neither Playwright/Chromium nor an Android emulator is installed in this container.
- All automated recovery drill assertions (`DRILL_STEP_1_BOOT=PASS`..`DRILL_STEP_7_RESTART_AND_VERIFY=PASS`), `gradle :app:assembleRelease` output, and `node:test` summary counts are recorded verbatim above.

---

## 12. Remaining Blockers

1. **PostgreSQL Live Validation (`BLOCKED`):** Run `verify-postgres.sh` on an isolated PostgreSQL 15+ instance; implement a runtime `pg` adapter in `web/backend/src/db/` before multi-node PostgreSQL production hosting.
2. **Android Physical Device / Emulator Sync (`BLOCKED`):** Sign release APK externally with a dedicated release keystore and execute all 10 flows in `docs/ANDROID_DEVICE_TEST_PLAN.md` against the HTTPS staging backend.
3. **Playwright Desktop & Mobile E2E (`BLOCKED`):** Run `web/e2e/scip.e2e.spec.ts` (`1280x720` and `390x844`) on a browser-capable CI runner or workstation against the isolated staging URL.
4. **Release Signing & Staging Secrets:** Provision `SCIP_TOKEN_SECRET`, `SCIP_ADMIN_PASSCODE`, and `CORS_ORIGIN` via secret manager behind TLS termination before exposing staging.

---

## 13. Final Release Decision

**Status: `VERIFIED WITH LIMITATIONS`**

- **Single-Node Controlled Staging (SQLite WAL + HTTPS reverse proxy):** Ready for operator-approved deployment once staging secrets are injected.
- **Public / Multi-Node Production Launch:** **Do not promote** until all three external blockers (PostgreSQL + `pg` adapter, signed Android device test plan, and Playwright desktop/mobile E2E) pass and are signed off.

*No deployment, Git commit, or push was performed.*
