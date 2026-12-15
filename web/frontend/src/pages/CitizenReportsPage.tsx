import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Pencil, Trash2 } from 'lucide-react';
import { apiRequest, editReport, extractFieldErrors } from '../lib/api';
import {
  REPORT_EDITABLE_STATUSES,
  validateCategory,
  validateCoordinates,
  validateOptionalPinCode,
  validateRequiredText,
  validateUrgency,
} from '../lib/validation';
import {
  REPORT_CATEGORIES,
  type AIAnalysis,
  type IndiaCivicIntelligence,
  type LocationSource,
  type Report,
  type ReportCategory,
  type RiskScore,
  type UrgencyLevel,
} from '../types';
import {
  AuthenticatedImage,
  EmptyState,
  ErrorAlert,
  FieldError,
  FiveStageTimeline,
  PriorityBadge,
  StatusBadge,
  SuccessAlert,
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
  const [notice, setNotice] = useState<string | null>(null);

  // Edit state
  const [editing, setEditing] = useState(false);
  const [editSaving, setEditSaving] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editCategory, setEditCategory] = useState<ReportCategory>('Water & Drainage');
  const [editUrgency, setEditUrgency] = useState<UrgencyLevel>('medium');
  const [editLocationName, setEditLocationName] = useState('');
  const [editPinCode, setEditPinCode] = useState('');
  const [editLat, setEditLat] = useState('');
  const [editLng, setEditLng] = useState('');
  const [editSource, setEditSource] = useState<LocationSource>('manual_map');
  const [editErrors, setEditErrors] = useState<Record<string, string>>({});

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
    setEditing(false);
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

  const startEditing = (report: Report) => {
    setEditTitle(report.title);
    setEditDesc(report.description);
    setEditCategory(report.category);
    setEditUrgency(report.urgency);
    setEditLocationName(report.locationName);
    setEditPinCode(report.pinCode ?? '');
    setEditLat(String(report.latitude));
    setEditLng(String(report.longitude));
    setEditSource(report.locationSource);
    setEditErrors({});
    setNotice(null);
    setError(null);
    setEditing(true);
  };

  const validateEditFields = (): Record<string, string> => {
    const errs: Record<string, string> = {};
    const tErr = validateRequiredText(editTitle, 'Title', 5, 160);
    const dErr = validateRequiredText(editDesc, 'Description', 12, 3000);
    const cErr = validateCategory(editCategory);
    const uErr = validateUrgency(editUrgency);
    const lErr = validateRequiredText(editLocationName, 'Location name', 2, 160);
    const pErr = validateOptionalPinCode(editPinCode);
    const parsedLat = Number(editLat);
    const parsedLng = Number(editLng);
    const coordErrs = validateCoordinates(parsedLat, parsedLng);

    if (tErr) errs.title = tErr;
    if (dErr) errs.description = dErr;
    if (cErr) errs.category = cErr;
    if (uErr) errs.urgency = uErr;
    if (lErr) errs.locationName = lErr;
    if (pErr) errs.pinCode = pErr;
    if (coordErrs.latitude) errs.latitude = coordErrs.latitude;
    if (coordErrs.longitude) errs.longitude = coordErrs.longitude;
    return errs;
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected || editSaving) return;
    const errs = validateEditFields();
    setEditErrors(errs);
    if (Object.keys(errs).length > 0) return;

    setEditSaving(true);
    setError(null);
    setNotice(null);
    try {
      await editReport(selected.report.id, {
        title: editTitle.trim(),
        description: editDesc.trim(),
        category: editCategory,
        urgency: editUrgency,
        locationName: editLocationName.trim(),
        pinCode: editPinCode.trim() || null,
        latitude: Number(editLat),
        longitude: Number(editLng),
        locationSource: editSource,
      });
      setEditing(false);
      setNotice('Report updated and re-analyzed.');
      await loadDetail(selected.report.id);
      const listRes = await apiRequest<{ items: Report[] }>('/reports?scope=mine&limit=50');
      setReports(listRes.items);
    } catch (err) {
      setEditErrors((prev) => ({ ...prev, ...extractFieldErrors(err) }));
      setError(err instanceof Error ? err.message : 'Unable to save report changes.');
    } finally {
      setEditSaving(false);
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

  const canEditSelected = selected?.report ? REPORT_EDITABLE_STATUSES.has(selected.report.status) : false;

  return (
    <div className="space-y-5">
      <div>
        <p className="scip-eyebrow">Citizen reports</p>
        <h1 className="scip-page-title mt-1.5">My Submitted Reports</h1>
        <p className="scip-page-subtitle">Track status timelines, edit active submissions, review scheme guidance, and withdraw drafts.</p>
      </div>

      {error && <ErrorAlert message={error} onRetry={() => void loadList()} />}
      {notice && <SuccessAlert message={notice} />}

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
          <div className="scip-card divide-y divide-line overflow-hidden lg:col-span-5 lg:sticky lg:top-24">
            {reports.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => void loadDetail(r.id)}
                className={`w-full text-left p-4 transition-colors hover:bg-surface sm:px-5 ${
                  selected?.report.id === r.id ? 'border-l-[3px] border-l-teal-brand bg-teal-brand/[0.05]' : 'border-l-[3px] border-l-transparent'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-mono font-semibold text-slate-brand">{r.id}</span>
                  <StatusBadge status={r.status} />
                </div>
                <div className="text-sm font-bold text-navy-950 mt-1.5">{r.title}</div>
                <div className="text-xs text-slate-brand mt-1">{r.category} • {r.locationName}</div>
              </button>
            ))}
          </div>

          {/* Detail Panel */}
          <div className="lg:col-span-7">
            {loadingDetail ? (
              <div className="scip-card p-6 text-sm text-slate-brand">Loading dossier…</div>
            ) : selected?.report ? (
              <div className="scip-card space-y-5 p-6">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="text-xs font-mono text-slate-500">{selected.report.id}</div>
                    <h2 className="text-base font-semibold text-navy-950 mt-0.5">{selected.report.title}</h2>
                    <div className="text-xs text-slate-500 mt-1">
                      {selected.report.category} • {selected.report.locationName} • Filed {new Date(selected.report.createdAt).toLocaleString()}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <UrgencyBadge urgency={selected.report.urgency} />
                    <StatusBadge status={selected.report.status} />
                  </div>
                </div>

                {editing ? (
                  <form noValidate onSubmit={handleSaveEdit} className="rounded-md border border-slate-200 bg-slate-50 p-4 space-y-3">
                    <div className="text-xs font-semibold text-navy-950">Edit Grievance Details</div>
                    <div>
                      <label htmlFor="edit-report-title" className="block text-xs font-medium text-slate-700 mb-1">Title</label>
                      <input
                        id="edit-report-title"
                        type="text"
                        aria-invalid={Boolean(editErrors.title)}
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        onBlur={() =>
                          setEditErrors((p) => {
                            const next = { ...p };
                            const m = validateRequiredText(editTitle, 'Title', 5, 160);
                            if (m) next.title = m;
                            else delete next.title;
                            return next;
                          })
                        }
                        className="scip-input text-xs"
                      />
                      <FieldError message={editErrors.title} />
                    </div>
                    <div>
                      <label htmlFor="edit-report-desc" className="block text-xs font-medium text-slate-700 mb-1">Description</label>
                      <textarea
                        id="edit-report-desc"
                        rows={3}
                        aria-invalid={Boolean(editErrors.description)}
                        value={editDesc}
                        onChange={(e) => setEditDesc(e.target.value)}
                        onBlur={() =>
                          setEditErrors((p) => {
                            const next = { ...p };
                            const m = validateRequiredText(editDesc, 'Description', 12, 3000);
                            if (m) next.description = m;
                            else delete next.description;
                            return next;
                          })
                        }
                        className="scip-input text-xs"
                      />
                      <FieldError message={editErrors.description} />
                    </div>
                    <div className="grid sm:grid-cols-2 gap-3">
                      <div>
                        <label htmlFor="edit-report-cat" className="block text-xs font-medium text-slate-700 mb-1">Category</label>
                        <select
                          id="edit-report-cat"
                          value={editCategory}
                          onChange={(e) => setEditCategory(e.target.value as ReportCategory)}
                          className="scip-input text-xs"
                        >
                          {REPORT_CATEGORIES.map((c) => (
                            <option key={c} value={c}>{c}</option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label htmlFor="edit-report-urg" className="block text-xs font-medium text-slate-700 mb-1">Urgency</label>
                        <select
                          id="edit-report-urg"
                          value={editUrgency}
                          onChange={(e) => setEditUrgency(e.target.value as UrgencyLevel)}
                          className="scip-input text-xs"
                        >
                          <option value="low">Low</option>
                          <option value="medium">Medium</option>
                          <option value="high">High</option>
                          <option value="critical">Critical</option>
                        </select>
                      </div>
                    </div>
                    <div className="grid sm:grid-cols-2 gap-3">
                      <div>
                        <label htmlFor="edit-report-loc" className="block text-xs font-medium text-slate-700 mb-1">Location Name</label>
                        <input
                          id="edit-report-loc"
                          type="text"
                          value={editLocationName}
                          onChange={(e) => setEditLocationName(e.target.value)}
                          onBlur={() =>
                            setEditErrors((p) => {
                              const next = { ...p };
                              const m = validateRequiredText(editLocationName, 'Location name', 2, 160);
                              if (m) next.locationName = m;
                              else delete next.locationName;
                              return next;
                            })
                          }
                          className="scip-input text-xs"
                        />
                        <FieldError message={editErrors.locationName} />
                      </div>
                      <div>
                        <label htmlFor="edit-report-pin" className="block text-xs font-medium text-slate-700 mb-1">PIN Code</label>
                        <input
                          id="edit-report-pin"
                          type="text"
                          maxLength={6}
                          value={editPinCode}
                          onChange={(e) => setEditPinCode(e.target.value.replace(/\D/g, ''))}
                          onBlur={() =>
                            setEditErrors((p) => {
                              const next = { ...p };
                              const m = validateOptionalPinCode(editPinCode);
                              if (m) next.pinCode = m;
                              else delete next.pinCode;
                              return next;
                            })
                          }
                          className="scip-input text-xs"
                        />
                        <FieldError message={editErrors.pinCode} />
                      </div>
                    </div>
                    <div className="grid sm:grid-cols-2 gap-3">
                      <div>
                        <label htmlFor="edit-report-lat" className="block text-xs font-medium text-slate-700 mb-1">Latitude</label>
                        <input
                          id="edit-report-lat"
                          type="number"
                          step="any"
                          value={editLat}
                          onChange={(e) => setEditLat(e.target.value)}
                          className="scip-input text-xs"
                        />
                        <FieldError message={editErrors.latitude} />
                      </div>
                      <div>
                        <label htmlFor="edit-report-lng" className="block text-xs font-medium text-slate-700 mb-1">Longitude</label>
                        <input
                          id="edit-report-lng"
                          type="number"
                          step="any"
                          value={editLng}
                          onChange={(e) => setEditLng(e.target.value)}
                          className="scip-input text-xs"
                        />
                        <FieldError message={editErrors.longitude} />
                      </div>
                    </div>
                    <div className="flex justify-end gap-2 pt-1">
                      <button
                        type="button"
                        disabled={editSaving}
                        onClick={() => setEditing(false)}
                        className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={editSaving}
                        className="rounded-md bg-gradient-to-b from-teal-brand to-teal-brand-dark px-4 py-1.5 text-xs font-medium text-white hover:brightness-105 disabled:opacity-50"
                      >
                        {editSaving ? 'Saving…' : 'Save Changes'}
                      </button>
                    </div>
                  </form>
                ) : (
                  <p className="text-xs text-slate-700 leading-relaxed">{selected.report.description}</p>
                )}

                <PriorityAssessmentPanel reportId={selected.report.id} canReassess={false} />

                {selected.report.images.length > 0 && (
                  <div className="grid grid-cols-4 gap-2">
                    {selected.report.images.map((src) => (
                      <AuthenticatedImage
                        key={src}
                        src={src}
                        alt="Attachment"
                        className="rounded border border-slate-200 aspect-square object-cover w-full h-full"
                      />
                    ))}
                  </div>
                )}

                <div className="pt-2 border-t border-slate-200">
                  <div className="text-xs font-medium text-navy-950 mb-2">Five-Stage Progress</div>
                  <FiveStageTimeline status={selected.report.status} />
                </div>

                <div className="rounded-md border border-slate-200 bg-slate-50 p-4 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-navy-950">AI Explanation ({selected.analysis.modelUsed})</span>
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
                  <div className="font-semibold text-navy-950">Civic Intelligence & Escalation</div>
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
                  <div className="pt-2 border-t border-slate-200 flex justify-end gap-2">
                    {canEditSelected && !editing && (
                      <button
                        type="button"
                        onClick={() => startEditing(selected.report)}
                        className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-navy-950 hover:bg-slate-50"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        Edit Report
                      </button>
                    )}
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
