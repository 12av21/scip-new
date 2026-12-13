# Android ↔ Web Synchronization Design

## Current Architectural Boundary

- The native Android application (`/app`) currently persists state in a device-local **Room SQLite** database (`ScipRoomDatabase`).
- Because Room is device-local, Web and Android devices do **not** synchronize automatically out of the box.
- To prepare safe bidirectional synchronization without splitting truth across ad-hoc schemas, the SCIP Web Backend exposes the **Android Sync v1 Contract** (`/api/v1/sync/*`) backed by the shared SQL schema and `sync_checkpoints` table.

## Sync v1 Endpoints

1. `GET /api/v1/sync/schema-version`
   - Returns `{ contractVersion: 'v1.0.0', roomSchemaVersion: 1, entities: ['reports', 'incidents', 'inspections', 'notifications', 'audit_logs'], conflictPolicy: 'server-authoritative-updatedAt', syncMode: 'ready_for_mobile_client' }`.
2. `POST /api/v1/sync/push` (Authenticated)
   - Accepts `{ deviceId, reports[] }` (max 50 items per batch).
   - Validates ownership (`existing.citizenId === actor.id || actor.role === 'admin'`), upserts records into SQL, runs server-side TF-IDF/risk/duplicate analysis, updates `sync_checkpoints`, and logs `ANDROID_SYNC_PUSH`.
3. `GET /api/v1/sync/pull?since=<ISO8601>` (Authenticated)
   - Returns strictly RBAC- and department-scoped `reports`, `incidents`, and `notifications` updated at or after `since`.

## Verification Status

- Tested at the HTTP/database contract layer in `web/backend/tests/scip.test.ts` (`schema-version`, `push`, and incremental `pull`).
- Live network synchronization from a running Android emulator client was not executed in this container because no emulator/ADB runtime is attached.
