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
  InspectionRecord,
  LifecycleEvent,
  Notification,
  OfficialResponse,
  Report,
  ReportCategory,
  ReportDepartmentAttribution,
  SlaConfig,
  SystemSettings,
  User,
  UserRole,
} from '../models/types.js';
import type {
  DeletedRecord,
  DepartmentPerformanceFilters,
  SyncCheckpoint,
  UserWithAuth,
} from './database.js';
import type { OtpChannel, OtpChallengeRecord } from '../security/otpVerification.js';

export type { DeletedRecord, DepartmentPerformanceFilters, SyncCheckpoint, UserWithAuth };

export interface StoreHealthStatus {
  ok: boolean;
  engine: 'sqlite' | 'postgres';
  schemaVersion: number;
  presentTablesCount: number;
  missingTables: string[];
}

export interface ScipStore {
  readonly engine: 'sqlite' | 'postgres';

  init(): Promise<void>;
  ping(): Promise<StoreHealthStatus>;
  withTransaction<T>(fn: () => Promise<T>): Promise<T>;
  nextSequenceId(prefix: string, existingIds: string[]): Promise<string>;
  getSchemaVersion(): Promise<number>;
  getTableCounts(): Promise<Record<string, number>>;
  getForeignKeyViolations(): Promise<Record<string, unknown>[]>;
  close(): Promise<void>;

  // Users & authentication
  stripAuth(u: UserWithAuth): User;
  getUserByEmail(email: string): Promise<UserWithAuth | null>;
  getUserById(id: string): Promise<UserWithAuth | null>;
  listUsers(): Promise<User[]>;
  upsertUser(user: User, passwordHash?: string | null, tokenNotBeforeMs?: number): Promise<void>;
  countActiveAdmins(): Promise<number>;
  revokeToken(nonce: string, userId: string, expiresAtMs: number): Promise<void>;
  isTokenRevoked(nonce: string): Promise<boolean>;
  hasAnyAdminWithPassword(): Promise<boolean>;

  // Departments & category mappings & attributions
  listDepartments(): Promise<Department[]>;
  upsertDepartment(dept: Department): Promise<void>;
  listDepartmentCategoryMappings(): Promise<DepartmentCategoryMapping[]>;
  getDepartmentCategoryMapping(category: string): Promise<DepartmentCategoryMapping | null>;
  upsertDepartmentCategoryMapping(input: {
    category: ReportCategory;
    departmentId: string;
    updatedBy: string | null;
    updatedAt?: string;
    active?: boolean;
    effectiveFrom?: string;
    effectiveTo?: string | null;
  }): Promise<void>;
  reattributeReportsForCategory(category: ReportCategory, departmentId: string, updatedAt?: string): Promise<number>;
  upsertReportDepartmentAttribution(input: {
    reportId: string;
    departmentId: string;
    source: ReportDepartmentAttribution['source'];
    migrationDerived?: boolean;
    createdAt?: string;
    updatedAt?: string;
  }): Promise<void>;
  getReportDepartmentAttribution(reportId: string): Promise<ReportDepartmentAttribution | null>;
  listReportDepartmentAttributions(): Promise<ReportDepartmentAttribution[]>;

  // Officer decisions & priority assessments
  listOfficerDecisionReportIds(officerId: string): Promise<string[]>;
  saveOfficerDecision(input: {
    id: string;
    reportId: string;
    officerId: string;
    decisionType: string;
    aiAssessmentId: string | null;
    aiRecommendedPriority: string | null;
    operationalPriority: string;
    overrideReason: string | null;
  }): Promise<void>;
  getLatestOfficerDecision(reportId: string): Promise<Record<string, unknown> | null>;
  listOfficerDecisions(reportId: string): Promise<Record<string, unknown>[]>;
  savePriorityAssessment(input: {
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
  }): Promise<void>;
  getLatestPriorityAssessment(reportId: string): Promise<Record<string, unknown> | null>;
  listPriorityAssessments(reportId: string): Promise<Record<string, unknown>[]>;

  // Lifecycle, assignments, SLA & department performance
  recordLifecycleEvent(
    input: Omit<LifecycleEvent, 'id' | 'metadata'> & {
      id?: string;
      metadata?: Record<string, unknown>;
    }
  ): Promise<LifecycleEvent>;
  listLifecycleEvents(entityType?: LifecycleEvent['entityType'], entityId?: string): Promise<LifecycleEvent[]>;
  recordIncidentAssignmentChanges(
    previous: Incident | null,
    next: Incident,
    actorId: string | null,
    actorRole: UserRole | 'system' | null,
    assignedAt: string,
    reason?: string | null
  ): Promise<void>;
  listAssignmentHistory(incidentId?: string): Promise<AssignmentHistory[]>;
  listSlaConfigs(): Promise<SlaConfig[]>;
  getSlaConfigById(id: string): Promise<SlaConfig | null>;
  upsertSlaConfig(input: {
    id?: string;
    departmentId: string;
    category: ReportCategory | null;
    responseTargetHours: number;
    resolutionTargetHours: number;
    enabled: boolean;
    updatedBy: string | null;
    effectiveFrom?: string;
    effectiveTo?: string | null;
  }): Promise<SlaConfig>;
  getDepartmentPerformanceRows(filters?: DepartmentPerformanceFilters): Promise<Record<string, unknown>[]>;
  getDepartmentPerformanceStatusRows(filters?: DepartmentPerformanceFilters): Promise<Record<string, unknown>[]>;
  getDepartmentFirstResponseDurations(filters?: DepartmentPerformanceFilters): Promise<Record<string, unknown>[]>;
  getDepartmentIncidentStatusRows(filters?: DepartmentPerformanceFilters): Promise<Record<string, unknown>[]>;
  getDepartmentLifecycleRows(filters?: DepartmentPerformanceFilters): Promise<Record<string, unknown>[]>;
  getDepartmentSlaPerformanceRows(filters?: DepartmentPerformanceFilters): Promise<Record<string, unknown>[]>;

