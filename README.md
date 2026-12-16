# Smart Community Intelligence Platform (SCIP)

Full-stack Civic Incident Intelligence platform spanning a **native Android application** (Kotlin + Jetpack Compose + Room SQLite) and a **modern responsive Web platform** (React + TypeScript + Vite + Tailwind CSS + Express.js + shared SQL schema).

---

## 1. Platform Overview

SCIP converts citizen-submitted infrastructure, utility, and public safety observations into verified spatio-temporal incident clusters, explainable risk priorities, and accountable municipal workflows under mandatory human oversight.

## 2. Objectives

- Provide citizens with a privacy-aware, bilingual (`EN` / `हिन्दी`) reporting and tracking workflow.
- Support municipal officers, department desk leads, data analysts, authorities, and administrators with role-scoped operational tools.
- Maintain domain, taxonomy, AI engine, and sync contract parity between native Android and Web.

## 3. Core Platform Features

### Web Platform (`/web`)
- **Public Website**: Home (`/`) with live database overview, About (`/about`), How It Works (`/how-it-works`), and privacy-protected Public Report Tracking (`/track`) exposing no citizen PII.
- **Authentication & First-Run Bootstrap**: Email/password registration and login backed by `scrypt` password hashes + HMAC-SHA256 Bearer tokens held strictly in client memory, plus atomic one-time `/auth/bootstrap-admin` credential setup (`SCIP_ADMIN_PASSCODE` supported via env).
- **Citizen Portal**: Dashboard, 4-step Report Wizard (real-time `/ai/preview`, Indian administrative geography & 6-digit PIN validation, browser geolocation / interactive canvas pin map, and magic-byte validated JPEG/PNG/WEBP evidence upload), report tracking/withdrawal, notifications, and profile preferences.
- **Unified Operations Portal (`/operations`)**: Role-scoped views for Field Officers, Department Desk Officers, Data Analysts, Authorities, and Admins: incident filtering, human verification/assignment (`PATCH /operations/incidents/:id/review`), field inspection checklists & desk sign-off, category & geographic quality analytics, TF-IDF model metrics scorecard, authenticated CSV export, DBSCAN geospatial canvas visualization, and permission-checked Decision Support Agent.
- **System Admin Portal (`/admin/*`)**: User provisioning & suspension, municipal departments, India geography browser, data source toggling, audit log inspection, and clustering/governance settings.

### Native Android App (`/app`)
- Kotlin + Jetpack Compose + Material 3 UI (`NavigationBar` / `NavigationRail`), Room SQLite (`ScipRoomDatabase`), FusedLocationProvider GPS, PickMultipleVisualMedia photo picker, and on-device AI modules (`Classifier`, `DuplicateDetector`, `RiskScorer`, `IncidentClustering`, `IndiaCivicIntelligenceEngine`).

## 4. Feature Compatibility Matrix (Android vs. Web)

| Capability | Native Android (`/app`) | Web Platform (`/web`) |
| :--- | :--- | :--- |
| Citizen 8-Category Taxonomy & 5-Stage Status | Yes (Room entities) | Yes (SQL schema + TypeScript) |
| Bilingual Toggle (`EN` / `हिन्दी`) | Yes | Yes (`LanguageContext`) |
| TF-IDF Classifier, Duplicate & Risk Engines | Yes (on-device Kotlin) | Yes (server-side TypeScript port) |
| Spatio-Temporal DBSCAN Clustering | Yes (`IncidentClustering.kt`) | Yes (`incidentClustering.ts`) |
| India Administrative Geography & Civic Schemes | Yes (`IndiaCivicIntelligenceEngine.kt`) | Yes (`indiaCivicIntelligence.ts`) |
| Authentication & RBAC Enforcement | Local persona switcher + backend Bearer login (Sync Sheet) | Real server-side `scrypt` + RBAC + dept isolation |
| Field Inspections & Desk Verification | Yes | Yes (`POST /inspections`, `PATCH /verify`) |
| Android ↔ Web Sync Contract | Room DB + `ScipSyncClient` + `BackendSyncSheet` UI | `/api/v1/sync/{schema-version,pull,push}` active |

## 5. Tech Stack

