# SCIP Web API Contract (`/api/v1`)

All endpoints return JSON (`application/json`) unless otherwise noted (`/operations/export.csv` returns `text/csv`). Protected endpoints require `Authorization: Bearer <token>`.

## Public Endpoints

- `GET /api/v1/health` — Service status, storage mode, and report/incident counts.
- `GET /api/v1/public/overview` — Aggregated non-PII KPIs for the public homepage.
- `GET /api/v1/public/track/:id` — Privacy-protected lookup by Reference ID (`REP-YYYY-NNN`); strips citizen name, email, and ID.
- `GET /api/v1/geography` — Canonical Indian States/UTs, Districts, Sub-Districts, Blocks, and PIN-mapped Localities.
- `GET /api/v1/departments` — Public municipal department directory.

## Authentication Endpoints (`/api/v1/auth`)

- `GET /api/v1/auth/bootstrap-status` — Returns `{ needsAdminClaim, allowCitizenRegistration }`.
- `POST /api/v1/auth/bootstrap-admin` — One-time atomic credential setup for `admin@scip.gov` when no `SCIP_ADMIN_PASSCODE` or saved admin hash exists (`201`, or `403` once claimed).
- `POST /api/v1/auth/register` — Public citizen registration (`role` is always forced to `'citizen'`).
- `POST /api/v1/auth/login` — Verifies `scrypt` hash (or `SCIP_ADMIN_PASSCODE` for seeded admin) and returns `{ token, user }`.
- `GET /api/v1/auth/me` & `PATCH /api/v1/auth/profile` — Fetch or update authenticated user's name, phone, and language preference.
- `POST /api/v1/auth/logout` — Records sign-out audit event.

## Citizen & Report Endpoints

- `POST /api/v1/uploads` — Multipart upload (`files`, max 4 files, max 5MB each) with MIME + magic-byte validation (`JPEG`/`PNG`/`WEBP`).
- `POST /api/v1/ai/preview` — Non-persistent live TF-IDF category, entity, and severity preview (`{ suggestion }`).
- `GET /api/v1/reports` — Paginated, searchable, RBAC-scoped list (`page`, `limit`, `search`, `category`, `status`, `urgency`, `scope=mine`).
- `GET /api/v1/reports/:id` — Detailed dossier (`{ report, analysis, riskScore, civicIntelligence }`), strictly scoped by role/ownership.
- `POST /api/v1/reports` — Validates 6-digit Indian PIN code, computes `AIAnalysis`, runs DBSCAN clustering (linking or proposing a `potential` incident), emits notifications & audit logs.
- `DELETE /api/v1/reports/:id` — Submitter or admin withdrawal for non-resolved/non-closed reports.
- `GET /api/v1/notifications`, `PATCH /api/v1/notifications/:id/read`, `POST /api/v1/notifications/read-all`.

## Operations Endpoints (`/api/v1/operations`)

Requires `officer`, `dept_officer`, `analyst`, `authority`, or `admin`. Department Desk Officers (`dept_officer`) are isolated to their assigned department.

- `GET /api/v1/operations/incidents` & `GET /api/v1/operations/incidents/:id`
- `PATCH /api/v1/operations/incidents/:id/review` (`officer`, `dept_officer`, `authority`, `admin`) — Records human review/assignment and cascades linked report status.
- `GET /api/v1/operations/inspections`
- `POST /api/v1/operations/inspections` (`officer`, `admin`) — Logs 4-item field verification checklist.
- `PATCH /api/v1/operations/inspections/:id/verify` (`dept_officer`, `authority`, `admin`) — Department desk sign-off.
- `GET /api/v1/operations/analytics` — Live counts, `dataQuality`, DBSCAN clusters, and classifier evaluation scorecard.
- `GET /api/v1/operations/export.csv` (`analyst`, `authority`, `admin`) — Authenticated CSV export.
- `GET /api/v1/operations/officers` — Active assignable officers list.
- `POST /api/v1/operations/agent/query` — Permission-checked Decision Support Agent briefing.
- `GET /api/v1/operations/departments/performance` — Aggregate, PII-free department performance metrics. `dept_officer` is restricted to their own department; `citizen` is denied.
- `GET/POST /api/v1/operations/departments/category-mappings` — Mapping discovery and admin-only updates.
- `GET/POST/PATCH /api/v1/operations/sla-configs` — Admin-only versioned calendar-hour SLA configuration.

## Admin & Sync Endpoints

- `GET/POST/PATCH /api/v1/admin/users`, `POST /api/v1/admin/departments`, `GET/PATCH /api/v1/admin/data-sources`, `GET /api/v1/admin/audit-logs`, `GET/PATCH /api/v1/admin/settings`.
- `GET /api/v1/sync/schema-version`, `GET /api/v1/sync/pull`, `POST /api/v1/sync/push`.
