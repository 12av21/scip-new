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

  if (loading) return <div>Loading decisions...</div>;
  if (error) return <div>{error} <button onClick={() => void load()}>Retry</button></div>;

  return (
    <section className="space-y-2 text-xs">
      <h3 className="font-semibold text-[#0F2537]">Human Operational Decision</h3>
      {current ? (
        <div>
          <div>Operational priority: {current.operationalPriority}</div>
          <div>Decision type: {current.decisionType}</div>
          <div>Decided at: {current.createdAt}</div>
          {current.overrideReason && <div>Reason: {current.overrideReason}</div>}
        </div>
      ) : (
        <div>No human decision recorded yet.</div>
      )}
      {canDecide && (
        <div className="space-y-2">
          <button
            type="button"
            onClick={() => void handleAccept()}
            disabled={submitting || !aiPriority}
            className="rounded border border-slate-300 px-3 py-1 font-medium disabled:opacity-50"
          >
            Accept AI recommendation
          </button>
          <div className="space-y-1">
            <div className="flex flex-wrap gap-2">
              <select
                value={overridePriority}
                onChange={(e) => setOverridePriority(e.target.value as 'P0' | 'P1' | 'P2' | 'P3')}
                className="rounded border border-slate-300 px-2 py-1"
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
                className="flex-1 rounded border border-slate-300 px-2 py-1"
              />
              <button
                type="button"
                onClick={() => void handleOverride()}
                disabled={submitting}
                className="rounded bg-[#0F2537] px-3 py-1 text-white disabled:opacity-50"
              >
                Override
              </button>
            </div>
            <FieldError message={reasonError} />
          </div>
        </div>
      )}
      <button type="button" onClick={() => setShowHistory((v) => !v)} className="underline">
        {showHistory ? 'Hide history' : 'Show history'}
      </button>
      {showHistory && (
        <ul>
          {history.map((d) => (
            <li key={d.id}>
              {d.createdAt} - {d.decisionType} - AI: {d.aiRecommendedPriority ?? 'N/A'} → Operational: {d.operationalPriority}
              {d.overrideReason ? ` (${d.overrideReason})` : ''}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
