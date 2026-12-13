import React, { useEffect, useState } from 'react';
import { CheckCheck } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { ROLE_LABELS, useLanguage } from '../context/LanguageContext';
import type { NotificationItem } from '../types';
import { EmptyState, ErrorAlert } from '../components/UiPrimitives';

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
  const { user, updateProfile } = useAuth();
  const { lang, setLang } = useLanguage();

  const [name, setName] = useState(user?.name || '');
  const [phone, setPhone] = useState(user?.phone || '');
  const [preferredLanguage, setPreferredLanguage] = useState<'EN' | 'HI'>(user?.preferredLanguage || lang);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!user) return null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setSavedMsg(null);
    try {
      const updated = await updateProfile({
        name: name.trim(),
        phone: phone.trim() || null,
        preferredLanguage,
      });
      setLang(updated.preferredLanguage);
      setSavedMsg('Profile preferences updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save profile.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-xl space-y-5">
      <div>
        <h1 className="text-xl font-semibold text-[#0F2537]">Account Profile</h1>
        <p className="text-xs text-slate-500">Role: {ROLE_LABELS[user.role][lang]} • {user.email}</p>
      </div>

      {error && <ErrorAlert message={error} />}
      {savedMsg && (
        <div className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800">
          {savedMsg}
        </div>
      )}

      <form onSubmit={handleSave} className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
        <div className="space-y-1">
          <label className="block text-xs font-medium text-slate-700">Full Name</label>
          <input
            type="text"
            required
            minLength={2}
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
          />
        </div>
        <div className="space-y-1">
          <label className="block text-xs font-medium text-slate-700">Phone</label>
          <input
            type="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
          />
        </div>
        <div className="space-y-1">
          <label className="block text-xs font-medium text-slate-700">Preferred Language</label>
          <select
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
    </div>
  );
}
