import { AsyncLocalStorage } from 'node:async_hooks';
import { ScipDatabase } from './database.js';
import { REQUIRED_SCIP_TABLES } from './postgresMigrations.js';
import type { ScipStore, StoreHealthStatus } from './store.js';
import type { OtpChannel, OtpChallengeRecord } from '../security/otpVerification.js';

/**
 * Async ScipStore implementation backed by the local SQLite database.
 * Uses an async transaction queue + AsyncLocalStorage so concurrent async
 * handlers serialize cleanly around SQLite's single-writer BEGIN IMMEDIATE lock.
 */
export class SqliteScipStore implements ScipStore {
  public readonly engine = 'sqlite' as const;
  public readonly sqlite: ScipDatabase;
  private readonly txContext = new AsyncLocalStorage<boolean>();
  private txTail: Promise<void> = Promise.resolve();

  constructor(dbPathOrInstance?: string | ScipDatabase) {
    this.sqlite = dbPathOrInstance instanceof ScipDatabase ? dbPathOrInstance : new ScipDatabase(dbPathOrInstance);
  }

  public async init(): Promise<void> {
    // ScipDatabase initializes schema, migrations, and seed data in constructor.
  }

  public async ping(): Promise<StoreHealthStatus> {
    const schemaVersion = this.sqlite.getSchemaVersion();
    const existing = new Set(
      (
        this.sqlite.db
          .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
          .all() as { name: string }[]
      ).map((r) => r.name)
    );
    const presentTablesCount = REQUIRED_SCIP_TABLES.filter((t) => existing.has(t)).length;
    const missingTables = REQUIRED_SCIP_TABLES.filter((t) => !existing.has(t));
    return {
      ok: schemaVersion >= 6 && missingTables.length === 0,
      engine: 'sqlite',
      schemaVersion,
      presentTablesCount,
      missingTables,
    };
  }

  public async withTransaction<T>(fn: () => Promise<T>): Promise<T> {
    if (this.txContext.getStore()) {
      return fn();
    }

    let releaseQueue!: () => void;
    const nextTurn = new Promise<void>((resolve) => {
      releaseQueue = resolve;
    });
    const prevTurn = this.txTail;
    this.txTail = prevTurn.then(() => nextTurn);

    await prevTurn;
    try {
      this.sqlite.beginTransaction();
      try {
        const result = await this.txContext.run(true, fn);
        this.sqlite.commitTransaction();
        return result;
      } catch (err) {
        this.sqlite.rollbackTransaction();
        throw err;
      }
    } finally {
      releaseQueue();
    }
  }

  public async nextSequenceId(prefix: string, existingIds: string[]): Promise<string> {
    return this.sqlite.nextSequenceId(prefix, existingIds);
  }

  public async getSchemaVersion(): Promise<number> {
    return this.sqlite.getSchemaVersion();
  }

  public async getTableCounts(): Promise<Record<string, number>> {
    return this.sqlite.getTableCounts();
  }

  public async getForeignKeyViolations(): Promise<Record<string, unknown>[]> {
    return this.sqlite.getForeignKeyViolations();
  }

  public async close(): Promise<void> {
    this.sqlite.close();
  }

  public stripAuth: ScipStore['stripAuth'] = (u) => this.sqlite.stripAuth(u);

  public async getUserByEmail(email: string) {
    return this.sqlite.getUserByEmail(email);
  }

  public async getUserById(id: string) {
    return this.sqlite.getUserById(id);
  }

  public async listUsers() {
    return this.sqlite.listUsers();
  }

  public async upsertUser(
    user: Parameters<ScipDatabase['upsertUser']>[0],
    passwordHash?: string | null,
    tokenNotBeforeMs?: number
  ) {
    this.sqlite.upsertUser(user, passwordHash, tokenNotBeforeMs);
  }

  public async countActiveAdmins() {
    return this.sqlite.countActiveAdmins();
  }

  public async revokeToken(nonce: string, userId: string, expiresAtMs: number) {
    this.sqlite.revokeToken(nonce, userId, expiresAtMs);
  }

  public async isTokenRevoked(nonce: string) {
    return this.sqlite.isTokenRevoked(nonce);
  }

