import React, { useState } from 'react';
import { ArrowRight } from '@ui/components/ui/lineIcons';
import { FieldError, FieldErrorAnnounce } from '@ui/components/ui/Primitives';
import { useFieldErrors } from '@ui/components/ui/useFieldErrors';

import AuthLayout from './AuthLayout';
import { forgotPassword } from '../platform/auth';

/**
 * Asks for a reset link.
 *
 * The answer is the same whether or not the address has an account: telling a
 * stranger "no such user" tells them which addresses are registered. The server
 * already replies generically; this screen does not undo that.
 */
export default function ForgotPassword({ onHome, onSignIn, app }) {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const fields = useFieldErrors('forgot');

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    fields.reset();
    fields.require('email', email, 'Enter the email you signed up with.');
    fields.check('email', !e.currentTarget.elements.namedItem('email').validity.typeMismatch, 'Enter a valid email address.');
    if (fields.failed()) return;
    setBusy(true);
    try {
      if (app === 'accounting') await forgotPassword(email.trim(), app);
      else await forgotPassword(email.trim());
      setSent(true);
    } catch (err) {
      setError(String(err?.message || 'Could not send the link. Try again in a minute.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout scene="forgot"
      title="Reset your password"
      subtitle={sent ? 'Check your inbox.' : 'We will email you a link to choose a new one.'}
      onHome={onHome}
      footer={
        <span className="ui-muted">
          Remembered it?{' '}
          <button type="button" className="ui-link font-medium" onClick={onSignIn}>
            Sign in
          </button>
        </span>
      }
    >
      {sent ? (
        <div className="space-y-3 text-sm" role="status">
          <p>
            If <strong>{email.trim()}</strong> has a CLOR account, a reset link is on its way. It works once and
            expires in 30 minutes.
          </p>
          <p className="ui-muted">Nothing arrived after a few minutes? Check spam, or send it again.</p>
          <button type="button" className="ui-link font-medium" onClick={() => setSent(false)}>
            Send it again
          </button>
        </div>
      ) : (
        <form onSubmit={submit} noValidate className="space-y-5">
          <div>
            <label className="ui-label" htmlFor="forgot-email">Email address</label>
            <input
              id="forgot-email"
              name="email"
              type="email"
              className="ui-input h-11 w-full"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                setError('');
              }}
              autoComplete="username"
              autoFocus
              {...fields.props('email')}
            />
            <FieldError error={fields.error('email')} id={fields.errorId('email')} />
          </div>
          {error ? <p role="alert" className="text-sm" style={{ color: 'rgb(var(--neg))' }}>{error}</p> : null}
          <FieldErrorAnnounce errors={fields.errors} />
          <button type="submit" className="ui-btn ui-btn-brand ui-btn-lg w-full" disabled={busy}>
            {busy ? 'Sending…' : 'Email me a reset link'} <ArrowRight size={16} aria-hidden="true" />
          </button>
        </form>
      )}
    </AuthLayout>
  );
}
