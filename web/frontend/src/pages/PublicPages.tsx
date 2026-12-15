import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowRight, CheckCircle2, Search, ShieldCheck } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useLanguage } from '../context/LanguageContext';
import type { PublicTrackResult } from '../types';
import { ErrorAlert, FiveStageTimeline, StatusBadge, UrgencyBadge } from '../components/UiPrimitives';

interface PublicOverview {
  totalObservations: number;
  activeClusters: number;
  activeIncidents: number;
  p1CriticalIncidents: number;
  resolvedObservations: number;
  departmentsCount: number;
}

export function HomePage() {
  const { t } = useLanguage();
  const [overview, setOverview] = useState<PublicOverview | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiRequest<PublicOverview>('/public/overview')
      .then(setOverview)
      .catch((e) => setError(e instanceof Error ? e.message : 'Unable to load platform overview.'));
  }, []);

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-12 sm:py-16 space-y-16">
      {/* Compact Hero */}
      <section className="relative max-w-3xl space-y-6">
        <div aria-hidden="true" className="pointer-events-none absolute -top-10 -left-10 h-56 w-56 rounded-full bg-teal-brand/10 blur-3xl" />
        <p className="relative inline-flex items-center gap-2 rounded-full border border-teal-brand/25 bg-teal-brand/[0.07] px-3.5 py-1.5 text-[11px] font-bold uppercase tracking-[0.14em] text-teal-brand-dark">
          Civic Incident Intelligence
        </p>
        <h1 className="relative text-4xl sm:text-5xl font-bold tracking-tight text-navy-950 leading-[1.08]">
          {t('hero.headline')}
        </h1>
        <p className="relative text-base sm:text-lg text-slate-brand leading-relaxed">
          {t('hero.subtext')}
        </p>
        <div className="flex flex-wrap gap-3 pt-1">
          <Link
            to="/citizen/report/new"
            className="scip-btn-primary px-6 py-3 text-[15px]"
          >
            {t('cta.report')}
            <ArrowRight className="w-4 h-4" />
          </Link>
          <Link
            to="/track"
            className="scip-btn-secondary px-6 py-3 text-[15px]"
          >
            {t('cta.track')}
          </Link>
        </div>
      </section>

      {/* Small Live Platform Overview */}
      <section className="space-y-3">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
          Live Platform Overview
        </h2>
        {error ? (
          <ErrorAlert message={error} />
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[
              { label: 'Observations Logged', value: overview ? String(overview.totalObservations) : '—' },
              { label: 'Detected Clusters', value: overview ? String(overview.activeClusters) : '—' },
              { label: 'P1 Critical Active', value: overview ? String(overview.p1CriticalIncidents) : '—' },
              { label: 'Resolved Cases', value: overview ? String(overview.resolvedObservations) : '—' },
            ].map((item) => (
              <div key={item.label} className="scip-card-hover p-5">
                <div className="text-3xl font-bold tracking-tight text-navy-950 tabular-nums">{item.value}</div>
                <div className="text-xs font-medium text-slate-brand mt-1.5">{item.label}</div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Three-Step Explanation */}
      <section className="grid sm:grid-cols-3 gap-4">
        {[
          {
            step: '01',
            title: 'Citizen Observation',
            body: 'Submit infrastructure or safety observations with location coordinates, PIN validation, and optional photo evidence.',
          },
          {
            step: '02',
            title: 'Structured AI Triage',
            body: 'On-server TF-IDF classification, similarity scan, explainable risk scoring, and DBSCAN clustering identify patterns without altering your input.',
          },
          {
            step: '03',
            title: 'Verified Human Action',
            body: 'Authorized field and department officers verify ground reality before dispatching municipal crews and updating status timelines.',
          },
        ].map((card) => (
          <div key={card.step} className="scip-card-hover p-6 space-y-2.5">
            <div className="inline-flex rounded-lg bg-teal-brand/10 px-2 py-1 text-xs font-extrabold text-teal-brand-dark tabular-nums ring-1 ring-teal-brand/20">{card.step}</div>
            <h3 className="text-[15px] font-bold text-navy-950">{card.title}</h3>
            <p className="text-sm text-slate-brand leading-relaxed">{card.body}</p>
          </div>
        ))}
      </section>

      {/* Responsible AI Statement */}
      <section className="scip-card flex items-start gap-4 p-6">
        <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-teal-brand/10 text-teal-brand-dark ring-1 ring-teal-brand/20">
          <ShieldCheck className="w-5 h-5" />
        </span>
        <div className="space-y-1.5">
          <div className="text-[15px] font-bold text-navy-950">Responsible AI & Human Oversight</div>
          <p className="text-sm text-slate-brand leading-relaxed">{t('charter.text')}</p>
        </div>
      </section>
    </div>
  );
}

export function AboutPage() {
  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-12 space-y-8">
      <div className="space-y-2">
        <p className="scip-eyebrow">About SCIP</p>
        <h1 className="text-3xl font-bold tracking-tight text-navy-950 sm:text-4xl">About SCIP</h1>
        <p className="text-[15px] leading-relaxed text-slate-brand">
          Smart Community Intelligence Platform connects municipal residents and accountable public departments through structured civic data.
        </p>
      </div>

      <div className="grid sm:grid-cols-2 gap-4">
        <div className="scip-card-hover p-6 space-y-2">
          <h2 className="text-[15px] font-bold text-navy-950">Platform Mission</h2>
          <p className="text-sm text-slate-brand leading-relaxed">
            Turn fragmented civic complaints into verifiable spatio-temporal intelligence so critical infrastructure hazards receive timely engineering attention.
          </p>
        </div>
        <div className="scip-card-hover p-6 space-y-2">
          <h2 className="text-[15px] font-bold text-navy-950">Human Oversight First</h2>
          <p className="text-sm text-slate-brand leading-relaxed">
            Automated models assist triage, duplicate screening, and cluster discovery, while every incident confirmation, dispatch, and closure requires an authenticated human officer.
          </p>
        </div>
        <div className="scip-card-hover p-6 space-y-2">
          <h2 className="text-[15px] font-bold text-navy-950">Responsible AI Principles</h2>
          <ul className="text-sm text-slate-brand space-y-1.5 list-disc pl-4 leading-relaxed">
            <li>Incident priority, evidence confidence, and geographic confidence remain independent metrics.</li>
            <li>Missing GPS coordinates never automatically reduce emergency triage priority.</li>
            <li>AI similarity flags are never presented as proof of fraud.</li>
          </ul>
        </div>
        <div className="scip-card-hover p-6 space-y-2">
          <h2 className="text-[15px] font-bold text-navy-950">Web & Android Parity</h2>
          <p className="text-sm text-slate-brand leading-relaxed">
            SCIP Web shares canonical domain rules, taxonomy, India Civic Intelligence schemes, and versioned sync APIs with the native Android application.
          </p>
        </div>
      </div>
    </div>
  );
}