- **Web Frontend**: React 19, TypeScript 5.8, Vite 6, Tailwind CSS v4, React Router v7, Lucide Icons
- **Web Backend**: Node.js 22, Express 4, TypeScript 5.7, Zod v4, Multer v2, Node 22 built-in `node:sqlite` (`DatabaseSync`) + canonical PostgreSQL DDL (`/web/backend/src/db/postgresSchema.sql`)
- **Android**: Kotlin, Jetpack Compose, Material 3, Room SQLite, Gradle Kotlin DSL

## 6. Repository Structure

```text
/
├── app/                          # Native Android Kotlin/Compose application
├── docs/                         # Web, database, API, AI, sync, security, and test documentation
├── web/
│   ├── package.json              # Convenience workspace scripts
│   ├── backend/
│   │   ├── src/
│   │   │   ├── ai/               # Preprocessor, TF-IDF, Classifier, Duplicate, Risk, DBSCAN, India Civic, Agent
│   │   │   ├── db/               # SQLite runtime adapter, SeedData, postgresSchema.sql
│   │   │   ├── models/           # Canonical shared TypeScript domain types
│   │   │   ├── routes/           # Public, Auth, Citizen/Reports, Operations, Admin/Sync routers
│   │   │   └── security/         # scrypt hashing, HMAC Bearer tokens, RBAC & rate limiting
│   │   └── tests/                # Integration & Android sync contract test suite
│   └── frontend/
│       └── src/                  # Public pages, Citizen Portal, Operations Portal, Admin Governance
├── build.gradle.kts              # Root Android Gradle config
└── settings.gradle.kts           # Android Gradle settings
```

## 7. Installation & Prerequisites

- Node.js `>= 22.0.0` (required for `node:sqlite`) and `npm >= 10`
- Android SDK & Gradle (for native Android builds)

```bash
npm --prefix web/backend install
npm --prefix web/frontend install
```

## 8. Environment Setup

Copy `/web/backend/.env.example` to `/web/backend/.env` for local configuration:

- `PORT`: Express HTTP port (default `3001`)
- `SCIP_DB_PATH`: SQLite database file path (default `./data/scip.sqlite`; use `:memory:` in tests)
- `SCIP_UPLOAD_DIR`: Local directory for validated photo uploads (default `./data/uploads`)
- `SCIP_TOKEN_SECRET`: Secret used to sign HMAC-SHA256 Bearer tokens (ephemeral CSPRNG key generated if unset)
- `SCIP_ADMIN_PASSCODE`: Optional bootstrap passcode for `admin@scip.gov` (when unset, the first-run UI claims admin credentials atomically once via `/api/v1/auth/bootstrap-admin`)
- `CORS_ORIGIN`: Comma-separated allowed origins (default `http://localhost:5173,http://127.0.0.1:5173`)
- `SCIP_LLM_PROVIDER`: Defaults to `none`; Gemini requires explicit `gemini` plus a backend-only `GEMINI_API_KEY`. `ollama` is development-only and uses a local Ollama server.
- `SCIP_LLM_MODEL`: Optional model override. Gemini's default is `gemini-3.5-flash-lite`; Ollama's default is `qwen3:4b`.
- `GEMINI_API_KEY`: Optional Gemini Developer API key; never put it in frontend configuration. Hosted inference is disabled unless explicitly selected.

For local-only model experiments, install Ollama, run `ollama pull qwen3:4b`, then set `SCIP_LLM_PROVIDER=ollama` in the backend development environment. The backend calls only `127.0.0.1:11434`; this adapter is rejected in production and is not required for any SCIP feature. Hosted free tiers, quotas, model availability, and provider data policies can change; review them before opting in.

## 9. Database Architecture & Setup

- **Canonical PostgreSQL DDL**: `/web/backend/src/db/postgresSchema.sql` defines all relational tables (`users`, `departments`, `incidents`, `reports`, `ai_analyses`, `inspections`, `notifications`, `audit_logs`, `data_sources`, `system_settings`, `sync_checkpoints`).
- **Container / Local Runtime**: Because no PostgreSQL daemon is bundled in this execution environment, `/web/backend/src/db/database.ts` initializes an identical SQL schema on Node 22's built-in `node:sqlite` (`DatabaseSync`) with parameterized queries and seeds canonical parity records automatically on an empty database.

