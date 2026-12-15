import type { PoolClient } from 'pg';
import { REPORT_CATEGORIES } from '../models/types.js';
import type { ScipPostgresPool } from './postgres.js';

const MIGRATION_ADVISORY_LOCK_KEY = 8421077;

export const REQUIRED_SCIP_TABLES = [
  'schema_migrations',
  'departments',
  'users',
  'incidents',
  'reports',
  'ai_analyses',
  'priority_assessments',
  'officer_decisions',
  'inspections',
  'notifications',
  'audit_logs',
  'data_sources',
  'system_settings',
  'sync_checkpoints',
  'sync_idempotency',
  'deleted_records',
  'revoked_tokens',
  'id_sequences',
  'department_category_mappings',
  'report_department_attributions',
  'lifecycle_events',
  'assignment_history',
  'sla_configs',
  'department_category_mapping_history',
  'report_department_attribution_history',
  'first_human_responses',
  'ai_conversations',
  'ai_messages',
  'citizen_response_drafts',
  'official_responses',
  'verification_challenges',
] as const;

export interface PostgresMigrationRecord {
  version: number;
  name: string;
  appliedAt: string;
}

export interface PostgresMigrationResult {
  appliedVersions: number[];
  newlyAppliedVersions: number[];
  currentVersion: number;
  presentTables: string[];
  missingTables: string[];
}

async function listPublicTables(client: PoolClient): Promise<Set<string>> {
  const res = await client.query<{ table_name: string }>(
    `SELECT table_name
     FROM information_schema.tables
     WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`
  );
  return new Set(res.rows.map((r) => String(r.table_name)));
}

async function listTableColumns(client: PoolClient, tableName: string): Promise<Set<string>> {
  const res = await client.query<{ column_name: string }>(
    `SELECT column_name
     FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = $1`,
    [tableName]
  );
  return new Set(res.rows.map((r) => String(r.column_name)));
}

async function readAppliedMigrations(client: PoolClient, existingTables: Set<string>): Promise<Set<number>> {
  if (!existingTables.has('schema_migrations')) {
    return new Set();
  }
  const res = await client.query<{ version: number }>('SELECT version FROM schema_migrations ORDER BY version ASC');
  return new Set(res.rows.map((r) => Number(r.version)));
}

async function runMigrationTransaction(
  client: PoolClient,
  version: number,
  name: string,
  fn: (c: PoolClient, now: string) => Promise<void>
): Promise<void> {
  const now = new Date().toISOString();
  await client.query('BEGIN');
  try {
    await fn(client, now);
    await client.query(
      `INSERT INTO schema_migrations (version, name, applied_at)
       VALUES ($1, $2, $3)
       ON CONFLICT (version) DO NOTHING`,
      [version, name, now]
    );
    await client.query('COMMIT');
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // Ignore rollback errors if connection already aborted.
    }
    throw err;
  }
}

/**
 * Runs idempotent, advisory-locked, transactional PostgreSQL migrations (v1..v5).
 * Inspects existing public tables & columns first, never drops tables or data,
 * and records each version in `schema_migrations` only after successful execution.
 */