  // Reports, tombstones, sync idempotency & AI analyses
  listReports(): Promise<Report[]>;
  getReportById(id: string): Promise<Report | null>;
  upsertReport(r: Report): Promise<void>;
  deleteReportById(id: string): Promise<void>;
  recordDeletedReport(reportId: string, ownerId: string, deletedAt: string): Promise<void>;
  listDeletedReportsSince(sinceIso: string): Promise<DeletedRecord[]>;
  getIdempotentSyncResponse(idempotencyKey: string, userId: string): Promise<Record<string, unknown> | null>;
  saveIdempotentSyncResponse(
    idempotencyKey: string,
    userId: string,
    deviceId: string,
    response: Record<string, unknown>,
    createdAt: string
  ): Promise<void>;
  saveAnalysis(analysis: AIAnalysis): Promise<void>;
  getAnalysis(reportId: string): Promise<AIAnalysis | null>;

  // Incidents, inspections & notifications
  listIncidents(): Promise<Incident[]>;
  getIncidentById(id: string): Promise<Incident | null>;
  upsertIncident(i: Incident): Promise<void>;
  listInspections(): Promise<InspectionRecord[]>;
  upsertInspection(rec: InspectionRecord): Promise<void>;
  listNotificationsForUser(userId: string): Promise<Notification[]>;
  upsertNotification(n: Notification): Promise<void>;
  markNotificationRead(id: string, userId: string): Promise<void>;
  markAllNotificationsRead(userId: string): Promise<void>;

  // Conversational AI & official citizen responses
  createAiConversation(userId: string, title: string): Promise<AiConversation>;
  getAiConversation(id: string): Promise<AiConversation | null>;
  listAiConversations(userId: string): Promise<AiConversation[]>;
  updateAiConversationTitle(id: string, title: string): Promise<void>;
  deleteAiConversation(id: string): Promise<void>;
  addAiMessage(
    conversationId: string,
    role: 'user' | 'assistant',
    content: string,
    metadata?: Record<string, unknown>
  ): Promise<AiMessage>;
  getAiMessages(conversationId: string): Promise<AiMessage[]>;
  createCitizenResponseDraft(input: {
    reportId: string;
    draftedBy: string;
    content: string;
    aiGenerated?: boolean;
    aiMetadata?: Record<string, unknown>;
  }): Promise<CitizenResponseDraft>;
  getCitizenResponseDraft(id: string): Promise<CitizenResponseDraft | null>;
  listCitizenResponseDrafts(reportId: string): Promise<CitizenResponseDraft[]>;
  updateCitizenResponseDraft(
    id: string,
    updates: {
      content?: string;
      status?: CitizenResponseDraft['status'];
      submittedAt?: string | null;
      reviewedBy?: string | null;
      reviewedAt?: string | null;
      reviewNotes?: string | null;
    }
  ): Promise<void>;
  createOfficialResponse(input: {
    reportId: string;
    draftId: string | null;
    content: string;
    approvedBy: string;
    visibleToCitizen?: boolean;
  }): Promise<OfficialResponse>;
  getOfficialResponse(id: string): Promise<OfficialResponse | null>;
  listOfficialResponses(reportId: string): Promise<OfficialResponse[]>;
  getVisibleOfficialResponse(reportId: string): Promise<OfficialResponse | null>;

  // Audit logs, data sources, settings & sync checkpoints
  listAuditLogs(limit?: number): Promise<AuditLog[]>;
  insertAuditLog(log: AuditLog): Promise<void>;
  listDataSources(): Promise<DataSourceConfig[]>;
  toggleDataSource(id: string, status: 'active' | 'paused'): Promise<void>;
  getSystemSettings(): Promise<SystemSettings>;
  updateSystemSettings(settings: SystemSettings): Promise<void>;
  updateSyncCheckpoint(
    deviceId: string,
    userId: string,
    now: string,
    mode?: 'push' | 'pull' | 'both'
  ): Promise<void>;
  getSyncCheckpoint(deviceId: string): Promise<SyncCheckpoint | null>;
  recordAndroidSyncActivity(syncedCount: number, now: string): Promise<void>;

  // Verification challenges (OTP)
  lockUserForVerification(userId: string): Promise<void>;
  issueVerificationChallenge(record: OtpChallengeRecord, nowMs: number): Promise<
    | { created: true }
    | { created: false; retryAfterSeconds: number }
  >;
  invalidateVerificationChallenges(userId: string, channel: OtpChannel, consumedAt: string): Promise<void>;
  getLatestVerificationChallenge(userId: string, channel: OtpChannel): Promise<OtpChallengeRecord | null>;
  incrementVerificationAttempt(id: string, now: string): Promise<number | null>;
  consumeVerificationChallenge(id: string, consumedAt: string, now: string): Promise<boolean>;
}
