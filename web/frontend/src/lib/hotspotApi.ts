import { ApiError, apiRequest } from './api';

/**
 * Types mirror the backend Phase 5B.1/5B.2 contract exactly
 * (web/backend/src/ai/hotspotService.ts: Hotspot, HotspotMeta, HotspotQuery;
 * route response { hotspots, count, query, meta }). No fields are invented.
 * Note the payload intentionally contains no citizen PII fields.
 */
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

export interface HotspotFilters {
  /** '' means all categories (parameter omitted, matching backend behavior). */
  category: string;
  days: number;
  limit: number;
  minIndependent: number;
  includeUncertain: boolean;
}

export interface HotspotQueryEcho {
  category?: string;
  days?: number;
  limit?: number;
  minIndependent?: number;
  includeUncertain?: boolean;
}

export interface HotspotResponse {
  hotspots: Hotspot[];
  count: number;
  query: HotspotQueryEcho;
  meta: HotspotMeta;
}

/** Backend defaults (hotspotService DEFAULT_DAYS/DEFAULT_LIMIT/DEFAULT_MIN_INDEPENDENT). */
export const DEFAULT_HOTSPOT_FILTERS: HotspotFilters = {
  category: '',
  days: 90,
  limit: 50,
  minIndependent: 3,
  includeUncertain: false,
};

/**
 * Builds the query string for GET /analytics/hotspots.
 * Always sends days/limit/minIndependent; sends category only when non-empty
 * (empty = all categories) and includeUncertain only when true (backend
 * default is false). Unknown values are the backend's strict 400 to reject.
 */
export function buildHotspotsQuery(filters: HotspotFilters): string {
  const params = new URLSearchParams();
  const category = filters.category.trim();
  if (category) params.set('category', category);
  params.set('days', String(filters.days));
  params.set('limit', String(filters.limit));
  params.set('minIndependent', String(filters.minIndependent));
  if (filters.includeUncertain) params.set('includeUncertain', 'true');
  return params.toString();
}

export function buildHotspotsPath(filters: HotspotFilters): string {
  return `/analytics/hotspots?${buildHotspotsQuery(filters)}`;
}

export async function getHotspots(filters: HotspotFilters): Promise<HotspotResponse> {
  return apiRequest<HotspotResponse>(buildHotspotsPath(filters));
}

/**
 * Aggregates displayed in the summary section. Hotspot counts and report
 * counts are deliberately kept as separate, clearly labelled totals.
 */
export interface HotspotSummary {
  qualifyingHotspotCount: number;
  totalIndependentSupportingReports: number;
  totalPotentialDuplicateReports: number;
  totalReportsRepresented: number;
}

export function summarizeHotspots(hotspots: Hotspot[], count?: number): HotspotSummary {
  return {
    qualifyingHotspotCount: count ?? hotspots.length,
    totalIndependentSupportingReports: hotspots.reduce((s, h) => s + h.independentSupportingReports, 0),
    totalPotentialDuplicateReports: hotspots.reduce((s, h) => s + h.potentialDuplicateCount, 0),
    totalReportsRepresented: hotspots.reduce((s, h) => s + h.totalReportCount, 0),
  };
}

/** Marker radius scales with independent support only (never severity/confidence). */
export function hotspotMarkerRadius(independentSupportingReports: number): number {
  const n = Math.max(0, independentSupportingReports);
  return 8 + Math.min(18, Math.sqrt(n) * 4);
}

/**
 * Accurate source language: a declared gps source is client-supplied and is
 * NOT independently authenticated; manual_map points are user-selected;
 * geocoded/preset coordinates are uncertain and never define geometry.
 */
const LOCATION_SOURCE_LABELS: Record<string, string> = {
  gps: 'GPS (client-declared, not independently authenticated)',
  manual_map: 'Manual map pin (user-selected)',
  geocoded: 'Geocoded (uncertain coordinates)',
  preset: 'Preset location (uncertain coordinates)',
  unverified: 'Unverified (excluded from geometry)',
};

export function locationSourceLabel(source: string): string {
  return LOCATION_SOURCE_LABELS[source] ?? source;
}

export function formatHotspotDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

export { ApiError };