## 10. Backend Startup

```bash
npm --prefix web/backend run dev      # Watch mode on http://127.0.0.1:3001
npm --prefix web/backend run build && npm --prefix web/backend start
```

## 11. Frontend Startup

```bash
npm --prefix web/frontend run dev     # Vite dev server on http://localhost:5173 (proxies /api & /uploads to :3001)
npm --prefix web/frontend run build   # Builds static bundle into web/frontend/dist (served directly by Express)
```

## Cloudflare Frontend Deployment

The React/Vite frontend is configured as a Cloudflare Workers static-assets SPA. The Express API is deployed separately to Render by the existing root `render.yaml`; it is not part of the Cloudflare Worker.

1. In Render, create a Blueprint from this repository and select the root `render.yaml`. Set `DATABASE_URL` to your managed PostgreSQL connection URI and `CORS_ORIGIN` to the Cloudflare Workers origin. Render generates `SCIP_TOKEN_SECRET` for the service; keep the production database URL and optional `SCIP_ADMIN_PASSCODE` in Render's environment settings, not in source control. The blueprint installs development dependencies for the TypeScript build, pins Node.js 24, and attaches a 1 GB persistent disk at `/var/data` for uploaded evidence; the disk is an additional paid resource.
2. Confirm Render's `/api/v1/ready` health check reports the database and upload storage are ready. The backend applies its PostgreSQL migrations on startup and uses clean seeding (`SCIP_SEED_DEMO_DATA=false`).
3. From `web/frontend`, set the non-secret `VITE_API_BASE_URL` build variable to the deployed Render API URL ending in `/api/v1`. For a local PowerShell deployment:

   ```powershell
   $env:VITE_API_BASE_URL = "https://<your-render-service>.onrender.com/api/v1"
   npm run deploy
   ```

   The command builds and typechecks the frontend, then deploys it with Wrangler. For a CI build, set `VITE_API_BASE_URL` as a build environment variable. This value is compiled into the browser bundle; never put backend secrets in it.
4. If this is the first deployment, authenticate with `npx wrangler login` before running `npm run deploy`. The deployed Worker URL is printed by the CLI. If you did not set Render's `CORS_ORIGIN` before the first deployment, update it to that exact origin (for example, `https://scip-web-frontend.<your-workers-subdomain>.workers.dev`) and redeploy the backend. Then verify the website and API-backed pages.

The Vite Cloudflare plugin runs during `npm run dev` and `npm run preview`, so these commands exercise the Cloudflare Workers runtime. To use the local Express API, leave `VITE_API_BASE_URL` unset and run `npm run dev` with the backend running on port 3001.

The default Cloudflare `workers.dev` subdomain is account-specific. A custom domain can be attached after deployment in the Cloudflare dashboard.

## Contact OTP verification

Firebase Authentication is also available for citizen sign-in. Set the public `VITE_FIREBASE_*` variables in the Cloudflare build environment and set `FIREBASE_PROJECT_ID` in Render. Firebase ID tokens are verified with Google's public signing keys, so a service-account private key is not needed. Enable Google, email-link, and phone providers in Firebase Authentication and allow the deployed domains. Firebase-verified Google, email-link, or phone identities are synchronized into SCIP as citizens while existing municipal roles remain unchanged.

Email and SMS verification are enabled only when the backend has an independent `SCIP_OTP_HMAC_SECRET` (at least 32 bytes) and the corresponding real delivery provider configured. Do not reuse `SCIP_TOKEN_SECRET`; configure secrets in Render's environment settings, not in source control. Email supports SMTP on port 465 (implicit TLS) or 587 (STARTTLS). SMS supports Twilio or an HTTPS webhook. See `web/backend/.env.example` for variable names.

Without both the HMAC secret and provider credentials, the profile reports the channel as `not_configured`, and contact records remain unverified. A provider accepting a request is the only success signal; the app never fabricates an OTP or marks a contact verified after a failed delivery. Registration returns the same generic response for new and existing email addresses to prevent account enumeration, so users sign in after submitting the registration form.

