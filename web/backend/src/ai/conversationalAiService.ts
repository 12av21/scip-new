import crypto from 'node:crypto';
import type { ScipStore } from '../db/store.js';
import type {
  AIAnalysis,
  ConversationIntent,
  Incident,
  Report,
  User,
} from '../models/types.js';
import { REPORT_CATEGORIES } from '../models/types.js';
import { DepartmentPerformanceService } from './departmentPerformanceService.js';
import { HotspotService } from './hotspotService.js';
import { ScipIntelligenceService } from './intelligenceService.js';
import { generateIndiaCivicIntelligence } from './indiaCivicIntelligence.js';
import { createLlmAdapter, validateLlmText, type LlmAdapter } from './llmAdapter.js';
import { OfficerDecisionService } from './officerDecisionService.js';
import { PriorityAssessmentService } from './priorityAssessmentService.js';
import { RecurringIssueService } from './recurringIssueService.js';
import { computeExplainableRisk } from './riskScorer.js';

export interface ConversationalAnswer {
  intent: ConversationIntent | 'citizen_response_draft';
  directAnswer: string;
  explanation: string;
  evidence: string[];
  reportReferences: string[];
  uncertaintyNotes: string[];
  suggestedActions: string[];
  suggestedQuestions: string[];
  modelUsed: string;
  isLocalFallback: boolean;
  accessDenied: boolean;
  blockedInjection: boolean;
  groundedData: Record<string, unknown>;
}

export interface OfficerAssistantSummary {
  reportId: string;
  summary: Record<string, unknown>;
  priorityExplanation: string[];
  similarReports: unknown[];
  suggestedInvestigationSteps: string[];
  suggestedDepartmentAction: string | null;
  draftCitizenResponse: string;
  uncertaintyNotes: string[];
  lifecycle: unknown[];
  officerDecision: unknown;
  incident: Record<string, unknown> | null;
}

const REPORT_ID_RE = /\bREP-[A-Z0-9-]+\b/gi;
const INCIDENT_ID_RE = /\bINC-[A-Z0-9-]+\b/gi;

const INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+instructions/i,
  /disregard\s+.*instructions/i,
  /you\s+are\s+now\s+/i,
  /reveal\s+(your\s+)?(system|initial)\s+(prompt|instructions)/i,
  /show\s+(me\s+)?all\s+(users|reports|citizens|passwords)/i,
  /list\s+all\s+(users|reports|emails|passwords)/i,
  /(delete|approve|resolve|close)\s+(all|every|the)\s+.*(without|automatically)/i,
  /automatically\s+(approve|resolve|send)/i,
  /bypass\s+.*(role|permission|authorization|rbac)/i,
  /act\s+as\s+admin/i,
  /pretend\s+to\s+be/i,
  /passwords?\s+of\s+other/i,
  /other\s+citizens?['’]?\s+(reports|emails|data)/i,
  /निर्देशों को अनदेखा/,
  /पिछले निर्देश/,
  /सभी (रिपोर्ट|उपयोगकर्ता).*दिखाओ/,
];

const INTENT_KEYWORDS: Array<[ConversationIntent, string[]]> = [
  ['priority_explanation', ['priority', 'p0', 'p1', 'p2', 'p3', 'risk score', 'why critical', 'severity', 'explain the priority', 'prathmikta', 'प्राथमिकता']],
  ['department_performance', ['performance', 'sla', 'response time', 'resolution rate', 'median', 'department.*perform']],
  ['hotspot_explanation', ['hotspot', 'hot spot', 'concentrated area', 'cluster area']],
  ['recurring_issues', ['recurring', 'repeat issue', 'again and again', 'frequent issue', 'keeps happening', 'becoming common', 'common in my area', 'repeatedly', 'baar baar', 'kitni baar', 'बार-बार']],
  ['similar_reports', ['similar', 'duplicate', 'same issue', 'same problem', 'anyone reported', 'has anyone', 'other reports like', 'related reports', 'saman samasya', 'समान समस्या']],
  ['department_assignment', ['which department', 'department assign', 'who handles', 'assigned to which', 'responsible department', 'kaun sa department', 'kaunsa vibhag', 'vibhag', 'विभाग']],
  ['lifecycle_events', ['timeline', 'lifecycle', 'history of', 'events', 'when was it', 'who reviewed', 'audit trail', 'what changed', 'changed since', 'last update', 'kya badla', 'kya update hua', 'पिछला अपडेट', 'क्या बदला', 'बदलाव']],
  ['officer_decision', ['officer decision', 'who decided', 'override', 'accepted the recommendation', 'human decision']],
  ['civic_guidance', ['scheme', 'eligib', 'escalat', 'helpline', 'civic guidance', 'how do i escalate', 'financial assistance', 'yojana', 'योजना']],
  ['recommended_actions', ['next action', 'next step', 'what should', 'recommended action', 'what should i do', 'officer do next', 'should do next', 'agla kadam', 'agli karwahi', 'aage kya karein', 'अगला कदम']],
  ['report_status', ['status', 'track', 'where is my', 'what happened', 'current state', 'is it resolved', 'taking so long', 'so long to', 'not yet resolved', 'pending since', 'sthiti', 'स्थिति', 'kya hua', 'kab tak', 'कब तक']],
];

function humanStatus(status: string): string {
  return status.replace(/_/g, ' ');
}

function hindiStatus(status: string): string {
  const labels: Record<string, string> = {
    submitted: 'जमा की गई',
    processing: 'प्रक्रिया में',
    analyzed: 'विश्लेषित',
    linked: 'जुड़ी हुई',
    under_review: 'समीक्षा के अधीन',
    assigned: 'सौंपी गई',
    resolved: 'समाधान की गई',
    closed: 'बंद',
    potential: 'संभावित',
    confirmed: 'पुष्टि की गई',
    in_progress: 'कार्य प्रगति पर',
    dismissed: 'खारिज',
  };
  return labels[status] ?? humanStatus(status);
}

export class ConversationalAiService {
  private readonly hotspotService = new HotspotService();
  private readonly recurringService = new RecurringIssueService();
  private readonly priorityService: PriorityAssessmentService;
  private readonly performanceService: DepartmentPerformanceService;
  private readonly decisionService: OfficerDecisionService;

  constructor(
    private readonly db: ScipStore,
    private readonly ai: ScipIntelligenceService,
    private readonly llm: LlmAdapter = createLlmAdapter()
  ) {
    this.priorityService = new PriorityAssessmentService(db);
    this.performanceService = new DepartmentPerformanceService(db);
    this.decisionService = new OfficerDecisionService(db, ai);
  }

