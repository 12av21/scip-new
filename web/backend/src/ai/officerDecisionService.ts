import crypto from 'node:crypto';
import type { ScipStore } from '../db/store.js';
import type { ScipIntelligenceService } from './intelligenceService.js';
import type { UserRole } from '../models/types.js';
import { PriorityAssessmentService } from './priorityAssessmentService.js';

export interface OfficerDecision {
  id: string;
  reportId: string;
  officerId: string;
  decisionType: 'accepted' | 'overridden';
  aiAssessmentId: string | null;
  aiRecommendedPriority: string | null;
  operationalPriority: 'P0' | 'P1' | 'P2' | 'P3';
  overrideReason: string | null;
  createdAt: string;
}

export class OfficerDecisionService {
  constructor(private readonly db: ScipStore, private readonly ai: ScipIntelligenceService) {}

  async acceptRecommendation(reportId: string, officerId: string): Promise<OfficerDecision> {
    return this.db.withTransaction(async () => {
      const report = await this.db.getReportById(reportId);
      if (!report) throw new Error('Report not found');

      const officer = await this.db.getUserById(officerId);
      if (!officer) throw new Error('Officer not found');

      const scoped = await this.ai.scopeReportsForActor(officer, [report]);
      if (scoped.length === 0) {
        throw new Error('Unauthorized: report outside jurisdiction');
      }

      const assessment = await new PriorityAssessmentService(this.db).getLatest(reportId);
      if (!assessment) throw new Error('No AI assessment available');

      const existing = await this.db.getLatestOfficerDecision(reportId);
      if (existing) {
        const existingDecision = mapRow(existing);
        if (
          existingDecision.decisionType === 'accepted' &&
          existingDecision.operationalPriority === assessment.priority
        ) {
          return existingDecision;
        }
        throw new Error('A decision already exists for this report');
      }

      const id = `OD-${Date.now()}-${crypto.randomInt(100, 999)}`;
      const now = new Date().toISOString();

      await this.db.saveOfficerDecision({
        id,
        reportId,
        officerId,
        decisionType: 'accepted',
        aiAssessmentId: assessment.id,
        aiRecommendedPriority: assessment.priority,
        operationalPriority: assessment.priority as 'P0' | 'P1' | 'P2' | 'P3',
        overrideReason: null,
      });
      const attribution = await this.db.getReportDepartmentAttribution(reportId);
      await this.db.recordLifecycleEvent({
        entityType: 'report',
        entityId: reportId,
        eventType: 'officer_decision',
        fromStatus: null,
        toStatus: report.status,
        departmentId: attribution?.departmentId ?? null,
        actorId: officerId,
        actorRole: officer.role,
        isHuman: true,
        eventAt: now,
        metadata: { decisionType: 'accepted', operationalPriority: assessment.priority },
      });

      await this.db.insertAuditLog({
        id: `AUD-${Date.now()}-${crypto.randomInt(100, 999)}`,
        action: 'DECISION_ACCEPTED',
        module: 'officer_decisions',
        recordId: reportId,
        userId: officerId,
        userEmail: officer.email,
        userRole: officer.role as UserRole,
        details: `Officer accepted AI recommendation: priority=${assessment.priority}`,
        timestamp: now,
      });

      const row = await this.db.getLatestOfficerDecision(reportId);
      return mapRow(row!);
    });
  }

  async overridePriority(
    reportId: string,
    officerId: string,
    priority: 'P0' | 'P1' | 'P2' | 'P3',
    reason: string
  ): Promise<OfficerDecision> {
    if (!reason.trim()) throw new Error('Override reason is required');

    return this.db.withTransaction(async () => {
      const report = await this.db.getReportById(reportId);
      if (!report) throw new Error('Report not found');

      const officer = await this.db.getUserById(officerId);
      if (!officer) throw new Error('Officer not found');

      const scoped = await this.ai.scopeReportsForActor(officer, [report]);
      if (scoped.length === 0) {
        throw new Error('Unauthorized: report outside jurisdiction');
      }

      const assessment = await new PriorityAssessmentService(this.db).getLatest(reportId);

      const existing = await this.db.getLatestOfficerDecision(reportId);
      if (existing) {
        const existingDecision = mapRow(existing);
        if (
          existingDecision.decisionType === 'overridden' &&
          existingDecision.operationalPriority === priority &&
          existingDecision.overrideReason === reason.trim()
        ) {
          return existingDecision;
        }
        throw new Error('A decision already exists for this report');
      }

      const id = `OD-${Date.now()}-${crypto.randomInt(100, 999)}`;
      const now = new Date().toISOString();

      await this.db.saveOfficerDecision({
        id,
        reportId,
        officerId,
        decisionType: 'overridden',
        aiAssessmentId: assessment?.id ?? null,
        aiRecommendedPriority: assessment?.priority ?? null,
        operationalPriority: priority,
        overrideReason: reason.trim(),
      });
      const attribution = await this.db.getReportDepartmentAttribution(reportId);
      await this.db.recordLifecycleEvent({
        entityType: 'report',
        entityId: reportId,
        eventType: 'officer_decision',
        fromStatus: null,
        toStatus: report.status,
        departmentId: attribution?.departmentId ?? null,
        actorId: officerId,
        actorRole: officer.role,
        isHuman: true,
        eventAt: now,
        metadata: { decisionType: 'overridden', operationalPriority: priority },
      });

      await this.db.insertAuditLog({
        id: `AUD-${Date.now()}-${crypto.randomInt(100, 999)}`,
        action: 'DECISION_OVERRIDDEN',
        module: 'officer_decisions',
        recordId: reportId,
        userId: officerId,
        userEmail: officer.email,
        userRole: officer.role as UserRole,
        details: `Officer overrode priority: ${priority}, reason: ${reason.trim()}`,
        timestamp: now,
      });

      const row = await this.db.getLatestOfficerDecision(reportId);
      return mapRow(row!);
    });
  }

  async getCurrentDecision(reportId: string, officerId: string): Promise<OfficerDecision | null> {
    const [report, officer] = await Promise.all([
      this.db.getReportById(reportId),
      this.db.getUserById(officerId),
    ]);
    if (!report || !officer) return null;

    const scoped = await this.ai.scopeReportsForActor(officer, [report]);
    if (scoped.length === 0) return null;

    const row = await this.db.getLatestOfficerDecision(reportId);
    if (!row) return null;
    return mapRow(row);
  }

  async getDecisionHistory(reportId: string, officerId: string): Promise<OfficerDecision[]> {
    const [report, officer] = await Promise.all([
      this.db.getReportById(reportId),
      this.db.getUserById(officerId),
    ]);
    if (!report || !officer) return [];

    const scoped = await this.ai.scopeReportsForActor(officer, [report]);
    if (scoped.length === 0) return [];

    const rows = await this.db.listOfficerDecisions(reportId);
    return (rows ?? []).map(mapRow);
  }
}

function mapRow(row: Record<string, unknown>): OfficerDecision {
  return {
    id: String(row.id),
    reportId: String(row.report_id),
    officerId: String(row.officer_id),
    decisionType: row.decision_type === 'overridden' ? 'overridden' : 'accepted',
    aiAssessmentId: row.ai_assessment_id ? String(row.ai_assessment_id) : null,
    aiRecommendedPriority: row.ai_recommended_priority ? String(row.ai_recommended_priority) : null,
    operationalPriority: String(row.operational_priority) as 'P0' | 'P1' | 'P2' | 'P3',
    overrideReason: row.override_reason ? String(row.override_reason) : null,
    createdAt: String(row.created_at),
  };
}
