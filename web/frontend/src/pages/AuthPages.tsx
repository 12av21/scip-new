import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Shield } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { ErrorAlert } from '../components/UiPrimitives';

export function LoginPage() {
  const { login, claimAdmin, needsAdminClaim } = useAuth();
  const navigate = useNavigate();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [claimPassword, setClaimPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const routeAfterLogin = (role: string) => {
    navigate(role === 'citizen' ? '/citizen/dashboard' : '/operations');
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const user = await login(email, password);
      routeAfterLogin(user.role);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleClaimAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const user = await claimAdmin(claimPassword);
      routeAfterLogin(user.role);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to claim admin account.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-md mx-auto px-4 py-12 space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold text-[#0F2537]">Sign in to SCIP</h1>
        <p className="text-xs text-slate-600">
          Access citizen grievance filing or role-scoped municipal operations.
        </p>
      </div>

      {error && <ErrorAlert message={error} />}

      {needsAdminClaim && (
        <form
          onSubmit={handleClaimAdmin}
          className="rounded-lg border border-teal-200 bg-teal-50/60 p-4 space-y-3"
        >
          <div className="flex items-center gap-2 text-xs font-semibold text-[#0F766E]">
            <Shield className="w-4 h-4" />
            <span>First-Run Super Administrator Setup</span>
          </div>
          <p className="text-xs text-slate-600">
            No administrator password has been configured yet. Set a password for <span className="font-mono">admin@scip.gov</span> to initialize operator accounts and RBAC settings.
          </p>
          <input
            type="password"
            required
            minLength={8}
            value={claimPassword}
            onChange={(e) => setClaimPassword(e.target.value)}
            placeholder="Choose admin password (min 8 chars)"
            className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
          />
          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-md bg-[#0F766E] py-2 text-xs font-medium text-white hover:bg-[#0D655E] disabled:opacity-50"
          >
            Claim & Sign In as Super Admin
          </button>
        </form>
      )}

      <form onSubmit={handleLogin} className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
        <div className="space-y-1.5">
          <label className="block text-xs font-medium text-slate-700">Email address</label>
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="name@scip.gov"
            className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
          />
        </div>
        <div className="space-y-1.5">
          <label className="block text-xs font-medium text-slate-700">Password</label>
          <input
            type="password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
          />
        </div>
        <button
          type="submit"
          disabled={loading}
          className="w-full rounded-md bg-[#0F2537] py-2.5 text-sm font-medium text-white hover:bg-[#193A56] disabled:opacity-50"
        >
          {loading ? 'Signing in…' : 'Sign In'}
        </button>
        <p className="text-xs text-center text-slate-500">
          New resident?{' '}
          <Link to="/register" className="text-[#0F766E] font-medium hover:underline">
            Create citizen account
          </Link>
        </p>
      </form>
    </div>
  );
}

export function RegisterPage() {
  const { register, allowCitizenRegistration } = useAuth();
  const navigate = useNavigate();

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      await register({ name, email, password, phone: phone.trim() || undefined });
      navigate('/citizen/dashboard');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-md mx-auto px-4 py-12 space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold text-[#0F2537]">Create Citizen Account</h1>
        <p className="text-xs text-slate-600">Register to submit civic reports, attach evidence, and receive updates.</p>
      </div>

      {!allowCitizenRegistration ? (
        <ErrorAlert message="Citizen self-registration is currently disabled by system settings." />
      ) : (
        <>
          {error && <ErrorAlert message={error} />}
          <form onSubmit={handleSubmit} className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-700">Full Name</label>
              <input
                type="text"
                required
                minLength={2}
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
              />
            </div>
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-700">Email Address</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
              />
            </div>
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-700">Phone (Optional)</label>
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+91-..."
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
              />
            </div>
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-700">Password (min 8 characters)</label>
              <input
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-md bg-[#0F766E] py-2.5 text-sm font-medium text-white hover:bg-[#0D655E] disabled:opacity-50"
            >
              {loading ? 'Creating account…' : 'Create Account'}
            </button>
            <p className="text-xs text-center text-slate-500">
              Already registered?{' '}
              <Link to="/login" className="text-[#0F2537] font-medium hover:underline">
                Sign in
              </Link>
            </p>
          </form>
        </>
      )}
    </div>
  );
}
