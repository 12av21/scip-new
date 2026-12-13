import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('../src/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/lib/api')>();
  return { ...actual, apiRequest: vi.fn() };
});

import { apiRequest, ApiError } from '../src/lib/api';
import {
  HotspotDetailPanel,
  HotspotMap,
  HotspotSummaryCards,
  HotspotsSection,
} from '../src/components/HotspotDashboard';
import { GeoIntelligencePage } from '../src/pages/OperationsIntelligencePages';
import { formatHotspotDate, type Hotspot, type HotspotMeta } from '../src/lib/hotspotApi';

const mockApiRequest = apiRequest as unknown as ReturnType<typeof vi.fn>;

const META: HotspotMeta = {
  scopedReportCount: 40,
  excludedInvalidCount: 2,
  excludedUncertainCount: 3,
  excludedDefaultPinCount: 4,
  excludedNearDefaultPinCount: 1,
  suppressedBelowThreshold: 5,
  generatedAt: '2026-01-20T10:00:00.000Z',
};

function makeHotspot(overrides: Partial<Hotspot> = {}): Hotspot {
  return {
    hotspotId: 'HOT-001',
    category: 'Water & Drainage',
    summary: 'Repeated flooding reports near market road.',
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
    representativeReportIds: ['REP-1', 'REP-2'],
    explanation: [
      '5 related report(s) concentrated within 350m of source-qualified coordinates.',
      'Geometry uses gps/manual_map source-qualified coordinates only. The declared source is client-supplied and is not independently authenticated ground truth.',
    ],
    dataQuality: { uncertaintyWarning: 'Small sample size; treat as indicative.', dataQualityNotes: ['Sample below 5 reports.'] },
    ...overrides,
  };
}

function hotspotsResponse(hotspots: Hotspot[]) {
  return { hotspots, count: hotspots.length, query: {}, meta: META };
}

function twoHotspots(): Hotspot[] {
  return [
    makeHotspot(),
    makeHotspot({
      hotspotId: 'HOT-002',
      category: 'Roads & Traffic',
      summary: 'Pothole cluster near crossing.',
      centerLat: 26.945,
      centerLon: 75.862,
      radiusMeters: 120,
      totalReportCount: 4,
      independentSupportingReports: 3,
      potentialDuplicateCount: 1,
      eligibleIndependentCoordinateCount: 3,
      distinctContributorCount: 3,
      coordinateCoverage: { eligibleCoordinateCount: 3, uncertainCoordinateCount: 1, invalidCoordinateCount: 0 },
      representativeReportIds: ['REP-9'],
    }),
  ];
}

function paths(): string[] {
  return mockApiRequest.mock.calls.map((c: any[]) => String(c[0]));
}

function renderSection() {
  return render(
    <MemoryRouter>
      <HotspotsSection />
    </MemoryRouter>
  );
}

beforeEach(() => {
  mockApiRequest.mockReset();
  mockApiRequest.mockImplementation(async (path: string) => {
    if (String(path).startsWith('/analytics/hotspots')) return hotspotsResponse(twoHotspots());
    throw new Error(`Unexpected path ${path}`);
  });
});

afterEach(() => {
  cleanup();
});

