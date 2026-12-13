# Database Schema & Dual-Engine Storage Architecture

## Overview

SCIP maintains one canonical relational schema mirroring the Android Room entities (`ReportEntity`, `IncidentEntity`, `InspectionEntity`, `NotificationEntity`, `AuditLogEntity`, and Administrative Geography hierarchy) alongside server-side auth, governance, SLA/performance, sync, and conversational-AI tables across **30 relational tables**.

## Async Storage Abstraction (`ScipStore`)

All route handlers (`authRoutes`, `publicRoutes`, `citizenAndReportRoutes`, `operationsRoutes`, `adminAndSyncRoutes`, `assistantRoutes`), AI/analytics services, and startup/shutdown hooks operate exclusively through the asynchronous, strongly-typed `ScipStore` interface (`/web/backend/src/db/store.ts`):

- **PostgreSQL Runtime (`PostgresScipStore`)**: `/web/backend/src/db/postgresStore.ts` backed by `/web/backend/src/db/postgres.ts` (`pg.Pool` with SSL, connection/query timeouts, statement error/credential redaction, nested `SAVEPOINT` transaction support, and graceful pool drain on shutdown).
- **Local SQLite Runtime (`ScipDatabase`)**: `/web/backend/src/db/database.ts` backed by Node 22 built-in `node:sqlite` (`DatabaseSync`) with foreign keys (`PRAGMA foreign_keys = ON`) and parameterized `.prepare()` statements.

Engine selection is explicit via `SCIP_DB_CLIENT` (`postgres` | `sqlite`) and `DATABASE_URL` in `/web/backend/src/config/env.ts`:
- `SCIP_DB_CLIENT=postgres` requires a valid `DATABASE_URL` and fails fast on missing configuration or connection error — **never** falls back silently to SQLite.
- Production builds default `SCIP_DB_CLIENT` to `postgres`. Local dev/test defaults to `sqlite` unless `SCIP_DB_CLIENT=postgres` or `DATABASE_URL` is configured.

## Ordered PostgreSQL Migrations (`v1`–`v5`)

PostgreSQL schema provisioning is handled by `/web/backend/src/db/postgresMigrations.ts` (`runPostgresMigrations`):
- Protected by PostgreSQL session advisory lock (`pg_advisory_lock(8421077)`) for safe concurrent startup.
- Inspects `information_schema.tables` and `information_schema.columns` before altering structures.
- Executes each version (`v1` through `v5`) inside an explicit `BEGIN`/`COMMIT` transaction and writes the `schema_migrations` row **only after successful completion**. Failed migrations `ROLLBACK` without recording false versions and never drop unrelated tables.
- `/web/backend/src/db/postgresSchema.sql` contains reference DDL with **no** hardcoded `schema_migrations` inserts.

| Version | Migration Name | Scope |
| :--- | :--- | :--- |
| `v1` | `core_civic_schema` | `schema_migrations`, `departments`, `users`, `incidents`, `reports`, `ai_analyses`, `priority_assessments`, `officer_decisions`, `inspections`, `notifications`, `audit_logs` (immutable triggers), `data_sources`, `system_settings` |
| `v2` | `sync_and_auth_revocation` | `sync_checkpoints`, `sync_idempotency`, `deleted_records`, `revoked_tokens`, `id_sequences` |
| `v3` | `department_performance_and_sla` | `department_category_mappings`, `report_department_attributions`, `lifecycle_events`, `assignment_history`, `sla_configs`, mapping/attribution history tables, `first_human_responses`, and backfill attribution/lifecycle rows |
| `v4` | `conversational_ai_and_official_responses` | `ai_conversations`, `ai_messages`, `citizen_response_drafts`, `official_responses` |
| `v5` | `integrity_and_analytics_indexes` | Operational, sync, lifecycle, attribution, SLA, and timestamp indexes |

## Clean vs. Synthetic Demo Seeding

