import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Trash2 } from 'lucide-react';
import { apiRequest, resolveMediaUrl } from '../lib/api';
import type { AIAnalysis, IndiaCivicIntelligence, Report, RiskScore } from '../types';
import {
  EmptyState,
  ErrorAlert,
  FiveStageTimeline,
  PriorityBadge,
  StatusBadge,
  UrgencyBadge,
} from '../components/UiPrimitives';
import { PriorityAssessmentPanel } from '../components/PriorityAssessmentPanel';

interface ReportDetailBundle {
  report: Report;
  analysis: AIAnalysis;
  riskScore: RiskScore;
  civicIntelligence: IndiaCivicIntelligence;
}

export function CitizenReportsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [reports, setReports] = useState<Report[]>([]);
  const [selected, setSelected] = useState<ReportDetailBundle | null>(null);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadList = async () => {
    setLoadingList(true);
    setError(null);
    try {
      const res = await apiRequest<{ items: Report[] }>('/reports?scope=mine&limit=50');
      setReports(res.items);
      const paramId = searchParams.get('id');
      if (paramId) {
        void loadDetail(paramId);
      } else if (res.items.length > 0 && !selected) {
        void loadDetail(res.items[0].id);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load reports.');
    } finally {
      setLoadingList(false);
    }
  };

  const loadDetail = async (id: string) => {
    setLoadingDetail(true);
    try {
      const detail = await apiRequest<ReportDetailBundle>(`/reports/${encodeURIComponent(id)}`);
      setSelected(detail);
      setSearchParams({ id });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load report details.');
    } finally {
      setLoadingDetail(false);
    }
  };

  const handleWithdraw = async (id: string) => {
    try {
      await apiRequest(`/reports/${encodeURIComponent(id)}`, { method: 'DELETE' });
      setSelected(null);
      setSearchParams({});
      await loadList();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Withdrawal failed.');
    }
  };

  useEffect(() => {
    void loadList();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold text-[#0F2537]">My Submitted Reports</h1>
        <p className="text-xs text-slate-500">Track status timelines, risk scores, scheme guidance, and withdraw active drafts.</p>
      </div>

      {error && <ErrorAlert message={error} onRetry={() => void loadList()} />}

      {loadingList ? (
        <div className="text-xs text-slate-500">Loading reports…</div>
      ) : reports.length === 0 ? (
        <EmptyState
          title="No reports found"
          description="Reports you submit will appear here with real-time timeline updates."
        />
      ) : (
        <div className="grid lg:grid-cols-12 gap-5 items-start">
          {/* Master List */}
          <div className="lg:col-span-5 divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
            {reports.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => void loadDetail(r.id)}
                className={`w-full text-left p-4 transition-colors hover:bg-slate-50 ${
                  selected?.report.id === r.id ? 'bg-slate-50 border-l-2 border-l-[#0F766E]' : ''
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-mono text-slate-500">{r.id}</span>
                  <StatusBadge status={r.status} />
                </div>
                <div className="text-sm font-medium text-[#0F2537] mt-1">{r.title}</div>
                <div className="text-xs text-slate-500 mt-1">{r.category} • {r.locationName}</div>
              </button>
            ))}
          </div>

          {/* Detail Panel */}
          <div className="lg:col-span-7">
            {loadingDetail ? (
              <div className="rounded-lg border border-slate-200 bg-white p-6 text-xs text-slate-500">Loading dossier…</div>
            ) : selected ? (
              <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="text-xs font-mono text-slate-500">{selected.report.id}</div>
                    <h2 className="text-base font-semibold text-[#0F2537] mt-0.5">{selected.report.title}</h2>
                    <div className="text-xs text-slate-500 mt-1">
                      {selected.report.category} • {selected.report.locationName} • Filed {new Date(selected.report.createdAt).toLocaleString()}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <UrgencyBadge urgency={selected.report.urgency} />
                    <StatusBadge status={selected.report.status} />
                  </div>
                </div>

                <p className="text-xs text-slate-700 leading-relaxed">{selected.report.description}</p>

                <PriorityAssessmentPanel reportId={selected.report.id} canReassess={false} />

                {selected.report.images.length > 0 && (
                  <div className="grid grid-cols-4 gap-2">
                    {selected.report.images.map((src) => (
                      <img key={src} src={resolveMediaUrl(src)} alt="Attachment" className="rounded border border-slate-200 aspect-square object-cover" />
                    ))}
                  </div>
                )}

                <div className="pt-2 border-t border-slate-200">
                  <div className="text-xs font-medium text-[#0F2537] mb-2">Five-Stage Progress</div>
                  <FiveStageTimeline status={selected.report.status} />
                </div>

                <div className="rounded-md border border-slate-200 bg-slate-50 p-4 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-[#0F2537]">AI Explanation ({selected.analysis.modelUsed})</span>
                    <PriorityBadge priority={selected.riskScore.priority} />
                  </div>
                  <p className="text-slate-700">{selected.riskScore.explanation}</p>
                  <div className="grid sm:grid-cols-3 gap-2 pt-1 text-[11px] text-slate-600 tabular-nums">
                    <div>Risk Score: {selected.riskScore.score}/100</div>
                    <div>Evidence Conf: {Math.round(selected.analysis.evidenceConfidence * 100)}%</div>
                    <div>Geo Conf: {Math.round(selected.analysis.geographicConfidence * 100)}%</div>
                  </div>
                  <div className="text-[11px] text-slate-500">{selected.analysis.dataIntegrityNote}</div>
                </div>

                <div className="text-xs space-y-1.5 border-t border-slate-200 pt-3">
                  <div className="font-semibold text-[#0F2537]">Civic Intelligence & Escalation</div>
                  <div className="text-slate-600">
                    Authority: {selected.civicIntelligence.ulbType} • Primary Contact: {selected.civicIntelligence.recommendedAuthority}
                  </div>
                  {selected.civicIntelligence.applicableSchemes.length > 0 && (
                    <div className="text-slate-600">
                      Schemes: {selected.civicIntelligence.applicableSchemes.map((s) => `${s.code} (${s.name})`).join(', ')}
                    </div>
                  )}
                </div>

                {selected.report.status !== 'resolved' && selected.report.status !== 'closed' && (
                  <div className="pt-2 border-t border-slate-200 flex justify-end">
                    <button
                      type="button"
                      onClick={() => void handleWithdraw(selected.report.id)}
                      className="inline-flex items-center gap-1.5 rounded-md border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-100"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Withdraw Report
                    </button>
                  </div>
                )}
              </div>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