  public async hasAnyAdminWithPassword() {
    return this.sqlite.hasAnyAdminWithPassword();
  }

  public async listDepartments() {
    return this.sqlite.listDepartments();
  }

  public async upsertDepartment(dept: Parameters<ScipDatabase['upsertDepartment']>[0]) {
    this.sqlite.upsertDepartment(dept);
  }

  public async listDepartmentCategoryMappings() {
    return this.sqlite.listDepartmentCategoryMappings();
  }

  public async getDepartmentCategoryMapping(category: string) {
    return this.sqlite.getDepartmentCategoryMapping(category);
  }

  public async upsertDepartmentCategoryMapping(
    input: Parameters<ScipDatabase['upsertDepartmentCategoryMapping']>[0]
  ) {
    this.sqlite.upsertDepartmentCategoryMapping(input);
  }

  public async reattributeReportsForCategory(
    category: Parameters<ScipDatabase['reattributeReportsForCategory']>[0],
    departmentId: string,
    updatedAt?: string
  ) {
    return this.sqlite.reattributeReportsForCategory(category, departmentId, updatedAt);
  }

  public async upsertReportDepartmentAttribution(
    input: Parameters<ScipDatabase['upsertReportDepartmentAttribution']>[0]
  ) {
    this.sqlite.upsertReportDepartmentAttribution(input);
  }

  public async getReportDepartmentAttribution(reportId: string) {
    return this.sqlite.getReportDepartmentAttribution(reportId);
  }

  public async listReportDepartmentAttributions() {
    return this.sqlite.listReportDepartmentAttributions();
  }

  public async listOfficerDecisionReportIds(officerId: string) {
    return this.sqlite.listOfficerDecisionReportIds(officerId);
  }

  public async saveOfficerDecision(input: Parameters<ScipDatabase['saveOfficerDecision']>[0]) {
    this.sqlite.saveOfficerDecision(input);
  }

  public async getLatestOfficerDecision(reportId: string) {
    return this.sqlite.getLatestOfficerDecision(reportId);
  }

  public async listOfficerDecisions(reportId: string) {
    return this.sqlite.listOfficerDecisions(reportId);
  }

  public async savePriorityAssessment(input: Parameters<ScipDatabase['savePriorityAssessment']>[0]) {
    this.sqlite.savePriorityAssessment(input);
  }

  public async getLatestPriorityAssessment(reportId: string) {
    return this.sqlite.getLatestPriorityAssessment(reportId);
  }

  public async listPriorityAssessments(reportId: string) {
    return this.sqlite.listPriorityAssessments(reportId);
  }

  public async recordLifecycleEvent(input: Parameters<ScipDatabase['recordLifecycleEvent']>[0]) {
    return this.sqlite.recordLifecycleEvent(input);
  }

  public async listLifecycleEvents(
    entityType?: Parameters<ScipDatabase['listLifecycleEvents']>[0],
    entityId?: string
  ) {
    return this.sqlite.listLifecycleEvents(entityType, entityId);
  }

  public async recordIncidentAssignmentChanges(
    previous: Parameters<ScipDatabase['recordIncidentAssignmentChanges']>[0],
    next: Parameters<ScipDatabase['recordIncidentAssignmentChanges']>[1],
    actorId: Parameters<ScipDatabase['recordIncidentAssignmentChanges']>[2],
    actorRole: Parameters<ScipDatabase['recordIncidentAssignmentChanges']>[3],
    assignedAt: string,
    reason?: string | null
  ) {
    this.sqlite.recordIncidentAssignmentChanges(previous, next, actorId, actorRole, assignedAt, reason);
  }

  public async listAssignmentHistory(incidentId?: string) {
    return this.sqlite.listAssignmentHistory(incidentId);
  }

  public async listSlaConfigs() {
    return this.sqlite.listSlaConfigs();
  }

  public async getSlaConfigById(id: string) {
    return this.sqlite.getSlaConfigById(id);
  }

  public async upsertSlaConfig(input: Parameters<ScipDatabase['upsertSlaConfig']>[0]) {
    return this.sqlite.upsertSlaConfig(input);
  }

