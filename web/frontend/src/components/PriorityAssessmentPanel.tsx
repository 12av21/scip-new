import { useEffect, useState } from 'react';
import { getLatestPriorityAssessment, getPriorityAssessmentHistory, requestPriorityAssessment, type PriorityAssessment } from '../lib/priorityApi';
import { ApiError } from '../lib/api';

interface Props {
  reportId: string;
  canReassess: boolean;
}

export function PriorityAssessmentPanel({ reportId, canReassess }: Props) {
  const [assessment, setAssessment] = useState<PriorityAssessment | null>(null);
  const [history, setHistory] = useState<PriorityAssessment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [showHistory, setShowHistory] = useState(false);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const [latest, hist] = await Promise.all([
        getLatestPriorityAssessment(reportId).catch(() => null),
        getPriorityAssessmentHistory(reportId).catch(() => ({ items: [] })),
      ]);
      setAssessment(latest);
      setHistory(hist.items);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Unable to load assessment.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [reportId]);

  const handleReassess = async () => {
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const next = await requestPriorityAssessment(reportId);
      setAssessment(next);
      const hist = await getPriorityAssessmentHistory(reportId);
      setHistory(hist.items);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Assessment failed.');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) return <div className="rounded-2xl border border-line bg-surface px-4 py-3 text-xs font-medium text-slate-brand">Loading AI assessment...</div>;
  if (error) return <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">{error} <button type="button" onClick={() => void load()} className="rounded-full border border-red-200 bg-white px-3 py-1 font-bold text-red-700 shadow-card transition hover:bg-red-100">Retry</button></div>;
  if (!assessment) return <div className="rounded-2xl border border-dashed border-slate-300 bg-white/70 px-4 py-3 text-xs text-slate-brand">No AI assessment available yet.</div>;

  return (
    <section className="space-y-2 rounded-2xl border border-line bg-surface p-4 text-sm text-navy-950">
      <h3 className="text-sm font-bold text-navy-950">AI Recommendation (not a final decision)</h3>
      <dl className="grid gap-1.5 text-xs leading-relaxed sm:grid-cols-2">
        <div><dt className="font-bold text-slate-brand">Priority</dt><dd className="font-semibold">{assessment.priority}</dd></div>
        <div><dt className="font-bold text-slate-brand">Severity</dt><dd className="font-semibold">{assessment.severity}</dd></div>
        <div><dt className="font-bold text-slate-brand">Urgency</dt><dd className="font-semibold">{assessment.urgency}</dd></div>
        <div><dt className="font-bold text-slate-brand">Confidence</dt><dd className="font-semibold tabular-nums">{assessment.confidence}</dd></div>
      </dl>
      <div className="text-xs leading-relaxed"><span className="font-bold text-slate-brand">Recommended action: </span>{assessment.recommendedAction}</div>
      <div className="text-xs leading-relaxed"><span className="font-bold text-slate-brand">Explanation: </span>{assessment.explanation}</div>
      <div className="text-[11px] text-slate-400">Assessed at: {assessment.createdAt}</div>
      <div className="flex flex-wrap gap-2 pt-1">
        {canReassess && (
          <button type="button" onClick={() => void handleReassess()} disabled={submitting} className="scip-btn-teal px-3.5 py-2 text-xs disabled:opacity-50">
            {submitting ? 'Assessing...' : 'Request reassessment'}
          </button>
        )}
        <button type="button" onClick={() => setShowHistory((v) => !v)} className="scip-btn-secondary px-3.5 py-2 text-xs">
          {showHistory ? 'Hide history' : 'Show history'}
        </button>
      </div>
      {showHistory && (
        <ul className="space-y-1 rounded-xl border border-line bg-white p-3 text-xs text-slate-brand">
          {history.map((item) => (
            <li key={item.id} className="flex flex-wrap gap-x-2 tabular-nums">
              <span>{item.createdAt}</span><span aria-hidden="true">-</span><span className="font-bold text-navy-950">{item.priority}</span><span>({item.confidence})</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
