import type { Report } from '../models/types.js';
import { detectIncidentClusters } from './incidentClustering.js';
import { findSimilarAndDuplicateReports, calculateHaversineDistance } from './duplicateDetector.js';
import { TfIdfVectorizer } from './tfidf.js';

export interface Hotspot {
  hotspotId: string;
  category: string;
  summary: string;
  centerLat: number;
  centerLon: number;
  radiusMeters: number;
  totalReportCount: number;
  independentSupportingReports: number;
  potentialDuplicateCount: number;
  eligibleIndependentCoordinateCount: number;
  distinctContributorCount: number;
  locationSourceBreakdown: Record<string, number>;
  coordinateCoverage: {
    eligibleCoordinateCount: number;
    uncertainCoordinateCount: number;
    invalidCoordinateCount: number;
  };
  firstReportedAt: string;
  latestReportedAt: string;
  maxUrgency: string;
  hasCritical: boolean;
  hasHigh: boolean;
  representativeReportIds: string[];
  explanation: string[];
  dataQuality: {
    uncertaintyWarning: string | null;
    dataQualityNotes: string[];
  };
}

export interface HotspotMeta {
  scopedReportCount: number;
  excludedInvalidCount: number;
  excludedUncertainCount: number;
  excludedDefaultPinCount: number;
  excludedNearDefaultPinCount: number;
  suppressedBelowThreshold: number;
  generatedAt: string;
}

export interface HotspotQuery {
  category?: string;
  days?: number;
  limit?: number;
  minIndependent?: number;
  includeUncertain?: boolean;
}

export interface HotspotResult {
  hotspots: Hotspot[];
  meta: HotspotMeta;
}

const DEFAULT_DAYS = 90;
const DEFAULT_LIMIT = 50;
const DEFAULT_MIN_INDEPENDENT = 3;
export const MAX_DAYS = 730;
export const MAX_LIMIT = 100;
export const MAX_MIN_INDEPENDENT = 50;
const CLUSTER_SPATIAL_METERS = 550;
const CLUSTER_TEMPORAL_HOURS = 720;
const CLUSTER_MIN_SIMILARITY = 0.3;

// Known report-wizard default point. Preset reports may inherit it without a
// real location selection, so it must never define hotspot geometry.
export const DEFAULT_PIN_LATITUDE = 28.6142;
export const DEFAULT_PIN_LONGITUDE = 77.2091;

// Conservative jitter band around the default point (Phase 5B.2). A report
// claiming a source-qualified location (gps/manual_map) within this radius
// is downgraded to uncertain — it cannot define hotspot geometry, but it is
// NOT deleted and can still attach as supporting evidence when
// includeUncertain=true. Proximity to the default point is not proof that a
// location is false: a genuine incident can occur within 50m of that point
// in Delhi, and reports just outside the band can still define a hotspot
// that such reports then support. The band is deliberately small, and
// client-declared accuracyMeters is not used to rescue a report because it
// is supplied by the same untrusted client as the location source itself.
// preset/geocoded reports are already uncertain, so they are unaffected.
export const NEAR_DEFAULT_PIN_RADIUS_METERS = 50;

type GeoBucket = 'eligible' | 'uncertain' | 'invalid' | 'defaultPin' | 'nearDefaultPin';

function classifyGeo(report: Report): GeoBucket {
  const lat = report.latitude;
  const lng = report.longitude;
  const finite = Number.isFinite(lat) && Number.isFinite(lng);
  const inRange = finite && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
  const isNullIsland = lat === 0 && lng === 0;
  if (!inRange || isNullIsland) return 'invalid';
  if (lat === DEFAULT_PIN_LATITUDE && lng === DEFAULT_PIN_LONGITUDE) return 'defaultPin';
  if (report.locationSource === 'unverified') return 'invalid';
  if (report.locationSource === 'geocoded' || report.locationSource === 'preset') return 'uncertain';
  // gps | manual_map only beyond this point. A jittered copy of the wizard
  // default point is treated as uncertain (see NEAR_DEFAULT_PIN_RADIUS_METERS).
  if (
    calculateHaversineDistance(lat, lng, DEFAULT_PIN_LATITUDE, DEFAULT_PIN_LONGITUDE) <=
    NEAR_DEFAULT_PIN_RADIUS_METERS
  ) {
    return 'nearDefaultPin';
  }
  // gps | manual_map: source-qualified coordinates. The backend trusts the
  // client-declared source; this is NOT independently authenticated GPS.
  return 'eligible';
}

export class HotspotService {
  private readonly vectorizer: TfIdfVectorizer;

  constructor() {
    this.vectorizer = new TfIdfVectorizer();
  }

