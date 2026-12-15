import { useEffect, useRef, useState } from 'react';
import { Cpu, MapPin, Send, ShieldCheck } from 'lucide-react';
import { ApiError, apiRequest } from '../lib/api';
import { validatePromptQuery } from '../lib/validation';
import type { AgentBriefing, Report } from '../types';
import { EmptyState, ErrorAlert, FieldError } from '../components/UiPrimitives';
import { HotspotsSection } from '../components/HotspotDashboard';

// Mirrors the backend SpatioTemporalCluster contract
// (web/backend/src/models/types.ts): clusterId / latitude / longitude.
interface ClusterSummary {
  clusterId: string;
  category: string;
  latitude: number;
  longitude: number;
  radiusMeters: number;
  reportCount: number;
}

/**
 * Runtime guard for the /operations/analytics cluster payload. Malformed
 * entries (missing/empty clusterId, non-finite or out-of-range coordinates,
 * non-numeric metrics) are dropped rather than repaired: IDs and
 * coordinates are never invented. Duplicate IDs keep the first entry so
 * React keys stay unique.
 */
export function sanitizeClusters(raw: unknown): ClusterSummary[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  return raw.filter((c): c is ClusterSummary => {
    if (!c || typeof c !== 'object') return false;
    const x = c as Record<string, unknown>;
    if (typeof x.clusterId !== 'string' || x.clusterId.length === 0 || seen.has(x.clusterId)) return false;
    if (typeof x.category !== 'string') return false;
    if (typeof x.latitude !== 'number' || !Number.isFinite(x.latitude) || x.latitude < -90 || x.latitude > 90) return false;
    if (typeof x.longitude !== 'number' || !Number.isFinite(x.longitude) || x.longitude < -180 || x.longitude > 180) return false;
    if (typeof x.radiusMeters !== 'number' || !Number.isFinite(x.radiusMeters)) return false;
    if (typeof x.reportCount !== 'number' || !Number.isFinite(x.reportCount)) return false;
    seen.add(x.clusterId);
    return true;
  });
}

