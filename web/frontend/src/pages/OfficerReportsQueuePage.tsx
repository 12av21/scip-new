import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { apiRequest } from '../lib/api';
import { ErrorAlert, EmptyState } from '../components/UiPrimitives';
import { HumanDecisionPanel } from '../components/HumanDecisionPanel';
import { useAuth } from '../context/AuthContext';

interface OfficerReport {
  reportId: string;
  title: string;
  description: string;
  category: string;
  location: string;
  submittedAt: string;
  status: string;
  assessmentStatus: 'assessed' | 'pending';
  priority: 'P0' | 'P1' | 'P2' | 'P3' | null;
  severity: string | null;
  urgency: string | null;
  confidence: number | null;
  assessmentTimestamp: string | null;
  assessmentExplanation: string | null;
}

interface ResponseShape {
  items: OfficerReport[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
}

export function OfficerReportsQueuePage() {
  const { user } = useAuth();
  const [searchParams] = useSearchParams();
  const paramId = searchParams.get('id');
  const [items, setItems] = useState<OfficerReport[]>([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 25, total: 0, totalPages: 1 });
  const [status, setStatus] = useState('');
  const [priority, setPriority] = useState('');
  const [assessmentFilter, setAssessmentFilter] = useState('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedReport, setSelectedReport] = useState<OfficerReport | null>(null);

  const load = async (page = 1) => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      params.set('page', String(page));
      params.set('limit', String(pagination.limit));
      if (status) params.set('status', status);
      if (search) params.set('search', search);
      if (priority) params.set('priority', priority);
      const data = await apiRequest<ResponseShape>(`/officer/reports?${params.toString()}`);
      let filtered = data.items;
      if (assessmentFilter) filtered = filtered.filter((r) => r.assessmentStatus === assessmentFilter);
      if (priority) filtered = filtered.filter((r) => r.priority === priority);
      filtered.sort((a, b) => {
        const order = { P0: 0, P1: 1, P2: 2, P3: 3 } as Record<string, number>;
        return (order[a.priority ?? 'P3'] ?? 4) - (order[b.priority ?? 'P3'] ?? 4);
      });
      setItems(filtered);
      setPagination(data.pagination);
      // Deep link support (e.g. representative reports from hotspot detail):
      // preselect the requested report when it is in the loaded page.
      if (paramId) {
        const match = filtered.find((r) => r.reportId === paramId);
        if (match) setSelectedReport(match);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load officer reports.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="space-y-5">
      <div>
        <p className="scip-eyebrow">Field operations</p>
        <h1 className="scip-page-title mt-1.5">Officer Report Queue</h1>
        <p className="scip-page-subtitle">Prioritized citizen reports awaiting human operational decisions.</p>
      </div>
      <div className="scip-card flex flex-wrap items-center gap-2 p-3 sm:p-4">
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search"
          aria-label="Search officer reports"
          maxLength={120}
          className="scip-input min-w-[10rem] flex-1 sm:flex-none sm:w-56"
        />
        <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter by status" className="scip-input w-auto text-sm">
          <option value="">All statuses</option>
          <option value="submitted">Submitted</option>
          <option value="triaged">Triaged</option>
          <option value="in_progress">In Progress</option>
          <option value="resolved">Resolved</option>
        </select>
        <select value={priority} onChange={(e) => setPriority(e.target.value)} aria-label="Filter by priority" className="scip-input w-auto text-sm">
          <option value="">All priorities</option>
          <option value="P0">P0</option>
          <option value="P1">P1</option>
          <option value="P2">P2</option>
          <option value="P3">P3</option>
        </select>
        <select value={assessmentFilter} onChange={(e) => setAssessmentFilter(e.target.value)} aria-label="Filter by assessment status" className="scip-input w-auto text-sm">
          <option value="">All assessments</option>
          <option value="assessed">Assessed</option>
          <option value="pending">Pending</option>
        </select>
        <button type="button" onClick={() => void load(1)} className="scip-btn-primary px-4 py-2.5 text-sm">Apply</button>
      </div>
      {error && <ErrorAlert message={error} onRetry={() => void load(pagination.page)} />}
      {loading ? (
        <div>Loading...</div>
      ) : items.length === 0 ? (
        <EmptyState title="No reports" description="No officer reports found." />
      ) : (
        <div className="space-y-3">
          {items.map((r) => (
            <div
              key={r.reportId}
              className={`scip-card-hover cursor-pointer border-l-[3px] p-4 sm:p-5 ${
                selectedReport?.reportId === r.reportId ? 'border-l-teal-brand bg-teal-brand/[0.05]' : 'border-l-transparent'
              }`}
              onClick={() => void setSelectedReport(r)}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-xs font-semibold text-slate-brand">{r.reportId}</span>
                <span className="rounded-full border border-line bg-surface px-2 py-0.5 text-[11px] font-bold capitalize text-slate-brand">{r.status}</span>
              </div>
              <div className="mt-1.5 text-[15px] font-bold text-navy-950">{r.title}</div>
              <div className="text-xs text-slate-brand mt-0.5">{r.category} • {r.location}</div>
              <div className="text-xs text-slate-400 mt-1">{new Date(r.submittedAt).toLocaleString()}</div>
              <div className="text-xs font-medium text-navy-950 mt-2">
                {r.assessmentStatus === 'pending'
                  ? 'Pending assessment'
                  : `${r.priority} (AI recommendation) • Severity: ${r.severity} • Urgency: ${r.urgency} • Confidence: ${r.confidence}`}
              </div>
              {r.assessmentExplanation && <div className="text-xs text-slate-brand mt-1 leading-relaxed">{r.assessmentExplanation}</div>}
            </div>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3 text-xs font-medium text-slate-brand">
        <span>Page {pagination.page} of {pagination.totalPages} ({pagination.total} total)</span>
        {pagination.page > 1 && <button type="button" onClick={() => void load(pagination.page - 1)} className="scip-btn-secondary px-3 py-1.5 text-xs">Prev</button>}
        {pagination.page < pagination.totalPages && <button type="button" onClick={() => void load(pagination.page + 1)} className="scip-btn-secondary px-3 py-1.5 text-xs">Next</button>}
      </div>
      {selectedReport && (
        <div className="scip-card mt-6 p-5 sm:p-6">
          <h3 className="mb-3 text-base font-bold text-navy-950">Decision Review: {selectedReport.reportId}</h3>
          <HumanDecisionPanel
            reportId={selectedReport.reportId}
            aiPriority={selectedReport.priority ?? null}
            canDecide={Boolean(user)}
          />
          <button type="button" className="scip-btn-secondary mt-4 px-3.5 py-2 text-xs" onClick={() => void setSelectedReport(null)}>
            Close decision review
          </button>
        </div>
      )}
    </div>
  );
}
