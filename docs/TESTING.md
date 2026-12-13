# Testing & Verification Report

## Automated Test Suite (`/web/backend/tests/scip.test.ts`)

Tests execute against a real Express HTTP server (`createScipApp` bound to an ephemeral port) backed by an isolated in-memory SQLite database (`:memory:`) and an isolated temporary upload directory.

### Executed Test Cases (`npm --prefix web/backend test`)

1. **Public Overview, Security Headers & PII-Safe Tracking**: Verifies `/health`, `/public/overview`, `nosniff`/`CSP` headers, and absence of citizen PII on `/public/track/REP-2026-001`.
2. **Atomic First-Run Admin Claim**: Verifies `/auth/bootstrap-status`, one-time `POST /auth/bootstrap-admin` (`201`), and rejection of duplicate claims (`403`).
3. **Citizen Registration, Login & Profile Updates**: Verifies public registration enforces `role = 'citizen'` even if `role: 'admin'` is supplied, `401` on bad credentials, `200` on valid credentials, and profile updates.
4. **RBAC & Department Isolation**: Verifies `401` unauthenticated access, `403` citizen access to `/operations/*` and `/admin/*`, admin creation of `officer`, `dept_officer` (`DEP-WTR`), `analyst`, and `authority` accounts, `403` when `dept_officer` accesses out-of-department `INC-2026-002`, and `200` on in-department `INC-2026-001`.
5. **Upload Security, AI Preview, PIN Validation & Report Submission**: Verifies magic-byte rejection (`400`) vs. genuine PNG upload (`201`), `/ai/preview`, PIN code validation (`400` on invalid PIN), full submission (`201`) with risk score & India Civic schemes, and cross-citizen read/delete blocking (`403`).
6. **Operations, Inspections, Analytics, CSV Export & Decision Agent**: Verifies field inspection submission, department desk verification, authority resolution (`resolved`), analytics & TF-IDF evaluation scorecard, CSV export (`text/csv`), and permission-checked Decision Agent deterministic fallback (`isLocalFallback: true`).
7. **Admin Governance & Android Sync v1 Contract**: Verifies report withdrawal, department creation, settings update, `RBAC_ACCESS_DENIED` audit log recording, `/sync/schema-version`, `/sync/push`, and incremental `/sync/pull`.

## Commands

```bash
npm --prefix web/backend run typecheck && npm --prefix web/backend run build
npm --prefix web/frontend run typecheck && npm --prefix web/frontend run build
npm --prefix web/backend test
gradle :app:assembleDebug
```