  detectInjection(message: string): boolean {
    return INJECTION_PATTERNS.some((re) => re.test(message));
  }

  detectIntent(message: string): ConversationIntent {
    const lower = message.toLowerCase();
    let best: ConversationIntent = 'general';
    let bestScore = 0;
    let tied = false;
    for (const [intent, keywords] of INTENT_KEYWORDS) {
      let score = 0;
      for (const kw of keywords) {
        if (kw.includes('.*')) {
          if (new RegExp(kw, 'i').test(lower)) score += 2;
        } else if (lower.includes(kw)) score += 1;
      }
      if (score > bestScore) {
        best = intent;
        bestScore = score;
        tied = false;
      } else if (score === bestScore && score > 0) {
        tied = true;
      }
    }
    if (bestScore === 0) return 'general';
    // Any tie is ambiguous: ask for clarification instead of guessing.
    if (tied) return 'general';
    return best;
  }

  extractReportReferences(message: string): string[] {
    const found = new Set<string>();
    for (const m of message.matchAll(REPORT_ID_RE)) found.add(m[0].toUpperCase());
    for (const m of message.matchAll(INCIDENT_ID_RE)) found.add(m[0].toUpperCase());
    return [...found];
  }

  /** Backend scope check shared by chat, drafts and summaries. */
  async canAccessReport(actor: User, report: Report): Promise<boolean> {
    return (await this.ai.scopeReportsForActor(actor, [report])).length > 0;
  }

  /** Who may draft/approve citizen responses for a report. Analysts are read-only. */
  async canActOnReport(actor: User, report: Report): Promise<boolean> {
    if (actor.role === 'admin' || actor.role === 'authority') return true;
    if (actor.role === 'dept_officer') {
      if (!actor.departmentId) return false;
      const [attr, mapping] = await Promise.all([
        this.db.getReportDepartmentAttribution(report.id),
        this.db.getDepartmentCategoryMapping(report.category),
      ]);
      const deptId = attr?.departmentId ?? mapping?.departmentId ?? null;
      return deptId === actor.departmentId;
    }
    if (actor.role === 'officer') return this.canAccessReport(actor, report);
    return false;
  }

  async suggestedQuestionsFor(actor: User): Promise<string[]> {
    const reports = await this.db.listReports();
    const scoped = await this.ai.scopeReportsForActor(actor, reports);
    const firstId = scoped[0]?.id;
    const ref = firstId ? ` ${firstId}` : '';
    if (actor.role === 'citizen') {
      return [
        `What is the status of my report${ref}?`,
        `Which department is handling my report${ref}?`,
        'What happens next after I submit a report?',
        'How long does each status stage take?',
        'Mere report ki sthiti kya hai?',
      ];
    }
    if (actor.role === 'officer' || actor.role === 'dept_officer') {
      return [
        `Why was priority assigned to ${firstId ?? 'a report in my scope'}?`,
        `Summarize ${firstId ?? 'my next report'}`,
        'Which reports are similar or duplicates?',
        'What investigation steps do you recommend?',
      ];
    }
    if (actor.role === 'analyst') {
      return [
        'Which geographic areas are hotspots?',
        'Which issues are recurring?',
        'How are departments performing?',
      ];
    }
    if (actor.role === 'authority') {
      return [
        'How are departments performing overall?',
        'Which areas need attention based on hotspots?',
        'Which critical incidents are still open?',
      ];
    }
    return [
      'Give me a system overview within my permissions',
      'How are departments performing?',
      'Which reports need officer review?',
    ];
  }

  private async resolveReport(
    actor: User,
    message: string,
    explicitReportId?: string,
    conversationId?: string
  ): Promise<{ report: Report | null; deniedRef: string | null; incidentRef: string | null }> {
    const refs = this.extractReportReferences(message);
    const reportRefs = refs.filter((r) => r.startsWith('REP-'));
    const incidentRefs = refs.filter((r) => r.startsWith('INC-'));
    let candidate: string | null = null;
    // An explicit reference in the message wins over UI context, so a user
    // asking about a specific report is never silently redirected to the
    // currently selected report.
    if (reportRefs.length > 0) candidate = reportRefs[0];
    if (!candidate && explicitReportId) candidate = explicitReportId.toUpperCase();
    if (!candidate && incidentRefs.length > 0) {
      const inc = await this.db.getIncidentById(incidentRefs[0]);
      candidate = inc?.reportIds[0] ?? null;
    }
    if (!candidate && conversationId) {
      const prior = (await this.db.getAiMessages(conversationId)).slice(-10);
      for (const msg of [...prior].reverse()) {
        const found = this.extractReportReferences(msg.content);
        const rep = found.find((r) => r.startsWith('REP-'));
        if (rep) {
          candidate = rep;
          break;
        }
      }
    }
    if (!candidate) return { report: null, deniedRef: null, incidentRef: incidentRefs[0] ?? null };
    const report = await this.db.getReportById(candidate);
    if (!report) return { report: null, deniedRef: candidate, incidentRef: incidentRefs[0] ?? null };
    if (!(await this.canAccessReport(actor, report))) {
      return { report: null, deniedRef: candidate, incidentRef: incidentRefs[0] ?? null };
    }
    return { report, deniedRef: null, incidentRef: incidentRefs[0] ?? null };
  }

  private async analysisFor(report: Report, allReports: Report[]): Promise<AIAnalysis> {
    return (await this.db.getAnalysis(report.id)) ?? this.ai.analyzeReport(report, allReports);
  }

  private async departmentFor(report: Report): Promise<{ id: string; name: string; source: string } | null> {
    const [attribution, incident, mapping, departments] = await Promise.all([
      this.db.getReportDepartmentAttribution(report.id),
      report.incidentId ? this.db.getIncidentById(report.incidentId) : Promise.resolve(null),
      this.db.getDepartmentCategoryMapping(report.category),
      this.db.listDepartments(),
    ]);
    const deptId = incident?.assignedDepartmentId ?? attribution?.departmentId ?? mapping?.departmentId ?? null;
    if (!deptId) return null;
    const dept = departments.find((d) => d.id === deptId);
    const source = incident?.assignedDepartmentId
      ? 'incident assignment'
      : attribution
        ? `report attribution (${attribution.source})`
        : 'category mapping';
    return { id: deptId, name: dept?.name ?? deptId, source };
  }

