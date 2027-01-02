import React, { useEffect, useState } from 'react';
import { returnPath } from '@ui/picks/round34';
import { ArrowRight } from '@ui/components/ui/lineIcons';

import AuthLayout from './AuthLayout';
import SecondStep from './SecondStep';
import { useSession } from './session';
import { API_BASE, apiFetch } from '@platform/http';
import { resendVerificationForSignIn } from '@platform/auth';
import PasswordInput from '@ui/components/ui/PasswordInput';
import { FieldError, FieldErrorAnnounce } from '@ui/components/ui/Primitives';
import { useFieldErrors } from '@ui/components/ui/useFieldErrors';

/**
 * One sign-in for the platform, not for an application.
 *
 * This is the whole reason identity sits in the shell. A company that bought
 * only Payroll signs in here and lands in Payroll; a company with three apps
 * signs in here and lands in Accounting. Neither passes through the other's
 * product to reach its own.
 *
 * It posts to the platform API and gets back a token and the companies this
 * person belongs to. Which company they land in, and therefore which app, is
 * decided from that — not from anything an application told us.
 */
/* `door` names a door with its own picture and line under the title: 'ops' is the operator console. */
export default function SignIn({ onHome, onSignUp, onForgot, brand, door, product, employeePortal = false, subtitle = 'One door into every app this company has.' }) {
  const { signIn } = useSession();
  /* After the password, for someone with two-step sign-in on: the challenge to answer with a code, and the ways they have (app, text message). */
  const [challenge, setChallenge] = useState(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  /* Refused because the company asks for a confirmed address: the token that asks for a new link, and whether it went. */
  const [resend, setResend] = useState(null);
  const [error, setError] = useState(() => {
    /* Back from a provider that could not finish: the API sends the reason in the address. */
    try {
      const msg = new URLSearchParams(window.location.search).get('sso_error');
      if (msg) window.history.replaceState({}, '', window.location.pathname + window.location.hash);
      return msg || '';
    } catch {
      return '';
    }
  });
  /* Single sign-on: once the e-mail's domain is known, ask which provider (if any) owns it. */
  const [providers, setProviders] = useState([]);
  useEffect(() => {
    const at = email.indexOf('@');
    if (at < 1 || email.length - at < 4) {
      setProviders([]);
      return undefined;
    }
    let live = true;
    const t = setTimeout(() => {
      apiFetch(`/auth/sso/lookup?email=${encodeURIComponent(email.trim())}`, { skipAuth: true })
        .then((r) => live && setProviders(r?.providers || []))
        .catch(() => live && setProviders([]));
    }, 350);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [email]);
  const continueWith = (p) => {
    window.location.assign(`${API_BASE}/auth/sso/${encodeURIComponent(p.id)}/start?return=${encodeURIComponent(returnPath())}&hint=${encodeURIComponent(email.trim())}`);
  };

  /* Errors about a field sit under it (useFieldErrors); the server's answer, which is
     deliberately vague about which half was wrong, stays the one line above the button. */
  const v = useFieldErrors('signin', {
    email: () => (email.trim() ? '' : 'Enter your email or username.'),
    password: () => (password ? '' : 'Enter your password.'),
  });
  const submit = async (e) => {
    e.preventDefault();
    v.reset();
    v.require('email', email, 'Enter your email or username.');
    v.require('password', password, 'Enter your password.');
    if (v.failed()) {
      setError('');
      return;
    }

    setBusy(true);
    setError('');
    setResend(null);
    try {
      const r = await signIn({ email: email.trim(), password });
      if (r?.twoFactorRequired) {
        setChallenge(r);
      }
    } catch (err) {
      /* The server is deliberately vague about which half was wrong, and so
         is this: saying "no such account" tells somebody probing which
         addresses are registered. */
      setError(String(err?.message || 'Could not sign you in. Check your email and password, then try again.'));
      if (err?.code === 'EMAIL_NOT_CONFIRMED' && err?.data?.resendChallenge) setResend({ challenge: err.data.resendChallenge, sent: false });
    } finally {
      setBusy(false);
    }
  };

  const sendLink = async () => {
    setBusy(true);
    try {
      await resendVerificationForSignIn(resend.challenge);
      setResend({ ...resend, sent: true });
      setError('');
    } catch (err) {
      setError(String(err?.message || 'Could not send the link. Try again in a minute.'));
      setResend(null);
    } finally {
      setBusy(false);
    }
  };

  if (challenge) {
    return (
      <SecondStep
        challenge={challenge.challenge}
        methods={challenge.methods}
        phone={challenge.phone}
        frame={(p) => <AuthLayout scene={door || 'twoStep'} onHome={onHome} brand={brand} legalNewTab {...p} />}
        onExpired={(message) => {
          setChallenge(null);
          setPassword('');
          setError(message || 'That sign-in took too long. Enter your password again.');
        }}
        onCancel={() => {
          setChallenge(null);
          setPassword('');
          setError('');
        }}
      />
    );
  }

  return (
    <AuthLayout
      scene={door || 'signin'}
      title={product ? `Sign in to CLOR ${product}` : 'Sign in'}
      subtitle={brand || door ? subtitle : null}
      onHome={onHome}
      brand={brand}
      footer={
        (onSignUp || employeePortal) && <div className="space-y-3">
          {employeePortal && <p><a href="/#/portal" className="ui-link font-medium">Employee portal</a></p>}
          {onSignUp ? <span className="ui-muted">
            No account yet?{' '}
            <button type="button" className="ui-link font-medium" onClick={onSignUp}>
              {product ? `Sign up for ${product}` : 'Sign up'}
            </button>
          </span> : null}
        </div>
      }
    >
      <form onSubmit={submit} className="space-y-5">
        <div>
          <label className="ui-label" htmlFor="signin-email">Email or username</label>
          {/* Text, not type="email": the server accepts a username too (set in
              My profile), and an email field refuses anything without an @. */}
          <input
            id="signin-email"
            type="text"
            inputMode="email"
            autoCapitalize="none"
            spellCheck={false}
            className="ui-input h-11 w-full"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              setError('');
            }}
            autoComplete="username"
            autoFocus
            {...v.props('email')}
          />
          <FieldError error={v.error('email')} id={v.errorId('email')} />
        </div>

        {providers.length ? (
          <div className="space-y-2">
            {providers.map((p) => (
              <button key={p.id} type="button" className="ui-btn ui-btn-secondary ui-btn-lg w-full" onClick={() => continueWith(p)}>
                Continue with {p.name}
              </button>
            ))}
            <p className="ui-caption text-center">Your company signs in through {providers[0].name}. A password still works below.</p>
          </div>
        ) : null}

        <div>
          <label className="ui-label" htmlFor="signin-password">Password</label>
          <PasswordInput
            id="signin-password"
            className="ui-input h-11 w-full"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            {...v.props('password')}
          />
          <FieldError error={v.error('password')} id={v.errorId('password')} />
          {/* Under the field, where the eye lands after a wrong password (owner, 10 Nov 2026). */}
          {onForgot ? (
            <div className="mt-2 flex justify-end">
              <button type="button" className="ui-link text-sm" onClick={onForgot}>
                Forgot password?
              </button>
            </div>
          ) : null}
        </div>

        <FieldErrorAnnounce errors={v.errors} />
        {error ? (
          <p role="alert" className="text-sm" style={{ color: 'rgb(var(--neg))' }}>{error}</p>
        ) : null}
        {resend ? (
          resend.sent ? (
            <p role="status" className="text-sm">We sent a new link to {email.trim()}. Open it, then sign in again.</p>
          ) : (
            <button type="button" className="ui-btn ui-btn-secondary w-full" disabled={busy} onClick={sendLink}>
              Send the link again
            </button>
          )
        ) : null}

        <button type="submit" className="ui-btn ui-btn-brand ui-btn-lg w-full" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'} <ArrowRight size={16} aria-hidden="true" />
        </button>
      </form>
    </AuthLayout>
  );
}
