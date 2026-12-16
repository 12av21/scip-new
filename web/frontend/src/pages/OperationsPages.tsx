import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ClipboardCheck,
  Download,
  FileSpreadsheet,
  MapPin,
  ShieldAlert,
} from 'lucide-react';
import { ApiError, apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import type {
  Department,
  Incident,
  IncidentStatus,
  InspectionRecord,
  IntelligenceSummaryPayload,
  PredictiveAnalysisPayload,
  Report,
  RiskScore,
  User,
} from '../types';
import { REPORT_CATEGORIES } from '../types';
import { EmptyState, ErrorAlert, FieldError, PriorityBadge, StatusBadge, UrgencyBadge } from '../components/UiPrimitives';
import { getAllowedIncidentTransitions, validateRequiredText } from '../lib/validation';
import { DepartmentPerformanceDashboard } from '../components/DepartmentPerformanceDashboard';

interface AnalyticsPayload {
  totals: {
    reports: number;
    incidents: number;
    clusters: number;
    p1Critical: number;
    resolvedReports: number;
  };
  categoryBreakdown: Array<{ category: string; code: string; count: number }>;
  statusBreakdown: Array<{ status: string; count: number }>;
  dataQuality: {
    gpsVerifiedCount: number;
    manualMapCount: number;
    presetOrPartialCount: number;
    avgGeographicConfidence: number;
  };
  clusters: Array<{
    clusterId: string;
    category: string;
    latitude: number;
    longitude: number;
    radiusMeters: number;
    reportIds: string[];
    reportCount: number;
    suggestedTitle: string;
    severity: string;
    priority: string;
    confidence: number;
    evidence: string[];
    timeSpanHours: number;
  }>;
  modelMetrics: {
    accuracy: number;
    precision: number;
    recall: number;
    f1Score: number;
    sampleCount: number;
    limitationsWarning: string;
  };
}

export function OperationsOverviewPage() {
  const { user } = useAuth();
  const [analytics, setAnalytics] = useState<AnalyticsPayload | null>(null);
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const [aData, iData] = await Promise.all([
        apiRequest<AnalyticsPayload>('/operations/analytics'),
        apiRequest<{ incidents: Incident[] }>('/operations/incidents'),
      ]);
      setAnalytics(aData);
      setIncidents(iData.incidents);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Unable to load operations overview.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  if (loading) {
    return <div className="py-12 text-sm text-slate-500">Loading operations workspace…</div>;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="scip-eyebrow">Operations</p>
          <h1 className="scip-page-title mt-1.5">Operations Overview</h1>
          <p className="scip-page-subtitle">
            Scoped view for {user?.name} ({user?.departmentName ?? user?.role.replace(/_/g, ' ')})
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            to="/operations/incidents"
            className="scip-btn-primary px-4 py-2.5 text-sm"
          >
            Review Incidents
          </Link>
          <Link
            to="/operations/decision-support"
            className="scip-btn-secondary px-4 py-2.5 text-sm"
          >
            Decision Agent
          </Link>
        </div>
      </div>

      {error && <ErrorAlert message={error} onRetry={() => void load()} />}

      {analytics && (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          {[
            { label: 'Scoped Observations', value: analytics.totals.reports },
            { label: 'Active Incidents', value: analytics.totals.incidents },
            { label: 'P1 Critical Open', value: analytics.totals.p1Critical },
            { label: 'DBSCAN Clusters', value: analytics.totals.clusters },
            { label: 'Resolved Cases', value: analytics.totals.resolvedReports },
          ].map((stat) => (
            <div key={stat.label} className="scip-card-hover p-4 sm:p-5">
              <div className="text-[1.65rem] font-bold leading-none tracking-tight text-navy-950 tabular-nums">{stat.value}</div>
              <div className="mt-2 text-xs font-semibold text-slate-brand">{stat.label}</div>
            </div>
          ))}
        </div>
      )}

      <div className="rounded-lg border border-line bg-white overflow-hidden">
        <div className="px-4 py-3 border-b border-line flex items-center justify-between">
          <h2 className="text-sm font-semibold text-navy-950">Priority Incident Queue</h2>
          <Link to="/operations/incidents" className="text-xs font-medium text-teal-brand-dark hover:underline">
            View all
          </Link>
        </div>
        {incidents.length === 0 ? (
          <div className="p-6">
            <EmptyState
              title="No active incidents in your scope"
              description="Incidents assigned to your role or department appear here when created or clustered."
            />
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {incidents.slice(0, 6).map((inc) => (
              <Link
                key={inc.id}
                to={`/operations/incidents/${encodeURIComponent(inc.id)}`}
                className="block p-4 hover:bg-slate-50 transition-colors"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 text-xs text-slate-500">
                      <span className="font-mono">{inc.id}</span>
                      <span>•</span>
                      <span>{inc.category}</span>
                      {inc.isAIGenerated && !inc.humanReviewed && (
                        <span className="rounded bg-amber-50 border border-amber-200 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                          AI Proposed — Needs Review
                        </span>
                      )}
                    </div>
                    <div className="text-sm font-medium text-navy-950 truncate">{inc.title}</div>
                    <div className="text-xs text-slate-500 flex items-center gap-1">
                      <MapPin className="w-3.5 h-3.5" />
                      {inc.locationName} ({inc.reportIds.length} report{inc.reportIds.length === 1 ? '' : 's'})
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <PriorityBadge priority={inc.priority} />
                    <StatusBadge status={inc.status} />
                  </div>
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function OperationsIncidentsPage() {
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [statusFilter, setStatusFilter] = useState('');
  const [priorityFilter, setPriorityFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (statusFilter) qs.set('status', statusFilter);
      if (priorityFilter) qs.set('priority', priorityFilter);
      const data = await apiRequest<{ incidents: Incident[] }>(
        `/operations/incidents${qs.toString() ? `?${qs.toString()}` : ''}`
      );
      setIncidents(data.incidents);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Unable to load incidents.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusFilter, priorityFilter]);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="scip-page-title">Incidents & AI Clusters</h1>
        <p className="text-xs text-slate-500 mt-0.5">
          AI-proposed incidents require human confirmation before field dispatch or closure.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-navy-950"
        >
          <option value="">All Statuses</option>
          {['potential', 'under_review', 'confirmed', 'in_progress', 'resolved', 'closed', 'dismissed'].map((s) => (
            <option key={s} value={s}>
              {s.replace(/_/g, ' ')}
            </option>
          ))}
        </select>

        <select
          value={priorityFilter}
          onChange={(e) => setPriorityFilter(e.target.value)}
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-navy-950"
        >
          <option value="">All Priorities</option>
          {['P1_CRITICAL', 'P2_HIGH', 'P3_MEDIUM', 'P4_LOW'].map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
      </div>

      {error && <ErrorAlert message={error} onRetry={() => void load()} />}

      {loading ? (
        <div className="py-10 text-sm text-slate-500">Loading incidents…</div>
      ) : incidents.length === 0 ? (
        <EmptyState title="No matching incidents" description="Adjust filters or verify department assignment scope." />
      ) : (
        <div className="rounded-lg border border-line bg-white divide-y divide-slate-200">
          {incidents.map((inc) => (
            <Link
              key={inc.id}
              to={`/operations/incidents/${encodeURIComponent(inc.id)}`}
              className="block p-4 hover:bg-slate-50 transition-colors"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1 max-w-2xl">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <span className="font-mono">{inc.id}</span>
                    <span>•</span>
                    <span>{inc.category}</span>
                    {inc.isAIGenerated && !inc.humanReviewed && (
                      <span className="rounded bg-amber-50 border border-amber-200 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                        AI Proposed — Unverified
                      </span>
                    )}
                  </div>
                  <div className="text-sm font-semibold text-navy-950">{inc.title}</div>
                  <p className="text-xs text-slate-600 line-clamp-2">{inc.description}</p>
                  <div className="text-[11px] text-slate-500">
                    {inc.locationName} • {inc.reportIds.length} linked report(s) • Dept:{' '}
                    {inc.assignedDepartmentName ?? 'Unassigned'} • Officer: {inc.assignedOfficerName ?? 'Unassigned'}
                  </div>
                </div>
                <div className="flex flex-col items-end gap-1.5 shrink-0">
                  <div className="flex items-center gap-2">
                    <PriorityBadge priority={inc.priority} />
                    <StatusBadge status={inc.status} />
                  </div>
                  <div className="text-[11px] text-slate-500 tabular-nums">
                    Confidence {Math.round(inc.confidence * 100)}% • Geo {Math.round(inc.geographicConfidence * 100)}%
                  </div>
                </div>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

export function OperationsIncidentDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const [incident, setIncident] = useState<Incident | null>(null);
  const [linkedReports, setLinkedReports] = useState<Report[]>([]);
  const [inspections, setInspections] = useState<InspectionRecord[]>([]);
  const [riskScore, setRiskScore] = useState<RiskScore | null>(null);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [officers, setOfficers] = useState<User[]>([]);

  const [reviewStatus, setReviewStatus] = useState<IncidentStatus>('confirmed');
  const [notes, setNotes] = useState('');
  const [reviewFieldErrors, setReviewFieldErrors] = useState<Record<string, string>>({});
  const [assignedDepartmentId, setAssignedDepartmentId] = useState('');
  const [assignedOfficerId, setAssignedOfficerId] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const canReview = user && ['officer', 'dept_officer', 'authority', 'admin'].includes(user.role);

  const load = async () => {
    if (!id) return;
    setLoading(true);
    setError(null);
    try {
      const [detail, deptData, officerData] = await Promise.all([
        apiRequest<{
          incident: Incident;
          linkedReports: Report[];
          inspections: InspectionRecord[];
          riskScore: RiskScore;
        }>(`/operations/incidents/${encodeURIComponent(id)}`),
        apiRequest<{ departments: Department[] }>('/departments'),
        apiRequest<{ officers: User[] }>('/operations/officers'),
      ]);
      setIncident(detail.incident);
      setLinkedReports(detail.linkedReports);
      setInspections(detail.inspections);
      setRiskScore(detail.riskScore);
      setDepartments(deptData.departments);
      setOfficers(officerData.officers);
      setReviewStatus(detail.incident.status === 'potential' ? 'confirmed' : detail.incident.status);
      setAssignedDepartmentId(detail.incident.assignedDepartmentId ?? '');
      setAssignedOfficerId(detail.incident.assignedOfficerId ?? '');
      setNotes(detail.incident.reviewNotes ?? '');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Unable to load incident details.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const handleReviewSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!id || !incident || submitting) return;
    const notesErr = validateRequiredText(notes, 'Verification / resolution notes', 2, 1000);
    const allowedStatuses = getAllowedIncidentTransitions(incident.status);
    const statusErr = allowedStatuses.includes(reviewStatus)
      ? null
      : `Cannot transition incident directly from ${incident.status} to ${reviewStatus}.`;
    const errs: Record<string, string> = {};
    if (notesErr) errs.notes = notesErr;
    if (statusErr) errs.status = statusErr;
    setReviewFieldErrors(errs);
    if (Object.keys(errs).length > 0) return;

    setSubmitting(true);
    setError(null);
    setFeedback(null);
    try {
      const data = await apiRequest<{ incident: Incident }>(
        `/operations/incidents/${encodeURIComponent(id)}/review`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            status: reviewStatus,
            notes: notes.trim(),
            assignedDepartmentId: assignedDepartmentId || null,
            assignedOfficerId: assignedOfficerId || null,
          }),
        }
      );
      setIncident(data.incident);
      setFeedback('Human review and assignment saved.');
      await load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Unable to update incident review.');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return <div className="py-10 text-sm text-slate-500">Loading incident dossier…</div>;
  }

  if (error && !incident) {
    return <ErrorAlert message={error} onRetry={() => void load()} />;
  }

  if (!incident) return null;

  return (
    <div className="space-y-6">
      <Link to="/operations/incidents" className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-navy-950">
        <ArrowLeft className="w-3.5 h-3.5" />
        Back to Incidents
      </Link>

      {error && <ErrorAlert message={error} />}
      {feedback && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{feedback}</span>
        </div>
      )}

      <div className="rounded-lg border border-line bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="text-xs font-mono text-slate-500">{incident.id}</div>
            <h1 className="text-lg font-semibold text-navy-950 mt-0.5">{incident.title}</h1>
            <p className="text-xs text-slate-500 mt-1">
              {incident.category} • {incident.locationName} ({incident.latitude.toFixed(4)}, {incident.longitude.toFixed(4)})
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <PriorityBadge priority={incident.priority} />
            <UrgencyBadge urgency={incident.severity} />
            <StatusBadge status={incident.status} />
          </div>
        </div>

        <p className="text-sm text-slate-700 leading-relaxed">{incident.description}</p>

        <div className="grid sm:grid-cols-4 gap-3 pt-2 border-t border-slate-100 text-xs">
          <div>
            <span className="text-slate-500 block">Human Review</span>
            <span className="font-medium text-navy-950">
              {incident.humanReviewed ? `Reviewed by ${incident.reviewedBy ?? 'Officer'}` : 'Pending Verification'}
            </span>
          </div>
          <div>
            <span className="text-slate-500 block">Department</span>
            <span className="font-medium text-navy-950">{incident.assignedDepartmentName ?? 'Unassigned'}</span>
          </div>
          <div>
            <span className="text-slate-500 block">Field Officer</span>
            <span className="font-medium text-navy-950">{incident.assignedOfficerName ?? 'Unassigned'}</span>
          </div>
          <div>
            <span className="text-slate-500 block">Confidence / Geo</span>
            <span className="font-medium text-navy-950 tabular-nums">
              {Math.round(incident.confidence * 100)}% / {Math.round(incident.geographicConfidence * 100)}%
            </span>
          </div>
        </div>
      </div>

      <div className="grid lg:grid-cols-2 gap-6">
        {riskScore && (
          <div className="rounded-lg border border-line bg-white p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-navy-950">Explainable Risk Breakdown</h2>
              <span className="text-sm font-semibold text-teal-brand-dark tabular-nums">{riskScore.score}/100</span>
            </div>
            <p className="text-xs text-slate-600">{riskScore.explanation}</p>
            <div className="space-y-2.5 pt-1">
              {riskScore.factors.map((f) => (
                <div key={f.factor} className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="font-medium text-navy-950">{f.factor}</span>
                    <span className="text-slate-500 tabular-nums">
                      {Math.round(f.score)}/100 (weight {Math.round(f.weight * 100)}%)
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-b from-teal-brand to-teal-brand-dark"
                      style={{ width: `${Math.min(100, Math.max(4, Math.round(f.score)))}%` }}
                    />
                  </div>
                  <div className="text-[11px] text-slate-500">{f.description}</div>
                </div>
              ))}
            </div>
          </div>
        )}

        {canReview ? (
          <form noValidate onSubmit={handleReviewSubmit} className="rounded-lg border border-line bg-white p-5 space-y-3.5">
            <div className="flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-teal-brand-dark" />
              <h2 className="text-sm font-semibold text-navy-950">Human Verification & Assignment</h2>
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="incident-review-status" className="block text-xs font-medium text-slate-700 mb-1">Decision Status</label>
                <select
                  id="incident-review-status"
                  value={reviewStatus}
                  onChange={(e) => setReviewStatus(e.target.value as IncidentStatus)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                >
                  {getAllowedIncidentTransitions(incident.status).map((s) => (
                    <option key={s} value={s}>
                      {s.replace(/_/g, ' ')}
                    </option>
                  ))}
                </select>
                <FieldError message={reviewFieldErrors.status} />
              </div>
              <div>
                <label htmlFor="incident-review-dept" className="block text-xs font-medium text-slate-700 mb-1">Assign Department</label>
                <select
                  id="incident-review-dept"
                  value={assignedDepartmentId}
                  onChange={(e) => setAssignedDepartmentId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                >
                  <option value="">Keep current</option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.code} — {d.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="incident-review-officer" className="block text-xs font-medium text-slate-700 mb-1">Assign Field Officer</label>
              <select
                id="incident-review-officer"
                value={assignedOfficerId}
                onChange={(e) => setAssignedOfficerId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
              >
                <option value="">Unassigned / Keep current</option>
                {officers.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name} ({o.role.replace(/_/g, ' ')})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="incident-review-notes" className="block text-xs font-medium text-slate-700 mb-1">Verification / Resolution Notes</label>
              <textarea
                id="incident-review-notes"
                rows={3}
                aria-invalid={Boolean(reviewFieldErrors.notes)}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                onBlur={() =>
                  setReviewFieldErrors((p) => {
                    const next = { ...p };
                    const msg = validateRequiredText(notes, 'Verification / resolution notes', 2, 1000);
                    if (msg) next.notes = msg;
                    else delete next.notes;
                    return next;
                  })
                }
                placeholder="Document site verification findings, crew dispatch, or closure evidence..."
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
              />
              <FieldError message={reviewFieldErrors.notes} />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-gradient-to-b from-navy-800 to-navy-950 px-4 py-2 text-xs font-medium text-white hover:from-navy-700 hover:to-navy-900 disabled:opacity-50"
            >
              {submitting ? 'Saving…' : 'Record Human Decision'}
            </button>
          </form>
        ) : (
          <div className="rounded-lg border border-line bg-white p-5 text-xs text-slate-600">
            Read-only analyst scope. Operational verification actions require Officer, Department Officer, Authority, or Admin credentials.
          </div>
        )}
      </div>

      {/* Linked Reports */}
      <div className="rounded-lg border border-line bg-white p-5 space-y-3">
        <h2 className="text-sm font-semibold text-navy-950">Linked Citizen Observations ({linkedReports.length})</h2>
        {linkedReports.length === 0 ? (
          <p className="text-xs text-slate-500">No linked observations found.</p>
        ) : (
          <div className="divide-y divide-slate-200">
            {linkedReports.map((r) => (
              <div key={r.id} className="py-3 flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="text-xs font-mono text-slate-500">
                    {r.id} • {r.citizenName} ({r.locationSource})
                  </div>
                  <div className="text-sm font-medium text-navy-950">{r.title}</div>
                  <p className="text-xs text-slate-600 mt-0.5">{r.description}</p>
                </div>
                <div className="flex items-center gap-2">
                  <UrgencyBadge urgency={r.urgency} />
                  <StatusBadge status={r.status} />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Inspections */}
      <div className="rounded-lg border border-line bg-white p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-navy-950">Field Inspection Records ({inspections.length})</h2>
          <Link to="/operations/assignments" className="text-xs font-medium text-teal-brand-dark hover:underline">
            Log / Verify Inspections
          </Link>
        </div>
        {inspections.length === 0 ? (
          <p className="text-xs text-slate-500">No physical field inspections logged for this incident yet.</p>
        ) : (
          <div className="space-y-3">
            {inspections.map((ins) => (
              <div key={ins.id} className="rounded-md border border-line bg-slate-50 p-3.5 text-xs space-y-1">
                <div className="flex flex-wrap justify-between gap-2">
                  <span className="font-semibold text-navy-950">
                    {ins.id} — {ins.officerName} ({ins.verifiedStatus.replace(/_/g, ' ')})
                  </span>
                  <span className={ins.departmentVerified ? 'text-emerald-700 font-medium' : 'text-amber-700 font-medium'}>
                    {ins.departmentVerified ? `Dept Verified (${ins.verifiedByOfficerName ?? ''})` : 'Pending Dept Verification'}
                  </span>
                </div>
                <p className="text-slate-700">{ins.observations}</p>
                <p className="text-slate-500">Recommended action: {ins.recommendedAction}</p>
                {ins.departmentRemarks && <p className="text-emerald-800">Desk remarks: {ins.departmentRemarks}</p>}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function OperationsAssignmentsPage() {
  const { user } = useAuth();
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [inspections, setInspections] = useState<InspectionRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [incidentId, setIncidentId] = useState('');
  const [verifiedStatus, setVerifiedStatus] = useState<'verified_match' | 'partial' | 'disputed'>('verified_match');
  const [observations, setObservations] = useState('');
  const [recommendedAction, setRecommendedAction] = useState('');
  const [checklist, setChecklist] = useState({
    physicalVerification: true,
    safetyHazardAssessed: true,
    structuralDamageChecked: false,
    utilityImpactVerified: true,
  });

  const [verifyTargetId, setVerifyTargetId] = useState<string | null>(null);
  const [verifyRemarks, setVerifyRemarks] = useState('');
  const [inspectionErrors, setInspectionErrors] = useState<Record<string, string>>({});
  const [submittingInspection, setSubmittingInspection] = useState(false);
  const [verifyingInspection, setVerifyingInspection] = useState(false);

  const canLogInspection = user && (user.role === 'officer' || user.role === 'admin');
  const canVerifyInspection = user && ['dept_officer', 'authority', 'admin'].includes(user.role);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const [incData, insData] = await Promise.all([
        apiRequest<{ incidents: Incident[] }>('/operations/incidents'),
        apiRequest<{ inspections: InspectionRecord[] }>('/operations/inspections'),
      ]);
      setIncidents(incData.incidents);
      setInspections(insData.inspections);
      if (!incidentId && incData.incidents.length > 0) {
        setIncidentId(incData.incidents[0].id);
      }
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Unable to load inspection records.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submitInspection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingInspection) return;
    const obsErr = validateRequiredText(observations, 'Field observations', 8, 1500);
    const actErr = validateRequiredText(recommendedAction, 'Recommended engineering action', 5, 500);
    const errs: Record<string, string> = {};
    if (!incidentId) errs.incidentId = 'Select an incident.';
    if (obsErr) errs.observations = obsErr;
    if (actErr) errs.recommendedAction = actErr;
    setInspectionErrors(errs);
    if (Object.keys(errs).length > 0) return;

    setSubmittingInspection(true);
    setError(null);
    setNotice(null);
    try {
      await apiRequest('/operations/inspections', {
        method: 'POST',
        body: JSON.stringify({
          incidentId,
          verifiedStatus,
          observations: observations.trim(),
          recommendedAction: recommendedAction.trim(),
          checklist,
          evidencePhotos: [],
        }),
      });
      setObservations('');
      setRecommendedAction('');
      setInspectionErrors({});
      setNotice('Field inspection docket submitted.');
      await load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Unable to submit inspection.');
    } finally {
      setSubmittingInspection(false);
    }
  };

  const submitVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!verifyTargetId || verifyingInspection) return;
    const remErr = validateRequiredText(verifyRemarks, 'Verification remarks', 2, 1000);
    if (remErr) {
      setInspectionErrors((p) => ({ ...p, verifyRemarks: remErr }));
      return;
    }
    setVerifyingInspection(true);
    setError(null);
    setNotice(null);
    try {
      await apiRequest(`/operations/inspections/${encodeURIComponent(verifyTargetId)}/verify`, {
        method: 'PATCH',
        body: JSON.stringify({ remarks: verifyRemarks.trim() }),
      });
      setVerifyTargetId(null);
      setVerifyRemarks('');
      setInspectionErrors({});
      setNotice('Inspection docket verified at department desk.');
      await load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Unable to verify inspection.');
    } finally {
      setVerifyingInspection(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="scip-page-title">Field Inspections & Department Desk</h1>
        <p className="text-xs text-slate-500 mt-0.5">
          Structured site verification checklists logged by Field Officers and signed off by Department Desk Officers.
        </p>
      </div>

      {error && <ErrorAlert message={error} onRetry={() => void load()} />}
      {notice && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800">
          {notice}
        </div>
      )}

      {canLogInspection && incidents.length > 0 && (
        <form noValidate onSubmit={submitInspection} className="rounded-lg border border-line bg-white p-5 space-y-4">
          <div className="flex items-center gap-2">
            <ClipboardCheck className="w-4 h-4 text-teal-brand-dark" />
            <h2 className="text-sm font-semibold text-navy-950">Submit Field Inspection Checklist</h2>
          </div>

          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="insp-incident" className="block text-xs font-medium text-slate-700 mb-1">Target Incident</label>
              <select
                id="insp-incident"
                value={incidentId}
                onChange={(e) => setIncidentId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
              >
                {incidents.map((inc) => (
                  <option key={inc.id} value={inc.id}>
                    {inc.id} — {inc.title}
                  </option>
                ))}
              </select>
              <FieldError message={inspectionErrors.incidentId} />
            </div>
            <div>
              <label htmlFor="insp-outcome" className="block text-xs font-medium text-slate-700 mb-1">Ground Match Outcome</label>
              <select
                id="insp-outcome"
                value={verifiedStatus}
                onChange={(e) => setVerifiedStatus(e.target.value as 'verified_match' | 'partial' | 'disputed')}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
              >
                <option value="verified_match">Verified Match</option>
                <option value="partial">Partial Match</option>
                <option value="disputed">Disputed / False Alarm</option>
              </select>
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-2 text-xs text-slate-700">
            {(
              [
                ['physicalVerification', 'Physical site location verified'],
                ['safetyHazardAssessed', 'Public safety hazard perimeter assessed'],
                ['structuralDamageChecked', 'Structural / road integrity checked'],
                ['utilityImpactVerified', 'Water / power / drain utility impact checked'],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="flex items-center gap-2 rounded border border-line px-3 py-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={checklist[key]}
                  onChange={(e) => setChecklist((c) => ({ ...c, [key]: e.target.checked }))}
                />
                <span>{label}</span>
              </label>
            ))}
          </div>

          <div>
            <label htmlFor="insp-observations" className="block text-xs font-medium text-slate-700 mb-1">Field Observations</label>
            <textarea
              id="insp-observations"
              rows={2}
              aria-invalid={Boolean(inspectionErrors.observations)}
              value={observations}
              onChange={(e) => setObservations(e.target.value)}
              onBlur={() =>
                setInspectionErrors((p) => {
                  const next = { ...p };
                  const m = validateRequiredText(observations, 'Field observations', 8, 1500);
                  if (m) next.observations = m;
                  else delete next.observations;
                  return next;
                })
              }
              placeholder="Describe exact ground conditions, measurements, and hazards..."
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
            />
            <FieldError message={inspectionErrors.observations} />
          </div>

          <div>
            <label htmlFor="insp-action" className="block text-xs font-medium text-slate-700 mb-1">Recommended Engineering Action</label>
            <input
              id="insp-action"
              type="text"
              aria-invalid={Boolean(inspectionErrors.recommendedAction)}
              value={recommendedAction}
              onChange={(e) => setRecommendedAction(e.target.value)}
              onBlur={() =>
                setInspectionErrors((p) => {
                  const next = { ...p };
                  const m = validateRequiredText(recommendedAction, 'Recommended engineering action', 5, 500);
                  if (m) next.recommendedAction = m;
                  else delete next.recommendedAction;
                  return next;
                })
              }
              placeholder="e.g., Deploy sump pump crew and barricade 15m perimeter"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
            />
            <FieldError message={inspectionErrors.recommendedAction} />
          </div>

          <button
            type="submit"
            disabled={submittingInspection}
            className="rounded-lg bg-gradient-to-b from-teal-brand to-teal-brand-dark px-4 py-2 text-xs font-medium text-white hover:brightness-105 disabled:opacity-50"
          >
            {submittingInspection ? 'Submitting…' : 'Log Field Inspection'}
          </button>
        </form>
      )}

      {loading ? (
        <div className="py-8 text-sm text-slate-500">Loading inspection dockets…</div>
      ) : inspections.length === 0 ? (
        <EmptyState title="No inspection dockets yet" description="Field officer site verification records will appear here." />
      ) : (
        <div className="space-y-3">
          {inspections.map((ins) => (
            <div key={ins.id} className="rounded-lg border border-line bg-white p-4 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-mono text-slate-500">
                  {ins.id} • Incident {ins.incidentId} • Officer {ins.officerName}
                </div>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium border ${
                    ins.departmentVerified
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-amber-50 text-amber-800 border-amber-200'
                  }`}
                >
                  {ins.departmentVerified ? 'Department Verified' : 'Awaiting Desk Sign-Off'}
                </span>
              </div>
              <p className="text-xs text-slate-700">{ins.observations}</p>
              <p className="text-xs text-slate-500">Recommended action: {ins.recommendedAction}</p>
              {ins.departmentRemarks && (
                <p className="text-xs text-emerald-800">
                  Verified by {ins.verifiedByOfficerName}: {ins.departmentRemarks}
                </p>
              )}

              {canVerifyInspection && !ins.departmentVerified && (
                <div className="pt-2 border-t border-slate-100">
                  {verifyTargetId === ins.id ? (
                    <form noValidate onSubmit={submitVerify} className="space-y-1">
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          type="text"
                          aria-label="Verification remarks"
                          value={verifyRemarks}
                          onChange={(e) => setVerifyRemarks(e.target.value)}
                          placeholder="Department desk verification remarks..."
                          className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                        />
                        <button
                          type="submit"
                          disabled={verifyingInspection}
                          className="rounded-lg bg-gradient-to-b from-navy-800 to-navy-950 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
                        >
                          {verifyingInspection ? 'Signing Off…' : 'Confirm Sign-Off'}
                        </button>
                        <button
                          type="button"
                          disabled={verifyingInspection}
                          onClick={() => {
                            setVerifyTargetId(null);
                            setInspectionErrors({});
                          }}
                          className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                        >
                          Cancel
                        </button>
                      </div>
                      <FieldError message={inspectionErrors.verifyRemarks} />
                    </form>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setVerifyTargetId(ins.id);
                        setVerifyRemarks('Confirmed site checklist and authorized crew allocation.');
                      }}
                      className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-navy-950 hover:bg-slate-50"
                    >
                      Verify at Department Desk
                    </button>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function OperationsAnalyticsPage() {
  const { user } = useAuth();
  const [data, setData] = useState<AnalyticsPayload | null>(null);
  const [predictive, setPredictive] = useState<PredictiveAnalysisPayload | null>(null);
  const [summary, setSummary] = useState<IntelligenceSummaryPayload | null>(null);
  const [granularity, setGranularity] = useState<'day' | 'week' | 'month'>('week');
  const [summaryLanguage, setSummaryLanguage] = useState<'EN' | 'HI'>('EN');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const canExport = user && ['analyst', 'authority', 'admin'].includes(user.role);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ granularity });
      if (categoryFilter) params.set('category', categoryFilter);
      if (fromDate) params.set('from', fromDate);
      if (toDate) params.set('to', toDate);
      const summaryParams = new URLSearchParams({
        language: summaryLanguage,
        granularity,
      });
      if (categoryFilter) summaryParams.set('category', categoryFilter);
      if (fromDate) summaryParams.set('from', fromDate);
      if (toDate) summaryParams.set('to', toDate);
      const [payload, predictivePayload, summaryPayload] = await Promise.all([
        apiRequest<AnalyticsPayload>('/operations/analytics'),
        apiRequest<PredictiveAnalysisPayload>(`/operations/analytics/predictive?${params.toString()}`),
        apiRequest<IntelligenceSummaryPayload>(`/operations/intelligence-summary?${summaryParams.toString()}`),
      ]);
      setData(payload);
      setPredictive(predictivePayload);
      setSummary(summaryPayload);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Unable to load analytics.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const handleCsvDownload = async () => {
    setExporting(true);
    setError(null);
    try {
      const csvText = await apiRequest<string>('/operations/export.csv');
      const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'scip-grievance-export.csv';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Unable to export CSV.');
    } finally {
      setExporting(false);
    }
  };

  if (loading) {
    return <div className="py-10 text-sm text-slate-500">Computing live analytics & classifier evaluation…</div>;
  }

  if (error && !data) {
    return <ErrorAlert message={error} onRetry={() => void load()} />;
  }

  if (!data) return null;

  const maxCat = Math.max(1, ...data.categoryBreakdown.map((c) => c.count));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="scip-page-title">Analytics & Model Evaluation</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Live database metrics and deterministic TF-IDF classifier self-evaluation.
          </p>
        </div>
        {canExport && (
          <button
            type="button"
            disabled={exporting}
            onClick={() => void handleCsvDownload()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-navy-950 hover:bg-slate-50 disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            {exporting ? 'Exporting…' : 'Export Scoped CSV'}
          </button>
        )}
      </div>

      {error && <ErrorAlert message={error} />}

      <div className="scip-card p-4">
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-xs text-slate-600">
            Period
            <select className="mt-1 block rounded border border-line px-3 py-2 text-sm" value={granularity} onChange={(event) => setGranularity(event.target.value as 'day' | 'week' | 'month')}>
              <option value="day">Daily</option>
              <option value="week">Weekly</option>
              <option value="month">Monthly</option>
            </select>
          </label>
          <label className="text-xs text-slate-600">
            Category
            <select className="mt-1 block min-w-44 rounded border border-line px-3 py-2 text-sm" value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value)}>
              <option value="">All categories</option>
              {REPORT_CATEGORIES.map((category) => <option key={category} value={category}>{category}</option>)}
            </select>
          </label>
          <label className="text-xs text-slate-600">
            From
            <input type="date" className="mt-1 block rounded border border-line px-3 py-2 text-sm" value={fromDate} onChange={(event) => setFromDate(event.target.value)} />
          </label>
          <label className="text-xs text-slate-600">
            To
            <input type="date" className="mt-1 block rounded border border-line px-3 py-2 text-sm" value={toDate} onChange={(event) => setToDate(event.target.value)} />
          </label>
          <label className="text-xs text-slate-600">
            Summary language
            <select className="mt-1 block rounded border border-line px-3 py-2 text-sm" value={summaryLanguage} onChange={(event) => setSummaryLanguage(event.target.value as 'EN' | 'HI')}>
              <option value="EN">English</option>
              <option value="HI">Hindi</option>
            </select>
          </label>
          <button type="button" className="scip-btn-primary px-4 py-2 text-sm" onClick={() => void load()}>
            Apply
          </button>
        </div>
      </div>

      {predictive && (
        <div className="grid lg:grid-cols-2 gap-6">
          <div className="scip-card p-5 space-y-4">
            <div>
              <h2 className="text-sm font-semibold text-navy-950">Predictive Trend Analysis</h2>
              <p className="text-xs text-slate-500 mt-1">
                Estimated next {predictive.granularity}: {predictive.overall.estimatedNextPeriod} observations
              </p>
            </div>
            <div className="flex h-36 items-end gap-2 border-b border-line pb-2">
              {predictive.overall.observations.map((observation) => {
                const max = Math.max(1, ...predictive.overall.observations.map((item) => item.actual));
                return (
                  <div key={observation.periodStart} className="flex min-w-2 flex-1 flex-col justify-end" title={`${observation.periodStart.slice(0, 10)}: ${observation.actual}`}>
                    <div className="text-[10px] text-center text-slate-500">{observation.actual}</div>
                    <div className="rounded-t bg-teal-brand" style={{ height: `${Math.round((observation.actual / max) * 100)}%` }} />
                  </div>
                );
              })}
            </div>
            <div className="grid grid-cols-2 gap-2">
              {predictive.categories.slice(0, 6).map((item) => (
                <div key={item.category} className="rounded border border-line p-3 text-xs">
                  <div className="font-semibold text-navy-950">{item.category}</div>
                  <div className="mt-1 capitalize text-slate-600">{item.trend.replace(/_/g, ' ')}</div>
                  <div className="mt-1 text-slate-500">Next estimate: {item.estimatedNextPeriod} • {item.confidence} confidence</div>
                </div>
              ))}
            </div>
            {predictive.geographic.length > 0 && (
              <div className="grid grid-cols-2 gap-2">
                {predictive.geographic.slice(0, 4).map((area) => (
                  <div key={area.hotspotId} className="rounded border border-amber-200 bg-amber-50 p-3 text-xs">
                    <div className="font-semibold text-navy-950">{area.category} • {area.risk.replace(/_/g, ' ')}</div>
                    <div className="mt-1 text-slate-600">
                      {area.currentPeriodReports} current-period • {area.priorPeriodReports} prior-period • {area.unresolvedReports} unresolved
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {summary && (
            <div className="scip-card p-5 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-navy-950">Deterministic Intelligence Summary</h2>
                  <p className="text-xs text-slate-500">{summary.generatedAt}</p>
                </div>
                <span className="rounded-full bg-slate-100 px-2 py-1 text-[10px] font-semibold text-slate-700">{summary.confidence} confidence</span>
              </div>
              <p className="text-sm text-slate-700">{summary.executiveOverview}</p>
              <ul className="list-disc space-y-1 pl-5 text-xs text-slate-700">
                {summary.keyFindings.slice(0, 5).map((finding) => <li key={finding}>{finding}</li>)}
              </ul>
              {summary.recommendedActions.length > 0 && (
                <div className="rounded border border-amber-200 bg-amber-50 p-3">
                  <div className="text-xs font-semibold text-amber-950">Recommended actions</div>
                  <ul className="mt-1 list-disc space-y-1 pl-5 text-xs text-amber-900">
                    {summary.recommendedActions.slice(0, 4).map((action) => <li key={action}>{action}</li>)}
                  </ul>
                </div>
              )}
              {summary.geographicObservations.length > 0 && (
                <div className="text-xs text-slate-600">
                  <span className="font-semibold text-navy-950">Geographic observations:</span>{' '}
                  {summary.geographicObservations.slice(0, 3).join(' ')}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <DepartmentPerformanceDashboard />

      <div className="grid lg:grid-cols-2 gap-6">
        <div className="rounded-lg border border-line bg-white p-5 space-y-3">
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="w-4 h-4 text-teal-brand-dark" />
            <h2 className="text-sm font-semibold text-navy-950">Observations by Category</h2>
          </div>
          <div className="space-y-2.5">
            {data.categoryBreakdown.map((item) => (
              <div key={item.code} className="space-y-1">
                <div className="flex justify-between text-xs">
                  <span className="text-slate-700">{item.category}</span>
                  <span className="font-medium text-navy-950 tabular-nums">{item.count}</span>
                </div>
                <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-b from-navy-800 to-navy-950"
                    style={{ width: `${Math.round((item.count / maxCat) * 100)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-lg border border-line bg-white p-5 space-y-4">
          <h2 className="text-sm font-semibold text-navy-950">Geographic Integrity & Quality</h2>
          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="rounded border border-line p-3">
              <div className="text-lg font-semibold text-navy-950 tabular-nums">
                {data.dataQuality.gpsVerifiedCount}
              </div>
              <div className="text-slate-500">GPS Verified</div>
            </div>
            <div className="rounded border border-line p-3">
              <div className="text-lg font-semibold text-navy-950 tabular-nums">
                {data.dataQuality.manualMapCount}
              </div>
              <div className="text-slate-500">Manual Map Pins</div>
            </div>
            <div className="rounded border border-line p-3">
              <div className="text-lg font-semibold text-navy-950 tabular-nums">
                {data.dataQuality.presetOrPartialCount}
              </div>
              <div className="text-slate-500">Preset / Unverified</div>
            </div>
            <div className="rounded border border-line p-3">
              <div className="text-lg font-semibold text-teal-brand-dark tabular-nums">
                {Math.round(data.dataQuality.avgGeographicConfidence * 100)}%
              </div>
              <div className="text-slate-500">Mean Geo Confidence</div>
            </div>
          </div>

          <div className="border-t border-slate-100 pt-3 space-y-2">
            <h3 className="text-xs font-semibold text-navy-950">
              TF-IDF Classifier Metrics ({data.modelMetrics.sampleCount} reports evaluated)
            </h3>
            <div className="grid grid-cols-4 gap-2 text-center text-xs">
              {[
                ['Accuracy', data.modelMetrics.accuracy],
                ['Precision', data.modelMetrics.precision],
                ['Recall', data.modelMetrics.recall],
                ['Macro F1', data.modelMetrics.f1Score],
              ].map(([label, val]) => (
                <div key={String(label)} className="rounded bg-slate-50 border border-line p-2">
                  <div className="font-semibold text-navy-950 tabular-nums">{Math.round(Number(val) * 100)}%</div>
                  <div className="text-[11px] text-slate-500">{label}</div>
                </div>
              ))}
            </div>
            <div className="rounded border border-amber-200 bg-amber-50 p-2.5 text-[11px] text-amber-900 flex items-start gap-2">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{data.modelMetrics.limitationsWarning}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