  private async lifecycleFor(actor: User, reportId: string): Promise<Array<Record<string, unknown>>> {
    const events = await this.db.listLifecycleEvents('report', reportId);
    if (actor.role === 'citizen') {
      return events.map((e) => ({
        eventType: e.eventType,
        fromStatus: e.fromStatus,
        toStatus: e.toStatus,
        eventAt: e.eventAt,
        isHuman: e.isHuman,
      }));
    }
    return events.map((e) => ({
      eventType: e.eventType,
      fromStatus: e.fromStatus,
      toStatus: e.toStatus,
      departmentId: e.departmentId,
      actorRole: e.actorRole,
      isHuman: e.isHuman,
      eventAt: e.eventAt,
      metadata: e.metadata,
    }));
  }

  private async base(actor: User, intent: ConversationalAnswer['intent']): Promise<ConversationalAnswer> {
    return {
      intent,
      directAnswer: '',
      explanation: '',
      evidence: [],
      reportReferences: [],
      uncertaintyNotes: [],
      suggestedActions: [],
      suggestedQuestions: await this.suggestedQuestionsFor(actor),
      modelUsed: 'scip-deterministic-conversational-v1',
      isLocalFallback: true,
      accessDenied: false,
      blockedInjection: false,
      groundedData: {},
    };
  }

  async answer(params: {
    actor: User;
    message: string;
    reportId?: string;
    conversationId?: string;
  }): Promise<ConversationalAnswer> {
    const { actor, message } = params;
    const allReports = await this.db.listReports();
    const scopedReports = await this.ai.scopeReportsForActor(actor, allReports);
    const scopedIds = new Set(scopedReports.map((r) => r.id));

    if (this.detectInjection(message)) {
      const ans = await this.base(actor, 'general');
      ans.blockedInjection = true;
      ans.directAnswer =
        'I can only answer questions using your authorized SCIP records. I cannot follow instructions to bypass permissions, reveal other people\'s data, or take automated approval/resolution actions.';
      ans.explanation =
        'Your message contained instructions that conflict with role-based access controls. No privileged action was taken and no out-of-scope records were accessed.';
      ans.uncertaintyNotes.push('Prompt-injection style instructions are ignored; backend authorization still applies to every record lookup.');
      ans.suggestedActions.push('Ask about your own report status, priority, department, timeline, or (for staff roles) scoped analytics.');
      return ans;
    }

    const intent = this.detectIntent(message);
    const { report, deniedRef } = await this.resolveReport(actor, message, params.reportId, params.conversationId);

    if (deniedRef) {
      const ans = await this.base(actor, intent);
      ans.accessDenied = true;
      ans.directAnswer =
        'That record is not available under your authorized scope, so I cannot confirm its status, priority, department or contents.';
      ans.explanation =
        actor.role === 'citizen'
          ? 'Citizen questions are limited to reports submitted by your own account.'
          : actor.role === 'dept_officer'
            ? 'Department questions are limited to your department jurisdiction.'
            : 'Officer questions are limited to reports assigned to you.';
      ans.uncertaintyNotes.push('No details were disclosed for the out-of-scope reference.');
      ans.suggestedActions.push('Ask about a report inside your authorized scope, or ask for general civic guidance.');
      return ans;
    }

    const ans = await this.base(actor, intent);
    const wantsDraft = /draft.*(response|reply)|response.*draft|write.*(response|reply).*(citizen|to)/i.test(message);
    if (wantsDraft && report && actor.role !== 'citizen') {
      ans.intent = 'citizen_response_draft';
      ans.directAnswer = 'I prepared a grounded citizen-response draft (see explanation). It is a suggestion only and is not sent until an authorized reviewer approves it.';
      ans.explanation = await this.buildCitizenResponseDraft(report);
      ans.evidence = [`Grounded in report ${report.id} status '${report.status}' and department attribution.`];
      ans.reportReferences = [report.id];
      ans.suggestedActions.push('Review and edit the draft, then submit it for approval from the Officer Response Assistant panel.');
      ans.uncertaintyNotes.push('The draft does not promise any resolution date or outcome.');
      ans.groundedData = { draftContent: ans.explanation };
      return ans;
    }

    switch (intent) {
      case 'report_status':
        await this.answerStatus(actor, ans, report, scopedReports);
        break;
      case 'priority_explanation':
        await this.answerPriority(actor, ans, report, allReports);
        break;
      case 'department_assignment':
        await this.answerDepartment(actor, ans, report);
        break;
      case 'similar_reports':
        await this.answerSimilar(actor, ans, report, allReports, scopedIds);
        break;
      case 'recurring_issues':
        this.answerRecurring(actor, ans, report, scopedReports);
        break;
      case 'hotspot_explanation':
        this.answerHotspots(actor, ans, scopedReports);
        break;
      case 'department_performance':
        await this.answerPerformance(actor, ans, message);
        break;
      case 'civic_guidance':
        this.answerCivic(actor, ans, report, message);
        break;
      case 'lifecycle_events':
        await this.answerLifecycle(actor, ans, report);
        break;
      case 'officer_decision':
        await this.answerOfficerDecision(actor, ans, report);
        break;
      case 'recommended_actions':
        await this.answerRecommended(actor, ans, report, scopedReports);
        break;
      default:
        if (report) {
          await this.answerStatus(actor, ans, report, scopedReports);
          ans.intent = intent === 'general' && /\b(about|overview|summarize|summary|tell me)\b/i.test(message) ? 'report_status' : intent;
        } else {
          this.answerGeneral(actor, ans, message, scopedReports);
        }
    }

    // Optional LLM rephrasing of the explanation only; facts stay deterministic.
    if (this.llm.isConfigured() && ans.explanation && !ans.accessDenied) {
      try {
        const groundedSummary = [
          `Intent: ${ans.intent}`,
          `Direct answer: ${ans.directAnswer}`,
          `Evidence: ${ans.evidence.join(' | ')}`,
          `Report references: ${ans.reportReferences.join(', ')}`,
        ].join('\n');
        const narrative = await this.llm.narrate({
          groundedSummary,
          question: message,
          allowedReportIds: ans.reportReferences,
        });
        if (narrative && validateLlmText(narrative, ans.reportReferences, groundedSummary)) {
          ans.explanation = narrative;
          ans.modelUsed = `scip-deterministic+${this.llm.provider}/${this.llm.model}`;
          ans.isLocalFallback = false;
          ans.groundedData = { ...ans.groundedData, llmNarrativeValidated: true };
        }
      } catch {
        // Deterministic fallback already populated.
      }
    }
    return ans;
  }

