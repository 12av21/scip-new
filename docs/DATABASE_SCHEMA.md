# Database Schema & Parity Architecture

## Overview

SCIP maintains one canonical relational schema mirroring the Android Room entities (`ReportEntity`, `IncidentEntity`, `InspectionEntity`, `NotificationEntity`, `AuditLogEntity`, and Administrative Geography hierarchy) plus server-only operational tables (`users`, `departments`, `ai_analyses`, `data_sources`, `system_settings`, `sync_checkpoints`).

## Canonical PostgreSQL DDL vs. Container SQLite Runtime

- **Target PostgreSQL Schema**: `/web/backend/src/db/postgresSchema.sql` contains PostgreSQL DDL using `TEXT`, `INTEGER`, `DOUBLE PRECISION`, `BOOLEAN`, and `JSONB` columns with foreign-key cascades and indexes.
- **Executed SQLite Runtime**: Because PostgreSQL is not installed in the execution container, `/web/backend/src/db/database.ts` runs the equivalent relational DDL on Node 22 built-in `node:sqlite` (`DatabaseSync`) with foreign keys (`PRAGMA foreign_keys = ON`) and parameterized `.prepare()` statements.

## Core Tables

| Table | Purpose | Parity with Android Room |
| :--- | :--- | :--- |
| `users` | Auth credentials (`scrypt` hash), RBAC role, department link, status | Extends Android `UserPersona` |
| `departments` | Municipal codes (`WTR`, `PWD`, `MSW`, `ELEC`), SLAs & categories | Matches `MunicipalDirectory` |
| `incidents` | Clustered or verified civic incidents (`priority`, `human_reviewed`, assignments) | Mirrors `IncidentEntity` |
| `reports` | Citizen observations with geo confidence, evidence confidence, integrity status | Mirrors `ReportEntity` |
| `ai_analyses` | Persisted TF-IDF classification, keywords, entities, duplicates, risk breakdown | Mirrors `AIAnalysis` |
| `inspections` | Field officer checklist dockets + department desk verification remarks | Mirrors `InspectionEntity` |
| `notifications` | User-scoped alerts for submissions and workflow updates | Mirrors `NotificationEntity` |
| `audit_logs` | Security, RBAC denial, review, export, and sync audit records | Mirrors `AuditLogEntity` |
| `data_sources` | Ingestion channel registry (`active`/`paused`) | Web/Ops governance |
| `system_settings` | DBSCAN thresholds, citizen registration toggle, AI notice | Web/Ops governance |
| `sync_checkpoints` | Per-device `last_pulled_at` and `last_pushed_at` timestamps | Supports Android Sync v1 |

## Department Performance Tables

| Table | Purpose |
| :--- | :--- |
| `department_category_mappings` | Persisted category-to-department ownership with active/effective-date fields |
| `department_category_mapping_history` | Historical mapping changes |
| `report_department_attributions` | Explicit current report department attribution and legacy/migration provenance |
| `report_department_attribution_history` | Historical report attribution changes |
| `lifecycle_events` | Structured report/incident lifecycle and human-response events |
| `assignment_history` | Department/officer assignment changes with reason and actor |
| `sla_configs` | Versioned calendar-hour department/category SLA targets and effective dates |
