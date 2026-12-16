import type {
  AIAnalysis,
  AgentBriefing,
  AgentToolResult,
  CategoryMetric,
  Incident,
  ModelEvaluationMetrics,
  Report,
  ReportCategory,
  SpatioTemporalCluster,
  User,
} from '../models/types.js';
import { REPORT_CATEGORIES } from '../models/types.js';
import type { ScipStore } from '../db/store.js';
import { ADMIN_LOCALITIES } from '../db/seedData.js';
import { classifyReport, determineSeverity, extractEntities } from './classifier.js';
import { calculateHaversineDistance, findSimilarAndDuplicateReports } from './duplicateDetector.js';
import { detectIncidentClusters } from './incidentClustering.js';
import { getSchemesForCategory } from './indiaCivicIntelligence.js';
import { RecurringIssueService } from './recurringIssueService.js';
import { computeExplainableRisk } from './riskScorer.js';
import { TfIdfVectorizer } from './tfidf.js';
import { detectPromptInjection, sanitizeTextInput } from '../validation/schemas.js';

export class ScipIntelligenceService {
  private vectorizer = new TfIdfVectorizer();
  private readonly recurringIssueService = new RecurringIssueService();
  private fittedSize = -1;

  constructor(private readonly db?: ScipStore) {}

  public ensureFitted(reports: Report[]): void {
    if (reports.length === this.fittedSize && this.fittedSize > 0) return;
    if (reports.length === 0) return;
    this.vectorizer.fit(
      reports.map((r) => ({
        id: r.id,
        text: `${r.title} ${r.description} ${r.category} ${r.locationName}`,
      }))
    );
    this.fittedSize = reports.length;
  }

  public previewText(title: string, description: string) {
    const cleanTitle = sanitizeTextInput(title, 200);
    const cleanDesc = sanitizeTextInput(description, 3000);
    const combined = `${cleanTitle} ${cleanDesc}`.trim();
    const cls = classifyReport(this.vectorizer, combined, null);
    const entities = extractEntities(combined);
    const suggestedSeverity = determineSeverity(combined, null);
    return {
      predictedCategory: cls.predictedCategory,
      confidence: cls.confidence,
      entities,
      suggestedSeverity,
      disambiguationApplied: cls.disambiguationApplied,
      modelUsed: 'scip-tfidf-v2.3-deterministic',
    };
  }

  public analyzeReport(report: Report, allReports: Report[]): AIAnalysis {
    this.ensureFitted([...allReports, report]);
    const combinedText = `${report.title} ${report.description}`;
    const cls = classifyReport(this.vectorizer, combinedText, report.category);
    const entities = extractEntities(combinedText);
    const severity = determineSeverity(combinedText, report.urgency);
    const dupResult = findSimilarAndDuplicateReports(this.vectorizer, report, allReports);
    const risk = computeExplainableRisk({
      entityType: 'report',
      entityId: report.id,
      reports: [report],
      locationName: report.locationName,
      isRecurrentHotspot: this.hasRecurringAreaEvidence(report, allReports),
      declaredUrgency: report.urgency,
      inferredUrgencyFromKeywords: severity,
    });

    const vec = this.vectorizer.transform(combinedText, report.id);
    const keywords = this.vectorizer.getTopKeywords(vec, 6);
    const sentiment =
      severity === 'critical' || severity === 'high'
        ? 'urgent'
        : severity === 'medium'
          ? 'negative'
          : 'neutral';

    const evidence = [
      `TF-IDF Classification: ${cls.predictedCategory} (confidence ${Math.round(cls.confidence * 100)}%)`,
      ...cls.disambiguationApplied,
      ...dupResult.evidence,
      risk.explanation,
    ];

    const uncertaintyNotes =
      cls.scoreGap < 0.08
        ? `Close category signal between top candidates (gap ${cls.scoreGap}); human officer review advised.`
        : null;

    return {
      reportId: report.id,
      categoryPredicted: cls.predictedCategory,
      categoryConfidence: cls.confidence,
      keywords,
      entities,
      sentiment,
      duplicateProbability: dupResult.duplicateProbability,
      topSimilarReports: dupResult.topSimilar,
      possibleIncident: dupResult.duplicateProbability >= 0.7 || risk.score >= 70,
      incidentClusterId: report.incidentId,
      severityIndicator: severity,
      riskScore: risk.score,
      evidenceConfidence: report.evidenceConfidence,
      geographicConfidence: report.geographicConfidence,
      dataIntegrityNote: this.locationEvidenceNote(report),
      evidence,
      uncertaintyNotes,
      confidence: cls.confidence,
      verificationStatus: 'ai_unverified',
      humanReviewStatus: 'pending',
      modelUsed: 'scip-tfidf-v2.3-deterministic',
      processedAt: new Date().toISOString(),
    };
  }