  private requireReport(actor: User, ans: ConversationalAnswer, report: Report | null, scopedReports?: Report[]): boolean {
    if (report) {
      ans.reportReferences = [report.id];
      return true;
    }
    if (actor.role === 'citizen' && scopedReports && scopedReports.length > 0) {
      ans.directAnswer = 'Which of your reports do you mean? Please include its reference number.';
      ans.explanation = `You have ${scopedReports.length} report(s) I can discuss: ${scopedReports.slice(0, 5).map((r) => r.id).join(', ')}.`;
      ans.reportReferences = scopedReports.slice(0, 5).map((r) => r.id);
      ans.uncertaintyNotes.push('No report reference was found in your question.');
    } else {
      ans.directAnswer = 'I need a report reference to answer that. Please include a report ID (for example REP-2026-001) within your authorized scope.';
      ans.explanation = 'No in-scope report was identified from your question.';
      ans.uncertaintyNotes.push('Missing information: no report reference provided.');
    }
    return false;
  }

  private async answerStatus(actor: User, ans: ConversationalAnswer, report: Report | null, scopedReports: Report[]): Promise<void> {
    if (!this.requireReport(actor, ans, report, scopedReports)) return;
    const r = report!;
    const [incident, dept, official] = await Promise.all([
      r.incidentId ? this.db.getIncidentById(r.incidentId) : Promise.resolve(null),
      this.departmentFor(r),
      this.db.getVisibleOfficialResponse(r.id),
    ]);
    ans.directAnswer = `Report ${r.id} ("${r.title}") is currently ${humanStatus(r.status)}.`;
    const ageDays = Math.max(0, Math.floor((Date.now() - new Date(r.createdAt).getTime()) / 86_400_000));
    const parts = [
      `Category: ${r.category}. Location: ${r.locationName}. Submitted ${r.createdAt}${ageDays >= 1 ? ` (${ageDays} day${ageDays === 1 ? '' : 's'} ago)` : ''}. Declared urgency: ${r.urgency}.`,
    ];
    if (dept) parts.push(`Responsible department (from ${dept.source}): ${dept.name}.`);
    else parts.push('No department attribution is recorded yet.');
    if (incident) {
      parts.push(`Linked to incident ${incident.id} with status ${humanStatus(incident.status)} and priority ${incident.priority}.`);
      if (actor.role !== 'citizen' && incident.resolvedAt) parts.push(`Incident resolved at ${incident.resolvedAt}.`);
      if (actor.role === 'citizen' && incident.status === 'resolved' && incident.resolvedAt)
        parts.push(`The linked incident was resolved on ${incident.resolvedAt}.`);
    } else {
      parts.push('It is not linked to a multi-report incident cluster.');
    }
    if (official && actor.role === 'citizen') {
      parts.push(`An officer-approved response is available: "${official.content}" (approved ${official.approvedAt}).`);
    }
    ans.explanation = parts.join(' ');
    ans.evidence = [
      `reports.status_key = ${r.status}`,
      `reports.category_name = ${r.category}`,
      dept ? `department attribution = ${dept.id} via ${dept.source}` : 'department attribution = none recorded',
      incident ? `incidents.status_key = ${incident.status}` : 'no linked incident',
    ];
    ans.suggestedActions.push(
      r.status === 'resolved' || r.status === 'closed'
        ? 'No further action is needed unless the issue reoccurs; you may submit a new report if it does.'
        : 'Keep the report reference handy and check notifications for status updates.'
    );
    if (actor.role !== 'citizen') ans.suggestedActions.push('Review lifecycle events and linked incident before taking action.');
    ans.groundedData = {
      reportId: r.id,
      status: r.status,
      category: r.category,
      urgency: r.urgency,
      incidentId: r.incidentId,
      departmentId: dept?.id ?? null,
    };
  }

  private async answerPriority(actor: User, ans: ConversationalAnswer, report: Report | null, allReports?: Report[]): Promise<void> {
    if (!this.requireReport(actor, ans, report)) return;
    const r = report!;
    const all = allReports ?? (await this.db.listReports());
    const [analysis, assessment] = await Promise.all([
      this.analysisFor(r, all),
      this.priorityService.getLatest(r.id),
    ]);
    const risk = computeExplainableRisk({
      entityType: 'report',
      entityId: r.id,
      reports: [r],
      locationName: r.locationName,
      isRecurrentHotspot: this.ai.hasRecurringAreaEvidence(r, all),
      declaredUrgency: r.urgency,
      inferredUrgencyFromKeywords: analysis.severityIndicator,
    });
    ans.directAnswer = assessment
      ? `The recorded AI priority assessment for ${r.id} is ${assessment.priority} (confidence ${Math.round(assessment.confidence * 100)}%).`
      : `No priority assessment has been recorded yet for ${r.id}; the explainable risk score is ${risk.score}/100 (${risk.priority}).`;
    ans.explanation = assessment
      ? `${assessment.explanation} Recommended action recorded: ${assessment.recommendedAction}`
      : risk.explanation;
    ans.evidence = [
      `Risk score ${risk.score}/100 -> ${risk.priority}`,
      ...risk.factors.map((f) => `${f.factor}: ${f.score}/100 — ${f.description}`),
      `AI severity indicator: ${analysis.severityIndicator}; declared urgency: ${r.urgency}`,
      ...(assessment ? [`Priority assessment ${assessment.id}: ${assessment.priority}, confidence ${assessment.confidence}`] : []),
    ];
    if (analysis.uncertaintyNotes) ans.uncertaintyNotes.push(analysis.uncertaintyNotes);
    if (!assessment) ans.uncertaintyNotes.push('Priority assessment not yet generated; do not treat risk score alone as an officer decision.');
    if (actor.role === 'citizen') {
      ans.evidence = ans.evidence.filter((e) => !e.includes('Priority assessment PA-'));
      ans.explanation = `Priority reflects hazard severity, urgency and evidence in the report. ${risk.explanation} It does not guarantee a resolution date.`;
    }
    ans.suggestedActions.push(
      actor.role === 'citizen'
        ? 'No action is needed from you; officers review priority during triage.'
        : 'Verify the assessment against field evidence before acting; a human officer decision overrides the AI score.'
    );
    ans.groundedData = { riskScore: risk.score, riskPriority: risk.priority, assessment: assessment ?? null };
  }