  public async getDepartmentPerformanceRows(filters?: Parameters<ScipDatabase['getDepartmentPerformanceRows']>[0]) {
    return this.sqlite.getDepartmentPerformanceRows(filters);
  }

  public async getDepartmentPerformanceStatusRows(
    filters?: Parameters<ScipDatabase['getDepartmentPerformanceStatusRows']>[0]
  ) {
    return this.sqlite.getDepartmentPerformanceStatusRows(filters);
  }

  public async getDepartmentFirstResponseDurations(
    filters?: Parameters<ScipDatabase['getDepartmentFirstResponseDurations']>[0]
  ) {
    return this.sqlite.getDepartmentFirstResponseDurations(filters);
  }

  public async getDepartmentIncidentStatusRows(
    filters?: Parameters<ScipDatabase['getDepartmentIncidentStatusRows']>[0]
  ) {
    return this.sqlite.getDepartmentIncidentStatusRows(filters);
  }

  public async getDepartmentLifecycleRows(filters?: Parameters<ScipDatabase['getDepartmentLifecycleRows']>[0]) {
    return this.sqlite.getDepartmentLifecycleRows(filters);
  }

  public async getDepartmentSlaPerformanceRows(
    filters?: Parameters<ScipDatabase['getDepartmentSlaPerformanceRows']>[0]
  ) {
    return this.sqlite.getDepartmentSlaPerformanceRows(filters);
  }

  public async listReports() {
    return this.sqlite.listReports();
  }

  public async getReportById(id: string) {
    return this.sqlite.getReportById(id);
  }

  public async upsertReport(r: Parameters<ScipDatabase['upsertReport']>[0]) {
    this.sqlite.upsertReport(r);
  }

  public async deleteReportById(id: string) {
    this.sqlite.deleteReportById(id);
  }

  public async recordDeletedReport(reportId: string, ownerId: string, deletedAt: string) {
    this.sqlite.recordDeletedReport(reportId, ownerId, deletedAt);
  }

  public async listDeletedReportsSince(sinceIso: string) {
    return this.sqlite.listDeletedReportsSince(sinceIso);
  }

  public async getIdempotentSyncResponse(idempotencyKey: string, userId: string) {
    return this.sqlite.getIdempotentSyncResponse(idempotencyKey, userId);
  }

  public async saveIdempotentSyncResponse(
    idempotencyKey: string,
    userId: string,
    deviceId: string,
    response: Record<string, unknown>,
    createdAt: string
  ) {
    this.sqlite.saveIdempotentSyncResponse(idempotencyKey, userId, deviceId, response, createdAt);
  }

  public async saveAnalysis(analysis: Parameters<ScipDatabase['saveAnalysis']>[0]) {
    this.sqlite.saveAnalysis(analysis);
  }

  public async getAnalysis(reportId: string) {
    return this.sqlite.getAnalysis(reportId);
  }

  public async listIncidents() {
    return this.sqlite.listIncidents();
  }

  public async getIncidentById(id: string) {
    return this.sqlite.getIncidentById(id);
  }

  public async upsertIncident(i: Parameters<ScipDatabase['upsertIncident']>[0]) {
    this.sqlite.upsertIncident(i);
  }

  public async listInspections() {
    return this.sqlite.listInspections();
  }

  public async upsertInspection(rec: Parameters<ScipDatabase['upsertInspection']>[0]) {
    this.sqlite.upsertInspection(rec);
  }

  public async listNotificationsForUser(userId: string) {
    return this.sqlite.listNotificationsForUser(userId);
  }

  public async upsertNotification(n: Parameters<ScipDatabase['upsertNotification']>[0]) {
    this.sqlite.upsertNotification(n);
  }

  public async markNotificationRead(id: string, userId: string) {
    this.sqlite.markNotificationRead(id, userId);
  }

  public async markAllNotificationsRead(userId: string) {
    this.sqlite.markAllNotificationsRead(userId);
  }

  public async createAiConversation(userId: string, title: string) {
    return this.sqlite.createAiConversation(userId, title);
  }

  public async getAiConversation(id: string) {
    return this.sqlite.getAiConversation(id);
  }

