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

  if (loading) return <div>Loading AI assessment...</div>;
  if (error) return <div>{error} <button onClick={() => void load()}>Retry</button></div>;
  if (!assessment) return <div>No AI assessment available yet.</div>;

  return (
    <section>
      <h3>AI Recommendation (not a final decision)</h3>
      <div>Priority: {assessment.priority}</div>
      <div>Severity: {assessment.severity}</div>
      <div>Urgency: {assessment.urgency}</div>
      <div>Confidence: {assessment.confidence}</div>
      <div>Recommended action: {assessment.recommendedAction}</div>
      <div>Explanation: {assessment.explanation}</div>
      <div>Assessed at: {assessment.createdAt}</div>
      {canReassess && (
        <button onClick={() => void handleReassess()} disabled={submitting}>
          {submitting ? 'Assessing...' : 'Request reassessment'}
        </button>
      )}
      <button onClick={() => setShowHistory((v) => !v)}>
        {showHistory ? 'Hide history' : 'Show history'}
      </button>
      {showHistory && (
        <ul>
          {history.map((item) => (
            <li key={item.id}>
              {item.createdAt} - {item.priority} ({item.confidence})
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