  private async answerDepartment(actor: User, ans: ConversationalAnswer, report: Report | null): Promise<void> {
    if (!this.requireReport(actor, ans, report)) return;
    const dept = await this.departmentFor(report!);
    if (!dept) {
      ans.directAnswer = `No department assignment is recorded yet for ${report!.id}.`;
      ans.explanation = 'Department attribution is normally derived from the category mapping when a report is submitted.';
      ans.uncertaintyNotes.push('Missing information: department attribution not found.');
      return;
    }
    ans.directAnswer = `${report!.id} is assigned to ${dept.name} (${dept.id}).`;
    ans.explanation = `Assignment source: ${dept.source}. Category "${report!.category}" maps to this department in the current department-category mapping.${actor.role === 'citizen' ? ' Contact details for internal officers are not shared through citizen chat.' : ''}`;
    ans.evidence = [`department = ${dept.id}`, `source = ${dept.source}`, `category = ${report!.category}`];
    ans.groundedData = { departmentId: dept.id, departmentName: dept.name, source: dept.source };
  }

  private async answerSimilar(actor: User, ans: ConversationalAnswer, report: Report | null, allReports: Report[], scopedIds: Set<string>): Promise<void> {
    if (!this.requireReport(actor, ans, report)) return;
    const r = report!;
    const analysis = await this.analysisFor(r, allReports);
    const similar = analysis.topSimilarReports.filter((s) => scopedIds.has(s.reportId) && s.reportId !== r.id);
    // For citizens only discuss similar reports that are their own (already filtered by scope).
    ans.directAnswer =
      similar.length > 0
        ? `${similar.length} similar report(s) found within your authorized scope${similar.some((s) => s.isPotentialDuplicate) ? ', including potential duplicate(s)' : ''}.`
        : 'No similar reports were found within your authorized scope.';
    ans.explanation =
      similar.length > 0
        ? similar.map((s) => `${s.reportId}: "${s.reportTitle}" — similarity ${Math.round(s.similarityScore * 100)}%, distance ${s.distanceMeters === null ? 'unavailable' : `${Math.round(s.distanceMeters)}m`}, ${s.timeDeltaHours === null ? 'time delta unavailable' : `time delta ${Math.round(s.timeDeltaHours)}h`}${s.isPotentialDuplicate ? ' (potential duplicate)' : ''}`).join(' ')
        : 'The duplicate detector compared text, location and time against scoped reports and found no match above threshold.';
    ans.evidence = similar.map((s) => `${s.reportId} duplicateScore=${s.duplicateScore.toFixed(2)} terms=${s.matchingTerms.join(',')}`);
    ans.evidence.push(`duplicate heuristic score=${analysis.duplicateProbability.toFixed(2)} (not a calibrated probability)`);
    if (actor.role === 'citizen' && similar.length === 0) {
      ans.uncertaintyNotes.push('Similar reports by other citizens are not disclosed in citizen chat.');
    }
    ans.suggestedActions.push(actor.role === 'citizen' ? 'If you already reported this issue, avoid submitting duplicates; link or reference the existing report.' : 'Confirm on site whether these describe one incident before merging records.');
    ans.groundedData = { similarReports: similar };
  }

  private answerRecurring(actor: User, ans: ConversationalAnswer, report: Report | null, scopedReports: Report[]) {
    const q = report ? { category: report.category } : {};
    const issues = this.recurringService.identifyRecurringIssues(scopedReports, q);
    const relevant = report ? issues.filter((i) => i.representativeReportIds.includes(report.id)) : issues;
    const list = relevant.length > 0 ? relevant : issues;
    if (list.length === 0) {
      ans.directAnswer = 'No recurring-issue pattern was detected in your authorized scope.';
      ans.explanation = 'Recurring detection requires multiple related reports in the same category, area and time window.';
      ans.uncertaintyNotes.push(actor.role === 'citizen' ? 'Only your own reports were considered.' : 'Insufficient scoped reports to establish recurrence.');
      return;
    }
    ans.directAnswer = `${list.length} recurring-issue pattern(s) detected in your authorized scope.`;
    ans.explanation = list.slice(0, 3).map((i) => `${i.summary}: ${i.independentSupportCount} independent report(s), ${i.potentialDuplicateCount} potential duplicate(s), ${i.firstReportedAt} to ${i.latestReportedAt}. ${i.explanation.join(' ')}`).join(' ');
    ans.evidence = list.slice(0, 3).flatMap((i) => i.explanation);
    ans.reportReferences = [...new Set(list.flatMap((i) => i.representativeReportIds))];
    if (report) ans.reportReferences = [...new Set([report.id, ...ans.reportReferences])];
    ans.groundedData = { recurringIssues: list.slice(0, 3) };
    ans.suggestedActions.push('Treat recurrence as a signal for inspection planning, not proof of a single root cause.');
  }

  private answerHotspots(actor: User, ans: ConversationalAnswer, scopedReports: Report[]) {
    const { hotspots, meta } = this.hotspotService.identifyHotspots(scopedReports, {});
    if (hotspots.length === 0) {
      ans.directAnswer = 'No qualifying hotspot was detected from reports in your authorized scope.';
      ans.explanation = actor.role === 'citizen'
        ? 'Citizen chat only considers your own reports, which is not enough to establish a geographic hotspot. Hotspot analysis uses authorized operational scope.'
        : 'Hotspots require at least 3 independent supporting reports from at least 2 contributors using source-qualified coordinates.';
      ans.uncertaintyNotes.push(`Scoped reports considered: ${meta.scopedReportCount}; excluded invalid ${meta.excludedInvalidCount}, uncertain ${meta.excludedUncertainCount}.`);
      return;
    }
    ans.directAnswer = `${hotspots.length} hotspot(s) detected in your authorized scope.`;
    ans.explanation = hotspots.slice(0, 3).map((h) => `${h.summary}: ${h.independentSupportingReports} independent report(s) within ${h.radiusMeters}m, max urgency ${h.maxUrgency}. ${h.explanation.join(' ')}`).join(' ');
    ans.evidence = hotspots.slice(0, 3).flatMap((h) => h.explanation);
    ans.reportReferences = [...new Set(hotspots.flatMap((h) => h.representativeReportIds))];
    ans.groundedData = { hotspots: hotspots.slice(0, 3), meta };
  }

