import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { api } from './api';

// The same six-digit check appears at setup, sign-in and before a staff change.
// Only a still-open prompt can continue to the action after the check returns.
export default function CodePrompt({ enrol = false, onAccepted, onCancel, onSignOut, children }) {
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [checkOnly, setCheckOnly] = useState(false);
  const [retryAt, setRetryAt] = useState(0);
  const [reload, setReload] = useState(false);
  const input = useRef(null);
  const active = useRef(false);
  const id = onCancel ? 'con-code' : enrol ? 'con-enrol-code' : 'con-signin-code';
  const allowed = !busy && !retryAt && !reload;
  const ready = allowed && /^\d{6}$/.test(value);

  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  useEffect(() => {
    if (!retryAt) return;
    const timer = setTimeout(() => {
      setRetryAt(0);
      setError('');
      input.current?.focus();
    }, Math.max(0, retryAt - Date.now()));
    return () => clearTimeout(timer);
  }, [retryAt]);

  const change = e => {
    const next = e.target.value.replace(/[\s-]/g, '');
    if (!/^\d{0,6}$/.test(next)) {
      setValue('');
      setError('Enter only the six digits shown under CLOR Console in your phone app.');
      return;
    }
    setValue(next);
    setError('');
  };
  const uncertain = () => {
    setValue('');
    setBusy(false);
    setCheckOnly(true);
    setError('');
  };
  const check = async () => {
    setBusy(true);
    try {
      if (await onAccepted() === false && active.current) {
        setValue('');
        setCheckOnly(false);
        setBusy(false);
        setError('Your account still needs this step. Wait for a new code in your phone app and enter it here.');
        requestAnimationFrame(() => input.current?.focus());
      }
    } catch {
      if (active.current) uncertain();
    }
  };
  const submit = async e => {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    setError('');
    try {
      const result = enrol ? await api.enableAuthenticator(value) : await api.stepUp(value);
      if (!active.current) return;
      if (!onCancel) {
        if (!result) return uncertain();
        return check();
      }
      if (!result) throw new Error('Could not confirm the code. Reload the Console to check your sign-in.');
      await onAccepted();
    } catch (err) {
      if (!active.current) return;
      setValue('');
      setBusy(false);
      if (!onCancel && (err.status === 0 || err.status >= 500)) return uncertain();
      if (err.code === 'CODE_WAIT' && err.retryAfter > 0) {
        const until = Date.now() + err.retryAfter * 1000;
        setRetryAt(until);
        const time = new Date(until).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' });
        setError(`Too many tries. Wait until ${time} on this device, then enter a fresh code.`);
      } else if (err.code === 'SIGN_IN' || err.code === 'ENROL' || err.code === 'NOT_A_MEMBER' || (enrol && err.status === 409)) {
        setReload(true);
        setError('Your sign-in changed. Reload the Console to see which step is needed.');
      } else {
        setError(err.message || 'Could not check the code. Check your connection and try again.');
        input.current?.focus();
      }
    }
  };

  if (checkOnly) return (
    <div className="con-signin-check">
      <p role="alert" className="con-error">We could not confirm your sign-in.</p>
      <p>Reconnect and check your account. This will not send another code. If the check keeps failing, ask a Console owner for help.</p>
      <button type="button" autoFocus className="ui-btn ui-btn-brand ui-btn-lg w-full" disabled={busy} onClick={check}>{busy ? 'Checking…' : 'Check sign-in'}</button>
      {onSignOut && <button type="button" className="ui-link" disabled={busy} onClick={onSignOut}>Sign out</button>}
    </div>
  );

  return (
    <form className={onCancel ? 'con-form' : 'space-y-4'} onSubmit={submit}>
      {children}
      <div className="space-y-2">
        <label className="ui-label" htmlFor={id}>{enrol ? 'Enter the six-digit code it shows' : 'Six-digit code'}</label>
        <input ref={input} id={id} className="ui-input h-11 w-full con-code" inputMode="numeric" autoComplete="one-time-code"
          pattern="[0-9]{6}" required autoFocus={!enrol} readOnly={!allowed} value={value} onChange={change}
          aria-invalid={error && !retryAt && !reload ? 'true' : undefined}
          aria-describedby={error ? id + '-error' : id + '-hint'} />
        <p id={id + '-hint'} className="ui-caption">Use the latest code for CLOR Console. Each code works once.</p>
        {error && <p id={id + '-error'} className="con-error" role="alert">{error}</p>}
      </div>
      <div className={onCancel ? 'con-dialog-foot' : ''}>
        {onCancel && <button type="button" className="ui-btn ui-btn-secondary" onClick={onCancel}>Cancel</button>}
        {reload ? <button type="button" className="ui-btn ui-btn-secondary" onClick={() => window.location.reload()}>Reload Console</button>
          : <button type="submit" disabled={!ready} className={onCancel ? 'ui-btn con-btn-primary' : 'ui-btn ui-btn-brand ui-btn-lg w-full'}>
            {busy ? 'Checking…' : enrol ? 'Finish' : 'Continue'}
          </button>}
      </div>
      <details className="con-access-help">
        <summary>Need help finding your code?</summary>
        <p>Open the app you used to add CLOR Console. Look for your own account. If a code just changed, use the new one. Check that your phone sets its time automatically.</p>
        <p>If you lost your phone, contact a Console owner through your usual staff channel. Ask them to check your identity and reset your authenticator in Members. Keep your codes and setup key private.</p>
      </details>
      {onSignOut && <p className="text-center"><button type="button" className="ui-link" disabled={busy} onClick={onSignOut}>Sign out</button></p>}
    </form>
  );
}