export async function runPostgresMigrations(pg: ScipPostgresPool): Promise<PostgresMigrationResult> {
  return pg.withClient(async (client) => {
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_ADVISORY_LOCK_KEY]);
    try {
      let existingTables = await listPublicTables(client);
      const applied = await readAppliedMigrations(client, existingTables);
      const newlyAppliedVersions: number[] = [];

      if (!applied.has(1)) {
        await runMigrationTransaction(client, 1, 'initial_shared_schema', async (c) => {
          await c.query(`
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

            CREATE TABLE IF NOT EXISTS priority_assessments (
              id TEXT PRIMARY KEY,
              report_id TEXT NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
              priority TEXT NOT NULL,
              severity TEXT NOT NULL,
              urgency TEXT NOT NULL,
              confidence DOUBLE PRECISION NOT NULL,
              factors_json TEXT NOT NULL,
              evidence_json TEXT NOT NULL,
              explanation TEXT NOT NULL,
              recommended_action TEXT NOT NULL,
              assessment_version TEXT NOT NULL,
              processing_status TEXT NOT NULL,
              review_status TEXT NOT NULL,
              created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS officer_decisions (
              id TEXT PRIMARY KEY,
              report_id TEXT NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
              officer_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
              decision_type TEXT NOT NULL CHECK (decision_type IN ('accepted', 'overridden')),
              ai_assessment_id TEXT REFERENCES priority_assessments(id) ON DELETE SET NULL,
              ai_recommended_priority TEXT,
              operational_priority TEXT NOT NULL CHECK (operational_priority IN ('P0', 'P1', 'P2', 'P3')),
              override_reason TEXT,
              created_at TEXT NOT NULL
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

            CREATE INDEX IF NOT EXISTS idx_reports_citizen ON reports(citizen_id);
            CREATE INDEX IF NOT EXISTS idx_reports_status ON reports(status_key);
            CREATE INDEX IF NOT EXISTS idx_reports_category ON reports(category_name);
            CREATE INDEX IF NOT EXISTS idx_reports_updated ON reports(updated_at);
            CREATE INDEX IF NOT EXISTS idx_reports_incident ON reports(incident_id);
            CREATE INDEX IF NOT EXISTS idx_priority_assessments_report_created ON priority_assessments(report_id, created_at DESC);
            CREATE INDEX IF NOT EXISTS idx_officer_decisions_report_id ON officer_decisions(report_id);
            CREATE INDEX IF NOT EXISTS idx_officer_decisions_officer_id ON officer_decisions(officer_id);
            CREATE INDEX IF NOT EXISTS idx_officer_decisions_report_created ON officer_decisions(report_id, created_at DESC);
            CREATE INDEX IF NOT EXISTS idx_incidents_status ON incidents(status_key);
            CREATE INDEX IF NOT EXISTS idx_incidents_dept ON incidents(assigned_department_id);
            CREATE INDEX IF NOT EXISTS idx_incidents_officer ON incidents(assigned_officer_id);
            CREATE INDEX IF NOT EXISTS idx_incidents_updated ON incidents(updated_at);
            CREATE INDEX IF NOT EXISTS idx_inspections_incident ON inspections(incident_id);
            CREATE INDEX IF NOT EXISTS idx_notifications_user_read ON notifications(user_id, is_read);
            CREATE INDEX IF NOT EXISTS idx_audit_logs_timestamp ON audit_logs(timestamp DESC);
            CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON audit_logs(action);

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
          `);
        });
        newlyAppliedVersions.push(1);
        applied.add(1);
      }

      if (!applied.has(2)) {
        await runMigrationTransaction(
          client,
          2,
          'phase10_sync_idempotency_tombstones_token_revocation',
          async (c) => {
            const userCols = await listTableColumns(c, 'users');
            if (!userCols.has('token_not_before_ms')) {
              await c.query('ALTER TABLE users ADD COLUMN token_not_before_ms BIGINT NOT NULL DEFAULT 0');
            }
            await c.query(`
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

              CREATE INDEX IF NOT EXISTS idx_deleted_records_at ON deleted_records(deleted_at);
              CREATE INDEX IF NOT EXISTS idx_revoked_tokens_exp ON revoked_tokens(expires_at_ms);
            `);
          }
        );
        newlyAppliedVersions.push(2);
        applied.add(2);
      }

      if (!applied.has(3)) {
        await runMigrationTransaction(client, 3, 'department_performance_intelligence', async (c, now) => {
          await c.query(`
            CREATE TABLE IF NOT EXISTS department_category_mappings (
              category_name TEXT PRIMARY KEY,
              department_id TEXT NOT NULL REFERENCES departments(id) ON DELETE RESTRICT,
              source TEXT NOT NULL DEFAULT 'canonical',
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL,
              updated_by TEXT REFERENCES users(id) ON DELETE SET NULL
            );
            CREATE INDEX IF NOT EXISTS idx_department_category_mappings_department
              ON department_category_mappings(department_id);

            CREATE TABLE IF NOT EXISTS report_department_attributions (
              report_id TEXT PRIMARY KEY REFERENCES reports(id) ON DELETE CASCADE,
              department_id TEXT NOT NULL REFERENCES departments(id) ON DELETE RESTRICT,
              source TEXT NOT NULL CHECK (source IN ('legacy_unknown','category_mapping','manual')),
              migration_derived INTEGER NOT NULL DEFAULT 0 CHECK (migration_derived IN (0,1)),
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL,
              CHECK (migration_derived = 0 OR source = 'legacy_unknown')
            );
            CREATE INDEX IF NOT EXISTS idx_report_department_attributions_department
              ON report_department_attributions(department_id, report_id);

            CREATE TABLE IF NOT EXISTS lifecycle_events (
              id TEXT PRIMARY KEY,
              entity_type TEXT NOT NULL CHECK (entity_type IN ('report','incident')),
              entity_id TEXT NOT NULL,
              event_type TEXT NOT NULL CHECK (length(event_type) BETWEEN 1 AND 64),
              from_status TEXT,
              to_status TEXT,
              department_id TEXT REFERENCES departments(id) ON DELETE SET NULL,
              actor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
              actor_role TEXT,
              is_human INTEGER NOT NULL DEFAULT 0 CHECK (is_human IN (0,1)),
              event_at TEXT NOT NULL,
              metadata_json TEXT NOT NULL DEFAULT '{}'
            );
            CREATE INDEX IF NOT EXISTS idx_lifecycle_events_entity_time
              ON lifecycle_events(entity_type, entity_id, event_at);
            CREATE INDEX IF NOT EXISTS idx_lifecycle_events_department_time
              ON lifecycle_events(department_id, event_at);
            CREATE INDEX IF NOT EXISTS idx_lifecycle_events_type_time
              ON lifecycle_events(event_type, event_at);

            CREATE TABLE IF NOT EXISTS assignment_history (
              id TEXT PRIMARY KEY,
              incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
              assignment_type TEXT NOT NULL CHECK (assignment_type IN ('department','officer')),
              from_assignee_id TEXT,
              to_assignee_id TEXT,
              actor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
              assigned_at TEXT NOT NULL,
              CHECK (from_assignee_id IS NULL OR length(from_assignee_id) > 0),
              CHECK (to_assignee_id IS NULL OR length(to_assignee_id) > 0),
              CHECK (from_assignee_id IS DISTINCT FROM to_assignee_id)
            );
            CREATE INDEX IF NOT EXISTS idx_assignment_history_incident_time
              ON assignment_history(incident_id, assigned_at);
            CREATE INDEX IF NOT EXISTS idx_assignment_history_assignee_time
              ON assignment_history(assignment_type, to_assignee_id, assigned_at);

            CREATE TABLE IF NOT EXISTS sla_configs (
              id TEXT PRIMARY KEY,
              department_id TEXT NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
              category_name TEXT REFERENCES department_category_mappings(category_name) ON DELETE RESTRICT,
              scope_key TEXT NOT NULL UNIQUE,
              response_target_hours DOUBLE PRECISION NOT NULL CHECK (response_target_hours > 0),
              resolution_target_hours DOUBLE PRECISION NOT NULL CHECK (resolution_target_hours > 0),
              enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL,
              updated_by TEXT REFERENCES users(id) ON DELETE SET NULL
            );
            CREATE INDEX IF NOT EXISTS idx_sla_configs_department_enabled
              ON sla_configs(department_id, enabled);
          `);

          for (const category of REPORT_CATEGORIES) {
            await c.query(
              `INSERT INTO department_category_mappings
                 (category_name, department_id, source, created_at, updated_at, updated_by)
               SELECT $1, $2, 'canonical', $3, $4, NULL
               WHERE EXISTS (SELECT 1 FROM departments WHERE id = $5)
               ON CONFLICT (category_name) DO NOTHING`,
              [category.displayName, category.deptId, now, now, category.deptId]
            );
          }
        });
        newlyAppliedVersions.push(3);
        applied.add(3);
      }

      if (!applied.has(4)) {
        await runMigrationTransaction(
          client,
          4,
          'department_performance_history_and_effective_dates',
          async (c) => {
            const mappingCols = await listTableColumns(c, 'department_category_mappings');
            if (!mappingCols.has('active')) {
              await c.query('ALTER TABLE department_category_mappings ADD COLUMN active INTEGER NOT NULL DEFAULT 1');
            }
            if (!mappingCols.has('effective_from')) {
              await c.query('ALTER TABLE department_category_mappings ADD COLUMN effective_from TEXT');
            }
            if (!mappingCols.has('effective_to')) {
              await c.query('ALTER TABLE department_category_mappings ADD COLUMN effective_to TEXT');
            }
            await c.query(`
              UPDATE department_category_mappings
              SET effective_from = COALESCE(effective_from, created_at),
                  effective_to = COALESCE(effective_to, NULL)
              WHERE effective_from IS NULL
            `);

            const slaCols = await listTableColumns(c, 'sla_configs');
            if (!slaCols.has('time_basis')) {
              await c.query("ALTER TABLE sla_configs ADD COLUMN time_basis TEXT NOT NULL DEFAULT 'calendar_hours'");
            }
            if (!slaCols.has('effective_from')) {
              await c.query('ALTER TABLE sla_configs ADD COLUMN effective_from TEXT');
            }
            if (!slaCols.has('effective_to')) {
              await c.query('ALTER TABLE sla_configs ADD COLUMN effective_to TEXT');
            }
            if (!slaCols.has('version')) {
              await c.query('ALTER TABLE sla_configs ADD COLUMN version INTEGER NOT NULL DEFAULT 1');
            }
            await c.query(`
              UPDATE sla_configs
              SET effective_from = COALESCE(effective_from, created_at),
                  effective_to = COALESCE(effective_to, NULL),
                  time_basis = 'calendar_hours',
                  version = CASE WHEN version < 1 THEN 1 ELSE version END
            `);

            const assignmentCols = await listTableColumns(c, 'assignment_history');
            if (!assignmentCols.has('reason')) {
              await c.query('ALTER TABLE assignment_history ADD COLUMN reason TEXT');
            }

            await c.query(`
              CREATE TABLE IF NOT EXISTS department_category_mapping_history (
                id TEXT PRIMARY KEY,
                category_name TEXT NOT NULL,
                previous_department_id TEXT,
                new_department_id TEXT NOT NULL,
                active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
                effective_from TEXT NOT NULL,
                effective_to TEXT,
                actor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
                changed_at TEXT NOT NULL
              );
              CREATE INDEX IF NOT EXISTS idx_department_mapping_history_category
                ON department_category_mapping_history(category_name, changed_at);

              CREATE TABLE IF NOT EXISTS report_department_attribution_history (
                id TEXT PRIMARY KEY,
                report_id TEXT NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
                previous_department_id TEXT,
                new_department_id TEXT,
                source TEXT NOT NULL,
                migration_derived INTEGER NOT NULL DEFAULT 0,
                actor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
                changed_at TEXT NOT NULL,
                reason TEXT
              );
              CREATE INDEX IF NOT EXISTS idx_report_attribution_history_report
                ON report_department_attribution_history(report_id, changed_at);

              CREATE TABLE IF NOT EXISTS first_human_responses (
                entity_type TEXT NOT NULL CHECK (entity_type IN ('report','incident')),
                entity_id TEXT NOT NULL,
                lifecycle_event_id TEXT NOT NULL REFERENCES lifecycle_events(id) ON DELETE RESTRICT,
                responder_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
                department_id TEXT REFERENCES departments(id) ON DELETE SET NULL,
                responded_at TEXT NOT NULL,
                PRIMARY KEY (entity_type, entity_id)
              );
              CREATE INDEX IF NOT EXISTS idx_first_human_responses_department
                ON first_human_responses(department_id, responded_at);

              CREATE INDEX IF NOT EXISTS idx_department_category_mappings_active
                ON department_category_mappings(active, effective_from, effective_to);
              CREATE INDEX IF NOT EXISTS idx_sla_configs_effective
                ON sla_configs(department_id, enabled, effective_from, effective_to);
            `);
          }
        );
        newlyAppliedVersions.push(4);
        applied.add(4);
      }

      if (!applied.has(5)) {
        await runMigrationTransaction(client, 5, 'ai_conversations_and_citizen_responses', async (c) => {
          // Also idempotently ensure priority_assessments & officer_decisions in case upgrading from an earlier partial PG schema
          await c.query(`
            CREATE TABLE IF NOT EXISTS priority_assessments (
              id TEXT PRIMARY KEY,
              report_id TEXT NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
              priority TEXT NOT NULL,
              severity TEXT NOT NULL,
              urgency TEXT NOT NULL,
              confidence DOUBLE PRECISION NOT NULL,
              factors_json TEXT NOT NULL,
              evidence_json TEXT NOT NULL,
              explanation TEXT NOT NULL,
              recommended_action TEXT NOT NULL,
              assessment_version TEXT NOT NULL,
              processing_status TEXT NOT NULL,
              review_status TEXT NOT NULL,
              created_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_priority_assessments_report_created
              ON priority_assessments(report_id, created_at DESC);

            CREATE TABLE IF NOT EXISTS officer_decisions (
              id TEXT PRIMARY KEY,
              report_id TEXT NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
              officer_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
              decision_type TEXT NOT NULL CHECK (decision_type IN ('accepted', 'overridden')),
              ai_assessment_id TEXT REFERENCES priority_assessments(id) ON DELETE SET NULL,
              ai_recommended_priority TEXT,
              operational_priority TEXT NOT NULL CHECK (operational_priority IN ('P0', 'P1', 'P2', 'P3')),
              override_reason TEXT,
              created_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_officer_decisions_report_id ON officer_decisions(report_id);
            CREATE INDEX IF NOT EXISTS idx_officer_decisions_officer_id ON officer_decisions(officer_id);
            CREATE INDEX IF NOT EXISTS idx_officer_decisions_report_created ON officer_decisions(report_id, created_at DESC);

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
          `);
        });
        newlyAppliedVersions.push(5);
        applied.add(5);
      }

      if (!applied.has(6)) {
        await runMigrationTransaction(client, 6, 'verification_challenges_and_integrity', async (c) => {
          await c.query(`
            CREATE TABLE IF NOT EXISTS verification_challenges (
              id TEXT PRIMARY KEY,
              user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
              channel TEXT NOT NULL CHECK (channel IN ('email', 'sms')),
              target_masked TEXT NOT NULL,
              code_hash TEXT NOT NULL,
              attempts INTEGER NOT NULL DEFAULT 0,
              max_attempts INTEGER NOT NULL DEFAULT 5,
              expires_at TEXT NOT NULL,
              resend_available_at TEXT NOT NULL,
              consumed_at TEXT,
              created_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_verification_challenges_user
              ON verification_challenges(user_id, channel, created_at DESC);
          `);
        });
        newlyAppliedVersions.push(6);
        applied.add(6);
      }

      existingTables = await listPublicTables(client);
      const presentTables = REQUIRED_SCIP_TABLES.filter((t) => existingTables.has(t));
      const missingTables = REQUIRED_SCIP_TABLES.filter((t) => !existingTables.has(t));
      const appliedVersions = Array.from(applied).sort((a, b) => a - b);
      const currentVersion = appliedVersions.length > 0 ? appliedVersions[appliedVersions.length - 1] : 0;

      if (missingTables.length > 0) {
        throw new Error(
          `PostgreSQL schema verification failed after migrations; missing required tables: ${missingTables.join(', ')}`
        );
      }

      return {
        appliedVersions,
        newlyAppliedVersions,
        currentVersion,
        presentTables,
        missingTables,
      };
    } finally {
      try {
        await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_ADVISORY_LOCK_KEY]);
      } catch {
        // Ignore unlock error if session already terminated.
      }
    }
  });
}