  public async listAiConversations(userId: string) {
    return this.sqlite.listAiConversations(userId);
  }

  public async updateAiConversationTitle(id: string, title: string) {
    this.sqlite.updateAiConversationTitle(id, title);
  }

  public async deleteAiConversation(id: string) {
    this.sqlite.deleteAiConversation(id);
  }

  public async addAiMessage(
    conversationId: string,
    role: 'user' | 'assistant',
    content: string,
    metadata?: Record<string, unknown>
  ) {
    return this.sqlite.addAiMessage(conversationId, role, content, metadata);
  }

  public async getAiMessages(conversationId: string) {
    return this.sqlite.getAiMessages(conversationId);
  }

  public async createCitizenResponseDraft(input: Parameters<ScipDatabase['createCitizenResponseDraft']>[0]) {
    return this.sqlite.createCitizenResponseDraft(input);
  }

  public async getCitizenResponseDraft(id: string) {
    return this.sqlite.getCitizenResponseDraft(id);
  }

  public async listCitizenResponseDrafts(reportId: string) {
    return this.sqlite.listCitizenResponseDrafts(reportId);
  }

  public async updateCitizenResponseDraft(
    id: string,
    updates: Parameters<ScipDatabase['updateCitizenResponseDraft']>[1]
  ) {
    this.sqlite.updateCitizenResponseDraft(id, updates);
  }

  public async createOfficialResponse(input: Parameters<ScipDatabase['createOfficialResponse']>[0]) {
    return this.sqlite.createOfficialResponse(input);
  }

  public async getOfficialResponse(id: string) {
    return this.sqlite.getOfficialResponse(id);
  }

  public async listOfficialResponses(reportId: string) {
    return this.sqlite.listOfficialResponses(reportId);
  }

  public async getVisibleOfficialResponse(reportId: string) {
    return this.sqlite.getVisibleOfficialResponse(reportId);
  }

  public async listAuditLogs(limit?: number) {
    return this.sqlite.listAuditLogs(limit);
  }

  public async insertAuditLog(log: Parameters<ScipDatabase['insertAuditLog']>[0]) {
    this.sqlite.insertAuditLog(log);
  }

  public async listDataSources() {
    return this.sqlite.listDataSources();
  }

  public async toggleDataSource(id: string, status: 'active' | 'paused') {
    this.sqlite.toggleDataSource(id, status);
  }

  public async getSystemSettings() {
    return this.sqlite.getSystemSettings();
  }

  public async updateSystemSettings(settings: Parameters<ScipDatabase['updateSystemSettings']>[0]) {
    this.sqlite.updateSystemSettings(settings);
  }

  public async updateSyncCheckpoint(
    deviceId: string,
    userId: string,
    now: string,
    mode?: 'push' | 'pull' | 'both'
  ) {
    this.sqlite.updateSyncCheckpoint(deviceId, userId, now, mode);
  }

  public async getSyncCheckpoint(deviceId: string) {
    return this.sqlite.getSyncCheckpoint(deviceId);
  }

  public async recordAndroidSyncActivity(syncedCount: number, now: string) {
    this.sqlite.recordAndroidSyncActivity(syncedCount, now);
  }

  public async lockUserForVerification(userId: string) {
    this.sqlite.lockUserForVerification(userId);
  }

  public async issueVerificationChallenge(record: OtpChallengeRecord, nowMs: number) {
    return this.sqlite.issueVerificationChallenge(record, nowMs);
  }

  public async invalidateVerificationChallenges(userId: string, channel: OtpChannel, consumedAt: string) {
    this.sqlite.invalidateVerificationChallenges(userId, channel, consumedAt);
  }

  public async getLatestVerificationChallenge(userId: string, channel: OtpChannel) {
    return this.sqlite.getLatestVerificationChallenge(userId, channel);
  }

  public async incrementVerificationAttempt(id: string, now: string) {
    return this.sqlite.incrementVerificationAttempt(id, now);
  }

  public async consumeVerificationChallenge(id: string, consumedAt: string, now: string) {
    return this.sqlite.consumeVerificationChallenge(id, consumedAt, now);
  }
}