## 12. AI Engine Overview
All Android on-device AI modules are ported to `/web/backend/src/ai/` as deterministic, inspectable services:
- `classifier.ts` + `tfidf.ts` + `preprocessor.ts`: Hinglish/English normalization, TF-IDF cosine centroid classification, entity extraction, and urgency inference.
- `duplicateDetector.ts`: Jaccard + cosine + Haversine proximity + temporal decay duplicate detection.
- `riskScorer.ts`: 5-factor explainable scoring (`0..100`) mapped to `P1_CRITICAL`..`P4_LOW`.
- `incidentClustering.ts`: Category-isolated spatio-temporal DBSCAN cluster detection.
- `intelligenceService.ts`: Permission-checked `DecisionSupportAgent` that scopes visible records to the authenticated caller's RBAC role and department before executing tools.

## 13. Authentication & RBAC Model

Six roles match the Android platform (`citizen`, `officer`, `dept_officer`, `analyst`, `authority`, `admin`). Public registration strictly assigns `citizen`. Unauthenticated requests receive `401`; unauthorized role or cross-department requests receive `403` and emit `RBAC_ACCESS_DENIED` audit log entries.

## 14. API Overview

All web endpoints live under `/api/v1/*`. Public tracking (`/api/v1/public/track/:id`) strips citizen names, emails, and IDs. See [`docs/API_CONTRACT.md`](docs/API_CONTRACT.md) for full route signatures.

## 15. Testing

Run the automated backend integration, security, database, AI fixture, production config, backup/recovery, and Android sync contract test suites (**14 tests** across 3 files using isolated databases and temporary upload directories):

```bash
npm --prefix web/backend test
```

Export a non-destructive PostgreSQL SQL dump + SHA-256 verification manifest from a SQLite copy:

```bash
npm --prefix web/backend run db:export-pg -- --source ./data/scip_shared.db --out ./data/scip_postgres_export.sql
```

## 16. Build Instructions

- **Web**:
  ```bash
  npm --prefix web/backend run typecheck && npm --prefix web/backend run build
  npm --prefix web/frontend run typecheck && npm --prefix web/frontend run build
  ```
- **Android**:
  ```bash
  gradle :app:assembleDebug
  ```

## 17. Android ↔ Web Synchronization

- **Backend (`/api/v1/sync/*`)**: Implements Sync Contract `v1.0.0` (server schema v2) with `idempotencyKey` replay protection, `server-authoritative-updatedAt` conflict detection, withdrawal tombstones (`deletedReportIds`), per-item PIN and `/uploads/` image validation, ownership preservation on admin pushes, transactional batches, and per-device `sync_checkpoints`.
- **Android (`/app`)**: `ScipSyncClient.kt` (zero extra dependencies; `HttpURLConnection` + `kotlinx.serialization`) is wired into `ScipRepository` and `ScipViewModel` with in-memory Bearer token handling, offline withdrawal tracking, collision-free `REP-MOB-*` IDs, exponential-backoff retries, and `network_security_config.xml` (HTTPS enforced globally; cleartext limited to `10.0.2.2`, `127.0.0.1`, `localhost`).

## 18. Security Controls

- `scrypt` password hashing (`crypto.scryptSync` + byte-length-safe `timingSafeEqual`), zero hardcoded passwords.
- Signed Bearer tokens held strictly in JS/Kotlin memory (never `localStorage`/`sessionStorage`), with persistent revocation on `/auth/logout` (`revoked_tokens`) and automatic session invalidation on password/role/status changes (`token_not_before_ms`).
- Fail-closed RBAC & department isolation across reports, incidents, and field inspection verification, plus append-only `audit_logs` immutability triggers (`BEFORE UPDATE` / `BEFORE DELETE`).
- Magic-byte verification (`JPEG`/`PNG`/`WEBP`), `path.resolve` confinement, strict `/uploads/<uuid>.<ext>` reference allowlisting, and RFC 4180 + spreadsheet formula neutralization on CSV exports (backend and Android).
- Strict CORS allowlist, security headers (`CSP`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `COOP`, `Permissions-Policy`), and sliding-window rate limiters with `Retry-After`.

