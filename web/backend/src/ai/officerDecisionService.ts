import crypto from 'node:crypto';
import type { ScipDatabase } from '../db/database.js';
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
  constructor(private readonly db: ScipDatabase, private readonly ai: ScipIntelligenceService) {}

  acceptRecommendation(reportId: string, officerId: string): OfficerDecision {
    return this.db.withTransaction(() => {
      const report = this.db.getReportById(reportId);
      if (!report) throw new Error('Report not found');

      const officer = this.db.getUserById(officerId);
      if (!officer) throw new Error('Officer not found');

      const scoped = this.ai.scopeReportsForActor(officer, [report]);
      if (scoped.length === 0) {
        throw new Error('Unauthorized: report outside jurisdiction');
      }

      const assessment = new PriorityAssessmentService(this.db).getLatest(reportId);
      if (!assessment) throw new Error('No AI assessment available');

      const existing = this.db.getLatestOfficerDecision(reportId);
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

      this.db.saveOfficerDecision({
        id,
        reportId,
        officerId,
        decisionType: 'accepted',
        aiAssessmentId: assessment.id,
        aiRecommendedPriority: assessment.priority,
        operationalPriority: assessment.priority as 'P0' | 'P1' | 'P2' | 'P3',
        overrideReason: null,
      });
      this.db.recordLifecycleEvent({
        entityType: 'report',
        entityId: reportId,
        eventType: 'officer_decision',
        fromStatus: null,
        toStatus: report.status,
        departmentId: this.db.getReportDepartmentAttribution(reportId)?.departmentId ?? null,
        actorId: officerId,
        actorRole: officer.role,
        isHuman: true,
        eventAt: now,
        metadata: { decisionType: 'accepted', operationalPriority: assessment.priority },
      });

      this.db.insertAuditLog({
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

      const row = this.db.getLatestOfficerDecision(reportId);
      return mapRow(row!);
    });
  }

  overridePriority(
    reportId: string,
    officerId: string,
    priority: 'P0' | 'P1' | 'P2' | 'P3',
    reason: string
  ): OfficerDecision {
    if (!reason.trim()) throw new Error('Override reason is required');

    return this.db.withTransaction(() => {
      const report = this.db.getReportById(reportId);
      if (!report) throw new Error('Report not found');

      const officer = this.db.getUserById(officerId);
      if (!officer) throw new Error('Officer not found');

      const scoped = this.ai.scopeReportsForActor(officer, [report]);
      if (scoped.length === 0) {
        throw new Error('Unauthorized: report outside jurisdiction');
      }

      const assessment = new PriorityAssessmentService(this.db).getLatest(reportId);

      const existing = this.db.getLatestOfficerDecision(reportId);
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

      this.db.saveOfficerDecision({
        id,
        reportId,
        officerId,
        decisionType: 'overridden',
        aiAssessmentId: assessment?.id ?? null,
        aiRecommendedPriority: assessment?.priority ?? null,
        operationalPriority: priority,
        overrideReason: reason.trim(),
      });
      this.db.recordLifecycleEvent({
        entityType: 'report',
        entityId: reportId,
        eventType: 'officer_decision',
        fromStatus: null,
        toStatus: report.status,
        departmentId: this.db.getReportDepartmentAttribution(reportId)?.departmentId ?? null,
        actorId: officerId,
        actorRole: officer.role,
        isHuman: true,
        eventAt: now,
        metadata: { decisionType: 'overridden', operationalPriority: priority },
      });

      this.db.insertAuditLog({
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

      const row = this.db.getLatestOfficerDecision(reportId);
      return mapRow(row!);
    });
  }

  getCurrentDecision(reportId: string, officerId: string): OfficerDecision | null {
    const report = this.db.getReportById(reportId);
    if (!report) return null;

    const officer = this.db.getUserById(officerId);
    if (!officer) return null;

    const scoped = this.ai.scopeReportsForActor(officer, [report]);
    if (scoped.length === 0) return null;

    const row = this.db.getLatestOfficerDecision(reportId);
    if (!row) return null;
    return mapRow(row);
  }

  getDecisionHistory(reportId: string, officerId: string): OfficerDecision[] {
    const report = this.db.getReportById(reportId);
    if (!report) return [];

    const officer = this.db.getUserById(officerId);
    if (!officer) return [];

    const scoped = this.ai.scopeReportsForActor(officer, [report]);
    if (scoped.length === 0) return [];

    return (this.db.listOfficerDecisions(reportId) ?? []).map(mapRow);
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
