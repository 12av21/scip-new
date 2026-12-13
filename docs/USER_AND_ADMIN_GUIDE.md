# SCIP — Installation, Citizen, Operator, Administrator & Developer Guide

This guide covers everyday operation of the **Smart Community Intelligence Platform (SCIP)** across the Web Platform (`/web`) and Native Android App (`/app`).

---

## 1. Quick Installation & Startup Guide

### Prerequisites
- **Node.js** `>= 22.0.0` (required for built-in `node:sqlite`) and **npm** `>= 10`
- **JDK 21**, **Gradle 9.3+**, and **Android SDK 36** (for native Android builds)

### Local Development Startup
```bash
# 1. Install dependencies from lockfiles
npm --prefix web/backend ci --no-audit --no-fund
npm --prefix web/frontend ci --no-audit --no-fund

# 2. Configure environment (copy template; never commit secrets)
cp web/backend/.env.example web/backend/.env

# 3. Build backend & frontend production bundles
npm --prefix web/backend run typecheck && npm --prefix web/backend run build
npm --prefix web/frontend run typecheck && npm --prefix web/frontend run build

# 4. Run single-origin server on http://127.0.0.1:3001 (serves API + SPA)
npm --prefix web/backend start
```

For hot-reload frontend development, run `npm --prefix web/frontend run dev` (`http://localhost:5173`, proxying `/api` and `/uploads` to `:3001`).

### Staging / Production Startup
See [`docs/SCIP_STAGING_DEPLOYMENT.md`](./SCIP_STAGING_DEPLOYMENT.md) for reverse-proxy TLS, fail-closed environment variables (`SCIP_TOKEN_SECRET` >= 32 chars, `CORS_ORIGIN`, `SCIP_ENFORCE_HTTPS=true`), persistent volume mounts, daily backups, and rollback steps.

---

## 2. Citizen Guide (Web & Android)

1. **Public Access (No Login Required):**
   - Visit `/`, `/about`, and `/how-it-works` for platform statistics and governance transparency.
   - Visit `/track` and enter a Reference ID (e.g., `REP-2026-001`) to view privacy-safe status and AI confidence without exposing any citizen PII.
2. **Register & Sign In:**
   - Web: Open `/register` (self-registration always assigns the `citizen` role) and sign in at `/login`. Sessions use in-memory Bearer tokens (cleared on tab close or logout).
   - Android: Tap the **Cloud Sync** icon in the top government header to enter your backend URL (`https://...` in release builds), account email, and password, then tap **Sign In & Sync**.
3. **Submit a Grievance:**
   - Complete the 4-step wizard (category, title/description with live English/Hinglish AI suggestion that never overrides your choice, Indian administrative geography + 6-digit PIN code + GPS/map pin, and optional JPEG/PNG/WEBP photo evidence).
   - On Android, grievances work offline using Room SQLite (`REP-MOB-XXXXXXXX` IDs) and push automatically when you tap **Sync Now**.
4. **Track, Receive Updates & Withdraw:**
   - View personal reports in `/citizen/reports` (or the **Track** tab on Android).
   - Check `/citizen/notifications` (bell icon on Android) for status updates.
   - Withdraw an open report if filed in error; withdrawals record tombstones so Android and Web stay consistent after sync.
5. **Accessibility & Language:**
   - Toggle **EN / हिन्दी** anytime from the top header. Android also supports **A- / A+** font scaling and **High Contrast** mode.

---

## 3. Operations Role Guide (`/operations`)