describe('HotspotsSection container', () => {
  it('1. initial request uses default query construction', async () => {
    renderSection();
    await screen.findByTestId('hotspot-summary', undefined, { timeout: 4000 });
    expect(paths()[0]).toBe('/analytics/hotspots?days=90&limit=50&minIndependent=3');
  });

  it('2. category and time-period filters call the backend with encoded params', async () => {
    renderSection();
    await screen.findByTestId('hotspot-summary', undefined, { timeout: 4000 });
    fireEvent.change(screen.getByLabelText(/Category/), { target: { value: 'Roads & Traffic' } });
    await waitFor(() => expect(paths().some((p) => p.includes('category=Roads+%26+Traffic'))).toBe(true), { timeout: 4000 });
    fireEvent.change(screen.getByLabelText(/Time period/), { target: { value: '365' } });
    await waitFor(() => expect(paths().some((p) => p.includes('days=365'))).toBe(true), { timeout: 4000 });
  });

  it('3. minimum independent threshold filter is sent to the backend', async () => {
    renderSection();
    await screen.findByTestId('hotspot-summary', undefined, { timeout: 4000 });
    fireEvent.change(screen.getByLabelText(/Minimum independent reports/), { target: { value: '5' } });
    await waitFor(() => expect(paths().some((p) => p.includes('minIndependent=5'))).toBe(true), { timeout: 4000 });
  });

  it('4. uncertain-evidence toggle sends includeUncertain=true only when on', async () => {
    renderSection();
    await screen.findByTestId('hotspot-summary', undefined, { timeout: 4000 });
    expect(paths()[0]).not.toContain('includeUncertain');
    fireEvent.click(screen.getByLabelText(/Include uncertain supporting evidence/));
    await waitFor(() => expect(paths().some((p) => p.includes('includeUncertain=true'))).toBe(true), { timeout: 4000 });
  });

  it('debounces rapid filter changes into a single additional request', async () => {
    renderSection();
    await screen.findByTestId('hotspot-summary', undefined, { timeout: 4000 });
    const before = paths().length;
    fireEvent.change(screen.getByLabelText(/Category/), { target: { value: 'Public Health' } });
    fireEvent.change(screen.getByLabelText(/Time period/), { target: { value: '180' } });
    fireEvent.change(screen.getByLabelText(/Minimum independent reports/), { target: { value: '2' } });
    await waitFor(
      () =>
        expect(
          paths().some((p) => p.includes('category=Public+Health') && p.includes('days=180') && p.includes('minIndependent=2'))
        ).toBe(true),
      { timeout: 4000 }
    );
    await new Promise((r) => setTimeout(r, 700));
    expect(paths().length).toBe(before + 1);
  });

  it('5. shows initial loading state', () => {
    mockApiRequest.mockImplementation(() => new Promise(() => {}));
    renderSection();
    expect(screen.getByTestId('hotspot-loading')).toBeTruthy();
  });

  it('shows refreshing state while refetching with existing data', async () => {
    renderSection();
    await screen.findByTestId('hotspot-summary', undefined, { timeout: 4000 });
    let resolveSecond: ((v: any) => void) | null = null;
    mockApiRequest.mockImplementation(() => new Promise((resolve) => { resolveSecond = resolve; }));
    fireEvent.change(screen.getByLabelText(/Time period/), { target: { value: '30' } });
    await screen.findByTestId('hotspot-refreshing', undefined, { timeout: 4000 });
    expect(screen.getByTestId('hotspot-summary')).toBeTruthy();
    resolveSecond!(hotspotsResponse(twoHotspots()));
    await waitFor(() => expect(screen.queryByTestId('hotspot-refreshing')).toBeNull(), { timeout: 4000 });
  });

  it('6. empty results show empty state and no-coordinate map message', async () => {
    mockApiRequest.mockImplementation(async () => hotspotsResponse([]));
    renderSection();
    expect(await screen.findByText('No qualifying hotspots', undefined, { timeout: 4000 })).toBeTruthy();
    expect(screen.getByTestId('hotspot-map-empty')).toBeTruthy();
    expect(screen.queryAllByTestId('hotspot-marker')).toHaveLength(0);
    expect(screen.getByTestId('hotspot-summary').textContent).toContain('Qualifying hotspots');
  });

  it('7. API failure shows error with working retry', async () => {
    mockApiRequest
      .mockRejectedValueOnce(new ApiError(500, 'Internal server error'))
      .mockResolvedValue(hotspotsResponse(twoHotspots()));
    renderSection();
    expect(await screen.findByText('Internal server error', undefined, { timeout: 4000 })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Retry/ }));
    await screen.findByTestId('hotspot-summary', undefined, { timeout: 4000 });
  });

  it('8. unauthorized (401) response shows distinct unauthorized state', async () => {
    mockApiRequest.mockRejectedValue(new ApiError(401, 'Session expired or authentication required.'));
    renderSection();
    const alert = await screen.findByTestId('hotspot-unauthorized', undefined, { timeout: 4000 });
    expect(alert.textContent).toContain('Unauthorized');
    expect(alert.textContent).toContain('sign in again');
  });

  it('10. marker and row selection drive the detail panel', async () => {
    renderSection();
    await screen.findByTestId('hotspot-summary', undefined, { timeout: 4000 });
    // Auto-selected first hotspot
    expect(screen.getByTestId('hotspot-detail').textContent).toContain('HOT-001');

    fireEvent.click(screen.getAllByTestId('hotspot-row')[1]);
    expect(screen.getByTestId('hotspot-detail').textContent).toContain('HOT-002');
    expect(screen.getByTestId('hotspot-detail').textContent).toContain('Roads & Traffic');

    fireEvent.click(screen.getAllByTestId('hotspot-marker')[0]);
    expect(screen.getByTestId('hotspot-detail').textContent).toContain('HOT-001');
  });

  it('13. responsive layout classes stack on mobile and expand on desktop', async () => {
    renderSection();
    await screen.findByTestId('hotspot-summary', undefined, { timeout: 4000 });
    expect(screen.getByTestId('hotspot-layout').className).toContain('grid-cols-1');
    expect(screen.getByTestId('hotspot-layout').className).toContain('lg:grid-cols-3');
    expect(screen.getByTestId('hotspot-filters').className).toContain('flex-col');
    expect(screen.getByTestId('hotspot-filters').className).toContain('sm:flex-row');
    const summaryGridClass = screen.getByTestId('hotspot-summary').firstElementChild?.className ?? '';
    expect(summaryGridClass).toContain('grid-cols-2');
    expect(summaryGridClass).toContain('lg:grid-cols-4');
  });
});

