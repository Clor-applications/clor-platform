import React, { useState } from 'react';
import { ArrowRight } from '@ui/components/ui/lineIcons';

import AccountTypeField from './AccountTypeField';
import AuthLayout from './AuthLayout';
import { useSession } from './session';
import { legalHref } from './legal/useLegalRoute';
import { NOTICE_VERSION } from './legal/version';
import PasswordInput from '@ui/components/ui/PasswordInput';

/**
 * Creating an account, and nothing else.
 *
 * This asked for the company here as well — its name, its GSTIN, its state —
 * and then asked again in the setup that runs on the way in, because a company
 * is not something an account has one of. An accountant has several. A group
 * has one per entity. Asking at sign-up made the first company a property of
 * the person, which is the shape the platform spent this whole restructure
 * getting away from.
 *
 * So sign-up is who you are. What you keep books for is the next screen, and
 * it is the same screen you use to add the second company.
 */
export default function SignUp({ onHome, onSignIn }) {
  const { signUp } = useSession();

  const [form, setForm] = useState({ accountType: 'COMPANY', name: '', email: '', password: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [errorField, setErrorField] = useState('');
  const [checkEmail, setCheckEmail] = useState(false);

  const set = (patch) => {
    setForm((f) => ({ ...f, ...patch }));
    setError('');
    setErrorField('');
  };

  const failField = (id, message) => {
    setError(message);
    setErrorField(id);
    document.getElementById(id)?.focus();
  };

  const invalid = (id) => errorField === id || undefined;

  const submit = async (e) => {
    e.preventDefault();
    if (!form.name.trim()) return failField('signup-name', 'Enter your name.');
    if (!form.email.trim()) return failField('signup-email', 'Enter your email address.');
    if (e.currentTarget.elements.namedItem('signup-email').validity.typeMismatch) {
      return failField('signup-email', 'Enter a valid email address.');
    }
    if (form.password.length < 8) return failField('signup-password', 'Use at least 8 characters for the password.');

    setBusy(true);
    setError('');
    setErrorField('');
    try {
      const result = await signUp({
        accountType: form.accountType,
        fullName: form.name.trim(),
        email: form.email.trim(),
        password: form.password,
        noticeVersion: NOTICE_VERSION,
      });
      if (result?.checkEmail) {
        setCheckEmail(true);
        setBusy(false);
      }
    } catch (err) {
      setError(String(err?.message || 'Could not create that account. Try again.'));
      setBusy(false);
    }
  };

  if (checkEmail) {
    return (
      <AuthLayout scene="signup" title="Check your email" onHome={onHome}>
        <p className="ui-muted">
          We sent a message to {form.email.trim()}. Follow it to continue. If it has not arrived in a few minutes, look in spam.
        </p>
        <button type="button" className="ui-link font-medium mt-5" onClick={onSignIn}>
          Go to sign in
        </button>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout scene="signup"
      title="Create your account"
      onHome={onHome}
      footer={
        <span className="ui-muted">
          Already have an account?{' '}
          <button type="button" className="ui-link font-medium" onClick={onSignIn}>
            Sign in
          </button>
        </span>
      }
    >
      <form onSubmit={submit} noValidate className="space-y-5">
        <AccountTypeField value={form.accountType} disabled={busy} onChange={accountType => set({ accountType })} />
        <div>
          <label className="ui-label" htmlFor="signup-name">Your name</label>
          <input
            id="signup-name"
            aria-invalid={invalid('signup-name')}
            aria-describedby={invalid('signup-name') ? 'signup-error' : undefined}
            className="ui-input h-11 w-full"
            value={form.name}
            onChange={(e) => set({ name: e.target.value })}
            autoComplete="name"
            autoFocus
          />
        </div>

        <div>
          <label className="ui-label" htmlFor="signup-email">Email address</label>
          <input
            id="signup-email"
            aria-invalid={invalid('signup-email')}
            aria-describedby={invalid('signup-email') ? 'signup-error' : undefined}
            type="email"
            className="ui-input h-11 w-full"
            value={form.email}
            onChange={(e) => set({ email: e.target.value })}
            autoComplete="username"
          />
        </div>

        <div>
          <label className="ui-label" htmlFor="signup-password">Password</label>
          <PasswordInput
            id="signup-password"
            aria-invalid={invalid('signup-password')}
            strength
            className="ui-input h-11 w-full"
            value={form.password}
            onChange={(e) => set({ password: e.target.value })}
            autoComplete="new-password"
            aria-describedby={invalid('signup-password') ? 'signup-password-hint signup-error' : 'signup-password-hint'}
          />
          <p id="signup-password-hint" className="ui-caption mt-1">At least 8 characters.</p>
        </div>

        {error ? <p id="signup-error" role="alert" className="text-sm" style={{ color: 'rgb(var(--neg))' }}>{error}</p> : null}

        {/* Notice, not a checkbox: creating the account is the act of agreeing,
            and a box nobody may leave unticked adds a click and no choice. */}
        <p className="ui-caption">
          By creating an account you agree to the <a className="ui-link" href={legalHref('terms')} target="_blank" rel="noopener">terms of service</a> and
          confirm you have read the <a className="ui-link" href={legalHref('privacy')} target="_blank" rel="noopener">privacy notice</a>, which explains
          what we collect and why.
        </p>

        <button type="submit" className="ui-btn ui-btn-brand ui-btn-lg w-full" disabled={busy}>
          {busy ? 'Creating…' : 'Create account'} <ArrowRight size={16} aria-hidden="true" />
        </button>
      </form>
    </AuthLayout>
  );
}
