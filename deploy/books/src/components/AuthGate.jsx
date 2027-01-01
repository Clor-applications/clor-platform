import { setAccessToken } from '../api/accessToken';
import BooksLogo from './BooksLogo';
import React, { useState, useEffect } from 'react';

import ModulePicker from '../features/settings/ModulePicker';
import CompanyFormFields, { emptyCompanyForm } from '../features/companies/CompanyFormFields';
import LandingPage from '../features/marketing/LandingPage';
import AuthIllustration from './AuthIllustration';
import booksSignInSmall from '../../../../public/auth/signin-books-960.webp?url';
import booksSignInLarge from '../../../../public/auth/signin-books-1536.webp?url';
import { getMyAuthContext } from '../api/auth';
import { booksCompanyCode, restoreBooksCompanyContext } from '../api/restoreBooksCompanyContext';
import { API_BASE } from '../api/http';
import { useTilt } from './ui/useTilt';
import { GST_STATE_BY_CODE, getGstStateFromGstin } from '../utils/gst';

const platformUrl = import.meta.env.VITE_PLATFORM_APP_URL || 'https://app.clor.in';
const booksSignupUrl = new URL('/start?app=books', platformUrl).href;
const sharedBooksSignInUrl = new URL('/signin?app=accounting', platformUrl).href;
const hostedBooks = /^(books|accounting)(\.[a-z0-9-]+)*\.clor\.in$/i.test(window.location.hostname);
const hostingText = hostedBooks
  ? 'CLOR hosts this Books service in AWS Mumbai, India.'
  : 'This Books installation is hosted by your organisation or service provider.';

const booksProductUrl = 'https://clor.in/products/books';
const booksDemoUrl = 'https://clor.in/demo?app=books';

const GST_STATES = [...new Set(Object.values(GST_STATE_BY_CODE))].sort((a, b) => a.localeCompare(b));

const CheckIcon = (props) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true" {...props}>
    <path strokeLinecap="round" strokeLinejoin="round" d="m5 13 4 4L19 7" />
  </svg>
);