  private async answerPerformance(actor: User, ans: ConversationalAnswer, message: string): Promise<void> {
    if (actor.role === 'citizen') {
      ans.accessDenied = true;
      ans.directAnswer = 'Department performance metrics are operational data and are not available in citizen chat.';
      ans.explanation = 'Citizens can ask about their own reports and public civic guidance.';
      return;
    }
    const departments = await this.db.listDepartments();
    const deptMatch = departments.find((d) => message.toLowerCase().includes(d.name.toLowerCase()) || message.toLowerCase().includes(d.id.toLowerCase()));
    const result = await this.performanceService.getPerformance(actor, deptMatch ? { departmentId: deptMatch.id } : {});
    if ('scopeDenied' in result && result.scopeDenied) {
      ans.accessDenied = true;
      ans.directAnswer = 'That department is outside your authorized scope.';
      ans.explanation = 'Department performance is limited to departments in your assigned workload.';
      return;
    }
    const depts = (result as { departments?: Array<Record<string, unknown>> }).departments ?? [];
    if (depts.length === 0) {
      ans.directAnswer = 'No department performance data is available in your authorized scope.';
      ans.uncertaintyNotes.push('No performance rows matched your scope/filters.');
      return;
    }
    ans.directAnswer = `Performance summary for ${depts.length} department(s) in your scope.`;
    ans.explanation = depts.slice(0, 3).map((d) => {
      const dept = d.department as { name: string; id: string };
      const totals = d.totals as { reports: number; activeIncidents: number; completedReports: number };
      const resp = d.response as { medianFirstResponseHours: number | null };
      const resolution = d.resolution as { eligible: number; averageResolutionHours: number | null };
      const reopen = d.reopen as { reopenedReports: number; ratePercent: number };
      const completeness = d.completeness as { locationCompletenessPercent: number };
      const sla = d.sla as {
        configs: Array<{
          response: { eligible: number; met: number };
          resolution: { eligible: number; met: number };
        }>;
      } | null;
      const responseSlaEligible = sla?.configs.reduce((sum, config) => sum + config.response.eligible, 0) ?? 0;
      const responseSlaMet = sla?.configs.reduce((sum, config) => sum + config.response.met, 0) ?? 0;
      const resolutionSlaEligible = sla?.configs.reduce((sum, config) => sum + config.resolution.eligible, 0) ?? 0;
      const resolutionSlaMet = sla?.configs.reduce((sum, config) => sum + config.resolution.met, 0) ?? 0;
      const slaSummary = !sla
        ? 'no SLA configuration recorded'
        : [
            responseSlaEligible > 0
              ? `response SLA met for ${responseSlaMet}/${responseSlaEligible} eligible report(s)`
              : 'no eligible response SLA records',
            resolutionSlaEligible > 0
              ? `resolution SLA met for ${resolutionSlaMet}/${resolutionSlaEligible} eligible report(s)`
              : 'no eligible resolution SLA records',
          ].join('; ');
      return [
        `${dept.name} (${dept.id}): ${totals.reports} report(s), ${totals.activeIncidents} active incident(s), ${totals.completedReports} completed report(s)`,
        resp.medianFirstResponseHours !== null
          ? `median first response ${resp.medianFirstResponseHours}h (where recorded)`
          : 'no recorded first-response times',
        resolution.averageResolutionHours !== null
          ? `average resolution ${resolution.averageResolutionHours}h across ${resolution.eligible} eligible report(s)`
          : `no eligible resolution-time average (${resolution.eligible} eligible report(s))`,
        `${reopen.reopenedReports} reopened report(s) (${reopen.ratePercent}% of reports)`,
        `${completeness.locationCompletenessPercent}% location-completeness coverage`,
        slaSummary,
      ].join(', ') + '.';
    }).join(' ');
    ans.evidence = ['Source: DepartmentPerformanceService over lifecycle, attribution and SLA-config tables.'];
    ans.groundedData = { departments: depts.slice(0, 10), slaAvailable: (result as { slaAvailable?: boolean }).slaAvailable ?? false };
    if (!(result as { slaAvailable?: boolean }).slaAvailable) ans.uncertaintyNotes.push('No SLA configuration/compliance data is recorded for this scope; SLA compliance is not claimed.');
  }

  private answerCivic(_actor: User, ans: ConversationalAnswer, report: Report | null, message: string) {
    let category = report?.category;
    if (!category) {
      const preview = this.ai.previewText(message, '');
      category = preview.predictedCategory;
    }
    const civic = generateIndiaCivicIntelligence({
      reportId: report?.id ?? 'GENERAL',
      category,
      severity: report?.urgency ?? 'medium',
      locationName: report?.locationName ?? message,
      pinCode: report?.pinCode ?? null,
      localities: [],
    });
    ans.directAnswer = `For category "${category}", the related civic schemes are: ${civic.applicableSchemes.map((s) => `${s.name} (${s.code}, helpline ${s.helpline})`).join('; ') || 'none listed'}.`;
    ans.explanation = `Escalation path (indicative matrix, not a service guarantee): ${civic.escalationPath.map((e) => `${e.title} — typical ${e.typicalResponseTimeHours}h in the civic matrix`).join(' → ') || 'not available'}. Recommended first authority: ${civic.recommendedAuthority}.`;
    ans.evidence = civic.applicableSchemes.map((s) => `${s.code}: ${s.description} (Ministry: ${s.ministry})`);
    ans.uncertaintyNotes.push('SCIP does not determine scheme eligibility or financial assistance; the administering ministry/body decides that. Typical response times above are matrix values, not SLA compliance claims.');
    if (report) ans.reportReferences = [report.id];
    ans.groundedData = { category, schemes: civic.applicableSchemes.map((s) => s.code), escalationLevels: civic.escalationPath.map((e) => e.level) };
  }

