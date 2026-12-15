import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bell, FilePlus2, FileText } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import type { NotificationItem, Report } from '../types';
import { EmptyState, ErrorAlert, StatusBadge, UrgencyBadge } from '../components/UiPrimitives';

export function CitizenDashboardPage() {
  const { user } = useAuth();
  const [reports, setReports] = useState<Report[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const [repRes, notifRes] = await Promise.all([
        apiRequest<{ items: Report[] }>('/reports?scope=mine&limit=10'),
        apiRequest<{ notifications: NotificationItem[] }>('/notifications'),
      ]);
      setReports(repRes.items);
      setNotifications(notifRes.notifications);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load dashboard.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const unread = notifications.filter((n) => !n.read).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="scip-eyebrow">Citizen dashboard</p>
          <h1 className="scip-page-title mt-1.5">Welcome, {user?.name}</h1>
          <p className="scip-page-subtitle">Submit observations and monitor verified municipal progress.</p>
        </div>
        <Link
          to="/citizen/report/new"
          className="scip-btn-primary shrink-0"
        >
          <FilePlus2 className="w-4 h-4" />
          Report an Issue
        </Link>
      </div>

      {error && <ErrorAlert message={error} onRetry={() => void load()} />}

      {/* Priority Quick Actions */}
      <div className="grid sm:grid-cols-3 gap-3">
        <Link to="/citizen/report/new" className="scip-card-hover group p-5">
          <span className="mb-3 inline-flex h-10 w-10 items-center justify-center rounded-2xl bg-teal-brand/10 text-teal-brand-dark ring-1 ring-teal-brand/20 transition group-hover:bg-teal-brand/15">
            <FilePlus2 className="w-5 h-5" />
          </span>
          <div className="text-sm font-bold text-navy-950">File New Grievance</div>
          <p className="text-sm text-slate-brand mt-1 leading-relaxed">Guided 4-step report with GPS & photo evidence</p>
        </Link>

        <Link to="/citizen/reports" className="scip-card-hover group p-5">
          <span className="mb-3 inline-flex h-10 w-10 items-center justify-center rounded-2xl bg-teal-brand/10 text-teal-brand-dark ring-1 ring-teal-brand/20 transition group-hover:bg-teal-brand/15">
            <FileText className="w-5 h-5" />
          </span>
          <div className="text-sm font-bold text-navy-950">My Reports ({reports.length})</div>
          <p className="text-sm text-slate-brand mt-1 leading-relaxed">Inspect 5-stage timelines & AI explanations</p>
        </Link>

        <Link to="/citizen/notifications" className="scip-card-hover group p-5">
          <span className="mb-3 inline-flex h-10 w-10 items-center justify-center rounded-2xl bg-teal-brand/10 text-teal-brand-dark ring-1 ring-teal-brand/20 transition group-hover:bg-teal-brand/15">
            <Bell className="w-5 h-5" />
          </span>
          <div className="text-sm font-bold text-navy-950">Notifications ({unread} unread)</div>
          <p className="text-sm text-slate-brand mt-1 leading-relaxed">Lifecycle updates and incident links</p>
        </Link>
      </div>

      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-[15px] font-bold text-navy-950">Recent Submissions</h2>
          <Link to="/citizen/reports" className="text-sm font-bold text-teal-brand-dark hover:underline">
            View all
          </Link>
        </div>

        {loading ? (
          <div className="text-xs text-slate-500 py-6">Loading your reports…</div>
        ) : reports.length === 0 ? (
          <EmptyState
            title="No reports submitted yet"
            description="Submit an issue with location and optional photos to initiate SCIP triage."
            action={
              <Link
                to="/citizen/report/new"
                className="scip-btn-primary px-4 py-2.5 text-sm"
              >
                Report an Issue
              </Link>
            }
          />
        ) : (
          <div className="scip-card divide-y divide-line overflow-hidden">
            {reports.slice(0, 5).map((r) => (
              <Link
                key={r.id}
                to={`/citizen/reports?id=${encodeURIComponent(r.id)}`}
                className="group flex flex-col gap-2 p-4 transition-colors hover:bg-surface sm:flex-row sm:items-center sm:justify-between sm:px-5"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="text-xs font-mono font-semibold text-slate-brand">{r.id}</div>
                  <div className="truncate text-sm font-bold text-navy-950 group-hover:text-teal-brand-dark">{r.title}</div>
                  <div className="text-xs text-slate-brand">
                    {r.category} • {r.locationName}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <UrgencyBadge urgency={r.urgency} />
                  <StatusBadge status={r.status} />
                </div>
              </Link>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
