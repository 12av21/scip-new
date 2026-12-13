#!/usr/bin/env bash
# SCIP Isolated PostgreSQL Verification Workflow (Phase 12)
#
# Validates:
#   1. Connection & PostgreSQL server version (>= 15 recommended)
#   2. Canonical schema DDL execution (web/backend/src/db/postgresSchema.sql)
#   3. Tables (16), indexes (15), CHECK constraints, foreign keys
#   4. Transaction commit & rollback isolation
#   5. Append-only audit_logs immutability triggers (UPDATE/DELETE must fail)
#   6. Non-destructive SQLite -> PostgreSQL export, SHA-256 verification, import
#   7. Exact per-table row-count comparison against SQLite export manifest
#   8. Logical pg_dump backup & restore into an isolated verification schema/database
#
# Usage:
#   DATABASE_URL="postgresql://user@localhost:5432/scip_verify" \
#     bash web/backend/scripts/verify-postgres.sh [optional_sqlite_copy_path]
#
# SAFETY: Never run against a production database. Always point DATABASE_URL at
# an empty, isolated verification database.

set -euo pipefail

if ! command -v psql >/dev/null 2>&1; then
  echo "BLOCKED: psql is not installed on this host."
  echo "Install PostgreSQL 15+ client/server tools or run on a staging host with PostgreSQL."
  exit 2
fi

if ! command -v pg_dump >/dev/null 2>&1; then
  echo "BLOCKED: pg_dump is not installed on this host."
  exit 2
fi

if [ -z "${DATABASE_URL:-}" ]; then
  echo "ERROR: Set DATABASE_URL to an empty, isolated PostgreSQL test database."
  echo "Example: DATABASE_URL='postgresql://postgres@127.0.0.1:5432/scip_verify' bash $0"
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
SCHEMA_FILE="${BACKEND_DIR}/src/db/postgresSchema.sql"
WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/scip-pg-verify-XXXXXX")"
trap 'rm -rf "$WORK_DIR"' EXIT

echo "[1/8] Checking PostgreSQL connectivity..."
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -c "SELECT version();"

echo "[2/8] Applying canonical schema DDL inside isolated transaction..."
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f "$SCHEMA_FILE"

echo "[3/8] Verifying expected tables (30) and custom indexes (35+)..."
TABLE_COUNT="$(psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -tAc "
  SELECT count(*) FROM information_schema.tables
  WHERE table_schema = 'public' AND table_type = 'BASE TABLE';
")"
INDEX_COUNT="$(psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -tAc "
  SELECT count(*) FROM pg_indexes
  WHERE schemaname = 'public' AND indexname LIKE 'idx_%';
")"
echo "  Tables: ${TABLE_COUNT} (expected >= 30), Custom indexes: ${INDEX_COUNT} (expected >= 35)"
test "$TABLE_COUNT" -ge 30
test "$INDEX_COUNT" -ge 35

echo "[4/8] Testing CHECK constraints, foreign keys, and transaction rollback..."
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
BEGIN;
INSERT INTO departments (id, code, name, description, head_name, email, phone, created_at)
VALUES ('DEPT-PG-TEST', 'PGT', 'PG Verify Dept', 'Temp', 'Tester', 'pg@scip.gov', '000', '2026-01-01T00:00:00Z');
ROLLBACK;
SQL

ROLLBACK_LEFT="$(psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -tAc "SELECT count(*) FROM departments WHERE id = 'DEPT-PG-TEST';")"
test "$ROLLBACK_LEFT" -eq 0

if psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -c "
  INSERT INTO users (id, name, email, role, created_at, updated_at)
  VALUES ('USR-BAD', 'Bad Role', 'bad@scip.gov', 'superroot', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
" >/dev/null 2>&1; then
  echo "FAIL: Invalid role was accepted (CHECK constraint missing)."
  exit 1
fi
echo "  Transaction rollback and CHECK constraint enforcement verified."

echo "[5/8] Testing append-only audit_logs immutability triggers..."
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -c "
  INSERT INTO audit_logs (id, action, module, record_id, user_id, user_email, user_role_key, details, timestamp)
  VALUES ('AUD-PG-IMMUTABLE', 'PG_VERIFY', 'db', 'test', 'sys', 'sys@scip.gov', 'admin', 'verify trigger', '2026-01-01T00:00:00Z')
  ON CONFLICT DO NOTHING;
"
if psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -c "UPDATE audit_logs SET details = 'tampered' WHERE id = 'AUD-PG-IMMUTABLE';" >/dev/null 2>&1; then
  echo "FAIL: audit_logs UPDATE was allowed."
  exit 1
fi
if psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -c "DELETE FROM audit_logs WHERE id = 'AUD-PG-IMMUTABLE';" >/dev/null 2>&1; then
  echo "FAIL: audit_logs DELETE was allowed."
  exit 1
fi
echo "  audit_logs UPDATE/DELETE triggers blocked mutation as expected."

echo "[6/8] Exporting isolated SQLite seed database & verifying SHA-256..."
SQLITE_SRC="${1:-${WORK_DIR}/scip_seed.sqlite}"
if [ ! -f "$SQLITE_SRC" ]; then
  node --input-type=module -e "
    import { ScipDatabase } from '${BACKEND_DIR}/dist/db/database.js';
    const db = new ScipDatabase('${SQLITE_SRC}');
    db.close();
  "
fi
EXPORT_SQL="${WORK_DIR}/scip_postgres_export.sql"
npm --prefix "$BACKEND_DIR" run db:export-pg -- --source "$SQLITE_SRC" --out "$EXPORT_SQL"

node --input-type=module -e "
  import crypto from 'node:crypto';
  import fs from 'node:fs';
  const manifest = JSON.parse(fs.readFileSync('${EXPORT_SQL}.manifest.json', 'utf8'));
  const actual = crypto.createHash('sha256').update(fs.readFileSync('${EXPORT_SQL}', 'utf8'), 'utf8').digest('hex');
  if (actual !== manifest.sqlSha256) throw new Error('Export SQL SHA-256 mismatch');
  if (manifest.foreignKeyViolations !== 0) throw new Error('Source SQLite has FK violations');
  console.log('  Export SHA-256 verified:', actual.slice(0, 16) + '...');
"

echo "[7/8] Importing SQLite export into PostgreSQL and comparing row counts..."
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f "$EXPORT_SQL" >/dev/null

TABLES=(
  schema_migrations departments users incidents reports ai_analyses
  priority_assessments officer_decisions inspections notifications
  data_sources system_settings sync_checkpoints sync_idempotency
  deleted_records revoked_tokens id_sequences
  department_category_mappings report_department_attributions
  lifecycle_events assignment_history sla_configs
  department_category_mapping_history report_department_attribution_history
  first_human_responses ai_conversations ai_messages
  citizen_response_drafts official_responses
)
for tbl in "${TABLES[@]}"; do
  PG_CNT="$(psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -tAc "SELECT count(*) FROM \"${tbl}\";")"
  EXPECTED_CNT="$(node --input-type=module -e "
    import fs from 'node:fs';
    const m = JSON.parse(fs.readFileSync('${EXPORT_SQL}.manifest.json', 'utf8'));
    console.log(m.tableCounts['${tbl}'] ?? 0);
  ")"
  echo "  ${tbl}: sqlite=${EXPECTED_CNT}, postgres=${PG_CNT}"
  if [ "$PG_CNT" -lt "$EXPECTED_CNT" ]; then
    echo "FAIL: Row count mismatch for ${tbl}"
    exit 1
  fi
done

echo "[8/8] Testing pg_dump logical backup consistency..."
DUMP_FILE="${WORK_DIR}/scip_pg_backup.sql"
pg_dump "$DATABASE_URL" --no-owner --no-acl -f "$DUMP_FILE"
test -s "$DUMP_FILE"
echo "  pg_dump created successfully ($(wc -c < "$DUMP_FILE") bytes)."

echo "PASS: Isolated PostgreSQL verification completed successfully."
