import crypto from 'node:crypto';
import type { ScipStore } from '../db/store.js';
import { assessPriority, type PriorityAssessmentResult } from './priorityEngine.js';

export interface PriorityAssessmentRecord {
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
  createdAt: string;
}

export class PriorityAssessmentService {
  constructor(private readonly db: ScipStore) {}

  async assessReport(reportId: string): Promise<PriorityAssessmentRecord> {
    const report = await this.db.getReportById(reportId);
    if (!report) throw new Error('Report not found');

    const severity =
      report.urgency === 'critical'
        ? 'critical'
        : report.urgency === 'high'
          ? 'high'
          : report.urgency === 'medium'
            ? 'medium'
            : 'low';
    const locationVerified =
      report.dataIntegrityStatus === 'verified' &&
      report.locationSource !== 'unverified' &&
      Number.isFinite(report.latitude) &&
      Number.isFinite(report.longitude) &&
      report.latitude >= -90 &&
      report.latitude <= 90 &&
      report.longitude >= -180 &&
      report.longitude <= 180;
    const result: PriorityAssessmentResult = assessPriority({
      text: `${report.title} ${report.description}`,
      category: report.category,
      severity: severity as 'low' | 'medium' | 'high' | 'critical',
      locationVerified,
      evidenceQuality: Array.isArray(report.images) && report.images.length > 0 ? 0.8 : 0.4,
      corroborationCount: 1,
      historicalRecurrence: 0,
      publicSafetyImpact: report.urgency === 'critical' ? 0.9 : report.urgency === 'high' ? 0.7 : 0.3,
    });
    const evidence = [
      `Citizen-declared urgency: ${report.urgency}.`,
      `Recorded category: ${report.category}.`,
      report.images.length > 0
        ? `${report.images.length} image attachment(s) submitted; image contents were not independently verified.`
        : 'No image attachments were submitted.',
      locationVerified
        ? `Usable coordinates are recorded from the declared ${report.locationSource} source; location is not independently authenticated.`
        : 'Location coordinates are missing, invalid, or marked unverified; confirm the location before dispatch.',
    ];
    if (!report.description.trim()) evidence.push('No report description was supplied.');

    const recommendedAction =
      report.urgency === 'critical' || report.urgency === 'high'
        ? 'Prioritize human review of the reported urgency; verify the hazard and location before dispatch.'
        : !locationVerified || report.images.length === 0
          ? 'Review the report and request a safe-to-share photo or location clarification if it would help triage.'
          : 'Review the submitted evidence and assign through the normal department workflow.';
    const explanation = [
      ...result.reasoning,
      'Assessment confidence is rule-based and is not statistically calibrated.',
      ...evidence,
    ].join(' ');

    const id = `PA-${Date.now()}-${crypto.randomInt(100, 999)}`;
    await this.db.savePriorityAssessment({
      id,
      reportId,
      priority: result.priority,
      severity,
      urgency: report.urgency,
      confidence: result.confidence,
      factors: result.factors,
      evidence,
      explanation,
      recommendedAction,
      assessmentVersion: '1.0.0',
      processingStatus: 'completed',
      reviewStatus: 'pending',
    });

    const saved = await this.db.getLatestPriorityAssessment(reportId);
    return {
      id,
      reportId,
      priority: String(saved?.priority ?? result.priority),
      severity: String(saved?.severity ?? severity),
      urgency: String(saved?.urgency ?? report.urgency),
      confidence: Number(saved?.confidence ?? result.confidence),
      factors: JSON.parse(String(saved?.factors_json ?? '{}')) as Record<string, number>,
      evidence: JSON.parse(String(saved?.evidence_json ?? '[]')) as unknown[],
      explanation: String(saved?.explanation ?? explanation),
      recommendedAction: String(saved?.recommended_action ?? recommendedAction),
      assessmentVersion: String(saved?.assessment_version ?? '1.0.0'),
      processingStatus: String(saved?.processing_status ?? 'completed'),
      reviewStatus: String(saved?.review_status ?? 'pending'),
      createdAt: String(saved?.created_at ?? new Date().toISOString()),
    };
  }

  async getLatest(reportId: string): Promise<PriorityAssessmentRecord | null> {
    const row = await this.db.getLatestPriorityAssessment(reportId);
    if (!row) return null;
    return {
      id: String(row.id),
      reportId: String(row.report_id),
      priority: String(row.priority),
      severity: String(row.severity),
      urgency: String(row.urgency),
      confidence: Number(row.confidence),
      factors: JSON.parse(String(row.factors_json)) as Record<string, number>,
      evidence: JSON.parse(String(row.evidence_json)) as unknown[],
      explanation: String(row.explanation),
      recommendedAction: String(row.recommended_action),
      assessmentVersion: String(row.assessment_version),
      processingStatus: String(row.processing_status),
      reviewStatus: String(row.review_status),
      createdAt: String(row.created_at),
    };
  }

  async getHistory(reportId: string): Promise<PriorityAssessmentRecord[]> {
    const rows = await this.db.listPriorityAssessments(reportId);
    return rows.map((row) => ({
      id: String(row.id),
      reportId: String(row.report_id),
      priority: String(row.priority),
      severity: String(row.severity),
      urgency: String(row.urgency),
      confidence: Number(row.confidence),
      factors: JSON.parse(String(row.factors_json)) as Record<string, number>,
      evidence: JSON.parse(String(row.evidence_json)) as unknown[],
      explanation: String(row.explanation),
      recommendedAction: String(row.recommended_action),
      assessmentVersion: String(row.assessment_version),
      processingStatus: String(row.processing_status),
      reviewStatus: String(row.review_status),
      createdAt: String(row.created_at),
    }));
  }
}
