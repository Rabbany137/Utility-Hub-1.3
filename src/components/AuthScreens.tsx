import React, { useState } from 'react';
import {
  Building2,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  KeyRound,
  LogIn,
  LogOut,
  MailCheck,
  RefreshCw,
  Save,
  ShieldX,
  UserPlus,
} from 'lucide-react';
import { APP_NAME } from '../config';
import { useApp } from '../context/AppContext';
import { resolvedFirebaseConfig } from '../firebaseConfig';
import { HeaderThemeToggle } from './ThemeSwitcher';

function mapAuthError(err: unknown): string {
  const code = (err as { code?: string })?.code || '';
  const msg = err instanceof Error ? err.message : '';
  switch (code) {
    case 'auth/email-already-in-use':
      return 'An account already exists with this email address. Please sign in or use Forgot Password.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/weak-password':
      return 'Password must be at least 6 characters long.';
    case 'auth/user-not-found':
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
      return 'Invalid email or password.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a moment and try again.';
    case 'auth/operation-not-allowed':
      return `Email/Password sign-in is not enabled yet in Firebase Console (${resolvedFirebaseConfig.projectId} > Authentication > Sign-in method > Email/Password).`;
    default:
      return msg || 'Authentication failed. Please try again.';
  }
}

export function AuthLoginScreen() {
  const {
    publicCompanies,
    signInWithEmail,
    signUpWithEmail,
    resetPassword,
  } = useApp();
  const [mode, setMode] = useState<'login' | 'signup' | 'reset'>('login');
  const [name, setName] = useState('');
  const [organizationSelect, setOrganizationSelect] = useState('');
  const [customOrganization, setCustomOrganization] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  const resolvedOrganization =
    organizationSelect === '__other__'
      ? customOrganization.trim()
      : organizationSelect.trim();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setInfo('');

    if (mode === 'signup' && name.trim().length < 2) {
      setError('Please enter your full name.');
      return;
    }
    if (mode === 'signup' && !resolvedOrganization) {
      setError('Please select your organization / company.');
      return;
    }
    if (!email.trim()) {
      setError('Please enter your email address.');
      return;
    }
    if (mode !== 'reset' && password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }

    setSubmitting(true);
    try {
      if (mode === 'login') {
        await signInWithEmail(email, password);
      } else if (mode === 'signup') {
        await signUpWithEmail(name, email, password, resolvedOrganization);
      } else {
        await resetPassword(email);
        setInfo('A password reset link has been sent to your email.');
      }
    } catch (err) {
      setError(mapAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col justify-center py-10 px-4 sm:px-6 lg:px-8 transition-colors">
      <div className="fixed top-4 right-4 z-20">
        <HeaderThemeToggle />
      </div>

      <div className="sm:mx-auto sm:w-full sm:max-w-md mb-6 text-center">
        <h1 className="text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
          {APP_NAME}
        </h1>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
          Daily utility consumption and cost management portal
        </p>
      </div>

      <div className="sm:mx-auto sm:w-full sm:max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-6 sm:p-8 shadow-sm">

        {mode !== 'reset' ? (
          <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg mb-5">
            {(
              [
                { id: 'login', label: 'Sign In' },
                { id: 'signup', label: 'Create Account' },
              ] as const
            ).map((item) => {
              const isActive = mode === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setMode(item.id);
                    setError('');
                    setInfo('');
                  }}
                  className={`relative py-2 px-3 text-sm font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    isActive
                      ? 'text-slate-900 dark:text-slate-100'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {isActive && (
                    <span
                      className="absolute inset-0 bg-white dark:bg-slate-900 rounded-md shadow-xs"
                      aria-hidden="true"
                    />
                  )}
                  <span className="relative z-10">{item.label}</span>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="mb-6 pb-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              Reset Password
            </h2>
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError('');
                setInfo('');
              }}
              className="text-sm text-teal-700 dark:text-teal-400 hover:underline font-medium cursor-pointer"
            >
              Back to Sign In
            </button>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {mode === 'signup' && (
            <>
              <div>
                <label
                  htmlFor="auth-name"
                  className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  Full Name
                </label>
                <input
                  id="auth-name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Rashed Karim"
                  maxLength={100}
                  required
                  className="w-full px-3.5 py-2.5 text-sm bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600 focus:border-teal-600"
                />
              </div>

              <div>
                <label
                  htmlFor="auth-organization"
                  className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  Organization / Company
                </label>
                <select
                  id="auth-organization"
                  value={organizationSelect}
                  onChange={(e) => setOrganizationSelect(e.target.value)}
                  required
                  className="w-full px-3.5 py-2.5 text-sm bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600 focus:border-teal-600"
                >
                  <option value="">Select your organization / company</option>
                  {publicCompanies.map((comp) => (
                    <option key={comp} value={comp}>
                      {comp}
                    </option>
                  ))}
                  <option value="__other__">Other / Not listed</option>
                </select>
              </div>

              {organizationSelect === '__other__' && (
                <div>
                  <label
                    htmlFor="auth-organization-custom"
                    className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
                  >
                    Enter Organization Name
                  </label>
                  <input
                    id="auth-organization-custom"
                    type="text"
                    value={customOrganization}
                    onChange={(e) => setCustomOrganization(e.target.value)}
                    placeholder="e.g. Head Office / Factory Name"
                    maxLength={100}
                    required
                    className="w-full px-3.5 py-2.5 text-sm bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600 focus:border-teal-600"
                  />
                </div>
              )}
            </>
          )}

          <div>
            <label
              htmlFor="auth-email"
              className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1"
            >
              Email Address
            </label>
            <input
              id="auth-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@company.com"
              required
              autoComplete="email"
              className="w-full px-3.5 py-2.5 text-sm bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600 focus:border-teal-600"
            />
          </div>

          {mode !== 'reset' && (
            <div>
              <div className="flex items-center justify-between mb-1">
                <label
                  htmlFor="auth-password"
                  className="block text-sm font-medium text-slate-700 dark:text-slate-300"
                >
                  Password
                </label>
                {mode === 'login' && (
                  <button
                    type="button"
                    onClick={() => {
                      setMode('reset');
                      setError('');
                      setInfo('');
                    }}
                    className="text-xs text-teal-700 dark:text-teal-400 hover:underline font-medium cursor-pointer"
                  >
                    Forgot password?
                  </button>
                )}
              </div>
              <div className="relative">
                <input
                  id="auth-password"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimum 6 characters"
                  required
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  className="w-full pl-3.5 pr-10 py-2.5 text-sm bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600 focus:border-teal-600"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((p) => !p)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>
          )}

          {error && (
            <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/70 text-sm text-rose-800 dark:text-rose-200 leading-relaxed">
              {error}
            </div>
          )}

          {info && (
            <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/70 text-sm text-emerald-800 dark:text-emerald-200 leading-relaxed">
              {info}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-teal-700 text-white text-sm font-semibold rounded-lg hover:bg-teal-800 transition-colors disabled:opacity-60 cursor-pointer"
          >
            {mode === 'login' && <LogIn className="w-4 h-4" />}
            {mode === 'signup' && <UserPlus className="w-4 h-4" />}
            {mode === 'reset' && <KeyRound className="w-4 h-4" />}
            {submitting
              ? 'Please wait...'
              : mode === 'login'
              ? 'Sign In'
              : mode === 'signup'
              ? 'Create Account'
              : 'Send Reset Link'}
          </button>
        </form>
      </div>
    </div>
  );
}

export function VerifyEmailScreen() {
  const { user, checkEmailVerified, resendVerification, logout } = useApp();
  const [checking, setChecking] = useState(false);
  const [resending, setResending] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const handleCheck = async () => {
    setChecking(true);
    setMessage('');
    setError('');
    try {
      const verified = await checkEmailVerified();
      if (!verified) {
        setError(
          'Your email is not verified yet. Please check your inbox or spam folder, click the verification link, and try again.'
        );
      }
    } catch (err) {
      setError(mapAuthError(err));
    } finally {
      setChecking(false);
    }
  };

  const handleResend = async () => {
    setResending(true);
    setMessage('');
    setError('');
    try {
      await resendVerification();
      setMessage('A new verification link has been sent. Please check your inbox.');
    } catch (err) {
      setError(mapAuthError(err));
    } finally {
      setResending(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-4 sm:p-6 relative transition-colors">
      <div className="fixed top-4 right-4 z-20">
        <HeaderThemeToggle />
      </div>
      <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 sm:p-8 space-y-5 shadow-sm">
        <div className="w-12 h-12 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 flex items-center justify-center text-amber-700 dark:text-amber-300">
          <MailCheck className="w-6 h-6" />
        </div>

        <div className="space-y-2">
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
            Verify Your Email
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            Your email{' '}
            <span className="font-semibold text-slate-900 dark:text-slate-100">{user?.email}</span>{' '}
            must be verified before accessing the workspace. Click the verification link sent to your inbox, then select the button below. (Accounts created directly by an Administrator can sign in immediately without verification.)
          </p>
        </div>

        {message && (
          <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/70 text-sm text-emerald-800 dark:text-emerald-200">
            {message}
          </div>
        )}

        {error && (
          <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/70 text-sm text-rose-800 dark:text-rose-200">
            {error}
          </div>
        )}

        <div className="flex flex-col sm:flex-row gap-3 pt-1">
          <button
            type="button"
            onClick={handleCheck}
            disabled={checking}
            className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-teal-700 text-white text-sm font-semibold rounded-lg hover:bg-teal-800 disabled:opacity-60 transition-colors whitespace-nowrap cursor-pointer"
          >
            <CheckCircle2 className="w-4 h-4" />
            {checking ? 'Checking...' : "I've Verified"}
          </button>

          <button
            type="button"
            onClick={handleResend}
            disabled={resending}
            className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-sm font-medium rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-60 transition-colors whitespace-nowrap cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
            {resending ? 'Sending...' : 'Resend Link'}
          </button>
        </div>

        <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
          <span>Wrong email address?</span>
          <button
            type="button"
            onClick={() => void logout()}
            className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 font-medium cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </div>
    </div>
  );
}

export function PendingApprovalScreen() {
  const {
    profile,
    user,
    publicCompanies,
    checkApprovalStatus,
    updateOwnProfile,
    logout,
  } = useApp();
  const [checking, setChecking] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editName, setEditName] = useState(profile?.name || user?.displayName || '');
  const [editOrg, setEditOrg] = useState(profile?.organization || '');
  const [editDept, setEditDept] = useState(profile?.department || '');
  const [editDesig, setEditDesig] = useState(profile?.designation || '');
  const [editPhone, setEditPhone] = useState(profile?.phone || '');
  const [saveMessage, setSaveMessage] = useState('');
  const [saveError, setSaveError] = useState('');

  const handleOpenEdit = () => {
    setEditName(profile?.name || user?.displayName || '');
    setEditOrg(profile?.organization || '');
    setEditDept(profile?.department || '');
    setEditDesig(profile?.designation || '');
    setEditPhone(profile?.phone || '');
    setSaveMessage('');
    setSaveError('');
    setEditing((prev) => !prev);
  };

  const handleSaveDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSaveMessage('');
    setSaveError('');
    try {
      await updateOwnProfile({
        name: editName,
        organization: editOrg,
        department: editDept,
        designation: editDesig,
        phone: editPhone,
        employeeId: profile?.employeeId || '',
      });
      setSaveMessage('Your profile and organization details have been updated.');
      setEditing(false);
    } catch (err) {
      setSaveError(
        err instanceof Error ? err.message : 'Unable to save profile details.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleCheckStatus = async () => {
    setChecking(true);
    setFeedback('');
    try {
      const status = await checkApprovalStatus();
      if (status === 'pending') {
        setFeedback('Your account is still awaiting administrator approval.');
      }
    } finally {
      setChecking(false);
    }
  };

  const companyOptions = Array.from(
    new Set([...publicCompanies, ...(editOrg ? [editOrg] : [])].filter(Boolean))
  ).sort((a, b) => a.localeCompare(b));

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-4 sm:p-6 relative transition-colors">
      <div className="fixed top-4 right-4 z-20">
        <HeaderThemeToggle />
      </div>
      <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 sm:p-8 space-y-5 shadow-sm">
        <div className="w-12 h-12 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-700 dark:text-slate-300">
          <Clock className="w-6 h-6" />
        </div>

        <div className="space-y-2">
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
            Awaiting Admin Approval
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            Your email is verified. An administrator must approve your account before you can access{' '}
            <span className="font-semibold text-slate-900 dark:text-slate-100">{APP_NAME}</span>.
          </p>
        </div>

        <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-400 space-y-1.5">
          <div>
            Name:{' '}
            <span className="font-medium text-slate-900 dark:text-slate-100">
              {profile?.name || user?.displayName}
            </span>
          </div>
          <div>
            Email:{' '}
            <span className="font-medium text-slate-900 dark:text-slate-100">
              {profile?.email || user?.email}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 pt-0.5">
            <span>
              Organization:{' '}
              <span className="font-semibold text-slate-900 dark:text-slate-100">
                {profile?.organization || 'Not selected yet'}
              </span>
            </span>
            <button
              type="button"
              onClick={handleOpenEdit}
              className="text-teal-700 dark:text-teal-400 font-semibold hover:underline cursor-pointer"
            >
              {editing ? 'Cancel' : 'Edit Info'}
            </button>
          </div>
          {(profile?.department || profile?.designation) && (
            <div>
              Role / Dept:{' '}
              <span className="font-medium text-slate-900 dark:text-slate-100">
                {[profile.designation, profile.department].filter(Boolean).join(' · ')}
              </span>
            </div>
          )}
        </div>

        {editing && (
          <form
            onSubmit={handleSaveDetails}
            className="p-4 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-3"
          >
            <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
              <Building2 className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" />
              Update Your Details (Email stays locked)
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                Full Name
              </label>
              <input
                type="text"
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                maxLength={100}
                required
                className="w-full px-3 py-1.5 text-sm bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                Organization / Company
              </label>
              <select
                value={editOrg}
                onChange={(e) => setEditOrg(e.target.value)}
                className="w-full px-3 py-1.5 text-sm bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
              >
                <option value="">Select your organization / company</option>
                {companyOptions.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Department
                </label>
                <input
                  type="text"
                  value={editDept}
                  onChange={(e) => setEditDept(e.target.value)}
                  maxLength={80}
                  placeholder="e.g. Engineering"
                  className="w-full px-3 py-1.5 text-xs bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Designation
                </label>
                <input
                  type="text"
                  value={editDesig}
                  onChange={(e) => setEditDesig(e.target.value)}
                  maxLength={80}
                  placeholder="e.g. Plant Manager"
                  className="w-full px-3 py-1.5 text-xs bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg"
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                Phone
              </label>
              <input
                type="text"
                value={editPhone}
                onChange={(e) => setEditPhone(e.target.value)}
                maxLength={30}
                placeholder="Optional contact number"
                className="w-full px-3 py-1.5 text-xs bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg"
              />
            </div>
            {saveError && (
              <div className="text-xs text-rose-700 dark:text-rose-300">{saveError}</div>
            )}
            <button
              type="submit"
              disabled={saving}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-teal-700 text-white text-xs font-semibold rounded-lg hover:bg-teal-800 disabled:opacity-60 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? 'Saving...' : 'Save Info'}
            </button>
          </form>
        )}

        {saveMessage && (
          <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/70 text-xs text-emerald-800 dark:text-emerald-200">
            {saveMessage}
          </div>
        )}

        {feedback && (
          <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 text-sm text-amber-800 dark:text-amber-200">
            {feedback}
          </div>
        )}

        <div className="flex flex-col sm:flex-row gap-3">
          <button
            type="button"
            onClick={handleCheckStatus}
            disabled={checking}
            className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-teal-700 text-white text-sm font-semibold rounded-lg hover:bg-teal-800 disabled:opacity-60 transition-colors whitespace-nowrap cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${checking ? 'animate-spin' : ''}`} />
            {checking ? 'Checking...' : 'Check Status'}
          </button>

          <button
            type="button"
            onClick={() => void logout()}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-sm font-medium rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors whitespace-nowrap cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            Sign Out
          </button>
        </div>
      </div>
    </div>
  );
}

export function RejectedScreen() {
  const { profile, logout } = useApp();

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-4 sm:p-6 relative transition-colors">
      <div className="fixed top-4 right-4 z-20">
        <HeaderThemeToggle />
      </div>
      <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 sm:p-8 space-y-5 shadow-sm">
        <div className="w-12 h-12 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/70 flex items-center justify-center text-rose-700 dark:text-rose-300">
          <ShieldX className="w-6 h-6" />
        </div>

        <div className="space-y-2">
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
            Access Not Approved
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            Your access request for{' '}
            <span className="font-medium text-slate-900 dark:text-slate-100">{profile?.email}</span>{' '}
            was declined by an administrator. Please contact your organization admin for assistance.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void logout()}
          className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-sm font-semibold rounded-lg hover:bg-slate-800 dark:hover:bg-white transition-colors cursor-pointer"
        >
          <LogOut className="w-4 h-4" />
          Sign Out
        </button>
      </div>
    </div>
  );
}