const AuthGate = ({ onAuth }) => {
  const [mode, setMode] = useState('login'); // login | signup | forgot | reset
  // The public page is what a first-time visitor should meet, not a password
  // box. Anyone arriving with a reset link skips straight past it (see below).
  const path = window.location.pathname.replace(/\/+$/, '');
  const signupEntry = ['/signup', '/start', '/get-started'].includes(path) && !new URLSearchParams(window.location.search).has('token');
  const [showLanding, setShowLanding] = useState(() => path !== '/signin' && !signupEntry && !/^#\/[^/]/.test(window.location.hash) && !booksCompanyCode(path));
  const [signupStep, setSignupStep] = useState(1);
  
  // Form fields
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [name, setName] = useState('');
  const [mobile, setMobile] = useState('');
  const [companyForm, setCompanyForm] = useState(emptyCompanyForm);
  const [resetToken, setResetToken] = useState('');
  
  // State
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [errorField, setErrorField] = useState('');
  const [success, setSuccess] = useState('');
  const [signupToken, setSignupToken] = useState('');
  const [companyHandle, setCompanyHandle] = useState('');
  const [signupCompany, setSignupCompany] = useState(null);
  const [secondStep, setSecondStep] = useState(null);
  const [verificationCode, setVerificationCode] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const { ref: illusRef, onPointerMove: illusMove, onPointerLeave: illusLeave } = useTilt({ maxDeg: 7, scale: 1.02 });

  // Backend base URL.
  // In dev, Vite proxies `/api` to the backend (see vite.config.js).

  useEffect(() => {
    if (signupEntry) window.location.replace(booksSignupUrl);
  }, [signupEntry]);

  // Check for reset token in URL
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const token = params.get('token');
    if (token) setShowLanding(false);
    if (token) {
      setResetToken(token);
      setMode('reset');
    }
  }, []);

  const api = async (path, body, headers = {}) => {
    const url = `${API_BASE.replace(/\/+$/g, '')}/auth/${path}`;
    try {
      const res = await fetch(url, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(body)
      });
      const text = await res.text();
      let data = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = null;
      }
      return { ok: res.ok, status: res.status, data, text };
    } catch (e) {
      /* The sign-in screen is the one place a stranger meets this product,
         and it was answering a failed connection with an internal address
         and an instruction to start a server. Neither is theirs to act on.
         The technical detail rides along as the cause. */
      const err = new Error('Could not reach the server. Check your connection and try again.');
      err.cause = e;
      throw err;
    }
  };

  const clearMessages = () => {
    setError('');
    setErrorField('');
    setSuccess('');
  };

  const failField = (id, message) => {
    setError(message);
    setErrorField(id);
    document.getElementById(id)?.focus();
  };

  const errorProps = (id) => error && errorField === id
    ? { 'aria-invalid': true, 'aria-describedby': 'books-auth-error' }
    : {};

  const validateEmail = (email) => {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  };

  const onLogin = async () => {
    clearMessages();
    
    if (!email.trim()) {
      failField('books-login-email', 'Please enter your email address');
      return;
    }
    if (!validateEmail(email)) {
      failField('books-login-email', 'Please enter a valid email address');
      return;
    }
    if (secondStep ? !verificationCode.trim() : !password) {
      if (secondStep) failField('books-login-code', 'Enter your verification code');
      else failField('books-login-password', 'Please enter your password');
      return;
    }

    setLoading(true);
    try {
      const identity = email.trim().toLowerCase();
      const res = secondStep
        ? await api('login/two-factor', { challenge: secondStep.challenge, code: verificationCode.trim() })
        : await api('login', { emailOrUsername: identity, password, email: identity });
      if (res.ok && res.data?.twoFactorRequired && res.data.challenge) {
        setSecondStep(res.data);
        setPassword('');
        return;
      }
      if (res.data?.code === 'CHALLENGE_EXPIRED') {
        setSecondStep(null);
        setVerificationCode('');
      }
      if (res.ok && res.data?.token) {
        setAccessToken(res.data.token);
        /*
         * Deliberately not stored. The server returns no refresh token any
         * more — it sets an HttpOnly cookie instead — and keeping a copy where
         * a script could read it would undo the point of the cookie.
         */
        localStorage.setItem('userEmail', identity);
        if (res.data.user?.accountId) {
          localStorage.setItem('accountId', res.data.user.accountId);
        }
        // The server picks the active org/branch on login; without them every
        // protected call fails on the missing x-org-id / x-branch-id headers.
        const firstOrgId = res.data?.activeOrgId || res.data?.companies?.[0]?.orgId;
        if (firstOrgId) {
          localStorage.setItem('activeOrgId', String(firstOrgId));
        }
        const firstBranchId = res.data?.activeBranchId;
        if (firstBranchId) {
          localStorage.setItem('activeBranchId', String(firstBranchId));
          localStorage.setItem('branchId', String(firstBranchId));
        }
        const companyCode = booksCompanyCode(window.location.pathname);
        if (companyCode) {
          try {
            restoreBooksCompanyContext(await getMyAuthContext(), localStorage, companyCode);
          } catch (error) {
            setAccessToken('');
            setSecondStep(null);
            setVerificationCode('');
            throw error;
          }
        }
        setSuccess('Login successful! Redirecting...');
        setTimeout(() => {
          onAuth && onAuth(res.data.token);
        }, 500);
      } else {
        const msg = res.data?.error || res.data?.hint || 'Login failed';
        setError(msg);
      }
    } catch (e) {
      setError(String(e.message || e));
    } finally {
      setLoading(false);
    }
  };

  const sendLoginCode = async () => {
    clearMessages();
    setLoading(true);
    try {
      const res = await api('login/two-factor/sms', { challenge: secondStep.challenge });
      if (res.ok) setSuccess('Code sent.');
      else setError(res.data?.error || 'Unable to send the code.');
    } finally {
      setLoading(false);
    }
  };

  const onSignupAccount = async () => {
    clearMessages();

    if (!name.trim()) {
      failField('books-signup-name', 'Please enter your full name');
      return;
    }
    if (!email.trim()) {
      failField('books-signup-email', 'Please enter your email address');
      return;
    }
    if (!validateEmail(email)) {
      failField('books-signup-email', 'Please enter a valid email address');
      return;
    }
    if (!password) {
      failField('books-signup-password', 'Please enter a password');
      return;
    }
    if (password.length < 8) {
      failField('books-signup-password', 'Password must be at least 8 characters');
      return;
    }
    if (password !== confirmPassword) {
      failField('books-signup-confirm-password', 'Passwords do not match');
      return;
    }

    setLoading(true);
    try {
      const res = await api('signup', { 
        email: email.trim().toLowerCase(), 
        password,
        name: name.trim(),
        mobile: mobile.trim() || undefined,
      });
      
      if (res.ok && res.data?.token) {
        setSignupToken(res.data.token);
        /*
         * Deliberately not stored. The server returns no refresh token any
         * more — it sets an HttpOnly cookie instead — and keeping a copy where
         * a script could read it would undo the point of the cookie.
         */
        localStorage.setItem('userEmail', email.trim().toLowerCase());
        if (res.data.user?.accountId) {
          localStorage.setItem('accountId', res.data.user.accountId);
        }
        setSuccess('User created');
        setTimeout(() => {
          setSignupStep(2);
          setSuccess('');
        }, 1500);
      } else {
        const msg = res.data?.error || res.data?.hint || 'Signup failed';
        setError(msg);
      }
    } catch (e) {
      setError(String(e.message || e));
    } finally {
      setLoading(false);
    }
  };

  const onSignupCompany = async () => {
    clearMessages();

    const name = companyForm.legalName.trim();
    if (!name) {
      setError('Please enter your company name');
      return;
    }

    /*
     * The GSTIN carries the state in its first two digits, so where one is
     * given it decides the state rather than the two being allowed to
     * disagree. Only when there is no GSTIN does the choice have to be made by
     * hand.
     */
    const typedGstin = companyForm.gstin.trim().toUpperCase();
    const fromGstin = typedGstin ? getGstStateFromGstin(typedGstin) : '';
    if (typedGstin && !fromGstin) {
      setError('That GSTIN does not look right — check the first two digits');
      return;
    }
    const state = fromGstin || companyForm.state;
    if (!state) {
      setError('Please choose the state your business is registered in');
      return;
    }

    setLoading(true);
    try {
      const res = await api('setup-company', {
        companyName: name,
        state,
        gstin: typedGstin || null,
        /*
         * The rest of the master, carried through so a business does not arrive
         * in its own books with only a name. The server stores what it has a
         * column for and keeps the remainder on the company profile.
         */
        profile: {
          tradeName: companyForm.tradeName.trim() || undefined,
          entityType: companyForm.entityType,
          industries: companyForm.industries,
          financialYearStart: companyForm.financialYearStart || undefined,
          booksBeginDate: companyForm.booksBeginDate || undefined,
          baseCurrency: companyForm.baseCurrency,
          country: companyForm.country,
          timeZone: companyForm.timeZone,
          officialEmail: companyForm.officialEmail.trim() || undefined,
          phone: companyForm.phone.trim() || undefined,
          website: companyForm.website.trim() || undefined,
          regAddress1: companyForm.regAddress1.trim() || undefined,
          regAddress2: companyForm.regAddress2.trim() || undefined,
          regCity: companyForm.regCity.trim() || undefined,
          regDistrict: companyForm.regDistrict.trim() || undefined,
          regPincode: companyForm.regPincode.trim() || undefined,
        },
      }, { 
        Authorization: `Bearer ${signupToken}` 
      });
      
      if (res.ok && res.data?.company?.id) {
        if (res.data.company?.orgId) {
          localStorage.setItem('activeOrgId', String(res.data.company.orgId));
        }
        // setup-company creates the head-office branch; store it, or the very
        // first protected request has no x-branch-id and 400s.
        if (res.data.branch?.id) {
          localStorage.setItem('activeBranchId', String(res.data.branch.id));
          localStorage.setItem('branchId', String(res.data.branch.id));
        }
        setSuccess('Company created');
        setAccessToken(signupToken);
        setCompanyHandle(String(res.data.company?.slug || ''));
        /*
         * Modules are asked here rather than after the first sign-in, because
         * this is the only moment the person is still answering questions about
         * their business. Landing them in a product configured for everybody
         * and asking later means they meet menus they will never use first.
         */
        setSignupCompany({
          companyId: res.data.company.id,
          companyName: res.data.company.name,
          orgId: res.data.company.orgId,
          branchId: res.data.branch?.id || null,
        });
        setLoading(false);
        setSignupStep(3);
        return;
      } else {
        const msg = res.data?.error || 'Company setup failed';
        setError(msg);
      }
    } catch (e) {
      setError(String(e.message || e));
    } finally {
      setLoading(false);
    }
  };

  const onForgotPassword = async () => {
    clearMessages();

    if (!email.trim()) {
      setError('Please enter your email address');
      return;
    }
    if (!validateEmail(email)) {
      setError('Please enter a valid email address');
      return;
    }

    setLoading(true);
    try {
      const res = await api('forgot-password', { email: email.trim().toLowerCase() });
      if (res.ok) {
        setSuccess(res.data?.message || 'If an account exists, a reset link has been sent to your email.');
        if (res.data?.devToken) {
          console.log('[DEV] Password reset token:', res.data.devToken);
          setSuccess(`Reset link sent! (Dev token: ${res.data.devToken})`);
        }
      } else {
        setError(res.data?.error || 'Failed to send reset email');
      }
    } catch (e) {
      setError(String(e.message || e));
    } finally {
      setLoading(false);
    }
  };

  const onResetPassword = async () => {
    clearMessages();

    if (!resetToken) {
      setError('Invalid reset token. Please request a new password reset.');
      return;
    }
    if (!password) {
      setError('Please enter a new password');
      return;
    }
    if (password.length < 8) {
      setError('Password must be at least 8 characters');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match');
      return;
    }

    setLoading(true);
    try {
      const res = await api('reset-password', { token: resetToken, password });
      if (res.ok) {
        setSuccess(res.data?.message || 'Password reset successfully! You can now login.');
        setTimeout(() => {
          setMode('login');
          setPassword('');
          setConfirmPassword('');
          setResetToken('');
          // Clear URL params
          window.history.replaceState({}, document.title, window.location.pathname);
        }, 2000);
      } else {
        setError(res.data?.error || 'Failed to reset password');
      }
    } catch (e) {
      setError(String(e.message || e));
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (mode === 'login') return onLogin();
    if (mode === 'signup' && signupStep === 1) return onSignupAccount();
    if (mode === 'signup' && signupStep === 2) return onSignupCompany();
    if (mode === 'signup' && signupStep === 3) return undefined;
    if (mode === 'forgot') return onForgotPassword();
    if (mode === 'reset') return onResetPassword();
  };

  const switchMode = (newMode) => {
    setMode(newMode);
    setSecondStep(null);
    setVerificationCode('');
    setSignupStep(1);
    clearMessages();
    setSignupToken('');
  };

  // Get title and subtitle based on mode
  const getTitle = () => {
    if (mode === 'login') return 'Welcome Back';
    if (mode === 'signup' && signupStep === 1) return 'Create Account';
    if (mode === 'signup' && signupStep === 2) return 'Setup Your Company';
    if (mode === 'signup' && signupStep === 3) return 'What does this business use?';
    if (mode === 'forgot') return 'Reset Password';
    if (mode === 'reset') return 'Set New Password';
    return 'Welcome';
  };

  const getSubtitle = () => {
    if (mode === 'login') return 'Sign in to access your account';
    if (mode === 'signup' && signupStep === 1) return 'Enter your details to get started';
    if (mode === 'signup' && signupStep === 2) return 'Create your first organization';
    if (mode === 'signup' && signupStep === 3)
      return companyHandle ? `${signupCompany?.companyName || 'Your company'} \u00b7 ${companyHandle}` : 'Switch off what you do not need';
    if (mode === 'forgot') return 'Enter your email to receive reset instructions';
    if (mode === 'reset') return 'Choose a strong password for your account';
    return '';
  };

  if (signupEntry) return <p role="status">Opening Books signup…</p>;

  if (showLanding) {
    return (
      <div className="fixed inset-0 z-50 overflow-y-auto">
        <LandingPage
          onSignIn={() => {
            setMode('login');
            setShowLanding(false);
          }}
          signupUrl={booksSignupUrl}
          sharedSignInUrl={hostedBooks ? sharedBooksSignInUrl : null}
          hostingText={hostingText}
          productUrl={booksProductUrl}
          demoUrl={booksDemoUrl}
        />
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto" style={{ backgroundColor: 'rgb(var(--app-bg))' }}>
      <div className={mode === 'login' ? 'ui-min-h-viewport books-signin-layout' : 'ui-min-h-viewport flex'}>
        {mode === 'login' ? (
          <aside className="books-signin-scene">
            <img src={booksSignInSmall} srcSet={`${booksSignInSmall} 960w, ${booksSignInLarge} 1536w`}
              sizes="(min-width: 1024px) 55vw, (min-width: 640px) 260px, 180px"
              width="960" height="960" fetchPriority="high" alt="Welcome to CLOR Books. An accountant reviews invoices at his desk." />
          </aside>
        ) : (
        <div
          className="hidden lg:flex lg:w-[46%] relative overflow-hidden"
          style={{ backgroundColor: 'rgb(var(--brand-panel))' }}
        >
          <div
            className="absolute inset-0"
            aria-hidden="true"
            style={{
              backgroundImage:
                'radial-gradient(38rem 24rem at 20% 10%, rgb(var(--brand) / 0.55), transparent 62%),' +
                'radial-gradient(30rem 20rem at 90% 85%, rgb(var(--accent) / 0.28), transparent 60%)',
            }}
          />
          {/* Faint ledger ruling. Decorative, so it is hidden from assistive tech. */}
          <div
            className="absolute inset-0 opacity-[0.06]"
            aria-hidden="true"
            style={{
              backgroundImage: 'repeating-linear-gradient(180deg, #fff 0 1px, transparent 1px 2.25rem)',
            }}
          />

          <div className="relative z-10 p-12 flex flex-col w-full text-white">
            <div>
              <BooksLogo onDark className="h-12 w-auto object-contain" />

              <h2 className="ui-display mt-10 text-[2.75rem] leading-[1.05] max-w-[16ch]">
                Books that balance themselves.
              </h2>
              <p className="mt-5 text-white/65 leading-relaxed max-w-[46ch]">
                Every invoice, receipt and journal posts to a real double-entry ledger the moment
                you save it. No month-end reconciliation ritual.
              </p>

              <ul className="mt-8 space-y-4">
                {[
                  ['Balanced or rejected', 'An entry that does not foot to zero is never stored.'],
                  ['Multi-company, multi-location', 'One sign-in across every book you keep.'],
                  ['Role-based access', 'Down to individual fields and approval limits.'],
                ].map(([title, body]) => (
                  <li key={title} className="flex items-start gap-3.5">
                    <span
                      className="mt-0.5 w-6 h-6 rounded-lg grid place-items-center ui-surface/10 ring-1 ring-white/15 flex-shrink-0"
                      aria-hidden="true"
                    >
                      <CheckIcon className="w-3.5 h-3.5" />
                    </span>
                    <span>
                      <span className="block text-base font-semibold">{title}</span>
                      <span className="block text-white/55 text-sm mt-0.5">{body}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            {/* Fills whatever height is left between the copy and the footer,
                shrinking on short screens instead of pushing the footer out. */}
            <div
              ref={illusRef}
              onPointerMove={illusMove}
              onPointerLeave={illusLeave}
              className="ui-tilt3d flex-1 min-h-[3rem] mt-8 flex items-end"
            >
              <AuthIllustration className="h-[clamp(8rem,24vh,17rem)] w-auto max-w-full select-none" />
            </div>

            <p className="mt-8 text-white/40 text-xs">
              © 2026 CLOR
            </p>
          </div>
        </div>

        )}

        {/* Right side - Form */}
        <div className="relative flex-1 flex items-center justify-center px-6 py-10">
          {/* Ambient brand light behind the card; base colour stays --app-bg. */}
          <div className="ui-ambient ui-ambient-quiet" aria-hidden="true" />
          {/*
            The card is sized to what it holds. A sign-in box wants to be narrow
            — a wide one makes three short fields look lost. The company form is
            two columns of label and control, and at 28rem that left roughly
            200px for every input, so the form read as cramped while the page
            around it sat empty.
          */}
          <div className={`relative w-full ${mode === 'signup' && signupStep >= 2 ? 'max-w-3xl' : 'max-w-md'}`}>
            {/* Mobile logo */}
            <div className={mode === 'login' ? 'mb-5 text-center' : 'lg:hidden mb-8 text-center'}>
              <BooksLogo className="inline-block h-10 w-auto object-contain" />
            </div>

            <div className="ui-card p-8 ui-in">
              <div className="text-center mb-8">
                <h2 className="ui-display text-[1.75rem]">{getTitle()}</h2>
                <p className="ui-muted mt-2 text-sm">{getSubtitle()}</p>

                {/*
                  Three steps, named and numbered. Signing up used to move from
                  a person to a company with nothing saying how much was left,
                  which is the moment people abandon a form — not because it is
                  long, but because they cannot tell whether it is.
                */}
                {mode === 'signup' ? (
                  <ol className="mt-5 flex items-center gap-2" aria-label="Signup progress">
                    {['Account', 'Company', 'Modules'].map((label, i) => {
                      const n = i + 1;
                      const done = signupStep > n;
                      const here = signupStep === n;
                      return (
                        <li key={label} className="flex flex-1 items-center gap-2 min-w-0">
                          <span
                            aria-hidden="true"
                            className="grid h-6 w-6 shrink-0 place-items-center rounded-full text-[0.6875rem]"
                            style={
                              done || here
                                ? { backgroundColor: 'rgb(var(--brand))', color: 'rgb(var(--on-brand, 255 255 255))' }
                                : { backgroundColor: 'rgb(var(--surface-sunken))', color: 'rgb(var(--fg-subtle))' }
                            }
                          >
                            {done ? '✓' : n}
                          </span>
                          <span
                            className="truncate text-xs"
                            style={{ color: here ? 'rgb(var(--fg))' : 'rgb(var(--fg-subtle))' }}
                            aria-current={here ? 'step' : undefined}
                          >
                            {label}
                          </span>
                        </li>
                      );
                    })}
                  </ol>
                ) : null}
              </div>

              <form onSubmit={handleSubmit} noValidate={mode === 'forgot' || mode === 'login' || (mode === 'signup' && signupStep === 1)} className="space-y-6">
                {/* Login Form */}
                {mode === 'login' && secondStep && (
                  <div className="space-y-3">
                    <label className="ui-label" htmlFor="books-login-code">Verification code</label>
                    <input
                      id="books-login-code"
                      {...errorProps('books-login-code')}
                      className="ui-input h-11"
                      autoComplete="one-time-code"
                      value={verificationCode}
                      onChange={(event) => setVerificationCode(event.target.value)}
                      autoFocus
                    />
                    <div className="flex flex-wrap gap-2">
                      {secondStep.methods?.includes('SMS') && (
                        <button type="button" className="ui-btn ui-btn-secondary" disabled={loading} onClick={sendLoginCode}>
                          Send code{secondStep.phone ? ' to ' + secondStep.phone : ''}
                        </button>
                      )}
                      <button type="button" className="ui-btn ui-btn-secondary" disabled={loading} onClick={() => switchMode('login')}>
                        Back
                      </button>
                    </div>
                  </div>
                )}
                {mode === 'login' && !secondStep && (
                  <>
                    <div>
                      <label className="ui-label" htmlFor="books-login-email">Email Address</label>
                      <input
                        id="books-login-email"
                        {...errorProps('books-login-email')}
                        type="email"
                        value={email}
                        onChange={(e) => {
                          setEmail(e.target.value);
                          if (error) setError('');
                        }}
                        className="ui-input h-11"
                        placeholder="you@example.com"
                        autoComplete="email"
                        autoFocus
                      />
                    </div>
                    <div>
                      <label className="ui-label" htmlFor="books-login-password">Password</label>
                      <div className="relative">
                        <input
                          id="books-login-password"
                          {...errorProps('books-login-password')}
                          type={showPassword ? 'text' : 'password'}
                          value={password}
                          onChange={(e) => {
                            setPassword(e.target.value);
                            if (error) setError('');
                          }}
                          className="ui-input h-11 pr-12"
                          placeholder="Enter your password"
                          autoComplete="current-password"
                        />
                        <button
                          type="button"
                          aria-label="Show password"
                          aria-pressed={showPassword}
                          onClick={() => setShowPassword((visible) => !visible)}
                          className="absolute right-2 top-1/2 -translate-y-1/2 ui-icon-btn"
                        >
                          {showPassword ? (
                            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21" />
                            </svg>
                          ) : (
                            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                            </svg>
                          )}
                        </button>
                      </div>
                    </div>
                  </>
                )}

                {/* Signup Step 1 Form */}
                {mode === 'signup' && signupStep === 1 && (
                  <>
                    <div>
                      <label className="ui-label" htmlFor="books-signup-name">Full Name</label>
                      <input
                        id="books-signup-name"
                        {...errorProps('books-signup-name')}
                        type="text"
                        value={name}
                        onChange={(e) => {
                          setName(e.target.value);
                          if (error) setError('');
                        }}
                        className="ui-input h-11"
                        placeholder="Enter your full name"
                        autoFocus
                      />
                    </div>
                    <div>
                      <label className="ui-label" htmlFor="books-signup-email">Email Address</label>
                      <input
                        id="books-signup-email"
                        {...errorProps('books-signup-email')}
                        type="email"
                        value={email}
                        onChange={(e) => {
                          setEmail(e.target.value);
                          if (error) setError('');
                        }}
                        className="ui-input h-11"
                        placeholder="you@example.com"
                        autoComplete="email"
                      />
                    </div>
                    <div>
                      <label className="ui-label" htmlFor="books-signup-mobile">Mobile (Optional)</label>
                      <input
                        id="books-signup-mobile"
                        type="tel"
                        value={mobile}
                        onChange={(e) => {
                          setMobile(e.target.value);
                          if (error) setError('');
                        }}
                        className="ui-input h-11"
                        placeholder="+91 98765 43210"
                      />
                    </div>
                    <div>
                      <label className="ui-label" htmlFor="books-signup-password">Password</label>
                      <input
                        id="books-signup-password"
                        {...errorProps('books-signup-password')}
                        type="password"
                        value={password}
                        onChange={(e) => {
                          setPassword(e.target.value);
                          if (error) setError('');
                        }}
                        className="ui-input h-11"
                        placeholder="Min 8 characters"
                        autoComplete="new-password"
                      />
                    </div>
                    <div>
                      <label className="ui-label" htmlFor="books-signup-confirm-password">Confirm Password</label>
                      <input
                        id="books-signup-confirm-password"
                        {...errorProps('books-signup-confirm-password')}
                        type="password"
                        value={confirmPassword}
                        onChange={(e) => {
                          setConfirmPassword(e.target.value);
                          if (error) setError('');
                        }}
                        className="ui-input h-11"
                        placeholder="Re-enter password"
                        autoComplete="new-password"
                      />
                    </div>
                  </>
                )}

                {/* Signup Step 2 Form */}
                {mode === 'signup' && signupStep === 2 && (
                  <CompanyFormFields form={companyForm} setForm={setCompanyForm} disabled={loading} authToken={signupToken} />
                )}

                {/*
                  Step three: the modules. Rendered here rather than as a screen
                  after the first sign-in, because this is the last moment the
                  person is still answering questions about their business —
                  and because a product configured for everybody puts menus they
                  will never use in front of them first.
                */}
                {mode === 'signup' && signupStep === 3 && (
                  <div className="space-y-4">
                    {companyHandle ? (
                      <p className="ui-caption">
                        Your workspace handle is <span className="ui-mono">{companyHandle}</span>. It can be changed later
                        in Settings.
                      </p>
                    ) : null}
                    <ModulePicker
                      submitLabel="Finish setup"
                      onDone={() =>
                        onAuth &&
                        onAuth({ token: signupToken, onboarding: signupCompany || undefined })
                      }
                    />
                    <button
                      type="button"
                      className="ui-btn ui-btn-ghost w-full"
                      onClick={() => onAuth && onAuth({ token: signupToken, onboarding: signupCompany || undefined })}
                    >
                      Skip — decide later
                    </button>
                  </div>
                )}

                {mode === 'forgot' && (
                  <div>
                    <label className="ui-label" htmlFor="books-recovery-email">Email address</label>
                    <input
                      id="books-recovery-email"
                      type="email"
                      value={email}
                      autoComplete="email"
                      autoFocus
                      aria-required="true"
                      aria-invalid={/^Please enter (your|a valid) email address$/.test(error) || undefined}
                      aria-describedby={error ? 'books-auth-error' : undefined}
                      className="ui-input h-11"
                      onChange={(event) => {
                        setEmail(event.target.value);
                        if (error) setError('');
                      }}
                    />
                  </div>
                )}

                {mode === 'reset' && (
                  <>
                    <div>
                      <label className="ui-label" htmlFor="books-new-password">New password</label>
                      <input id="books-new-password" type="password" autoComplete="new-password" autoFocus
                        className="ui-input h-11" value={password} onChange={(event) => setPassword(event.target.value)} />
                    </div>
                    <div>
                      <label className="ui-label" htmlFor="books-confirm-password">Confirm new password</label>
                      <input id="books-confirm-password" type="password" autoComplete="new-password"
                        className="ui-input h-11" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} />
                    </div>
                  </>
                )}

                {/* Error Message */}
                {error && (
                  <div id="books-auth-error" role="alert" className="bg-[rgb(var(--neg-soft))] border border-[rgb(var(--neg))]/30 rounded-xl p-4 flex items-start gap-3 max-h-28 overflow-auto">
                    <svg className="w-5 h-5 text-[rgb(var(--neg))] flex-shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                    <p className="text-sm text-[rgb(var(--neg))] break-words">{String(error)}</p>
                  </div>
                )}

                {/* Success Message */}
                {success && (
                  <div className="rounded-xl p-4 flex items-start gap-3 bg-[rgb(var(--pos-soft))] border border-[rgb(var(--pos)/0.35)]">
                    <svg className="w-5 h-5 text-[rgb(var(--pos))] flex-shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                    <p className="text-sm text-[rgb(var(--pos))]">{success}</p>
                  </div>
                )}

                {/* Submit Button — step three carries its own. */}
                {mode === 'signup' && signupStep === 3 ? null : (
                <button
                  type="submit"
                  disabled={loading}
                  className="ui-btn ui-btn-brand ui-btn-lg w-full" 
                >
                  {loading ? (
                    <span className="flex items-center justify-center gap-2">
                      <svg className="animate-spin h-5 w-5" viewBox="0 0 24 24">
                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                      </svg>
                      Please wait...
                    </span>
                  ) : (
                    <>
                      {mode === 'login' && (secondStep ? 'Verify and sign in' : 'Sign In')}
                      {mode === 'signup' && signupStep === 1 && 'Create Account'}
                      {mode === 'signup' && signupStep === 2 && 'Create Organization'}
                      {mode === 'forgot' && 'Send Reset Link'}
                      {mode === 'reset' && 'Reset Password'}
                    </>
                  )}
                </button>
                )}

                {/* Links */}
                <div className="space-y-3 pt-2">
                  {mode === 'login' && (
                    <>
                      {hostedBooks && <p className="text-center text-sm"><a className="ui-link" href={sharedBooksSignInUrl}>Continue with your shared CLOR session</a></p>}
                      <button
                        type="button"
                        onClick={() => switchMode('forgot')}
                        className="w-full text-center text-sm ui-muted hover:text-[rgb(var(--fg))] transition-colors"
                      >
                        Forgot your password?
                      </button>
                      <div className="text-center text-sm ui-muted">
                        Don't have an account?{' '}
                        <a
                          href={booksSignupUrl}
                          className="ui-fg font-semibold ui-hover-fg transition-colors"
                        >
                          Sign up
                        </a>
                      </div>
                      <div className="flex justify-center gap-4 text-sm">
                        <a className="ui-link" href={booksDemoUrl}>Request a Books demo</a>
                        <a className="ui-link" href={booksProductUrl}>About Books</a>
                      </div>
                    </>
                  )}

                  {mode === 'signup' && signupStep === 1 && (
                    <div className="text-center text-sm ui-muted">
                      Already have an account?{' '}
                      <button
                        type="button"
                        onClick={() => switchMode('login')}
                        className="ui-fg font-semibold ui-hover-fg transition-colors"
                      >
                        Sign in
                      </button>
                    </div>
                  )}

                  {mode === 'signup' && signupStep === 2 && (
                    <button
                      type="button"
                      onClick={() => { setSignupStep(1); clearMessages(); }}
                      className="w-full text-center text-sm ui-muted hover:text-[rgb(var(--fg))] transition-colors"
                    >
                      ← Back to account details
                    </button>
                  )}

                  {(mode === 'forgot' || mode === 'reset') && (
                    <button
                      type="button"
                      onClick={() => switchMode('login')}
                      className="w-full text-center text-sm ui-muted hover:text-[rgb(var(--fg))] transition-colors"
                    >
                      ← Back to sign in
                    </button>
                  )}
                </div>
              </form>
            </div>

            {(mode === 'login' || mode === 'signup') && <p className="ui-subtle text-center text-xs mt-6">{hostingText}</p>}
            <p className="ui-subtle text-center text-xs mt-3">
              By continuing, you agree to our{' '}
              <a className="ui-link" href="https://clor.in/legal/terms" target="_blank" rel="noopener">Terms of Service</a>
              {' '}and{' '}
              <a className="ui-link" href="https://clor.in/legal/privacy" target="_blank" rel="noopener">Privacy Policy</a>.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};

export default AuthGate;
