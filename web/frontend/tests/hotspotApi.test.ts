import { describe, expect, it } from 'vitest';
import {
  DEFAULT_HOTSPOT_FILTERS,
  buildHotspotsPath,
  buildHotspotsQuery,
  hotspotMarkerRadius,
  locationSourceLabel,
  summarizeHotspots,
  type Hotspot,
} from '../src/lib/hotspotApi';

function makeHotspot(overrides: Partial<Hotspot> = {}): Hotspot {
  return {
    hotspotId: 'HOT-001',
    category: 'Water & Drainage',
    summary: 'Summary',
    centerLat: 26.9124,
    centerLon: 75.7873,
    radiusMeters: 350,
    totalReportCount: 5,
    independentSupportingReports: 4,
    potentialDuplicateCount: 1,
    eligibleIndependentCoordinateCount: 4,
    distinctContributorCount: 2,
    locationSourceBreakdown: { gps: 3, manual_map: 2 },
    coordinateCoverage: { eligibleCoordinateCount: 5, uncertainCoordinateCount: 0, invalidCoordinateCount: 0 },
    firstReportedAt: '2026-01-05T10:00:00.000Z',
    latestReportedAt: '2026-01-20T10:00:00.000Z',
    maxUrgency: 'high',
    hasCritical: false,
    hasHigh: true,
    representativeReportIds: ['REP-1'],
    explanation: ['Backend explanation line.'],
    dataQuality: { uncertaintyWarning: null, dataQualityNotes: [] },
    ...overrides,
  };
}

describe('hotspotApi query construction', () => {
  it('defaults send days/limit/minIndependent and omit empty category + false uncertain', () => {
    const qs = buildHotspotsQuery(DEFAULT_HOTSPOT_FILTERS);
    const params = new URLSearchParams(qs);
    expect(params.get('days')).toBe('90');
    expect(params.get('limit')).toBe('50');
    expect(params.get('minIndependent')).toBe('3');
    expect(params.has('category')).toBe(false);
    expect(params.has('includeUncertain')).toBe(false);
  });

  it('encodes category, days, threshold and uncertain=true when set', () => {
    const qs = buildHotspotsQuery({
      category: 'Water & Drainage',
      days: 365,
      limit: 10,
      minIndependent: 5,
      includeUncertain: true,
    });
    const params = new URLSearchParams(qs);
    expect(params.get('category')).toBe('Water & Drainage');
    expect(params.get('days')).toBe('365');
    expect(params.get('limit')).toBe('10');
    expect(params.get('minIndependent')).toBe('5');
    expect(params.get('includeUncertain')).toBe('true');
    expect(buildHotspotsPath(DEFAULT_HOTSPOT_FILTERS).startsWith('/analytics/hotspots?')).toBe(true);
  });

  it('whitespace-only category is omitted (all categories)', () => {
    const params = new URLSearchParams(buildHotspotsQuery({ ...DEFAULT_HOTSPOT_FILTERS, category: '   ' }));
    expect(params.has('category')).toBe(false);
  });
});

describe('hotspotApi summary + marker + labels', () => {
  it('summarizeHotspots keeps hotspot counts distinct from report counts', () => {
    const summary = summarizeHotspots([
      makeHotspot({ independentSupportingReports: 4, potentialDuplicateCount: 1, totalReportCount: 5 }),
      makeHotspot({ hotspotId: 'HOT-002', independentSupportingReports: 3, potentialDuplicateCount: 2, totalReportCount: 6 }),
    ]);
    expect(summary).toEqual({
      qualifyingHotspotCount: 2,
      totalIndependentSupportingReports: 7,
      totalPotentialDuplicateReports: 3,
      totalReportsRepresented: 11,
    });
    expect(summarizeHotspots([], 0).qualifyingHotspotCount).toBe(0);
  });

  it('marker radius grows with independent support and is bounded', () => {
    expect(hotspotMarkerRadius(0)).toBe(8);
    expect(hotspotMarkerRadius(4)).toBeGreaterThan(hotspotMarkerRadius(1));
    expect(hotspotMarkerRadius(10000)).toBeLessThanOrEqual(26);
  });

  it('location source labels use accurate, non-authenticating language', () => {
    expect(locationSourceLabel('gps')).toContain('client-declared');
    expect(locationSourceLabel('gps')).toContain('not independently authenticated');
    expect(locationSourceLabel('gps')).not.toContain('verified GPS');
    expect(locationSourceLabel('manual_map')).toContain('user-selected');
    expect(locationSourceLabel('geocoded')).toContain('uncertain');
    expect(locationSourceLabel('preset')).toContain('uncertain');
    expect(locationSourceLabel('unverified')).toContain('excluded');
  });
});
