import crypto from 'node:crypto';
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
  ReportCategory,
  ReportDepartmentAttribution,
  ReportStatus,
  SlaConfig,
  SystemSettings,
  UrgencyLevel,
  User,
  UserRole,
} from '../models/types.js';
import { REPORT_CATEGORIES } from '../models/types.js';
import { hashPassword } from '../security/auth.js';
import type {
  DeletedRecord,
  DepartmentPerformanceFilters,
  SyncCheckpoint,
  UserWithAuth,
} from './database.js';
import type { ScipPostgresPool } from './postgres.js';
import { REQUIRED_SCIP_TABLES, runPostgresMigrations } from './postgresMigrations.js';
import type { OtpChannel, OtpChallengeRecord } from '../security/otpVerification.js';
import {
  DEFAULT_SYSTEM_SETTINGS,
  SEED_AUDIT_LOGS,
  SEED_CLEAN_AUDIT_LOG,
  SEED_CLEAN_DATA_SOURCES,
  SEED_DATA_SOURCES,
  SEED_DEPARTMENTS,
  SEED_INCIDENTS,
  SEED_INSPECTIONS,
  SEED_NOTIFICATIONS,
  SEED_REPORTS,
  SEED_USERS,
  SYNTHETIC_DEMO_MARKERS,
} from './seedData.js';
import type { ScipStore, StoreHealthStatus } from './store.js';

export interface PostgresStoreOptions {
  seedDemoData?: boolean;
}

export interface PostgresSeedManifest {
  mode: 'clean' | 'demo';
  syntheticDemoData: boolean;
  syntheticDemoMarkers: {
    userIds: readonly string[];
    reportIds: readonly string[];
    incidentIds: readonly string[];
    inspectionIds: readonly string[];
    notificationIds: readonly string[];
  };
  initializedAt: string;
}

class ParamBuilder {
  public readonly values: (string | number)[] = [];

  public add(val: string | number): string {
    this.values.push(val);
    return `$${this.values.length}`;
  }
}

/**
 * True asynchronous PostgreSQL repository/store implementation backed by `pg` Pool.
 * Uses parameterized queries ($1, $2, ...), advisory-locked versioned migrations,
 * AsyncLocalStorage transactions/savepoints, and never silently falls back to SQLite.
 */
export class PostgresScipStore implements ScipStore {
  public readonly engine = 'postgres' as const;
  public readonly seedDemoData: boolean;
  private initialized = false;

  constructor(private readonly pg: ScipPostgresPool, options: PostgresStoreOptions = {}) {
    const rawEnvSeed = process.env.SCIP_SEED_DEMO_DATA?.trim().toLowerCase();
    const envDefault =
      rawEnvSeed === 'true' || rawEnvSeed === '1'
        ? true
        : rawEnvSeed === 'false' || rawEnvSeed === '0'
          ? false
          : process.env.NODE_ENV !== 'production';
    this.seedDemoData = options.seedDemoData ?? envDefault;
  }

  public async init(): Promise<void> {
    if (this.initialized) return;
    await this.pg.verifyConnectivity();
    await runPostgresMigrations(this.pg);
    await this.seedIfEmpty();
    await this.seedLegacyReportAttributions();
    this.initialized = true;
  }

