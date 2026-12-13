# SCIP Web Architecture

## Design & Architectural Goals

The SCIP Web Platform complements the native Android application without modifying Android source trees or breaking Gradle builds. All web code is isolated inside `/web`:

```text
/web
├── backend/    # Express + TypeScript API, Auth/RBAC, AI Engines, SQLite/Postgres Schema
└── frontend/   # React 19 + Vite + Tailwind v4 SPA
```

## Frontend Architecture (`/web/frontend`)

- **Design System**: Minimal civic-tech palette (`#FAFBFD` canvas, `#FFFFFF` cards, `#0F2537` primary ink, `#0F766E` teal accent, `#E2E8F0` borders) inspired by Linear, Stripe, and modern digital government platforms.
- **Responsive Shell (`Layout.tsx`)**:
  - **PublicLayout**: Top navigation bar, `EN` / `हिन्दी` toggle, mobile drawer, and compact footer.
  - **PortalShell**: Desktop left sidebar (`lg:flex w-60`), tablet slide-over drawer, and fixed mobile bottom bar (`lg:hidden`).
- **Route Groups (`App.tsx`)**:
  - Public: `/`, `/about`, `/how-it-works`, `/track`, `/login`, `/register`
  - Citizen Portal: `/citizen/dashboard`, `/citizen/report/new`, `/citizen/reports`, `/citizen/notifications`, `/citizen/profile`
  - Unified Operations Portal (`officer`, `dept_officer`, `analyst`, `authority`, `admin`): `/operations`, `/operations/incidents`, `/operations/incidents/:id`, `/operations/assignments`, `/operations/analytics`, `/operations/geo-intelligence`, `/operations/decision-support`
  - System Administration (`admin` only): `/admin/users`, `/admin/departments`, `/admin/geography`, `/admin/data-sources`, `/admin/audit-logs`, `/admin/settings`
- **Token Handling**: Bearer JWT-style HMAC tokens are stored solely in JavaScript module memory (`src/lib/api.ts`) and cleared automatically on sign-out or HTTP `401`.

## Backend Architecture (`/web/backend`)

- `createScipApp(options)` builds an isolated Express app instance supporting custom SQLite paths (including `:memory:` for unit/integration tests), temporary upload directories, and static serving of `web/frontend/dist`.
- **Middleware Pipeline**:
  1. `trust proxy` configuration + strict origin allowlist via `cors`.
  2. Security headers (`X-Content-Type-Options`, `Referrer-Policy`, `Cross-Origin-Opener-Policy`, `Permissions-Policy`, `Content-Security-Policy`).
  3. Sliding-window rate limiters on `/api/v1/auth` and submission/upload routes.
  4. `requireAuth` and `requireRole` RBAC guards backed by immutable `audit_logs` inserts on `RBAC_ACCESS_DENIED`.