- **Field Officer (`officer`):** Review assigned incidents under `/operations/assignments`, submit structured field inspection checklists & photo evidence (`POST /api/v1/operations/inspections`), and record observations.
- **Department Desk Officer (`dept_officer`):** Scoped strictly to their assigned municipal department. Verify submitted field inspections (`PATCH /api/v1/operations/inspections/:id/verify`), review department incidents, and update status/assignment within their department. Cross-department access returns HTTP `403` and logs `RBAC_ACCESS_DENIED`.
- **Data & AI Analyst (`analyst`):** Access `/operations/analytics` (category & quality trends, TF-IDF scorecard, RFC 4180 formula-safe CSV export) and `/operations/geo-intelligence` (DBSCAN cluster map).
- **Authority Director (`authority`):** Cross-department oversight across `/operations/incidents`, escalation monitoring, final verification/resolution decisions, and scoped executive briefings in `/operations/decision-support`.

> **Human Oversight Notice:** AI-clustered incidents always start as `potential` (`humanReviewed: false`). Without `GEMINI_API_KEY`, the Decision Support Agent executes real permission-scoped database queries and labels its summary as a deterministic local fallback.

---

## 4. Administrator Guide (`/admin/*`)

1. **First-Run Admin Setup:**
   - Either set `SCIP_ADMIN_PASSCODE` (>= 12 chars in staging/production) via environment secrets, **or** complete the one-time atomic claim at `/login` (`POST /api/v1/auth/bootstrap-admin`) immediately after first boot.
2. **User & Role Governance (`/admin/users`):**
   - Provision staff accounts (`officer`, `dept_officer`, `analyst`, `authority`, `admin`), assign departments (required for `dept_officer`), reset passwords, or suspend accounts. Password, role, and status changes immediately invalidate active sessions (`token_not_before_ms`). Self-suspension and demoting the last active admin are blocked.
3. **Departments, Geography & Data Sources:**
   - Manage municipal departments (`/admin/departments`), browse India administrative reference hierarchy (`/admin/geography`), and toggle telemetry sources (`/admin/data-sources`).
4. **Audit Logs & Settings:**
   - Inspect immutable append-only logs at `/admin/audit-logs` (`BEFORE UPDATE`/`DELETE` DB triggers prevent tampering).
   - Configure clustering radius, registration toggle, and governance settings at `/admin/settings`.
5. **Backup & Restore:**
   ```bash
   # Online backup (WAL-safe VACUUM INTO + uploads + SHA-256 manifest + retention pruning)
   npm --prefix web/backend run db:backup -- --db ./data/scip_shared.db --uploads ./data/uploads --out ./data/backups --retention-days 14

   # Verified atomic restore (stop backend first)
   npm --prefix web/backend run db:restore -- --from ./data/backups/<backup-id> --db ./data/scip_shared.db --uploads ./data/uploads
   ```

---

## 5. Developer Guide

- **Repository Layout:**
  - `/app`: Kotlin + Jetpack Compose + Material 3 + Room SQLite + `ScipSyncClient` + `BackendSyncSheet`
  - `/web/backend`: Express 4 + TypeScript 5.7 + Zod v4 + Multer v2 + `node:sqlite` + ported AI engines
  - `/web/frontend`: React 19 + TypeScript + Vite 6 + Tailwind CSS v4 + React Router v7
  - `/web/e2e`: Reproducible Playwright desktop (`1280x720`) & mobile (`390x844`) E2E spec
  - `/docs`: Architecture, API contract, DB schema, AI, sync, security, staging runbook, and phase reports
- **Key Verification Commands:**
  - Backend tests (14 tests across 3 files): `npm --prefix web/backend test`
  - Typecheck & build all web: `npm --prefix web/backend run typecheck && npm --prefix web/backend run build && npm --prefix web/frontend run typecheck && npm --prefix web/frontend run build`
  - Android debug & release APKs: `gradle :app:assembleDebug` / `gradle :app:assembleRelease`
  - Export SQLite to PostgreSQL SQL + manifest: `npm --prefix web/backend run db:export-pg -- --source <sqlite> --out <sql>`
  - PostgreSQL is not an operational runtime adapter. Do not configure `DATABASE_URL` or run `db:verify-pg`; the current PostgreSQL schema is incomplete and its verification script applies that schema.
