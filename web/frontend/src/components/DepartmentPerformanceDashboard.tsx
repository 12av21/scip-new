import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { ApiError, apiRequest } from '../lib/api';
import type { DepartmentPerformanceFilters, DepartmentPerformanceResponse } from '../lib/departmentPerformanceApi';
import { useAuth } from '../context/AuthContext';
import { EmptyState, ErrorAlert } from './UiPrimitives';

const DAY_OPTIONS = [30, 90, 180, 365, 730];

export function DepartmentPerformanceDashboard() {
  const { user } = useAuth();
  const [days, setDays] = useState(90);
  const [departmentId, setDepartmentId] = useState('');
  const [category, setCategory] = useState('');
  const [status, setStatus] = useState('');
  const [data, setData] = useState<DepartmentPerformanceResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const effectiveDepartmentId = user?.role === 'dept_officer' ? user.departmentId ?? '__none__' : departmentId;

  const load = async (isRefresh = false) => {
    isRefresh ? setRefreshing(true) : setLoading(true);
    setError(null);
    const filters: DepartmentPerformanceFilters = {
      to: new Date().toISOString(),
      from: new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString(),
      limit: 50,
    };
    if (effectiveDepartmentId && effectiveDepartmentId !== '__none__') filters.departmentId = effectiveDepartmentId;
    if (category) filters.category = category;
    if (status) filters.status = status;
    const qs = new URLSearchParams();
    Object.entries(filters).forEach(([key, value]) => {
      if (value !== undefined && value !== null) qs.set(key, String(value));
    });
    try {
      setData(await apiRequest<DepartmentPerformanceResponse>(
        `/operations/departments/performance${qs.size ? `?${qs.toString()}` : ''}`
      ));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Unable to load department performance.');
      if (e instanceof ApiError && e.status === 403) setData(null);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    void load();
  }, [days, effectiveDepartmentId, category, status]);

  const maxReportVolume = useMemo(
    () => Math.max(1, ...(data?.departments.map((row) => row.totals.reports) ?? [0])),
    [data]
  );

  if (loading) return <div className="py-8 text-sm text-slate-500">Loading department performance…</div>;
  if (error) return <ErrorAlert message={error} onRetry={() => void load(true)} />;
  if (!data) return <EmptyState title="Department performance unavailable" description="No department data is available for this session." />;
  if (data.departments.length === 0) {
    return (
      <EmptyState
        title="No department performance data"
        description="No reports or incidents match the selected filters. Legacy and unattributed records are shown separately where applicable."
      />
    );
  }

  return (
    <section className="space-y-4" data-testid="department-performance">
      <div className="flex flex-wrap items-end gap-3 rounded-lg border border-slate-200 bg-white p-4">
        <label className="flex flex-col gap-1 text-[11px] font-medium text-slate-600" htmlFor="department-days">
          Date range
          <select id="department-days" value={days} onChange={(e) => setDays(Number(e.target.value))} className="rounded-md border border-slate-300 px-2 py-1.5 text-xs">
            {DAY_OPTIONS.map((value) => <option key={value} value={value}>Last {value} days</option>)}
          </select>
        </label>
        {user?.role !== 'dept_officer' && (
          <label className="flex flex-col gap-1 text-[11px] font-medium text-slate-600" htmlFor="department-filter">
            Department
            <select id="department-filter" value={departmentId} onChange={(e) => setDepartmentId(e.target.value)} className="rounded-md border border-slate-300 px-2 py-1.5 text-xs">
              <option value="">All authorized departments</option>
              {data.departments.map((row) => <option key={row.department.id} value={row.department.id}>{row.department.name}</option>)}
            </select>
          </label>
        )}
        <label className="flex flex-col gap-1 text-[11px] font-medium text-slate-600" htmlFor="department-category">
          Category
          <select id="department-category" value={category} onChange={(e) => setCategory(e.target.value)} className="rounded-md border border-slate-300 px-2 py-1.5 text-xs">
            <option value="">All categories</option>
            {['Water & Drainage','Roads & Traffic','Public Sanitation','Power & Lighting','Parks & Environment','Structural Safety','Public Health','Noise & Disturbance'].map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-[11px] font-medium text-slate-600" htmlFor="department-status">
          Report status
          <select id="department-status" value={status} onChange={(e) => setStatus(e.target.value)} className="rounded-md border border-slate-300 px-2 py-1.5 text-xs">
            <option value="">All statuses</option>
            {['submitted','processing','analyzed','linked','under_review','assigned','resolved','closed'].map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
        </label>
        {refreshing && <span className="inline-flex items-center gap-1 text-xs text-slate-500"><RefreshCw className="h-3.5 w-3.5 animate-spin" />Refreshing…</span>}
      </div>

      {data.dataQualityWarnings.length > 0 && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
          <div className="flex items-start gap-2"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /><div>{data.dataQualityWarnings.join(' ')}</div></div>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        {data.departments.map((row) => (
          <article key={row.department.id} data-testid="department-performance-row" className="rounded-lg border border-slate-200 bg-white p-4 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div><h3 className="text-sm font-semibold text-[#0F2537]">{row.department.name}</h3><p className="text-[11px] text-slate-500">{row.department.id}</p></div>
              {row.totals.reports < 5 && <span className="rounded border border-amber-200 bg-amber-50 px-2 py-1 text-[10px] font-medium text-amber-800">Insufficient sample</span>}
            </div>
            <div className="space-y-2">
              <div className="flex justify-between text-xs"><span>Attributed report volume</span><strong>{row.totals.reports}</strong></div>
              <div className="h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full bg-[#0F2537]" style={{ width: `${Math.round((row.totals.reports / maxReportVolume) * 100)}%` }} /></div>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="rounded border border-slate-200 p-2"><strong>{row.totals.unattributedReports}</strong><div className="text-slate-500">Unattributed reports</div></div>
                <div className="rounded border border-slate-200 p-2"><strong>{row.totals.incidentsAssignedToDepartment}</strong><div className="text-slate-500">Assigned workload</div></div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div><div className="font-semibold text-[#0F2537]">Report status</div>{row.statusBreakdown.map((item) => <div key={item.status} className="flex justify-between text-slate-600"><span>{item.status}</span><span>{item.count}</span></div>)}</div>
              <div><div className="font-semibold text-[#0F2537]">Incident status</div>{row.incidentStatusBreakdown.map((item) => <div key={item.status} className="flex justify-between text-slate-600"><span>{item.status}</span><span>{item.count}</span></div>)}</div>
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="rounded border border-slate-200 p-2">
                <div className="font-semibold text-[#0F2537]">First human response</div>
                <div>Eligible: {row.response.firstResponseEligible}</div>
                  <div>Median: {row.response.medianFirstResponseHours === null ? 'Unavailable' : `${row.response.medianFirstResponseHours.toFixed(1)}h`}</div>
                <div>Average: {row.response.averageFirstResponseHours === null ? 'Unavailable' : `${row.response.averageFirstResponseHours.toFixed(1)}h`}</div>
              </div>
              <div className="rounded border border-slate-200 p-2">
                <div className="font-semibold text-[#0F2537]">Resolution</div>
                <div>Report/incident eligible: {row.resolution.eligible}</div>
                <div>Average: {row.resolution.averageResolutionHours === null ? 'Unavailable' : `${row.resolution.averageResolutionHours.toFixed(1)}h`}</div>
                <div>Incident resolved: {row.totals.completedReports}</div>
              </div>
            </div>

            <div className="text-[11px] text-slate-500">
              <div>Lifecycle events: {row.lifecycle.totalEvents}</div>
              <div>Reopened reports: {row.reopen.reopenedReports}</div>
              {row.sla && (
                <div className="mt-2 space-y-1">
                  {row.sla.configs.map((config, index) => (
                    <div key={`${config.category ?? 'all'}-${index}`}>
                      SLA {config.category ?? 'All categories'}: response {config.response.compliancePercent === null ? 'unavailable' : `${config.response.compliancePercent}%`} ({config.response.met}/{config.response.eligible} met); overdue {config.response.overdue}; resolution {config.resolution.compliancePercent === null ? 'unavailable' : `${config.resolution.compliancePercent}%`} ({config.resolution.met}/{config.resolution.eligible} met); overdue {config.resolution.overdue}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
