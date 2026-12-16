import type { Incident, Report } from '../models/types.js';
import type { Hotspot } from './hotspotService.js';
import type { RecurringIssue } from './recurringIssueService.js';
import type { PredictiveAnalysisResult } from './predictiveAnalysisService.js';

export type SummaryLanguage = 'EN' | 'HI';

export interface IntelligenceSummaryResult {
  language: SummaryLanguage;
  generatedAt: string;
  executiveOverview: string;
  keyFindings: string[];
  supportingStatistics: Array<{ label: string; value: string }>;
  geographicObservations: string[];
  emergingRisks: string[];
  recommendedActions: string[];
  confidence: 'low' | 'medium' | 'high';
  limitations: string[];
  evidenceReferences: string[];
}

export class IntelligenceSummaryService {
  generate(params: {
    reports: Report[];
    incidents: Incident[];
    predictions: PredictiveAnalysisResult;
    hotspots: Hotspot[];
    recurringIssues: RecurringIssue[];
    language: SummaryLanguage;
  }): IntelligenceSummaryResult {
    const { reports, incidents, predictions, hotspots, recurringIssues, language } = params;
    const generatedAt = new Date().toISOString();
    const unresolvedReports = reports.filter((report) => !['resolved', 'closed'].includes(report.status));
    const resolvedReports = reports.filter((report) => report.status === 'resolved' || report.status === 'closed');
    const highPriorityUnresolved = incidents.filter((incident) =>
      incident.priority === 'P1_CRITICAL' && !['resolved', 'closed', 'dismissed'].includes(incident.status)
    );

    const categoryCounts = new Map<string, number>();
    for (const report of reports) categoryCounts.set(report.category, (categoryCounts.get(report.category) ?? 0) + 1);
    const topCategories = [...categoryCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3);

    const departmentCounts = new Map<string, number>();
    for (const incident of incidents) {
      if (incident.assignedDepartmentName) {
        const name = incident.assignedDepartmentName;
        departmentCounts.set(name, (departmentCounts.get(name) ?? 0) + (['resolved', 'closed', 'dismissed'].includes(incident.status) ? 0 : 1));
      }
    }
    const topDepartments = [...departmentCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);

    const emerging = predictions.categories.filter((item) =>
      item.trend === 'increasing' || item.trend === 'unusual_activity' || item.trend === 'emerging_issue'
    );
    const confidence =
      predictions.supportingObservationCount === 0
        ? 'low'
        : predictions.categories.every((item) => item.confidence === 'low')
          ? 'low'
          : predictions.categories.every((item) => item.confidence === 'high')
            ? 'high'
            : 'medium';

    if (language === 'HI') {
      const categoryText = topCategories.length
        ? topCategories.map(([category, count]) => `${category}: ${count}`).join(', ')
        : 'कोई रिपोर्ट श्रेणी उपलब्ध नहीं';
      const emergingText = emerging.length
        ? emerging.map((item) => `${item.category}: ${item.trend}`).join(', ')
        : 'कोई स्पष्ट रूप से बढ़ती श्रेणी नहीं';

      const keyFindings = [
        `अध्ययनित अवलोकन: ${reports.length} रिपोर्ट और ${incidents.length} घटना।`,
        `सबसे अधिक रिपोर्ट वाली श्रेणियाँ: ${categoryText}.`,
        `अभी unresolved रिपोर्ट: ${unresolvedReports.length}।`,
        `उच्च-प्राथमिकता unresolved घटनाएँ: ${highPriorityUnresolved.length}.`,
        emergingText === 'कोई स्पष्ट रूप से बढ़ती श्रेणी नहीं'
          ? 'उभरते जोखिम के लिए कोई स्पष्ट बढ़ती श्रेणी नहीं मिली।'
          : `उभरते जोखिम संकेत: ${emergingText}.`,
      ];

      const geographicObservations = hotspots.length
        ? hotspots.slice(0, 5).map((hotspot) =>
            `${hotspot.summary}: ${hotspot.independentSupportingReports} स्वतंत्र सहायक रिपोर्ट, ${hotspot.potentialDuplicateCount} संभावित duplicate।`
          )
        : ['योग्य भौगोलिक hotspot उपलब्ध नहीं हैं।'];

      const actions: string[] = [];
      if (highPriorityUnresolved.length > 0) {
        actions.push(`${highPriorityUnresolved.length} उच्च-प्राथमिकता unresolved घटनाओं की मानव समीक्षा और स्थल सत्यापन करें।`);
      }
      if (emerging.length > 0) {
        actions.push(`${emerging.map((item) => item.category).join(', ')} श्रेणियों में बढ़ोतरी के रिकॉर्ड की जांच करें और सामान्य कारण सत्यापित करें।`);
      }
      if (hotspots.length > 0) {
        actions.push('पहचाने गए hotspot क्षेत्रों में field verification और संसाधन नियोजन करें; नागरिक कोष्ठक जोखिम प्रमाण नहीं हैं।');
      }
      if (recurringIssues.length > 0) {
        actions.push(`${recurringIssues.length} recurring-issue पैटर्न की जाँच करें और केवल सत्यापित evidence पर कार्रवाई करें।`);
      }
      if (actions.length === 0) actions.push('वर्तमान रिकॉर्ड स्थिर हैं; नियमित निगरानी जारी रखें और अतिरिक्त evidence न होने पर नए अनुमान न बनाएं।');

      return {
        language,
        generatedAt,
        executiveOverview: `${reports.length} scoped रिपोर्टों में ${unresolvedReports.length} unresolved और ${resolvedReports.length} resolved/closed हैं। यह summary deterministic analytics पर आधारित है।`,
        keyFindings,
        supportingStatistics: [
          { label: 'रिपोर्ट', value: String(reports.length) },
          { label: 'घटनाएँ', value: String(incidents.length) },
          { label: 'Unresolved रिपोर्ट', value: String(unresolvedReports.length) },
          { label: 'उच्च-प्राथमिकता unresolved घटना', value: String(highPriorityUnresolved.length) },
        ],
        geographicObservations,
        emergingRisks: emerging.map((item) => `${item.category}: ${item.trend}; अनुमान ${item.estimatedNextPeriod}`),
        recommendedActions: actions,
        confidence,
        limitations: [
          'यह डेटा-आधारित प्रशासनिक सहायता है, भविष्य की guarantee नहीं।',
          'नतीजे नागरिक submission व्यवहार और incomplete records से प्रभावित हो सकते हैं।',
          'कोई नागरिक नाम, ईमेल, फोन या अन्य व्यक्तिगत पहचान इस summary में शामिल नहीं है।',
        ],
        evidenceReferences: [
          `reports=${reports.length}`,
          `incidents=${incidents.length}`,
          `hotspots=${hotspots.length}`,
          `recurringIssues=${recurringIssues.length}`,
          `observationWindow=${predictions.observationWindow.start}..${predictions.observationWindow.end}`,
        ],
      };
    }

    const categoryText = topCategories.length
      ? topCategories.map(([category, count]) => `${category}: ${count}`).join(', ')
      : 'No category has recorded reports';
    const departmentText = topDepartments.length
      ? topDepartments.map(([department, count]) => `${department}: ${count} unresolved`).join(', ')
      : 'No assigned department workload is recorded';
    const emergingText = emerging.length
      ? emerging.map((item) => `${item.category} (${item.trend})`).join(', ')
      : 'No category has a clear increasing or unusual signal';

    const keyFindings = [
      `Scoped observations: ${reports.length} reports and ${incidents.length} incidents.`,
      `Top categories: ${categoryText}.`,
      `Backlog: ${unresolvedReports.length} unresolved reports and ${highPriorityUnresolved.length} high-priority unresolved incidents.`,
      `Department workload: ${departmentText}.`,
      `Emerging risk signals: ${emergingText}.`,
    ];

    const geographicObservations = hotspots.length
      ? hotspots.slice(0, 5).map((hotspot) =>
          `${hotspot.summary}: ${hotspot.independentSupportingReports} independent supporting reports, ${hotspot.potentialDuplicateCount} potential duplicates, radius ${hotspot.radiusMeters}m.`
        )
      : ['No qualifying geographic hotspot is supported by the scoped records.'];

    const actions: string[] = [];
    if (highPriorityUnresolved.length > 0) {
      actions.push(`Arrange human review and field verification for ${highPriorityUnresolved.length} high-priority unresolved incident(s).`);
    }
    if (emerging.length > 0) {
      actions.push(`Review recent reports in ${emerging.map((item) => item.category).join(', ')} and verify whether one operational cause exists.`);
    }
    if (hotspots.length > 0) {
      actions.push('Prioritize field verification in qualifying hotspot areas and assign resources only after human confirmation.');
    }
    if (recurringIssues.length > 0) {
      actions.push(`Review ${recurringIssues.length} recurring-issue pattern(s) and document findings against the underlying reports.`);
    }
    if (topDepartments.length > 0) {
      actions.push(`Review workload for ${topDepartments.map(([department]) => department).join(', ')} and rebalance queues only according to verified capacity.`);
    }
    if (actions.length === 0) {
      actions.push('Continue routine monitoring; do not infer new risk without additional supporting observations.');
    }

    return {
      language,
      generatedAt,
      executiveOverview: `The scoped community dataset contains ${reports.length} reports and ${incidents.length} incidents. ${unresolvedReports.length} reports remain unresolved and ${resolvedReports.length} are resolved or closed.`,
      keyFindings,
      supportingStatistics: [
        { label: 'Reports', value: String(reports.length) },
        { label: 'Incidents', value: String(incidents.length) },
        { label: 'Unresolved reports', value: String(unresolvedReports.length) },
        { label: 'Resolved or closed reports', value: String(resolvedReports.length) },
        { label: 'High-priority unresolved incidents', value: String(highPriorityUnresolved.length) },
      ],
      geographicObservations,
      emergingRisks: emerging.map((item) =>
        `${item.category}: ${item.trend}; estimated next-period count ${item.estimatedNextPeriod}.`
      ),
      recommendedActions: actions,
      confidence,
      limitations: [
        'This is deterministic administrative decision support, not a guarantee of future events.',
        'Results can reflect incomplete records and reporting behavior.',
        'Citizen identity fields are not included in this summary.',
        ...predictions.limitations,
      ],
      evidenceReferences: [
        `reports=${reports.length}`,
        `incidents=${incidents.length}`,
        `hotspots=${hotspots.length}`,
        `recurringIssues=${recurringIssues.length}`,
        `observationWindow=${predictions.observationWindow.start}..${predictions.observationWindow.end}`,
      ],
    };
  }
}
