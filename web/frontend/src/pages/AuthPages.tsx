import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Shield } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { extractFieldErrors } from '../lib/api';
import {
  normalizeIndianMobile,
  validateEmail,
  validateOptionalIndianMobile,
  validatePassword,
  validateRequiredText,
} from '../lib/validation';
import { ErrorAlert, FieldError } from '../components/UiPrimitives';

export function LoginPage() {
  const { login, claimAdmin, needsAdminClaim } = useAuth();
  const navigate = useNavigate();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [claimPassword, setClaimPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const routeAfterLogin = (role: string) => {
    navigate(role === 'citizen' ? '/citizen/dashboard' : '/operations');
  };

  const validateLoginField = (field: 'email' | 'password', value: string) => {
    const msg = field === 'email' ? validateEmail(value) : !value ? 'Password is required.' : null;
    setFieldErrors((prev) => {
      const next = { ...prev };
      if (msg) next[field] = msg;
      else delete next[field];
      return next;
    });
    return msg;
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    const emailErr = validateEmail(email);
    const pwErr = !password ? 'Password is required.' : null;
    const errs: Record<string, string> = {};
    if (emailErr) errs.email = emailErr;
    if (pwErr) errs.password = pwErr;
    setFieldErrors(errs);
    if (Object.keys(errs).length > 0) return;

    setLoading(true);
    setError(null);
    try {
      const user = await login(email.trim(), password);
      routeAfterLogin(user.role);
    } catch (err) {
      setFieldErrors((prev) => ({ ...prev, ...extractFieldErrors(err) }));
      setError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleClaimAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    const claimErr = validatePassword(claimPassword, true);
    if (claimErr) {
      setFieldErrors((prev) => ({ ...prev, claimPassword: claimErr }));
      return;
    }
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
          noValidate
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
          <div>
            <input
              type="password"
              aria-label="Administrator password"
              aria-invalid={Boolean(fieldErrors.claimPassword)}
              aria-describedby={fieldErrors.claimPassword ? 'claim-pw-error' : undefined}
              value={claimPassword}
              onChange={(e) => setClaimPassword(e.target.value)}
              onBlur={() => {
                const msg = validatePassword(claimPassword, true);
                setFieldErrors((p) => {
                  const n = { ...p };
                  if (msg) n.claimPassword = msg;
                  else delete n.claimPassword;
                  return n;
                });
              }}
              placeholder="Choose admin password (min 8 chars)"
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
            />
            <FieldError id="claim-pw-error" message={fieldErrors.claimPassword} />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-md bg-[#0F766E] py-2 text-xs font-medium text-white hover:bg-[#0D655E] disabled:opacity-50"
          >
            Claim & Sign In as Super Admin
          </button>
        </form>
      )}

      <form noValidate onSubmit={handleLogin} className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
        <div className="space-y-1.5">
          <label htmlFor="login-email" className="block text-xs font-medium text-slate-700">Email address</label>
          <input
            id="login-email"
            type="email"
            aria-invalid={Boolean(fieldErrors.email)}
            aria-describedby={fieldErrors.email ? 'login-email-error' : undefined}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            onBlur={() => validateLoginField('email', email)}
            placeholder="name@scip.gov"
            className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
          />
          <FieldError id="login-email-error" message={fieldErrors.email} />
        </div>
        <div className="space-y-1.5">
          <label htmlFor="login-password" className="block text-xs font-medium text-slate-700">Password</label>
          <input
            id="login-password"
            type="password"
            aria-invalid={Boolean(fieldErrors.password)}
            aria-describedby={fieldErrors.password ? 'login-password-error' : undefined}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            onBlur={() => validateLoginField('password', password)}
            className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
          />
          <FieldError id="login-password-error" message={fieldErrors.password} />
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
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const validateField = (field: 'name' | 'email' | 'phone' | 'password', value: string): string | null => {
    let msg: string | null = null;
    if (field === 'name') msg = validateRequiredText(value, 'Full name', 2, 100);
    else if (field === 'email') msg = validateEmail(value);
    else if (field === 'phone') msg = validateOptionalIndianMobile(value);
    else if (field === 'password') msg = validatePassword(value, true);

    setFieldErrors((prev) => {
      const next = { ...prev };
      if (msg) next[field] = msg;
      else delete next[field];
      return next;
    });
    return msg;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    const errs: Record<string, string> = {};
    const n = validateRequiredText(name, 'Full name', 2, 100);
    const em = validateEmail(email);
    const ph = validateOptionalIndianMobile(phone);
    const pw = validatePassword(password, true);
    if (n) errs.name = n;
    if (em) errs.email = em;
    if (ph) errs.phone = ph;
    if (pw) errs.password = pw;
    setFieldErrors(errs);
    if (Object.keys(errs).length > 0) return;

    setLoading(true);
    setError(null);
    try {
      await register({
        name: name.trim(),
        email: email.trim(),
        password,
        phone: phone.trim() ? normalizeIndianMobile(phone) : undefined,
      });
      navigate('/citizen/dashboard');
    } catch (err) {
      setFieldErrors((prev) => ({ ...prev, ...extractFieldErrors(err) }));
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
          <form noValidate onSubmit={handleSubmit} className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="reg-name" className="block text-xs font-medium text-slate-700">Full Name</label>
              <input
                id="reg-name"
                type="text"
                aria-invalid={Boolean(fieldErrors.name)}
                aria-describedby={fieldErrors.name ? 'reg-name-error' : undefined}
                value={name}
                onChange={(e) => setName(e.target.value)}
                onBlur={() => validateField('name', name)}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
              />
              <FieldError id="reg-name-error" message={fieldErrors.name} />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="reg-email" className="block text-xs font-medium text-slate-700">Email Address</label>
              <input
                id="reg-email"
                type="email"
                aria-invalid={Boolean(fieldErrors.email)}
                aria-describedby={fieldErrors.email ? 'reg-email-error' : undefined}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                onBlur={() => validateField('email', email)}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
              />
              <FieldError id="reg-email-error" message={fieldErrors.email} />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="reg-phone" className="block text-xs font-medium text-slate-700">Indian Mobile (Optional)</label>
              <input
                id="reg-phone"
                type="tel"
                aria-invalid={Boolean(fieldErrors.phone)}
                aria-describedby={fieldErrors.phone ? 'reg-phone-error' : undefined}
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                onBlur={() => validateField('phone', phone)}
                placeholder="+91 9811001122"
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
              />
              <FieldError id="reg-phone-error" message={fieldErrors.phone} />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="reg-password" className="block text-xs font-medium text-slate-700">Password (min 8 characters)</label>
              <input
                id="reg-password"
                type="password"
                aria-invalid={Boolean(fieldErrors.password)}
                aria-describedby={fieldErrors.password ? 'reg-password-error' : undefined}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                onBlur={() => validateField('password', password)}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-[#0F766E] focus:outline-none"
              />
              <FieldError id="reg-password-error" message={fieldErrors.password} />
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
