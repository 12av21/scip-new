import fs from 'node:fs';
import { hashPassword } from '../security/auth.js';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import {
  DEFAULT_SYSTEM_SETTINGS,
  SEED_AUDIT_LOGS,
  SEED_DATA_SOURCES,
  SEED_DEPARTMENTS,
  SEED_INCIDENTS,
  SEED_INSPECTIONS,
  SEED_NOTIFICATIONS,
  SEED_REPORTS,
  SEED_USERS,
} from './seedData.js';
import type {
  AIAnalysis,
  AiConversation,
  AiMessage,
  AssignmentHistory,
  AuditLog,
  CitizenResponseDraft,
  DataSourceConfig,
  Department,
  DepartmentCategoryMapping,
  Incident,
  InspectionChecklist,
  InspectionRecord,
  LifecycleEvent,
  Notification,
  OfficialResponse,
  Report,
  ReportDepartmentAttribution,
  ReportCategory,
  ReportStatus,
  SlaConfig,
  SystemSettings,
  UrgencyLevel,
  User,
  UserRole,
} from '../models/types.js';
import { REPORT_CATEGORIES } from '../models/types.js';
import type { OtpChannel, OtpChallengeRecord } from '../security/otpVerification.js';

export interface DepartmentPerformanceFilters {
  departmentId?: string;
  category?: string;
  from?: string;
  to?: string;
  status?: string;
  reportIds?: string[];
  incidentIds?: string[];
}

export interface UserWithAuth extends User {
  passwordHash: string | null;
  tokenNotBeforeMs: number;
}

export interface SyncCheckpoint {
  deviceId: string;
  userId: string;
  lastPulledAt: string;
  lastPushedAt: string;
}

export interface DeletedRecord {
  entityType: 'report';
  entityId: string;
  ownerId: string;
  deletedAt: string;
}

export class ScipDatabase {
  public readonly db: DatabaseSync;
  public readonly dbPath: string;
  private isClosed = false;

  constructor(dbPath: string = process.env.SCIP_DB_PATH || './data/scip_shared.db') {
    this.dbPath = dbPath;
    if (dbPath !== ':memory:') {
      const resolved = path.resolve(dbPath);
      fs.mkdirSync(path.dirname(resolved), { recursive: true });
      this.db = new DatabaseSync(resolved);
      this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;');
    } else {
      this.db = new DatabaseSync(':memory:');
      this.db.exec('PRAGMA busy_timeout = 5000;');
    }
    this.initSchema();
    this.runMigrations();
    this.seedIfEmpty();
    this.seedLegacyReportAttributions();
  }

  private initSchema(): void {
    this.db.exec(`
      PRAGMA foreign_keys = ON;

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
        token_not_before_ms INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS incidents (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        category_name TEXT NOT NULL,
        description TEXT NOT NULL,
        location_name TEXT NOT NULL,
        latitude REAL NOT NULL,
        longitude REAL NOT NULL,
        radius_meters INTEGER NOT NULL DEFAULT 150,
        report_ids_json TEXT NOT NULL DEFAULT '[]',
        severity_key TEXT NOT NULL,
        priority_code TEXT NOT NULL,
        confidence REAL NOT NULL,
        geographic_confidence REAL NOT NULL DEFAULT 0.85,
        evidence_confidence REAL NOT NULL DEFAULT 0.85,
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
        latitude REAL NOT NULL,
        longitude REAL NOT NULL,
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
        location_accuracy_meters REAL,
        address TEXT,
        landmark TEXT,
        geographic_confidence REAL NOT NULL DEFAULT 0.80,
        evidence_confidence REAL NOT NULL DEFAULT 0.75,
        data_integrity_status TEXT NOT NULL DEFAULT 'verified',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ai_analyses (
        report_id TEXT PRIMARY KEY REFERENCES reports(id) ON DELETE CASCADE,
        payload_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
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
      CREATE INDEX IF NOT EXISTS idx_officer_decisions_report_id ON officer_decisions(report_id);
      CREATE INDEX IF NOT EXISTS idx_officer_decisions_officer_id ON officer_decisions(officer_id);
      CREATE INDEX IF NOT EXISTS idx_officer_decisions_report_created ON officer_decisions(report_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS priority_assessments (
        id TEXT PRIMARY KEY,
        report_id TEXT NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
        priority TEXT NOT NULL,
        severity TEXT NOT NULL,
        urgency TEXT NOT NULL,
        confidence REAL NOT NULL,
        factors_json TEXT NOT NULL,
        evidence_json TEXT NOT NULL,
        explanation TEXT NOT NULL,
        recommended_action TEXT NOT NULL,
        assessment_version TEXT NOT NULL,
        processing_status TEXT NOT NULL,
        review_status TEXT NOT NULL,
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
        expires_at_ms INTEGER NOT NULL,
        revoked_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS id_sequences (
        prefix TEXT PRIMARY KEY,
        last_value INTEGER NOT NULL DEFAULT 0
      );

      -- Performance & query-pattern indexes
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

      -- Database-level immutability enforcement for audit_logs
      CREATE TRIGGER IF NOT EXISTS trg_audit_logs_no_update
      BEFORE UPDATE ON audit_logs
      BEGIN
        SELECT RAISE(ABORT, 'audit_logs are append-only and immutable');
      END;

      CREATE TRIGGER IF NOT EXISTS trg_audit_logs_no_delete
      BEFORE DELETE ON audit_logs
      BEGIN
        SELECT RAISE(ABORT, 'audit_logs are append-only and immutable');
      END;
    `);
  }