describe('HotspotMap (pure)', () => {
  it('9. renders one marker per hotspot with radius tooltip and uncertain ring distinction', () => {
    const { container } = render(
      <MemoryRouter>
        <HotspotMap hotspots={twoHotspots()} selectedId="HOT-001" onSelect={() => {}} />
      </MemoryRouter>
    );
    const markers = screen.getAllByTestId('hotspot-marker');
    expect(markers).toHaveLength(2);
    expect(markers[0].getAttribute('data-hotspot-id')).toBe('HOT-001');
    expect(markers[0].textContent).toContain('4');
    expect(container.querySelector('title')?.textContent).toContain('independent supporting');
    // Only the hotspot with uncertain coverage gets a dashed ring
    expect(container.querySelectorAll('circle[stroke-dasharray]')).toHaveLength(1);
  });

  it('renders no-coordinate message for zero hotspots', () => {
    render(
      <MemoryRouter>
        <HotspotMap hotspots={[]} selectedId={null} onSelect={() => {}} />
      </MemoryRouter>
    );
    expect(screen.getByTestId('hotspot-map-empty')).toBeTruthy();
    expect(screen.queryByTestId('hotspot-map')).toBeNull();
  });
});

describe('HotspotSummaryCards (pure)', () => {
  it('shows all required summary and exclusion counts distinctly', () => {
    render(<HotspotSummaryCards hotspots={twoHotspots()} count={2} meta={META} />);
    const text = screen.getByTestId('hotspot-summary').textContent ?? '';
    expect(text).toContain('Qualifying hotspots');
    expect(text).toContain('Independent supporting reports');
    expect(text).toContain('Potential duplicates');
    expect(text).toContain('Excluded invalid coordinates');
    expect(text).toContain('Excluded uncertain coordinates');
    expect(text).toContain('Excluded exact/default-pin coordinates');
    expect(text).toContain('Excluded near-default coordinates');
    // 4 + 3 independent, 1 + 1 duplicates
    expect(text).toContain('7');
  });
});

