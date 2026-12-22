import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { api, clorSignInUrl, signInUrl } from './api';
import Gate from './Gate';
import { Loading, Notice } from './kit';

const NOTE = {
  'not-a-member': 'That account is not a member of the Console. Ask an owner to add you.',
  failed: 'You were not signed in. Try again.',
  'clor-off': 'Sign-in with CLOR is not set up for the Console.',
  'github-off': 'Sign-in with GitHub is not set up for the Console.',
};

/*
 * The ways in are whatever the Console has switched on (GET /auth/options):
 * an email address and password, a CLOR staff login, GitHub. None is built
 * in. The service decides whether enrolment or a phone code comes next.
 */
export default function SignIn({ onDone }) {
  /* Read once, then taken off the address: a note about one failed try must not sit there on every later visit. */
  const [note] = useState(() => {
    const key = new URLSearchParams(window.location.search).get('signin');
    return Object.hasOwn(NOTE, key) ? NOTE[key] : '';
  });
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.has('signin')) {
      url.searchParams.delete('signin');
      window.history.replaceState(window.history.state, '', url);
    }
  }, []);
  const [attempt, setAttempt] = useState(0);
  const [options, setOptions] = useState(null);
  const [mode, setMode] = useState('in');
  const [form, setForm] = useState({ email: '', password: '', code: '' });
  const [error, setError] = useState('');
  const [checkOnly, setCheckOnly] = useState(false);
  const [busy, setBusy] = useState(false);
  const [usePassword, setUsePassword] = useState(false);
  useEffect(() => {
    let live = true;
    api.signInOptions().then(value => {
      if (!live) return;
      if (['clor', 'password', 'github'].every(key => typeof value?.[key] === 'boolean')) setOptions(value);
      else setError('Could not load sign-in options. Check your connection and try again.');
    }, e => live && setError(e.message));
    return () => { live = false; };
  }, [attempt]);
  // Focus the newly mounted field before the user can move to another one.
  const focusAfterSwitch = useRef(null);
  useLayoutEffect(() => {
    if (!focusAfterSwitch.current) return;
    document.getElementById(focusAfterSwitch.current)?.focus();
    focusAfterSwitch.current = null;
  });
  const switchMode = next => {
    focusAfterSwitch.current = !form.email ? 'si-email' : next === 'setup' ? 'si-code' : 'si-password';
    setMode(next);
    setUsePassword(true);
    setForm(prev => ({ email: prev.email, password: '', code: '' }));
    setError('');
  };
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const uncertain = () => {
    setForm(prev => ({ email: prev.email, password: '', code: '' }));
    setCheckOnly(true);
    setBusy(false);
  };
  const check = async () => {
    if (busy) return;
    setBusy(true);
    try {
      if (await onDone(form.email) === false) {
        setCheckOnly(false);
        setBusy(false);
        switchMode('in');
        setError(mode === 'setup'
          ? 'Sign-in did not open. Try your new password. If it does not work, ask a Console owner for a fresh setup code.'
          : 'We could not confirm your sign-in. Check that this browser allows cookies for Console. Try again or ask a Console owner for help.');
      }
    } catch {
      uncertain();
    }
  };
  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    if (mode === 'setup' && form.code.replace(/[\s-]/g, '').length < 16) {
      setError('Enter the long setup code from your Console owner here. The six digits from your phone come later.');
      document.getElementById('si-code')?.focus();
      return;
    }
    setBusy(true);
    setError('');
    try {
      const result = mode === 'in' ? await api.passwordSignIn(form.email, form.password) : await api.passwordSetup(form.email, form.code, form.password);
      if (result?.ok !== true) return uncertain();
      await check();
    } catch (err) {
      if (err.status === 0 || err.status >= 500) return uncertain();
      setError(err.message);
      setBusy(false);
    }
  };
  if (checkOnly) return (
    <Gate title="Check your sign-in">
      <div className="con-signin-check">
        <Notice tone="bad">{mode === 'setup' ? 'Your new password may already be saved. Keep the setup code private.' : 'We could not confirm your sign-in.'}</Notice>
        <p>Choose Check sign-in to see whether Console opened with your email. This will not send your password or setup code again. If the check keeps failing, stop and ask a Console owner for help.</p>
        <button type="button" autoFocus className="ui-btn ui-btn-brand ui-btn-lg w-full" disabled={busy} onClick={check}>{busy ? 'Checking…' : 'Check sign-in'}</button>
        <button type="button" className="ui-link" disabled={busy} onClick={() => { setCheckOnly(false); switchMode('in'); }}>Back to password sign-in</button>
      </div>
    </Gate>
  );
  const none = options && !options.password && !options.clor && !options.github;

  const clorFirst = Boolean(options?.clor);
  /* One primary action on the page: with the CLOR login on, the password form waits behind a link. */
  const formShown = Boolean(options?.password) && (!clorFirst || usePassword);

  return (
    <Gate title="Sign in to the Console" subtitle="For CLOR staff. Use your own account to check service problems and follow updates.">
      <div className="space-y-5">
        {note ? <Notice>{note}</Notice> : null}
        {!options && !error ? <Loading /> : null}
        {!options && error && <button type="button" className="ui-btn ui-btn-secondary w-full" onClick={() => { setError(''); setAttempt(n => n + 1); }}>Reload sign-in options</button>}
        {none ? <Notice>No sign-in option is available. Ask a Console owner to enable one for you.</Notice> : null}
        {/* The CLOR login is the everyday way in, the same account as Ops, so it leads when it is on. */}
        {clorFirst ? <a className="ui-btn ui-btn-brand ui-btn-lg w-full" href={clorSignInUrl}>Sign in with CLOR</a> : null}
        {clorFirst && options.password && !formShown ? (
          <div className="con-access-options">
            <button type="button" className="ui-link font-medium" onClick={() => switchMode('setup')}>I have a setup code</button>
            <button type="button" className="ui-link font-medium" onClick={() => switchMode('in')}>Use a Console password instead</button>
          </div>
        ) : null}
        {formShown ? (
          <form onSubmit={submit} className="space-y-5">
            <div className="space-y-2">
              <label className="ui-label" htmlFor="si-email">Email address</label>
              <input id="si-email" className="ui-input h-11 w-full" type="email" disabled={busy} autoComplete="username" required spellCheck={false} autoCapitalize="none" value={form.email} onChange={set('email')} />
            </div>
            {mode === 'setup' ? (
              <div className="space-y-2">
                <label className="ui-label" htmlFor="si-code">Setup code</label>
                <input id="si-code" disabled={busy} type="password" maxLength={100} className="ui-input h-11 w-full" autoComplete="off" required spellCheck={false} value={form.code} onChange={set('code')} aria-describedby="si-code-help" />
                <p id="si-code-help" className="ui-caption">Use the long one-time code your Console owner sent you. You’ll need your phone after this step.</p>
              </div>
            ) : null}
            <div className="space-y-2">
              <label className="ui-label" htmlFor="si-password">{mode === 'setup' ? 'New password' : 'Password'}</label>
              <input id="si-password" disabled={busy} className="ui-input h-11 w-full" type="password" autoComplete={mode === 'setup' ? 'new-password' : 'current-password'} required minLength={mode === 'setup' ? 12 : 1} value={form.password} onChange={set('password')} aria-describedby={mode === 'setup' ? 'si-password-help' : undefined} />
              {mode === 'setup' ? <p id="si-password-help" className="ui-caption">12 characters or more.</p> : null}
            </div>
            {error ? <Notice tone="bad">{error}</Notice> : null}
            {error && mode === 'in' ? <p className="ui-caption">First time here? Choose “I have a setup code” if you received one. Otherwise ask a Console owner for help.</p> : null}
            <button type="submit" className="ui-btn ui-btn-brand ui-btn-lg w-full" disabled={busy}>{busy ? 'Signing in…' : mode === 'setup' ? 'Set password and sign in' : 'Sign in'}</button>
            <p className="text-sm text-center">
              <button type="button" className="ui-link font-medium" disabled={busy} onClick={() => switchMode(mode === 'in' ? 'setup' : 'in')}>
                {mode === 'in' ? 'I have a setup code' : 'I already have a password'}
              </button>
            </p>
          </form>
        ) : error && !options ? <Notice tone="bad">{error}</Notice> : null}
        {options?.github ? <a className={`ui-btn ${!options.password && !clorFirst ? 'ui-btn-brand ui-btn-lg' : 'ui-btn-secondary'} w-full`} href={signInUrl}>Sign in with GitHub</a> : null}
        {options && !none && <details className="con-access-help">
          <summary>Which sign-in should I use?</summary>
          {options.clor && <p><b>CLOR</b> uses the same staff account you use for Ops. A Console owner must first give that account access.</p>}
          {options.password && <p><b>Console password</b> uses the email on your invitation. For a first visit or password reset, choose “I have a setup code”. Ask an owner for a fresh code if yours has expired or you forgot your password.</p>}
          {options.github && <p><b>GitHub</b> works with the GitHub account your Console owner added or you linked earlier.</p>}
          <p>Unsure which account has access? Ask a Console owner to check your entry in Members before trying again.</p>
        </details>}
        <p className="ui-caption text-center">Keep sign-in codes private. If you lose your phone, ask a Console owner to help you regain access.</p>
      </div>
    </Gate>
  );
}
