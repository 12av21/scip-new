import type { Report } from '../models/types.js';
import { detectIncidentClusters } from './incidentClustering.js';
import { findSimilarAndDuplicateReports, calculateHaversineDistance } from './duplicateDetector.js';
import { TfIdfVectorizer } from './tfidf.js';

export interface RecurringIssue {
  issueId: string;
  category: string;
  summary: string;
  totalReportCount: number;
  independentSupportCount: number;
  potentialDuplicateCount: number;
  firstReportedAt: string;
  latestReportedAt: string;
  geographicSummary: {
    centerLat: number | null;
    centerLon: number | null;
    radiusMeters: number | null;
    locationSourceBreakdown: Record<string, number>;
    verifiedCoordinateCount: number;
  } | null;
  representativeReportIds: string[];
  priorityInfo: {
    maxUrgency: string;
    hasCritical: boolean;
    hasHigh: boolean;
  };
  explanation: string[];
  dataQuality: {
    uncertaintyWarning: string | null;
    dataQualityNotes: string[];
  };
}

export interface RecurringIssueQuery {
  category?: string;
  days?: number;
  limit?: number;
  minReports?: number;
}

const DEFAULT_DAYS = 90;
const DEFAULT_LIMIT = 50;
const DEFAULT_MIN_REPORTS = 2;
export const MAX_DAYS = 730;
export const MAX_LIMIT = 100;
export const MAX_MIN_REPORTS = 100;
const SPATIAL_RADIUS_METERS = 600;
const TEMPORAL_WINDOW_HOURS = 720;

export class RecurringIssueService {
  private readonly vectorizer: TfIdfVectorizer;

  constructor() {
    this.vectorizer = new TfIdfVectorizer();
  }