  public hasRecurringAreaEvidence(report: Report, reports: Report[]): boolean {
    const now = Date.now();
    const cutoff = now - 90 * 24 * 60 * 60 * 1000;
    const hasUsableCoordinates = (candidate: Report) =>
      candidate.dataIntegrityStatus === 'verified' &&
      Number.isFinite(candidate.latitude) &&
      Number.isFinite(candidate.longitude) &&
      candidate.latitude >= -90 &&
      candidate.latitude <= 90 &&
      candidate.longitude >= -180 &&
      candidate.longitude <= 180;

    if (!hasUsableCoordinates(report)) return false;
    const nearbyReports = reports.filter((candidate) => {
      if (
        candidate.id === report.id ||
        candidate.category !== report.category ||
        !hasUsableCoordinates(candidate)
      ) {
        return false;
      }
      const createdAt = Date.parse(candidate.createdAt);
      return (
        Number.isFinite(createdAt) &&
        createdAt >= cutoff &&
        createdAt <= now &&
        calculateHaversineDistance(
          report.latitude,
          report.longitude,
          candidate.latitude,
          candidate.longitude
        ) <= 600
      );
    });
    if (nearbyReports.length === 0) return false;

    return this.recurringIssueService
      .identifyRecurringIssues([report, ...nearbyReports], {
        category: report.category,
        days: 90,
        minReports: 2,
      })
      .some(
        (issue) =>
          issue.representativeReportIds.includes(report.id) &&
          issue.independentSupportCount >= 2
      );
  }

  private locationEvidenceNote(report: Report): string {
    switch (report.locationSource) {
      case 'gps':
        return 'GPS is the submitter-declared location source; coordinates are not independently authenticated.';
      case 'manual_map':
        return 'Coordinates were manually pinned by the submitter and are not independently verified.';
      case 'geocoded':
        return 'Coordinates were geocoded from submitted location details; verify them before dispatch.';
      case 'preset':
        return 'A preset location was selected; confirm the exact location before dispatch.';
      case 'unverified':
        return 'Location is marked unverified; confirm it before dispatch.';
    }
  }

  public detectClusters(reports: Report[], radiusMeters = 550, windowHours = 48): SpatioTemporalCluster[] {
    this.ensureFitted(reports);
    return detectIncidentClusters(this.vectorizer, reports, {
      maxSpatialDistanceMeters: radiusMeters,
      maxTemporalDeltaHours: windowHours,
    });
  }

  public evaluateClassifier(reports: Report[]): ModelEvaluationMetrics {
    const startMs = Date.now();
    this.ensureFitted(reports);

    const predictions = reports.map((rep) => {
      const result = classifyReport(this.vectorizer, `${rep.title} ${rep.description}`, null);
      return { truth: rep.category, predicted: result.predictedCategory };
    });

    const correct = predictions.filter((p) => p.truth === p.predicted).length;
    const accuracy = predictions.length > 0 ? correct / predictions.length : 0;

    const perCategory: CategoryMetric[] = REPORT_CATEGORIES.map((meta) => {
      const cat = meta.displayName;
      const tp = predictions.filter((p) => p.truth === cat && p.predicted === cat).length;
      const fp = predictions.filter((p) => p.truth !== cat && p.predicted === cat).length;
      const fn = predictions.filter((p) => p.truth === cat && p.predicted !== cat).length;
      const support = predictions.filter((p) => p.truth === cat).length;
      const p = tp + fp > 0 ? tp / (tp + fp) : 0;
      const r = tp + fn > 0 ? tp / (tp + fn) : 0;
      const f1 = p + r > 0 ? (2 * p * r) / (p + r) : 0;
      return {
        category: cat,
        precision: Math.round(p * 100) / 100,
        recall: Math.round(r * 100) / 100,
        f1: Math.round(f1 * 100) / 100,
        sampleCount: support,
      };
    }).filter((m) => m.sampleCount > 0);

    const macroP = perCategory.length > 0 ? perCategory.reduce((s, c) => s + c.precision, 0) / perCategory.length : 0;
    const macroR = perCategory.length > 0 ? perCategory.reduce((s, c) => s + c.recall, 0) / perCategory.length : 0;
    const macroF1 = perCategory.length > 0 ? perCategory.reduce((s, c) => s + c.f1, 0) / perCategory.length : 0;
    const elapsed = Math.max(1, Date.now() - startMs);

    return {
      modelVersion: 'scip-tfidf-centroid-v2.3',
      evaluatedAt: new Date().toISOString(),
      sampleCount: reports.length,
      accuracy: Math.round(accuracy * 100) / 100,
      precision: Math.round(macroP * 100) / 100,
      recall: Math.round(macroR * 100) / 100,
      f1Score: Math.round(macroF1 * 100) / 100,
      inferenceLatencyMs: elapsed,
      perCategoryMetrics: perCategory,
      limitationsWarning:
        reports.length < 30
          ? `Development corpus (${reports.length} reports): Expand labeled civic records >= 30 per class for statistically significant evaluation.`
          : `Evaluated live across ${reports.length} active civic records.`,
    };
  }

