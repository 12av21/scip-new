import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PredictiveAnalysisService, type PredictiveQuery } from '../src/ai/predictiveAnalysisService.js';
import { IntelligenceSummaryService } from '../src/ai/intelligenceSummaryService.js';
import { PredictiveAnalysisQuerySchema, IntelligenceSummaryQuerySchema } from '../src/routes/operationsRoutes.js';
import type { Incident, Report } from '../src/models/types.js';

let seq = 0;

function makeReport(overrides: Partial<Report> = {}): Report {
  seq += 1;
  const now = new Date().toISOString();
  return {
    id: `REP-P3-${String(seq).padStart(4, '0')}`,
    title: 'Blocked drainage',
    description: 'Drainage water remains blocked on the public road.',
    category: 'Water & Drainage',
    subcategory: null,
    locationName: 'Test Market',
    latitude: 26.9124,
    longitude: 75.7873,
    citizenId: `CIT-${seq}`,
    citizenName: 'Citizen',
    citizenEmail: 'citizen@example.test',
    status: 'submitted',
    urgency: 'medium',
    incidentId: null,
    images: [],
    stateId: null,
    districtId: null,
    subDistrictId: null,
    blockId: null,
    pinCode: '302001',
    locationSource: 'gps',
    locationAccuracyMeters: 15,
    address: null,
    landmark: null,
    geographicConfidence: 0.9,
    evidenceConfidence: 0.8,
    dataIntegrityStatus: 'verified',
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeSeries(counts: number[], weeksBackOffset = 0): Report[] {
  const reports: Report[] = [];
  counts.forEach((count, periodIndex) => {
    for (let i = 0; i < count; i += 1) {
      const daysAgo = (counts.length - periodIndex - 1) * 7 + weeksBackOffset;
      reports.push(makeReport({
        createdAt: new Date(Date.now() - daysAgo * 86_400_000).toISOString(),
        updatedAt: new Date(Date.now() - daysAgo * 86_400_000).toISOString(),
      }));
    }
  });
  return reports;
}

const baseQuery: PredictiveQuery = {
  granularity: 'week',
  limit: 8,
  includeGeographic: false,
};

describe('Phase 3 — deterministic predictive analysis', () => {
  it('returns empty datasets without fabricated observations', () => {
    const result = new PredictiveAnalysisService().analyze([], [], baseQuery);
    assert.equal(result.supportingObservationCount, 0);
    assert.equal(result.categories.length, 0);
    assert.equal(result.overall.trend, 'insufficient_historical_data');
  });

  it('identifies increasing frequency with evidence and historical window', () => {
    const reports = makeSeries([1, 2, 3, 5, 7, 9, 11, 13]);
    const exactQuery = {
      ...baseQuery,
      from: new Date(Date.now() - 56 * 86_400_000).toISOString(),
      to: new Date().toISOString(),
    };
    const result = new PredictiveAnalysisService().analyze(reports, [], exactQuery);
    const category = result.categories.find((item) => item.category === 'Water & Drainage');
    assert.ok(category);
    assert.equal(category.trend, 'increasing');
    assert.equal(category.method, 'linear_trend_with_exponential_smoothing');
    assert.ok(result.observationWindow.start);
  });

  it('identifies stable and decreasing frequency', () => {
    const exactQuery = {
      ...baseQuery,
      from: new Date(Date.now() - 56 * 86_400_000).toISOString(),
      to: new Date().toISOString(),
    };
    const stable = new PredictiveAnalysisService().analyze(makeSeries([4, 4, 4, 4, 4, 4, 4, 4]), [], exactQuery);
    assert.equal(stable.categories[0].trend, 'stable');

    const decreasing = new PredictiveAnalysisService().analyze(makeSeries([13, 11, 9, 7, 5, 3, 2, 1]), [], exactQuery);
    assert.equal(decreasing.categories[0].trend, 'decreasing');
  });

  it('uses insufficient-data and emerging-risk rules correctly', () => {
    const exactQuery = {
      ...baseQuery,
      from: new Date(Date.now() - 56 * 86_400_000).toISOString(),
      to: new Date().toISOString(),
    };
    const small = new PredictiveAnalysisService().analyze(makeSeries([2, 3]), [], exactQuery);
    assert.equal(small.overall.trend, 'insufficient_historical_data');

    const emerging = new PredictiveAnalysisService().analyze(makeSeries([0, 0, 0, 0, 0, 0, 0, 4]), [], exactQuery);
    assert.equal(emerging.categories[0].trend, 'emerging_issue');
  });

  it('gracefully handles missing and invalid location timestamps', () => {
    const invalid = [
      makeReport({ latitude: 0, longitude: 0, createdAt: 'not-a-date' }),
      makeReport({ latitude: Number.NaN, longitude: 75.7873, locationSource: 'unverified', createdAt: 'also-invalid' }),
    ];
    const result = new PredictiveAnalysisService().analyze(invalid, [], { ...baseQuery, includeGeographic: true });
    assert.equal(result.dataQuality.datedReportCount, 0);
    assert.equal(result.dataQuality.geographicReportCount, 0);
    assert.equal(result.geographic.length, 0);
  });

  it('generates deterministic English and Hindi summaries without citizen identity fields', () => {
    const reports = makeSeries([1, 2, 3, 5, 7, 9, 11, 13]);
    const incidents: Incident[] = [{
      id: 'INC-P3-001',
      title: 'Drainage incident',
      category: 'Water & Drainage',
      description: 'Repeated drainage blockage.',
      locationName: 'Test Market',
      latitude: 26.9124,
      longitude: 75.7873,
      radiusMeters: 200,
      reportIds: reports.map((report) => report.id),
      severity: 'high',
      priority: 'P2_HIGH',
      confidence: 0.8,
      geographicConfidence: 0.9,
      evidenceConfidence: 0.8,
      status: 'in_progress',
      isAIGenerated: true,
      humanReviewed: true,
      reviewedBy: null,
      reviewedAt: null,
      reviewNotes: null,
      assignedDepartmentId: 'DEP-WTR',
      assignedDepartmentName: 'Water Department',
      assignedOfficerId: null,
      assignedOfficerName: null,
      resolutionNotes: null,
      resolvedAt: null,
      evidence: [],
      stateId: null,
      districtId: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }];
    const predictions = new PredictiveAnalysisService().analyze(reports, incidents, baseQuery);
    const summary = new IntelligenceSummaryService().generate({
      reports,
      incidents,
      predictions,
      hotspots: [],
      recurringIssues: [],
      language: 'EN',
    });
    const hindi = new IntelligenceSummaryService().generate({
      reports,
      incidents,
      predictions,
      hotspots: [],
      recurringIssues: [],
      language: 'HI',
    });
    assert.equal(summary.language, 'EN');
    assert.equal(hindi.language, 'HI');
    assert.ok(hindi.executiveOverview.includes('रिपोर्ट'));
    assert.equal(JSON.stringify(summary).includes('citizen@example.test'), false);
    assert.equal(JSON.stringify(hindi).includes('citizen@example.test'), false);
  });

  it('does not report fabricated accuracy and limits held-out estimates explicitly', () => {
    const reports = makeSeries([2, 3, 4, 5, 6, 7, 8, 9]);
    const result = new PredictiveAnalysisService().analyze(reports, [], baseQuery);
    assert.equal('accuracyPercent' in result, false);
    assert.ok(result.limitations.some((item) => item.includes('not guaranteed')));
  });

  it('rejects invalid or contradictory predictive and summary query ranges', () => {
    assert.equal(PredictiveAnalysisQuerySchema.safeParse({
      granularity: 'week',
      from: '2026-02-20',
      to: '2026-02-01',
    }).success, false);
    assert.equal(PredictiveAnalysisQuerySchema.safeParse({
      granularity: 'day',
      from: '2025-01-01',
      to: '2027-01-02',
    }).success, false);
    assert.equal(IntelligenceSummaryQuerySchema.safeParse({
      language: 'HI',
      from: 'bad-date',
    }).success, false);
  });
});
