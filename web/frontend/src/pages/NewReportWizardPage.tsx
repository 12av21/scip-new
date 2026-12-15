import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { LocateFixed, Sparkles, Upload, X } from 'lucide-react';
import { apiRequest, extractFieldErrors } from '../lib/api';
import {
  validateCategory,
  validateCoordinates,
  validateImageFiles,
  validateOptionalPinCode,
  validateRequiredText,
  validateUrgency,
} from '../lib/validation';
import {
  REPORT_CATEGORIES,
  type GeographyData,
  type LocationSource,
  type Report,
  type ReportCategory,
  type UrgencyLevel,
} from '../types';
import { AuthenticatedImage, ErrorAlert, FieldError } from '../components/UiPrimitives';

interface AiPreviewSuggestion {
  predictedCategory: ReportCategory;
  confidence: number;
  entities: { infrastructure: string[]; hazards: string[]; locations: string[]; temporal: string[] };
  suggestedSeverity: UrgencyLevel;
}

const MIN_LAT = 28.605;
const MAX_LAT = 28.645;
const MIN_LNG = 77.2;
const MAX_LNG = 77.24;

export function NewReportWizardPage() {
  const navigate = useNavigate();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const idempotencyKeyRef = useRef<string>(
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? `web-${crypto.randomUUID()}`
      : `web-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
  );

  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [geo, setGeo] = useState<GeographyData | null>(null);

  // Step 1
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<ReportCategory>('Water & Drainage');
  const [urgency, setUrgency] = useState<UrgencyLevel>('medium');
  const [aiSuggestion, setAiSuggestion] = useState<AiPreviewSuggestion | null>(null);

  // Step 2
  const [stateId, setStateId] = useState('IN-UT-DL');
  const [districtId, setDistrictId] = useState('IN-DIST-DL-01');
  const [localityId, setLocalityId] = useState('IN-LOC-DL-01');
  const [locationName, setLocationName] = useState('');
  const [pinCode, setPinCode] = useState('110001');
  const [latInput, setLatInput] = useState('28.6142');
  const [lngInput, setLngInput] = useState('77.2091');
  const [latitude, setLatitude] = useState(28.6142);
  const [longitude, setLongitude] = useState(77.2091);
  const [locationAccuracyMeters, setLocationAccuracyMeters] = useState<number | null>(null);
  const [locationSource, setLocationSource] = useState<LocationSource>('preset');
  const [gpsStatus, setGpsStatus] = useState<string | null>(null);

  // Step 3
  const [uploadedUrls, setUploadedUrls] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);

  // Validation & Submission
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiRequest<GeographyData>('/geography')
      .then(setGeo)
      .catch(() => {
        // fallback gracefully
      });
  }, []);

  useEffect(() => {
    const combined = `${title} ${description}`.trim();
    if (combined.length < 10) {
      setAiSuggestion(null);
      return;
    }
    const timer = setTimeout(() => {
      apiRequest<{ suggestion: AiPreviewSuggestion | null }>('/ai/preview', {
        method: 'POST',
        body: JSON.stringify({ title, description }),
      })
        .then((res) => setAiSuggestion(res.suggestion))
        .catch(() => setAiSuggestion(null));
    }, 350);
    return () => clearTimeout(timer);
  }, [title, description]);

  useEffect(() => {
    if (step !== 2 || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.fillStyle = '#F1F5F9';
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = '#CBD5E1';
    ctx.lineWidth = 1;
    for (let i = 1; i < 6; i += 1) {
      ctx.beginPath();
      ctx.moveTo((w * i) / 6, 0);
      ctx.lineTo((w * i) / 6, h);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(0, (h * i) / 6);
      ctx.lineTo(w, (h * i) / 6);
      ctx.stroke();
    }

    const px = Math.min(0.95, Math.max(0.05, (longitude - MIN_LNG) / (MAX_LNG - MIN_LNG))) * w;
    const py = Math.min(0.95, Math.max(0.05, (MAX_LAT - latitude) / (MAX_LAT - MIN_LAT))) * h;

    ctx.fillStyle = 'rgba(15, 118, 110, 0.2)';
    ctx.beginPath();
    ctx.arc(px, py, 16, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#0F766E';
    ctx.beginPath();
    ctx.arc(px, py, 6, 0, Math.PI * 2);
    ctx.fill();
  }, [step, latitude, longitude]);

  const setFieldError = (key: string, msg: string | null) => {
    setFieldErrors((prev) => {
      const next = { ...prev };
      if (msg) next[key] = msg;
      else delete next[key];
      return next;
    });
  };

  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const normX = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const normY = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));
    const nextLng = Number((MIN_LNG + normX * (MAX_LNG - MIN_LNG)).toFixed(5));
    const nextLat = Number((MAX_LAT - normY * (MAX_LAT - MIN_LAT)).toFixed(5));
    setLongitude(nextLng);
    setLatitude(nextLat);
    setLngInput(String(nextLng));
    setLatInput(String(nextLat));
    setLocationAccuracyMeters(null);
    setLocationSource('manual_map');
    setFieldError('latitude', null);
    setFieldError('longitude', null);
    setGpsStatus('Manual coordinate pin updated.');
  };

  const handleCoordBlur = () => {
    const parsedLat = Number(latInput);
    const parsedLng = Number(lngInput);
    const errs = validateCoordinates(parsedLat, parsedLng, locationAccuracyMeters);
    setFieldError('latitude', errs.latitude ?? null);
    setFieldError('longitude', errs.longitude ?? null);
    if (!errs.latitude && !errs.longitude) {
      setLatitude(parsedLat);
      setLongitude(parsedLng);
      setLocationAccuracyMeters(null);
      if (locationSource === 'gps' || locationSource === 'preset') {
        setLocationSource('manual_map');
      }
    }
  };

  const captureBrowserGps = () => {
    if (!navigator.geolocation) {
      setGpsStatus('Browser geolocation unavailable. Use the map grid to place a manual pin.');
      return;
    }
    setGpsStatus('Requesting GPS fix…');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(5));
        const lng = Number(pos.coords.longitude.toFixed(5));
        const acc = Number.isFinite(pos.coords.accuracy) ? Math.round(pos.coords.accuracy) : null;
        setLatitude(lat);
        setLongitude(lng);
        setLatInput(String(lat));
        setLngInput(String(lng));
        setLocationAccuracyMeters(acc);
        setLocationSource('gps');
        setFieldError('latitude', null);
        setFieldError('longitude', null);
        setGpsStatus(`Device GPS declared (±${acc ?? '?'}m)`);
      },
      () => {
        setGpsStatus('Location permission denied or unavailable. Map pin remains editable.');
      },
      { timeout: 6000 }
    );
  };

  const handleFileUpload = async (files: FileList | null) => {
    if (!files || files.length === 0 || uploading) return;
    const selectedFiles = Array.from(files);
    const fileError = validateImageFiles(selectedFiles, uploadedUrls.length);
    if (fileError) {
      setFieldError('files', fileError);
      setError(fileError);
      return;
    }
    setFieldError('files', null);
    setUploading(true);
    setError(null);
    try {
      const formData = new FormData();
      selectedFiles.forEach((f) => formData.append('files', f));
      const res = await apiRequest<{ files: string[] }>('/uploads', {
        method: 'POST',
        body: formData,
      });
      setUploadedUrls((prev) => [...prev, ...res.files].slice(0, 4));
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Upload failed.';
      setFieldError('files', msg);
      setError(msg);
    } finally {
      setUploading(false);
    }
  };

  const validateStepAndNext = () => {
    setError(null);
    if (step === 1) {
      const tErr = validateRequiredText(title, 'Issue headline', 5, 160);
      const dErr = validateRequiredText(description, 'Detailed observation', 12, 3000);
      const cErr = validateCategory(category);
      const uErr = validateUrgency(urgency);
      const errs: Record<string, string> = {};
      if (tErr) errs.title = tErr;
      if (dErr) errs.description = dErr;
      if (cErr) errs.category = cErr;
      if (uErr) errs.urgency = uErr;
      setFieldErrors(errs);
      if (Object.keys(errs).length > 0) {
        setError('Please fix the highlighted fields before continuing.');
        return;
      }
      setStep(2);
    } else if (step === 2) {
      let resolvedLocName = locationName.trim();
      if (resolvedLocName.length < 2) {
        const matchedLoc = geo?.localities.find((l) => l.id === localityId)?.name;
        if (matchedLoc) {
          resolvedLocName = matchedLoc;
          setLocationName(matchedLoc);
        }
      }
      const parsedLat = Number(latInput);
      const parsedLng = Number(lngInput);
      const locErr = validateRequiredText(resolvedLocName, 'Spot / street name', 2, 160);
      const pinErr = validateOptionalPinCode(pinCode);
      const coordErrs = validateCoordinates(parsedLat, parsedLng, locationAccuracyMeters);

      const errs: Record<string, string> = {};
      if (locErr) errs.locationName = locErr;
      if (pinErr) errs.pinCode = pinErr;
      if (coordErrs.latitude) errs.latitude = coordErrs.latitude;
      if (coordErrs.longitude) errs.longitude = coordErrs.longitude;
      if (coordErrs.accuracy) errs.latitude = coordErrs.accuracy;
      setFieldErrors(errs);
      if (Object.keys(errs).length > 0) {
        setError('Please correct the location details before continuing.');
        return;
      }
      setLatitude(parsedLat);
      setLongitude(parsedLng);
      setStep(3);
    } else if (step === 3) {
      setStep(4);
    }
  };

  const handleFinalSubmit = async () => {
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const resolvedLoc =
        locationName.trim() ||
        geo?.localities.find((l) => l.id === localityId)?.name ||
        'Municipal Sector';

      const res = await apiRequest<{ report: Report }>('/reports', {
        method: 'POST',
        headers: {
          'Idempotency-Key': idempotencyKeyRef.current,
        },
        body: JSON.stringify({
          title: title.trim(),
          description: description.trim(),
          category,
          urgency,
          locationName: resolvedLoc,
          latitude,
          longitude,
          stateId: stateId || null,
          districtId: districtId || null,
          localityId: localityId || null,
          pinCode: pinCode.trim() || null,
          locationSource,
          locationAccuracyMeters,
          images: uploadedUrls,
        }),
      });
      navigate(`/citizen/reports?id=${encodeURIComponent(res.report.id)}`);
    } catch (e) {
      setFieldErrors((prev) => ({ ...prev, ...extractFieldErrors(e) }));
      setError(e instanceof Error ? e.message : 'Submission failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const districts = geo?.districts.filter((d) => d.stateId === stateId) ?? [];
  const localities = geo?.localities.filter((l) => l.districtId === districtId) ?? [];

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-[#0F2537]">Report a Community Issue</h1>
        <p className="text-xs text-slate-500 mt-0.5">Step {step} of 4 • Missing GPS never reduces triage priority.</p>
      </div>

      {/* Stepper */}
      <div className="grid grid-cols-4 gap-2 text-xs">
        {['1. Details', '2. Location', '3. Evidence', '4. Review'].map((label, idx) => (
          <div
            key={label}
            className={`rounded-md border px-2.5 py-2 font-medium ${
              step === idx + 1
                ? 'border-[#0F2537] bg-[#0F2537] text-white'
                : step > idx + 1
                  ? 'border-teal-200 bg-teal-50 text-[#0F766E]'
                  : 'border-slate-200 bg-white text-slate-500'
            }`}
          >
            {label}
          </div>
        ))}
      </div>

      {error && <ErrorAlert message={error} />}

      <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
        {step === 1 && (
          <>
            <div className="space-y-1.5">
              <label htmlFor="report-title" className="block text-xs font-medium text-slate-700">Issue Headline *</label>
              <input
                id="report-title"
                type="text"
                aria-invalid={Boolean(fieldErrors.title)}
                aria-describedby={fieldErrors.title ? 'report-title-error' : undefined}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                onBlur={() => setFieldError('title', validateRequiredText(title, 'Issue headline', 5, 160))}
                placeholder="e.g., Blocked stormwater drain outside Sector 4 Market"
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
              />
              <FieldError id="report-title-error" message={fieldErrors.title} />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="report-description" className="block text-xs font-medium text-slate-700">Detailed Observation *</label>
              <textarea
                id="report-description"
                rows={4}
                aria-invalid={Boolean(fieldErrors.description)}
                aria-describedby={fieldErrors.description ? 'report-desc-error' : undefined}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                onBlur={() => setFieldError('description', validateRequiredText(description, 'Detailed observation', 12, 3000))}
                placeholder="Describe visible infrastructure impact, hazards, and approximate duration..."
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
              />
              <FieldError id="report-desc-error" message={fieldErrors.description} />
            </div>

            {aiSuggestion && (
              <div className="rounded-md border border-teal-200 bg-teal-50/60 p-3.5 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 font-medium text-[#0F766E]">
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>
                      AI Suggestion: {aiSuggestion.predictedCategory} ({Math.round(aiSuggestion.confidence * 100)}% conf) • Suggested Urgency: {aiSuggestion.suggestedSeverity.toUpperCase()}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setCategory(aiSuggestion.predictedCategory);
                      setUrgency(aiSuggestion.suggestedSeverity);
                    }}
                    className="rounded bg-[#0F766E] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#0D655E]"
                  >
                    Apply Suggestion
                  </button>
                </div>
                <p className="text-slate-600">Your selected category and urgency are never overwritten automatically.</p>
              </div>
            )}

            <div className="grid sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label htmlFor="report-category" className="block text-xs font-medium text-slate-700">Category</label>
                <select
                  id="report-category"
                  value={category}
                  onChange={(e) => setCategory(e.target.value as ReportCategory)}
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm bg-white"
                >
                  {REPORT_CATEGORIES.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <label htmlFor="report-urgency" className="block text-xs font-medium text-slate-700">Urgency</label>
                <select
                  id="report-urgency"
                  value={urgency}
                  onChange={(e) => setUrgency(e.target.value as UrgencyLevel)}
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm bg-white"
                >
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="critical">Critical (Immediate Hazard)</option>
                </select>
              </div>
            </div>
          </>
        )}

        {step === 2 && (
          <>
            <div className="grid sm:grid-cols-3 gap-3">
              <div className="space-y-1">
                <label htmlFor="report-state" className="block text-xs font-medium text-slate-700">State / UT</label>
                <select
                  id="report-state"
                  value={stateId}
                  onChange={(e) => {
                    const nextState = e.target.value;
                    setStateId(nextState);
                    const firstDist = geo?.districts.find((d) => d.stateId === nextState);
                    setDistrictId(firstDist?.id || '');
                    const firstLoc = geo?.localities.find((l) => l.districtId === firstDist?.id);
                    setLocalityId(firstLoc?.id || '');
                    if (firstLoc?.pinCode) setPinCode(firstLoc.pinCode);
                  }}
                  className="w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs bg-white"
                >
                  {(geo?.states ?? [{ id: 'IN-UT-DL', name: 'Delhi' }]).map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label htmlFor="report-district" className="block text-xs font-medium text-slate-700">District</label>
                <select
                  id="report-district"
                  value={districtId}
                  onChange={(e) => {
                    setDistrictId(e.target.value);
                    const loc = geo?.localities.find((l) => l.districtId === e.target.value);
                    setLocalityId(loc?.id || '');
                    if (loc?.pinCode) setPinCode(loc.pinCode);
                  }}
                  className="w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs bg-white"
                >
                  {districts.length === 0 ? <option value="">Any / Not Listed</option> : null}
                  {districts.map((d) => (
                    <option key={d.id} value={d.id}>{d.name}</option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label htmlFor="report-locality" className="block text-xs font-medium text-slate-700">Locality</label>
                <select
                  id="report-locality"
                  value={localityId}
                  onChange={(e) => {
                    setLocalityId(e.target.value);
                    const loc = geo?.localities.find((l) => l.id === e.target.value);
                    if (loc?.pinCode) setPinCode(loc.pinCode);
                  }}
                  className="w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs bg-white"
                >
                  {localities.length === 0 ? <option value="">Standard Locality</option> : null}
                  {localities.map((l) => (
                    <option key={l.id} value={l.id}>{l.name}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2 space-y-1">
                <label htmlFor="report-location-name" className="block text-xs font-medium text-slate-700">Spot / Street Name *</label>
                <input
                  id="report-location-name"
                  type="text"
                  aria-invalid={Boolean(fieldErrors.locationName)}
                  aria-describedby={fieldErrors.locationName ? 'report-loc-error' : undefined}
                  value={locationName}
                  onChange={(e) => setLocationName(e.target.value)}
                  onBlur={() => setFieldError('locationName', validateRequiredText(locationName, 'Spot / street name', 2, 160))}
                  placeholder="e.g., Sector 4 Market Gate 2"
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                />
                <FieldError id="report-loc-error" message={fieldErrors.locationName} />
              </div>
              <div className="space-y-1">
                <label htmlFor="report-pin" className="block text-xs font-medium text-slate-700">PIN Code</label>
                <input
                  id="report-pin"
                  type="text"
                  maxLength={6}
                  aria-invalid={Boolean(fieldErrors.pinCode)}
                  aria-describedby={fieldErrors.pinCode ? 'report-pin-error' : undefined}
                  value={pinCode}
                  onChange={(e) => setPinCode(e.target.value.replace(/\D/g, ''))}
                  onBlur={() => setFieldError('pinCode', validateOptionalPinCode(pinCode))}
                  placeholder="110001"
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm tabular-nums"
                />
                <FieldError id="report-pin-error" message={fieldErrors.pinCode} />
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label htmlFor="report-lat" className="block text-xs font-medium text-slate-700">Latitude (-90 to 90)</label>
                <input
                  id="report-lat"
                  type="number"
                  step="any"
                  aria-invalid={Boolean(fieldErrors.latitude)}
                  aria-describedby={fieldErrors.latitude ? 'report-lat-error' : undefined}
                  value={latInput}
                  onChange={(e) => setLatInput(e.target.value)}
                  onBlur={handleCoordBlur}
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm tabular-nums"
                />
                <FieldError id="report-lat-error" message={fieldErrors.latitude} />
              </div>
              <div className="space-y-1">
                <label htmlFor="report-lng" className="block text-xs font-medium text-slate-700">Longitude (-180 to 180)</label>
                <input
                  id="report-lng"
                  type="number"
                  step="any"
                  aria-invalid={Boolean(fieldErrors.longitude)}
                  aria-describedby={fieldErrors.longitude ? 'report-lng-error' : undefined}
                  value={lngInput}
                  onChange={(e) => setLngInput(e.target.value)}
                  onBlur={handleCoordBlur}
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm tabular-nums"
                />
                <FieldError id="report-lng-error" message={fieldErrors.longitude} />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-slate-600 tabular-nums">
                  Coordinates: {latitude}, {longitude} • Source: <span className="uppercase font-medium">{locationSource}</span>
                  {locationAccuracyMeters !== null ? ` (±${locationAccuracyMeters}m)` : ''}
                  {gpsStatus ? ` — ${gpsStatus}` : ''}
                </div>
                <button
                  type="button"
                  onClick={captureBrowserGps}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-[#0F2537] hover:bg-slate-50"
                >
                  <LocateFixed className="w-3.5 h-3.5" />
                  Use Device GPS
                </button>
              </div>
              <canvas
                ref={canvasRef}
                width={600}
                height={180}
                onClick={handleCanvasClick}
                className="w-full h-44 rounded-lg border border-slate-200 cursor-crosshair"
              />
              <p className="text-[11px] text-slate-500">Click anywhere on the grid to place a manual location pin.</p>
            </div>
          </>
        )}

        {step === 3 && (
          <div className="space-y-4">
            <div className="space-y-1">
              <div className="text-sm font-medium text-[#0F2537]">Attach Photographic Evidence (Optional, up to 4)</div>
              <p className="text-xs text-slate-500">Accepted formats: JPG, PNG, WEBP up to 5 MB each.</p>
            </div>

            <label className="flex flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 bg-slate-50 p-6 cursor-pointer hover:bg-slate-100 transition-colors">
              <Upload className="w-5 h-5 text-slate-500 mb-1.5" />
              <span className="text-xs font-medium text-[#0F2537]">
                {uploading ? 'Uploading securely…' : 'Select images to upload'}
              </span>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                multiple
                disabled={uploading || uploadedUrls.length >= 4}
                onChange={(e) => void handleFileUpload(e.target.files)}
                className="hidden"
              />
            </label>
            <FieldError message={fieldErrors.files} />

            {uploadedUrls.length > 0 && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {uploadedUrls.map((url) => (
                  <div key={url} className="relative rounded-md border border-slate-200 overflow-hidden bg-slate-100 aspect-square">
                    <AuthenticatedImage src={url} alt="Uploaded evidence" className="w-full h-full object-cover" />
                    <button
                      type="button"
                      aria-label="Remove attachment"
                      onClick={() => setUploadedUrls((prev) => prev.filter((u) => u !== url))}
                      className="absolute top-1 right-1 rounded-full bg-slate-900/75 p-1 text-white"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {step === 4 && (
          <div className="space-y-4 text-xs">
            <h2 className="text-sm font-semibold text-[#0F2537]">Review Submission</h2>
            <div className="rounded-md border border-slate-200 bg-slate-50 p-4 space-y-2">
              <div><span className="text-slate-500">Headline:</span> <span className="font-medium text-[#0F2537]">{title}</span></div>
              <div><span className="text-slate-500">Category & Urgency:</span> {category} • {urgency.toUpperCase()}</div>
              <div><span className="text-slate-500">Location:</span> {locationName || 'Municipal Sector'} (PIN {pinCode || 'N/A'}) • {latitude}, {longitude} ({locationSource})</div>
              <div><span className="text-slate-500">Evidence Attachments:</span> {uploadedUrls.length} file(s)</div>
              <p className="text-slate-600 pt-1 border-t border-slate-200">{description}</p>
            </div>
            <p className="text-[11px] text-slate-500">
              Privacy Notice: Your name and contact details remain restricted to authorized municipal officers and will never appear on the public tracking page.
            </p>
          </div>
        )}

        <div className="flex items-center justify-between pt-3 border-t border-slate-200">
          <button
            type="button"
            disabled={step === 1 || submitting}
            onClick={() => setStep((s) => Math.max(1, s - 1) as 1 | 2 | 3 | 4)}
            className="rounded-md border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700 disabled:opacity-40"
          >
            Back
          </button>

          {step < 4 ? (
            <button
              type="button"
              onClick={validateStepAndNext}
              className="rounded-md bg-[#0F2537] px-5 py-2 text-xs font-medium text-white hover:bg-[#193A56]"
            >
              Continue
            </button>
          ) : (
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleFinalSubmit()}
              className="rounded-md bg-[#0F766E] px-5 py-2 text-xs font-medium text-white hover:bg-[#0D655E] disabled:opacity-50"
            >
              {submitting ? 'Submitting…' : 'Confirm & Submit Grievance'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
