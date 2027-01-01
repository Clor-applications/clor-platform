import React, { useState } from 'react';
import { ArrowRight } from '@ui/components/ui/lineIcons';

import { appIntent } from './appIntent';
import AuthLayout from './AuthLayout';
import { resetPassword } from '../platform/auth';
import PasswordInput from '@ui/components/ui/PasswordInput';
import { FieldError, FieldErrorAnnounce } from '@ui/components/ui/Primitives';
import { useFieldErrors } from '@ui/components/ui/useFieldErrors';

/**
 * Where the link in a reset email lands (`/?reset=<token>`).
 *
 * The token is single-use and expires in 30 minutes; a successful reset also
 * ends every session this person had, so they sign in fresh everywhere.
 */
export default function ResetPassword({ token, onDone }) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');

  const [unconfirmed, setUnconfirmed] = useState(false);
  const app = appIntent();
  const destination = app ? '?app=' + encodeURIComponent(app) : '';

  const rules = {
    password: () => (password.length >= 8 ? '' : 'Use at least 8 characters.'),
    confirm: () => (password === confirm ? '' : 'The two passwords do not match.'),
  };
  const v = useFieldErrors('reset', rules);
  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    v.reset();
    v.check('password', !rules.password(), rules.password());
    v.check('confirm', !rules.confirm(), rules.confirm());
    if (v.failed()) {
      setError('');
      return;
    }
    setBusy(true);
    setUnconfirmed(false);
    setError('');
    try {
      const result = await resetPassword({ token, password });
      // A proxy may return a sign-in page with HTTP 200 instead of the API reply.
      if (!result?.message) {
        setUnconfirmed(true);
        return;
      }
      setPassword('');
      setConfirm('');
      setDone(true);
    } catch (err) {
      // A dropped reply can follow a successful change. Never replay this write automatically.
      if (err?.network || err instanceof TypeError || err?.status >= 500) setUnconfirmed(true);
      else setError(String(err?.message || 'This link no longer works. Ask for a new one.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout scene="reset"
      title={done ? 'Password changed' : 'Choose a new password'}
      subtitle={done ? 'Sign in with your new password.' : 'This link works once and expires 30 minutes after it was sent.'}
      onHome={onDone}
    >
      {done ? (
        <button type="button" className="ui-btn ui-btn-brand ui-btn-lg w-full" onClick={onDone}>
          Go to sign in <ArrowRight size={16} aria-hidden="true" />
        </button>
      ) : (
        <form onSubmit={submit} className="space-y-5">
          <div>
            <label className="ui-label" htmlFor="reset-password">New password</label>
            <PasswordInput
              id="reset-password"
              strength
              className="ui-input h-11 w-full"
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                setError('');
              }}
              readOnly={busy}
              autoComplete="new-password"
              autoFocus
              {...v.props('password')}
            />
            <FieldError error={v.error('password')} id={v.errorId('password')} />
          </div>
          <div>
            <label className="ui-label" htmlFor="reset-confirm">Type it again</label>
            <PasswordInput
              id="reset-confirm"
              className="ui-input h-11 w-full"
              value={confirm}
              onChange={(e) => {
                setConfirm(e.target.value);
                setError('');
              }}
              readOnly={busy}
              autoComplete="new-password"
              {...v.props('confirm')}
            />
            <FieldError error={v.error('confirm')} id={v.errorId('confirm')} />
          </div>
          <FieldErrorAnnounce errors={v.errors} />
          {unconfirmed && (
            <div role="alert" className="space-y-2 text-sm">
              <p className="font-semibold">We couldn’t confirm the password change.</p>
              <p>Check your connection, then try signing in with the new password. If it doesn’t work, return here and save again.</p>
              <a className="ui-link font-medium" href={'/signin' + destination} target="_blank" rel="noopener noreferrer">
                Sign in (new tab)
              </a>
            </div>
          )}
          {error ? <p role="alert" className="text-sm" style={{ color: 'rgb(var(--neg))' }}>{error}</p> : null}
          <button type="submit" className="ui-btn ui-btn-brand ui-btn-lg w-full" disabled={busy}>
            {busy ? 'Saving…' : 'Save new password'} <ArrowRight size={16} aria-hidden="true" />
          </button>
          {(error || unconfirmed) && (
            <a className="ui-link block text-center text-sm" href={'/forgot-password' + destination} referrerPolicy="no-referrer">
              Request a new reset link
            </a>
          )}
        </form>
      )}
    </AuthLayout>
  );
}