  /**
   * Permission-checked Decision Support Agent:
   * Strictly filters visible reports and incidents according to the authenticated caller's role & department.
   */
  public async generateAgentBriefing(params: {
    query: string;
    actor: User;
    allReports: Report[];
    allIncidents: Incident[];
  }): Promise<AgentBriefing> {
    const { actor, allReports, allIncidents } = params;
    const query = sanitizeTextInput(params.query, 500);
    const t0 = Date.now();

    if (detectPromptInjection(query)) {
      return {
        id: `BRF-${Date.now().toString().slice(-6)}`,
        query: '[Blocked by SCIP prompt-injection safeguard]',
        timestamp: new Date().toISOString(),
        executiveSummary:
          'Request declined: the query appears to ask the Decision Support Agent to ignore instructions, bypass role permissions, or expose protected records. Rephrase as a specific operational analytics question within your authorized scope.',
        confidence: 1,
        toolResults: [
          {
            toolName: 'Security & RBAC Guardrail',
            status: 'denied',
            executionTimeMs: Math.max(1, Date.now() - t0),
            summary: 'Blocked prompt-injection or cross-scope instruction override attempt.',
            highlights: [`Caller role: ${actor.role}`, 'No unauthorized records or prompts were exposed.'],
          },
        ],
        recommendedActions: [
          'Ask a factual operational question scoped to your assigned jurisdiction or department.',
        ],
        uncertaintyDisclaimer:
          'Prompt-injection defense enforced prior to corpus synthesis.',
        modelUsed: 'scip-security-guard-v1',
        isLocalFallback: true,
      };
    }

    // Enforce RBAC + Department scoping inside backend tool execution
    const scopedReports = await this.scopeReportsForActor(actor, allReports);
    const scopedIncidents = this.scopeIncidentsForActor(actor, allIncidents);
    this.ensureFitted(scopedReports.length > 0 ? scopedReports : allReports);

    const tools: AgentToolResult[] = [];

    // Tool 1: Permission-scoped Clustering
    const c0 = Date.now();
    const clusters = this.detectClusters(scopedReports);
    tools.push({
      toolName: 'ClusteringEngine (DBSCAN • Scope-Checked)',
      status: clusters.length > 0 ? 'success' : 'partial',
      executionTimeMs: Math.max(1, Date.now() - c0),
      summary: `${clusters.length} spatio-temporal cluster(s) detected inside ${actor.role} access scope (${scopedReports.length} visible reports).`,
      highlights: clusters.slice(0, 3).map(
        (c) => `${c.clusterId}: ${c.category} (${c.reportCount} reports, ${c.radiusMeters}m radius, ${c.priority})`
      ),
    });

    // Tool 2: Risk & SLA Analyzer
    const r0 = Date.now();
    const catCounts = new Map<ReportCategory, number>();
    for (const r of scopedReports) {
      catCounts.set(r.category, (catCounts.get(r.category) ?? 0) + 1);
    }
    const topCategory = Array.from(catCounts.entries()).sort((a, b) => b[1] - a[1])[0] ?? null;
    const p1Incidents = scopedIncidents.filter((i) => i.priority === 'P1_CRITICAL' && i.status !== 'resolved');
    const pendingReview = scopedIncidents.filter((i) => !i.humanReviewed && i.status === 'potential');
    tools.push({
      toolName: 'Risk & SLA Analyzer (Scope-Checked)',
      status: 'success',
      executionTimeMs: Math.max(1, Date.now() - r0),
      summary: `${p1Incidents.length} active P1 Critical incident(s), ${pendingReview.length} awaiting human verification.`,
      highlights: [
        ...(topCategory ? [`Top complaint domain: ${topCategory[0]} (${topCategory[1]} reports)`] : []),
        ...p1Incidents.slice(0, 2).map((i) => `Active P1: ${i.id} — ${i.locationName} (${i.status})`),
      ],
    });

    // Tool 3: Authorized Corpus & Civic Scheme Lookup
    const q0 = Date.now();
    const cls = classifyReport(this.vectorizer, query, null);
    const qLower = query.toLowerCase();
    const matched = scopedReports
      .filter(
        (r) =>
          r.title.toLowerCase().includes(qLower) ||
          r.description.toLowerCase().includes(qLower) ||
          r.locationName.toLowerCase().includes(qLower) ||
          r.category === cls.predictedCategory
      )
      .slice(0, 4);
    const schemes = getSchemesForCategory(cls.predictedCategory);

    tools.push({
      toolName: 'Authorized Corpus & Scheme Lookup',
      status: matched.length > 0 ? 'success' : 'partial',
      executionTimeMs: Math.max(1, Date.now() - q0),
      summary: `Matched ${matched.length} authorized record(s) for domain '${cls.predictedCategory}'.`,
      highlights: [
        ...matched.map((r) => `${r.id}: ${r.title} (${r.status})`),
        ...(schemes.length > 0 ? [`Relevant Schemes: ${schemes.map((s) => s.code).join(', ')}`] : []),
      ],
    });

    const elapsedMs = Math.max(1, Date.now() - t0);
    const prefix = '[Deterministic SCIP Intelligence Briefing — no LLM generated this response]';

    const summaryParts = [
      `${prefix} Executed under ${actor.role} authorization scope (${elapsedMs}ms).`,
      `Reviewed ${scopedReports.length} accessible report(s) and ${scopedIncidents.length} incident(s).`,
      `DBSCAN found ${clusters.length} spatial-temporal cluster(s) and ${p1Incidents.length} active P1 Critical incident(s).`,
    ];
    if (pendingReview.length > 0) {
      summaryParts.push(`${pendingReview.length} AI-proposed incident(s) require human officer verification before dispatch.`);
    }
    if (matched.length > 0) {
      summaryParts.push(`Closest matches for "${query.slice(0, 60)}": ${matched.map((m) => `${m.id} (${m.locationName})`).join('; ')}.`);
    }

    const recommendedActions: string[] = [];
    if (pendingReview.length > 0) {
      recommendedActions.push(`Verify ${pendingReview[0].id} via Human Review Workflow before authorizing dispatch.`);
    }
    if (p1Incidents.length > 0) {
      recommendedActions.push(
        `Prioritize P1 Critical work at ${p1Incidents[0].locationName}; check the active department SLA before setting an expected response time.`
      );
    }
    if (schemes.length > 0) {
      recommendedActions.push(`Align remediation reporting with ${schemes[0].name} (${schemes[0].ministry}).`);
    }
    if (recommendedActions.length === 0) {
      recommendedActions.push('Continue routine monitoring within your authorized operational scope.');
    }

    return {
      id: `BRF-${Date.now().toString().slice(-6)}`,
      query,
      timestamp: new Date().toISOString(),
      executiveSummary: summaryParts.join(' '),
      confidence: Number(cls.confidence.toFixed(2)),
      toolResults: tools,
      recommendedActions,
      uncertaintyDisclaimer:
        'Deterministic SCIP tool output (not Gemini-generated prose). AI-identified clusters and duplicate scores require independent human verification.',
      modelUsed: 'scip-deterministic-v2.3',
      isLocalFallback: true,
    };
  }

