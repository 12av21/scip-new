-- Canonical SCIP PostgreSQL-compatible Shared Schema (v2 — Phase 10 parity)
-- Matches web/backend/src/db/database.ts SQLite runtime and Android Room v1 entities.
-- Apply manually against a real PostgreSQL 15+ database using psql:
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f web/backend/src/db/postgresSchema.sql

CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS departments (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  head_name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT NOT NULL,
  active_incidents_count INTEGER NOT NULL DEFAULT 0,
  categories_covered_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL CHECK (role IN ('citizen','officer','dept_officer','analyst','authority','admin')),
  department_id TEXT REFERENCES departments(id),
  department_name TEXT,
  phone TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
  email_verified INTEGER NOT NULL DEFAULT 1,
  phone_verified INTEGER NOT NULL DEFAULT 1,
  preferred_language TEXT NOT NULL DEFAULT 'EN' CHECK (preferred_language IN ('EN','HI')),
  password_hash TEXT,
  token_not_before_ms BIGINT NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS incidents (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  category_name TEXT NOT NULL,
  description TEXT NOT NULL,
  location_name TEXT NOT NULL,
  latitude DOUBLE PRECISION NOT NULL,
  longitude DOUBLE PRECISION NOT NULL,
  radius_meters INTEGER NOT NULL DEFAULT 150,
  report_ids_json TEXT NOT NULL DEFAULT '[]',
  severity_key TEXT NOT NULL,
  priority_code TEXT NOT NULL,
  confidence DOUBLE PRECISION NOT NULL,
  geographic_confidence DOUBLE PRECISION NOT NULL DEFAULT 0.85,
  evidence_confidence DOUBLE PRECISION NOT NULL DEFAULT 0.85,
  status_key TEXT NOT NULL,
  is_ai_generated INTEGER NOT NULL DEFAULT 1,
  human_reviewed INTEGER NOT NULL DEFAULT 0,
  reviewed_by TEXT,
  reviewed_at TEXT,
  review_notes TEXT,
  assigned_department_id TEXT REFERENCES departments(id),
  assigned_department_name TEXT,
  assigned_officer_id TEXT REFERENCES users(id),
  assigned_officer_name TEXT,
  resolution_notes TEXT,
  resolved_at TEXT,
  evidence_json TEXT NOT NULL DEFAULT '[]',
  state_id TEXT,
  district_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS reports (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  category_name TEXT NOT NULL,
  subcategory TEXT,
  location_name TEXT NOT NULL,
  latitude DOUBLE PRECISION NOT NULL,
  longitude DOUBLE PRECISION NOT NULL,
  citizen_id TEXT NOT NULL REFERENCES users(id),
  citizen_name TEXT NOT NULL,
  citizen_email TEXT NOT NULL,
  status_key TEXT NOT NULL,
  urgency_key TEXT NOT NULL,
  incident_id TEXT REFERENCES incidents(id) ON DELETE SET NULL,
  images_json TEXT NOT NULL DEFAULT '[]',
  state_id TEXT,
  district_id TEXT,
  sub_district_id TEXT,
  block_id TEXT,
  locality_id TEXT,
  pin_code TEXT,
  location_source_key TEXT NOT NULL,
  location_accuracy_meters DOUBLE PRECISION,
  address TEXT,
  landmark TEXT,
  geographic_confidence DOUBLE PRECISION NOT NULL DEFAULT 0.80,
  evidence_confidence DOUBLE PRECISION NOT NULL DEFAULT 0.75,
  data_integrity_status TEXT NOT NULL DEFAULT 'verified',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_analyses (
  report_id TEXT PRIMARY KEY REFERENCES reports(id) ON DELETE CASCADE,
  payload_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS inspections (
  id TEXT PRIMARY KEY,
  incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  officer_id TEXT NOT NULL REFERENCES users(id),
  officer_name TEXT NOT NULL,
  verified_status TEXT NOT NULL,
  observations TEXT NOT NULL,
  checklist_json TEXT NOT NULL,
  evidence_photos_json TEXT NOT NULL DEFAULT '[]',
  recommended_action TEXT NOT NULL,
  inspection_date TEXT NOT NULL,
  created_at TEXT NOT NULL,
  department_verified INTEGER NOT NULL DEFAULT 0,
  department_remarks TEXT,
  verified_by_officer_id TEXT,
  verified_by_officer_name TEXT,
  verified_at TEXT
);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  priority TEXT NOT NULL,
  is_read INTEGER NOT NULL DEFAULT 0,
  related_entity_id TEXT,
  related_entity_type TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  action TEXT NOT NULL,
  module TEXT NOT NULL,
  record_id TEXT,
  user_id TEXT NOT NULL,
  user_email TEXT NOT NULL,
  user_role_key TEXT NOT NULL,
  details TEXT NOT NULL,
  timestamp TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS data_sources (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  status TEXT NOT NULL,
  last_sync_at TEXT,
  record_count INTEGER NOT NULL DEFAULT 0,
  notes TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS system_settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sync_checkpoints (
  device_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  last_pulled_at TEXT NOT NULL,
  last_pushed_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sync_idempotency (
  idempotency_key TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id TEXT NOT NULL,
  response_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS deleted_records (
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  deleted_at TEXT NOT NULL,
  PRIMARY KEY (entity_type, entity_id)
);

CREATE TABLE IF NOT EXISTS revoked_tokens (
  nonce TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  expires_at_ms BIGINT NOT NULL,
  revoked_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS id_sequences (
  prefix TEXT PRIMARY KEY,
  last_value INTEGER NOT NULL DEFAULT 0
);

-- Indexes mirroring SQLite runtime
CREATE INDEX IF NOT EXISTS idx_reports_citizen ON reports(citizen_id);
CREATE INDEX IF NOT EXISTS idx_reports_status ON reports(status_key);
CREATE INDEX IF NOT EXISTS idx_reports_category ON reports(category_name);
CREATE INDEX IF NOT EXISTS idx_reports_updated ON reports(updated_at);
CREATE INDEX IF NOT EXISTS idx_reports_incident ON reports(incident_id);
CREATE INDEX IF NOT EXISTS idx_incidents_status ON incidents(status_key);
CREATE INDEX IF NOT EXISTS idx_incidents_dept ON incidents(assigned_department_id);
CREATE INDEX IF NOT EXISTS idx_incidents_officer ON incidents(assigned_officer_id);
CREATE INDEX IF NOT EXISTS idx_incidents_updated ON incidents(updated_at);
CREATE INDEX IF NOT EXISTS idx_inspections_incident ON inspections(incident_id);
CREATE INDEX IF NOT EXISTS idx_notifications_user_read ON notifications(user_id, is_read);
CREATE INDEX IF NOT EXISTS idx_audit_logs_timestamp ON audit_logs(timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON audit_logs(action);
CREATE INDEX IF NOT EXISTS idx_deleted_records_at ON deleted_records(deleted_at);
CREATE INDEX IF NOT EXISTS idx_revoked_tokens_exp ON revoked_tokens(expires_at_ms);

-- Append-only immutability trigger for audit_logs
CREATE OR REPLACE FUNCTION scip_block_audit_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs are append-only and immutable';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_audit_logs_no_update ON audit_logs;
CREATE TRIGGER trg_audit_logs_no_update
  BEFORE UPDATE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION scip_block_audit_mutation();

DROP TRIGGER IF EXISTS trg_audit_logs_no_delete ON audit_logs;
CREATE TRIGGER trg_audit_logs_no_delete
  BEFORE DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION scip_block_audit_mutation();

-- Phase 6: conversational AI + citizen response workflow (parity with SQLite migration v5)
CREATE TABLE IF NOT EXISTS ai_conversations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ai_conversations_user ON ai_conversations(user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS ai_messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user','assistant')),
  content TEXT NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ai_messages_conversation ON ai_messages(conversation_id, created_at ASC);

CREATE TABLE IF NOT EXISTS citizen_response_drafts (
  id TEXT PRIMARY KEY,
  report_id TEXT NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  drafted_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  content TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft','submitted_for_approval','approved','rejected')) DEFAULT 'draft',
  ai_generated INTEGER NOT NULL DEFAULT 0 CHECK (ai_generated IN (0,1)),
  ai_metadata_json TEXT,
  submitted_at TEXT,
  reviewed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TEXT,
  review_notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_citizen_response_drafts_report ON citizen_response_drafts(report_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_citizen_response_drafts_status ON citizen_response_drafts(status);

CREATE TABLE IF NOT EXISTS official_responses (
  id TEXT PRIMARY KEY,
  report_id TEXT NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  draft_id TEXT REFERENCES citizen_response_drafts(id) ON DELETE SET NULL,
  content TEXT NOT NULL,
  approved_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  approved_at TEXT NOT NULL,
  visible_to_citizen INTEGER NOT NULL DEFAULT 1 CHECK (visible_to_citizen IN (0,1)),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_official_responses_report ON official_responses(report_id, approved_at DESC);