  identifyRecurringIssues(reports: Report[], query: RecurringIssueQuery): RecurringIssue[] {
    const category = query.category ?? '';
    const days = Math.min(MAX_DAYS, Math.max(1, query.days ?? DEFAULT_DAYS));
    const limit = Math.min(MAX_LIMIT, Math.max(1, query.limit ?? DEFAULT_LIMIT));
    const minReports = Math.min(MAX_MIN_REPORTS, Math.max(1, query.minReports ?? DEFAULT_MIN_REPORTS));

    const cutoffMs = Date.now() - days * 24 * 60 * 60 * 1000;

    let visible = reports.filter((r) => {
      if (category && r.category !== category) return false;
      const createdMs = Date.parse(r.createdAt);
      return Number.isFinite(createdMs) && createdMs >= cutoffMs;
    });

    if (visible.length < minReports) return [];

    this.vectorizer.fit(
      visible.map((r) => ({
        id: r.id,
        text: `${r.title} ${r.description} ${r.category} ${r.locationName}`,
      }))
    );

    const clusters = detectIncidentClusters(this.vectorizer, visible, {
      maxSpatialDistanceMeters: SPATIAL_RADIUS_METERS,
      maxTemporalDeltaHours: TEMPORAL_WINDOW_HOURS,
      minSemanticSimilarity: 0.3,
      minClusterSize: minReports,
    });

    const issues: RecurringIssue[] = [];

    clusters.forEach((cluster, index) => {
      const clusterReports = cluster.reportIds
        .map((id) => visible.find((r) => r.id === id))
        .filter(Boolean) as Report[];
      if (clusterReports.length < minReports) return;

      const sorted = [...clusterReports].sort(
        (a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt)
      );

      const { primaries, duplicates } = this.identifyDuplicates(sorted);

      const independentSupportCount = primaries.length;
      const potentialDuplicateCount = duplicates.length;

      if (independentSupportCount + potentialDuplicateCount < minReports) return;

      const centerLat = cluster.latitude;
      const centerLon = cluster.longitude;

      const locationSourceBreakdown: Record<string, number> = {};
      let verifiedCoordinateCount = 0;
      for (const r of clusterReports) {
        locationSourceBreakdown[r.locationSource] = (locationSourceBreakdown[r.locationSource] ?? 0) + 1;
        if (r.locationSource === 'gps') verifiedCoordinateCount += 1;
      }

      const maxDist = Math.max(
        ...clusterReports.map((r) => calculateHaversineDistance(centerLat, centerLon, r.latitude, r.longitude))
      );

      const urgencies = clusterReports.map((r) => r.urgency);
      const hasCritical = urgencies.includes('critical');
      const hasHigh = urgencies.includes('high');
      const urgencyRank: Record<string, number> = { critical: 4, high: 3, medium: 2, low: 1 };
      const maxUrgency = [...urgencies].sort((a, b) => urgencyRank[b] - urgencyRank[a])[0] ?? 'low';

      const explanation: string[] = [];
      explanation.push(
        `${clusterReports.length} related report(s) in category "${cluster.category}" detected within ${SPATIAL_RADIUS_METERS}m radius and ${TEMPORAL_WINDOW_HOURS / 24} day window.`
      );
      explanation.push(
        `Independent supporting reports: ${independentSupportCount}; potential duplicates excluded from corroboration: ${potentialDuplicateCount}.`
      );
      explanation.push(
        `Temporal span: ${cluster.timeSpanHours} hours. Primary location: ${cluster.suggestedTitle.split('at ').pop() ?? clusterReports[0].locationName}.`
      );
      if (potentialDuplicateCount > 0) {
        explanation.push(
          'Duplicate reports were identified using TF-IDF text similarity, spatial proximity, and temporal proximity; they are not counted as independent evidence.'
        );
      }
      if (verifiedCoordinateCount === 0) {
        explanation.push('No GPS-declared coordinates in this cluster; geographic summary is based on user-submitted or inferred locations. A client-declared gps source is not independently authenticated ground truth.');
      }

      const dataQualityNotes: string[] = [];
      let uncertaintyWarning: string | null = null;
      if (verifiedCoordinateCount < clusterReports.length) {
        dataQualityNotes.push(`${clusterReports.length - verifiedCoordinateCount} report(s) lack GPS-declared coordinates (declared source is client-supplied, not authenticated).`);
      }
      if (clusterReports.length < 5) {
        uncertaintyWarning = 'Small sample size; treat recurring-issue signal as indicative, not conclusive.';
        dataQualityNotes.push('Sample size below 5 reports; statistical significance is limited.');
      }
      if (independentSupportCount === 1 && potentialDuplicateCount > 0) {
        uncertaintyWarning =
          'Only one independent supporting report remains after duplicate exclusion; recurring-issue signal is weak.';
        dataQualityNotes.push('Duplicate exclusion reduced independent support to a single report.');
      }

      issues.push({
        issueId: `REC-${String(index + 1).padStart(3, '0')}`,
        category: cluster.category,
        summary: `Concentrated ${cluster.category} reports near ${clusterReports[0].locationName}`,
        totalReportCount: clusterReports.length,
        independentSupportCount,
        potentialDuplicateCount,
        firstReportedAt: sorted[0].createdAt,
        latestReportedAt: sorted[sorted.length - 1].createdAt,
        geographicSummary: {
          centerLat,
          centerLon,
          radiusMeters: Math.max(80, Math.round(cluster.radiusMeters ?? maxDist)),
          locationSourceBreakdown,
          verifiedCoordinateCount,
        },
        representativeReportIds: clusterReports.slice(0, 5).map((r) => r.id),
        priorityInfo: {
          maxUrgency,
          hasCritical,
          hasHigh,
        },
        explanation,
        dataQuality: {
          uncertaintyWarning,
          dataQualityNotes,
        },
      });
    });

    issues.sort((a, b) => b.independentSupportCount - a.independentSupportCount || b.totalReportCount - a.totalReportCount);
    return issues.slice(0, limit);
  }

  private identifyDuplicates(reports: Report[]): { primaries: Report[]; duplicates: Report[] } {
    const primaries: Report[] = [];
    const duplicates: Report[] = [];
    // Transform each report once instead of once per compared pair; the
    // vectors are identical to those findSimilarAndDuplicateReports would
    // compute internally (same fitted vectorizer, same text construction).
    const vectors = new Map(
      reports.map((r) => [
        r.id,
        this.vectorizer.transform(`${r.title} ${r.description} ${r.locationName}`, r.id),
      ])
    );

    for (const report of reports) {
      let isDuplicate = false;
      for (const primary of primaries) {
        const result = findSimilarAndDuplicateReports(this.vectorizer, report, [primary], 0.3, vectors);
        if (result.highestMatch?.isPotentialDuplicate) {
          isDuplicate = true;
          break;
        }
      }
      if (isDuplicate) {
        duplicates.push(report);
      } else {
        primaries.push(report);
      }
    }

    return { primaries, duplicates };
  }
}
