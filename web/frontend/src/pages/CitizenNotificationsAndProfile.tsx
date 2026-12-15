import React, { useEffect, useState } from 'react';
import { CheckCheck, ShieldAlert, ShieldCheck } from 'lucide-react';
import {
  ApiError,
  apiRequest,
  confirmVerificationOtp,
  extractFieldErrors,
  getVerificationStatus,
  requestVerificationOtp,
} from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { ROLE_LABELS, useLanguage } from '../context/LanguageContext';
import {
  normalizeIndianMobile,
  validateOptionalIndianMobile,
  validateOtpCode,
  validateRequiredText,
} from '../lib/validation';
import type { NotificationItem, VerificationStatusPayload } from '../types';
import { EmptyState, ErrorAlert, FieldError, SuccessAlert } from '../components/UiPrimitives';

export function CitizenNotificationsPage() {
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<{ notifications: NotificationItem[] }>('/notifications');
      setItems(res.notifications);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to fetch notifications.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const markRead = async (id: string) => {
    await apiRequest(`/notifications/${encodeURIComponent(id)}/read`, { method: 'PATCH' });
    setItems((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
  };

  const markAllRead = async () => {
    await apiRequest('/notifications/read-all', { method: 'POST' });
    setItems((prev) => prev.map((n) => ({ ...n, read: true })));
  };

  return (
    <div className="max-w-3xl space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold text-[#0F2537]">Notifications</h1>
          <p className="text-xs text-slate-500">Updates regarding your submissions and municipal assignments.</p>
        </div>
        {items.some((n) => !n.read) && (
          <button
            type="button"
            onClick={() => void markAllRead()}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-[#0F2537] hover:bg-slate-50"
          >
            <CheckCheck className="w-3.5 h-3.5" />
            Mark All Read
          </button>
        )}
      </div>

      {error && <ErrorAlert message={error} onRetry={() => void load()} />}

      {loading ? (
        <div className="text-xs text-slate-500">Loading notifications…</div>
      ) : items.length === 0 ? (
        <EmptyState title="No notifications" description="You are caught up on all updates." />
      ) : (
        <div className="space-y-2">
          {items.map((n) => (
            <div
              key={n.id}
              onClick={() => !n.read && void markRead(n.id)}
              className={`rounded-lg border p-4 cursor-pointer transition-colors ${
                n.read ? 'border-slate-200 bg-white' : 'border-teal-200 bg-teal-50/40'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="text-sm font-medium text-[#0F2537]">{n.title}</div>
                <span className="text-[11px] uppercase text-slate-500">{n.priority}</span>
              </div>
              <p className="text-xs text-slate-600 mt-1">{n.message}</p>
              <div className="text-[11px] text-slate-400 mt-1.5">{new Date(n.createdAt).toLocaleString()}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function CitizenProfilePage() {
  const { user, updateProfile, refreshUser } = useAuth();
  const { lang, setLang } = useLanguage();

  const [name, setName] = useState(user?.name || '');
  const [phone, setPhone] = useState(user?.phone || '');
  const [preferredLanguage, setPreferredLanguage] = useState<'EN' | 'HI'>(user?.preferredLanguage || lang);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [verStatus, setVerStatus] = useState<VerificationStatusPayload | null>(null);
  const [otpChannel, setOtpChannel] = useState<'email' | 'sms' | null>(null);
  const [otpCode, setOtpCode] = useState('');
  const [otpError, setOtpError] = useState<string | null>(null);
  const [otpSuccess, setOtpSuccess] = useState<string | null>(null);
  const [otpBusy, setOtpBusy] = useState(false);
  const [resendAvailableAt, setResendAvailableAt] = useState<Record<'email' | 'sms', string | null>>({
    email: null,
    sms: null,
  });
  const [clock, setClock] = useState(Date.now());

  const loadVerificationStatus = async () => {
    try {
      const s = await getVerificationStatus();
      setVerStatus(s);
      setOtpError(null);
    } catch (err) {
      setOtpError(err instanceof Error ? `Unable to load verification status: ${err.message}` : 'Unable to load verification status.');
    }
  };

  useEffect(() => {
    if (user) {
      void loadVerificationStatus();
    }
  }, [user]);

  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  if (!user) return null;

  const validateField = (field: 'name' | 'phone', value: string) => {
    const msg =
      field === 'name'
        ? validateRequiredText(value, 'Full name', 2, 100)
        : validateOptionalIndianMobile(value);
    setFieldErrors((prev) => {
      const next = { ...prev };
      if (msg) next[field] = msg;
      else delete next[field];
      return next;
    });
    return msg;
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    const errs: Record<string, string> = {};
    const nameErr = validateRequiredText(name, 'Full name', 2, 100);
    const phoneErr = validateOptionalIndianMobile(phone);
    if (nameErr) errs.name = nameErr;
    if (phoneErr) errs.phone = phoneErr;
    setFieldErrors(errs);
    if (Object.keys(errs).length > 0) return;

    setSaving(true);
    setError(null);
    setSavedMsg(null);
    try {
      const updated = await updateProfile({
        name: name.trim(),
        phone: phone.trim() ? normalizeIndianMobile(phone) : null,
        preferredLanguage,
      });
      setLang(updated.preferredLanguage);
      setPhone(updated.phone || '');
      setSavedMsg('Profile preferences updated.');
      await loadVerificationStatus();
    } catch (err) {
      setFieldErrors((prev) => ({ ...prev, ...extractFieldErrors(err) }));
      setError(err instanceof Error ? err.message : 'Unable to save profile.');
    } finally {
      setSaving(false);
    }
  };

  const handleSendOtp = async (channel: 'email' | 'sms') => {
    if (otpBusy) return;
    setOtpBusy(true);
    setOtpError(null);
    setOtpSuccess(null);
    try {
      const res = await requestVerificationOtp(channel);
      setOtpChannel(channel);
      setOtpCode('');
      setResendAvailableAt((current) => ({ ...current, [channel]: res.resendAvailableAt }));
      setOtpSuccess(`Verification code sent to ${res.maskedTarget}.`);
    } catch (err) {
      if (err instanceof ApiError) {
        const retryAfterSeconds = err.retryAfterSeconds;
        if (typeof retryAfterSeconds === 'number' && retryAfterSeconds > 0) {
          setResendAvailableAt((current) => ({
            ...current,
            [channel]: new Date(Date.now() + retryAfterSeconds * 1000).toISOString(),
          }));
        }
      }
      setOtpError(err instanceof Error ? err.message : 'Unable to request verification code.');
    } finally {
      setOtpBusy(false);
    }
  };

  const cooldownSeconds = (channel: 'email' | 'sms') => {
    const until = resendAvailableAt[channel];
    return until ? Math.max(0, Math.ceil((Date.parse(until) - clock) / 1000)) : 0;
  };

  const handleConfirmOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!otpChannel || otpBusy) return;
    const codeErr = validateOtpCode(otpCode);
    if (codeErr) {
      setOtpError(codeErr);
      return;
    }
    setOtpBusy(true);
    setOtpError(null);
    setOtpSuccess(null);
    try {
      const res = await confirmVerificationOtp(otpChannel, otpCode.trim());
      setOtpSuccess(`${res.channel === 'email' ? 'Email' : 'Mobile number'} verified successfully.`);
      setOtpChannel(null);
      setOtpCode('');
      await Promise.all([refreshUser(), loadVerificationStatus()]);
    } catch (err) {
      setOtpError(err instanceof Error ? err.message : 'Invalid verification code.');
    } finally {
      setOtpBusy(false);
    }
  };

  return (
    <div className="max-w-xl space-y-5">
      <div>
        <h1 className="text-xl font-semibold text-[#0F2537]">Account Profile</h1>
        <p className="text-xs text-slate-500">Role: {ROLE_LABELS[user.role][lang]} • {user.email}</p>
      </div>

      {error && <ErrorAlert message={error} />}
      {savedMsg && <SuccessAlert message={savedMsg} />}

      <form noValidate onSubmit={handleSave} className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
        <div className="space-y-1">
          <label htmlFor="profile-name" className="block text-xs font-medium text-slate-700">Full Name</label>
          <input
            id="profile-name"
            type="text"
            aria-invalid={Boolean(fieldErrors.name)}
            aria-describedby={fieldErrors.name ? 'profile-name-error' : undefined}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={() => validateField('name', name)}
            className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
          />
          <FieldError id="profile-name-error" message={fieldErrors.name} />
        </div>
        <div className="space-y-1">
          <label htmlFor="profile-phone" className="block text-xs font-medium text-slate-700">Indian Mobile Number</label>
          <input
            id="profile-phone"
            type="tel"
            aria-invalid={Boolean(fieldErrors.phone)}
            aria-describedby={fieldErrors.phone ? 'profile-phone-error' : undefined}
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            onBlur={() => validateField('phone', phone)}
            placeholder="+91 9811001122"
            className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
          />
          <FieldError id="profile-phone-error" message={fieldErrors.phone} />
        </div>
        <div className="space-y-1">
          <label htmlFor="profile-lang" className="block text-xs font-medium text-slate-700">Preferred Language</label>
          <select
            id="profile-lang"
            value={preferredLanguage}
            onChange={(e) => setPreferredLanguage(e.target.value as 'EN' | 'HI')}
            className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm bg-white"
          >
            <option value="EN">English (EN)</option>
            <option value="HI">हिन्दी (HI)</option>
          </select>
        </div>
        <button
          type="submit"
          disabled={saving}
          className="rounded-md bg-[#0F2537] px-4 py-2 text-xs font-medium text-white hover:bg-[#193A56] disabled:opacity-50"
        >
          {saving ? 'Saving…' : 'Save Changes'}
        </button>
      </form>

      {/* Contact Identity Verification */}
      <section className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-[#0F2537]">Contact Identity Verification</h2>
            <p className="text-xs text-slate-500">Verified only after genuine server-side OTP delivery confirmation.</p>
          </div>
        </div>

        {otpError && <ErrorAlert message={otpError} />}
        {otpSuccess && <SuccessAlert message={otpSuccess} />}

        <div className="space-y-3 text-xs">
          {/* Email verification row */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-200 p-3">
            <div className="space-y-0.5">
              <div className="font-medium text-[#0F2537] flex items-center gap-1.5">
                {user.emailVerified ? (
                  <ShieldCheck className="w-4 h-4 text-emerald-700" />
                ) : (
                  <ShieldAlert className="w-4 h-4 text-amber-600" />
                )}
                <span>Email: {user.email}</span>
              </div>
              <div className="text-[11px] text-slate-500">
                Status: {user.emailVerified ? 'Verified' : 'Unverified'} • Provider:{' '}
                {verStatus?.providers.email.configured ? verStatus.providers.email.provider : 'Not Configured'}
              </div>
            </div>
            {!user.emailVerified && (
              <button
                type="button"
                disabled={otpBusy || !verStatus?.providers.email.configured || cooldownSeconds('email') > 0}
                onClick={() => void handleSendOtp('email')}
                className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-[#0F2537] hover:bg-slate-50 disabled:opacity-50"
              >
                {!verStatus?.providers.email.configured
                  ? 'Provider Not Configured'
                  : cooldownSeconds('email') > 0
                    ? `Resend in ${cooldownSeconds('email')}s`
                    : otpChannel === 'email'
                      ? 'Resend Email OTP'
                      : 'Send Email OTP'}
              </button>
            )}
          </div>

          {/* SMS verification row */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-200 p-3">
            <div className="space-y-0.5">
              <div className="font-medium text-[#0F2537] flex items-center gap-1.5">
                {user.phoneVerified ? (
                  <ShieldCheck className="w-4 h-4 text-emerald-700" />
                ) : (
                  <ShieldAlert className="w-4 h-4 text-amber-600" />
                )}
                <span>Mobile: {user.phone ?? 'Not provided'}</span>
              </div>
              <div className="text-[11px] text-slate-500">
                Status: {user.phoneVerified ? 'Verified' : 'Unverified'} • Provider:{' '}
                {verStatus?.providers.sms.configured ? verStatus.providers.sms.provider : 'Not Configured'}
              </div>
            </div>
            {!user.phoneVerified && (
              <button
                type="button"
                disabled={otpBusy || !user.phone || !verStatus?.providers.sms.configured || cooldownSeconds('sms') > 0}
                onClick={() => void handleSendOtp('sms')}
                className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-[#0F2537] hover:bg-slate-50 disabled:opacity-50"
              >
                {!user.phone
                  ? 'Add Mobile First'
                  : verStatus?.providers.sms.configured
                    ? cooldownSeconds('sms') > 0
                      ? `Resend in ${cooldownSeconds('sms')}s`
                      : otpChannel === 'sms'
                        ? 'Resend SMS OTP'
                        : 'Send SMS OTP'
                    : 'Provider Not Configured'}
              </button>
            )}
          </div>
        </div>

        {otpChannel && (
          <form noValidate onSubmit={handleConfirmOtp} className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-slate-100">
            <input
              type="text"
              inputMode="numeric"
              maxLength={6}
              value={otpCode}
              onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ''))}
              placeholder="Enter 6-digit OTP"
              className="flex-1 rounded-md border border-slate-300 px-3 py-2 text-xs tabular-nums"
            />
            <button
              type="submit"
              disabled={otpBusy}
              className="rounded-md bg-[#0F766E] px-4 py-2 text-xs font-medium text-white hover:bg-[#0D655E] disabled:opacity-50"
            >
              {otpBusy ? 'Verifying…' : 'Verify Code'}
            </button>
          </form>
        )}
      </section>
    </div>
  );
}