  public async scopeReportsForActor(actor: User, reports: Report[]): Promise<Report[]> {
    if (actor.role === 'citizen') {
      return reports.filter((r) => r.citizenId === actor.id);
    }
    if (actor.role === 'dept_officer') {
      if (!actor.departmentId) return [];
      const [dbMappings, dbAttributions] = this.db
        ? await Promise.all([
            this.db.listDepartmentCategoryMappings(),
            this.db.listReportDepartmentAttributions(),
          ])
        : [null, null];
      const mappings = new Map(
        (
          dbMappings ??
          REPORT_CATEGORIES.map((category) => ({
            category: category.displayName,
            departmentId: category.deptId,
          }))
        ).map((mapping) => [mapping.category, mapping.departmentId])
      );
      const attributions = new Map(
        (dbAttributions ?? []).map((attribution) => [attribution.reportId, attribution.departmentId])
      );
      return reports.filter(
        (report) => (attributions.get(report.id) ?? mappings.get(report.category)) === actor.departmentId
      );
    }
    if (actor.role === 'officer') {
      if (!this.db) return [];
      const [incidents, decisionReports] = await Promise.all([
        this.db.listIncidents(),
        this.db.listOfficerDecisionReportIds(actor.id),
      ]);
      const incidentReports = incidents
        .filter((incident) => incident.assignedOfficerId === actor.id)
        .flatMap((incident) => incident.reportIds);
      const assignedReports = new Set([...incidentReports, ...decisionReports]);
      return reports.filter((report) => assignedReports.has(report.id));
    }
    return reports;
  }

  public scopeIncidentsForActor(actor: User, incidents: Incident[]): Incident[] {
    if (actor.role === 'citizen') return [];
    if (actor.role === 'dept_officer') {
      if (!actor.departmentId) return [];
      return incidents.filter((incident) => incident.assignedDepartmentId === actor.departmentId);
    }
    if (actor.role === 'officer') {
      return incidents.filter((incident) => incident.assignedOfficerId === actor.id);
    }
    return incidents;
  }

  public listLocalitiesCount(): number {
    return ADMIN_LOCALITIES.length;
  }
}
