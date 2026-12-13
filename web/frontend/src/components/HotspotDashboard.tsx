import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, MapPin, RefreshCw } from 'lucide-react';
import {
  ApiError,
  DEFAULT_HOTSPOT_FILTERS,
  formatHotspotDate,
  getHotspots,
  hotspotMarkerRadius,
  locationSourceLabel,
  summarizeHotspots,
  type Hotspot,
  type HotspotFilters,
  type HotspotMeta,
  type HotspotResponse,
} from '../lib/hotspotApi';
import { REPORT_CATEGORIES } from '../types';
import { EmptyState, ErrorAlert } from './UiPrimitives';

const DAY_OPTIONS = [30, 90, 180, 365, 730];
const LIMIT_OPTIONS = [10, 25, 50, 100];
const MIN_INDEPENDENT_OPTIONS = [1, 2, 3, 4, 5, 10];
const FILTER_DEBOUNCE_MS = 400;

function StatCard({ label, value, hint }: { label: string; value: number; hint?: string }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-3">
      <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">{label}</div>
      <div className="mt-1 text-xl font-semibold tabular-nums text-[#0F2537]">{value}</div>
      {hint && <div className="mt-0.5 text-[11px] text-slate-500">{hint}</div>}
    </div>
  );
}

export function HotspotSummaryCards({
  hotspots,
  count,
  meta,
}: {
  hotspots: Hotspot[];
  count: number;
  meta: HotspotMeta;
}) {
  const summary = summarizeHotspots(hotspots, count);
  return (
    <div data-testid="hotspot-summary" className="space-y-3">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatCard label="Qualifying hotspots" value={summary.qualifyingHotspotCount} hint="Locations meeting all thresholds" />
        <StatCard
          label="Independent supporting reports"
          value={summary.totalIndependentSupportingReports}
          hint="Reports represented across hotspots"
        />
        <StatCard label="Potential duplicates" value={summary.totalPotentialDuplicateReports} hint="Not counted as independent support" />
        <StatCard label="Total reports represented" value={summary.totalReportsRepresented} hint="Includes duplicates and uncertain support" />
      </div>
      <div className="flex flex-wrap gap-x-5 gap-y-1 text-[11px] text-slate-600">
        <span>
          Excluded invalid coordinates: <strong className="tabular-nums">{meta.excludedInvalidCount}</strong>
        </span>
        <span>
          Excluded uncertain coordinates: <strong className="tabular-nums">{meta.excludedUncertainCount}</strong>
        </span>
        <span>
          Excluded exact/default-pin coordinates: <strong className="tabular-nums">{meta.excludedDefaultPinCount}</strong>
        </span>
        <span>
          Excluded near-default coordinates: <strong className="tabular-nums">{meta.excludedNearDefaultPinCount}</strong>
        </span>
        <span>
          Scoped reports considered: <strong className="tabular-nums">{meta.scopedReportCount}</strong>
        </span>
        <span>
          Suppressed below threshold: <strong className="tabular-nums">{meta.suppressedBelowThreshold}</strong>
        </span>
      </div>
      {hotspots.some((h) => h.coordinateCoverage.uncertainCoordinateCount > 0) && (
        <p className="flex items-start gap-1.5 text-[11px] text-amber-800">
          <AlertTriangle className="w-3.5 h-3.5 mt-px shrink-0" />
          <span>
            Partial/uncertain evidence: some hotspots include uncertain-coordinate supporting reports. Those reports never
            define hotspot geometry (see dashed marker rings).
          </span>
        </p>
      )}
    </div>
  );
}