describe('HotspotDetailPanel (pure)', () => {
  it('11. displays all required detail fields with accurate source language', () => {
    const hotspot = makeHotspot({
      locationSourceBreakdown: { gps: 2, manual_map: 1, geocoded: 1, unverified: 1 },
      coordinateCoverage: { eligibleCoordinateCount: 3, uncertainCoordinateCount: 1, invalidCoordinateCount: 1 },
    });
    const { container } = render(
      <MemoryRouter>
        <HotspotDetailPanel hotspot={hotspot} />
      </MemoryRouter>
    );
    const text = container.textContent ?? '';
    expect(text).toContain('Water & Drainage');
    expect(text).toContain('Repeated flooding reports near market road.');
    expect(text).toContain('Distinct contributors');
    expect(text).toContain('Eligible independent coordinates');
    expect(text).toContain('Source-qualified (geometry)');
    expect(text).toContain('Uncertain (supporting only)');
    expect(text).toContain('26.912400, 75.787300');
    expect(text).toContain('350m');
    expect(text).toContain(formatHotspotDate(hotspot.firstReportedAt));
    expect(text).toContain(formatHotspotDate(hotspot.latestReportedAt));
    expect(text).toContain('client-declared, not independently authenticated');
    expect(text).toContain('user-selected');
    expect(text).toContain('uncertain coordinates');
    expect(text).toContain('excluded from geometry');
    expect(text).toContain('Small sample size; treat as indicative.');
    expect(text).toContain('not independently authenticated ground truth');
    const links = Array.from(container.querySelectorAll('a')).map((a) => a.getAttribute('href'));
    expect(links).toContain('/operations/reports?id=REP-1');
    expect(links).toContain('/operations/reports?id=REP-2');
    expect(text).not.toContain('verified GPS');
  });

  it('12. never renders citizen PII even if extra fields are present on the payload', () => {
    const poisoned = {
      ...makeHotspot(),
      citizenName: 'SentinelNameXYZ',
      citizenEmail: 'sentinel@private.example',
      citizenId: 'USR-SENTINEL-123',
      phone: '9999999999',
    } as unknown as Hotspot;
    const { container } = render(
      <MemoryRouter>
        <HotspotDetailPanel hotspot={poisoned} />
        <HotspotSummaryCards hotspots={[poisoned]} count={1} meta={META} />
      </MemoryRouter>
    );
    const text = container.textContent ?? '';
    expect(text).not.toContain('SentinelNameXYZ');
    expect(text).not.toContain('sentinel@private.example');
    expect(text).not.toContain('USR-SENTINEL-123');
    expect(text).not.toContain('9999999999');
  });
});

describe('GeoIntelligencePage regression', () => {
  it('14. preserved DBSCAN section still renders alongside the hotspot dashboard', async () => {
    mockApiRequest.mockImplementation(async (path: string) => {
      const p = String(path);
      if (p.startsWith('/reports')) {
        return {
          items: [
            {
              id: 'REP-1',
              title: 'Pipeline burst',
              latitude: 26.91,
              longitude: 75.78,
              urgency: 'high',
              category: 'Water & Drainage',
            },
          ],
        };
      }
      if (p.startsWith('/operations/analytics')) {
        // Authoritative backend SpatioTemporalCluster contract
        // (web/backend/src/models/types.ts): clusterId / latitude / longitude.
        return {
          clusters: [
            {
              clusterId: 'CLUSTER-001',
              category: 'Water & Drainage',
              latitude: 26.91,
              longitude: 75.78,
              radiusMeters: 200,
              reportIds: ['REP-1'],
              reportCount: 3,
              suggestedTitle: 'Potential Incident: Concentrated Water & Drainage Reports at Market Road',
              severity: 'medium',
              priority: 'P3_MEDIUM',
              confidence: 0.89,
              evidence: ['Primary location: Market Road'],
              timeSpanHours: 12,
            },
          ],
        };
      }
      if (p.startsWith('/analytics/hotspots')) return hotspotsResponse(twoHotspots());
      throw new Error(`Unexpected path ${p}`);
    });

    render(
      <MemoryRouter>
        <GeoIntelligencePage />
      </MemoryRouter>
    );

    expect(await screen.findByText(/Geospatial Intelligence & DBSCAN Clusters/, undefined, { timeout: 4000 })).toBeTruthy();
    expect(await screen.findByText('CLUSTER-001', undefined, { timeout: 4000 })).toBeTruthy();
    expect(await screen.findByText(/26\.9100, 75\.7800/, undefined, { timeout: 4000 })).toBeTruthy();
    expect(await screen.findByText('Geographic Hotspot Intelligence', undefined, { timeout: 4000 })).toBeTruthy();
    await screen.findByTestId('hotspot-summary', undefined, { timeout: 4000 });
  });
});