  identifyHotspots(reports: Report[], query: HotspotQuery): HotspotResult {
    const category = query.category ?? '';
    const days = Math.min(MAX_DAYS, Math.max(1, query.days ?? DEFAULT_DAYS));
    const limit = Math.min(MAX_LIMIT, Math.max(1, query.limit ?? DEFAULT_LIMIT));
    const minIndependent = Math.min(MAX_MIN_INDEPENDENT, Math.max(1, query.minIndependent ?? DEFAULT_MIN_INDEPENDENT));
    const includeUncertain = query.includeUncertain ?? false;

    const meta: HotspotMeta = {
      scopedReportCount: 0,
      excludedInvalidCount: 0,
      excludedUncertainCount: 0,
      excludedDefaultPinCount: 0,
      excludedNearDefaultPinCount: 0,
      suppressedBelowThreshold: 0,
      generatedAt: new Date().toISOString(),
    };

    const cutoffMs = Date.now() - days * 24 * 60 * 60 * 1000;
    const visible = reports.filter((r) => {
      if (category && r.category !== category) return false;
      const createdMs = Date.parse(r.createdAt);
      return Number.isFinite(createdMs) && createdMs >= cutoffMs;
    });
    meta.scopedReportCount = visible.length;

    const buckets = new Map<string, GeoBucket>();
    const eligible: Report[] = [];
    const uncertain: Report[] = [];
    for (const report of visible) {
      const bucket = classifyGeo(report);
      buckets.set(report.id, bucket);
      if (bucket === 'eligible') eligible.push(report);
      else if (bucket === 'uncertain') uncertain.push(report);
      else if (bucket === 'nearDefaultPin') {
        // Treated exactly like uncertain for geometry/support purposes,
        // but counted separately so coverage metadata stays unambiguous.
        uncertain.push(report);
        meta.excludedNearDefaultPinCount += 1;
      } else if (bucket === 'defaultPin') meta.excludedDefaultPinCount += 1;
      else meta.excludedInvalidCount += 1;
    }
    meta.excludedUncertainCount = uncertain.length - meta.excludedNearDefaultPinCount;

    if (eligible.length < 2) {
      return { hotspots: [], meta };
    }

    const fitCorpus = [...eligible, ...uncertain];
    this.vectorizer.fit(
      fitCorpus.map((r) => ({
        id: r.id,
        text: `${r.title} ${r.description} ${r.category} ${r.locationName}`,
      }))
    );

    const clusters = detectIncidentClusters(this.vectorizer, eligible, {
      maxSpatialDistanceMeters: CLUSTER_SPATIAL_METERS,
      maxTemporalDeltaHours: CLUSTER_TEMPORAL_HOURS,
      minSemanticSimilarity: CLUSTER_MIN_SIMILARITY,
      minClusterSize: 2,
    });

    const eligibleIds = new Set(eligible.map((r) => r.id));
    const byId = new Map(visible.map((r) => [r.id, r]));
    const hotspots: Hotspot[] = [];

    clusters.forEach((cluster, index) => {
      const eligibleMembers = cluster.reportIds
        .map((id) => byId.get(id))
        .filter(Boolean) as Report[];
      if (eligibleMembers.length === 0) return;

      const memberReports: Report[] = [...eligibleMembers];
      let attachedUncertainCount = 0;
      if (includeUncertain) {
        const memberIds = new Set(memberReports.map((r) => r.id));
        for (const candidate of uncertain) {
          if (memberIds.has(candidate.id)) continue;
          if (candidate.category !== cluster.category) continue;
          // Safe prefilter: the haversine central angle is always >= the
          // latitude gap, so a gap beyond the radius (in degrees) cannot
          // be within the radius. Survivors still use exact haversine.
          if (
            Math.abs(candidate.latitude - cluster.latitude) >
            (cluster.radiusMeters / 6371000) * (180 / Math.PI)
          ) {
            continue;
          }
          const dist = calculateHaversineDistance(
            cluster.latitude,
            cluster.longitude,
            candidate.latitude,
            candidate.longitude
          );
          if (dist <= cluster.radiusMeters) {
            memberReports.push(candidate);
            attachedUncertainCount += 1;
          }
        }
      }

      const sorted = [...memberReports].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
      const { primaries, duplicates } = this.identifyDuplicates(sorted);

      const independentSupportingReports = primaries.length;
      const potentialDuplicateCount = duplicates.length;
      const eligibleIndependentCoordinateCount = primaries.filter((r) => eligibleIds.has(r.id)).length;
      const distinctContributorCount = new Set(primaries.map((r) => r.citizenId)).size;

      const qualifies =
        independentSupportingReports >= minIndependent &&
        eligibleIndependentCoordinateCount >= 1 &&
        distinctContributorCount >= 2;
      if (!qualifies) {
        meta.suppressedBelowThreshold += 1;
        return;
      }

      const locationSourceBreakdown: Record<string, number> = {};
      let eligibleCoordinateCount = 0;
      let uncertainCoordinateCount = 0;
      let nearDefaultPinCoordinateCount = 0;
      let invalidCoordinateCount = 0;
      for (const r of memberReports) {
        locationSourceBreakdown[r.locationSource] = (locationSourceBreakdown[r.locationSource] ?? 0) + 1;
        const bucket = buckets.get(r.id);
        if (bucket === 'eligible') eligibleCoordinateCount += 1;
        else if (bucket === 'uncertain') uncertainCoordinateCount += 1;
        else if (bucket === 'nearDefaultPin') {
          uncertainCoordinateCount += 1;
          nearDefaultPinCoordinateCount += 1;
        } else invalidCoordinateCount += 1;
      }

      const urgencies = memberReports.map((r) => r.urgency);
      const urgencyRank: Record<string, number> = { critical: 4, high: 3, medium: 2, low: 1 };
      const maxUrgency = [...urgencies].sort((a, b) => urgencyRank[b] - urgencyRank[a])[0] ?? 'low';
      const firstEligible = eligibleMembers.find((r) => eligibleIds.has(r.id)) ?? sorted[0];

      const explanation: string[] = [];
      explanation.push(
        `${memberReports.length} related report(s) in category "${cluster.category}" concentrated within ${Math.round(cluster.radiusMeters)}m of source-qualified (gps/manual_map) coordinates over a ${days}-day window.`
      );
      explanation.push(
        `Independent supporting reports: ${independentSupportingReports} from ${distinctContributorCount} distinct contributor(s); potential duplicates excluded from corroboration: ${potentialDuplicateCount}.`
      );
      explanation.push(
        'Geometry uses gps/manual_map source-qualified coordinates only. The declared source is client-supplied and is not independently authenticated ground truth.'
      );
      if (includeUncertain && attachedUncertainCount > 0) {
        explanation.push(
          `${attachedUncertainCount} uncertain-coordinate (geocoded/preset, or source-qualified but near-default-pin) report(s) counted as supporting evidence only; they did not define the center, radius, or eligibility.`
        );
      } else if (uncertainCoordinateCount === 0 && !includeUncertain) {
        explanation.push('Uncertain-coordinate reports were excluded from this hotspot and counted only in coverage metadata.');
      }
      explanation.push(
        `Center is the arithmetic mean of eligible coordinates (radius ${Math.round(cluster.radiusMeters)}m); a mean center can be shifted by outliers, so interpret the radius cautiously. Primary location: ${firstEligible.locationName}.`
      );
      if (potentialDuplicateCount > 0) {
        explanation.push(
          'Potential duplicates were identified via TF-IDF similarity, spatial proximity, and temporal proximity; they are not counted as independent evidence and remain unconfirmed.'
        );
      }

      const dataQualityNotes: string[] = [];
      let uncertaintyWarning: string | null = null;
      if (uncertainCoordinateCount > 0) {
        dataQualityNotes.push(
          `${uncertainCoordinateCount} report(s) in this hotspot relied on uncertain (geocoded/preset or near-default-pin) coordinates and did not define geometry.`
        );
      }
      if (nearDefaultPinCoordinateCount > 0) {
        dataQualityNotes.push(
          `${nearDefaultPinCoordinateCount} report(s) lie within ${NEAR_DEFAULT_PIN_RADIUS_METERS}m of the known report-wizard default point and were treated as uncertain; proximity alone is not proof that a location is false, and client-declared source/accuracy cannot authenticate a position.`
        );
      }
      if (potentialDuplicateCount > 0) {
        dataQualityNotes.push('Duplicate exclusion reduced independent support; counts reflect non-duplicate primaries only.');
      }
      if (memberReports.length < 5) {
        uncertaintyWarning = 'Small sample size; treat hotspot signal as indicative, not conclusive.';
        dataQualityNotes.push('Sample size below 5 reports; statistical significance is limited.');
      }
      if (distinctContributorCount === 2 && independentSupportingReports > 2) {
        dataQualityNotes.push('Independent support comes from only two distinct contributors.');
      }

      hotspots.push({
        hotspotId: `HOT-${String(index + 1).padStart(3, '0')}`,
        category: cluster.category,
        summary: `Concentrated ${cluster.category} reports near ${firstEligible.locationName}`,
        centerLat: cluster.latitude,
        centerLon: cluster.longitude,
        radiusMeters: Math.round(cluster.radiusMeters),
        totalReportCount: memberReports.length,
        independentSupportingReports,
        potentialDuplicateCount,
        eligibleIndependentCoordinateCount,
        distinctContributorCount,
        locationSourceBreakdown,
        coordinateCoverage: {
          eligibleCoordinateCount,
          uncertainCoordinateCount,
          invalidCoordinateCount,
        },
        firstReportedAt: sorted[0].createdAt,
        latestReportedAt: sorted[sorted.length - 1].createdAt,
        maxUrgency,
        hasCritical: urgencies.includes('critical'),
        hasHigh: urgencies.includes('high'),
        representativeReportIds: [...primaries, ...duplicates].slice(0, 5).map((r) => r.id),
        explanation,
        dataQuality: {
          uncertaintyWarning,
          dataQualityNotes,
        },
      });
    });

    hotspots.sort(
      (a, b) => b.independentSupportingReports - a.independentSupportingReports || b.totalReportCount - a.totalReportCount
    );

    return { hotspots: hotspots.slice(0, limit), meta };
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
