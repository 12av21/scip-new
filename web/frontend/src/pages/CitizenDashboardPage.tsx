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
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-[#0F2537]">Welcome, {user?.name}</h1>
          <p className="text-xs text-slate-500">Submit observations and monitor verified municipal progress.</p>
        </div>
        <Link
          to="/citizen/report/new"
          className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#0F2537] px-4 py-2 text-xs font-medium text-white hover:bg-[#193A56]"
        >
          <FilePlus2 className="w-4 h-4" />
          Report an Issue
        </Link>
      </div>

      {error && <ErrorAlert message={error} onRetry={() => void load()} />}

      {/* Priority Quick Actions */}
      <div className="grid sm:grid-cols-3 gap-3">
        <Link to="/citizen/report/new" className="rounded-lg border border-slate-200 bg-white p-4 hover:border-slate-300 transition-colors">
          <div className="flex items-center gap-2 text-sm font-medium text-[#0F2537]">
            <FilePlus2 className="w-4 h-4 text-[#0F766E]" />
            <span>File New Grievance</span>
          </div>
          <p className="text-xs text-slate-500 mt-1">Guided 4-step report with GPS & photo evidence</p>
        </Link>

        <Link to="/citizen/reports" className="rounded-lg border border-slate-200 bg-white p-4 hover:border-slate-300 transition-colors">
          <div className="flex items-center gap-2 text-sm font-medium text-[#0F2537]">
            <FileText className="w-4 h-4 text-[#0F766E]" />
            <span>My Reports ({reports.length})</span>
          </div>
          <p className="text-xs text-slate-500 mt-1">Inspect 5-stage timelines & AI explanations</p>
        </Link>

        <Link to="/citizen/notifications" className="rounded-lg border border-slate-200 bg-white p-4 hover:border-slate-300 transition-colors">
          <div className="flex items-center gap-2 text-sm font-medium text-[#0F2537]">
            <Bell className="w-4 h-4 text-[#0F766E]" />
            <span>Notifications ({unread} unread)</span>
          </div>
          <p className="text-xs text-slate-500 mt-1">Lifecycle updates and incident links</p>
        </Link>
      </div>

      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-[#0F2537]">Recent Submissions</h2>
          <Link to="/citizen/reports" className="text-xs font-medium text-[#0F766E] hover:underline">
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
                className="inline-flex items-center gap-1.5 rounded-md bg-[#0F2537] px-3.5 py-2 text-xs font-medium text-white"
              >
                Report an Issue
              </Link>
            }
          />
        ) : (
          <div className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
            {reports.slice(0, 5).map((r) => (
              <Link
                key={r.id}
                to={`/citizen/reports?id=${encodeURIComponent(r.id)}`}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-4 hover:bg-slate-50 transition-colors"
              >
                <div className="space-y-0.5 min-w-0">
                  <div className="text-xs font-mono text-slate-500">{r.id}</div>
                  <div className="text-sm font-medium text-[#0F2537] truncate">{r.title}</div>
                  <div className="text-xs text-slate-500">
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
