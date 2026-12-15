import { FormEvent, useEffect, useMemo, useState } from 'react';
import { Bot, CheckCircle2, ClipboardList, MessageSquare, Plus, Send, ShieldAlert, User } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { ApiError, apiRequest } from '../lib/api';
import {
  approveResponseDraft,
  createConversation,
  createResponseDraft,
  editResponseDraft,
  getConversation,
  getOfficerSummary,
  getSuggestedQuestions,
  listConversations,
  listOfficialResponses,
  listResponseDrafts,
  rejectResponseDraft,
  sendMessage,
  submitResponseDraft,
} from '../lib/assistantApi';
import type {
  AiConversation,
  AiMessage,
  CitizenResponseDraft,
  OfficialResponse,
  OfficerAssistantSummary,
  Report,
} from '../types';
import { EmptyState, ErrorAlert, FieldError } from '../components/UiPrimitives';
import { validatePromptQuery, validateRequiredText } from '../lib/validation';

const STAFF = ['officer', 'dept_officer', 'analyst', 'authority', 'admin'];

function AssistantMessageBody({ message }: { message: AiMessage }) {
  const meta = message.metadata ?? {};
  const refs = meta.reportReferences ?? [];
  const evidence = meta.evidenceReferences ?? [];
  const uncertainty = meta.uncertaintyNotes ?? [];
  const actions = meta.suggestedActions ?? [];
  return (
    <div className="space-y-2">
      <p className="text-sm text-slate-800 whitespace-pre-wrap">{meta.directAnswer ?? message.content}</p>
      {meta.directAnswer && message.content !== meta.directAnswer && (
        <p className="text-xs text-slate-600 whitespace-pre-wrap">{message.content}</p>
      )}
      {refs.length > 0 && (
        <div className="flex flex-wrap gap-1.5" data-testid="report-references">
          {refs.map((r) => (
            <span key={r} className="rounded bg-teal-50 border border-teal-200 px-2 py-0.5 text-[11px] font-mono text-teal-800">
              {r}
            </span>
          ))}
        </div>
      )}
      {evidence.length > 0 && (
        <details className="text-xs text-slate-600">
          <summary className="cursor-pointer font-medium text-slate-700">Supporting evidence</summary>
          <ul className="list-disc pl-4 mt-1 space-y-0.5">
            {evidence.map((e, i) => (
              <li key={`${e}-${i}`}>{e}</li>
            ))}
          </ul>
        </details>
      )}
      {uncertainty.length > 0 && (
        <div className="rounded border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-800" data-testid="uncertainty-note">
          {uncertainty.map((u, i) => (
            <div key={`${u}-${i}`}>{u}</div>
          ))}
        </div>
      )}
      {actions.length > 0 && (
        <div className="text-xs text-slate-700">
          <div className="font-medium">Suggested next steps (AI suggestion — requires human review, not an official decision)</div>
          <ul className="list-disc pl-4 mt-0.5 space-y-0.5">
            {actions.map((a, i) => (
              <li key={`${a}-${i}`}>{a}</li>
            ))}
          </ul>
        </div>
      )}
      <div className="text-[10px] text-slate-400">
        {meta.modelUsed ? `${meta.modelUsed}${meta.isLocalFallback ? ' · deterministic local engine' : ''}` : 'SCIP deterministic engine'}
        {meta.accessDenied ? ' · Access limited to your authorized scope' : ''}
        {meta.blockedInjection ? ' · Unsafe instruction ignored' : ''}
      </div>
    </div>
  );
}

