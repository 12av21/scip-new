import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Shield } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { extractFieldErrors } from '../lib/api';
import {
  normalizeIndianMobile,
  validateEmail,
  validateOptionalIndianMobile,
  validatePassword,
  validatePersonName,
} from '../lib/validation';
import { ErrorAlert, FieldError, SuccessAlert } from '../components/UiPrimitives';
import {
  completeEmailOtpIfPresent,
  completePhoneOtp,
  firebaseAuthEnabled,
  sendEmailOtp,
  sendPhoneOtp,
  signInWithGoogle,
} from '../lib/firebaseAuth';

export function LoginPage() {
  const { login, loginWithFirebase, claimAdmin, needsAdminClaim } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const registrationNotice =
    typeof (location.state as { registrationNotice?: unknown } | null)?.registrationNotice === 'string'
      ? (location.state as { registrationNotice: string }).registrationNotice
      : null;

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [claimPassword, setClaimPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [providerLoading, setProviderLoading] = useState(false);
  const [providerError, setProviderError] = useState<string | null>(null);
  const [emailOtpSent, setEmailOtpSent] = useState(false);
  const [phone, setPhone] = useState('');
  const [phoneOtpSent, setPhoneOtpSent] = useState(false);
  const [phoneOtpCode, setPhoneOtpCode] = useState('');

  useEffect(() => {
    if (!firebaseAuthEnabled) return;
    void (async () => {
      try {
        const credential = await completeEmailOtpIfPresent();
        if (!credential) return;
        setProviderLoading(true);
        const idToken = await credential.user.getIdToken(true);
        const user = await loginWithFirebase(idToken);
        navigate(user.role === 'citizen' ? '/citizen/dashboard' : '/operations');
      } catch (err) {
        setProviderError(err instanceof Error ? err.message : 'Email sign-in failed.');
      } finally {
        setProviderLoading(false);
      }
    })();
  }, [loginWithFirebase, navigate]);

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

  const completeFirebaseSignIn = async (credential: { user: { getIdToken: (forceRefresh?: boolean) => Promise<string> } }) => {
    setProviderLoading(true);
    setProviderError(null);
    try {
      const idToken = await credential.user.getIdToken(true);
      const user = await loginWithFirebase(idToken);
      routeAfterLogin(user.role);
    } catch (err) {
      setProviderError(err instanceof Error ? err.message : 'Firebase sign-in failed.');
    } finally {
      setProviderLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    if (providerLoading) return;
    try {
      await completeFirebaseSignIn(await signInWithGoogle());
    } catch (err) {
      setProviderError(err instanceof Error ? err.message : 'Google sign-in failed.');
    }
  };

  const handleSendEmailOtp = async () => {
    const emailErr = validateEmail(email);
    if (emailErr) {
      setFieldErrors((prev) => ({ ...prev, email: emailErr }));
      return;
    }
    setProviderLoading(true);
    setProviderError(null);
    try {
      await sendEmailOtp(email.trim());
      setEmailOtpSent(true);
    } catch (err) {
      setProviderError(err instanceof Error ? err.message : 'Unable to send the email sign-in link.');
    } finally {
      setProviderLoading(false);
    }
  };

  const handleSendPhoneOtp = async () => {
    const normalized = normalizeIndianMobile(phone);
    if (!normalized) {
      setProviderError('Enter a valid Indian mobile number.');
      return;
    }
    setProviderLoading(true);
    setProviderError(null);
    try {
      await sendPhoneOtp(normalized);
      setPhoneOtpSent(true);
    } catch (err) {
      setProviderError(err instanceof Error ? err.message : 'Unable to send the SMS code.');
    } finally {
      setProviderLoading(false);
    }
  };

  const handleConfirmPhoneOtp = async () => {
    if (!/^\d{6}$/.test(phoneOtpCode)) {
      setProviderError('Enter the 6-digit SMS code.');
      return;
    }
    try {
      await completeFirebaseSignIn(await completePhoneOtp(phoneOtpCode));
    } catch (err) {
      setProviderError(err instanceof Error ? err.message : 'SMS verification failed.');
    }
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
    <div className="mx-auto w-full max-w-md px-4 py-10 sm:py-14 space-y-6">
      <div className="space-y-2 text-center">
        <span className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-navy-800 to-navy-950 text-sm font-extrabold text-white shadow-card ring-1 ring-navy-950/10">SC</span>
        <h1 className="text-2xl font-bold tracking-tight text-navy-950 sm:text-[1.75rem]">Sign in to SCIP</h1>
        <p className="text-sm leading-relaxed text-slate-brand">
          Access citizen grievance filing or role-scoped municipal operations.
        </p>
      </div>

      {registrationNotice && <SuccessAlert message={registrationNotice} />}
      {error && <ErrorAlert message={error} />}

      {needsAdminClaim && (
        <form
          noValidate
          onSubmit={handleClaimAdmin}
          className="rounded-2xl border border-teal-brand/30 bg-teal-brand/[0.06] p-5 space-y-3 shadow-card"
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
              className="scip-input"
            />
            <FieldError id="claim-pw-error" message={fieldErrors.claimPassword} />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="scip-btn-teal w-full disabled:opacity-50"
          >
            Claim & Sign In as Super Admin
          </button>
        </form>
      )}

      {firebaseAuthEnabled && (
        <div className="scip-card space-y-3 p-6">
          <div className="text-sm font-bold text-navy-950">Sign in with Firebase</div>
          {providerError && <ErrorAlert message={providerError} />}
          {emailOtpSent && (
            <SuccessAlert message="Email sign-in link sent. Open it on this device to complete sign-in." />
          )}
          <button
            type="button"
            disabled={providerLoading}
            onClick={handleGoogleSignIn}
            className="w-full rounded-md border border-slate-300 bg-white px-3 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            Continue with Google
          </button>
          <button
            type="button"
            disabled={providerLoading || !email}
            onClick={handleSendEmailOtp}
            className="w-full rounded-md border border-teal-200 bg-teal-50 px-3 py-2.5 text-sm font-medium text-[#0F766E] hover:bg-teal-100 disabled:opacity-50"
          >
            Send email sign-in link
          </button>
          <div className="grid grid-cols-1 gap-2">
            <input
              type="tel"
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
              placeholder="+91 9811001122"
              aria-label="Firebase SMS mobile number"
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
            <button
              type="button"
              disabled={providerLoading || !phone}
              onClick={handleSendPhoneOtp}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 disabled:opacity-50"
            >
              Send SMS code
            </button>
            {phoneOtpSent && (
              <div className="flex gap-2">
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={phoneOtpCode}
                  onChange={(event) => setPhoneOtpCode(event.target.value)}
                  placeholder="6-digit code"
                  aria-label="SMS verification code"
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                />
                <button
                  type="button"
                  disabled={providerLoading}
                  onClick={handleConfirmPhoneOtp}
                  className="rounded-md bg-[#0F2537] px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
                >
                  Verify
                </button>
              </div>
            )}
          </div>
          <div id="firebase-recaptcha" />
        </div>
      )}

      <form noValidate onSubmit={handleLogin} className="scip-card space-y-4 p-6">
        <div className="space-y-1.5">
          <label htmlFor="login-email" className="scip-label">Email address</label>
          <input
            id="login-email"
            type="email"
            aria-invalid={Boolean(fieldErrors.email)}
            aria-describedby={fieldErrors.email ? 'login-email-error' : undefined}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            onBlur={() => validateLoginField('email', email)}
            placeholder="name@scip.gov"
            className="scip-input"
          />
          <FieldError id="login-email-error" message={fieldErrors.email} />
        </div>
        <div className="space-y-1.5">
          <label htmlFor="login-password" className="scip-label">Password</label>
          <input
            id="login-password"
            type="password"
            aria-invalid={Boolean(fieldErrors.password)}
            aria-describedby={fieldErrors.password ? 'login-password-error' : undefined}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            onBlur={() => validateLoginField('password', password)}
            className="scip-input"
          />
          <FieldError id="login-password-error" message={fieldErrors.password} />
        </div>
        <button
          type="submit"
          disabled={loading}
          className="scip-btn-primary w-full py-3 text-[15px] disabled:opacity-50"
        >
          {loading ? 'Signing in…' : 'Sign In'}
        </button>
        <p className="text-sm text-center text-slate-brand">
          New resident?{' '}
          <Link to="/register" className="font-bold text-teal-brand-dark hover:underline">
            Create citizen account
          </Link>
        </p>
      </form>
    </div>
  );
}

export function RegisterPage() {
  const { register, loginWithFirebase, allowCitizenRegistration } = useAuth();
  const navigate = useNavigate();

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [providerLoading, setProviderLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const validateField = (
    field: 'name' | 'email' | 'phone' | 'password' | 'confirmPassword',
    value: string
  ): string | null => {
    let msg: string | null = null;
    if (field === 'name') msg = validatePersonName(value);
    else if (field === 'email') msg = validateEmail(value);
    else if (field === 'phone') msg = validateOptionalIndianMobile(value);
    else if (field === 'password') msg = validatePassword(value, true);
    else if (!value) msg = 'Please confirm your password.';
    else if (value !== password) msg = 'Passwords do not match.';

    setFieldErrors((prev) => {
      const next = { ...prev };
      if (msg) next[field] = msg;
      else delete next[field];
      return next;
    });
    return msg;
  };

  const handleGoogleSignUp = async () => {
    if (providerLoading || loading) return;
    setProviderLoading(true);
    setError(null);
    try {
      const credential = await signInWithGoogle();
      const idToken = await credential.user.getIdToken(true);
      const user = await loginWithFirebase(idToken);
      navigate(user.role === 'citizen' ? '/citizen/dashboard' : '/operations');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google sign-up failed.');
    } finally {
      setProviderLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading || providerLoading) return;
    const errs: Record<string, string> = {};
    const n = validatePersonName(name);
    const em = validateEmail(email);
    const ph = validateOptionalIndianMobile(phone);
    const pw = validatePassword(password, true);
    const cpw = !confirmPassword ? 'Please confirm your password.' : confirmPassword !== password ? 'Passwords do not match.' : null;
    if (n) errs.name = n;
    if (em) errs.email = em;
    if (ph) errs.phone = ph;
    if (pw) errs.password = pw;
    if (cpw) errs.confirmPassword = cpw;
    setFieldErrors(errs);
    if (Object.keys(errs).length > 0) return;

    setLoading(true);
    setError(null);
    try {
      await register({
        name: name.trim(),
        email: email.trim(),
        password,
        confirmPassword,
        phone: phone.trim() ? normalizeIndianMobile(phone) : undefined,
      });
      navigate('/login', {
        state: {
          registrationNotice:
            'Registration request received. Sign in, then use Account Profile to request verification codes. Contacts stay unverified until a configured provider accepts a code and you confirm it.',
        },
      });
    } catch (err) {
      setFieldErrors((prev) => ({ ...prev, ...extractFieldErrors(err) }));
      setError(err instanceof Error ? err.message : 'Registration failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-md px-4 py-10 sm:py-14 space-y-6">
      <div className="space-y-2 text-center">
        <span className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-navy-800 to-navy-950 text-sm font-extrabold text-white shadow-card ring-1 ring-navy-950/10">SC</span>
        <h1 className="text-2xl font-bold tracking-tight text-navy-950 sm:text-[1.75rem]">Create Citizen Account</h1>
        <p className="text-sm leading-relaxed text-slate-brand">Register to submit civic reports, attach evidence, and receive updates.</p>
      </div>

      {!allowCitizenRegistration ? (
        <ErrorAlert message="Citizen self-registration is currently disabled by system settings." />
      ) : (
        <>
          {error && <ErrorAlert message={error} />}
          {firebaseAuthEnabled && (
            <div className="scip-card space-y-3 p-6">
              <button
                type="button"
                disabled={loading || providerLoading}
                onClick={handleGoogleSignUp}
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                {providerLoading ? 'Connecting to Google…' : 'Sign up with Google'}
              </button>
              <p className="text-center text-xs text-slate-brand">or register with email</p>
            </div>
          )}
          <form noValidate onSubmit={handleSubmit} className="scip-card space-y-4 p-6">
            <div className="space-y-1.5">
              <label htmlFor="reg-name" className="scip-label">Full Name</label>
              <input
                id="reg-name"
                type="text"
                autoComplete="name"
                maxLength={100}
                aria-invalid={Boolean(fieldErrors.name)}
                aria-describedby={fieldErrors.name ? 'reg-name-error' : undefined}
                value={name}
                onChange={(e) => setName(e.target.value)}
                onBlur={() => validateField('name', name)}
                className="scip-input"
              />
              <FieldError id="reg-name-error" message={fieldErrors.name} />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="reg-email" className="scip-label">Email Address</label>
              <input
                id="reg-email"
                type="email"
                autoComplete="email"
                maxLength={150}
                aria-invalid={Boolean(fieldErrors.email)}
                aria-describedby={fieldErrors.email ? 'reg-email-error' : undefined}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                onBlur={() => validateField('email', email)}
                className="scip-input"
              />
              <FieldError id="reg-email-error" message={fieldErrors.email} />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="reg-phone" className="scip-label">Indian Mobile (Optional)</label>
              <input
                id="reg-phone"
                type="tel"
                autoComplete="tel"
                maxLength={24}
                aria-invalid={Boolean(fieldErrors.phone)}
                aria-describedby={fieldErrors.phone ? 'reg-phone-error' : undefined}
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                onBlur={() => validateField('phone', phone)}
                placeholder="+91 9811001122"
                className="scip-input"
              />
              <FieldError id="reg-phone-error" message={fieldErrors.phone} />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="reg-password" className="scip-label">Password (min 8 characters)</label>
              <input
                id="reg-password"
                type="password"
                autoComplete="new-password"
                maxLength={128}
                aria-invalid={Boolean(fieldErrors.password)}
                aria-describedby={fieldErrors.password ? 'reg-password-error' : undefined}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                onBlur={() => validateField('password', password)}
                className="scip-input"
              />
              <FieldError id="reg-password-error" message={fieldErrors.password} />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="reg-confirm-password" className="scip-label">Confirm Password</label>
              <input
                id="reg-confirm-password"
                type="password"
                autoComplete="new-password"
                maxLength={128}
                aria-invalid={Boolean(fieldErrors.confirmPassword)}
                aria-describedby={fieldErrors.confirmPassword ? 'reg-confirm-password-error' : undefined}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                onBlur={() => validateField('confirmPassword', confirmPassword)}
                className="scip-input"
              />
              <FieldError id="reg-confirm-password-error" message={fieldErrors.confirmPassword} />
            </div>
            <button
              type="submit"
              disabled={loading || providerLoading}
              className="scip-btn-teal w-full py-3 text-[15px] disabled:opacity-50"
            >
              {loading ? 'Creating account…' : 'Create Account'}
            </button>
            <p className="text-sm text-center text-slate-brand">
              Already registered?{' '}
              <Link to="/login" className="font-bold text-navy-950 hover:text-teal-brand-dark hover:underline">
                Sign in
              </Link>
            </p>
          </form>
        </>
      )}
    </div>
  );
}