export function GeoIntelligencePage() {
  const [reports, setReports] = useState<Report[]>([]);
  const [clusters, setClusters] = useState<ClusterSummary[]>([]);
  const [selectedClusterId, setSelectedClusterId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const [repData, analyticsData] = await Promise.all([
        apiRequest<{ items: Report[] }>('/reports?limit=100'),
        apiRequest<{ clusters: unknown }>('/operations/analytics'),
      ]);
      setReports(repData.items);
      const validClusters = sanitizeClusters(analyticsData.clusters);
      setClusters(validClusters);
      if (validClusters.length > 0 && !selectedClusterId) {
        setSelectedClusterId(validClusters[0].clusterId);
      }
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Unable to load geospatial data.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    // Subtle civic grid background
    ctx.fillStyle = '#F5F7FA';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#E5EAF0';
    ctx.lineWidth = 1;
    for (let x = 40; x < w; x += 60) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    for (let y = 40; y < h; y += 60) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    const points = reports
      .filter((r) => Number.isFinite(r.latitude) && Number.isFinite(r.longitude))
      .map((r) => ({ lat: r.latitude, lon: r.longitude, item: r }));
    if (points.length === 0) return;

    const lats = points.map((p) => p.lat);
    const lons = points.map((p) => p.lon);
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const minLon = Math.min(...lons);
    const maxLon = Math.max(...lons);
    const latSpan = Math.max(0.02, maxLat - minLat);
    const lonSpan = Math.max(0.02, maxLon - minLon);
    const pad = 42;

    const project = (lat: number, lon: number) => ({
      x: pad + ((lon - minLon) / lonSpan) * (w - pad * 2),
      y: h - pad - ((lat - minLat) / latSpan) * (h - pad * 2),
    });

    // Draw DBSCAN clusters (coordinates are sanitized on load; the finite
    // checks here keep NaN/Infinity out of canvas calls regardless).
    for (const c of clusters) {
      if (!Number.isFinite(c.latitude) || !Number.isFinite(c.longitude)) continue;
      const pt = project(c.latitude, c.longitude);
      if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;
      const isSelected = c.clusterId === selectedClusterId;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, isSelected ? 34 : 24, 0, Math.PI * 2);
      ctx.fillStyle = isSelected ? 'rgba(15, 157, 145, 0.16)' : 'rgba(16, 42, 67, 0.08)';
      ctx.fill();
      ctx.strokeStyle = isSelected ? '#0F9D91' : '#486581';
      ctx.lineWidth = isSelected ? 2 : 1;
      ctx.stroke();
    }

    // Draw report markers
    for (const r of reports) {
      if (!Number.isFinite(r.latitude) || !Number.isFinite(r.longitude)) continue;
      const pt = project(r.latitude, r.longitude);
      if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 5, 0, Math.PI * 2);
      ctx.fillStyle =
        r.urgency === 'critical'
          ? '#DC2626'
          : r.urgency === 'high'
            ? '#D97706'
            : r.urgency === 'medium'
              ? '#0284C7'
              : '#0F766E';
      ctx.fill();
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }, [reports, clusters, selectedClusterId]);

  return (
    <div className="space-y-6">
      <div>
        <p className="scip-eyebrow">Geo intelligence</p>
        <h1 className="scip-page-title mt-1.5">Geospatial Intelligence & DBSCAN Clusters</h1>
        <p className="scip-page-subtitle">
          Interactive coordinate projection of scoped observations and spatio-temporal clusters.
        </p>
      </div>

      {error && <ErrorAlert message={error} onRetry={() => void load()} />}

      {loading ? (
        <div className="py-10 text-sm text-slate-500">Projecting geospatial clusters…</div>
      ) : (
        <div className="grid lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 rounded-lg border border-line bg-white p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
              <span>{reports.length} plotted observation(s) • {clusters.length} cluster(s)</span>
              <div className="flex items-center gap-3">
                <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-[#DC2626]" />Critical</span>
                <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-[#D97706]" />High</span>
                <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-[#0284C7]" />Medium</span>
                <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-[#0F766E]" />Cluster</span>
              </div>
            </div>
            <canvas
              ref={canvasRef}
              data-testid="dbscan-canvas"
              width={720}
              height={420}
              className="w-full h-auto rounded-md border border-line"
            />
          </div>

          <div className="rounded-lg border border-line bg-white p-4 space-y-3">
            <h2 className="text-sm font-semibold text-navy-950">Detected Clusters</h2>
            {clusters.length === 0 ? (
              <EmptyState title="No clusters detected" description="At least 2 nearby reports in the same category and time window form a cluster." />
            ) : (
              <div className="space-y-2 max-h-[400px] overflow-y-auto">
                {clusters.map((c) => {
                  const active = c.clusterId === selectedClusterId;
                  return (
                    <button
                      key={c.clusterId}
                      type="button"
                      data-testid="dbscan-cluster-row"
                      data-cluster-id={c.clusterId}
                      onClick={() => setSelectedClusterId(c.clusterId)}
                      className={`w-full text-left rounded-md border p-3 transition-colors ${
                        active ? 'border-[#0F766E] bg-teal-50/40' : 'border-line hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex justify-between items-center text-xs">
                        <span className="font-mono text-slate-500">{c.clusterId}</span>
                        <span className="font-medium text-[#0F766E] tabular-nums">{c.reportCount} reports</span>
                      </div>
                      <div className="text-xs font-semibold text-navy-950 mt-1">{c.category}</div>
                      <div className="text-[11px] text-slate-500 flex items-center gap-1 mt-0.5">
                        <MapPin className="w-3 h-3" />
                        {c.latitude.toFixed(4)}, {c.longitude.toFixed(4)} • {c.radiusMeters}m radius
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      <HotspotsSection />
    </div>
  );
}

const SAMPLE_PROMPTS = [
  'Summarize P1 critical infrastructure risks and priority actions',
  'Which areas show geospatial DBSCAN clusters needing inspection?',
  'Check duplicate report patterns and evidence integrity status',
];

export function DecisionSupportPage() {
  const [query, setQuery] = useState(SAMPLE_PROMPTS[0]);
  const [queryError, setQueryError] = useState<string | null>(null);
  const [briefing, setBriefing] = useState<AgentBriefing | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const runQuery = async (text: string) => {
    if (loading) return;
    const msg = validatePromptQuery(text, 2, 500);
    setQueryError(msg);
    if (msg) return;

    setLoading(true);
    setError(null);
    try {
      const data = await apiRequest<{ briefing: AgentBriefing }>('/operations/agent/query', {
        method: 'POST',
        body: JSON.stringify({ query: text.trim() }),
      });
      setBriefing(data.briefing);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to generate decision support briefing.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <p className="scip-eyebrow">Decision support</p>
        <h1 className="scip-page-title mt-1.5">Decision Support Agent</h1>
        <p className="scip-page-subtitle">
          Permission-checked analytical agent synthesizing live database counts, risk scoring, and DBSCAN clusters within your RBAC scope.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        {SAMPLE_PROMPTS.map((p) => (
          <button
            key={p}
            type="button"
            disabled={loading}
            onClick={() => {
              setQuery(p);
              setQueryError(null);
              void runQuery(p);
            }}
            className="rounded-md border border-line bg-white px-3 py-1.5 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            {p}
          </button>
        ))}
      </div>

      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void runQuery(query);
        }}
        className="space-y-1"
      >
        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            aria-label="Decision agent query"
            aria-invalid={Boolean(queryError)}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onBlur={() => setQueryError(validatePromptQuery(query, 2, 500))}
            placeholder="Ask an operational intelligence question..."
            className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
          />
          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-gradient-to-b from-navy-800 to-navy-950 px-4 py-2 text-sm font-medium text-white hover:from-navy-700 hover:to-navy-900 disabled:opacity-50"
          >
            <Send className="w-3.5 h-3.5" />
            {loading ? 'Analyzing…' : 'Run Briefing'}
          </button>
        </div>
        <FieldError message={queryError} />
      </form>

      {error && <ErrorAlert message={error} />}

      {briefing && (
        <div className="space-y-4">
          <div className="rounded-lg border border-line bg-white p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Cpu className="w-4 h-4 text-[#0F766E]" />
                <span className="text-sm font-semibold text-navy-950">Executive Briefing</span>
              </div>
              <span className="rounded bg-slate-100 border border-line px-2 py-0.5 text-[11px] font-medium text-slate-700">
                {briefing.isLocalFallback
                  ? 'Deterministic Local Engine (No External LLM)'
                  : `Model: ${briefing.modelUsed}`}
              </span>
            </div>
            <p className="text-sm text-slate-700 leading-relaxed">{briefing.executiveSummary}</p>
            <div className="text-xs text-slate-500">
              Briefing Confidence: {Math.round(briefing.confidence * 100)}% • Generated{' '}
              {new Date(briefing.timestamp).toLocaleTimeString()}
            </div>
          </div>

          <div className="grid md:grid-cols-3 gap-4">
            {briefing.toolResults.map((tool) => (
              <div key={tool.toolName} className="rounded-lg border border-line bg-white p-4 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-navy-950">{tool.toolName}</span>
                  <span className="text-slate-400 tabular-nums">{tool.executionTimeMs}ms</span>
                </div>
                <p className="text-xs text-slate-700">{tool.summary}</p>
                <ul className="text-[11px] text-slate-600 list-disc pl-4 space-y-1">
                  {tool.highlights.map((h) => (
                    <li key={h}>{h}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>

          <div className="rounded-lg border border-line bg-white p-5 space-y-2">
            <h2 className="text-sm font-semibold text-navy-950">Recommended Human Actions</h2>
            <ul className="text-xs text-slate-700 list-disc pl-4 space-y-1">
              {briefing.recommendedActions.map((a) => (
                <li key={a}>{a}</li>
              ))}
            </ul>
            <div className="pt-2 border-t border-slate-100 flex items-start gap-2 text-[11px] text-slate-500">
              <ShieldCheck className="w-4 h-4 text-[#0F766E] shrink-0" />
              <span>{briefing.uncertaintyDisclaimer}</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