export function AssistantPage() {
  const { user } = useAuth();
  const isStaff = Boolean(user && STAFF.includes(user.role));

  const [conversations, setConversations] = useState<AiConversation[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<AiMessage[]>([]);
  const [draft, setDraftText] = useState('');
  const [sending, setSending] = useState(false);
  const [loadingChat, setLoadingChat] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [suggested, setSuggested] = useState<string[]>([]);

  const [reports, setReports] = useState<Report[]>([]);
  const [selectedReportId, setSelectedReportId] = useState('');
  const [summary, setSummary] = useState<OfficerAssistantSummary | null>(null);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [responseDraft, setResponseDraft] = useState<CitizenResponseDraft | null>(null);
  const [drafts, setDrafts] = useState<CitizenResponseDraft[]>([]);
  const [draftText, setDraftContent] = useState('');
  const [reviewNotes, setReviewNotes] = useState('');
  const [chatFieldError, setChatFieldError] = useState<string | null>(null);
  const [draftFieldError, setDraftFieldError] = useState<string | null>(null);
  const [reviewNotesError, setReviewNotesError] = useState<string | null>(null);
  const [draftBusy, setDraftBusy] = useState(false);
  const [officialResponses, setOfficialResponses] = useState<OfficialResponse[]>([]);

  const errText = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

  const loadConversations = async (selectFirst = true) => {
    try {
      const list = await listConversations();
      setConversations(list);
      if (selectFirst && list.length > 0 && !activeId) {
        setActiveId(list[0].id);
      }
      return list;
    } catch (e) {
      setError(errText(e, 'Unable to load conversations.'));
      return [];
    }
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoadingChat(true);
      const list = await loadConversations(false);
      if (!cancelled && list.length > 0) {
        setActiveId(list[0].id);
      }
      try {
        const qs = await getSuggestedQuestions();
        if (!cancelled) setSuggested(qs);
      } catch {
        if (!cancelled) setSuggested([]);
      }
      try {
        const rep = await apiRequest<{ items: Report[] }>('/reports?limit=100');
        if (!cancelled) {
          setReports(rep.items);
          if (rep.items.length > 0) setSelectedReportId(rep.items[0].id);
        }
      } catch {
        if (!cancelled) setReports([]);
      }
      if (!cancelled) setLoadingChat(false);
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!activeId) {
      setMessages([]);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const data = await getConversation(activeId);
        if (!cancelled) setMessages(data.messages);
      } catch (e) {
        if (!cancelled) setError(errText(e, 'Unable to load this conversation.'));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeId]);

  const startNew = async () => {
    setError(null);
    try {
      const conv = await createConversation('Assistant conversation');
      setConversations((prev) => [conv, ...prev]);
      setActiveId(conv.id);
      setMessages([]);
    } catch (e) {
      setError(errText(e, 'Unable to start a new conversation.'));
    }
  };

  const send = async (e?: FormEvent) => {
    e?.preventDefault();
    if (sending) return;
    const text = draft.trim();
    const validationMsg = validatePromptQuery(text, 2, 1000);
    setChatFieldError(validationMsg);
    if (validationMsg) return;

    setError(null);
    setSending(true);
    try {
      let convId = activeId;
      if (!convId) {
        const conv = await createConversation(text.slice(0, 60));
        convId = conv.id;
        setConversations((prev) => [conv, ...prev]);
        setActiveId(conv.id);
      }
      const result = await sendMessage(convId, text, selectedReportId || undefined);
      setMessages((prev) => [...prev, result.userMessage, result.assistantMessage]);
      setDraftText('');
      setChatFieldError(null);
      const qs = result.answer.suggestedQuestions;
      if (qs.length > 0) setSuggested(qs);
      void loadConversations(false);
    } catch (err) {
      setError(errText(err, 'Unable to send message. Please try again.'));
    } finally {
      setSending(false);
    }
  };

  const loadSummary = async () => {
    if (!selectedReportId) return;
    setSummaryError(null);
    setSummaryLoading(true);
    try {
      if (isStaff) {
        const s = await getOfficerSummary(selectedReportId);
        setSummary(s);
        setDraftContent(s.draftCitizenResponse);
        const [d, o] = await Promise.all([listResponseDrafts(selectedReportId), listOfficialResponses(selectedReportId)]);
        setDrafts(d);
        setOfficialResponses(o);
        setResponseDraft(d[0] ?? null);
      } else {
        const o = await listOfficialResponses(selectedReportId);
        setOfficialResponses(o);
        setSummary(null);
      }
    } catch (err) {
      setSummaryError(errText(err, 'Unable to load assistant summary for this report.'));
      setSummary(null);
    } finally {
      setSummaryLoading(false);
    }
  };

  useEffect(() => {
    if (selectedReportId) void loadSummary();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedReportId]);

  const runDraftAction = async (fn: () => Promise<void>) => {
    setDraftBusy(true);
    setSummaryError(null);
    try {
      await fn();
      if (selectedReportId && isStaff) {
        const d = await listResponseDrafts(selectedReportId);
        setDrafts(d);
      }
    } catch (err) {
      setSummaryError(errText(err, 'Draft action failed.'));
    } finally {
      setDraftBusy(false);
    }
  };

  const reportOptions = useMemo(() => reports.slice(0, 50), [reports]);

  return (
    <div className="space-y-6" data-testid="assistant-page">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-navy-950 flex items-center gap-2">
            <Bot className="w-5 h-5 text-teal-brand-dark" /> SCIP Assistant
          </h1>
          <p className="text-xs text-slate-500 mt-0.5 max-w-2xl">
            Role-aware answers grounded in live SCIP records. AI suggestions are not official decisions — officers review and approve every citizen response.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void startNew()}
          className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-b from-navy-800 to-navy-950 px-3 py-2 text-xs font-medium text-white hover:from-navy-700 hover:to-navy-900"
        >
          <Plus className="w-3.5 h-3.5" /> New conversation
        </button>
      </div>

      {error && <ErrorAlert message={error} onRetry={() => void loadConversations()} />}

      <div className="grid lg:grid-cols-4 gap-4 items-start">
        <aside className="rounded-lg border border-line bg-white p-3 space-y-2 lg:sticky lg:top-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Conversations</div>
          {loadingChat ? (
            <div className="text-xs text-slate-500">Loading conversations…</div>
          ) : conversations.length === 0 ? (
            <div className="text-xs text-slate-500">No conversations yet. Ask a question to start one.</div>
          ) : (
            <div className="space-y-1 max-h-64 overflow-y-auto">
              {conversations.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setActiveId(c.id)}
                  className={`w-full text-left rounded-md px-2.5 py-2 text-xs ${c.id === activeId ? 'bg-gradient-to-b from-navy-800 to-navy-950 text-white' : 'text-slate-700 hover:bg-slate-50'}`}
                >
                  <span className="flex items-center gap-1.5 truncate">
                    <MessageSquare className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{c.title}</span>
                  </span>
                </button>
              ))}
            </div>
          )}
          <div className="pt-2 border-t border-slate-100">
            <label htmlFor="assistant-report" className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Report context
            </label>
            <select
              id="assistant-report"
              data-testid="report-context-select"
              value={selectedReportId}
              onChange={(e) => setSelectedReportId(e.target.value)}
              className="mt-1.5 w-full rounded-md border border-slate-300 px-2 py-1.5 text-xs"
            >
              <option value="">No specific report</option>
              {reportOptions.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.id} — {r.title.slice(0, 40)}
                </option>
              ))}
            </select>
            <p className="text-[11px] text-slate-400 mt-1">Only reports in your authorized scope are listed.</p>
          </div>
        </aside>

        <section className="lg:col-span-3 rounded-lg border border-line bg-white flex flex-col min-h-[480px]">
          <div className="flex-1 p-4 space-y-4 overflow-y-auto" data-testid="chat-history">
            {messages.length === 0 && !loadingChat && (
              <div className="space-y-3">
                <EmptyState
                  title="Ask the SCIP Assistant"
                  description={
                    user?.role === 'citizen'
                      ? 'Ask about your own report status, department, priority or timeline. Include a report reference when you have one.'
                      : 'Ask why a priority was assigned, which department handles a report, what is similar, or what to do next — answers use only your authorized scope.'
                  }
                />
                {suggested.length > 0 && (
                  <div className="flex flex-wrap gap-2 justify-center">
                    {suggested.map((q) => (
                      <button
                        key={q}
                        type="button"
                        disabled={sending}
                        onClick={() => {
                          setDraftText(q);
                          void (async () => {
                            setSending(true);
                            try {
                              let convId = activeId;
                              if (!convId) {
                                const conv = await createConversation(q.slice(0, 60));
                                convId = conv.id;
                                setConversations((prev) => [conv, ...prev]);
                                setActiveId(conv.id);
                              }
                              const result = await sendMessage(convId, q, selectedReportId || undefined);
                              setMessages((prev) => [...prev, result.userMessage, result.assistantMessage]);
                              if (result.answer.suggestedQuestions.length > 0) setSuggested(result.answer.suggestedQuestions);
                            } catch (err) {
                              setError(errText(err, 'Unable to send message.'));
                            } finally {
                              setSending(false);
                            }
                          })();
                        }}
                        className="rounded-full border border-line bg-slate-50 px-3 py-1.5 text-xs text-slate-700 hover:bg-teal-50 disabled:opacity-50"
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
            {messages.map((m) =>
              m.role === 'user' ? (
                <div key={m.id} className="flex justify-end">
                  <div className="max-w-[85%] rounded-2xl rounded-br-md bg-gradient-to-b from-navy-800 to-navy-950 px-4 py-3 text-white shadow-card">
                    <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wide opacity-70 mb-1.5">
                      <User className="w-3 h-3" /> You
                    </div>
                    <p className="text-sm leading-relaxed whitespace-pre-wrap">{m.content}</p>
                  </div>
                </div>
              ) : (
                <div key={m.id} className="flex justify-start">
                  <div className="max-w-[92%] rounded-2xl rounded-bl-md border border-line bg-surface px-4 py-3 space-y-1.5 shadow-card">
                    <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wide text-slate-brand">
                      <Bot className="w-3 h-3 text-teal-brand-dark" /> SCIP Assistant · AI suggestion, not an official decision
                    </div>
                    <AssistantMessageBody message={m} />
                  </div>
                </div>
              )
            )}
            {sending && (
              <div className="text-xs text-slate-500 flex items-center gap-2" data-testid="chat-loading">
                <span className="animate-pulse">Checking authorized SCIP records…</span>
              </div>
            )}
          </div>

          {suggested.length > 0 && messages.length > 0 && (
            <div className="px-4 pb-2 flex flex-wrap gap-1.5">
              {suggested.slice(0, 4).map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => setDraftText(q)}
                  className="rounded-full border border-line px-2.5 py-1 text-[11px] text-slate-600 hover:bg-slate-50"
                >
                  {q}
                </button>
              ))}
            </div>
          )}

          <form noValidate onSubmit={(e) => void send(e)} className="border-t border-line p-3 space-y-1">
            <div className="flex gap-2">
              <input
                aria-label="Ask the SCIP Assistant"
                aria-invalid={Boolean(chatFieldError)}
                value={draft}
                onChange={(e) => setDraftText(e.target.value)}
                onBlur={() => {
                  if (draft.trim()) setChatFieldError(validatePromptQuery(draft, 2, 1000));
                }}
                placeholder="Ask about a report, priority, department, hotspot…"
                className="scip-input min-w-0 flex-1"
              />
              <button
                type="submit"
                disabled={sending}
                className="scip-btn-teal shrink-0 disabled:opacity-50"
              >
                <Send className="w-4 h-4" />
                <span className="hidden sm:inline">{sending ? 'Asking…' : 'Ask'}</span>
              </button>
            </div>
            <FieldError message={chatFieldError} />
          </form>
        </section>
      </div>

      {/* Officer assistant / citizen approved responses */}
      <section className="rounded-lg border border-line bg-white p-4 space-y-4" data-testid="officer-assistant-panel">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-navy-950 flex items-center gap-2">
            <ClipboardList className="w-4 h-4 text-teal-brand-dark" />
            {isStaff ? 'Officer Response Assistant' : 'Approved responses & report help'}
          </h2>
          <button
            type="button"
            onClick={() => void loadSummary()}
            disabled={!selectedReportId || summaryLoading}
            className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            {summaryLoading ? 'Loading…' : 'Refresh selected report'}
          </button>
        </div>

        {summaryError && <ErrorAlert message={summaryError} />}
        {!selectedReportId && <p className="text-xs text-slate-500">Select a report above to see its assistant summary{isStaff ? ' and response draft workflow' : ''}.</p>}

        {isStaff && summary && (
          <div className="grid md:grid-cols-2 gap-4 text-xs">
            <div className="space-y-2">
              <div className="font-semibold text-navy-950">Report summary</div>
              <p className="text-slate-700">
                <strong>{String(summary.summary.title ?? '')}</strong> — {String(summary.summary.status ?? '')} · {String(summary.summary.category ?? '')} ·{' '}
                {String(summary.summary.locationName ?? '')}
              </p>
              {summary.suggestedDepartmentAction && <p className="text-slate-700">{summary.suggestedDepartmentAction}</p>}
              <div className="font-semibold text-navy-950 pt-1">Why this priority?</div>
              <ul className="list-disc pl-4 text-slate-700 space-y-0.5">
                {summary.priorityExplanation.map((line, i) => (
                  <li key={`${line}-${i}`}>{line}</li>
                ))}
              </ul>
              {summary.similarReports.length > 0 && (
                <>
                  <div className="font-semibold text-navy-950 pt-1">Similar / duplicate evidence</div>
                  <ul className="list-disc pl-4 text-slate-700 space-y-0.5">
                    {summary.similarReports.map((s, i) => {
                      const row = s as Record<string, unknown>;
                      return (
                        <li key={`${String(row.reportId)}-${i}`}>
                          {String(row.reportId)}: {String(row.reportTitle ?? '')} ({Math.round(Number(row.similarityScore ?? 0) * 100)}% similar)
                        </li>
                      );
                    })}
                  </ul>
                </>
              )}
            </div>
            <div className="space-y-2">
              <div className="font-semibold text-navy-950">Suggested investigation steps</div>
              <ul className="list-disc pl-4 text-slate-700 space-y-0.5">
                {summary.suggestedInvestigationSteps.map((s, i) => (
                  <li key={`${s}-${i}`}>{s}</li>
                ))}
              </ul>
              {summary.uncertaintyNotes.length > 0 && (
                <div className="rounded border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-amber-800">
                  <span className="flex items-center gap-1 font-medium">
                    <ShieldAlert className="w-3.5 h-3.5" /> Uncertainty
                  </span>
                  {summary.uncertaintyNotes.map((u, i) => (
                    <div key={`${u}-${i}`}>{u}</div>
                  ))}
                </div>
              )}
              {summary.officerDecision ? (
                <p className="text-slate-700">Officer decision recorded: {JSON.stringify(summary.officerDecision)}</p>
              ) : (
                <p className="text-slate-500">No officer decision recorded yet for this report.</p>
              )}
            </div>
          </div>
        )}

        {isStaff && selectedReportId && (
          <div className="border-t border-slate-100 pt-3 space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-semibold text-navy-950">Citizen response draft</span>
              <span className="text-slate-400">AI drafts are suggestions — a reviewer must approve before the citizen sees anything.</span>
            </div>
            <textarea
              aria-label="Citizen response draft"
              data-testid="draft-textarea"
              aria-invalid={Boolean(draftFieldError)}
              value={responseDraft ? responseDraft.content : draftText}
              onChange={(e) => {
                if (responseDraft) setResponseDraft({ ...responseDraft, content: e.target.value });
                else setDraftContent(e.target.value);
              }}
              onBlur={() => {
                const val = responseDraft ? responseDraft.content : draftText;
                if (val.trim()) setDraftFieldError(validateRequiredText(val, 'Response draft', 10, 3000));
              }}
              rows={5}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            <FieldError message={draftFieldError} />
            {responseDraft && (
              <div className="text-xs text-slate-600">
                Draft {responseDraft.id} · status <strong>{responseDraft.status}</strong>
                {responseDraft.aiGenerated ? ' · AI-generated' : ' · officer-written'}
                {responseDraft.reviewNotes ? ` · Reviewer note: ${responseDraft.reviewNotes}` : ''}
              </div>
            )}
            <div>
              <input
                aria-label="Review notes"
                aria-invalid={Boolean(reviewNotesError)}
                value={reviewNotes}
                onChange={(e) => setReviewNotes(e.target.value)}
                placeholder="Review notes for approve / reject (min 5 chars when rejecting)"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
              <FieldError message={reviewNotesError} />
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={draftBusy}
                onClick={() =>
                  void runDraftAction(async () => {
                    const edited = summary && draftText !== summary.draftCitizenResponse ? draftText : undefined;
                    const created = await createResponseDraft(selectedReportId, edited || (summary ? undefined : draftText || undefined));
                    setResponseDraft(created);
                    setDraftFieldError(null);
                  })
                }
                className="rounded-md bg-gradient-to-b from-navy-800 to-navy-950 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
              >
                Create AI draft
              </button>
              <button
                type="button"
                disabled={draftBusy || !responseDraft || responseDraft.status !== 'draft'}
                onClick={() => {
                  if (!responseDraft) return;
                  const err = validateRequiredText(responseDraft.content, 'Response draft', 10, 3000);
                  setDraftFieldError(err);
                  if (err) return;
                  void runDraftAction(async () => setResponseDraft(await editResponseDraft(responseDraft.id, responseDraft.content.trim())));
                }}
                className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 disabled:opacity-50"
              >
                Save edits
              </button>
              <button
                type="button"
                disabled={draftBusy || !responseDraft || responseDraft.status !== 'draft'}
                onClick={() => responseDraft && void runDraftAction(async () => setResponseDraft(await submitResponseDraft(responseDraft.id)))}
                className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 disabled:opacity-50"
              >
                Submit for approval
              </button>
              <button
                type="button"
                disabled={draftBusy || !responseDraft || !['draft', 'submitted_for_approval'].includes(responseDraft.status)}
                onClick={() =>
                  responseDraft &&
                  void runDraftAction(async () => {
                    const res = await approveResponseDraft(responseDraft.id, reviewNotes.trim() || undefined);
                    setResponseDraft(res.draft);
                    setReviewNotesError(null);
                    const o = await listOfficialResponses(selectedReportId);
                    setOfficialResponses(o);
                  })
                }
                className="inline-flex items-center gap-1 rounded-md bg-gradient-to-b from-teal-brand to-teal-brand-dark px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
              >
                <CheckCircle2 className="w-3.5 h-3.5" /> Approve &amp; send to citizen
              </button>
              <button
                type="button"
                disabled={draftBusy || !responseDraft || !['draft', 'submitted_for_approval'].includes(responseDraft.status)}
                onClick={() => {
                  if (!responseDraft) return;
                  const notesToSend = reviewNotes.trim() || 'Needs revision before approval.';
                  const err = validateRequiredText(notesToSend, 'Review notes', 5, 1000);
                  setReviewNotesError(err);
                  if (err) return;
                  void runDraftAction(async () => setResponseDraft(await rejectResponseDraft(responseDraft.id, notesToSend)));
                }}
                className="rounded-md border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-medium text-red-700 disabled:opacity-50"
              >
                Reject draft
              </button>
            </div>
            {drafts.length > 1 && (
              <div className="text-xs text-slate-600">
                Draft history: {drafts.map((d) => `${d.id} (${d.status})`).join(' · ')}
              </div>
            )}
          </div>
        )}

        {officialResponses.length > 0 && (
          <div className="border-t border-slate-100 pt-3 space-y-2">
            <div className="text-xs font-semibold text-navy-950">Official (approved) responses</div>
            {officialResponses.map((r) => (
              <div key={r.id} className="rounded-md border border-teal-100 bg-teal-50/60 px-3 py-2 text-xs text-slate-700">
                <div className="font-medium text-teal-900">{r.id} · approved {r.approvedAt}</div>
                <p className="mt-0.5 whitespace-pre-wrap">{r.content}</p>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
