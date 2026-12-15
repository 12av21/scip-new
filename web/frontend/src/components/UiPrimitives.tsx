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
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium border uppercase ${styles[urgency]}`}>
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
    <span className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium border tabular-nums ${styles[priority]}`}>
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
      : 'bg-slate-100 text-slate-700 border-slate-200';
  return (
    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium border capitalize ${cls}`}>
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
      <div className="grid grid-cols-5 gap-1.5">
        {REPORT_STAGES.map((stage, idx) => {
          const done = idx <= activeIdx;
          return (
            <div key={stage.key} className="space-y-1.5">
              <div className={`h-1.5 rounded-full ${done ? 'bg-[#0F766E]' : 'bg-slate-200'}`} />
              <div className="flex items-center gap-1 text-[11px] font-medium">
                {done ? (
                  <CheckCircle2 className="w-3 h-3 text-[#0F766E] shrink-0" />
                ) : (
                  <Clock className="w-3 h-3 text-slate-400 shrink-0" />
                )}
                <span className={done ? 'text-[#0F2537]' : 'text-slate-400'}>{stage.label}</span>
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
      className="flex items-start justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
    >
      <div className="flex items-start gap-2">
        <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
        <span>{message}</span>
      </div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="text-xs font-medium underline hover:no-underline shrink-0"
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
      className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800"
    >
      <CheckCircle2 className="w-4 h-4 shrink-0" />
      <span>{message}</span>
    </div>
  );
}

export function FieldError({ id, message }: { id?: string; message?: string | null }) {
  if (!message) return null;
  return (
    <p id={id} role="alert" className="mt-1 text-xs text-red-700">
      {message}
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
    <div className="rounded-lg border border-dashed border-slate-300 bg-white p-8 text-center">
      <Inbox className="w-8 h-8 mx-auto text-slate-400 mb-2" />
      <h3 className="text-sm font-semibold text-[#0F2537]">{title}</h3>
      <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
