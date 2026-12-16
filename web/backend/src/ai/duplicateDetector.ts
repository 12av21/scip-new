import type { Report, SimilarReportMatch } from '../models/types.js';
import type { DocumentVector, TfIdfVectorizer } from './tfidf.js';

export interface DuplicateDetectionResult {
  topSimilar: SimilarReportMatch[];
  duplicateProbability: number;
  highestMatch: SimilarReportMatch | null;
  evidence: string[];
}

export function calculateHaversineDistance(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const earthRadius = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(earthRadius * c);
}

export function parseEpochMillis(iso: string): number {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : Number.NaN;
}

export function calculateTimeDeltaHours(timeA: string, timeB: string): number {
  const epochA = parseEpochMillis(timeA);
  const epochB = parseEpochMillis(timeB);
  if (!Number.isFinite(epochA) || !Number.isFinite(epochB)) return Number.NaN;
  const diffHours = Math.abs(epochA - epochB) / 3_600_000;
  return Math.round(diffHours * 10) / 10;
}

function hasValidCoordinates(report: Report): boolean {
  return (
    Number.isFinite(report.latitude) &&
    Number.isFinite(report.longitude) &&
    report.latitude >= -90 &&
    report.latitude <= 90 &&
    report.longitude >= -180 &&
    report.longitude <= 180
  );
}

export function findSimilarAndDuplicateReports(
  vectorizer: TfIdfVectorizer,
  targetReport: Report,
  allReports: Report[],
  thresholdSimilarity = 0.3,
  // Optional precomputed vectors (Phase 5B.2): when supplied, entries are
  // used verbatim instead of re-transforming the same texts per pair.
  // transform() is pure for a fitted vectorizer, so supplied vectors are
  // identical to freshly transformed ones; missing ids fall back to
  // transforming, preserving the original behavior for all other callers.
  precomputedVectors?: ReadonlyMap<string, DocumentVector>
): DuplicateDetectionResult {
  const targetText = `${targetReport.title} ${targetReport.description} ${targetReport.locationName}`;
  const targetVec = precomputedVectors?.get(targetReport.id) ?? vectorizer.transform(targetText, targetReport.id);
  const matches: SimilarReportMatch[] = [];

  for (const report of allReports) {
    if (report.id === targetReport.id) continue;

    const reportText = `${report.title} ${report.description} ${report.locationName}`;
    const reportVec = precomputedVectors?.get(report.id) ?? vectorizer.transform(reportText, report.id);

    const textSim = vectorizer.cosineSimilarity(targetVec, reportVec);
    const distanceMeters =
      hasValidCoordinates(targetReport) && hasValidCoordinates(report)
        ? calculateHaversineDistance(targetReport.latitude, targetReport.longitude, report.latitude, report.longitude)
        : null;
    const rawTimeDeltaHours = calculateTimeDeltaHours(targetReport.createdAt, report.createdAt);
    const timeDeltaHours = Number.isFinite(rawTimeDeltaHours) ? rawTimeDeltaHours : null;
    const matchingTerms = vectorizer.getMatchingTerms(targetVec, reportVec, 4);

    const spatialFactor = distanceMeters === null ? 0 : Math.max(0, 1 - distanceMeters / 300);
    const temporalFactor = timeDeltaHours === null ? 0 : Math.max(0, 1 - timeDeltaHours / 48);
    const categoryFactor = targetReport.category === report.category ? 1.0 : 0.4;

    const dupScore = (textSim * 0.5 + spatialFactor * 0.35 + temporalFactor * 0.15) * categoryFactor;
    const isDuplicate =
      distanceMeters !== null &&
      timeDeltaHours !== null &&
      (dupScore >= 0.7 || (distanceMeters <= 50 && timeDeltaHours <= 12 && textSim >= 0.55));

    if (textSim >= thresholdSimilarity || (distanceMeters !== null && distanceMeters <= 200)) {
      matches.push({
        reportId: report.id,
        reportTitle: report.title,
        category: report.category,
        similarityScore: Math.round(textSim * 1000) / 1000,
        distanceMeters,
        timeDeltaHours,
        matchingTerms,
        isPotentialDuplicate: isDuplicate,
        duplicateScore: Math.round(dupScore * 10000) / 10000,
      });
    }
  }

  matches.sort((a, b) => b.similarityScore - a.similarityScore);
  const topSimilar = matches.slice(0, 5);
  const highestMatch = topSimilar.find((m) => m.isPotentialDuplicate) ?? topSimilar[0] ?? null;

  const evidence: string[] = [];
  let duplicateProbability = 0;

  if (highestMatch) {
    if (highestMatch.isPotentialDuplicate) {
      duplicateProbability = Math.round(Math.min(0.95, Math.max(0.7, highestMatch.duplicateScore)) * 100) / 100;
      evidence.push(`High spatial proximity: ${highestMatch.distanceMeters}m from Report ${highestMatch.reportId}`);
      evidence.push(`Temporal window: within ${highestMatch.timeDeltaHours} hours of prior submission`);
      if (highestMatch.matchingTerms.length > 0) {
        evidence.push(`Key shared terms: ${highestMatch.matchingTerms.join(', ')}`);
      }
      evidence.push('AI Interpretation: Potential duplicate citizen report regarding the same underlying ground event (requires human confirmation; not proof of fraud).');
    } else {
      duplicateProbability = Math.round(Math.min(0.69, Math.max(0, highestMatch.duplicateScore)) * 100) / 100;
      if (highestMatch.distanceMeters === null) {
        evidence.push(`Related report identified by text similarity; location coordinates were unavailable for spatial comparison (${highestMatch.reportId}).`);
      } else {
        evidence.push(`Related reports identified in vicinity (${highestMatch.distanceMeters}m), distinct observations`);
      }
      if (highestMatch.timeDeltaHours === null) {
        evidence.push('Submission timestamp unavailable; temporal proximity was not assessed.');
      }
    }
  } else {
    evidence.push('No immediate duplicate reports detected within standard spatial/temporal window.');
  }

  return {
    topSimilar,
    duplicateProbability,
    highestMatch,
    evidence,
  };
}