  private runMigrations(): void {
    const applied = new Set(
      (this.db.prepare('SELECT version FROM schema_migrations').all() as { version: number }[]).map((r) => r.version)
    );
    const now = new Date().toISOString();

    if (!applied.has(1)) {
      this.db
        .prepare('INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
        .run(1, 'initial_shared_schema', now);
    }

    if (!applied.has(2)) {
      const userCols = (this.db.prepare('PRAGMA table_info(users)').all() as { name: string }[]).map((c) => c.name);
      if (!userCols.includes('token_not_before_ms')) {
        this.db.exec('ALTER TABLE users ADD COLUMN token_not_before_ms INTEGER NOT NULL DEFAULT 0;');
      }
      this.db
        .prepare('INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
        .run(2, 'phase10_sync_idempotency_tombstones_token_revocation', now);
    }

    if (!applied.has(3)) {
      this.db.exec('BEGIN IMMEDIATE');
      try {
        this.db.exec(`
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
            CHECK (from_assignee_id IS NOT to_assignee_id)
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
            response_target_hours REAL NOT NULL CHECK (response_target_hours > 0),
            resolution_target_hours REAL NOT NULL CHECK (resolution_target_hours > 0),
            enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            updated_by TEXT REFERENCES users(id) ON DELETE SET NULL
          );
          CREATE INDEX IF NOT EXISTS idx_sla_configs_department_enabled
            ON sla_configs(department_id, enabled);
        `);

        const insertMapping = this.db.prepare(`
          INSERT OR IGNORE INTO department_category_mappings
            (category_name, department_id, source, created_at, updated_at, updated_by)
          SELECT ?, ?, 'canonical', ?, ?, NULL
          WHERE EXISTS (SELECT 1 FROM departments WHERE id = ?)
        `);
        for (const category of REPORT_CATEGORIES) {
          insertMapping.run(category.displayName, category.deptId, now, now, category.deptId);
        }

        this.db
          .prepare('INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
          .run(3, 'department_performance_intelligence', now);
        this.db.exec('COMMIT');
      } catch (error) {
        try {
          this.db.exec('ROLLBACK');
        } catch {
          // Ignore rollback failure when SQLite has already aborted the transaction.
        }
        throw error;
      }
    }

    if (!applied.has(4)) {
      this.db.exec('BEGIN IMMEDIATE');
      try {
        const mappingCols = (this.db.prepare('PRAGMA table_info(department_category_mappings)').all() as { name: string }[])
          .map((col) => col.name);
        if (!mappingCols.includes('active')) {
          this.db.exec("ALTER TABLE department_category_mappings ADD COLUMN active INTEGER NOT NULL DEFAULT 1");
        }
        if (!mappingCols.includes('effective_from')) {
          this.db.exec('ALTER TABLE department_category_mappings ADD COLUMN effective_from TEXT');
        }
        if (!mappingCols.includes('effective_to')) {
          this.db.exec('ALTER TABLE department_category_mappings ADD COLUMN effective_to TEXT');
        }
        this.db.exec(`
          UPDATE department_category_mappings
          SET effective_from = COALESCE(effective_from, created_at),
              effective_to = COALESCE(effective_to, NULL)
          WHERE effective_from IS NULL
        `);

        const slaCols = (this.db.prepare('PRAGMA table_info(sla_configs)').all() as { name: string }[])
          .map((col) => col.name);
        if (!slaCols.includes('time_basis')) {
          this.db.exec("ALTER TABLE sla_configs ADD COLUMN time_basis TEXT NOT NULL DEFAULT 'calendar_hours'");
        }
        if (!slaCols.includes('effective_from')) {
          this.db.exec('ALTER TABLE sla_configs ADD COLUMN effective_from TEXT');
        }
        if (!slaCols.includes('effective_to')) {
          this.db.exec('ALTER TABLE sla_configs ADD COLUMN effective_to TEXT');
        }
        if (!slaCols.includes('version')) {
          this.db.exec('ALTER TABLE sla_configs ADD COLUMN version INTEGER NOT NULL DEFAULT 1');
        }
        this.db.exec(`
          UPDATE sla_configs
          SET effective_from = COALESCE(effective_from, created_at),
              effective_to = COALESCE(effective_to, NULL),
              time_basis = 'calendar_hours',
              version = CASE WHEN version < 1 THEN 1 ELSE version END
        `);

        const assignmentCols = (this.db.prepare('PRAGMA table_info(assignment_history)').all() as { name: string }[])
          .map((col) => col.name);
        if (!assignmentCols.includes('reason')) {
          this.db.exec('ALTER TABLE assignment_history ADD COLUMN reason TEXT');
        }

        this.db.exec(`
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
        this.db.prepare('INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
          .run(4, 'department_performance_history_and_effective_dates', now);
        this.db.exec('COMMIT');
      } catch (error) {
        try {
          this.db.exec('ROLLBACK');
        } catch {
          // Ignore rollback failure when SQLite has already aborted the transaction.
        }
        throw error;
      }
    }

    if (!applied.has(5)) {
      this.db.exec('BEGIN IMMEDIATE');
      try {
        this.db.exec(`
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
        this.db.prepare('INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
          .run(5, 'ai_conversations_and_citizen_responses', now);
        this.db.exec('COMMIT');
      } catch (error) {
        try {
          this.db.exec('ROLLBACK');
        } catch {
          // Ignore rollback failure when SQLite has already aborted the transaction.
        }
        throw error;
      }
    }

    if (!applied.has(6)) {
      this.db.exec('BEGIN IMMEDIATE');
      try {
        this.db.exec(`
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
        this.db.prepare('INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
          .run(6, 'verification_challenges_and_integrity', now);
        this.db.exec('COMMIT');
      } catch (error) {
        try {
          this.db.exec('ROLLBACK');
        } catch {
          // Ignore rollback failure when SQLite has already aborted the transaction.
        }
        throw error;
      }
    }
  }

  private txDepth = 0;

  public beginTransaction(): void {
    if (this.txDepth === 0) {
      this.db.exec('BEGIN IMMEDIATE');
    }
    this.txDepth += 1;
  }

  public commitTransaction(): void {
    if (this.txDepth <= 0) return;
    this.txDepth -= 1;
    if (this.txDepth === 0) {
      this.db.exec('COMMIT');
    }
  }

  public rollbackTransaction(): void {
    if (this.txDepth <= 0) return;
    this.txDepth = 0;
    try {
      this.db.exec('ROLLBACK');
    } catch {
      // Ignore rollback failure if connection already rolled back
    }
  }

  public withTransaction<T>(fn: () => T): T {
    if (this.txDepth > 0) return fn();
    this.beginTransaction();
    try {
      const result = fn();
      this.commitTransaction();
      return result;
    } catch (err) {
      this.rollbackTransaction();
      throw err;
    }
  }

  public nextSequenceId(prefix: string, existingIds: string[]): string {
    const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`^${escaped}(\\d+)$`);
    const maxExisting = existingIds.reduce((max, id) => {
      const m = regex.exec(id);
      return m ? Math.max(max, Number(m[1])) : max;
    }, 0);
    const row = this.db.prepare('SELECT last_value FROM id_sequences WHERE prefix = ?').get(prefix) as
      | { last_value: number }
      | undefined;
    const nextVal = Math.max(maxExisting, row?.last_value ?? 0) + 1;
    this.db
      .prepare(
        `INSERT INTO id_sequences (prefix, last_value) VALUES (?, ?)
         ON CONFLICT(prefix) DO UPDATE SET last_value = excluded.last_value`
      )
      .run(prefix, nextVal);
    return `${prefix}${String(nextVal).padStart(3, '0')}`;
  }

  public backupTo(destinationPath: string): string {
    const resolved = path.resolve(destinationPath);
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
    if (fs.existsSync(resolved)) {
      fs.unlinkSync(resolved);
    }
    this.db.prepare('VACUUM INTO ?').run(resolved);
    return resolved;
  }

  public getForeignKeyViolations(): Record<string, unknown>[] {
    return this.db.prepare('PRAGMA foreign_key_check').all() as Record<string, unknown>[];
  }

  public getSchemaVersion(): number {
    const row = this.db.prepare('SELECT MAX(version) as v FROM schema_migrations').get() as { v: number | null };
    return row?.v ?? 0;
  }

  public getTableCounts(): Record<string, number> {
    const tables = [
      'departments',
      'users',
      'incidents',
      'reports',
      'ai_analyses',
      'inspections',
      'notifications',
      'audit_logs',
      'data_sources',
      'system_settings',
      'sync_checkpoints',
      'sync_idempotency',
      'deleted_records',
      'revoked_tokens',
      'department_category_mappings',
      'department_category_mapping_history',
      'report_department_attributions',
      'report_department_attribution_history',
      'lifecycle_events',
      'assignment_history',
      'sla_configs',
      'first_human_responses',
      'ai_conversations',
      'ai_messages',
      'citizen_response_drafts',
      'official_responses',
      'verification_challenges',
    ] as const;
    const out: Record<string, number> = {};
    for (const t of tables) {
      const row = this.db.prepare(`SELECT COUNT(*) as c FROM ${t}`).get() as { c: number };
      out[t] = row.c;
    }
    return out;
  }

  private seedIfEmpty(): void {
    const deptCount = (this.db.prepare('SELECT COUNT(*) as c FROM departments').get() as { c: number }).c;
    if (deptCount === 0) {
      const insertDept = this.db.prepare(`
        INSERT INTO departments (id, code, name, description, head_name, email, phone, active_incidents_count, categories_covered_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const d of SEED_DEPARTMENTS) {
        insertDept.run(d.id, d.code, d.name, d.description, d.headName, d.email, d.phone, d.activeIncidentsCount, JSON.stringify(d.categoriesCovered), d.createdAt);
      }

    }

    const userCount = (this.db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number }).c;
    if (userCount === 0) {
      for (const u of SEED_USERS) {
        const passwordHash = u.id === 'USR-AUTH-01' ? hashPassword('Authority@123') : null;
        this.upsertUser(u, passwordHash);
      }
    }

    const reportCount = (this.db.prepare('SELECT COUNT(*) as c FROM reports').get() as { c: number }).c;
    if (reportCount === 0) {
      for (const inc of SEED_INCIDENTS) {
        this.upsertIncident(inc);
      }
      for (const r of SEED_REPORTS) {
        this.upsertReport(r);
      }
      for (const insp of SEED_INSPECTIONS) {
        this.upsertInspection(insp);
      }
      for (const n of SEED_NOTIFICATIONS) {
        this.upsertNotification(n);
      }
      for (const a of SEED_AUDIT_LOGS) {
        this.insertAuditLog(a);
      }
    }

    const srcCount = (this.db.prepare('SELECT COUNT(*) as c FROM data_sources').get() as { c: number }).c;
    if (srcCount === 0) {
      const stmt = this.db.prepare(`
        INSERT INTO data_sources (id, name, type, status, last_sync_at, record_count, notes)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      for (const s of SEED_DATA_SOURCES) {
        stmt.run(s.id, s.name, s.type, s.status, s.lastSyncAt, s.recordCount, s.notes);
      }
    }

    const settingsRow = this.db.prepare('SELECT value_json FROM system_settings WHERE key = ?').get('core');
    if (!settingsRow) {
      this.db
        .prepare('INSERT INTO system_settings (key, value_json, updated_at) VALUES (?, ?, ?)')
        .run('core', JSON.stringify(DEFAULT_SYSTEM_SETTINGS), new Date().toISOString());
    }
  }

  private seedLegacyReportAttributions(): void {
    const now = new Date().toISOString();
    const insertMapping = this.db.prepare(`
      INSERT OR IGNORE INTO department_category_mappings
        (category_name, department_id, source, created_at, updated_at, updated_by)
      SELECT ?, ?, 'canonical', ?, ?, NULL
      WHERE EXISTS (SELECT 1 FROM departments WHERE id = ?)
    `);
    for (const category of REPORT_CATEGORIES) {
      insertMapping.run(category.displayName, category.deptId, now, now, category.deptId);
    }
    this.db.prepare(`
      INSERT OR IGNORE INTO report_department_attributions
        (report_id, department_id, source, migration_derived, created_at, updated_at)
      SELECT r.id, m.department_id, 'legacy_unknown', 1, ?, ?
      FROM reports r
      JOIN department_category_mappings m ON m.category_name = r.category_name
    `).run(now, now);
  }

  private mapUser(row: Record<string, unknown>): UserWithAuth {
    return {
      id: String(row.id),
      name: String(row.name),
      email: String(row.email),
      role: row.role as UserRole,
      departmentId: row.department_id ? String(row.department_id) : null,
      departmentName: row.department_name ? String(row.department_name) : null,
      phone: row.phone ? String(row.phone) : null,
      status: row.status === 'suspended' ? 'suspended' : 'active',
      emailVerified: Boolean(row.email_verified),
      phoneVerified: Boolean(row.phone_verified),
      preferredLanguage: row.preferred_language === 'HI' ? 'HI' : 'EN',
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
      passwordHash: row.password_hash ? String(row.password_hash) : null,
      tokenNotBeforeMs: Number(row.token_not_before_ms ?? 0),
    };
  }

  public stripAuth(u: UserWithAuth): User {
    const { passwordHash: _ignored, tokenNotBeforeMs: _ignoredTnb, ...rest } = u;
    return rest;
  }

  public getUserByEmail(email: string): UserWithAuth | null {
    const row = this.db.prepare('SELECT * FROM users WHERE lower(email) = lower(?)').get(email.trim()) as Record<string, unknown> | undefined;
    return row ? this.mapUser(row) : null;
  }

  public getUserById(id: string): UserWithAuth | null {
    const row = this.db.prepare('SELECT * FROM users WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return row ? this.mapUser(row) : null;
  }

  public listUsers(): User[] {
    const rows = this.db.prepare('SELECT * FROM users ORDER BY created_at DESC').all() as Record<string, unknown>[];
    return rows.map((r) => this.stripAuth(this.mapUser(r)));
  }

  public upsertUser(user: User, passwordHash?: string | null, tokenNotBeforeMs?: number): void {
    const existing = this.getUserById(user.id);
    const hashToSave = passwordHash !== undefined ? passwordHash : existing?.passwordHash ?? null;
    const tnbToSave = tokenNotBeforeMs !== undefined ? tokenNotBeforeMs : existing?.tokenNotBeforeMs ?? 0;
    this.db
      .prepare(`
        INSERT INTO users (id, name, email, role, department_id, department_name, phone, status, email_verified, phone_verified, preferred_language, password_hash, token_not_before_ms, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          email = excluded.email,
          role = excluded.role,
          department_id = excluded.department_id,
          department_name = excluded.department_name,
          phone = excluded.phone,
          status = excluded.status,
          email_verified = excluded.email_verified,
          phone_verified = excluded.phone_verified,
          preferred_language = excluded.preferred_language,
          password_hash = excluded.password_hash,
          token_not_before_ms = excluded.token_not_before_ms,
          updated_at = excluded.updated_at
      `)
      .run(
        user.id,
        user.name,
        user.email,
        user.role,
        user.departmentId,
        user.departmentName,
        user.phone,
        user.status,
        user.emailVerified ? 1 : 0,
        user.phoneVerified ? 1 : 0,
        user.preferredLanguage,
        hashToSave,
        tnbToSave,
        user.createdAt,
        user.updatedAt
      );
  }

  public countActiveAdmins(): number {
    const row = this.db
      .prepare("SELECT COUNT(*) as c FROM users WHERE role = 'admin' AND status = 'active'")
      .get() as { c: number };
    return row.c;
  }

  public revokeToken(nonce: string, userId: string, expiresAtMs: number): void {
    const now = Date.now();
    this.db.prepare('DELETE FROM revoked_tokens WHERE expires_at_ms < ?').run(now);
    this.db
      .prepare(
        `INSERT OR IGNORE INTO revoked_tokens (nonce, user_id, expires_at_ms, revoked_at)
         VALUES (?, ?, ?, ?)`
      )
      .run(nonce, userId, expiresAtMs, new Date(now).toISOString());
  }

  public isTokenRevoked(nonce: string): boolean {
    const row = this.db.prepare('SELECT 1 as found FROM revoked_tokens WHERE nonce = ?').get(nonce) as
      | { found: number }
      | undefined;
    return Boolean(row);
  }

  public hasAnyAdminWithPassword(): boolean {
    const row = this.db
      .prepare("SELECT COUNT(*) as c FROM users WHERE role = 'admin' AND password_hash IS NOT NULL")
      .get() as { c: number };
    return row.c > 0;
  }

  public listDepartments(): Department[] {
    const rows = this.db.prepare('SELECT * FROM departments ORDER BY code ASC').all() as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      code: String(r.code),
      name: String(r.name),
      description: String(r.description),
      headName: String(r.head_name),
      email: String(r.email),
      phone: String(r.phone),
      activeIncidentsCount: Number(r.active_incidents_count),
      categoriesCovered: JSON.parse(String(r.categories_covered_json)) as ReportCategory[],
      createdAt: String(r.created_at),
    }));
  }

  public upsertDepartment(dept: Department): void {
    this.db
      .prepare(`
        INSERT INTO departments (id, code, name, description, head_name, email, phone, active_incidents_count, categories_covered_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          description = excluded.description,
          head_name = excluded.head_name,
          email = excluded.email,
          phone = excluded.phone,
          active_incidents_count = excluded.active_incidents_count,
          categories_covered_json = excluded.categories_covered_json
      `)
      .run(
        dept.id,
        dept.code,
        dept.name,
        dept.description,
        dept.headName,
        dept.email,
        dept.phone,
        dept.activeIncidentsCount,
        JSON.stringify(dept.categoriesCovered),
        dept.createdAt
      );
  }

  public listDepartmentCategoryMappings(): DepartmentCategoryMapping[] {
    const rows = this.db
      .prepare('SELECT * FROM department_category_mappings ORDER BY category_name ASC')
      .all() as Record<string, unknown>[];
    return rows.map((row) => ({
      category: String(row.category_name) as ReportCategory,
      departmentId: String(row.department_id),
      source: String(row.source),
      active: Boolean(row.active ?? 1),
      effectiveFrom: String(row.effective_from ?? row.created_at),
      effectiveTo: row.effective_to ? String(row.effective_to) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
      updatedBy: row.updated_by ? String(row.updated_by) : null,
    }));
  }

  public getDepartmentCategoryMapping(category: string): DepartmentCategoryMapping | null {
    const row = this.db
      .prepare(`
        SELECT * FROM department_category_mappings
        WHERE category_name = ?
          AND active = 1
      `)
      .get(category) as Record<string, unknown> | undefined;
    return row
      ? {
          category: String(row.category_name) as ReportCategory,
          departmentId: String(row.department_id),
          source: String(row.source),
          active: Boolean(row.active ?? 1),
          effectiveFrom: String(row.effective_from ?? row.created_at),
          effectiveTo: row.effective_to ? String(row.effective_to) : null,
          createdAt: String(row.created_at),
          updatedAt: String(row.updated_at),
          updatedBy: row.updated_by ? String(row.updated_by) : null,
        }
      : null;
  }

  public upsertDepartmentCategoryMapping(input: {
    category: ReportCategory;
    departmentId: string;
    updatedBy: string | null;
    updatedAt?: string;
    active?: boolean;
    effectiveFrom?: string;
    effectiveTo?: string | null;
  }): void {
    const now = input.updatedAt ?? new Date().toISOString();
    const previous = this.getDepartmentCategoryMapping(input.category);
    const effectiveFrom = input.effectiveFrom ?? previous?.effectiveFrom ?? now;
    const effectiveTo = input.effectiveTo ?? null;
    const active = input.active ?? true;
    this.db.prepare(`
      INSERT INTO department_category_mappings
        (category_name, department_id, source, active, effective_from, effective_to, created_at, updated_at, updated_by)
      VALUES (?, ?, 'admin', ?, ?, ?, ?, ?, ?)
      ON CONFLICT(category_name) DO UPDATE SET
        department_id = excluded.department_id,
        source = 'admin',
        active = excluded.active,
        effective_from = excluded.effective_from,
        effective_to = excluded.effective_to,
        updated_at = excluded.updated_at,
        updated_by = excluded.updated_by
    `).run(
      input.category,
      input.departmentId,
      active ? 1 : 0,
      effectiveFrom,
      effectiveTo,
      now,
      now,
      input.updatedBy
    );
    if (!previous || previous.departmentId !== input.departmentId || previous.active !== active || previous.effectiveFrom !== effectiveFrom || previous.effectiveTo !== effectiveTo) {
      this.db.prepare(`
        INSERT INTO department_category_mapping_history
          (id, category_name, previous_department_id, new_department_id, active, effective_from, effective_to, actor_id, changed_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        crypto.randomUUID(),
        input.category,
        previous?.departmentId ?? null,
        input.departmentId,
        active ? 1 : 0,
        effectiveFrom,
        effectiveTo,
        input.updatedBy,
        now
      );
    }
  }

  public reattributeReportsForCategory(category: ReportCategory, departmentId: string, updatedAt?: string): number {
    const now = updatedAt ?? new Date().toISOString();
    const reports = this.db.prepare('SELECT id FROM reports WHERE category_name = ?').all(category) as { id: string }[];
    for (const report of reports) {
      const previous = this.getReportDepartmentAttribution(report.id);
      if (previous?.departmentId === departmentId) continue;
      this.db.prepare(`
        INSERT INTO report_department_attribution_history
          (id, report_id, previous_department_id, new_department_id, source, migration_derived, actor_id, changed_at, reason)
        VALUES (?, ?, ?, ?, 'category_mapping', 0, NULL, ?, 'Category mapping reattribution')
      `).run(crypto.randomUUID(), report.id, previous?.departmentId ?? null, departmentId, now);
    }
    const result = this.db.prepare(`
      INSERT INTO report_department_attributions
        (report_id, department_id, source, migration_derived, created_at, updated_at)
      SELECT id, ?, 'category_mapping', 0, ?, ? FROM reports WHERE category_name = ?
      ON CONFLICT(report_id) DO UPDATE SET
        department_id = excluded.department_id,
        source = 'category_mapping',
        migration_derived = 0,
        updated_at = excluded.updated_at
      WHERE report_department_attributions.source <> 'manual'
    `).run(departmentId, now, now, category);
    return Number(result.changes);
  }

  public upsertReportDepartmentAttribution(input: {
    reportId: string;
    departmentId: string;
    source: ReportDepartmentAttribution['source'];
    migrationDerived?: boolean;
    createdAt?: string;
    updatedAt?: string;
  }): void {
    const now = input.updatedAt ?? new Date().toISOString();
    this.db.prepare(`
      INSERT INTO report_department_attributions
        (report_id, department_id, source, migration_derived, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(report_id) DO UPDATE SET
        department_id = excluded.department_id,
        source = excluded.source,
        migration_derived = excluded.migration_derived,
        updated_at = excluded.updated_at
    `).run(
      input.reportId,
      input.departmentId,
      input.source,
      input.migrationDerived ? 1 : 0,
      input.createdAt ?? now,
      now
    );
  }

  public getReportDepartmentAttribution(reportId: string): ReportDepartmentAttribution | null {
    const row = this.db
      .prepare('SELECT * FROM report_department_attributions WHERE report_id = ?')
      .get(reportId) as Record<string, unknown> | undefined;
    return row
      ? {
          reportId: String(row.report_id),
          departmentId: String(row.department_id),
          source: String(row.source) as ReportDepartmentAttribution['source'],
          migrationDerived: Boolean(row.migration_derived),
          createdAt: String(row.created_at),
          updatedAt: String(row.updated_at),
        }
      : null;
  }

  public listReportDepartmentAttributions(): ReportDepartmentAttribution[] {
    const rows = this.db
      .prepare('SELECT * FROM report_department_attributions ORDER BY report_id ASC')
      .all() as Record<string, unknown>[];
    return rows.map((row) => ({
      reportId: String(row.report_id),
      departmentId: String(row.department_id),
      source: String(row.source) as ReportDepartmentAttribution['source'],
      migrationDerived: Boolean(row.migration_derived),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    }));
  }

  public listOfficerDecisionReportIds(officerId: string): string[] {
    const rows = this.db
      .prepare('SELECT DISTINCT report_id FROM officer_decisions WHERE officer_id = ?')
      .all(officerId) as { report_id: string }[];
    return rows.map((row) => String(row.report_id));
  }

  public recordLifecycleEvent(input: Omit<LifecycleEvent, 'id' | 'metadata'> & {
    id?: string;
    metadata?: Record<string, unknown>;
  }): LifecycleEvent {
    const event: LifecycleEvent = {
      ...input,
      id: input.id ?? crypto.randomUUID(),
      metadata: input.metadata ?? {},
    };
    this.db.prepare(`
      INSERT INTO lifecycle_events
        (id, entity_type, entity_id, event_type, from_status, to_status, department_id,
         actor_id, actor_role, is_human, event_at, metadata_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      event.id,
      event.entityType,
      event.entityId,
      event.eventType,
      event.fromStatus,
      event.toStatus,
      event.departmentId,
      event.actorId,
      event.actorRole,
      event.isHuman ? 1 : 0,
      event.eventAt,
      JSON.stringify(event.metadata)
    );
    const qualifyingHumanResponseTypes = new Set([
      'incident_human_reviewed',
      'incident_assigned',
      'incident_reassigned',
      'officer_decision',
      'inspection_logged',
      'inspection_verified',
    ]);
    if (event.isHuman && qualifyingHumanResponseTypes.has(event.eventType)) {
      this.db.prepare(`
        INSERT OR IGNORE INTO first_human_responses
          (entity_type, entity_id, lifecycle_event_id, responder_user_id, department_id, responded_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(
        event.entityType,
        event.entityId,
        event.id,
        event.actorId,
        event.departmentId,
        event.eventAt
      );
    }
    return event;
  }

  public listLifecycleEvents(entityType?: LifecycleEvent['entityType'], entityId?: string): LifecycleEvent[] {
    let rows: Record<string, unknown>[];
    if (entityType && entityId) {
      rows = this.db.prepare(`
        SELECT * FROM lifecycle_events
        WHERE entity_type = ? AND entity_id = ? ORDER BY event_at ASC, id ASC
      `).all(entityType, entityId) as Record<string, unknown>[];
    } else if (entityType) {
      rows = this.db.prepare(`
        SELECT * FROM lifecycle_events WHERE entity_type = ? ORDER BY event_at ASC, id ASC
      `).all(entityType) as Record<string, unknown>[];
    } else {
      rows = this.db.prepare('SELECT * FROM lifecycle_events ORDER BY event_at ASC, id ASC')
        .all() as Record<string, unknown>[];
    }
    return rows.map((row) => ({
      id: String(row.id),
      entityType: String(row.entity_type) as LifecycleEvent['entityType'],
      entityId: String(row.entity_id),
      eventType: String(row.event_type),
      fromStatus: row.from_status ? String(row.from_status) : null,
      toStatus: row.to_status ? String(row.to_status) : null,
      departmentId: row.department_id ? String(row.department_id) : null,
      actorId: row.actor_id ? String(row.actor_id) : null,
      actorRole: (row.actor_role ? String(row.actor_role) : null) as LifecycleEvent['actorRole'],
      isHuman: Boolean(row.is_human),
      eventAt: String(row.event_at),
      metadata: JSON.parse(String(row.metadata_json)) as Record<string, unknown>,
    }));
  }

  public recordIncidentAssignmentChanges(
    previous: Incident | null,
    next: Incident,
    actorId: string | null,
    actorRole: UserRole | 'system' | null,
    assignedAt: string,
    reason: string | null = null
  ): void {
    const changes: { type: 'department' | 'officer'; before: string | null; after: string | null }[] = [
      { type: 'department', before: previous?.assignedDepartmentId ?? null, after: next.assignedDepartmentId },
      { type: 'officer', before: previous?.assignedOfficerId ?? null, after: next.assignedOfficerId },
    ];
    for (const change of changes) {
      if (change.before === change.after) continue;
      this.db.prepare(`
        INSERT INTO assignment_history
          (id, incident_id, assignment_type, from_assignee_id, to_assignee_id, actor_id, assigned_at, reason)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        crypto.randomUUID(),
        next.id,
        change.type,
        change.before,
        change.after,
        actorId,
        assignedAt,
        reason
      );
      this.recordLifecycleEvent({
        entityType: 'incident',
        entityId: next.id,
        eventType: change.before ? 'incident_reassigned' : 'incident_assigned',
        fromStatus: null,
        toStatus: null,
        departmentId: next.assignedDepartmentId ?? this.getDepartmentCategoryMapping(next.category)?.departmentId ?? null,
        actorId,
        actorRole,
        isHuman: Boolean(actorId && actorRole !== 'system' && actorRole !== 'citizen'),
        eventAt: assignedAt,
        metadata: { assignmentType: change.type, fromAssigneeId: change.before, toAssigneeId: change.after },
      });
    }
  }

  public listAssignmentHistory(incidentId?: string): AssignmentHistory[] {
    const rows = incidentId
      ? this.db.prepare('SELECT * FROM assignment_history WHERE incident_id = ? ORDER BY assigned_at ASC, id ASC')
          .all(incidentId) as Record<string, unknown>[]
      : this.db.prepare('SELECT * FROM assignment_history ORDER BY assigned_at ASC, id ASC')
          .all() as Record<string, unknown>[];
    return rows.map((row) => ({
      id: String(row.id),
      incidentId: String(row.incident_id),
      assignmentType: String(row.assignment_type) as AssignmentHistory['assignmentType'],
      fromAssigneeId: row.from_assignee_id ? String(row.from_assignee_id) : null,
      toAssigneeId: row.to_assignee_id ? String(row.to_assignee_id) : null,
      actorId: row.actor_id ? String(row.actor_id) : null,
      reason: row.reason ? String(row.reason) : null,
      assignedAt: String(row.assigned_at),
    }));
  }

  public listSlaConfigs(): SlaConfig[] {
    const rows = this.db.prepare('SELECT * FROM sla_configs ORDER BY department_id, category_name')
      .all() as Record<string, unknown>[];
    return rows.map((row) => ({
      id: String(row.id),
      departmentId: String(row.department_id),
      category: row.category_name ? String(row.category_name) as ReportCategory : null,
      responseTargetHours: Number(row.response_target_hours),
      resolutionTargetHours: Number(row.resolution_target_hours),
      timeBasis: 'calendar_hours',
      effectiveFrom: String(row.effective_from ?? row.created_at),
      effectiveTo: row.effective_to ? String(row.effective_to) : null,
      version: Number(row.version ?? 1),
      enabled: Boolean(row.enabled),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
      updatedBy: row.updated_by ? String(row.updated_by) : null,
    }));
  }

  public getSlaConfigById(id: string): SlaConfig | null {
    const row = this.db.prepare('SELECT * FROM sla_configs WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return row
      ? {
          id: String(row.id),
          departmentId: String(row.department_id),
          category: row.category_name ? String(row.category_name) as ReportCategory : null,
          responseTargetHours: Number(row.response_target_hours),
          resolutionTargetHours: Number(row.resolution_target_hours),
          timeBasis: 'calendar_hours',
          effectiveFrom: String(row.effective_from ?? row.created_at),
          effectiveTo: row.effective_to ? String(row.effective_to) : null,
          version: Number(row.version ?? 1),
          enabled: Boolean(row.enabled),
          createdAt: String(row.created_at),
          updatedAt: String(row.updated_at),
          updatedBy: row.updated_by ? String(row.updated_by) : null,
        }
      : null;
  }

  public upsertSlaConfig(input: {
    id?: string;
    departmentId: string;
    category: ReportCategory | null;
    responseTargetHours: number;
    resolutionTargetHours: number;
    enabled: boolean;
    updatedBy: string | null;
    effectiveFrom?: string;
    effectiveTo?: string | null;
  }): SlaConfig {
    const now = new Date().toISOString();
    const scopeKey = `${input.departmentId}:${input.category ?? '*'}`;
    const id = input.id ?? crypto.randomUUID();
    const current = input.id ? this.getSlaConfigById(input.id) : null;
    const effectiveFrom = input.effectiveFrom ?? current?.effectiveFrom ?? now;
    const effectiveTo = input.effectiveTo ?? current?.effectiveTo ?? null;
    const version = (current?.version ?? 0) + (input.id ? 1 : 0);
    this.db.prepare(`
      INSERT INTO sla_configs
        (id, department_id, category_name, scope_key, response_target_hours,
         resolution_target_hours, time_basis, effective_from, effective_to, version,
         enabled, created_at, updated_at, updated_by)
      VALUES (?, ?, ?, ?, ?, ?, 'calendar_hours', ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(scope_key) DO UPDATE SET
        response_target_hours = excluded.response_target_hours,
        resolution_target_hours = excluded.resolution_target_hours,
        time_basis = 'calendar_hours',
        effective_from = excluded.effective_from,
        effective_to = excluded.effective_to,
        version = excluded.version,
        enabled = excluded.enabled,
        updated_at = excluded.updated_at,
        updated_by = excluded.updated_by
    `).run(
      id,
      input.departmentId,
      input.category,
      scopeKey,
      input.responseTargetHours,
      input.resolutionTargetHours,
      effectiveFrom,
      effectiveTo,
      Math.max(1, version),
      input.enabled ? 1 : 0,
      now,
      now,
      input.updatedBy
    );
    const row = this.db.prepare('SELECT * FROM sla_configs WHERE scope_key = ?').get(scopeKey) as Record<string, unknown>;
    return {
      id: String(row.id),
      departmentId: String(row.department_id),
      category: row.category_name ? String(row.category_name) as ReportCategory : null,
      responseTargetHours: Number(row.response_target_hours),
      resolutionTargetHours: Number(row.resolution_target_hours),
      timeBasis: 'calendar_hours',
      effectiveFrom: String(row.effective_from ?? row.created_at),
      effectiveTo: row.effective_to ? String(row.effective_to) : null,
      version: Number(row.version ?? 1),
      enabled: Boolean(row.enabled),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
      updatedBy: row.updated_by ? String(row.updated_by) : null,
    };
  }

  private appendPerformanceReportFilters(filters: DepartmentPerformanceFilters, params: (string | number)[]): string {
    const clauses: string[] = [];
    if (filters.departmentId) clauses.push('COALESCE(a.department_id, m.department_id) = ?'), params.push(filters.departmentId);
    if (filters.category) clauses.push('r.category_name = ?'), params.push(filters.category);
    if (filters.from) clauses.push('r.created_at >= ?'), params.push(filters.from);
    if (filters.to) clauses.push('r.created_at <= ?'), params.push(filters.to);
    if (filters.status) clauses.push('r.status_key = ?'), params.push(filters.status);
    if (filters.reportIds) {
      if (filters.reportIds.length === 0) clauses.push('0 = 1');
      else {
        clauses.push(`r.id IN (${filters.reportIds.map(() => '?').join(',')})`);
        params.push(...filters.reportIds);
      }
    }
    return clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  }

  private appendPerformanceIncidentFilters(filters: DepartmentPerformanceFilters, params: (string | number)[]): string {
    const clauses: string[] = [];
    if (filters.departmentId) clauses.push('si.department_id = ?'), params.push(filters.departmentId);
    if (filters.category) clauses.push('si.category_name = ?'), params.push(filters.category);
    if (filters.from) clauses.push('si.created_at >= ?'), params.push(filters.from);
    if (filters.to) clauses.push('si.created_at <= ?'), params.push(filters.to);
    if (filters.incidentIds) {
      if (filters.incidentIds.length === 0) clauses.push('0 = 1');
      else {
        clauses.push(`si.id IN (${filters.incidentIds.map(() => '?').join(',')})`);
        params.push(...filters.incidentIds);
      }
    }
    return clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  }

  private performanceReportCte(filters: DepartmentPerformanceFilters, params: (string | number)[]): string {
    const now = new Date().toISOString();
    params.push(now, now);
    const where = this.appendPerformanceReportFilters(filters, params);
    return `
      scoped_reports AS (
        SELECT r.id, r.category_name, r.status_key, r.created_at, r.incident_id,
               r.location_source_key, r.location_accuracy_meters, r.pin_code,
               r.geographic_confidence, r.evidence_confidence, r.data_integrity_status,
               a.source AS attribution_source,
               a.migration_derived AS attribution_migration_derived,
               COALESCE(a.department_id, m.department_id) AS department_id
        FROM reports r
        LEFT JOIN report_department_attributions a ON a.report_id = r.id
        LEFT JOIN department_category_mappings m
          ON m.category_name = r.category_name
         AND m.active = 1
         AND m.effective_from <= ?
         AND (m.effective_to IS NULL OR m.effective_to >= ?)
        ${where}
      )
    `;
  }

  public getDepartmentPerformanceRows(filters: DepartmentPerformanceFilters = {}): Record<string, unknown>[] {
    const params: (string | number)[] = [];
    const reportsCte = this.performanceReportCte(filters, params);
    const now = new Date().toISOString();
    params.push(now, now);
    const incidentsWhere = this.appendPerformanceIncidentFilters(filters, params);
    return this.db.prepare(`
      WITH
      ${reportsCte},
      scoped_incidents AS (
        SELECT i.id, i.category_name, i.status_key, i.created_at,
               i.assigned_department_id, i.assigned_officer_id,
               COALESCE(i.assigned_department_id, m.department_id) AS department_id
        FROM incidents i
        LEFT JOIN department_category_mappings m
          ON m.category_name = i.category_name
         AND m.active = 1
         AND m.effective_from <= ?
         AND (m.effective_to IS NULL OR m.effective_to >= ?)
      ),
      filtered_incidents AS (
        SELECT si.* FROM scoped_incidents si ${incidentsWhere}
      ),
      response_times AS (
        SELECT sr.id, sr.department_id,
          (julianday(MIN(fr.responded_at)) - julianday(sr.created_at)) * 24.0 AS response_hours
        FROM scoped_reports sr
        LEFT JOIN first_human_responses fr
          ON sr.attribution_source <> 'legacy_unknown'
         AND fr.responded_at >= sr.created_at
         AND (
           (fr.entity_type = 'report' AND fr.entity_id = sr.id)
           OR (fr.entity_type = 'incident' AND fr.entity_id = sr.incident_id)
         )
        GROUP BY sr.id, sr.department_id
      ),
      resolution_times AS (
        SELECT sr.id, sr.department_id,
          (julianday(MIN(e.event_at)) - julianday(sr.created_at)) * 24.0 AS resolution_hours
        FROM scoped_reports sr
        LEFT JOIN first_human_responses fr
          ON fr.responded_at >= sr.created_at
         AND (
           (fr.entity_type = 'report' AND fr.entity_id = sr.id)
           OR (fr.entity_type = 'incident' AND fr.entity_id = sr.incident_id)
         )
        LEFT JOIN lifecycle_events e
          ON e.event_at >= sr.created_at
         AND e.is_human = 1
         AND e.actor_role <> 'citizen'
         AND sr.attribution_source <> 'legacy_unknown'
         AND e.event_type IN ('report_resolved','incident_resolved')
         AND (
           (e.entity_type = 'report' AND e.entity_id = sr.id)
           OR (e.entity_type = 'incident' AND e.entity_id = sr.incident_id)
         )
        GROUP BY sr.id, sr.department_id
      ),
      reopen_counts AS (
        SELECT sr.id, sr.department_id,
          MAX(CASE WHEN e.event_type IN ('report_reopened','incident_reopened') THEN 1 ELSE 0 END) AS reopened
        FROM scoped_reports sr
        LEFT JOIN lifecycle_events e
          ON (e.entity_type = 'report' AND e.entity_id = sr.id)
          OR (e.entity_type = 'incident' AND e.entity_id = sr.incident_id)
        WHERE sr.attribution_source <> 'legacy_unknown'
          AND ((e.is_human = 1 AND e.actor_role <> 'citizen') OR e.id IS NULL)
        GROUP BY sr.id, sr.department_id
      ),
      report_agg AS (
        SELECT sr.department_id,
          COUNT(*) AS report_count,
          SUM(CASE WHEN sr.attribution_source = 'legacy_unknown'
                     AND sr.attribution_migration_derived = 1 THEN 1 ELSE 0 END) AS unattributed_reports,
          SUM(CASE WHEN sr.status_key = 'submitted' THEN 1 ELSE 0 END) AS submitted_reports,
          SUM(CASE WHEN sr.status_key = 'under_review' THEN 1 ELSE 0 END) AS under_review_reports,
          SUM(CASE WHEN sr.status_key = 'assigned' THEN 1 ELSE 0 END) AS assigned_reports,
          SUM(CASE WHEN sr.status_key = 'resolved' THEN 1 ELSE 0 END) AS resolved_reports,
          SUM(CASE WHEN sr.status_key = 'closed' THEN 1 ELSE 0 END) AS closed_reports,
          SUM(CASE WHEN sr.status_key IN ('resolved','closed') THEN 1 ELSE 0 END) AS completed_reports,
          SUM(CASE WHEN sr.data_integrity_status = 'verified' THEN 1 ELSE 0 END) AS verified_location_reports,
          SUM(CASE WHEN sr.location_source_key IN ('gps','manual_map') THEN 1 ELSE 0 END) AS precise_location_reports,
          SUM(CASE WHEN sr.pin_code IS NOT NULL AND sr.pin_code <> '' THEN 1 ELSE 0 END) AS reports_with_pin,
          SUM(CASE WHEN sr.location_accuracy_meters IS NOT NULL THEN 1 ELSE 0 END) AS reports_with_location_accuracy,
          ROUND(AVG(sr.geographic_confidence), 4) AS average_geographic_confidence,
          ROUND(AVG(sr.evidence_confidence), 4) AS average_evidence_confidence,
          SUM(CASE WHEN rt.response_hours >= 0 THEN 1 ELSE 0 END) AS first_response_eligible,
          ROUND(AVG(CASE WHEN rt.response_hours >= 0 THEN rt.response_hours END), 4) AS average_first_response_hours,
          SUM(CASE WHEN rst.resolution_hours >= 0 THEN 1 ELSE 0 END) AS resolution_eligible,
          ROUND(AVG(CASE WHEN rst.resolution_hours >= 0 THEN rst.resolution_hours END), 4) AS average_resolution_hours,
          SUM(CASE WHEN rc.reopened = 1 THEN 1 ELSE 0 END) AS reopened_reports
        FROM scoped_reports sr
        LEFT JOIN response_times rt ON rt.id = sr.id
        LEFT JOIN resolution_times rst ON rst.id = sr.id
        LEFT JOIN reopen_counts rc ON rc.id = sr.id
        WHERE sr.department_id IS NOT NULL
        GROUP BY sr.department_id
      ),
      incident_agg AS (
        SELECT fi.department_id,
          COUNT(DISTINCT fi.id) AS incident_count,
          COUNT(DISTINCT CASE WHEN fi.status_key NOT IN ('resolved','closed','dismissed') THEN fi.id END) AS active_incidents,
          COUNT(DISTINCT CASE WHEN fi.assigned_department_id IS NOT NULL THEN fi.id END) AS department_assigned_incidents,
          COUNT(DISTINCT CASE WHEN fi.assigned_officer_id IS NOT NULL THEN fi.id END) AS officer_assigned_incidents,
          COUNT(ah.id) AS assignment_changes
        FROM filtered_incidents fi
        LEFT JOIN assignment_history ah ON ah.incident_id = fi.id
        WHERE fi.department_id IS NOT NULL
        GROUP BY fi.department_id
      ),
      departments_in_scope AS (
        SELECT department_id FROM report_agg
        UNION SELECT department_id FROM incident_agg
      )
      SELECT d.id AS department_id, d.code AS department_code, d.name AS department_name,
        COALESCE(ra.report_count, 0) AS report_count,
        COALESCE(ra.unattributed_reports, 0) AS unattributed_reports,
        COALESCE(ra.submitted_reports, 0) AS submitted_reports,
        COALESCE(ra.under_review_reports, 0) AS under_review_reports,
        COALESCE(ra.assigned_reports, 0) AS assigned_reports,
        COALESCE(ra.resolved_reports, 0) AS resolved_reports,
        COALESCE(ra.closed_reports, 0) AS closed_reports,
        COALESCE(ra.completed_reports, 0) AS completed_reports,
        COALESCE(ia.incident_count, 0) AS incident_count,
        COALESCE(ia.active_incidents, 0) AS active_incidents,
        COALESCE(ia.department_assigned_incidents, 0) AS department_assigned_incidents,
        COALESCE(ia.officer_assigned_incidents, 0) AS officer_assigned_incidents,
        COALESCE(ia.assignment_changes, 0) AS assignment_changes,
        COALESCE(ra.verified_location_reports, 0) AS verified_location_reports,
        COALESCE(ra.precise_location_reports, 0) AS precise_location_reports,
        COALESCE(ra.reports_with_pin, 0) AS reports_with_pin,
        COALESCE(ra.reports_with_location_accuracy, 0) AS reports_with_location_accuracy,
        COALESCE(ra.average_geographic_confidence, 0) AS average_geographic_confidence,
        COALESCE(ra.average_evidence_confidence, 0) AS average_evidence_confidence,
        COALESCE(ra.first_response_eligible, 0) AS first_response_eligible,
        ra.average_first_response_hours,
        COALESCE(ra.resolution_eligible, 0) AS resolution_eligible,
        ra.average_resolution_hours,
        COALESCE(ra.reopened_reports, 0) AS reopened_reports
      FROM departments_in_scope ds
      JOIN departments d ON d.id = ds.department_id
      LEFT JOIN report_agg ra ON ra.department_id = ds.department_id
      LEFT JOIN incident_agg ia ON ia.department_id = ds.department_id
      ORDER BY d.code ASC
    `).all(...params) as Record<string, unknown>[];
  }

  public getDepartmentPerformanceStatusRows(filters: DepartmentPerformanceFilters = {}): Record<string, unknown>[] {
    const params: (string | number)[] = [];
    const reportsCte = this.performanceReportCte(filters, params);
    return this.db.prepare(`
      WITH ${reportsCte}
      SELECT sr.department_id, sr.status_key, COUNT(*) AS count
      FROM scoped_reports sr
      WHERE sr.department_id IS NOT NULL
      GROUP BY sr.department_id, sr.status_key
      ORDER BY sr.department_id, sr.status_key
    `).all(...params) as Record<string, unknown>[];
  }

  public getDepartmentFirstResponseDurations(filters: DepartmentPerformanceFilters = {}): Record<string, unknown>[] {
    const params: (string | number)[] = [];
    const reportsCte = this.performanceReportCte(filters, params);
    return this.db.prepare(`
      WITH ${reportsCte}
      SELECT sr.department_id,
             (julianday(MIN(fr.responded_at)) - julianday(sr.created_at)) * 24.0 AS response_hours
      FROM scoped_reports sr
      LEFT JOIN first_human_responses fr
        ON fr.responded_at >= sr.created_at
       AND (
         (fr.entity_type = 'report' AND fr.entity_id = sr.id)
         OR (fr.entity_type = 'incident' AND fr.entity_id = sr.incident_id)
       )
      WHERE sr.department_id IS NOT NULL
        AND sr.attribution_source <> 'legacy_unknown'
      GROUP BY sr.id, sr.department_id
      HAVING response_hours >= 0
      ORDER BY sr.department_id, response_hours
    `).all(...params) as Record<string, unknown>[];
  }

  public getDepartmentIncidentStatusRows(filters: DepartmentPerformanceFilters = {}): Record<string, unknown>[] {
    const params: (string | number)[] = [];
    const now = new Date().toISOString();
    params.push(now, now);
    const where = this.appendPerformanceIncidentFilters(filters, params);
    return this.db.prepare(`
      WITH scoped_incidents AS (
        SELECT i.id, i.category_name, i.status_key, i.created_at,
               COALESCE(i.assigned_department_id, m.department_id) AS department_id
        FROM incidents i
        LEFT JOIN department_category_mappings m
          ON m.category_name = i.category_name
         AND m.active = 1
         AND m.effective_from <= ?
         AND (m.effective_to IS NULL OR m.effective_to >= ?)
      ),
      filtered_incidents AS (SELECT si.* FROM scoped_incidents si ${where})
      SELECT fi.department_id, fi.status_key, COUNT(*) AS count
      FROM filtered_incidents fi
      WHERE fi.department_id IS NOT NULL
      GROUP BY fi.department_id, fi.status_key
      ORDER BY fi.department_id, fi.status_key
    `).all(...params) as Record<string, unknown>[];
  }

  public getDepartmentLifecycleRows(filters: DepartmentPerformanceFilters = {}): Record<string, unknown>[] {
    const params: (string | number)[] = [];
    const clauses: string[] = [];
    if (filters.departmentId) clauses.push('e.department_id = ?'), params.push(filters.departmentId);
    if (filters.from) clauses.push('e.event_at >= ?'), params.push(filters.from);
    if (filters.to) clauses.push('e.event_at <= ?'), params.push(filters.to);
    if (filters.category) {
      clauses.push(`(
        (e.entity_type = 'report' AND EXISTS (
          SELECT 1 FROM reports r WHERE r.id = e.entity_id AND r.category_name = ?
        )) OR
        (e.entity_type = 'incident' AND EXISTS (
          SELECT 1 FROM incidents i WHERE i.id = e.entity_id AND i.category_name = ?
        ))
      )`);
      params.push(filters.category, filters.category);
    }
    if (filters.reportIds || filters.incidentIds) {
      const entityClauses: string[] = [];
      if (filters.reportIds) {
        if (filters.reportIds.length === 0) entityClauses.push('0 = 1');
        else {
          entityClauses.push(`(e.entity_type = 'report' AND e.entity_id IN (${filters.reportIds.map(() => '?').join(',')}))`);
          params.push(...filters.reportIds);
        }
      }
      if (filters.incidentIds) {
        if (filters.incidentIds.length === 0) entityClauses.push('0 = 1');
        else {
          entityClauses.push(`(e.entity_type = 'incident' AND e.entity_id IN (${filters.incidentIds.map(() => '?').join(',')}))`);
          params.push(...filters.incidentIds);
        }
      }
      clauses.push(`(${entityClauses.join(' OR ')})`);
    }
    return this.db.prepare(`
      SELECT e.department_id, e.event_type, COUNT(*) AS event_count
      FROM lifecycle_events e
      ${clauses.length > 0 ? `WHERE ${clauses.join(' AND ')} AND e.department_id IS NOT NULL` : 'WHERE e.department_id IS NOT NULL'}
      GROUP BY e.department_id, e.event_type
      ORDER BY e.department_id, e.event_type
    `).all(...params) as Record<string, unknown>[];
  }

  public getDepartmentSlaPerformanceRows(filters: DepartmentPerformanceFilters = {}): Record<string, unknown>[] {
    const params: (string | number)[] = [];
    const reportsCte = this.performanceReportCte(filters, params);
    const referenceAt = filters.to ?? new Date().toISOString();
    params.push(referenceAt, referenceAt);
    return this.db.prepare(`
      WITH
      ${reportsCte},
      lifecycle_metrics AS (
        SELECT sr.id,
          (julianday(MIN(fr.responded_at)) - julianday(sr.created_at)) * 24.0 AS response_hours,
          (julianday(MIN(CASE WHEN e.event_type IN (
             'report_resolved','incident_resolved'
           )
             AND e.is_human = 1 AND e.actor_role <> 'citizen'
             THEN e.event_at END)) - julianday(sr.created_at)) * 24.0 AS resolution_hours
        FROM scoped_reports sr
        LEFT JOIN first_human_responses fr
          ON fr.responded_at >= sr.created_at
         AND (
           (fr.entity_type = 'report' AND fr.entity_id = sr.id)
           OR (fr.entity_type = 'incident' AND fr.entity_id = sr.incident_id)
         )
        LEFT JOIN lifecycle_events e
          ON e.event_at >= sr.created_at
         AND ((e.entity_type = 'report' AND e.entity_id = sr.id)
           OR (e.entity_type = 'incident' AND e.entity_id = sr.incident_id))
        GROUP BY sr.id
      )
      SELECT cfg.id AS config_id, cfg.department_id, cfg.category_name,
        cfg.response_target_hours, cfg.resolution_target_hours,
        COUNT(DISTINCT CASE WHEN sr.attribution_source <> 'legacy_unknown'
          AND sr.created_at IS NOT NULL AND trim(sr.created_at) <> '' THEN sr.id END) AS response_denominator,
        COUNT(DISTINCT CASE WHEN lm.response_hours >= 0 THEN sr.id END) AS response_eligible,
        SUM(CASE WHEN lm.response_hours >= 0 AND lm.response_hours <= cfg.response_target_hours THEN 1 ELSE 0 END)
          AS response_met,
        SUM(CASE WHEN lm.response_hours >= 0 AND lm.response_hours > cfg.response_target_hours THEN 1 ELSE 0 END)
          AS response_breached,
        COUNT(DISTINCT CASE WHEN lm.response_hours IS NULL
          AND sr.status_key NOT IN ('resolved','closed','dismissed')
          AND sr.attribution_source <> 'legacy_unknown' THEN sr.id END) AS response_unresolved,
        COUNT(DISTINCT CASE WHEN lm.response_hours IS NULL
          AND sr.status_key NOT IN ('resolved','closed','dismissed')
          AND sr.attribution_source <> 'legacy_unknown'
          AND (julianday(?) - julianday(sr.created_at)) * 24.0 > cfg.response_target_hours THEN sr.id END) AS response_overdue,
        COUNT(DISTINCT CASE WHEN lm.resolution_hours >= 0 THEN sr.id END) AS resolution_eligible,
        SUM(CASE WHEN lm.resolution_hours >= 0 AND lm.resolution_hours <= cfg.resolution_target_hours THEN 1 ELSE 0 END)
          AS resolution_met,
        SUM(CASE WHEN lm.resolution_hours >= 0 AND lm.resolution_hours > cfg.resolution_target_hours THEN 1 ELSE 0 END)
          AS resolution_breached,
        COUNT(DISTINCT CASE WHEN lm.resolution_hours IS NULL
          AND sr.status_key NOT IN ('resolved','closed','dismissed')
          AND sr.attribution_source <> 'legacy_unknown' THEN sr.id END) AS resolution_unresolved,
        COUNT(DISTINCT CASE WHEN lm.resolution_hours IS NULL
          AND sr.status_key NOT IN ('resolved','closed','dismissed')
          AND sr.attribution_source <> 'legacy_unknown'
          AND (julianday(?) - julianday(sr.created_at)) * 24.0 > cfg.resolution_target_hours THEN sr.id END) AS resolution_overdue,
        COUNT(DISTINCT CASE WHEN sr.attribution_source = 'legacy_unknown' THEN sr.id END) AS ineligible_legacy
      FROM sla_configs cfg
      JOIN scoped_reports sr
        ON sr.department_id = cfg.department_id
       AND (cfg.category_name IS NULL OR cfg.category_name = sr.category_name)
      LEFT JOIN lifecycle_metrics lm ON lm.id = sr.id
      WHERE cfg.enabled = 1
        AND cfg.time_basis = 'calendar_hours'
        AND cfg.effective_from <= sr.created_at
        AND (cfg.effective_to IS NULL OR cfg.effective_to >= sr.created_at)
      GROUP BY cfg.id, cfg.department_id, cfg.category_name,
        cfg.response_target_hours, cfg.resolution_target_hours
      HAVING response_denominator > 0
      ORDER BY cfg.department_id, cfg.category_name
    `).all(...params) as Record<string, unknown>[];
  }

  private mapReport(r: Record<string, unknown>): Report {
    return {
      id: String(r.id),
      title: String(r.title),
      description: String(r.description),
      category: String(r.category_name) as ReportCategory,
      subcategory: r.subcategory ? String(r.subcategory) : null,
      locationName: String(r.location_name),
      latitude: Number(r.latitude),
      longitude: Number(r.longitude),
      citizenId: String(r.citizen_id),
      citizenName: String(r.citizen_name),
      citizenEmail: String(r.citizen_email),
      status: String(r.status_key) as ReportStatus,
      urgency: String(r.urgency_key) as UrgencyLevel,
      incidentId: r.incident_id ? String(r.incident_id) : null,
      images: JSON.parse(String(r.images_json)) as string[],
      stateId: r.state_id ? String(r.state_id) : null,
      districtId: r.district_id ? String(r.district_id) : null,
      subDistrictId: r.sub_district_id ? String(r.sub_district_id) : null,
      blockId: r.block_id ? String(r.block_id) : null,
      localityId: r.locality_id ? String(r.locality_id) : null,
      pinCode: r.pin_code ? String(r.pin_code) : null,
      locationSource: String(r.location_source_key) as Report['locationSource'],
      locationAccuracyMeters: r.location_accuracy_meters !== null ? Number(r.location_accuracy_meters) : null,
      address: r.address ? String(r.address) : null,
      landmark: r.landmark ? String(r.landmark) : null,
      geographicConfidence: Number(r.geographic_confidence),
      evidenceConfidence: Number(r.evidence_confidence),
      dataIntegrityStatus: String(r.data_integrity_status) as Report['dataIntegrityStatus'],
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }

  public listReports(): Report[] {
    const rows = this.db.prepare('SELECT * FROM reports ORDER BY created_at DESC').all() as Record<string, unknown>[];
    return rows.map((r) => this.mapReport(r));
  }

  public saveOfficerDecision(input: {
    id: string;
    reportId: string;
    officerId: string;
    decisionType: string;
    aiAssessmentId: string | null;
    aiRecommendedPriority: string | null;
    operationalPriority: string;
    overrideReason: string | null;
  }): void {
    this.db
      .prepare(
        `INSERT INTO officer_decisions (id, report_id, officer_id, decision_type, ai_assessment_id, ai_recommended_priority, operational_priority, override_reason, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.id,
        input.reportId,
        input.officerId,
        input.decisionType,
        input.aiAssessmentId,
        input.aiRecommendedPriority,
        input.operationalPriority,
        input.overrideReason,
        new Date().toISOString()
      );
  }

  public getLatestOfficerDecision(reportId: string): Record<string, unknown> | null {
    return (
      this.db
        .prepare('SELECT * FROM officer_decisions WHERE report_id = ? ORDER BY created_at DESC LIMIT 1')
        .get(reportId) as Record<string, unknown> | undefined
    ) ?? null;
  }

  public listOfficerDecisions(reportId: string): Record<string, unknown>[] {
    return this.db
      .prepare('SELECT * FROM officer_decisions WHERE report_id = ? ORDER BY created_at ASC')
      .all(reportId) as Record<string, unknown>[];
  }

  public getReportById(id: string): Report | null {
    const row = this.db.prepare('SELECT * FROM reports WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return row ? this.mapReport(row) : null;
  }

  public savePriorityAssessment(input: {
    id: string;
    reportId: string;
    priority: string;
    severity: string;
    urgency: string;
    confidence: number;
    factors: Record<string, number>;
    evidence: unknown[];
    explanation: string;
    recommendedAction: string;
    assessmentVersion: string;
    processingStatus: string;
    reviewStatus: string;
  }): void {
    this.db
      .prepare(
        `INSERT INTO priority_assessments
         (id, report_id, priority, severity, urgency, confidence, factors_json, evidence_json, explanation, recommended_action, assessment_version, processing_status, review_status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.id,
        input.reportId,
        input.priority,
        input.severity,
        input.urgency,
        input.confidence,
        JSON.stringify(input.factors),
        JSON.stringify(input.evidence),
        input.explanation,
        input.recommendedAction,
        input.assessmentVersion,
        input.processingStatus,
        input.reviewStatus,
        new Date().toISOString()
      );
  }

  public getLatestPriorityAssessment(reportId: string): Record<string, unknown> | null {
    return (
      this.db
        .prepare('SELECT * FROM priority_assessments WHERE report_id = ? ORDER BY created_at DESC LIMIT 1')
        .get(reportId) as Record<string, unknown> | undefined
    ) ?? null;
  }

  public listPriorityAssessments(reportId: string): Record<string, unknown>[] {
    return this.db
      .prepare('SELECT * FROM priority_assessments WHERE report_id = ? ORDER BY created_at ASC')
      .all(reportId) as Record<string, unknown>[];
  }

  public upsertReport(r: Report): void {
    this.db
      .prepare(`
        INSERT INTO reports (
          id, title, description, category_name, subcategory, location_name, latitude, longitude,
          citizen_id, citizen_name, citizen_email, status_key, urgency_key, incident_id, images_json,
          state_id, district_id, sub_district_id, block_id, locality_id, pin_code,
          location_source_key, location_accuracy_meters, address, landmark,
          geographic_confidence, evidence_confidence, data_integrity_status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          title = excluded.title,
          description = excluded.description,
          category_name = excluded.category_name,
          subcategory = excluded.subcategory,
          location_name = excluded.location_name,
          latitude = excluded.latitude,
          longitude = excluded.longitude,
          status_key = excluded.status_key,
          urgency_key = excluded.urgency_key,
          incident_id = excluded.incident_id,
          images_json = excluded.images_json,
          state_id = excluded.state_id,
          district_id = excluded.district_id,
          sub_district_id = excluded.sub_district_id,
          block_id = excluded.block_id,
          locality_id = excluded.locality_id,
          pin_code = excluded.pin_code,
          location_source_key = excluded.location_source_key,
          location_accuracy_meters = excluded.location_accuracy_meters,
          address = excluded.address,
          landmark = excluded.landmark,
          geographic_confidence = excluded.geographic_confidence,
          evidence_confidence = excluded.evidence_confidence,
          data_integrity_status = excluded.data_integrity_status,
          updated_at = excluded.updated_at
      `)
      .run(
        r.id, r.title, r.description, r.category, r.subcategory, r.locationName, r.latitude, r.longitude,
        r.citizenId, r.citizenName, r.citizenEmail, r.status, r.urgency, r.incidentId, JSON.stringify(r.images),
        r.stateId, r.districtId, r.subDistrictId, r.blockId, r.localityId, r.pinCode,
        r.locationSource, r.locationAccuracyMeters, r.address, r.landmark,
        r.geographicConfidence, r.evidenceConfidence, r.dataIntegrityStatus, r.createdAt, r.updatedAt
      );
  }

  public deleteReportById(id: string): void {
    const existing = this.getReportById(id);
    this.db.prepare('DELETE FROM reports WHERE id = ?').run(id);
    if (existing) {
      this.recordDeletedReport(existing.id, existing.citizenId, new Date().toISOString());
      if (existing.incidentId) {
        const inc = this.getIncidentById(existing.incidentId);
        if (inc && inc.reportIds.includes(id)) {
          this.upsertIncident({
            ...inc,
            reportIds: inc.reportIds.filter((rid) => rid !== id),
            updatedAt: new Date().toISOString(),
          });
        }
      }
    }
  }

  public recordDeletedReport(reportId: string, ownerId: string, deletedAt: string): void {
    this.db
      .prepare(
        `INSERT INTO deleted_records (entity_type, entity_id, owner_id, deleted_at)
         VALUES ('report', ?, ?, ?)
         ON CONFLICT(entity_type, entity_id) DO UPDATE SET deleted_at = excluded.deleted_at`
      )
      .run(reportId, ownerId, deletedAt);
  }

  public listDeletedReportsSince(sinceIso: string): DeletedRecord[] {
    const rows = sinceIso
      ? (this.db
          .prepare("SELECT * FROM deleted_records WHERE entity_type = 'report' AND deleted_at >= ? ORDER BY deleted_at ASC")
          .all(sinceIso) as Record<string, unknown>[])
      : (this.db
          .prepare("SELECT * FROM deleted_records WHERE entity_type = 'report' ORDER BY deleted_at ASC")
          .all() as Record<string, unknown>[]);
    return rows.map((r) => ({
      entityType: 'report',
      entityId: String(r.entity_id),
      ownerId: String(r.owner_id),
      deletedAt: String(r.deleted_at),
    }));
  }

  public getIdempotentSyncResponse(idempotencyKey: string, userId: string): Record<string, unknown> | null {
    const row = this.db
      .prepare('SELECT response_json FROM sync_idempotency WHERE idempotency_key = ? AND user_id = ?')
      .get(idempotencyKey, userId) as { response_json: string } | undefined;
    return row ? (JSON.parse(row.response_json) as Record<string, unknown>) : null;
  }

  public saveIdempotentSyncResponse(
    idempotencyKey: string,
    userId: string,
    deviceId: string,
    response: Record<string, unknown>,
    createdAt: string
  ): void {
    this.db
      .prepare(
        `INSERT OR IGNORE INTO sync_idempotency (idempotency_key, user_id, device_id, response_json, created_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(idempotencyKey, userId, deviceId, JSON.stringify(response), createdAt);
  }

  public saveAnalysis(analysis: AIAnalysis): void {
    this.db
      .prepare(`
        INSERT INTO ai_analyses (report_id, payload_json, updated_at)
        VALUES (?, ?, ?)
        ON CONFLICT(report_id) DO UPDATE SET payload_json = excluded.payload_json, updated_at = excluded.updated_at
      `)
      .run(analysis.reportId, JSON.stringify(analysis), analysis.processedAt);
  }

  public getAnalysis(reportId: string): AIAnalysis | null {
    const row = this.db.prepare('SELECT payload_json FROM ai_analyses WHERE report_id = ?').get(reportId) as { payload_json: string } | undefined;
    return row ? (JSON.parse(row.payload_json) as AIAnalysis) : null;
  }

  private mapIncident(r: Record<string, unknown>): Incident {
    return {
      id: String(r.id),
      title: String(r.title),
      category: String(r.category_name) as ReportCategory,
      description: String(r.description),
      locationName: String(r.location_name),
      latitude: Number(r.latitude),
      longitude: Number(r.longitude),
      radiusMeters: Number(r.radius_meters),
      reportIds: JSON.parse(String(r.report_ids_json)) as string[],
      severity: String(r.severity_key) as Incident['severity'],
      priority: String(r.priority_code) as Incident['priority'],
      confidence: Number(r.confidence),
      geographicConfidence: Number(r.geographic_confidence),
      evidenceConfidence: Number(r.evidence_confidence),
      status: String(r.status_key) as Incident['status'],
      isAIGenerated: Boolean(r.is_ai_generated),
      humanReviewed: Boolean(r.human_reviewed),
      reviewedBy: r.reviewed_by ? String(r.reviewed_by) : null,
      reviewedAt: r.reviewed_at ? String(r.reviewed_at) : null,
      reviewNotes: r.review_notes ? String(r.review_notes) : null,
      assignedDepartmentId: r.assigned_department_id ? String(r.assigned_department_id) : null,
      assignedDepartmentName: r.assigned_department_name ? String(r.assigned_department_name) : null,
      assignedOfficerId: r.assigned_officer_id ? String(r.assigned_officer_id) : null,
      assignedOfficerName: r.assigned_officer_name ? String(r.assigned_officer_name) : null,
      resolutionNotes: r.resolution_notes ? String(r.resolution_notes) : null,
      resolvedAt: r.resolved_at ? String(r.resolved_at) : null,
      evidence: JSON.parse(String(r.evidence_json)) as string[],
      stateId: r.state_id ? String(r.state_id) : null,
      districtId: r.district_id ? String(r.district_id) : null,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }

  public listIncidents(): Incident[] {
    const rows = this.db.prepare('SELECT * FROM incidents ORDER BY created_at DESC').all() as Record<string, unknown>[];
    return rows.map((r) => this.mapIncident(r));
  }

  public getIncidentById(id: string): Incident | null {
    const row = this.db.prepare('SELECT * FROM incidents WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return row ? this.mapIncident(row) : null;
  }

  public upsertIncident(i: Incident): void {
    this.db
      .prepare(`
        INSERT INTO incidents (
          id, title, category_name, description, location_name, latitude, longitude, radius_meters,
          report_ids_json, severity_key, priority_code, confidence, geographic_confidence, evidence_confidence,
          status_key, is_ai_generated, human_reviewed, reviewed_by, reviewed_at, review_notes,
          assigned_department_id, assigned_department_name, assigned_officer_id, assigned_officer_name,
          resolution_notes, resolved_at, evidence_json, state_id, district_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          title = excluded.title,
          report_ids_json = excluded.report_ids_json,
          severity_key = excluded.severity_key,
          priority_code = excluded.priority_code,
          status_key = excluded.status_key,
          human_reviewed = excluded.human_reviewed,
          reviewed_by = excluded.reviewed_by,
          reviewed_at = excluded.reviewed_at,
          review_notes = excluded.review_notes,
          assigned_department_id = excluded.assigned_department_id,
          assigned_department_name = excluded.assigned_department_name,
          assigned_officer_id = excluded.assigned_officer_id,
          assigned_officer_name = excluded.assigned_officer_name,
          resolution_notes = excluded.resolution_notes,
          resolved_at = excluded.resolved_at,
          updated_at = excluded.updated_at
      `)
      .run(
        i.id, i.title, i.category, i.description, i.locationName, i.latitude, i.longitude, i.radiusMeters,
        JSON.stringify(i.reportIds), i.severity, i.priority, i.confidence, i.geographicConfidence, i.evidenceConfidence,
        i.status, i.isAIGenerated ? 1 : 0, i.humanReviewed ? 1 : 0, i.reviewedBy, i.reviewedAt, i.reviewNotes,
        i.assignedDepartmentId, i.assignedDepartmentName, i.assignedOfficerId, i.assignedOfficerName,
        i.resolutionNotes, i.resolvedAt, JSON.stringify(i.evidence), i.stateId, i.districtId, i.createdAt, i.updatedAt
      );
  }

  public listInspections(): InspectionRecord[] {
    const rows = this.db.prepare('SELECT * FROM inspections ORDER BY created_at DESC').all() as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      incidentId: String(r.incident_id),
      officerId: String(r.officer_id),
      officerName: String(r.officer_name),
      verifiedStatus: String(r.verified_status) as InspectionRecord['verifiedStatus'],
      observations: String(r.observations),
      checklist: JSON.parse(String(r.checklist_json)) as InspectionChecklist,
      evidencePhotos: JSON.parse(String(r.evidence_photos_json)) as string[],
      recommendedAction: String(r.recommended_action),
      inspectionDate: String(r.inspection_date),
      createdAt: String(r.created_at),
      departmentVerified: Boolean(r.department_verified),
      departmentRemarks: r.department_remarks ? String(r.department_remarks) : null,
      verifiedByOfficerId: r.verified_by_officer_id ? String(r.verified_by_officer_id) : null,
      verifiedByOfficerName: r.verified_by_officer_name ? String(r.verified_by_officer_name) : null,
      verifiedAt: r.verified_at ? String(r.verified_at) : null,
    }));
  }

  public upsertInspection(rec: InspectionRecord): void {
    this.db
      .prepare(`
        INSERT INTO inspections (
          id, incident_id, officer_id, officer_name, verified_status, observations, checklist_json,
          evidence_photos_json, recommended_action, inspection_date, created_at,
          department_verified, department_remarks, verified_by_officer_id, verified_by_officer_name, verified_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          verified_status = excluded.verified_status,
          observations = excluded.observations,
          department_verified = excluded.department_verified,
          department_remarks = excluded.department_remarks,
          verified_by_officer_id = excluded.verified_by_officer_id,
          verified_by_officer_name = excluded.verified_by_officer_name,
          verified_at = excluded.verified_at
      `)
      .run(
        rec.id, rec.incidentId, rec.officerId, rec.officerName, rec.verifiedStatus, rec.observations,
        JSON.stringify(rec.checklist), JSON.stringify(rec.evidencePhotos), rec.recommendedAction,
        rec.inspectionDate, rec.createdAt, rec.departmentVerified ? 1 : 0, rec.departmentRemarks,
        rec.verifiedByOfficerId, rec.verifiedByOfficerName, rec.verifiedAt
      );
  }

  public listNotificationsForUser(userId: string): Notification[] {
    const rows = this.db
      .prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC')
      .all(userId) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      userId: String(r.user_id),
      eventType: String(r.event_type),
      title: String(r.title),
      message: String(r.message),
      priority: String(r.priority) as Notification['priority'],
      read: Boolean(r.is_read),
      relatedEntityId: r.related_entity_id ? String(r.related_entity_id) : null,
      relatedEntityType: r.related_entity_type ? String(r.related_entity_type) : null,
      createdAt: String(r.created_at),
    }));
  }

  public upsertNotification(n: Notification): void {
    this.db
      .prepare(`
        INSERT INTO notifications (id, user_id, event_type, title, message, priority, is_read, related_entity_id, related_entity_type, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET is_read = excluded.is_read
      `)
      .run(n.id, n.userId, n.eventType, n.title, n.message, n.priority, n.read ? 1 : 0, n.relatedEntityId, n.relatedEntityType, n.createdAt);
  }

  public markNotificationRead(id: string, userId: string): void {
    this.db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?').run(id, userId);
  }

  public markAllNotificationsRead(userId: string): void {
    this.db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').run(userId);
  }

  // AI Conversations
  public createAiConversation(userId: string, title: string): AiConversation {
    const now = new Date().toISOString();
    const id = `CONV-${Date.now()}-${crypto.randomInt(100, 999)}`;
    const conversation: AiConversation = { id, userId, title, createdAt: now, updatedAt: now };
    this.db.prepare(`
      INSERT INTO ai_conversations (id, user_id, title, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(id, userId, title, now, now);
    return conversation;
  }

  public getAiConversation(id: string): AiConversation | null {
    const row = this.db.prepare('SELECT * FROM ai_conversations WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      id: String(row.id),
      userId: String(row.user_id),
      title: String(row.title),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  public listAiConversations(userId: string): AiConversation[] {
    const rows = this.db.prepare('SELECT * FROM ai_conversations WHERE user_id = ? ORDER BY updated_at DESC').all(userId) as Record<string, unknown>[];
    return rows.map((row) => ({
      id: String(row.id),
      userId: String(row.user_id),
      title: String(row.title),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    }));
  }

  public updateAiConversationTitle(id: string, title: string): void {
    const now = new Date().toISOString();
    this.db.prepare('UPDATE ai_conversations SET title = ?, updated_at = ? WHERE id = ?').run(title, now, id);
  }

  public deleteAiConversation(id: string): void {
    this.db.prepare('DELETE FROM ai_conversations WHERE id = ?').run(id);
  }

  // AI Messages
  public addAiMessage(conversationId: string, role: 'user' | 'assistant', content: string, metadata: Record<string, unknown> = {}): AiMessage {
    const now = new Date().toISOString();
    const id = `MSG-${Date.now()}-${crypto.randomInt(100, 999)}`;
    const message: AiMessage = { id, conversationId, role, content, metadataJson: JSON.stringify(metadata), createdAt: now };
    this.withTransaction(() => {
      this.db.prepare(`
        INSERT INTO ai_messages (id, conversation_id, role, content, metadata_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(id, conversationId, role, content, JSON.stringify(metadata), now);
      this.db.prepare('UPDATE ai_conversations SET updated_at = ? WHERE id = ?').run(now, conversationId);
    });
    return message;
  }

  public getAiMessages(conversationId: string): AiMessage[] {
    const rows = this.db.prepare('SELECT * FROM ai_messages WHERE conversation_id = ? ORDER BY created_at ASC').all(conversationId) as Record<string, unknown>[];
    return rows.map((row) => ({
      id: String(row.id),
      conversationId: String(row.conversation_id),
      role: row.role as 'user' | 'assistant',
      content: String(row.content),
      metadataJson: String(row.metadata_json),
      createdAt: String(row.created_at),
    }));
  }

  // Citizen Response Drafts
  public createCitizenResponseDraft(input: {
    reportId: string;
    draftedBy: string;
    content: string;
    aiGenerated?: boolean;
    aiMetadata?: Record<string, unknown>;
  }): CitizenResponseDraft {
    const now = new Date().toISOString();
    const id = `CRD-${Date.now()}-${crypto.randomInt(100, 999)}`;
    const draft: CitizenResponseDraft = {
      id,
      reportId: input.reportId,
      draftedBy: input.draftedBy,
      content: input.content,
      status: 'draft',
      aiGenerated: input.aiGenerated ?? false,
      aiMetadataJson: input.aiMetadata ? JSON.stringify(input.aiMetadata) : null,
      submittedAt: null,
      reviewedBy: null,
      reviewedAt: null,
      reviewNotes: null,
      createdAt: now,
      updatedAt: now,
    };
    this.db.prepare(`
      INSERT INTO citizen_response_drafts (id, report_id, drafted_by, content, status, ai_generated, ai_metadata_json, submitted_at, reviewed_by, reviewed_at, review_notes, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, input.reportId, input.draftedBy, input.content, 'draft', input.aiGenerated ? 1 : 0, draft.aiMetadataJson, null, null, null, null, now, now);
    return draft;
  }

  public getCitizenResponseDraft(id: string): CitizenResponseDraft | null {
    const row = this.db.prepare('SELECT * FROM citizen_response_drafts WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      id: String(row.id),
      reportId: String(row.report_id),
      draftedBy: String(row.drafted_by),
      content: String(row.content),
      status: row.status as CitizenResponseDraft['status'],
      aiGenerated: Boolean(row.ai_generated),
      aiMetadataJson: row.ai_metadata_json ? String(row.ai_metadata_json) : null,
      submittedAt: row.submitted_at ? String(row.submitted_at) : null,
      reviewedBy: row.reviewed_by ? String(row.reviewed_by) : null,
      reviewedAt: row.reviewed_at ? String(row.reviewed_at) : null,
      reviewNotes: row.review_notes ? String(row.review_notes) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  public listCitizenResponseDrafts(reportId: string): CitizenResponseDraft[] {
    const rows = this.db.prepare('SELECT * FROM citizen_response_drafts WHERE report_id = ? ORDER BY created_at DESC').all(reportId) as Record<string, unknown>[];
    return rows.map((row) => ({
      id: String(row.id),
      reportId: String(row.report_id),
      draftedBy: String(row.drafted_by),
      content: String(row.content),
      status: row.status as CitizenResponseDraft['status'],
      aiGenerated: Boolean(row.ai_generated),
      aiMetadataJson: row.ai_metadata_json ? String(row.ai_metadata_json) : null,
      submittedAt: row.submitted_at ? String(row.submitted_at) : null,
      reviewedBy: row.reviewed_by ? String(row.reviewed_by) : null,
      reviewedAt: row.reviewed_at ? String(row.reviewed_at) : null,
      reviewNotes: row.review_notes ? String(row.review_notes) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    }));
  }

  public updateCitizenResponseDraft(id: string, updates: {
    content?: string;
    status?: CitizenResponseDraft['status'];
    submittedAt?: string | null;
    reviewedBy?: string | null;
    reviewedAt?: string | null;
    reviewNotes?: string | null;
  }): void {
    const now = new Date().toISOString();
    const current = this.getCitizenResponseDraft(id);
    if (!current) return;
    const content = updates.content ?? current.content;
    const status = updates.status ?? current.status;
    const submittedAt = updates.submittedAt !== undefined ? updates.submittedAt : current.submittedAt;
    const reviewedBy = updates.reviewedBy !== undefined ? updates.reviewedBy : current.reviewedBy;
    const reviewedAt = updates.reviewedAt !== undefined ? updates.reviewedAt : current.reviewedAt;
    const reviewNotes = updates.reviewNotes !== undefined ? updates.reviewNotes : current.reviewNotes;
    this.db.prepare(`
      UPDATE citizen_response_drafts
      SET content = ?, status = ?, submitted_at = ?, reviewed_by = ?, reviewed_at = ?, review_notes = ?, updated_at = ?
      WHERE id = ?
    `).run(content, status, submittedAt, reviewedBy, reviewedAt, reviewNotes, now, id);
  }

  // Official Responses
  public createOfficialResponse(input: {
    reportId: string;
    draftId: string | null;
    content: string;
    approvedBy: string;
    visibleToCitizen?: boolean;
  }): OfficialResponse {
    const now = new Date().toISOString();
    const id = `OR-${Date.now()}-${crypto.randomInt(100, 999)}`;
    const response: OfficialResponse = {
      id,
      reportId: input.reportId,
      draftId: input.draftId,
      content: input.content,
      approvedBy: input.approvedBy,
      approvedAt: now,
      visibleToCitizen: input.visibleToCitizen ?? true,
      createdAt: now,
    };
    this.withTransaction(() => {
      this.db.prepare(`
        INSERT INTO official_responses (id, report_id, draft_id, content, approved_by, approved_at, visible_to_citizen, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(id, input.reportId, input.draftId, input.content, input.approvedBy, now, response.visibleToCitizen ? 1 : 0, now);
      if (input.draftId) {
        this.updateCitizenResponseDraft(input.draftId, { status: 'approved', reviewedBy: input.approvedBy, reviewedAt: now });
      }
    });
    return response;
  }

  public getOfficialResponse(id: string): OfficialResponse | null {
    const row = this.db.prepare('SELECT * FROM official_responses WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      id: String(row.id),
      reportId: String(row.report_id),
      draftId: row.draft_id ? String(row.draft_id) : null,
      content: String(row.content),
      approvedBy: String(row.approved_by),
      approvedAt: String(row.approved_at),
      visibleToCitizen: Boolean(row.visible_to_citizen),
      createdAt: String(row.created_at),
    };
  }

  public listOfficialResponses(reportId: string): OfficialResponse[] {
    const rows = this.db.prepare('SELECT * FROM official_responses WHERE report_id = ? ORDER BY approved_at DESC').all(reportId) as Record<string, unknown>[];
    return rows.map((row) => ({
      id: String(row.id),
      reportId: String(row.report_id),
      draftId: row.draft_id ? String(row.draft_id) : null,
      content: String(row.content),
      approvedBy: String(row.approved_by),
      approvedAt: String(row.approved_at),
      visibleToCitizen: Boolean(row.visible_to_citizen),
      createdAt: String(row.created_at),
    }));
  }

  public getVisibleOfficialResponse(reportId: string): OfficialResponse | null {
    const row = this.db.prepare('SELECT * FROM official_responses WHERE report_id = ? AND visible_to_citizen = 1 ORDER BY approved_at DESC LIMIT 1').get(reportId) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      id: String(row.id),
      reportId: String(row.report_id),
      draftId: row.draft_id ? String(row.draft_id) : null,
      content: String(row.content),
      approvedBy: String(row.approved_by),
      approvedAt: String(row.approved_at),
      visibleToCitizen: Boolean(row.visible_to_citizen),
      createdAt: String(row.created_at),
    };
  }

  public listAuditLogs(limit = 100): AuditLog[] {
    const rows = this.db
      .prepare('SELECT * FROM audit_logs ORDER BY timestamp DESC LIMIT ?')
      .all(limit) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      action: String(r.action),
      module: String(r.module),
      recordId: r.record_id ? String(r.record_id) : null,
      userId: String(r.user_id),
      userEmail: String(r.user_email),
      userRole: String(r.user_role_key) as UserRole,
      details: String(r.details),
      timestamp: String(r.timestamp),
    }));
  }

  public insertAuditLog(log: AuditLog): void {
    this.db
      .prepare(`
        INSERT INTO audit_logs (id, action, module, record_id, user_id, user_email, user_role_key, details, timestamp)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(log.id, log.action, log.module, log.recordId, log.userId, log.userEmail, log.userRole, log.details, log.timestamp);
  }

  public listDataSources(): DataSourceConfig[] {
    const rows = this.db.prepare('SELECT * FROM data_sources').all() as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      type: String(r.type) as DataSourceConfig['type'],
      status: String(r.status) as DataSourceConfig['status'],
      lastSyncAt: r.last_sync_at ? String(r.last_sync_at) : null,
      recordCount: Number(r.record_count),
      notes: String(r.notes),
    }));
  }

  public toggleDataSource(id: string, status: 'active' | 'paused'): void {
    this.db.prepare('UPDATE data_sources SET status = ? WHERE id = ?').run(status, id);
  }

  public getSystemSettings(): SystemSettings {
    const row = this.db.prepare('SELECT value_json FROM system_settings WHERE key = ?').get('core') as { value_json: string } | undefined;
    return row ? (JSON.parse(row.value_json) as SystemSettings) : DEFAULT_SYSTEM_SETTINGS;
  }

  public updateSystemSettings(settings: SystemSettings): void {
    this.db
      .prepare('UPDATE system_settings SET value_json = ?, updated_at = ? WHERE key = ?')
      .run(JSON.stringify(settings), new Date().toISOString(), 'core');
  }

  public updateSyncCheckpoint(deviceId: string, userId: string, now: string, mode: 'push' | 'pull' | 'both' = 'both'): void {
    const existing = this.db
      .prepare('SELECT * FROM sync_checkpoints WHERE device_id = ?')
      .get(deviceId) as Record<string, unknown> | undefined;
    const pulledAt = mode === 'pull' || mode === 'both' ? now : String(existing?.last_pulled_at ?? now);
    const pushedAt = mode === 'push' || mode === 'both' ? now : String(existing?.last_pushed_at ?? now);
    this.db
      .prepare(`
        INSERT INTO sync_checkpoints (device_id, user_id, last_pulled_at, last_pushed_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(device_id) DO UPDATE SET
          user_id = excluded.user_id,
          last_pulled_at = excluded.last_pulled_at,
          last_pushed_at = excluded.last_pushed_at
      `)
      .run(deviceId, userId, pulledAt, pushedAt);
  }

  public getSyncCheckpoint(deviceId: string): SyncCheckpoint | null {
    const row = this.db
      .prepare('SELECT * FROM sync_checkpoints WHERE device_id = ?')
      .get(deviceId) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      deviceId: String(row.device_id),
      userId: String(row.user_id),
      lastPulledAt: String(row.last_pulled_at),
      lastPushedAt: String(row.last_pushed_at),
    };
  }

  public recordAndroidSyncActivity(syncedCount: number, now: string): void {
    this.db
      .prepare(
        `UPDATE data_sources
         SET status = 'active', last_sync_at = ?, record_count = record_count + ?
         WHERE id = 'SRC-ANDROID'`
      )
      .run(now, syncedCount);
  }

  public lockUserForVerification(_userId: string): void {
    // SQLite transactions are serialized by SqliteScipStore.withTransaction.
  }

  public issueVerificationChallenge(
    record: OtpChallengeRecord,
    nowMs: number
  ): { created: true } | { created: false; retryAfterSeconds: number } {
    const latest = this.getLatestVerificationChallenge(record.userId, record.channel);
    if (latest) {
      const remainingMs = Date.parse(latest.resendAvailableAt) - nowMs;
      if (remainingMs > 0) {
        return { created: false, retryAfterSeconds: Math.max(1, Math.ceil(remainingMs / 1000)) };
      }
    }

    this.db
      .prepare(
        `UPDATE verification_challenges SET consumed_at = ?
         WHERE user_id = ? AND channel = ? AND consumed_at IS NULL`
      )
      .run(record.createdAt, record.userId, record.channel);
    this.db
      .prepare(
        `INSERT INTO verification_challenges (
           id, user_id, channel, target_masked, code_hash, attempts, max_attempts,
           expires_at, resend_available_at, consumed_at, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        record.id,
        record.userId,
        record.channel,
        record.targetMasked,
        record.codeHash,
        record.attempts,
        record.maxAttempts,
        record.expiresAt,
        record.resendAvailableAt,
        record.consumedAt,
        record.createdAt
      );
    return { created: true };
  }

  public invalidateVerificationChallenges(userId: string, channel: OtpChannel, consumedAt: string): void {
    this.db
      .prepare(
        `UPDATE verification_challenges SET consumed_at = ?
         WHERE user_id = ? AND channel = ? AND consumed_at IS NULL`
      )
      .run(consumedAt, userId, channel);
  }

  public getLatestVerificationChallenge(userId: string, channel: OtpChannel): OtpChallengeRecord | null {
    const row = this.db
      .prepare(
        `SELECT * FROM verification_challenges
         WHERE user_id = ? AND channel = ?
         ORDER BY created_at DESC LIMIT 1`
      )
      .get(userId, channel) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      id: String(row.id),
      userId: String(row.user_id),
      channel: row.channel === 'sms' ? 'sms' : 'email',
      targetMasked: String(row.target_masked),
      codeHash: String(row.code_hash),
      attempts: Number(row.attempts),
      maxAttempts: Number(row.max_attempts),
      expiresAt: String(row.expires_at),
      resendAvailableAt: String(row.resend_available_at),
      consumedAt: row.consumed_at ? String(row.consumed_at) : null,
      createdAt: String(row.created_at),
    };
  }

  public incrementVerificationAttempt(id: string, now: string): number | null {
    const info = this.db
      .prepare(
        `UPDATE verification_challenges SET attempts = attempts + 1
         WHERE id = ? AND consumed_at IS NULL AND expires_at > ? AND attempts < max_attempts`
      )
      .run(id, now);
    if (info.changes === 0) return null;
    const row = this.db.prepare('SELECT attempts FROM verification_challenges WHERE id = ?').get(id) as
      | { attempts: number }
      | undefined;
    return row?.attempts ?? null;
  }

  public consumeVerificationChallenge(id: string, consumedAt: string, now: string): boolean {
    const info = this.db
      .prepare(
        `UPDATE verification_challenges SET consumed_at = ?
         WHERE id = ? AND consumed_at IS NULL AND expires_at > ? AND attempts < max_attempts`
      )
      .run(consumedAt, id, now);
    return info.changes > 0;
  }

  public close(): void {
    if (!this.isClosed) {
      this.isClosed = true;
      this.db.close();
    }
  }
}