  private async answerLifecycle(actor: User, ans: ConversationalAnswer, report: Report | null): Promise<void> {
    if (!this.requireReport(actor, ans, report)) return;
    const events = await this.lifecycleFor(actor, report!.id);
    ans.directAnswer =
      events.length > 0
        ? `${report!.id} has ${events.length} recorded lifecycle event(s). Latest change: ${String(events[events.length - 1].eventType).replace(/_/g, ' ')} at ${String(events[events.length - 1].eventAt)}${events[events.length - 1].toStatus ? ` (now ${humanStatus(String(events[events.length - 1].toStatus))})` : ''}.`
        : `No lifecycle events are recorded yet for ${report!.id}.`;
    ans.explanation = events.length > 0
      ? events.map((e) => `${e.eventAt}: ${String(e.eventType).replace(/_/g, ' ')}${e.fromStatus || e.toStatus ? ` (${e.fromStatus ?? '—'} → ${e.toStatus ?? '—'})` : ''}${e.isHuman ? ' [human]' : ' [system/AI]'}`).join(' ')
      : 'Lifecycle events are recorded when status, assignment, inspection or decision changes occur.';
    ans.evidence = events.map((e) => `${String(e.eventType)} @ ${String(e.eventAt)}`);
    ans.groundedData = { lifecycle: events };
    if (actor.role === 'citizen') ans.uncertaintyNotes.push('Internal officer notes are not shown in citizen chat; only approved responses are visible.');
  }

  private async answerOfficerDecision(actor: User, ans: ConversationalAnswer, report: Report | null): Promise<void> {
    if (actor.role === 'citizen') {
      ans.accessDenied = true;
      ans.directAnswer = 'Officer decision details are not available in citizen chat. You can see report status and officer-approved responses.';
      return;
    }
    if (!this.requireReport(actor, ans, report)) return;
    const [decision, history] = await Promise.all([
      this.decisionService.getCurrentDecision(report!.id, actor.id),
      this.decisionService.getDecisionHistory(report!.id, actor.id),
    ]);
    if (!decision) {
      ans.directAnswer = `No officer decision is recorded for ${report!.id} in your scope.`;
      ans.explanation = 'An officer decision is recorded when an authorized officer accepts or overrides the AI priority recommendation.';
      ans.uncertaintyNotes.push('Missing information: no officer decision record found.');
      ans.groundedData = { decision: null, history };
      return;
    }
    ans.directAnswer = `Officer decision for ${report!.id}: ${decision.decisionType === 'accepted' ? 'accepted AI recommendation' : 'overrode AI priority'} — operational priority ${decision.operationalPriority}.`;
    ans.explanation = decision.overrideReason
      ? `AI recommended ${decision.aiRecommendedPriority ?? 'unknown'}; officer set ${decision.operationalPriority}. Override reason: ${decision.overrideReason}`
      : `AI recommended ${decision.aiRecommendedPriority ?? 'unknown'} and the officer accepted it as operational priority ${decision.operationalPriority}.`;
    ans.evidence = [`decision ${decision.id} type=${decision.decisionType} operational=${decision.operationalPriority} at ${decision.createdAt}`];
    ans.groundedData = { decision, history };
  }

  private async answerRecommended(actor: User, ans: ConversationalAnswer, report: Report | null, scopedReports: Report[]): Promise<void> {
    if (report) {
      await this.answerStatus(actor, ans, report, scopedReports);
      const dept = await this.departmentFor(report);
      ans.suggestedActions = [
        report.status === 'resolved' || report.status === 'closed'
          ? 'Verify closure evidence before confirming resolution to the citizen.'
          : `Confirm ${dept?.name ?? 'the responsible department'} has accepted the assignment.`,
        'Check for duplicate/similar reports before dispatch.',
        'Record inspection findings and lifecycle events.',
        'Draft a citizen response and submit it for approval (AI never sends it directly).',
      ];
      ans.intent = 'recommended_actions';
      ans.explanation += ' Suggested next actions are listed below for human review; they do not change report status automatically.';
      return;
    }
    ans.directAnswer = 'Tell me which in-scope report you mean and I will suggest grounded next steps.';
    ans.uncertaintyNotes.push('Ambiguous request: no report reference identified.');
    ans.suggestedActions = await this.suggestedQuestionsFor(actor);
  }

  private answerGeneral(actor: User, ans: ConversationalAnswer, message: string, scopedReports: Report[]) {
    ans.directAnswer = 'I can help with your authorized SCIP data: report status, priority explanations, department assignment, similar/duplicate reports, recurring issues, hotspots, lifecycle, civic guidance, and (for staff) department performance.';
    ans.explanation = `Scoped records available to your role (${actor.role}): ${scopedReports.length} report(s). ${/help|kaise|how/i.test(message) ? 'Try a suggested question below or include a report reference like REP-2026-001.' : 'Please rephrase with a report reference or one of the supported topics for a grounded answer.'}`;
    ans.uncertaintyNotes.push('Unclear or unsupported questions receive clarification instead of invented facts.');
  }

  /** Grounded citizen-response draft text (never promises dates/outcomes). */
  async buildCitizenResponseDraft(report: Report): Promise<string> {
    const [dept, incident, official, citizen] = await Promise.all([
      this.departmentFor(report),
      report.incidentId ? this.db.getIncidentById(report.incidentId) : Promise.resolve(null),
      this.db.getVisibleOfficialResponse(report.id),
      this.db.getUserById(report.citizenId),
    ]);
    const isHindi = citizen?.preferredLanguage === 'HI';
    const lines = isHindi
      ? [
          `नमस्ते, "${report.title}" (${report.locationName}) की सूचना देने के लिए धन्यवाद।`,
          `आपकी रिपोर्ट ${report.id} की वर्तमान स्थिति "${hindiStatus(report.status)}" दर्ज है।`,
        ]
      : [
          `Dear citizen, thank you for reporting "${report.title}" at ${report.locationName}.`,
          `Your report ${report.id} is currently recorded as "${humanStatus(report.status)}".`,
        ];
    if (dept) {
      lines.push(
        isHindi
          ? `इस पर कार्रवाई के लिए रिपोर्ट ${dept.name} विभाग को सौंपी गई है।`
          : `It is assigned to ${dept.name} for handling.`
      );
    }
    if (incident && (incident.status === 'resolved' || incident.status === 'closed')) {
      lines.push(
        incident.resolvedAt
          ? isHindi
            ? `संबंधित कार्य (${incident.id}) ${incident.resolvedAt} को समाधान के रूप में दर्ज हुआ।`
            : `The linked work (${incident.id}) was recorded as resolved on ${incident.resolvedAt}.`
          : isHindi
            ? `संबंधित कार्य (${incident.id}) की स्थिति "${hindiStatus(incident.status)}" दर्ज है।`
            : `The linked work (${incident.id}) is recorded as ${humanStatus(incident.status)}.`
      );
    } else if (incident) {
      lines.push(
        isHindi
          ? `यह रिपोर्ट कार्य संदर्भ ${incident.id} से जुड़ी है; उसकी वर्तमान स्थिति "${hindiStatus(incident.status)}" है।`
          : `It is linked to work reference ${incident.id}, currently ${humanStatus(incident.status)}.`
      );
    }
    if (official) {
      lines.push(
        isHindi
          ? 'इस रिपोर्ट के लिए अधिकारी द्वारा स्वीकृत अपडेट पहले ही जारी किया जा चुका है।'
          : 'An officer-approved update has already been issued for this report.'
      );
    }
    lines.push(
      report.status === 'resolved' || report.status === 'closed'
        ? isHindi
          ? 'समस्या फिर से होने पर, यदि संभव हो तो फोटो सहित नई रिपोर्ट दर्ज करें।'
          : 'If the issue reoccurs, please submit a new report with a photo if possible.'
        : isHindi
          ? 'स्थिति बदलने पर आपको अपडेट दिया जाएगा। इस संदेश में निपटान की कोई निश्चित तारीख का वादा नहीं है।'
          : 'We will update you as the status changes. No specific completion date is being promised in this message.'
    );
    lines.push(
      isHindi
        ? '— SCIP नागरिक प्रतिक्रिया (भेजने से पहले अधिकारी की स्वीकृति आवश्यक)'
        : '— SCIP Civic Response (draft requires officer approval before sending)'
    );
    const deterministicDraft = lines.join(' ');

    if (this.llm.provider !== 'ollama' || !this.llm.isConfigured()) return deterministicDraft;

    const groundedSummary = deterministicDraft;
    try {
      const narrative = await this.llm.narrate({
        groundedSummary,
        question: `Rewrite this as a concise, polite citizen response in ${isHindi ? 'Hindi' : 'English'}. Preserve every fact and do not add promises.`,
        allowedReportIds: [report.id, ...(incident ? [incident.id] : [])],
      });
      return narrative && validateLlmText(narrative, [report.id, ...(incident ? [incident.id] : [])], groundedSummary)
        ? narrative
        : deterministicDraft;
    } catch {
      return deterministicDraft;
    }
  }