`PostgresScipStore.seedIfEmpty()` and CLI `/web/backend/src/db/initPostgres.ts` (`--clean` / `--demo`) support two explicit modes controlled by `SCIP_SEED_DEMO_DATA`:
- **Clean Mode** (`SCIP_SEED_DEMO_DATA=false`, default when `NODE_ENV=production`): Inserts only essential reference baselines (`departments`, default `department_category_mappings`, `system_settings`, clean channel `data_sources`, and initial `ADMIN_INIT_REQUIRED` audit entry). Never creates fake citizen reports, incidents, or demo user accounts.
- **Demo Mode** (`SCIP_SEED_DEMO_DATA=true`, default in non-production dev/test): Also seeds synthetic demo accounts (`USR-CIT-01`, `USR-OFF-01`, etc.), reports, incidents, and tagged `[SYNTHETIC_DEMO]` records via `INSERT ... ON CONFLICT DO NOTHING` — never overwriting existing user-created or admin records, and recording `seed_manifest` in `system_settings`.
- **No Hardcoded Admin Password**: In both modes, `USR-ADMIN-01` has `password_hash = NULL` until an operator completes `/api/v1/auth/bootstrap-admin` (or configures `SCIP_ADMIN_PASSCODE`).

## Core Tables (30 Total)

| Table | Purpose | Notes |
| :--- | :--- | :--- |
| `schema_migrations` | Ordered applied schema migration ledger | Written transactionally on commit only |
| `departments` | Municipal codes (`WTR`, `PWD`, `MSW`, `ELEC`, etc.), SLAs & categories | Seeded in clean & demo modes |
| `users` | Auth credentials (`scrypt` hash), RBAC role, department link, status | Admin seeded without hardcoded password |
| `incidents` | Clustered or verified civic incidents (`priority`, `human_reviewed`, assignments) | Mirrors Android `IncidentEntity` |
| `reports` | Citizen observations with geo/evidence confidence & integrity status | Mirrors Android `ReportEntity` |
| `ai_analyses` | Persisted TF-IDF classification, keywords, entities, duplicates, risk breakdown | Mirrors Android `AIAnalysis` |
| `priority_assessments` | Versioned AI severity/urgency/priority assessments | Audit-linked |
| `officer_decisions` | Officer accept/override decisions on priority assessments | Jurisdiction-checked |
| `inspections` | Field officer checklist dockets + department desk verification remarks | Mirrors Android `InspectionEntity` |
| `notifications` | User-scoped alerts for submissions and workflow updates | Mirrors Android `NotificationEntity` |
| `audit_logs` | Immutable security, RBAC denial, review, export, and sync audit records | Protected by PostgreSQL BEFORE UPDATE/DELETE trigger |
| `data_sources` | Ingestion channel registry (`active`/`paused`) | Clean mode marks `manual_intake` vs simulated adapters |
| `system_settings` | DBSCAN thresholds, citizen registration toggle, AI notice, `seed_manifest` | JSONB-backed (`settings_json` / columns) |
| `sync_checkpoints` | Per-device `last_pulled_at` and `last_pushed_at` timestamps | Supports Android Sync v1 |
| `sync_idempotency` | Cached idempotent batch responses keyed by `(idempotency_key, user_id)` | Prevents duplicate sync pushes |
| `deleted_records` | Tombstones for withdrawn reports returned by `/sync/pull` | Scoped per owner for citizens |
| `revoked_tokens` | Signed JWT revocation blacklist checked on every authenticated request | Cleaned periodically on expiry |
| `id_sequences` | Atomic counter sequences (`REP-2026-`, `INC-2026-`) | Concurrency-safe `ON CONFLICT DO UPDATE` |
| `department_category_mappings` | Active category-to-department ownership with effective dates | Used for jurisdiction & analytics |
| `department_category_mapping_history` | Historical category mapping audit trail | Append-only |
| `report_department_attributions` | Explicit current report department attribution and provenance | Backfilled cleanly in `v3` |
| `report_department_attribution_history` | Historical report attribution changes | Append-only |
| `lifecycle_events` | Structured report/incident lifecycle and human-response events | Drives performance analytics |
| `assignment_history` | Department/officer assignment transitions with reason and actor | Audit trail |
| `sla_configs` | Versioned calendar-hour department/category SLA targets and effective dates | Admin-configured |
| `first_human_responses` | First human triage timestamps per report/incident | Drives SLA response metrics |
| `ai_conversations` | User-owned conversational AI threads | Strict owner access check |
| `ai_messages` | Ordered chat turns with grounded metadata JSON | Transactional pairs |
| `citizen_response_drafts` | Officer-drafted or AI-assisted citizen response drafts | Dual-control submit/approve |
| `official_responses` | Approved citizen-facing official responses | Published only after approval |
