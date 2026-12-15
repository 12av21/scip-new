import React, { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Clock, ImageOff, Inbox } from 'lucide-react';
import { fetchAuthenticatedMediaBlobUrl, resolveMediaUrl } from '../lib/api';
import type { IncidentPriority, IncidentStatus, ReportStatus, UrgencyLevel } from '../types';

export function UrgencyBadge({ urgency }: { urgency: UrgencyLevel }) {
  const styles: Record<UrgencyLevel, string> = {
    critical: 'bg-red-50 text-red-700 border-red-200',
    high: 'bg-amber-50 text-amber-800 border-amber-200',
    medium: 'bg-sky-50 text-sky-800 border-sky-200',
    low: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  };
  const dots: Record<UrgencyLevel, string> = {
    critical: 'bg-red-500',
    high: 'bg-amber-500',
    medium: 'bg-sky-500',
    low: 'bg-emerald-500',
  };
  return (
    <span className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide border ${styles[urgency]}`}>
      <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${dots[urgency]}`} />
      {urgency}
    </span>
  );
}

export function PriorityBadge({ priority }: { priority: IncidentPriority }) {
  const styles: Record<IncidentPriority, string> = {
    P1_CRITICAL: 'bg-red-50 text-red-700 border-red-200',
    P2_HIGH: 'bg-amber-50 text-amber-800 border-amber-200',
    P3_MEDIUM: 'bg-sky-50 text-sky-800 border-sky-200',
    P4_LOW: 'bg-slate-100 text-slate-700 border-slate-200',
  };
  return (
    <span className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-bold tracking-wide border tabular-nums ${styles[priority]}`}>
      {priority}
    </span>
  );
}

export function StatusBadge({ status }: { status: ReportStatus | IncidentStatus }) {
  const resolved = status === 'resolved' || status === 'closed';
  const cls = resolved
    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
    : status === 'dismissed'
      ? 'bg-slate-100 text-slate-500 border-slate-200'
      : 'bg-navy-950/[0.04] text-navy-950 border-line';
  const dot = resolved ? 'bg-emerald-500' : status === 'dismissed' ? 'bg-slate-400' : 'bg-teal-brand';
  return (
    <span className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-semibold border capitalize ${cls}`}>
      <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${dot}`} />
      {status.replace(/_/g, ' ')}
    </span>
  );
}

const REPORT_STAGES: Array<{ key: ReportStatus; label: string }> = [
  { key: 'submitted', label: 'Submitted' },
  { key: 'analyzed', label: 'AI Analyzed' },
  { key: 'linked', label: 'Clustered' },
  { key: 'assigned', label: 'Assigned' },
  { key: 'resolved', label: 'Resolved' },
];

export function FiveStageTimeline({ status }: { status: ReportStatus }) {
  const activeIdx =
    status === 'submitted' || status === 'processing'
      ? 0
      : status === 'analyzed'
        ? 1
        : status === 'linked' || status === 'under_review'
          ? 2
          : status === 'assigned'
            ? 3
            : 4;

  return (
    <div className="space-y-2">
      <div className="grid grid-cols-5 gap-1.5 sm:gap-2.5" role="list" aria-label="Report progress">
        {REPORT_STAGES.map((stage, idx) => {
          const done = idx <= activeIdx;
          const current = idx === activeIdx;
          return (
            <div key={stage.key} className="space-y-2" role="listitem" aria-current={current ? 'step' : undefined}>
              <div className={`h-2 rounded-full transition-colors duration-300 ${done ? 'bg-gradient-to-r from-teal-brand-dark to-teal-brand' : 'bg-slate-200'}`} />
              <div className="flex items-center gap-1 text-[11px] font-semibold leading-tight">
                {done ? (
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-teal-brand-dark" />
                ) : (
                  <Clock className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                )}
                <span className={done ? 'text-navy-950' : 'text-slate-400'}>{stage.label}</span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function ErrorAlert({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div
      role="alert"
      className="flex items-start justify-between gap-3 rounded-2xl border border-red-200 bg-red-50/80 px-4 py-3 text-sm text-red-800 shadow-card"
    >
      <div className="flex items-start gap-2 min-w-0">
        <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
        <span className="leading-relaxed">{message}</span>
      </div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="shrink-0 rounded-full border border-red-200 bg-white px-3 py-1 text-xs font-bold text-red-700 shadow-card transition hover:bg-red-100"
        >
          Retry
        </button>
      )}
    </div>
  );
}

export function SuccessAlert({ message }: { message: string }) {
  return (
    <div
      role="status"
      className="flex items-start gap-2 rounded-2xl border border-emerald-200 bg-emerald-50/80 px-4 py-3 text-xs leading-relaxed text-emerald-900 shadow-card"
    >
      <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
      <span>{message}</span>
    </div>
  );
}

export function FieldError({ id, message }: { id?: string; message?: string | null }) {
  if (!message) return null;
  return (
    <p id={id} role="alert" className="mt-1.5 flex items-start gap-1.5 text-xs font-medium leading-relaxed text-red-700">
      <AlertCircle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{message}</span>
    </p>
  );
}

export function AuthenticatedImage({
  src,
  alt,
  className,
}: {
  src: string;
  alt: string;
  className?: string;
}) {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let createdUrl: string | null = null;
    setFailed(false);

    if (!src.startsWith('/uploads/')) {
      setObjectUrl(resolveMediaUrl(src));
      return () => {};
    }

    fetchAuthenticatedMediaBlobUrl(src)
      .then((blobUrl) => {
        if (cancelled) {
          URL.revokeObjectURL(blobUrl);
          return;
        }
        createdUrl = blobUrl;
        setObjectUrl(blobUrl);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });

    return () => {
      cancelled = true;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [src]);

  if (failed) {
    return (
      <div className={`flex flex-col items-center justify-center bg-slate-100 text-slate-400 p-2 ${className ?? ''}`}>
        <ImageOff className="w-5 h-5" />
        <span className="text-[10px] mt-1">Evidence locked</span>
      </div>
    );
  }

  if (!objectUrl) {
    return <div className={`animate-pulse bg-slate-100 ${className ?? ''}`} aria-label={alt} />;
  }

  return <img src={objectUrl} alt={alt} className={className} />;
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="rounded-2xl border border-dashed border-slate-300 bg-white/70 px-6 py-10 text-center shadow-card">
      <span className="mx-auto mb-3 inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-surface text-slate-brand ring-1 ring-line">
        <Inbox className="w-6 h-6" />
      </span>
      <h3 className="text-sm font-bold text-navy-950">{title}</h3>
      <p className="text-sm text-slate-brand mt-1.5 max-w-md mx-auto leading-relaxed">{description}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}