## 19. Deployment Notes

Building `web/frontend` (`npm --prefix web/frontend run build`) allows a single `web/backend` Node process (`npm --prefix web/backend start`) with graceful `SIGTERM`/`SIGINT` shutdown to serve both the SPA and `/api/v1/*` on one origin. For multi-instance production hosting, set `SCIP_TOKEN_SECRET`, `SCIP_ADMIN_PASSCODE`, and `CORS_ORIGIN`, apply `postgresSchema.sql` to a managed PostgreSQL 15+ instance, and verify migrated row counts manually.

## 20. Detailed Technical Documentation

- [`docs/SCIP_FINAL_PROJECT_REPORT.md`](docs/SCIP_FINAL_PROJECT_REPORT.md)
- [`docs/USER_AND_ADMIN_GUIDE.md`](docs/USER_AND_ADMIN_GUIDE.md)
- [`docs/SCIP_PHASE_13_REPORT.md`](docs/SCIP_PHASE_13_REPORT.md)
- [`docs/SCIP_PHASE_12_REPORT.md`](docs/SCIP_PHASE_12_REPORT.md)
- [`docs/SCIP_STAGING_DEPLOYMENT.md`](docs/SCIP_STAGING_DEPLOYMENT.md)
- [`docs/ANDROID_DEVICE_TEST_PLAN.md`](docs/ANDROID_DEVICE_TEST_PLAN.md)
- [`docs/PHASE_11_ENVIRONMENT_REPORT.md`](docs/PHASE_11_ENVIRONMENT_REPORT.md)
- [`docs/SCIP_PHASE_10_INTEGRATION_REPORT.md`](docs/SCIP_PHASE_10_INTEGRATION_REPORT.md)
- [`docs/WEB_ARCHITECTURE.md`](docs/WEB_ARCHITECTURE.md)
- [`docs/DATABASE_SCHEMA.md`](docs/DATABASE_SCHEMA.md)
- [`docs/API_CONTRACT.md`](docs/API_CONTRACT.md)
- [`docs/AI_ARCHITECTURE.md`](docs/AI_ARCHITECTURE.md)
- [`docs/ANDROID_WEB_SYNC.md`](docs/ANDROID_WEB_SYNC.md)
- [`docs/SECURITY.md`](docs/SECURITY.md)
- [`docs/TESTING.md`](docs/TESTING.md)

## Phase 3 Predictive and Intelligence APIs

- `GET /api/v1/operations/analytics/predictive`: deterministic daily, weekly or monthly trend estimates for scoped reports. Supports `granularity`, `category`, `from`, `to`, `limit`, and `includeGeographic`; authorized roles are `officer`, `dept_officer`, `analyst`, `authority`, and `admin`.
- `GET /api/v1/operations/intelligence-summary`: deterministic English or Hindi administrative summaries. Supports `language`, `granularity`, `category`, `from`, and `to`.
- Both endpoints use only stored SCIP records, existing hotspot/recurring services, UTC date bucketing and role-scoped data. No Gemini, OpenAI, paid API or laptop-hosted model is used.
- There is no database schema change. Summary generation is audit logged; dashboard filters are limited to the existing operations roles.

## 21. Known Limitations

1. **Runtime Database Engine**: PostgreSQL is not installed in the container runtime; `/web/backend` executes the shared schema via Node 22 built-in `node:sqlite` (WAL mode), while `postgresSchema.sql` and `exportPostgresMigration.ts` prepare the manual migration path.
2. **LLM assistance is optional**: `SCIP_LLM_PROVIDER=none` is the default. Deterministic answers and operational features remain available without any model. Gemini is an explicit opt-in; its free-tier limits and data terms may change. Local Ollama is development-only and is not a production dependency.
3. **Android Live Emulator Sync**: `/api/v1/sync/*` passes HTTP contract tests and `ScipSyncClient.kt` compiles into the APK, but live execution inside an Android emulator against the local backend was not performed in this container.
4. **Coordinate Projection Map**: Web spatial views plot coordinates on an HTML5 `<canvas>` coordinate grid without requiring third-party map API keys or external map tiles.