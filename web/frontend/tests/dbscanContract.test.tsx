import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

vi.mock('../src/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/lib/api')>();
  return { ...actual, apiRequest: vi.fn() };
});

import { apiRequest } from '../src/lib/api';
import { GeoIntelligencePage, sanitizeClusters } from '../src/pages/OperationsIntelligencePages';

const mockApiRequest = apiRequest as unknown as ReturnType<typeof vi.fn>;

const META = {
  scopedReportCount: 3,
  excludedInvalidCount: 0,
  excludedUncertainCount: 0,
  excludedDefaultPinCount: 0,
  excludedNearDefaultPinCount: 0,
  suppressedBelowThreshold: 0,
  generatedAt: '2026-01-20T10:00:00.000Z',
};

function validCluster(overrides: Record<string, unknown> = {}) {
  return {
    clusterId: 'CLUSTER-001',
    category: 'Water & Drainage',
    latitude: 26.91,
    longitude: 75.78,
    radiusMeters: 200,
    reportIds: ['REP-1', 'REP-2'],
    reportCount: 3,
    suggestedTitle: 'Potential Incident: Concentrated Water & Drainage Reports at Market Road',
    severity: 'medium',
    priority: 'P3_MEDIUM',
    confidence: 0.89,
    evidence: ['Primary location: Market Road'],
    timeSpanHours: 12,
    ...overrides,
  };
}

function mockBackend(clusters: unknown) {
  mockApiRequest.mockImplementation(async (path: string) => {
    const p = String(path);
    if (p.startsWith('/reports')) {
      return {
        items: [
          { id: 'REP-1', title: 'Pipeline burst', latitude: 26.91, longitude: 75.78, urgency: 'high', category: 'Water & Drainage' },
          { id: 'REP-2', title: 'Flooding', latitude: 26.92, longitude: 75.79, urgency: 'medium', category: 'Water & Drainage' },
        ],
      };
    }
    if (p.startsWith('/operations/analytics')) return { clusters };
    if (p.startsWith('/analytics/hotspots')) return { hotspots: [], count: 0, query: {}, meta: META };
    throw new Error(`Unexpected path ${p}`);
  });
}

function renderGeo() {
  return render(
    <MemoryRouter>
      <GeoIntelligencePage />
    </MemoryRouter>
  );
}

beforeEach(() => {
  mockApiRequest.mockReset();
});

afterEach(() => {
  cleanup();
});

describe('sanitizeClusters (DBSCAN contract guard)', () => {
  it('keeps authoritative backend clusters unchanged', () => {
    const out = sanitizeClusters([validCluster(), validCluster({ clusterId: 'CLUSTER-002', category: 'Roads & Traffic' })]);
    expect(out.map((c) => c.clusterId)).toEqual(['CLUSTER-001', 'CLUSTER-002']);
    expect(out[0]).toMatchObject({ latitude: 26.91, longitude: 75.78, radiusMeters: 200, reportCount: 3 });
  });

  it('drops entries with missing/empty/non-string clusterId (never invents IDs)', () => {
    const { clusterId: _drop, ...noId } = validCluster();
    const out = sanitizeClusters([noId, validCluster({ clusterId: '' }), validCluster({ clusterId: 7 }), validCluster()]);
    expect(out.map((c) => c.clusterId)).toEqual(['CLUSTER-001']);
  });

  it('drops entries with non-finite, non-numeric, or out-of-range coordinates', () => {
    const out = sanitizeClusters([
      validCluster({ clusterId: 'CLUSTER-NAN', latitude: Number.NaN }),
      validCluster({ clusterId: 'CLUSTER-INF', longitude: Number.POSITIVE_INFINITY }),
      validCluster({ clusterId: 'CLUSTER-STR', latitude: '26.91' }),
      validCluster({ clusterId: 'CLUSTER-LAT', latitude: 999 }),
      validCluster({ clusterId: 'CLUSTER-LON', longitude: -999 }),
      validCluster({ clusterId: 'CLUSTER-NULL', latitude: null }),
      validCluster({ clusterId: 'CLUSTER-OK' }),
    ]);
    expect(out.map((c) => c.clusterId)).toEqual(['CLUSTER-OK']);
  });

  it('drops entries with non-numeric radius/reportCount and non-object entries', () => {
    const out = sanitizeClusters([
      validCluster({ clusterId: 'CLUSTER-R', radiusMeters: '200' }),
      validCluster({ clusterId: 'CLUSTER-C', reportCount: null }),
      null,
      'CLUSTER-001',
      42,
      validCluster({ clusterId: 'CLUSTER-OK' }),
    ]);
    expect(out.map((c) => c.clusterId)).toEqual(['CLUSTER-OK']);
  });

  it('returns empty array for non-array payloads', () => {
    expect(sanitizeClusters(null)).toEqual([]);
    expect(sanitizeClusters(undefined)).toEqual([]);
    expect(sanitizeClusters({ clusters: [] })).toEqual([]);
    expect(sanitizeClusters('nope')).toEqual([]);
  });

  it('dedupes repeated clusterIds keeping the first entry', () => {
    const out = sanitizeClusters([
      validCluster({ latitude: 26.91 }),
      validCluster({ latitude: 10.5 }),
    ]);
    expect(out).toHaveLength(1);
    expect(out[0].latitude).toBe(26.91);
  });
});

describe('GeoIntelligencePage DBSCAN rendering', () => {
  it('renders authoritative clusterId and coordinates from the backend contract', async () => {
    mockBackend([validCluster()]);
    renderGeo();
    expect(await screen.findByText('CLUSTER-001', undefined, { timeout: 4000 })).toBeTruthy();
    expect(await screen.findByText(/26\.9100, 75\.7800/, undefined, { timeout: 4000 })).toBeTruthy();
    expect(screen.getByTestId('dbscan-canvas')).toBeTruthy();
    expect(screen.getAllByTestId('dbscan-cluster-row')).toHaveLength(1);
  });

  it('renders only valid clusters when the payload mixes malformed entries', async () => {
    mockBackend([
      validCluster({ clusterId: 'CLUSTER-OK' }),
      validCluster({ clusterId: 'CLUSTER-BADCOORD', latitude: Number.NaN }),
      { category: 'Roads & Traffic', latitude: 26.9, longitude: 75.7, radiusMeters: 100, reportCount: 2 },
    ]);
    renderGeo();
    expect(await screen.findByText('CLUSTER-OK', undefined, { timeout: 4000 })).toBeTruthy();
    expect(screen.queryByText('CLUSTER-BADCOORD')).toBeNull();
    expect(screen.getAllByTestId('dbscan-cluster-row')).toHaveLength(1);
  });

  it('renders the empty state safely for an empty cluster list', async () => {
    mockBackend([]);
    renderGeo();
    expect(await screen.findByText('No clusters detected', undefined, { timeout: 4000 })).toBeTruthy();
    expect(screen.getByTestId('dbscan-canvas')).toBeTruthy();
  });

  it('renders the empty state safely when clusters is null', async () => {
    mockBackend(null);
    renderGeo();
    expect(await screen.findByText('No clusters detected', undefined, { timeout: 4000 })).toBeTruthy();
  });
});
