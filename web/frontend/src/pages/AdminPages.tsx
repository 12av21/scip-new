import React, { useEffect, useState } from 'react';
import { Building2, Compass, Database, History, Settings, Users } from 'lucide-react';
import { ApiError, apiRequest } from '../lib/api';
import {
  REPORT_CATEGORIES,
  type AuditLog,
  type Department,
  type GeographyData,
  type ReportCategory,
  type User,
  type UserRole,
} from '../types';
import { EmptyState, ErrorAlert } from '../components/UiPrimitives';

interface DataSourceItem {
  id: string;
  name: string;
  sourceType: string;
  status: 'active' | 'paused';
  lastSyncAt: string;
  recordsCount: number;
}

interface SystemSettings {
  platformName: string;
  responsibleAiNotice: string;
  autoClusterRadiusMeters: number;
  autoClusterWindowHours: number;
  allowCitizenRegistration: boolean;
}

export function AdminUsersPage() {
  const [users, setUsers] = useState<User[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<UserRole>('officer');
  const [departmentId, setDepartmentId] = useState('');
  const [password, setPassword] = useState('');

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const [uData, dData] = await Promise.all([
        apiRequest<{ users: User[] }>('/admin/users'),
        apiRequest<{ departments: Department[] }>('/departments'),
      ]);
      setUsers(uData.users);
      setDepartments(dData.departments);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Unable to load users.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const createOperator = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await apiRequest('/admin/users', {
        method: 'POST',
        body: JSON.stringify({
          name,
          email,
          role,
          departmentId: departmentId || null,
          password,
        }),
      });
      setName('');
      setEmail('');
      setPassword('');
      setNotice('User account created with hashed credentials.');
      await load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Unable to create user.');
    }
  };

  const toggleStatus = async (u: User) => {
    setError(null);
    try {
      await apiRequest(`/admin/users/${encodeURIComponent(u.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: u.status === 'active' ? 'suspended' : 'active' }),
      });
      await load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Unable to update user status.');
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-[#0F2537]">Users & RBAC Governance</h1>
        <p className="text-xs text-slate-500 mt-0.5">
          Provision operator accounts, assign municipal departments, and manage account status.
        </p>
      </div>

      {error && <ErrorAlert message={error} onRetry={() => void load()} />}
      {notice && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800">
          {notice}
        </div>
      )}

      <form onSubmit={createOperator} className="rounded-lg border border-slate-200 bg-white p-5 space-y-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-[#0F2537]">
          <Users className="w-4 h-4 text-[#0F766E]" />
          Create Citizen or Operator Account
        </div>
        <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <input
            type="text"
            required
            minLength={2}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Full name"
            className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
          />
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Email address"
            className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
          />
          <select
            value={role}
            onChange={(e) => setRole(e.target.value as UserRole)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-xs bg-white"
          >
            <option value="citizen">citizen</option>
            <option value="officer">officer</option>
            <option value="dept_officer">dept_officer</option>
            <option value="analyst">analyst</option>
            <option value="authority">authority</option>
            <option value="admin">admin</option>
          </select>
          <select
            value={departmentId}
            onChange={(e) => setDepartmentId(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-xs bg-white"
          >
            <option value="">No department</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.code} — {d.name}
              </option>
            ))}
          </select>
          <input
            type="password"
            required
            minLength={8}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Initial password (8+ chars)"
            className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
          />
        </div>
        <button
          type="submit"
          className="rounded-lg bg-[#0F2537] px-4 py-2 text-xs font-medium text-white hover:bg-[#193A56]"
        >
          Provision Account
        </button>
      </form>

      {loading ? (
        <div className="py-8 text-sm text-slate-500">Loading user directory…</div>
      ) : (
        <div className="rounded-lg border border-slate-200 bg-white overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
              <tr>
                <th className="px-4 py-2.5 font-medium">Name</th>
                <th className="px-4 py-2.5 font-medium">Email</th>
                <th className="px-4 py-2.5 font-medium">Role</th>
                <th className="px-4 py-2.5 font-medium">Department</th>
                <th className="px-4 py-2.5 font-medium">Status</th>
                <th className="px-4 py-2.5 font-medium">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {users.map((u) => (
                <tr key={u.id}>
                  <td className="px-4 py-2.5 font-medium text-[#0F2537]">{u.name}</td>
                  <td className="px-4 py-2.5 text-slate-600">{u.email}</td>
                  <td className="px-4 py-2.5 font-mono">{u.role}</td>
                  <td className="px-4 py-2.5 text-slate-600">{u.departmentName ?? '—'}</td>
                  <td className="px-4 py-2.5">
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-medium border ${
                        u.status === 'active'
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : 'bg-red-50 text-red-700 border-red-200'
                      }`}
                    >
                      {u.status}
                    </span>
                  </td>
                  <td className="px-4 py-2.5">
                    <button
                      type="button"
                      onClick={() => void toggleStatus(u)}
                      className="rounded border border-slate-300 px-2.5 py-1 text-[11px] font-medium hover:bg-slate-50"
                    >
                      {u.status === 'active' ? 'Suspend' : 'Reactivate'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function AdminDepartmentsPage() {
  const [departments, setDepartments] = useState<Department[]>([]);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [headName, setHeadName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [description, setDescription] = useState('');
  const [selectedCategories, setSelectedCategories] = useState<ReportCategory[]>(['Water & Drainage']);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    try {
      const data = await apiRequest<{ departments: Department[] }>('/departments');
      setDepartments(data.departments);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Unable to load departments.');
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await apiRequest('/admin/departments', {
        method: 'POST',
        body: JSON.stringify({
          code,
          name,
          description,
          headName,
          email,
          phone,
          categoriesCovered: selectedCategories,
        }),
      });
      setCode('');
      setName('');
      setHeadName('');
      setEmail('');
      setPhone('');
      setDescription('');
      await load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Unable to save department.');
    }
  };

  const toggleCat = (cat: ReportCategory) => {
    setSelectedCategories((prev) =>
      prev.includes(cat) ? prev.filter((c) => c !== cat) : [...prev, cat]
    );
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-[#0F2537]">Municipal Departments</h1>
        <p className="text-xs text-slate-500 mt-0.5">Configure municipal units and category routing ownership.</p>
      </div>

      {error && <ErrorAlert message={error} />}

      <form onSubmit={handleSave} className="rounded-lg border border-slate-200 bg-white p-5 space-y-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-[#0F2537]">
          <Building2 className="w-4 h-4 text-[#0F766E]" />
          Add or Update Department
        </div>
        <div className="grid sm:grid-cols-3 gap-3">
          <input
            type="text"
            required
            placeholder="Code (e.g. PHE)"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
          />
          <input
            type="text"
            required
            placeholder="Department name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
          />
          <input
            type="text"
            required
            placeholder="Department head"
            value={headName}
            onChange={(e) => setHeadName(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
          />
          <input
            type="email"
            required
            placeholder="desk@municipal.gov"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
          />
          <input
            type="text"
            required
            placeholder="Contact phone / helpline"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
          />
          <input
            type="text"
            required
            placeholder="Scope summary"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
          />
        </div>
        <div className="flex flex-wrap gap-1.5">
          {REPORT_CATEGORIES.map((cat) => {
            const active = selectedCategories.includes(cat);
            return (
              <button
                key={cat}
                type="button"
                onClick={() => toggleCat(cat)}
                className={`rounded-md border px-2.5 py-1 text-[11px] font-medium ${
                  active ? 'bg-[#0F766E] text-white border-[#0F766E]' : 'bg-white text-slate-600 border-slate-300'
                }`}
              >
                {cat}
              </button>
            );
          })}
        </div>
        <button type="submit" className="rounded-lg bg-[#0F2537] px-4 py-2 text-xs font-medium text-white">
          Save Department
        </button>
      </form>

      <div className="grid sm:grid-cols-2 gap-4">
        {departments.map((d) => (
          <div key={d.id} className="rounded-lg border border-slate-200 bg-white p-4 space-y-1.5">
            <div className="flex justify-between items-center">
              <span className="font-mono text-xs font-semibold text-[#0F766E]">{d.code}</span>
              <span className="text-[11px] text-slate-500">{d.phone}</span>
            </div>
            <h2 className="text-sm font-semibold text-[#0F2537]">{d.name}</h2>
            <p className="text-xs text-slate-600">{d.description}</p>
            <div className="text-[11px] text-slate-500">
              Head: {d.headName} • {d.email}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function AdminGeographyPage() {
  const [geo, setGeo] = useState<GeographyData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiRequest<GeographyData>('/geography')
      .then(setGeo)
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Unable to load geography hierarchy.'));
  }, []);

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-2">
        <Compass className="w-5 h-5 text-[#0F766E]" />
        <div>
          <h1 className="text-xl font-semibold text-[#0F2537]">India Administrative Geography</h1>
          <p className="text-xs text-slate-500">
            Canonical States/UTs, Districts, Sub-Districts, Blocks, and PIN-mapped Localities matching Android Room seed data.
          </p>
        </div>
      </div>

      {error && <ErrorAlert message={error} />}

      {geo && (
        <div className="grid sm:grid-cols-2 gap-4">
          <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-2">
            <h2 className="text-sm font-semibold text-[#0F2537]">States & Union Territories ({geo.states.length})</h2>
            <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 text-xs">
              {geo.states.map((s) => (
                <div key={s.id} className="py-1.5 flex justify-between">
                  <span className="text-[#0F2537] font-medium">{s.name}</span>
                  <span className="font-mono text-slate-500">{s.code} ({s.type})</span>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-2">
            <h2 className="text-sm font-semibold text-[#0F2537]">PIN-Mapped Localities ({geo.localities.length})</h2>
            <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 text-xs">
              {geo.localities.map((l) => (
                <div key={l.id} className="py-1.5 flex justify-between">
                  <span className="text-[#0F2537] font-medium">{l.name}</span>
                  <span className="font-mono text-slate-500">PIN {l.pinCode ?? 'N/A'}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function AdminDataSourcesPage() {
  const [sources, setSources] = useState<DataSourceItem[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    try {
      const data = await apiRequest<{ dataSources: DataSourceItem[] }>('/admin/data-sources');
      setSources(data.dataSources);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Unable to load data sources.');
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const toggle = async (s: DataSourceItem) => {
    setError(null);
    try {
      const next = s.status === 'active' ? 'paused' : 'active';
      const data = await apiRequest<{ dataSources: DataSourceItem[] }>(
        `/admin/data-sources/${encodeURIComponent(s.id)}`,
        { method: 'PATCH', body: JSON.stringify({ status: next }) }
      );
      setSources(data.dataSources);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Unable to update data source.');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-2">
        <Database className="w-5 h-5 text-[#0F766E]" />
        <div>
          <h1 className="text-xl font-semibold text-[#0F2537]">Data Ingestion & Sync Sources</h1>
          <p className="text-xs text-slate-500">Monitor and pause/resume registered ingestion channels.</p>
        </div>
      </div>

      {error && <ErrorAlert message={error} />}

      <div className="space-y-2.5">
        {sources.map((s) => (
          <div key={s.id} className="rounded-lg border border-slate-200 bg-white p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-sm font-semibold text-[#0F2537]">{s.name}</div>
              <div className="text-xs text-slate-500">
                {s.sourceType} • Last sync {new Date(s.lastSyncAt).toLocaleString()} • {s.recordsCount} records
              </div>
            </div>
            <button
              type="button"
              onClick={() => void toggle(s)}
              className={`rounded-lg border px-3 py-1.5 text-xs font-medium ${
                s.status === 'active'
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                  : 'border-slate-300 bg-slate-100 text-slate-700'
              }`}
            >
              {s.status === 'active' ? 'Active (Pause)' : 'Paused (Resume)'}
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

export function AdminAuditLogsPage() {
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [query, setQuery] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiRequest<{ auditLogs: AuditLog[] }>('/admin/audit-logs?limit=150')
      .then((d) => setLogs(d.auditLogs))
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Unable to load audit logs.'));
  }, []);

  const filtered = logs.filter(
    (l) =>
      !query.trim() ||
      l.action.toLowerCase().includes(query.toLowerCase()) ||
      l.userEmail.toLowerCase().includes(query.toLowerCase()) ||
      l.details.toLowerCase().includes(query.toLowerCase())
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <History className="w-5 h-5 text-[#0F766E]" />
          <div>
            <h1 className="text-xl font-semibold text-[#0F2537]">Security & Governance Audit Trail</h1>
            <p className="text-xs text-slate-500">Immutable log of authentication, RBAC denials, human reviews, and sync batches.</p>
          </div>
        </div>
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Filter action, email, details..."
          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
        />
      </div>

      {error && <ErrorAlert message={error} />}

      {filtered.length === 0 ? (
        <EmptyState title="No audit entries match" description="Try clearing the search filter." />
      ) : (
        <div className="rounded-lg border border-slate-200 bg-white divide-y divide-slate-200">
          {filtered.map((l) => (
            <div key={l.id} className="p-3.5 text-xs space-y-1">
              <div className="flex flex-wrap justify-between gap-2">
                <span className="font-mono font-semibold text-[#0F2537]">{l.action}</span>
                <span className="text-slate-400">{new Date(l.timestamp).toLocaleString()}</span>
              </div>
              <div className="text-slate-700">{l.details}</div>
              <div className="text-[11px] text-slate-500">
                Actor: {l.userEmail} ({l.userRole}) • Module: {l.module}
                {l.recordId ? ` • Record: ${l.recordId}` : ''}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function AdminSettingsPage() {
  const [settings, setSettings] = useState<SystemSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    apiRequest<{ settings: SystemSettings }>('/admin/settings')
      .then((d) => setSettings(d.settings))
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Unable to load settings.'));
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    setError(null);
    setSaved(false);
    try {
      const data = await apiRequest<{ settings: SystemSettings }>('/admin/settings', {
        method: 'PATCH',
        body: JSON.stringify(settings),
      });
      setSettings(data.settings);
      setSaved(true);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Unable to save settings.');
    }
  };

  return (
    <div className="space-y-5 max-w-2xl">
      <div className="flex items-center gap-2">
        <Settings className="w-5 h-5 text-[#0F766E]" />
        <div>
          <h1 className="text-xl font-semibold text-[#0F2537]">Platform & Clustering Governance</h1>
          <p className="text-xs text-slate-500">Adjust DBSCAN thresholds, citizen registration policy, and AI disclosure text.</p>
        </div>
      </div>

      {error && <ErrorAlert message={error} />}
      {saved && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2 text-xs text-emerald-800">
          Governance settings saved.
        </div>
      )}

      {settings && (
        <form onSubmit={handleSave} className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Platform Display Name</label>
            <input
              type="text"
              value={settings.platformName}
              onChange={(e) => setSettings({ ...settings, platformName: e.target.value })}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">DBSCAN Cluster Radius (meters)</label>
              <input
                type="number"
                min={100}
                max={5000}
                value={settings.autoClusterRadiusMeters}
                onChange={(e) =>
                  setSettings({ ...settings, autoClusterRadiusMeters: Number(e.target.value) || 500 })
                }
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Clustering Window (hours)</label>
              <input
                type="number"
                min={1}
                max={336}
                value={settings.autoClusterWindowHours}
                onChange={(e) =>
                  setSettings({ ...settings, autoClusterWindowHours: Number(e.target.value) || 72 })
                }
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Responsible AI Charter Notice</label>
            <textarea
              rows={3}
              value={settings.responsibleAiNotice}
              onChange={(e) => setSettings({ ...settings, responsibleAiNotice: e.target.value })}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
            />
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-700">
            <input
              type="checkbox"
              checked={settings.allowCitizenRegistration}
              onChange={(e) => setSettings({ ...settings, allowCitizenRegistration: e.target.checked })}
            />
            Allow public citizen self-registration
          </label>
          <button type="submit" className="rounded-lg bg-[#0F2537] px-4 py-2 text-xs font-medium text-white">
            Save Configuration
          </button>
        </form>
      )}
    </div>
  );
}