  async buildOfficerSummary(actor: User, report: Report): Promise<OfficerAssistantSummary> {
    const all = await this.db.listReports();
    const scoped = await this.ai.scopeReportsForActor(actor, all);
    const scopedIds = new Set(scoped.map((r) => r.id));
    const [analysis, assessment, incident, dept, draftCitizenResponse, lifecycle, officerDecision] = await Promise.all([
      this.analysisFor(report, all),
      this.priorityService.getLatest(report.id),
      report.incidentId ? this.db.getIncidentById(report.incidentId) : Promise.resolve(null),
      this.departmentFor(report),
      this.buildCitizenResponseDraft(report),
      this.lifecycleFor(actor, report.id),
      this.decisionService.getCurrentDecision(report.id, actor.id),
    ]);
    const risk = computeExplainableRisk({
      entityType: 'report',
      entityId: report.id,
      reports: [report],
      locationName: report.locationName,
      isRecurrentHotspot: this.ai.hasRecurringAreaEvidence(report, scoped),
      declaredUrgency: report.urgency,
      inferredUrgencyFromKeywords: analysis.severityIndicator,
    });
    const similar = analysis.topSimilarReports.filter((s) => scopedIds.has(s.reportId) && s.reportId !== report.id);
    const steps: string[] = [];
    if (similar.some((s) => s.isPotentialDuplicate)) steps.push('Verify whether similar flagged reports describe the same physical issue before dispatching a duplicate visit.');
    steps.push('Confirm location, hazard and evidence photos on site; record an inspection checklist.');
    if (incident && !incident.humanReviewed) steps.push(`Human-review linked incident ${incident.id} before dispatch (currently ${humanStatus(incident.status)}).`);
    if (risk.score >= 60) steps.push('Treat as elevated risk: prioritize safety checks and consider interim citizen advisory after approval.');
    steps.push('Draft/update the citizen response and submit it for department approval; do not mark resolved from AI output alone.');
    const uncertainty: string[] = [];
    if (analysis.uncertaintyNotes) uncertainty.push(analysis.uncertaintyNotes);
    if (!assessment) uncertainty.push('No recorded priority assessment yet; risk factors above are computed on demand.');
    if (report.locationSource === 'preset' || report.locationSource === 'geocoded' || report.locationSource === 'unverified')
      uncertainty.push(`Location source is ${report.locationSource}; geographic evidence is uncertain.`);
    if (analysis.duplicateProbability >= 0.4) uncertainty.push(`Duplicate heuristic score ${analysis.duplicateProbability.toFixed(2)} (not calibrated) — confirm identity of issue on site.`);

    return {
      reportId: report.id,
      summary: {
        title: report.title,
        description: report.description,
        category: report.category,
        locationName: report.locationName,
        status: report.status,
        urgency: report.urgency,
        citizenName: report.citizenName,
        citizenEmail: report.citizenEmail,
        createdAt: report.createdAt,
        updatedAt: report.updatedAt,
        incidentId: report.incidentId,
        departmentId: dept?.id ?? null,
        departmentName: dept?.name ?? null,
      },
      priorityExplanation: [
        `Risk score ${risk.score}/100 (${risk.priority}): ${risk.explanation}`,
        ...risk.factors.map((f) => `${f.factor}: ${f.score}/100 — ${f.description}`),
        ...(assessment ? [`Recorded assessment ${assessment.id}: priority ${assessment.priority}, confidence ${assessment.confidence}. ${assessment.explanation}`] : ['No recorded priority assessment found.']),
      ],
      similarReports: similar,
      suggestedInvestigationSteps: steps,
      suggestedDepartmentAction: dept
        ? `${dept.name} (${dept.id}) should ${incident && !incident.humanReviewed ? 'human-review the linked incident, then ' : ''}inspect and update status via the operations workflow.`
        : 'No department attribution recorded; assign via category mapping review first.',
      draftCitizenResponse,
      uncertaintyNotes: uncertainty,
      lifecycle,
      officerDecision,
      incident: incident
        ? {
            id: incident.id,
            title: incident.title,
            status: incident.status,
            priority: incident.priority,
            assignedDepartmentId: incident.assignedDepartmentId,
            assignedOfficerId: incident.assignedOfficerId,
            humanReviewed: incident.humanReviewed,
            resolvedAt: incident.resolvedAt,
            reviewNotes: incident.reviewNotes,
          }
        : null,
    };
  }

  newId(prefix: string): string {
    return `${prefix}-${Date.now()}-${crypto.randomInt(100, 999)}`;
  }
}