export function HowItWorksPage() {
  const stages = [
    {
      title: '1. Report',
      desc: 'Residents file an observation across 8 municipal categories with administrative location, PIN code, optional GPS/map pin, and up to 4 verified photo attachments.',
    },
    {
      title: '2. AI-Assisted Analysis',
      desc: 'Deterministic TF-IDF classification, bilingual entity extraction, 5-factor explainable risk scoring, duplicate proximity scanning, and DBSCAN clustering run transparently.',
    },
    {
      title: '3. Human Verification',
      desc: 'Field Officers inspect physical ground conditions using structured checklists while Department Desk Officers and Authority Directors review AI-proposed clusters.',
    },
    {
      title: '4. Action & Resolution',
      desc: 'Verified incidents route to municipal departments with Indian civic scheme alignment and escalation SLAs, updating the public Reference ID timeline automatically.',
    },
  ];

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-12 space-y-6">
      <div>
        <p className="scip-eyebrow">Process</p>
        <h1 className="mt-2 text-3xl font-bold tracking-tight text-navy-950 sm:text-4xl">How SCIP Works</h1>
        <p className="text-[15px] text-slate-brand mt-2 leading-relaxed">Four accountable stages from civic observation to verified municipal resolution.</p>
      </div>
      <div className="space-y-3">
        {stages.map((s) => (
          <div key={s.title} className="scip-card-hover flex items-start gap-4 p-6">
            <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-teal-brand/10 text-teal-brand-dark ring-1 ring-teal-brand/20">
              <CheckCircle2 className="w-5 h-5" />
            </span>
            <div>
              <h2 className="text-[15px] font-bold text-navy-950">{s.title}</h2>
              <p className="text-sm text-slate-brand mt-1.5 leading-relaxed">{s.desc}</p>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function PublicTrackPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [refId, setRefId] = useState(searchParams.get('id') || 'REP-2026-001');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [result, setResult] = useState<PublicTrackResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const validateRefId = (val: string): string | null => {
    const clean = val.trim();
    if (!clean) return 'Enter a report reference ID (e.g. REP-2026-001).';
    if (!/^[A-Z0-9_-]{3,60}$/i.test(clean)) {
      return 'Reference ID must be 3-60 letters, numbers, hyphens, or underscores.';
    }
    return null;
  };

  const performLookup = async (idToLookup: string) => {
    if (loading) return;
    const msg = validateRefId(idToLookup);
    setFieldError(msg);
    if (msg) return;
    const clean = idToLookup.trim().toUpperCase();
    setLoading(true);
    setError(null);
    try {
      const data = await apiRequest<PublicTrackResult>(`/public/track/${encodeURIComponent(clean)}`);
      setResult(data);
      setSearchParams({ id: clean });
    } catch (e) {
      setResult(null);
      setError(e instanceof Error ? e.message : 'Unable to locate report.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const initial = searchParams.get('id');
    if (initial) void performLookup(initial);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-12 space-y-6">
      <div className="space-y-1.5">
        <p className="scip-eyebrow">Public tracking</p>
        <h1 className="text-2xl font-bold tracking-tight text-navy-950 sm:text-3xl">Track a Public Report</h1>
        <p className="text-sm leading-relaxed text-slate-brand">
          Enter a SCIP Reference ID (for example <span className="font-mono font-semibold text-navy-950">REP-2026-001</span>). Citizen identities and personal contact details are never exposed publicly.
        </p>
      </div>

      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void performLookup(refId);
        }}
        className="space-y-1"
      >
        <div className="flex flex-col sm:flex-row gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              aria-label="Report Reference ID"
              aria-invalid={Boolean(fieldError)}
              aria-describedby={fieldError ? 'track-ref-error' : undefined}
              value={refId}
              onChange={(e) => setRefId(e.target.value)}
              onBlur={() => setFieldError(validateRefId(refId))}
              placeholder="REP-2026-001"
              className="scip-input pl-10 pr-3.5 font-mono uppercase"
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="scip-btn-primary disabled:opacity-50"
          >
            {loading ? 'Searching…' : 'Track'}
          </button>
        </div>
        {fieldError && (
          <p id="track-ref-error" role="alert" className="text-xs text-red-700">
            {fieldError}
          </p>
        )}
      </form>

      {error && <ErrorAlert message={error} />}

      {result && (
        <div className="scip-card space-y-5 p-6">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div className="text-xs font-mono font-semibold text-slate-brand">{result.report.id}</div>
              <h2 className="text-lg font-bold text-navy-950 mt-1">{result.report.title}</h2>
              <div className="text-sm text-slate-brand mt-1">
                {result.report.category} • {result.report.locationName}
                {result.report.pinCode ? ` (${result.report.pinCode})` : ''}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <UrgencyBadge urgency={result.report.urgency} />
              <StatusBadge status={result.report.status} />
            </div>
          </div>

          <FiveStageTimeline status={result.report.status} />

          <div className="rounded-md bg-slate-50 border border-slate-200 p-3.5 text-xs text-slate-700 space-y-1">
            <div className="font-medium text-navy-950">Public Verification & AI Summary</div>
            <p>{result.report.safeSummary}</p>
            <p className="text-slate-500">
              Risk Index: {result.safeAiSummary.riskScore}/100 • Verification: {result.safeAiSummary.verificationStatus.replace(/_/g, ' ')}
            </p>
          </div>

          <div className="text-[11px] text-slate-400">
            Submitted {new Date(result.report.createdAt).toLocaleString()} • Last updated{' '}
            {new Date(result.report.updatedAt).toLocaleString()}
          </div>
        </div>
      )}
    </div>
  );
}