  public async ping(): Promise<StoreHealthStatus> {
    await this.pg.verifyConnectivity();
    const schemaVersion = await this.getSchemaVersion();
    const res = await this.pg.query<{ table_name: string }>(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`
    );
    const existing = new Set(res.rows.map((r) => String(r.table_name)));
    const presentTablesCount = REQUIRED_SCIP_TABLES.filter((t) => existing.has(t)).length;
    const missingTables = REQUIRED_SCIP_TABLES.filter((t) => !existing.has(t));
    return {
      ok: schemaVersion >= 6 && missingTables.length === 0,
      engine: 'postgres',
      schemaVersion,
      presentTablesCount,
      missingTables,
    };
  }

  public async withTransaction<T>(fn: () => Promise<T>): Promise<T> {
    return this.pg.withTransaction(fn);
  }

  public async nextSequenceId(prefix: string, existingIds: string[]): Promise<string> {
    const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`^${escaped}(\\d+)$`);
    const maxExisting = existingIds.reduce((max, id) => {
      const m = regex.exec(id);
      return m ? Math.max(max, Number(m[1])) : max;
    }, 0);

    const res = await this.pg.query<{ last_value: number }>(
      `INSERT INTO id_sequences (prefix, last_value)
       VALUES ($1, $2)
       ON CONFLICT (prefix) DO UPDATE
         SET last_value = GREATEST(id_sequences.last_value, EXCLUDED.last_value - 1) + 1
       RETURNING last_value`,
      [prefix, maxExisting + 1]
    );
    const nextVal = Number(res.rows[0].last_value);
    return `${prefix}${String(nextVal).padStart(3, '0')}`;
  }

  public async getSchemaVersion(): Promise<number> {
    const res = await this.pg.query<{ v: number | null }>('SELECT MAX(version) AS v FROM schema_migrations');
    return res.rows[0]?.v !== null && res.rows[0]?.v !== undefined ? Number(res.rows[0].v) : 0;
  }

  public async getTableCounts(): Promise<Record<string, number>> {
    const tables = [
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
      const res = await this.pg.query<{ c: string | number }>(`SELECT COUNT(*) AS c FROM "${t}"`);
      out[t] = Number(res.rows[0]?.c ?? 0);
    }
    return out;
  }

  public async getForeignKeyViolations(): Promise<Record<string, unknown>[]> {
    const res = await this.pg.query<Record<string, unknown>>(
      `SELECT conname, conrelid::regclass::text AS table_name
       FROM pg_constraint
       WHERE contype = 'f' AND NOT convalidated`
    );
    return res.rows;
  }

  public async close(): Promise<void> {
    await this.pg.close();
  }

  public async getSeedManifest(): Promise<PostgresSeedManifest | null> {
    const res = await this.pg.query<{ value_json: string }>(
      'SELECT value_json FROM system_settings WHERE key = $1',
      ['seed_manifest']
    );
    return res.rows[0] ? (JSON.parse(res.rows[0].value_json) as PostgresSeedManifest) : null;
  }

  private async insertSeedUser(user: User, passwordHash: string | null): Promise<void> {
    await this.pg.query(
      `INSERT INTO users
         (id, name, email, role, department_id, department_name, phone, status, email_verified, phone_verified,
          preferred_language, password_hash, token_not_before_ms, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
       ON CONFLICT DO NOTHING`,
      [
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
        passwordHash,
        0,
        user.createdAt,
        user.updatedAt,
      ]
    );
  }

  private async seedIfEmpty(): Promise<void> {
    const now = new Date().toISOString();
    await this.withTransaction(async () => {
      // 1. Canonical municipal departments (always seeded on empty DB, never overwrites existing rows)
      const deptCountRes = await this.pg.query<{ c: string }>('SELECT COUNT(*) AS c FROM departments');
      if (Number(deptCountRes.rows[0]?.c ?? 0) === 0) {
        for (const d of SEED_DEPARTMENTS) {
          await this.pg.query(
            `INSERT INTO departments
               (id, code, name, description, head_name, email, phone, active_incidents_count, categories_covered_json, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
             ON CONFLICT (id) DO NOTHING`,
            [
              d.id,
              d.code,
              d.name,
              d.description,
              d.headName,
              d.email,
              d.phone,
              d.activeIncidentsCount,
              JSON.stringify(d.categoriesCovered),
              d.createdAt,
            ]
          );
        }
      }

      // 2. Optional synthetic/demo dataset (never overwrites existing users/reports, never sets an admin password)
      if (this.seedDemoData) {
        const userCountRes = await this.pg.query<{ c: string }>('SELECT COUNT(*) AS c FROM users');
        if (Number(userCountRes.rows[0]?.c ?? 0) === 0) {
          for (const u of SEED_USERS) {
            // Admin user intentionally has null passwordHash so first-run /bootstrap-admin or SCIP_ADMIN_PASSCODE applies.
            const passwordHash = u.id === 'USR-AUTH-01' ? hashPassword('Authority@123') : null;
            await this.insertSeedUser(u, passwordHash);
          }
        }

        const reportCountRes = await this.pg.query<{ c: string }>('SELECT COUNT(*) AS c FROM reports');
        if (Number(reportCountRes.rows[0]?.c ?? 0) === 0) {
          for (const i of SEED_INCIDENTS) {
            await this.pg.query(
              `INSERT INTO incidents (
                 id, title, category_name, description, location_name, latitude, longitude, radius_meters,
                 report_ids_json, severity_key, priority_code, confidence, geographic_confidence, evidence_confidence,
                 status_key, is_ai_generated, human_reviewed, reviewed_by, reviewed_at, review_notes,
                 assigned_department_id, assigned_department_name, assigned_officer_id, assigned_officer_name,
                 resolution_notes, resolved_at, evidence_json, state_id, district_id, created_at, updated_at
               ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29, $30, $31)
               ON CONFLICT (id) DO NOTHING`,
              [
                i.id,
                i.title,
                i.category,
                i.description,
                i.locationName,
                i.latitude,
                i.longitude,
                i.radiusMeters,
                JSON.stringify(i.reportIds),
                i.severity,
                i.priority,
                i.confidence,
                i.geographicConfidence,
                i.evidenceConfidence,
                i.status,
                i.isAIGenerated ? 1 : 0,
                i.humanReviewed ? 1 : 0,
                i.reviewedBy,
                i.reviewedAt,
                i.reviewNotes,
                i.assignedDepartmentId,
                i.assignedDepartmentName,
                i.assignedOfficerId,
                i.assignedOfficerName,
                i.resolutionNotes,
                i.resolvedAt,
                JSON.stringify(i.evidence),
                i.stateId,
                i.districtId,
                i.createdAt,
                i.updatedAt,
              ]
            );
          }
          for (const r of SEED_REPORTS) {
            await this.pg.query(
              `INSERT INTO reports (
                 id, title, description, category_name, subcategory, location_name, latitude, longitude,
                 citizen_id, citizen_name, citizen_email, status_key, urgency_key, incident_id, images_json,
                 state_id, district_id, sub_district_id, block_id, locality_id, pin_code,
                 location_source_key, location_accuracy_meters, address, landmark,
                 geographic_confidence, evidence_confidence, data_integrity_status, created_at, updated_at
               ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29, $30)
               ON CONFLICT (id) DO NOTHING`,
              [
                r.id,
                r.title,
                r.description,
                r.category,
                r.subcategory,
                r.locationName,
                r.latitude,
                r.longitude,
                r.citizenId,
                r.citizenName,
                r.citizenEmail,
                r.status,
                r.urgency,
                r.incidentId,
                JSON.stringify(r.images),
                r.stateId,
                r.districtId,
                r.subDistrictId,
                r.blockId,
                r.localityId,
                r.pinCode,
                r.locationSource,
                r.locationAccuracyMeters,
                r.address,
                r.landmark,
                r.geographicConfidence,
                r.evidenceConfidence,
                r.dataIntegrityStatus,
                r.createdAt,
                r.updatedAt,
              ]
            );
          }
          for (const insp of SEED_INSPECTIONS) {
            await this.pg.query(
              `INSERT INTO inspections (
                 id, incident_id, officer_id, officer_name, verified_status, observations, checklist_json,
                 evidence_photos_json, recommended_action, inspection_date, created_at,
                 department_verified, department_remarks, verified_by_officer_id, verified_by_officer_name, verified_at
               ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
               ON CONFLICT (id) DO NOTHING`,
              [
                insp.id,
                insp.incidentId,
                insp.officerId,
                insp.officerName,
                insp.verifiedStatus,
                insp.observations,
                JSON.stringify(insp.checklist),
                JSON.stringify(insp.evidencePhotos),
                insp.recommendedAction,
                insp.inspectionDate,
                insp.createdAt,
                insp.departmentVerified ? 1 : 0,
                insp.departmentRemarks,
                insp.verifiedByOfficerId,
                insp.verifiedByOfficerName,
                insp.verifiedAt,
              ]
            );
          }
          for (const n of SEED_NOTIFICATIONS) {
            await this.pg.query(
              `INSERT INTO notifications
                 (id, user_id, event_type, title, message, priority, is_read, related_entity_id, related_entity_type, created_at)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
               ON CONFLICT (id) DO NOTHING`,
              [
                n.id,
                n.userId,
                n.eventType,
                n.title,
                n.message,
                n.priority,
                n.read ? 1 : 0,
                n.relatedEntityId,
                n.relatedEntityType,
                n.createdAt,
              ]
            );
          }
          for (const a of SEED_AUDIT_LOGS) {
            await this.pg.query(
              `INSERT INTO audit_logs (id, action, module, record_id, user_id, user_email, user_role_key, details, timestamp)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
               ON CONFLICT (id) DO NOTHING`,
              [a.id, a.action, a.module, a.recordId, a.userId, a.userEmail, a.userRole, a.details, a.timestamp]
            );
          }
        }
      } else {
        const auditCountRes = await this.pg.query<{ c: string }>('SELECT COUNT(*) AS c FROM audit_logs');
        if (Number(auditCountRes.rows[0]?.c ?? 0) === 0) {
          await this.pg.query(
            `INSERT INTO audit_logs (id, action, module, record_id, user_id, user_email, user_role_key, details, timestamp)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
             ON CONFLICT (id) DO NOTHING`,
            [
              SEED_CLEAN_AUDIT_LOG.id,
              SEED_CLEAN_AUDIT_LOG.action,
              SEED_CLEAN_AUDIT_LOG.module,
              SEED_CLEAN_AUDIT_LOG.recordId,
              SEED_CLEAN_AUDIT_LOG.userId,
              SEED_CLEAN_AUDIT_LOG.userEmail,
              SEED_CLEAN_AUDIT_LOG.userRole,
              SEED_CLEAN_AUDIT_LOG.details,
              now,
            ]
          );
        }
      }

      const adminSeed = SEED_USERS.find((user) => user.email.toLowerCase() === 'admin@scip.gov');
      if (!adminSeed) {
        throw new Error('SEED_USERS must include admin@scip.gov for first-run administrator setup.');
      }
      if (!(await this.getUserByEmail(adminSeed.email))) {
        await this.insertSeedUser(adminSeed, null);
      }

      // 3. Canonical data source rows & core settings
      const srcCountRes = await this.pg.query<{ c: string }>('SELECT COUNT(*) AS c FROM data_sources');
      if (Number(srcCountRes.rows[0]?.c ?? 0) === 0) {
        const sources = this.seedDemoData ? SEED_DATA_SOURCES : SEED_CLEAN_DATA_SOURCES;
        for (const s of sources) {
          await this.pg.query(
            `INSERT INTO data_sources (id, name, type, status, last_sync_at, record_count, notes)
             VALUES ($1, $2, $3, $4, $5, $6, $7)
             ON CONFLICT (id) DO NOTHING`,
            [s.id, s.name, s.type, s.status, s.lastSyncAt, s.recordCount, s.notes]
          );
        }
      }

      const settingsRes = await this.pg.query<{ value_json: string }>(
        'SELECT value_json FROM system_settings WHERE key = $1',
        ['core']
      );
      if (settingsRes.rows.length === 0) {
        await this.pg.query(
          `INSERT INTO system_settings (key, value_json, updated_at)
           VALUES ($1, $2, $3)
           ON CONFLICT (key) DO NOTHING`,
          ['core', JSON.stringify(DEFAULT_SYSTEM_SETTINGS), now]
        );
      }

      const manifest: PostgresSeedManifest = {
        mode: this.seedDemoData ? 'demo' : 'clean',
        syntheticDemoData: this.seedDemoData,
        syntheticDemoMarkers: this.seedDemoData
          ? SYNTHETIC_DEMO_MARKERS
          : {
              userIds: [],
              reportIds: [],
              incidentIds: [],
              inspectionIds: [],
              notificationIds: [],
            },
        initializedAt: now,
      };
      await this.pg.query(
        `INSERT INTO system_settings (key, value_json, updated_at)
         VALUES ($1, $2, $3)
         ON CONFLICT (key) DO NOTHING`,
        ['seed_manifest', JSON.stringify(manifest), now]
      );
    });
  }

  private async seedLegacyReportAttributions(): Promise<void> {
    const now = new Date().toISOString();
    await this.withTransaction(async () => {
      for (const category of REPORT_CATEGORIES) {
        await this.pg.query(
          `INSERT INTO department_category_mappings
             (category_name, department_id, source, active, effective_from, created_at, updated_at, updated_by)
           SELECT $1, $2, 'canonical', 1, $3, $4, $5, NULL
           WHERE EXISTS (SELECT 1 FROM departments WHERE id = $6)
           ON CONFLICT (category_name) DO NOTHING`,
          [category.displayName, category.deptId, now, now, now, category.deptId]
        );
      }
      await this.pg.query(
        `INSERT INTO report_department_attributions
           (report_id, department_id, source, migration_derived, created_at, updated_at)
         SELECT r.id, m.department_id, 'legacy_unknown', 1, $1, $2
         FROM reports r
         JOIN department_category_mappings m ON m.category_name = r.category_name
         ON CONFLICT (report_id) DO NOTHING`,
        [now, now]
      );
    });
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
      emailVerified: Boolean(Number(row.email_verified)),
      phoneVerified: Boolean(Number(row.phone_verified)),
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

  public async getUserByEmail(email: string): Promise<UserWithAuth | null> {
    const res = await this.pg.query('SELECT * FROM users WHERE lower(email) = lower($1)', [email.trim()]);
    return res.rows[0] ? this.mapUser(res.rows[0]) : null;
  }

  public async getUserById(id: string): Promise<UserWithAuth | null> {
    const res = await this.pg.query('SELECT * FROM users WHERE id = $1', [id]);
    return res.rows[0] ? this.mapUser(res.rows[0]) : null;
  }

  public async listUsers(): Promise<User[]> {
    const res = await this.pg.query('SELECT * FROM users ORDER BY created_at DESC');
    return res.rows.map((r) => this.stripAuth(this.mapUser(r)));
  }

  public async upsertUser(
    user: User,
    passwordHash?: string | null,
    tokenNotBeforeMs?: number
  ): Promise<void> {
    const existing = await this.getUserById(user.id);
    const hashToSave = passwordHash !== undefined ? passwordHash : existing?.passwordHash ?? null;
    const tnbToSave = tokenNotBeforeMs !== undefined ? tokenNotBeforeMs : existing?.tokenNotBeforeMs ?? 0;

    await this.pg.query(
      `INSERT INTO users
         (id, name, email, role, department_id, department_name, phone, status, email_verified, phone_verified,
          preferred_language, password_hash, token_not_before_ms, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
       ON CONFLICT (id) DO UPDATE SET
         name = EXCLUDED.name,
         email = EXCLUDED.email,
         role = EXCLUDED.role,
         department_id = EXCLUDED.department_id,
         department_name = EXCLUDED.department_name,
         phone = EXCLUDED.phone,
         status = EXCLUDED.status,
         email_verified = EXCLUDED.email_verified,
         phone_verified = EXCLUDED.phone_verified,
         preferred_language = EXCLUDED.preferred_language,
         password_hash = EXCLUDED.password_hash,
         token_not_before_ms = EXCLUDED.token_not_before_ms,
         updated_at = EXCLUDED.updated_at`,
      [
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
        user.updatedAt,
      ]
    );
  }

  public async countActiveAdmins(): Promise<number> {
    const res = await this.pg.query<{ c: string }>(
      "SELECT COUNT(*) AS c FROM users WHERE role = 'admin' AND status = 'active'"
    );
    return Number(res.rows[0]?.c ?? 0);
  }

  public async revokeToken(nonce: string, userId: string, expiresAtMs: number): Promise<void> {
    const now = Date.now();
    await this.pg.query('DELETE FROM revoked_tokens WHERE expires_at_ms < $1', [now]);
    await this.pg.query(
      `INSERT INTO revoked_tokens (nonce, user_id, expires_at_ms, revoked_at)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (nonce) DO NOTHING`,
      [nonce, userId, expiresAtMs, new Date(now).toISOString()]
    );
  }

  public async isTokenRevoked(nonce: string): Promise<boolean> {
    const res = await this.pg.query('SELECT 1 AS found FROM revoked_tokens WHERE nonce = $1', [nonce]);
    return res.rows.length > 0;
  }

  public async hasAnyAdminWithPassword(): Promise<boolean> {
    const res = await this.pg.query<{ c: string }>(
      "SELECT COUNT(*) AS c FROM users WHERE role = 'admin' AND password_hash IS NOT NULL"
    );
    return Number(res.rows[0]?.c ?? 0) > 0;
  }

  public async listDepartments(): Promise<Department[]> {
    const res = await this.pg.query('SELECT * FROM departments ORDER BY code ASC');
    return res.rows.map((r) => ({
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

  public async upsertDepartment(dept: Department): Promise<void> {
    await this.pg.query(
      `INSERT INTO departments
         (id, code, name, description, head_name, email, phone, active_incidents_count, categories_covered_json, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT (id) DO UPDATE SET
         name = EXCLUDED.name,
         description = EXCLUDED.description,
         head_name = EXCLUDED.head_name,
         email = EXCLUDED.email,
         phone = EXCLUDED.phone,
         active_incidents_count = EXCLUDED.active_incidents_count,
         categories_covered_json = EXCLUDED.categories_covered_json`,
      [
        dept.id,
        dept.code,
        dept.name,
        dept.description,
        dept.headName,
        dept.email,
        dept.phone,
        dept.activeIncidentsCount,
        JSON.stringify(dept.categoriesCovered),
        dept.createdAt,
      ]
    );
  }

  public async listDepartmentCategoryMappings(): Promise<DepartmentCategoryMapping[]> {
    const res = await this.pg.query(
      'SELECT * FROM department_category_mappings ORDER BY category_name ASC'
    );
    return res.rows.map((row) => ({
      category: String(row.category_name) as ReportCategory,
      departmentId: String(row.department_id),
      source: String(row.source),
      active: Boolean(Number(row.active ?? 1)),
      effectiveFrom: String(row.effective_from ?? row.created_at),
      effectiveTo: row.effective_to ? String(row.effective_to) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
      updatedBy: row.updated_by ? String(row.updated_by) : null,
    }));
  }

  public async getDepartmentCategoryMapping(category: string): Promise<DepartmentCategoryMapping | null> {
    const res = await this.pg.query(
      'SELECT * FROM department_category_mappings WHERE category_name = $1 AND active = 1',
      [category]
    );
    const row = res.rows[0];
    return row
      ? {
          category: String(row.category_name) as ReportCategory,
          departmentId: String(row.department_id),
          source: String(row.source),
          active: Boolean(Number(row.active ?? 1)),
          effectiveFrom: String(row.effective_from ?? row.created_at),
          effectiveTo: row.effective_to ? String(row.effective_to) : null,
          createdAt: String(row.created_at),
          updatedAt: String(row.updated_at),
          updatedBy: row.updated_by ? String(row.updated_by) : null,
        }
      : null;
  }

  public async upsertDepartmentCategoryMapping(input: {
    category: ReportCategory;
    departmentId: string;
    updatedBy: string | null;
    updatedAt?: string;
    active?: boolean;
    effectiveFrom?: string;
    effectiveTo?: string | null;
  }): Promise<void> {
    const now = input.updatedAt ?? new Date().toISOString();
    const previous = await this.getDepartmentCategoryMapping(input.category);
    const effectiveFrom = input.effectiveFrom ?? previous?.effectiveFrom ?? now;
    const effectiveTo = input.effectiveTo ?? null;
    const active = input.active ?? true;

    await this.pg.query(
      `INSERT INTO department_category_mappings
         (category_name, department_id, source, active, effective_from, effective_to, created_at, updated_at, updated_by)
       VALUES ($1, $2, 'admin', $3, $4, $5, $6, $7, $8)
       ON CONFLICT (category_name) DO UPDATE SET
         department_id = EXCLUDED.department_id,
         source = 'admin',
         active = EXCLUDED.active,
         effective_from = EXCLUDED.effective_from,
         effective_to = EXCLUDED.effective_to,
         updated_at = EXCLUDED.updated_at,
         updated_by = EXCLUDED.updated_by`,
      [
        input.category,
        input.departmentId,
        active ? 1 : 0,
        effectiveFrom,
        effectiveTo,
        now,
        now,
        input.updatedBy,
      ]
    );

    if (
      !previous ||
      previous.departmentId !== input.departmentId ||
      previous.active !== active ||
      previous.effectiveFrom !== effectiveFrom ||
      previous.effectiveTo !== effectiveTo
    ) {
      await this.pg.query(
        `INSERT INTO department_category_mapping_history
           (id, category_name, previous_department_id, new_department_id, active, effective_from, effective_to, actor_id, changed_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          crypto.randomUUID(),
          input.category,
          previous?.departmentId ?? null,
          input.departmentId,
          active ? 1 : 0,
          effectiveFrom,
          effectiveTo,
          input.updatedBy,
          now,
        ]
      );
    }
  }

  public async reattributeReportsForCategory(
    category: ReportCategory,
    departmentId: string,
    updatedAt?: string
  ): Promise<number> {
    const now = updatedAt ?? new Date().toISOString();
    const reportsRes = await this.pg.query<{ id: string }>(
      'SELECT id FROM reports WHERE category_name = $1',
      [category]
    );
    for (const report of reportsRes.rows) {
      const previous = await this.getReportDepartmentAttribution(report.id);
      if (previous?.departmentId === departmentId) continue;
      await this.pg.query(
        `INSERT INTO report_department_attribution_history
           (id, report_id, previous_department_id, new_department_id, source, migration_derived, actor_id, changed_at, reason)
         VALUES ($1, $2, $3, $4, 'category_mapping', 0, NULL, $5, 'Category mapping reattribution')`,
        [crypto.randomUUID(), report.id, previous?.departmentId ?? null, departmentId, now]
      );
    }

    const result = await this.pg.query(
      `INSERT INTO report_department_attributions
         (report_id, department_id, source, migration_derived, created_at, updated_at)
       SELECT id, $1, 'category_mapping', 0, $2, $3 FROM reports WHERE category_name = $4
       ON CONFLICT (report_id) DO UPDATE SET
         department_id = EXCLUDED.department_id,
         source = 'category_mapping',
         migration_derived = 0,
         updated_at = EXCLUDED.updated_at
       WHERE report_department_attributions.source <> 'manual'`,
      [departmentId, now, now, category]
    );
    return Number(result.rowCount ?? 0);
  }

  public async upsertReportDepartmentAttribution(input: {
    reportId: string;
    departmentId: string;
    source: ReportDepartmentAttribution['source'];
    migrationDerived?: boolean;
    createdAt?: string;
    updatedAt?: string;
  }): Promise<void> {
    const now = input.updatedAt ?? new Date().toISOString();
    await this.pg.query(
      `INSERT INTO report_department_attributions
         (report_id, department_id, source, migration_derived, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (report_id) DO UPDATE SET
         department_id = EXCLUDED.department_id,
         source = EXCLUDED.source,
         migration_derived = EXCLUDED.migration_derived,
         updated_at = EXCLUDED.updated_at`,
      [
        input.reportId,
        input.departmentId,
        input.source,
        input.migrationDerived ? 1 : 0,
        input.createdAt ?? now,
        now,
      ]
    );
  }

  public async getReportDepartmentAttribution(reportId: string): Promise<ReportDepartmentAttribution | null> {
    const res = await this.pg.query(
      'SELECT * FROM report_department_attributions WHERE report_id = $1',
      [reportId]
    );
    const row = res.rows[0];
    return row
      ? {
          reportId: String(row.report_id),
          departmentId: String(row.department_id),
          source: String(row.source) as ReportDepartmentAttribution['source'],
          migrationDerived: Boolean(Number(row.migration_derived)),
          createdAt: String(row.created_at),
          updatedAt: String(row.updated_at),
        }
      : null;
  }

  public async listReportDepartmentAttributions(): Promise<ReportDepartmentAttribution[]> {
    const res = await this.pg.query('SELECT * FROM report_department_attributions ORDER BY report_id ASC');
    return res.rows.map((row) => ({
      reportId: String(row.report_id),
      departmentId: String(row.department_id),
      source: String(row.source) as ReportDepartmentAttribution['source'],
      migrationDerived: Boolean(Number(row.migration_derived)),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    }));
  }

  public async listOfficerDecisionReportIds(officerId: string): Promise<string[]> {
    const res = await this.pg.query<{ report_id: string }>(
      'SELECT DISTINCT report_id FROM officer_decisions WHERE officer_id = $1',
      [officerId]
    );
    return res.rows.map((row) => String(row.report_id));
  }

  public async recordLifecycleEvent(
    input: Omit<LifecycleEvent, 'id' | 'metadata'> & {
      id?: string;
      metadata?: Record<string, unknown>;
    }
  ): Promise<LifecycleEvent> {
    const event: LifecycleEvent = {
      ...input,
      id: input.id ?? crypto.randomUUID(),
      metadata: input.metadata ?? {},
    };
    await this.pg.query(
      `INSERT INTO lifecycle_events
         (id, entity_type, entity_id, event_type, from_status, to_status, department_id,
          actor_id, actor_role, is_human, event_at, metadata_json)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [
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
        JSON.stringify(event.metadata),
      ]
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
      await this.pg.query(
        `INSERT INTO first_human_responses
           (entity_type, entity_id, lifecycle_event_id, responder_user_id, department_id, responded_at)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (entity_type, entity_id) DO NOTHING`,
        [
          event.entityType,
          event.entityId,
          event.id,
          event.actorId,
          event.departmentId,
          event.eventAt,
        ]
      );
    }
    return event;
  }

  public async listLifecycleEvents(
    entityType?: LifecycleEvent['entityType'],
    entityId?: string
  ): Promise<LifecycleEvent[]> {
    const res =
      entityType && entityId
        ? await this.pg.query(
            `SELECT * FROM lifecycle_events
             WHERE entity_type = $1 AND entity_id = $2
             ORDER BY event_at ASC, id ASC`,
            [entityType, entityId]
          )
        : entityType
          ? await this.pg.query(
              `SELECT * FROM lifecycle_events
               WHERE entity_type = $1
               ORDER BY event_at ASC, id ASC`,
              [entityType]
            )
          : await this.pg.query('SELECT * FROM lifecycle_events ORDER BY event_at ASC, id ASC');

    return res.rows.map((row) => ({
      id: String(row.id),
      entityType: String(row.entity_type) as LifecycleEvent['entityType'],
      entityId: String(row.entity_id),
      eventType: String(row.event_type),
      fromStatus: row.from_status ? String(row.from_status) : null,
      toStatus: row.to_status ? String(row.to_status) : null,
      departmentId: row.department_id ? String(row.department_id) : null,
      actorId: row.actor_id ? String(row.actor_id) : null,
      actorRole: (row.actor_role ? String(row.actor_role) : null) as LifecycleEvent['actorRole'],
      isHuman: Boolean(Number(row.is_human)),
      eventAt: String(row.event_at),
      metadata: JSON.parse(String(row.metadata_json)) as Record<string, unknown>,
    }));
  }

  public async recordIncidentAssignmentChanges(
    previous: Incident | null,
    next: Incident,
    actorId: string | null,
    actorRole: UserRole | 'system' | null,
    assignedAt: string,
    reason: string | null = null
  ): Promise<void> {
    const changes: { type: 'department' | 'officer'; before: string | null; after: string | null }[] = [
      { type: 'department', before: previous?.assignedDepartmentId ?? null, after: next.assignedDepartmentId },
      { type: 'officer', before: previous?.assignedOfficerId ?? null, after: next.assignedOfficerId },
    ];
    for (const change of changes) {
      if (change.before === change.after) continue;
      await this.pg.query(
        `INSERT INTO assignment_history
           (id, incident_id, assignment_type, from_assignee_id, to_assignee_id, actor_id, assigned_at, reason)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          crypto.randomUUID(),
          next.id,
          change.type,
          change.before,
          change.after,
          actorId,
          assignedAt,
          reason,
        ]
      );
      const mappedDept = next.assignedDepartmentId
        ? next.assignedDepartmentId
        : (await this.getDepartmentCategoryMapping(next.category))?.departmentId ?? null;
      await this.recordLifecycleEvent({
        entityType: 'incident',
        entityId: next.id,
        eventType: change.before ? 'incident_reassigned' : 'incident_assigned',
        fromStatus: null,
        toStatus: null,
        departmentId: mappedDept,
        actorId,
        actorRole,
        isHuman: Boolean(actorId && actorRole !== 'system' && actorRole !== 'citizen'),
        eventAt: assignedAt,
        metadata: { assignmentType: change.type, fromAssigneeId: change.before, toAssigneeId: change.after },
      });
    }
  }

  public async listAssignmentHistory(incidentId?: string): Promise<AssignmentHistory[]> {
    const res = incidentId
      ? await this.pg.query(
          'SELECT * FROM assignment_history WHERE incident_id = $1 ORDER BY assigned_at ASC, id ASC',
          [incidentId]
        )
      : await this.pg.query('SELECT * FROM assignment_history ORDER BY assigned_at ASC, id ASC');
    return res.rows.map((row) => ({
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

  private mapSlaConfig(row: Record<string, unknown>): SlaConfig {
    return {
      id: String(row.id),
      departmentId: String(row.department_id),
      category: row.category_name ? (String(row.category_name) as ReportCategory) : null,
      responseTargetHours: Number(row.response_target_hours),
      resolutionTargetHours: Number(row.resolution_target_hours),
      timeBasis: 'calendar_hours',
      effectiveFrom: String(row.effective_from ?? row.created_at),
      effectiveTo: row.effective_to ? String(row.effective_to) : null,
      version: Number(row.version ?? 1),
      enabled: Boolean(Number(row.enabled)),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
      updatedBy: row.updated_by ? String(row.updated_by) : null,
    };
  }

  public async listSlaConfigs(): Promise<SlaConfig[]> {
    const res = await this.pg.query('SELECT * FROM sla_configs ORDER BY department_id, category_name');
    return res.rows.map((row) => this.mapSlaConfig(row));
  }

  public async getSlaConfigById(id: string): Promise<SlaConfig | null> {
    const res = await this.pg.query('SELECT * FROM sla_configs WHERE id = $1', [id]);
    return res.rows[0] ? this.mapSlaConfig(res.rows[0]) : null;
  }

  public async upsertSlaConfig(input: {
    id?: string;
    departmentId: string;
    category: ReportCategory | null;
    responseTargetHours: number;
    resolutionTargetHours: number;
    enabled: boolean;
    updatedBy: string | null;
    effectiveFrom?: string;
    effectiveTo?: string | null;
  }): Promise<SlaConfig> {
    const now = new Date().toISOString();
    const scopeKey = `${input.departmentId}:${input.category ?? '*'}`;
    const id = input.id ?? crypto.randomUUID();
    const current = input.id ? await this.getSlaConfigById(input.id) : null;
    const effectiveFrom = input.effectiveFrom ?? current?.effectiveFrom ?? now;
    const effectiveTo = input.effectiveTo ?? current?.effectiveTo ?? null;
    const version = (current?.version ?? 0) + (input.id ? 1 : 0);

    const res = await this.pg.query(
      `INSERT INTO sla_configs
         (id, department_id, category_name, scope_key, response_target_hours,
          resolution_target_hours, time_basis, effective_from, effective_to, version,
          enabled, created_at, updated_at, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6, 'calendar_hours', $7, $8, $9, $10, $11, $12, $13)
       ON CONFLICT (scope_key) DO UPDATE SET
         response_target_hours = EXCLUDED.response_target_hours,
         resolution_target_hours = EXCLUDED.resolution_target_hours,
         time_basis = 'calendar_hours',
         effective_from = EXCLUDED.effective_from,
         effective_to = EXCLUDED.effective_to,
         version = EXCLUDED.version,
         enabled = EXCLUDED.enabled,
         updated_at = EXCLUDED.updated_at,
         updated_by = EXCLUDED.updated_by
       RETURNING *`,
      [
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
        input.updatedBy,
      ]
    );
    return this.mapSlaConfig(res.rows[0]);
  }

  private appendPerformanceReportFilters(filters: DepartmentPerformanceFilters, pb: ParamBuilder): string {
    const clauses: string[] = [];
    if (filters.departmentId) clauses.push(`COALESCE(a.department_id, m.department_id) = ${pb.add(filters.departmentId)}`);
    if (filters.category) clauses.push(`r.category_name = ${pb.add(filters.category)}`);
    if (filters.from) clauses.push(`r.created_at >= ${pb.add(filters.from)}`);
    if (filters.to) clauses.push(`r.created_at <= ${pb.add(filters.to)}`);
    if (filters.status) clauses.push(`r.status_key = ${pb.add(filters.status)}`);
    if (filters.reportIds) {
      if (filters.reportIds.length === 0) clauses.push('0 = 1');
      else {
        const placeholders = filters.reportIds.map((rid) => pb.add(rid)).join(',');
        clauses.push(`r.id IN (${placeholders})`);
      }
    }
    return clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  }

  private appendPerformanceIncidentFilters(filters: DepartmentPerformanceFilters, pb: ParamBuilder): string {
    const clauses: string[] = [];
    if (filters.departmentId) clauses.push(`si.department_id = ${pb.add(filters.departmentId)}`);
    if (filters.category) clauses.push(`si.category_name = ${pb.add(filters.category)}`);
    if (filters.from) clauses.push(`si.created_at >= ${pb.add(filters.from)}`);
    if (filters.to) clauses.push(`si.created_at <= ${pb.add(filters.to)}`);
    if (filters.incidentIds) {
      if (filters.incidentIds.length === 0) clauses.push('0 = 1');
      else {
        const placeholders = filters.incidentIds.map((iid) => pb.add(iid)).join(',');
        clauses.push(`si.id IN (${placeholders})`);
      }
    }
    return clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  }

  private performanceReportCte(filters: DepartmentPerformanceFilters, pb: ParamBuilder): string {
    const now = new Date().toISOString();
    const p1 = pb.add(now);
    const p2 = pb.add(now);
    const where = this.appendPerformanceReportFilters(filters, pb);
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
         AND m.effective_from <= ${p1}
         AND (m.effective_to IS NULL OR m.effective_to >= ${p2})
        ${where}
      )
    `;
  }

  public async getDepartmentPerformanceRows(
    filters: DepartmentPerformanceFilters = {}
  ): Promise<Record<string, unknown>[]> {
    const pb = new ParamBuilder();
    const reportsCte = this.performanceReportCte(filters, pb);
    const now = new Date().toISOString();
    const pInc1 = pb.add(now);
    const pInc2 = pb.add(now);
    const incidentsWhere = this.appendPerformanceIncidentFilters(filters, pb);

    const res = await this.pg.query(
      `WITH
      ${reportsCte},
      scoped_incidents AS (
        SELECT i.id, i.category_name, i.status_key, i.created_at,
               i.assigned_department_id, i.assigned_officer_id,
               COALESCE(i.assigned_department_id, m.department_id) AS department_id
        FROM incidents i
        LEFT JOIN department_category_mappings m
          ON m.category_name = i.category_name
         AND m.active = 1
         AND m.effective_from <= ${pInc1}
         AND (m.effective_to IS NULL OR m.effective_to >= ${pInc2})
      ),
      filtered_incidents AS (
        SELECT si.* FROM scoped_incidents si ${incidentsWhere}
      ),
      response_times AS (
        SELECT sr.id, sr.department_id,
          (EXTRACT(EPOCH FROM (MIN(NULLIF(trim(fr.responded_at), '')::timestamptz) - NULLIF(trim(sr.created_at), '')::timestamptz)) / 3600.0) AS response_hours
        FROM scoped_reports sr
        LEFT JOIN first_human_responses fr
          ON sr.attribution_source <> 'legacy_unknown'
         AND fr.responded_at >= sr.created_at
         AND (
           (fr.entity_type = 'report' AND fr.entity_id = sr.id)
           OR (fr.entity_type = 'incident' AND fr.entity_id = sr.incident_id)
         )
        GROUP BY sr.id, sr.department_id, sr.created_at
      ),
      resolution_times AS (
        SELECT sr.id, sr.department_id,
          (EXTRACT(EPOCH FROM (MIN(NULLIF(trim(e.event_at), '')::timestamptz) - NULLIF(trim(sr.created_at), '')::timestamptz)) / 3600.0) AS resolution_hours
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
        GROUP BY sr.id, sr.department_id, sr.created_at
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
          COUNT(*)::int AS report_count,
          SUM(CASE WHEN sr.attribution_source = 'legacy_unknown'
                     AND sr.attribution_migration_derived = 1 THEN 1 ELSE 0 END)::int AS unattributed_reports,
          SUM(CASE WHEN sr.status_key = 'submitted' THEN 1 ELSE 0 END)::int AS submitted_reports,
          SUM(CASE WHEN sr.status_key = 'under_review' THEN 1 ELSE 0 END)::int AS under_review_reports,
          SUM(CASE WHEN sr.status_key = 'assigned' THEN 1 ELSE 0 END)::int AS assigned_reports,
          SUM(CASE WHEN sr.status_key = 'resolved' THEN 1 ELSE 0 END)::int AS resolved_reports,
          SUM(CASE WHEN sr.status_key = 'closed' THEN 1 ELSE 0 END)::int AS closed_reports,
          SUM(CASE WHEN sr.status_key IN ('resolved','closed') THEN 1 ELSE 0 END)::int AS completed_reports,
          SUM(CASE WHEN sr.data_integrity_status = 'verified' THEN 1 ELSE 0 END)::int AS verified_location_reports,
          SUM(CASE WHEN sr.location_source_key IN ('gps','manual_map') THEN 1 ELSE 0 END)::int AS precise_location_reports,
          SUM(CASE WHEN sr.pin_code IS NOT NULL AND sr.pin_code <> '' THEN 1 ELSE 0 END)::int AS reports_with_pin,
          SUM(CASE WHEN sr.location_accuracy_meters IS NOT NULL THEN 1 ELSE 0 END)::int AS reports_with_location_accuracy,
          ROUND((AVG(sr.geographic_confidence))::numeric, 4)::double precision AS average_geographic_confidence,
          ROUND((AVG(sr.evidence_confidence))::numeric, 4)::double precision AS average_evidence_confidence,
          SUM(CASE WHEN rt.response_hours >= 0 THEN 1 ELSE 0 END)::int AS first_response_eligible,
          ROUND((AVG(CASE WHEN rt.response_hours >= 0 THEN rt.response_hours END))::numeric, 4)::double precision AS average_first_response_hours,
          SUM(CASE WHEN rst.resolution_hours >= 0 THEN 1 ELSE 0 END)::int AS resolution_eligible,
          ROUND((AVG(CASE WHEN rst.resolution_hours >= 0 THEN rst.resolution_hours END))::numeric, 4)::double precision AS average_resolution_hours,
          SUM(CASE WHEN rc.reopened = 1 THEN 1 ELSE 0 END)::int AS reopened_reports
        FROM scoped_reports sr
        LEFT JOIN response_times rt ON rt.id = sr.id
        LEFT JOIN resolution_times rst ON rst.id = sr.id
        LEFT JOIN reopen_counts rc ON rc.id = sr.id
        WHERE sr.department_id IS NOT NULL
        GROUP BY sr.department_id
      ),
      incident_agg AS (
        SELECT fi.department_id,
          COUNT(DISTINCT fi.id)::int AS incident_count,
          COUNT(DISTINCT CASE WHEN fi.status_key NOT IN ('resolved','closed','dismissed') THEN fi.id END)::int AS active_incidents,
          COUNT(DISTINCT CASE WHEN fi.assigned_department_id IS NOT NULL THEN fi.id END)::int AS department_assigned_incidents,
          COUNT(DISTINCT CASE WHEN fi.assigned_officer_id IS NOT NULL THEN fi.id END)::int AS officer_assigned_incidents,
          COUNT(ah.id)::int AS assignment_changes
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
      ORDER BY d.code ASC`,
      pb.values
    );
    return res.rows;
  }

  public async getDepartmentPerformanceStatusRows(
    filters: DepartmentPerformanceFilters = {}
  ): Promise<Record<string, unknown>[]> {
    const pb = new ParamBuilder();
    const reportsCte = this.performanceReportCte(filters, pb);
    const res = await this.pg.query(
      `WITH ${reportsCte}
       SELECT sr.department_id, sr.status_key, COUNT(*)::int AS count
       FROM scoped_reports sr
       WHERE sr.department_id IS NOT NULL
       GROUP BY sr.department_id, sr.status_key
       ORDER BY sr.department_id, sr.status_key`,
      pb.values
    );
    return res.rows;
  }

  public async getDepartmentFirstResponseDurations(
    filters: DepartmentPerformanceFilters = {}
  ): Promise<Record<string, unknown>[]> {
    const pb = new ParamBuilder();
    const reportsCte = this.performanceReportCte(filters, pb);
    const res = await this.pg.query(
      `WITH ${reportsCte}
       SELECT department_id, response_hours
       FROM (
         SELECT sr.department_id,
                (EXTRACT(EPOCH FROM (MIN(NULLIF(trim(fr.responded_at), '')::timestamptz) - NULLIF(trim(sr.created_at), '')::timestamptz)) / 3600.0) AS response_hours
         FROM scoped_reports sr
         LEFT JOIN first_human_responses fr
           ON fr.responded_at >= sr.created_at
          AND (
            (fr.entity_type = 'report' AND fr.entity_id = sr.id)
            OR (fr.entity_type = 'incident' AND fr.entity_id = sr.incident_id)
          )
         WHERE sr.department_id IS NOT NULL
           AND sr.attribution_source <> 'legacy_unknown'
         GROUP BY sr.id, sr.department_id, sr.created_at
       ) grouped
       WHERE response_hours >= 0
       ORDER BY department_id, response_hours`,
      pb.values
    );
    return res.rows;
  }

  public async getDepartmentIncidentStatusRows(
    filters: DepartmentPerformanceFilters = {}
  ): Promise<Record<string, unknown>[]> {
    const pb = new ParamBuilder();
    const now = new Date().toISOString();
    const p1 = pb.add(now);
    const p2 = pb.add(now);
    const where = this.appendPerformanceIncidentFilters(filters, pb);
    const res = await this.pg.query(
      `WITH scoped_incidents AS (
         SELECT i.id, i.category_name, i.status_key, i.created_at,
                COALESCE(i.assigned_department_id, m.department_id) AS department_id
         FROM incidents i
         LEFT JOIN department_category_mappings m
           ON m.category_name = i.category_name
          AND m.active = 1
          AND m.effective_from <= ${p1}
          AND (m.effective_to IS NULL OR m.effective_to >= ${p2})
       ),
       filtered_incidents AS (SELECT si.* FROM scoped_incidents si ${where})
       SELECT fi.department_id, fi.status_key, COUNT(*)::int AS count
       FROM filtered_incidents fi
       WHERE fi.department_id IS NOT NULL
       GROUP BY fi.department_id, fi.status_key
       ORDER BY fi.department_id, fi.status_key`,
      pb.values
    );
    return res.rows;
  }

  public async getDepartmentLifecycleRows(
    filters: DepartmentPerformanceFilters = {}
  ): Promise<Record<string, unknown>[]> {
    const pb = new ParamBuilder();
    const clauses: string[] = [];
    if (filters.departmentId) clauses.push(`e.department_id = ${pb.add(filters.departmentId)}`);
    if (filters.from) clauses.push(`e.event_at >= ${pb.add(filters.from)}`);
    if (filters.to) clauses.push(`e.event_at <= ${pb.add(filters.to)}`);
    if (filters.category) {
      const c1 = pb.add(filters.category);
      const c2 = pb.add(filters.category);
      clauses.push(`(
        (e.entity_type = 'report' AND EXISTS (
          SELECT 1 FROM reports r WHERE r.id = e.entity_id AND r.category_name = ${c1}
        )) OR
        (e.entity_type = 'incident' AND EXISTS (
          SELECT 1 FROM incidents i WHERE i.id = e.entity_id AND i.category_name = ${c2}
        ))
      )`);
    }
    if (filters.reportIds || filters.incidentIds) {
      const entityClauses: string[] = [];
      if (filters.reportIds) {
        if (filters.reportIds.length === 0) entityClauses.push('0 = 1');
        else {
          const placeholders = filters.reportIds.map((id) => pb.add(id)).join(',');
          entityClauses.push(`(e.entity_type = 'report' AND e.entity_id IN (${placeholders}))`);
        }
      }
      if (filters.incidentIds) {
        if (filters.incidentIds.length === 0) entityClauses.push('0 = 1');
        else {
          const placeholders = filters.incidentIds.map((id) => pb.add(id)).join(',');
          entityClauses.push(`(e.entity_type = 'incident' AND e.entity_id IN (${placeholders}))`);
        }
      }
      clauses.push(`(${entityClauses.join(' OR ')})`);
    }
    const whereClause =
      clauses.length > 0
        ? `WHERE ${clauses.join(' AND ')} AND e.department_id IS NOT NULL`
        : 'WHERE e.department_id IS NOT NULL';

    const res = await this.pg.query(
      `SELECT e.department_id, e.event_type, COUNT(*)::int AS event_count
       FROM lifecycle_events e
       ${whereClause}
       GROUP BY e.department_id, e.event_type
       ORDER BY e.department_id, e.event_type`,
      pb.values
    );
    return res.rows;
  }

  public async getDepartmentSlaPerformanceRows(
    filters: DepartmentPerformanceFilters = {}
  ): Promise<Record<string, unknown>[]> {
    const pb = new ParamBuilder();
    const reportsCte = this.performanceReportCte(filters, pb);
    const referenceAt = filters.to ?? new Date().toISOString();
    const pRef1 = pb.add(referenceAt);
    const pRef2 = pb.add(referenceAt);

    const res = await this.pg.query(
      `WITH
      ${reportsCte},
      lifecycle_metrics AS (
        SELECT sr.id,
          (EXTRACT(EPOCH FROM (MIN(NULLIF(trim(fr.responded_at), '')::timestamptz) - NULLIF(trim(sr.created_at), '')::timestamptz)) / 3600.0) AS response_hours,
          (EXTRACT(EPOCH FROM (MIN(CASE WHEN e.event_type IN ('report_resolved','incident_resolved')
             AND e.is_human = 1 AND e.actor_role <> 'citizen'
             THEN NULLIF(trim(e.event_at), '')::timestamptz END) - NULLIF(trim(sr.created_at), '')::timestamptz)) / 3600.0) AS resolution_hours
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
        GROUP BY sr.id, sr.created_at
      )
      SELECT cfg.id AS config_id, cfg.department_id, cfg.category_name,
        cfg.response_target_hours, cfg.resolution_target_hours,
        COUNT(DISTINCT CASE WHEN sr.attribution_source <> 'legacy_unknown'
          AND sr.created_at IS NOT NULL AND trim(sr.created_at) <> '' THEN sr.id END)::int AS response_denominator,
        COUNT(DISTINCT CASE WHEN lm.response_hours >= 0 THEN sr.id END)::int AS response_eligible,
        SUM(CASE WHEN lm.response_hours >= 0 AND lm.response_hours <= cfg.response_target_hours THEN 1 ELSE 0 END)::int
          AS response_met,
        SUM(CASE WHEN lm.response_hours >= 0 AND lm.response_hours > cfg.response_target_hours THEN 1 ELSE 0 END)::int
          AS response_breached,
        COUNT(DISTINCT CASE WHEN lm.response_hours IS NULL
          AND sr.status_key NOT IN ('resolved','closed','dismissed')
          AND sr.attribution_source <> 'legacy_unknown' THEN sr.id END)::int AS response_unresolved,
        COUNT(DISTINCT CASE WHEN lm.response_hours IS NULL
          AND sr.status_key NOT IN ('resolved','closed','dismissed')
          AND sr.attribution_source <> 'legacy_unknown'
          AND (EXTRACT(EPOCH FROM (NULLIF(trim(${pRef1}), '')::timestamptz - NULLIF(trim(sr.created_at), '')::timestamptz)) / 3600.0) > cfg.response_target_hours THEN sr.id END)::int AS response_overdue,
        COUNT(DISTINCT CASE WHEN lm.resolution_hours >= 0 THEN sr.id END)::int AS resolution_eligible,
        SUM(CASE WHEN lm.resolution_hours >= 0 AND lm.resolution_hours <= cfg.resolution_target_hours THEN 1 ELSE 0 END)::int
          AS resolution_met,
        SUM(CASE WHEN lm.resolution_hours >= 0 AND lm.resolution_hours > cfg.resolution_target_hours THEN 1 ELSE 0 END)::int
          AS resolution_breached,
        COUNT(DISTINCT CASE WHEN lm.resolution_hours IS NULL
          AND sr.status_key NOT IN ('resolved','closed','dismissed')
          AND sr.attribution_source <> 'legacy_unknown' THEN sr.id END)::int AS resolution_unresolved,
        COUNT(DISTINCT CASE WHEN lm.resolution_hours IS NULL
          AND sr.status_key NOT IN ('resolved','closed','dismissed')
          AND sr.attribution_source <> 'legacy_unknown'
          AND (EXTRACT(EPOCH FROM (NULLIF(trim(${pRef2}), '')::timestamptz - NULLIF(trim(sr.created_at), '')::timestamptz)) / 3600.0) > cfg.resolution_target_hours THEN sr.id END)::int AS resolution_overdue,
        COUNT(DISTINCT CASE WHEN sr.attribution_source = 'legacy_unknown' THEN sr.id END)::int AS ineligible_legacy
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
      HAVING COUNT(DISTINCT CASE WHEN sr.attribution_source <> 'legacy_unknown'
        AND sr.created_at IS NOT NULL AND trim(sr.created_at) <> '' THEN sr.id END) > 0
      ORDER BY cfg.department_id, cfg.category_name`,
      pb.values
    );
    return res.rows;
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
      locationAccuracyMeters: r.location_accuracy_meters !== null && r.location_accuracy_meters !== undefined
        ? Number(r.location_accuracy_meters)
        : null,
      address: r.address ? String(r.address) : null,
      landmark: r.landmark ? String(r.landmark) : null,
      geographicConfidence: Number(r.geographic_confidence),
      evidenceConfidence: Number(r.evidence_confidence),
      dataIntegrityStatus: String(r.data_integrity_status) as Report['dataIntegrityStatus'],
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }

  public async listReports(): Promise<Report[]> {
    const res = await this.pg.query('SELECT * FROM reports ORDER BY created_at DESC');
    return res.rows.map((r) => this.mapReport(r));
  }

  public async saveOfficerDecision(input: {
    id: string;
    reportId: string;
    officerId: string;
    decisionType: string;
    aiAssessmentId: string | null;
    aiRecommendedPriority: string | null;
    operationalPriority: string;
    overrideReason: string | null;
  }): Promise<void> {
    await this.pg.query(
      `INSERT INTO officer_decisions
         (id, report_id, officer_id, decision_type, ai_assessment_id, ai_recommended_priority, operational_priority, override_reason, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        input.id,
        input.reportId,
        input.officerId,
        input.decisionType,
        input.aiAssessmentId,
        input.aiRecommendedPriority,
        input.operationalPriority,
        input.overrideReason,
        new Date().toISOString(),
      ]
    );
  }

  public async getLatestOfficerDecision(reportId: string): Promise<Record<string, unknown> | null> {
    const res = await this.pg.query(
      'SELECT * FROM officer_decisions WHERE report_id = $1 ORDER BY created_at DESC LIMIT 1',
      [reportId]
    );
    return res.rows[0] ?? null;
  }

  public async listOfficerDecisions(reportId: string): Promise<Record<string, unknown>[]> {
    const res = await this.pg.query(
      'SELECT * FROM officer_decisions WHERE report_id = $1 ORDER BY created_at ASC',
      [reportId]
    );
    return res.rows;
  }

  public async getReportById(id: string): Promise<Report | null> {
    const res = await this.pg.query('SELECT * FROM reports WHERE id = $1', [id]);
    return res.rows[0] ? this.mapReport(res.rows[0]) : null;
  }

  public async savePriorityAssessment(input: {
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
  }): Promise<void> {
    await this.pg.query(
      `INSERT INTO priority_assessments
         (id, report_id, priority, severity, urgency, confidence, factors_json, evidence_json,
          explanation, recommended_action, assessment_version, processing_status, review_status, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
      [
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
        new Date().toISOString(),
      ]
    );
  }

  public async getLatestPriorityAssessment(reportId: string): Promise<Record<string, unknown> | null> {
    const res = await this.pg.query(
      'SELECT * FROM priority_assessments WHERE report_id = $1 ORDER BY created_at DESC LIMIT 1',
      [reportId]
    );
    return res.rows[0] ?? null;
  }

  public async listPriorityAssessments(reportId: string): Promise<Record<string, unknown>[]> {
    const res = await this.pg.query(
      'SELECT * FROM priority_assessments WHERE report_id = $1 ORDER BY created_at ASC',
      [reportId]
    );
    return res.rows;
  }

  public async upsertReport(r: Report): Promise<void> {
    await this.pg.query(
      `INSERT INTO reports (
         id, title, description, category_name, subcategory, location_name, latitude, longitude,
         citizen_id, citizen_name, citizen_email, status_key, urgency_key, incident_id, images_json,
         state_id, district_id, sub_district_id, block_id, locality_id, pin_code,
         location_source_key, location_accuracy_meters, address, landmark,
         geographic_confidence, evidence_confidence, data_integrity_status, created_at, updated_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29, $30)
       ON CONFLICT (id) DO UPDATE SET
         title = EXCLUDED.title,
         description = EXCLUDED.description,
         category_name = EXCLUDED.category_name,
         subcategory = EXCLUDED.subcategory,
         location_name = EXCLUDED.location_name,
         latitude = EXCLUDED.latitude,
         longitude = EXCLUDED.longitude,
         status_key = EXCLUDED.status_key,
         urgency_key = EXCLUDED.urgency_key,
         incident_id = EXCLUDED.incident_id,
         images_json = EXCLUDED.images_json,
         state_id = EXCLUDED.state_id,
         district_id = EXCLUDED.district_id,
         sub_district_id = EXCLUDED.sub_district_id,
         block_id = EXCLUDED.block_id,
         locality_id = EXCLUDED.locality_id,
         pin_code = EXCLUDED.pin_code,
         location_source_key = EXCLUDED.location_source_key,
         location_accuracy_meters = EXCLUDED.location_accuracy_meters,
         address = EXCLUDED.address,
         landmark = EXCLUDED.landmark,
         geographic_confidence = EXCLUDED.geographic_confidence,
         evidence_confidence = EXCLUDED.evidence_confidence,
         data_integrity_status = EXCLUDED.data_integrity_status,
         updated_at = EXCLUDED.updated_at`,
      [
        r.id,
        r.title,
        r.description,
        r.category,
        r.subcategory,
        r.locationName,
        r.latitude,
        r.longitude,
        r.citizenId,
        r.citizenName,
        r.citizenEmail,
        r.status,
        r.urgency,
        r.incidentId,
        JSON.stringify(r.images),
        r.stateId,
        r.districtId,
        r.subDistrictId,
        r.blockId,
        r.localityId,
        r.pinCode,
        r.locationSource,
        r.locationAccuracyMeters,
        r.address,
        r.landmark,
        r.geographicConfidence,
        r.evidenceConfidence,
        r.dataIntegrityStatus,
        r.createdAt,
        r.updatedAt,
      ]
    );
  }

  public async deleteReportById(id: string): Promise<void> {
    await this.withTransaction(async () => {
      const existing = await this.getReportById(id);
      await this.pg.query('DELETE FROM reports WHERE id = $1', [id]);
      if (existing) {
        await this.recordDeletedReport(existing.id, existing.citizenId, new Date().toISOString());
        if (existing.incidentId) {
          const inc = await this.getIncidentById(existing.incidentId);
          if (inc && inc.reportIds.includes(id)) {
            await this.upsertIncident({
              ...inc,
              reportIds: inc.reportIds.filter((rid) => rid !== id),
              updatedAt: new Date().toISOString(),
            });
          }
        }
      }
    });
  }

  public async recordDeletedReport(reportId: string, ownerId: string, deletedAt: string): Promise<void> {
    await this.pg.query(
      `INSERT INTO deleted_records (entity_type, entity_id, owner_id, deleted_at)
       VALUES ('report', $1, $2, $3)
       ON CONFLICT (entity_type, entity_id) DO UPDATE SET deleted_at = EXCLUDED.deleted_at`,
      [reportId, ownerId, deletedAt]
    );
  }

  public async listDeletedReportsSince(sinceIso: string): Promise<DeletedRecord[]> {
    const res = sinceIso
      ? await this.pg.query(
          "SELECT * FROM deleted_records WHERE entity_type = 'report' AND deleted_at >= $1 ORDER BY deleted_at ASC",
          [sinceIso]
        )
      : await this.pg.query(
          "SELECT * FROM deleted_records WHERE entity_type = 'report' ORDER BY deleted_at ASC"
        );
    return res.rows.map((r) => ({
      entityType: 'report',
      entityId: String(r.entity_id),
      ownerId: String(r.owner_id),
      deletedAt: String(r.deleted_at),
    }));
  }

  public async getIdempotentSyncResponse(
    idempotencyKey: string,
    userId: string
  ): Promise<Record<string, unknown> | null> {
    const res = await this.pg.query<{ response_json: string }>(
      'SELECT response_json FROM sync_idempotency WHERE idempotency_key = $1 AND user_id = $2',
      [idempotencyKey, userId]
    );
    return res.rows[0] ? (JSON.parse(res.rows[0].response_json) as Record<string, unknown>) : null;
  }

  public async saveIdempotentSyncResponse(
    idempotencyKey: string,
    userId: string,
    deviceId: string,
    response: Record<string, unknown>,
    createdAt: string
  ): Promise<void> {
    await this.pg.query(
      `INSERT INTO sync_idempotency (idempotency_key, user_id, device_id, response_json, created_at)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (idempotency_key) DO NOTHING`,
      [idempotencyKey, userId, deviceId, JSON.stringify(response), createdAt]
    );
  }

  public async saveAnalysis(analysis: AIAnalysis): Promise<void> {
    await this.pg.query(
      `INSERT INTO ai_analyses (report_id, payload_json, updated_at)
       VALUES ($1, $2, $3)
       ON CONFLICT (report_id) DO UPDATE SET
         payload_json = EXCLUDED.payload_json,
         updated_at = EXCLUDED.updated_at`,
      [analysis.reportId, JSON.stringify(analysis), analysis.processedAt]
    );
  }

  public async getAnalysis(reportId: string): Promise<AIAnalysis | null> {
    const res = await this.pg.query<{ payload_json: string }>(
      'SELECT payload_json FROM ai_analyses WHERE report_id = $1',
      [reportId]
    );
    return res.rows[0] ? (JSON.parse(res.rows[0].payload_json) as AIAnalysis) : null;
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
      isAIGenerated: Boolean(Number(r.is_ai_generated)),
      humanReviewed: Boolean(Number(r.human_reviewed)),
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

  public async listIncidents(): Promise<Incident[]> {
    const res = await this.pg.query('SELECT * FROM incidents ORDER BY created_at DESC');
    return res.rows.map((r) => this.mapIncident(r));
  }

  public async getIncidentById(id: string): Promise<Incident | null> {
    const res = await this.pg.query('SELECT * FROM incidents WHERE id = $1', [id]);
    return res.rows[0] ? this.mapIncident(res.rows[0]) : null;
  }

  public async upsertIncident(i: Incident): Promise<void> {
    await this.pg.query(
      `INSERT INTO incidents (
         id, title, category_name, description, location_name, latitude, longitude, radius_meters,
         report_ids_json, severity_key, priority_code, confidence, geographic_confidence, evidence_confidence,
         status_key, is_ai_generated, human_reviewed, reviewed_by, reviewed_at, review_notes,
         assigned_department_id, assigned_department_name, assigned_officer_id, assigned_officer_name,
         resolution_notes, resolved_at, evidence_json, state_id, district_id, created_at, updated_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29, $30, $31)
       ON CONFLICT (id) DO UPDATE SET
         title = EXCLUDED.title,
         report_ids_json = EXCLUDED.report_ids_json,
         severity_key = EXCLUDED.severity_key,
         priority_code = EXCLUDED.priority_code,
         status_key = EXCLUDED.status_key,
         human_reviewed = EXCLUDED.human_reviewed,
         reviewed_by = EXCLUDED.reviewed_by,
         reviewed_at = EXCLUDED.reviewed_at,
         review_notes = EXCLUDED.review_notes,
         assigned_department_id = EXCLUDED.assigned_department_id,
         assigned_department_name = EXCLUDED.assigned_department_name,
         assigned_officer_id = EXCLUDED.assigned_officer_id,
         assigned_officer_name = EXCLUDED.assigned_officer_name,
         resolution_notes = EXCLUDED.resolution_notes,
         resolved_at = EXCLUDED.resolved_at,
         updated_at = EXCLUDED.updated_at`,
      [
        i.id,
        i.title,
        i.category,
        i.description,
        i.locationName,
        i.latitude,
        i.longitude,
        i.radiusMeters,
        JSON.stringify(i.reportIds),
        i.severity,
        i.priority,
        i.confidence,
        i.geographicConfidence,
        i.evidenceConfidence,
        i.status,
        i.isAIGenerated ? 1 : 0,
        i.humanReviewed ? 1 : 0,
        i.reviewedBy,
        i.reviewedAt,
        i.reviewNotes,
        i.assignedDepartmentId,
        i.assignedDepartmentName,
        i.assignedOfficerId,
        i.assignedOfficerName,
        i.resolutionNotes,
        i.resolvedAt,
        JSON.stringify(i.evidence),
        i.stateId,
        i.districtId,
        i.createdAt,
        i.updatedAt,
      ]
    );
  }

  public async listInspections(): Promise<InspectionRecord[]> {
    const res = await this.pg.query('SELECT * FROM inspections ORDER BY created_at DESC');
    return res.rows.map((r) => ({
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
      departmentVerified: Boolean(Number(r.department_verified)),
      departmentRemarks: r.department_remarks ? String(r.department_remarks) : null,
      verifiedByOfficerId: r.verified_by_officer_id ? String(r.verified_by_officer_id) : null,
      verifiedByOfficerName: r.verified_by_officer_name ? String(r.verified_by_officer_name) : null,
      verifiedAt: r.verified_at ? String(r.verified_at) : null,
    }));
  }

  public async upsertInspection(rec: InspectionRecord): Promise<void> {
    await this.pg.query(
      `INSERT INTO inspections (
         id, incident_id, officer_id, officer_name, verified_status, observations, checklist_json,
         evidence_photos_json, recommended_action, inspection_date, created_at,
         department_verified, department_remarks, verified_by_officer_id, verified_by_officer_name, verified_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
       ON CONFLICT (id) DO UPDATE SET
         verified_status = EXCLUDED.verified_status,
         observations = EXCLUDED.observations,
         department_verified = EXCLUDED.department_verified,
         department_remarks = EXCLUDED.department_remarks,
         verified_by_officer_id = EXCLUDED.verified_by_officer_id,
         verified_by_officer_name = EXCLUDED.verified_by_officer_name,
         verified_at = EXCLUDED.verified_at`,
      [
        rec.id,
        rec.incidentId,
        rec.officerId,
        rec.officerName,
        rec.verifiedStatus,
        rec.observations,
        JSON.stringify(rec.checklist),
        JSON.stringify(rec.evidencePhotos),
        rec.recommendedAction,
        rec.inspectionDate,
        rec.createdAt,
        rec.departmentVerified ? 1 : 0,
        rec.departmentRemarks,
        rec.verifiedByOfficerId,
        rec.verifiedByOfficerName,
        rec.verifiedAt,
      ]
    );
  }

  public async listNotificationsForUser(userId: string): Promise<Notification[]> {
    const res = await this.pg.query(
      'SELECT * FROM notifications WHERE user_id = $1 ORDER BY created_at DESC',
      [userId]
    );
    return res.rows.map((r) => ({
      id: String(r.id),
      userId: String(r.user_id),
      eventType: String(r.event_type),
      title: String(r.title),
      message: String(r.message),
      priority: String(r.priority) as Notification['priority'],
      read: Boolean(Number(r.is_read)),
      relatedEntityId: r.related_entity_id ? String(r.related_entity_id) : null,
      relatedEntityType: r.related_entity_type ? String(r.related_entity_type) : null,
      createdAt: String(r.created_at),
    }));
  }

  public async upsertNotification(n: Notification): Promise<void> {
    await this.pg.query(
      `INSERT INTO notifications
         (id, user_id, event_type, title, message, priority, is_read, related_entity_id, related_entity_type, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT (id) DO UPDATE SET is_read = EXCLUDED.is_read`,
      [
        n.id,
        n.userId,
        n.eventType,
        n.title,
        n.message,
        n.priority,
        n.read ? 1 : 0,
        n.relatedEntityId,
        n.relatedEntityType,
        n.createdAt,
      ]
    );
  }

  public async markNotificationRead(id: string, userId: string): Promise<void> {
    await this.pg.query('UPDATE notifications SET is_read = 1 WHERE id = $1 AND user_id = $2', [
      id,
      userId,
    ]);
  }

  public async markAllNotificationsRead(userId: string): Promise<void> {
    await this.pg.query('UPDATE notifications SET is_read = 1 WHERE user_id = $1', [userId]);
  }

  public async createAiConversation(userId: string, title: string): Promise<AiConversation> {
    const now = new Date().toISOString();
    const id = `CONV-${Date.now()}-${crypto.randomInt(100, 999)}`;
    const conversation: AiConversation = { id, userId, title, createdAt: now, updatedAt: now };
    await this.pg.query(
      `INSERT INTO ai_conversations (id, user_id, title, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5)`,
      [id, userId, title, now, now]
    );
    return conversation;
  }

  public async getAiConversation(id: string): Promise<AiConversation | null> {
    const res = await this.pg.query('SELECT * FROM ai_conversations WHERE id = $1', [id]);
    const row = res.rows[0];
    if (!row) return null;
    return {
      id: String(row.id),
      userId: String(row.user_id),
      title: String(row.title),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  public async listAiConversations(userId: string): Promise<AiConversation[]> {
    const res = await this.pg.query(
      'SELECT * FROM ai_conversations WHERE user_id = $1 ORDER BY updated_at DESC',
      [userId]
    );
    return res.rows.map((row) => ({
      id: String(row.id),
      userId: String(row.user_id),
      title: String(row.title),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    }));
  }

  public async updateAiConversationTitle(id: string, title: string): Promise<void> {
    const now = new Date().toISOString();
    await this.pg.query('UPDATE ai_conversations SET title = $1, updated_at = $2 WHERE id = $3', [
      title,
      now,
      id,
    ]);
  }

  public async deleteAiConversation(id: string): Promise<void> {
    await this.pg.query('DELETE FROM ai_conversations WHERE id = $1', [id]);
  }

  public async addAiMessage(
    conversationId: string,
    role: 'user' | 'assistant',
    content: string,
    metadata: Record<string, unknown> = {}
  ): Promise<AiMessage> {
    const now = new Date().toISOString();
    const id = `MSG-${Date.now()}-${crypto.randomInt(100, 999)}`;
    const message: AiMessage = {
      id,
      conversationId,
      role,
      content,
      metadataJson: JSON.stringify(metadata),
      createdAt: now,
    };
    await this.withTransaction(async () => {
      await this.pg.query(
        `INSERT INTO ai_messages (id, conversation_id, role, content, metadata_json, created_at)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [id, conversationId, role, content, message.metadataJson, now]
      );
      await this.pg.query('UPDATE ai_conversations SET updated_at = $1 WHERE id = $2', [
        now,
        conversationId,
      ]);
    });
    return message;
  }

  public async getAiMessages(conversationId: string): Promise<AiMessage[]> {
    const res = await this.pg.query(
      'SELECT * FROM ai_messages WHERE conversation_id = $1 ORDER BY created_at ASC',
      [conversationId]
    );
    return res.rows.map((row) => ({
      id: String(row.id),
      conversationId: String(row.conversation_id),
      role: row.role as 'user' | 'assistant',
      content: String(row.content),
      metadataJson: String(row.metadata_json),
      createdAt: String(row.created_at),
    }));
  }

  private mapDraft(row: Record<string, unknown>): CitizenResponseDraft {
    return {
      id: String(row.id),
      reportId: String(row.report_id),
      draftedBy: String(row.drafted_by),
      content: String(row.content),
      status: row.status as CitizenResponseDraft['status'],
      aiGenerated: Boolean(Number(row.ai_generated)),
      aiMetadataJson: row.ai_metadata_json ? String(row.ai_metadata_json) : null,
      submittedAt: row.submitted_at ? String(row.submitted_at) : null,
      reviewedBy: row.reviewed_by ? String(row.reviewed_by) : null,
      reviewedAt: row.reviewed_at ? String(row.reviewed_at) : null,
      reviewNotes: row.review_notes ? String(row.review_notes) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  public async createCitizenResponseDraft(input: {
    reportId: string;
    draftedBy: string;
    content: string;
    aiGenerated?: boolean;
    aiMetadata?: Record<string, unknown>;
  }): Promise<CitizenResponseDraft> {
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
    await this.pg.query(
      `INSERT INTO citizen_response_drafts
         (id, report_id, drafted_by, content, status, ai_generated, ai_metadata_json, submitted_at, reviewed_by, reviewed_at, review_notes, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [
        id,
        input.reportId,
        input.draftedBy,
        input.content,
        'draft',
        input.aiGenerated ? 1 : 0,
        draft.aiMetadataJson,
        null,
        null,
        null,
        null,
        now,
        now,
      ]
    );
    return draft;
  }

  public async getCitizenResponseDraft(id: string): Promise<CitizenResponseDraft | null> {
    const res = await this.pg.query('SELECT * FROM citizen_response_drafts WHERE id = $1', [id]);
    return res.rows[0] ? this.mapDraft(res.rows[0]) : null;
  }

  public async listCitizenResponseDrafts(reportId: string): Promise<CitizenResponseDraft[]> {
    const res = await this.pg.query(
      'SELECT * FROM citizen_response_drafts WHERE report_id = $1 ORDER BY created_at DESC',
      [reportId]
    );
    return res.rows.map((row) => this.mapDraft(row));
  }

  public async updateCitizenResponseDraft(
    id: string,
    updates: {
      content?: string;
      status?: CitizenResponseDraft['status'];
      submittedAt?: string | null;
      reviewedBy?: string | null;
      reviewedAt?: string | null;
      reviewNotes?: string | null;
    }
  ): Promise<void> {
    const now = new Date().toISOString();
    const current = await this.getCitizenResponseDraft(id);
    if (!current) return;
    const content = updates.content ?? current.content;
    const status = updates.status ?? current.status;
    const submittedAt = updates.submittedAt !== undefined ? updates.submittedAt : current.submittedAt;
    const reviewedBy = updates.reviewedBy !== undefined ? updates.reviewedBy : current.reviewedBy;
    const reviewedAt = updates.reviewedAt !== undefined ? updates.reviewedAt : current.reviewedAt;
    const reviewNotes = updates.reviewNotes !== undefined ? updates.reviewNotes : current.reviewNotes;
    await this.pg.query(
      `UPDATE citizen_response_drafts
       SET content = $1, status = $2, submitted_at = $3, reviewed_by = $4, reviewed_at = $5, review_notes = $6, updated_at = $7
       WHERE id = $8`,
      [content, status, submittedAt, reviewedBy, reviewedAt, reviewNotes, now, id]
    );
  }

  private mapOfficialResponse(row: Record<string, unknown>): OfficialResponse {
    return {
      id: String(row.id),
      reportId: String(row.report_id),
      draftId: row.draft_id ? String(row.draft_id) : null,
      content: String(row.content),
      approvedBy: String(row.approved_by),
      approvedAt: String(row.approved_at),
      visibleToCitizen: Boolean(Number(row.visible_to_citizen)),
      createdAt: String(row.created_at),
    };
  }

  public async createOfficialResponse(input: {
    reportId: string;
    draftId: string | null;
    content: string;
    approvedBy: string;
    visibleToCitizen?: boolean;
  }): Promise<OfficialResponse> {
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
    await this.withTransaction(async () => {
      await this.pg.query(
        `INSERT INTO official_responses
           (id, report_id, draft_id, content, approved_by, approved_at, visible_to_citizen, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          id,
          input.reportId,
          input.draftId,
          input.content,
          input.approvedBy,
          now,
          response.visibleToCitizen ? 1 : 0,
          now,
        ]
      );
      if (input.draftId) {
        await this.updateCitizenResponseDraft(input.draftId, {
          status: 'approved',
          reviewedBy: input.approvedBy,
          reviewedAt: now,
        });
      }
    });
    return response;
  }

  public async getOfficialResponse(id: string): Promise<OfficialResponse | null> {
    const res = await this.pg.query('SELECT * FROM official_responses WHERE id = $1', [id]);
    return res.rows[0] ? this.mapOfficialResponse(res.rows[0]) : null;
  }

  public async listOfficialResponses(reportId: string): Promise<OfficialResponse[]> {
    const res = await this.pg.query(
      'SELECT * FROM official_responses WHERE report_id = $1 ORDER BY approved_at DESC',
      [reportId]
    );
    return res.rows.map((row) => this.mapOfficialResponse(row));
  }

  public async getVisibleOfficialResponse(reportId: string): Promise<OfficialResponse | null> {
    const res = await this.pg.query(
      'SELECT * FROM official_responses WHERE report_id = $1 AND visible_to_citizen = 1 ORDER BY approved_at DESC LIMIT 1',
      [reportId]
    );
    return res.rows[0] ? this.mapOfficialResponse(res.rows[0]) : null;
  }

  public async listAuditLogs(limit = 100): Promise<AuditLog[]> {
    const res = await this.pg.query('SELECT * FROM audit_logs ORDER BY timestamp DESC LIMIT $1', [limit]);
    return res.rows.map((r) => ({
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

  public async insertAuditLog(log: AuditLog): Promise<void> {
    await this.pg.query(
      `INSERT INTO audit_logs (id, action, module, record_id, user_id, user_email, user_role_key, details, timestamp)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        log.id,
        log.action,
        log.module,
        log.recordId,
        log.userId,
        log.userEmail,
        log.userRole,
        log.details,
        log.timestamp,
      ]
    );
  }

  public async listDataSources(): Promise<DataSourceConfig[]> {
    const res = await this.pg.query('SELECT * FROM data_sources');
    return res.rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      type: String(r.type) as DataSourceConfig['type'],
      status: String(r.status) as DataSourceConfig['status'],
      lastSyncAt: r.last_sync_at ? String(r.last_sync_at) : null,
      recordCount: Number(r.record_count),
      notes: String(r.notes),
    }));
  }

  public async toggleDataSource(id: string, status: 'active' | 'paused'): Promise<void> {
    await this.pg.query('UPDATE data_sources SET status = $1 WHERE id = $2', [status, id]);
  }

  public async getSystemSettings(): Promise<SystemSettings> {
    const res = await this.pg.query<{ value_json: string }>(
      'SELECT value_json FROM system_settings WHERE key = $1',
      ['core']
    );
    return res.rows[0] ? (JSON.parse(res.rows[0].value_json) as SystemSettings) : DEFAULT_SYSTEM_SETTINGS;
  }

  public async updateSystemSettings(settings: SystemSettings): Promise<void> {
    await this.pg.query('UPDATE system_settings SET value_json = $1, updated_at = $2 WHERE key = $3', [
      JSON.stringify(settings),
      new Date().toISOString(),
      'core',
    ]);
  }

  public async updateSyncCheckpoint(
    deviceId: string,
    userId: string,
    now: string,
    mode: 'push' | 'pull' | 'both' = 'both'
  ): Promise<void> {
    const existingRes = await this.pg.query('SELECT * FROM sync_checkpoints WHERE device_id = $1', [
      deviceId,
    ]);
    const existing = existingRes.rows[0];
    const pulledAt = mode === 'pull' || mode === 'both' ? now : String(existing?.last_pulled_at ?? now);
    const pushedAt = mode === 'push' || mode === 'both' ? now : String(existing?.last_pushed_at ?? now);
    await this.pg.query(
      `INSERT INTO sync_checkpoints (device_id, user_id, last_pulled_at, last_pushed_at)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (device_id) DO UPDATE SET
         user_id = EXCLUDED.user_id,
         last_pulled_at = EXCLUDED.last_pulled_at,
         last_pushed_at = EXCLUDED.last_pushed_at`,
      [deviceId, userId, pulledAt, pushedAt]
    );
  }

  public async getSyncCheckpoint(deviceId: string): Promise<SyncCheckpoint | null> {
    const res = await this.pg.query('SELECT * FROM sync_checkpoints WHERE device_id = $1', [deviceId]);
    const row = res.rows[0];
    if (!row) return null;
    return {
      deviceId: String(row.device_id),
      userId: String(row.user_id),
      lastPulledAt: String(row.last_pulled_at),
      lastPushedAt: String(row.last_pushed_at),
    };
  }

  public async recordAndroidSyncActivity(syncedCount: number, now: string): Promise<void> {
    await this.pg.query(
      `UPDATE data_sources
       SET status = 'active', last_sync_at = $1, record_count = record_count + $2
       WHERE id = 'SRC-ANDROID'`,
      [now, syncedCount]
    );
  }

  public async lockUserForVerification(userId: string): Promise<void> {
    await this.pg.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [userId]);
  }

  public async issueVerificationChallenge(
    record: OtpChallengeRecord,
    nowMs: number
  ): Promise<{ created: true } | { created: false; retryAfterSeconds: number }> {
    const latest = await this.getLatestVerificationChallenge(record.userId, record.channel);
    if (latest) {
      const remainingMs = Date.parse(latest.resendAvailableAt) - nowMs;
      if (remainingMs > 0) {
        return { created: false, retryAfterSeconds: Math.max(1, Math.ceil(remainingMs / 1000)) };
      }
    }
    await this.pg.query(
      `UPDATE verification_challenges SET consumed_at = $1
       WHERE user_id = $2 AND channel = $3 AND consumed_at IS NULL`,
      [record.createdAt, record.userId, record.channel]
    );
    await this.pg.query(
      `INSERT INTO verification_challenges (
         id, user_id, channel, target_masked, code_hash, attempts, max_attempts,
         expires_at, resend_available_at, consumed_at, created_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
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
        record.createdAt,
      ]
    );
    return { created: true };
  }

  public async invalidateVerificationChallenges(userId: string, channel: OtpChannel, consumedAt: string): Promise<void> {
    await this.pg.query(
      `UPDATE verification_challenges SET consumed_at = $1
       WHERE user_id = $2 AND channel = $3 AND consumed_at IS NULL`,
      [consumedAt, userId, channel]
    );
  }

  public async getLatestVerificationChallenge(userId: string, channel: OtpChannel): Promise<OtpChallengeRecord | null> {
    const res = await this.pg.query(
      `SELECT * FROM verification_challenges
       WHERE user_id = $1 AND channel = $2
       ORDER BY created_at DESC LIMIT 1`,
      [userId, channel]
    );
    const row = res.rows[0];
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

  public async incrementVerificationAttempt(id: string, now: string): Promise<number | null> {
    const res = await this.pg.query<{ attempts: number }>(
      `UPDATE verification_challenges SET attempts = attempts + 1
       WHERE id = $1 AND consumed_at IS NULL AND expires_at > $2 AND attempts < max_attempts
       RETURNING attempts`,
      [id, now]
    );
    return res.rows.length > 0 ? Number(res.rows[0].attempts) : null;
  }

  public async consumeVerificationChallenge(id: string, consumedAt: string, now: string): Promise<boolean> {
    const res = await this.pg.query(
      `UPDATE verification_challenges SET consumed_at = $1
       WHERE id = $2 AND consumed_at IS NULL AND expires_at > $3 AND attempts < max_attempts
       RETURNING id`,
      [consumedAt, id, now]
    );
    return res.rows.length > 0;
  }
}
