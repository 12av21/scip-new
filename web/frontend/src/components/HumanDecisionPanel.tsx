import { useEffect, useState } from 'react';
import { acceptAiRecommendation, getOfficerDecisionHistory, getCurrentOfficerDecision, overrideOperationalPriority, type OfficerDecision } from '../lib/decisionApi';
import { validateRequiredText } from '../lib/validation';
import { FieldError } from './UiPrimitives';

interface Props {
  reportId: string;
  aiPriority: 'P0' | 'P1' | 'P2' | 'P3' | null;
  canDecide: boolean;
}

export function HumanDecisionPanel({ reportId, aiPriority, canDecide }: Props) {
  const [current, setCurrent] = useState<OfficerDecision | null>(null);
  const [history, setHistory] = useState<OfficerDecision[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [overridePriority, setOverridePriority] = useState<'P0' | 'P1' | 'P2' | 'P3'>('P2');
  const [reason, setReason] = useState('');
  const [showHistory, setShowHistory] = useState(false);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const [cur, hist] = await Promise.all([
        getCurrentOfficerDecision(reportId).catch(() => null),
        getOfficerDecisionHistory(reportId).catch(() => ({ items: [] })),
      ]);
      setCurrent(cur);
      setHistory(hist.items);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load decisions.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [reportId]);

  const handleAccept = async () => {
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const next = await acceptAiRecommendation(reportId);
      setCurrent(next);
      const hist = await getOfficerDecisionHistory(reportId);
      setHistory(hist.items);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Accept failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleOverride = async () => {
    if (submitting) return;
    const msg = validateRequiredText(reason, 'Override reason', 5, 1000);
    setReasonError(msg);
    if (msg) return;
    setSubmitting(true);
    setError(null);
    try {
      const next = await overrideOperationalPriority(reportId, overridePriority, reason.trim());
      setCurrent(next);
      const hist = await getOfficerDecisionHistory(reportId);
      setHistory(hist.items);
      setReason('');
      setReasonError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Override failed.');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) return <div className="rounded-2xl border border-line bg-surface px-4 py-3 text-xs font-medium text-slate-brand">Loading decisions...</div>;
  if (error) return <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">{error} <button type="button" onClick={() => void load()} className="rounded-full border border-red-200 bg-white px-3 py-1 font-bold text-red-700 shadow-card transition hover:bg-red-100">Retry</button></div>;

  return (
    <section className="space-y-3 rounded-2xl border border-line bg-surface p-4 text-xs text-navy-950">
      <h3 className="text-sm font-bold text-navy-950">Human Operational Decision</h3>
      {current ? (
        <dl className="grid gap-1.5 leading-relaxed sm:grid-cols-2">
          <div><dt className="font-bold text-slate-brand">Operational priority</dt><dd className="font-semibold">{current.operationalPriority}</dd></div>
          <div><dt className="font-bold text-slate-brand">Decision type</dt><dd className="font-semibold">{current.decisionType}</dd></div>
          <div><dt className="font-bold text-slate-brand">Decided at</dt><dd>{current.createdAt}</dd></div>
          {current.overrideReason && <div><dt className="font-bold text-slate-brand">Reason</dt><dd>{current.overrideReason}</dd></div>}
        </dl>
      ) : (
        <div className="text-slate-brand">No human decision recorded yet.</div>
      )}
      {canDecide && (
        <div className="space-y-2.5 border-t border-line pt-3">
          <button
            type="button"
            onClick={() => void handleAccept()}
            disabled={submitting || !aiPriority}
            className="scip-btn-teal px-3.5 py-2 text-xs disabled:opacity-50"
          >
            Accept AI recommendation
          </button>
          <div className="space-y-1.5">
            <div className="flex flex-wrap gap-2">
              <select
                value={overridePriority}
                onChange={(e) => setOverridePriority(e.target.value as 'P0' | 'P1' | 'P2' | 'P3')}
                aria-label="Override priority"
                className="scip-input w-auto text-xs"
              >
                <option value="P0">P0</option>
                <option value="P1">P1</option>
                <option value="P2">P2</option>
                <option value="P3">P3</option>
              </select>
              <input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                onBlur={() => setReasonError(validateRequiredText(reason, 'Override reason', 5, 1000))}
                placeholder="Override reason (min 5 chars)"
                aria-label="Override reason"
                className="scip-input min-w-[12rem] flex-1 text-xs"
              />
              <button
                type="button"
                onClick={() => void handleOverride()}
                disabled={submitting}
                className="scip-btn-primary px-3.5 py-2 text-xs disabled:opacity-50"
              >
                Override
              </button>
            </div>
            <FieldError message={reasonError} />
          </div>
        </div>
      )}
      <button type="button" onClick={() => setShowHistory((v) => !v)} className="font-bold text-teal-brand-dark underline-offset-2 transition hover:underline">
        {showHistory ? 'Hide history' : 'Show history'}
      </button>
      {showHistory && (
        <ul className="space-y-1.5 rounded-xl border border-line bg-white p-3 text-slate-brand">
          {history.map((d) => (
            <li key={d.id} className="leading-relaxed">
              {d.createdAt} - {d.decisionType} - AI: {d.aiRecommendedPriority ?? 'N/A'} → Operational: {d.operationalPriority}
              {d.overrideReason ? ` (${d.overrideReason})` : ''}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