export function HotspotFiltersBar({
  filters,
  onChange,
}: {
  filters: HotspotFilters;
  onChange: (next: HotspotFilters) => void;
}) {
  const selectClass =
    'rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-800 w-full sm:w-auto';
  return (
    <form
      data-testid="hotspot-filters"
      className="flex flex-col gap-3 rounded-lg border border-slate-200 bg-white p-4 sm:flex-row sm:flex-wrap sm:items-end"
      onSubmit={(e) => e.preventDefault()}
    >
      <label className="flex flex-col gap-1 text-[11px] font-medium text-slate-600" htmlFor="hotspot-category">
        Category
        <select
          id="hotspot-category"
          className={selectClass}
          value={filters.category}
          onChange={(e) => onChange({ ...filters, category: e.target.value })}
        >
          <option value="">All categories</option>
          {REPORT_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-[11px] font-medium text-slate-600" htmlFor="hotspot-days">
        Time period
        <select
          id="hotspot-days"
          className={selectClass}
          value={filters.days}
          onChange={(e) => onChange({ ...filters, days: Number(e.target.value) })}
        >
          {DAY_OPTIONS.map((d) => (
            <option key={d} value={d}>
              Last {d} days
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-[11px] font-medium text-slate-600" htmlFor="hotspot-min-independent">
        Minimum independent reports
        <select
          id="hotspot-min-independent"
          className={selectClass}
          value={filters.minIndependent}
          onChange={(e) => onChange({ ...filters, minIndependent: Number(e.target.value) })}
        >
          {MIN_INDEPENDENT_OPTIONS.map((n) => (
            <option key={n} value={n}>
              {n}+
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-[11px] font-medium text-slate-600" htmlFor="hotspot-limit">
        Maximum results
        <select
          id="hotspot-limit"
          className={selectClass}
          value={filters.limit}
          onChange={(e) => onChange({ ...filters, limit: Number(e.target.value) })}
        >
          {LIMIT_OPTIONS.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </label>
      <label className="flex items-center gap-2 text-xs font-medium text-slate-700 pb-1" htmlFor="hotspot-include-uncertain">
        <input
          id="hotspot-include-uncertain"
          type="checkbox"
          className="h-4 w-4 rounded border-slate-300 accent-[#0F766E]"
          checked={filters.includeUncertain}
          onChange={(e) => onChange({ ...filters, includeUncertain: e.target.checked })}
        />
        Include uncertain supporting evidence
      </label>
    </form>
  );
}

const MAP_W = 720;
const MAP_H = 420;
const MAP_PAD = 42;

/**
 * Coordinate-projection map reusing the existing geo page's fit-to-bounds
 * approach (no tile/map library exists in this codebase). One marker per
 * returned hotspot; marker size reflects independent supporting reports
 * only. Uncertain supporting evidence is shown with a dashed radius ring.
 */
export function HotspotMap({
  hotspots,
  selectedId,
  onSelect,
}: {
  hotspots: Hotspot[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  if (hotspots.length === 0) {
    return (
      <div
        data-testid="hotspot-map-empty"
        className="flex h-[220px] items-center justify-center rounded-md border border-dashed border-slate-300 bg-slate-50 px-4 text-center text-xs text-slate-500"
      >
        No hotspot coordinates to plot for the current filters.
      </div>
    );
  }

  const lats = hotspots.map((h) => h.centerLat);
  const lons = hotspots.map((h) => h.centerLon);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLon = Math.min(...lons);
  const maxLon = Math.max(...lons);
  const latSpan = Math.max(0.02, maxLat - minLat);
  const lonSpan = Math.max(0.02, maxLon - minLon);
  const meanLatRad = ((minLat + maxLat) / 2) * (Math.PI / 180);
  const metersPerPixelX = (lonSpan * 111_320 * Math.cos(meanLatRad)) / (MAP_W - MAP_PAD * 2);

  const project = (lat: number, lon: number) => ({
    x: MAP_PAD + ((lon - minLon) / lonSpan) * (MAP_W - MAP_PAD * 2),
    y: MAP_H - MAP_PAD - ((lat - minLat) / latSpan) * (MAP_H - MAP_PAD * 2),
  });

  return (
    <svg
      data-testid="hotspot-map"
      viewBox={`0 0 ${MAP_W} ${MAP_H}`}
      className="h-auto w-full rounded-md border border-slate-200 bg-[#F8FAFC]"
      role="img"
      aria-label="Map of hotspot centers returned by the backend"
    >
      {Array.from({ length: Math.floor(MAP_W / 60) }, (_, i) => (
        <line key={`v${i}`} x1={40 + i * 60} y1={0} x2={40 + i * 60} y2={MAP_H} stroke="#E2E8F0" strokeWidth={1} />
      ))}
      {Array.from({ length: Math.floor(MAP_H / 60) }, (_, i) => (
        <line key={`h${i}`} x1={0} y1={40 + i * 60} x2={MAP_W} y2={40 + i * 60} stroke="#E2E8F0" strokeWidth={1} />
      ))}
      {hotspots.map((h) => {
        const pt = project(h.centerLat, h.centerLon);
        const selected = h.hotspotId === selectedId;
        const hasUncertain = h.coordinateCoverage.uncertainCoordinateCount > 0;
        const radiusPx = Math.min(90, Math.max(12, h.radiusMeters / Math.max(1, metersPerPixelX)));
        const markerR = hotspotMarkerRadius(h.independentSupportingReports);
        return (
          <g key={h.hotspotId}>
            <circle
              cx={pt.x}
              cy={pt.y}
              r={radiusPx}
              fill={selected ? 'rgba(15, 118, 110, 0.16)' : 'rgba(15, 37, 55, 0.08)'}
              stroke={selected ? '#0F766E' : '#64748B'}
              strokeWidth={selected ? 2 : 1}
              strokeDasharray={hasUncertain ? '5 4' : undefined}
            />
            <g
              data-testid="hotspot-marker"
              data-hotspot-id={h.hotspotId}
              role="button"
              tabIndex={0}
              aria-label={`${h.category} hotspot, ${h.independentSupportingReports} independent supporting reports`}
              style={{ cursor: 'pointer' }}
              onClick={() => onSelect(h.hotspotId)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelect(h.hotspotId);
                }
              }}
            >
              <title>
                {`${h.category} — ${h.independentSupportingReports} independent supporting report(s), radius ${Math.round(
                  h.radiusMeters
                )}m${hasUncertain ? ', includes uncertain supporting evidence' : ''}`}
              </title>
              <circle
                cx={pt.x}
                cy={pt.y}
                r={markerR}
                fill={selected ? '#0F2537' : '#0F766E'}
                stroke="#FFFFFF"
                strokeWidth={1.5}
              />
              <text x={pt.x} y={pt.y + 3} textAnchor="middle" fontSize={10} fontWeight={600} fill="#FFFFFF">
                {h.independentSupportingReports}
              </text>
            </g>
          </g>
        );
      })}
    </svg>
  );
}

function DetailStat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-md bg-slate-50 border border-slate-100 px-2.5 py-2">
      <div className="text-[10px] font-medium uppercase tracking-wide text-slate-500">{label}</div>
      <div className="mt-0.5 text-sm font-semibold tabular-nums text-[#0F2537]">{value}</div>
    </div>
  );
}

export function HotspotDetailPanel({ hotspot }: { hotspot: Hotspot }) {
  const coverage = hotspot.coordinateCoverage;
  return (
    <div data-testid="hotspot-detail" className="rounded-lg border border-slate-200 bg-white p-4 space-y-4">
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-[#0F2537]">{hotspot.category}</h3>
          <span className="font-mono text-[11px] text-slate-500">{hotspot.hotspotId}</span>
        </div>
        <p className="text-xs text-slate-600 mt-1">{hotspot.summary}</p>
        {coverage.uncertainCoordinateCount > 0 && (
          <p className="mt-2 inline-flex items-center gap-1 rounded bg-amber-50 border border-amber-200 px-2 py-0.5 text-[11px] font-medium text-amber-800">
            <AlertTriangle className="w-3.5 h-3.5" />
            Includes uncertain supporting evidence (did not define geometry)
          </p>
        )}
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
        <DetailStat label="Independent supporting reports" value={hotspot.independentSupportingReports} />
        <DetailStat label="Total reports" value={hotspot.totalReportCount} />
        <DetailStat label="Potential duplicates" value={hotspot.potentialDuplicateCount} />
        <DetailStat label="Distinct contributors" value={hotspot.distinctContributorCount} />
        <DetailStat label="Eligible independent coordinates" value={hotspot.eligibleIndependentCoordinateCount} />
        <DetailStat label="Highest reported urgency" value={hotspot.maxUrgency} />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
        <div className="space-y-1.5">
          <h4 className="font-semibold text-[#0F2537]">Coordinate coverage</h4>
          <p className="text-slate-600">
            Source-qualified (geometry): <strong className="tabular-nums">{coverage.eligibleCoordinateCount}</strong>
          </p>
          <p className="text-slate-600">
            Uncertain (supporting only): <strong className="tabular-nums">{coverage.uncertainCoordinateCount}</strong>
          </p>
          <p className="text-slate-600">
            Invalid: <strong className="tabular-nums">{coverage.invalidCoordinateCount}</strong>
          </p>
          <p className="text-slate-600">
            Center: <span className="font-mono tabular-nums">{hotspot.centerLat.toFixed(6)}, {hotspot.centerLon.toFixed(6)}</span>
          </p>
          <p className="text-slate-600">
            Radius: <strong className="tabular-nums">{Math.round(hotspot.radiusMeters)}m</strong>
          </p>
          <p className="text-slate-600">
            First reported: {formatHotspotDate(hotspot.firstReportedAt)}
          </p>
          <p className="text-slate-600">
            Latest reported: {formatHotspotDate(hotspot.latestReportedAt)}
          </p>
        </div>
        <div className="space-y-1.5">
          <h4 className="font-semibold text-[#0F2537]">Location-source breakdown</h4>
          {Object.entries(hotspot.locationSourceBreakdown).map(([source, n]) => (
            <p key={source} className="text-slate-600">
              {locationSourceLabel(source)}: <strong className="tabular-nums">{n}</strong>
            </p>
          ))}
        </div>
      </div>

      <div className="space-y-1.5">
        <h4 className="text-xs font-semibold text-[#0F2537]">Explanation</h4>
        <ul className="list-disc pl-4 space-y-1 text-xs text-slate-600">
          {hotspot.explanation.map((line, i) => (
            <li key={i}>{line}</li>
          ))}
        </ul>
      </div>

      {(hotspot.dataQuality.uncertaintyWarning || hotspot.dataQuality.dataQualityNotes.length > 0) && (
        <div className="space-y-1.5 rounded-md border border-amber-200 bg-amber-50/60 p-3">
          <h4 className="text-xs font-semibold text-amber-900">Data-quality warnings</h4>
          {hotspot.dataQuality.uncertaintyWarning && (
            <p className="text-xs text-amber-800">{hotspot.dataQuality.uncertaintyWarning}</p>
          )}
          <ul className="list-disc pl-4 space-y-1 text-xs text-amber-800">
            {hotspot.dataQuality.dataQualityNotes.map((note, i) => (
              <li key={i}>{note}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="space-y-1.5">
        <h4 className="text-xs font-semibold text-[#0F2537]">Representative reports</h4>
        <div className="flex flex-wrap gap-1.5">
          {hotspot.representativeReportIds.map((id) => (
            <Link
              key={id}
              to={`/operations/reports?id=${encodeURIComponent(id)}`}
              className="rounded border border-slate-200 bg-slate-50 px-2 py-1 font-mono text-[11px] text-[#0F766E] hover:bg-teal-50"
            >
              {id}
            </Link>
          ))}
        </div>
        <p className="text-[11px] text-slate-500">
          Opens in the Officer Report Queue (existing route; its sign-in and role checks apply there).
        </p>
      </div>
    </div>
  );
}

export function HotspotsSection() {
  const [filters, setFilters] = useState<HotspotFilters>(DEFAULT_HOTSPOT_FILTERS);
  const [data, setData] = useState<HotspotResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unauthorized, setUnauthorized] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const requestSeq = useRef(0);

  const loadNow = useCallback(async (nextFilters: HotspotFilters) => {
    const seq = ++requestSeq.current;
    setError(null);
    setUnauthorized(null);
    setRefreshing((prev) => prev || requestSeq.current !== 1);
    setLoading((prev) => prev);
    try {
      const result = await getHotspots(nextFilters);
      if (seq !== requestSeq.current) return;
      setData(result);
      setSelectedId((prev) =>
        prev && result.hotspots.some((h) => h.hotspotId === prev) ? prev : (result.hotspots[0]?.hotspotId ?? null)
      );
    } catch (e) {
      if (seq !== requestSeq.current) return;
      if (e instanceof ApiError && e.status === 401) {
        setUnauthorized(e.message || 'Session expired or authentication required.');
      } else {
        setError(e instanceof ApiError ? e.message : 'Unable to load hotspot intelligence.');
      }
    } finally {
      if (seq === requestSeq.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadNow(filters);
    }, FILTER_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [filters, loadNow]);

  const selectedHotspot =
    data?.hotspots.find((h) => h.hotspotId === selectedId) ?? data?.hotspots[0] ?? null;
  const initialLoading = loading && data === null;

  return (
    <section aria-label="Geographic Hotspot Intelligence" className="space-y-4">
      <div>
        <h2 className="text-base font-semibold text-[#0F2537]">Geographic Hotspot Intelligence</h2>
        <p className="text-xs text-slate-500 mt-0.5">
          Qualifying hotspots from <span className="font-mono">GET /api/v1/analytics/hotspots</span> within your authorized
          scope. Marker size reflects independent supporting reports only — no severity or confidence score is invented.
        </p>
      </div>

      <div className="rounded-lg border border-slate-200 bg-white p-3 text-[11px] leading-relaxed text-slate-600">
        <strong className="text-[#0F2537]">How to read coordinates:</strong> GPS locations are client-declared, not
        independently authenticated. Manual map pins are user-selected. Geocoded/preset coordinates are uncertain and
        never define hotspot geometry. Unverified and invalid coordinates are excluded. Eligible coordinates below are
        source-qualified only — they are not independently verified GPS.
      </div>

      <HotspotFiltersBar filters={filters} onChange={setFilters} />

      <div className="flex items-center gap-2 text-xs text-slate-500" aria-live="polite">
        {refreshing && !initialLoading && (
          <span data-testid="hotspot-refreshing" className="inline-flex items-center gap-1">
            <RefreshCw className="w-3.5 h-3.5 animate-spin" /> Refreshing…
          </span>
        )}
        {data && (
          <span>
            Showing {data.count} qualifying hotspot(s) · generated {formatHotspotDate(data.meta.generatedAt)}
          </span>
        )}
      </div>

      {unauthorized && (
        <div data-testid="hotspot-unauthorized">
          <ErrorAlert message={`Unauthorized: ${unauthorized} Please sign in again with an operations role.`} />
        </div>
      )}
      {error && <ErrorAlert message={error} onRetry={() => void loadNow(filters)} />}

      {initialLoading ? (
        <div data-testid="hotspot-loading" className="py-10 text-sm text-slate-500">
          Loading hotspot intelligence…
        </div>
      ) : data ? (
        <div className="space-y-4">
          <HotspotSummaryCards hotspots={data.hotspots} count={data.count} meta={data.meta} />

          <div data-testid="hotspot-layout" className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 rounded-lg border border-slate-200 bg-white p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                <span>
                  {data.hotspots.length} hotspot marker(s) • marker number = independent supporting reports
                </span>
                <span className="inline-flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5 text-[#0F766E]" />
                  Solid ring: source-qualified geometry · Dashed ring: includes uncertain support
                </span>
              </div>
              <HotspotMap hotspots={data.hotspots} selectedId={selectedHotspot?.hotspotId ?? null} onSelect={setSelectedId} />
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
              <h3 className="text-sm font-semibold text-[#0F2537]">Qualifying Hotspots</h3>
              {data.hotspots.length === 0 ? (
                <EmptyState
                  title="No qualifying hotspots"
                  description="No location met the independent-support threshold for the selected filters. Try widening the time period or lowering the minimum independent reports."
                />
              ) : (
                <div className="space-y-2 max-h-[420px] overflow-y-auto">
                  {data.hotspots.map((h) => {
                    const active = h.hotspotId === selectedHotspot?.hotspotId;
                    return (
                      <button
                        key={h.hotspotId}
                        type="button"
                        data-testid="hotspot-row"
                        data-hotspot-id={h.hotspotId}
                        onClick={() => setSelectedId(h.hotspotId)}
                        className={`w-full text-left rounded-md border p-3 transition-colors ${
                          active ? 'border-[#0F766E] bg-teal-50/40' : 'border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex justify-between items-center text-xs">
                          <span className="font-mono text-slate-500">{h.hotspotId}</span>
                          <span className="font-medium text-[#0F766E] tabular-nums">
                            {h.independentSupportingReports} independent
                          </span>
                        </div>
                        <div className="text-xs font-semibold text-[#0F2537] mt-1">{h.category}</div>
                        <div className="text-[11px] text-slate-500 flex items-center gap-1 mt-0.5">
                          <MapPin className="w-3 h-3" />
                          {h.centerLat.toFixed(4)}, {h.centerLon.toFixed(4)} • {Math.round(h.radiusMeters)}m radius •{' '}
                          {h.totalReportCount} reports
                          {h.coordinateCoverage.uncertainCoordinateCount > 0 ? ' • uncertain support included' : ''}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {selectedHotspot && <HotspotDetailPanel hotspot={selectedHotspot} />}
        </div>
      ) : null}
    </section>
  );
}
