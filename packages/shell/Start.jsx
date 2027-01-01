import { setAccessToken } from '@platform/accessToken';
import React, { useEffect, useMemo, useState } from 'react';
import { ArrowRight } from '@ui/components/ui/lineIcons';
import { GST_STATE_BY_CODE, getGstStateFromGstin } from '@ui/utils/gst';
import { isValidGstin } from '@ui/utils/gstin';

import { signupConfirm, signupOptions, signupPending, signupStart } from '@platform/auth';
import AccountTypeField from './AccountTypeField';
import AuthLayout from './AuthLayout';
import GatePage from './GatePage';
import { Clock } from '@ui/components/ui/lineIcons';
import { legalHref } from './legal/useLegalRoute';
import { clearAppIntent, landingAfterSetup } from './appIntent';
import { hostForApp } from '../platform/appHosts';
import { readStartLinkOnce } from './startLink';
import { FieldError, FieldErrorAnnounce, Button } from '@ui/components/ui/Primitives';
import { useFieldErrors } from '@ui/components/ui/useFieldErrors';
import { SelectField } from '@ui/components/ui/SelectField';

/**
 * Start a free trial from clor.in's pricing page (roadmap item 7), at
 * app.clor.in/start?app=<key>.
 *
 * Four screens in one room (AuthLayout, the sign-in frame):
 *  - email: the address, and the link is sent. No card, no password yet.
 *  - sent: check your mail, with a way to send it again.
 *  - setup: the link from the mail lands here (/start?t=<token>). The email
 *    is confirmed by the click, so the page asks only what the account needs:
 *    who, the company's name and, if registered, its GSTIN, a password to sign in with from then on, which
 *    apps first, and the state when Books is among them (GST's place of
 *    supply). Then "Open CLOR" makes the account
 *    (server: routes/signup.ts, the same account-making code the operator
 *    console uses) and opens it, signed in.
 *  - ended: the link ran out or was used.
 *
 * People includes Attendance: ticking People ticks Attendance and says so.
 * What may be started, and for how many days, comes from the server (the
 * published price book), not from here.
 */

const GST_STATES = [...new Set(Object.values(GST_STATE_BY_CODE))].filter((s) => !/\(Old\)/.test(s)).sort((a, b) => a.localeCompare(b));
const SITE_ORDER = ['accounting', 'people', 'attendance', 'payroll'];
/* Fallback names until the server answers; the server's names win. */
const NAMES = { accounting: 'Books', people: 'People', attendance: 'Attendance', payroll: 'Payroll' };
const WHAT = {
  accounting: 'GST invoices, bills, stock and the books.',
  people: 'Staff records, leave, documents, joining and leaving. Includes Attendance.',
  attendance: 'Punches, shifts, leave and the month’s payable days.',
  payroll: 'Salaries with PF, ESI, PT and TDS, and payslips.',
};
function demoFor(url, app) {
  const slug = app === 'accounting' ? 'books' : app;
  return slug ? `${url}?app=${encodeURIComponent(slug)}` : url;
}
const onDay = (d) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'long' });

const Err = ({ children }) => (children ? <p role="alert" className="text-sm" style={{ color: 'rgb(var(--neg))' }}>{children}</p> : null);

/* One exchange per token, however many times the effect runs (React's strict mode runs it twice). */
const pendings = new Map();
const pendingOnce = (token) => {
  if (!pendings.has(token)) {
    pendings.set(token, signupPending(token).catch(error => {
      pendings.delete(token);
      throw error;
    }));
  }
  return pendings.get(token);
};

/**
 * `signedIn`: `{ name }` when somebody is signed in to a real company in this
 * browser; confirming signs them out of it first, and the page says so.
 */
export default function Start({ onHome, onSignIn, demoUrl = 'https://clor.in/demo', signedIn = null, signOut = null }) {
  const [link] = useState(readStartLinkOnce);
  const [step, setStep] = useState(link.token ? 'setup' : 'email');
  const [options, setOptions] = useState(null);
  const [email, setEmail] = useState('');
  const [sentTo, setSentTo] = useState('');
  const [pending, setPending] = useState(null);

  const [firstApp, setFirstApp] = useState(link.app);
  const plan = firstApp === link.app ? link.plan : '';
  const [retry, setRetry] = useState(0);
  const [failed, setFailed] = useState(false);
  const [hours, setHours] = useState(null);
  const again = () => { setFailed(false); setRetry(n => n + 1); };

  useEffect(() => {
    if (step !== 'email' && step !== 'setup') return undefined;
    let live = true;
    const request = step === 'setup' ? pendingOnce(link.token) : signupOptions(firstApp || undefined, plan || undefined);
    request.then(result => {
      if (!live) return;
      if (step === 'setup') setPending(result);
      else setOptions({ ...result, requested: firstApp });
    }).catch(error => {
      if (!live) return;
      if (step === 'setup' && (error?.code === 'LINK_ENDED' || error?.status === 410)) setStep('ended');
      else setFailed(true);
    });
    return () => { live = false; };
  }, [firstApp, plan, link.token, step, retry]);

  const ready = !failed && options?.requested === firstApp;
  const days = pending?.trialDays ?? (ready ? options.trialDays : null);
  const apps = useMemo(() => {
    const list = pending?.apps || options?.apps || SITE_ORDER.map((code) => ({ code, name: NAMES[code] }));
    return [...list].sort((a, b) => SITE_ORDER.indexOf(a.code) - SITE_ORDER.indexOf(b.code));
  }, [pending, options]);
  const appName = (code) => apps.find((a) => a.code === code)?.name || NAMES[code] || code;

  if (step === 'ended') {
    return (
      /* On the gate frame like every other stop (DESIGN.md: every gate page on GatePage). */
      <GatePage icon={Clock} title="This link has ended" subtitle="This link has expired or was already used. Start again to get a new one.">
        <button type="button" className="ui-btn ui-btn-brand ui-btn-lg w-full" onClick={() => setStep('email')}>
          Start again <ArrowRight size={16} aria-hidden="true" />
        </button>
      </GatePage>
    );
  }

  if (failed) {
    return (
      <AuthLayout scene="start" title={step === 'setup' ? 'We couldn’t check your link' : 'We couldn’t load trial options'} subtitle="Check your connection and try again." onHome={onHome}>
        <button type="button" className="ui-btn ui-btn-brand ui-btn-lg w-full" onClick={again}>Try again</button>
      </AuthLayout>
    );
  }

  if (step === 'email' && !options) {
    return <AuthLayout scene="start" title="Checking trial options…" onHome={onHome}><p role="status">Loading products and trial length.</p></AuthLayout>;
  }

  if (step === 'setup' && !pending) {
    return (
      <AuthLayout scene="start" title="Opening your link…" subtitle="One moment." onHome={onHome}>
        <p className="ui-muted text-sm">Checking the link from your email.</p>
      </AuthLayout>
    );
  }

  if (step === 'setup') {
    return (
      <SetupStep
        demoUrl={demoUrl}
        link={link}
        pending={pending}
        apps={apps}
        appName={appName}
        days={days}
        signedIn={signedIn}
        signOut={signOut}
        onHome={onHome}
        onEnded={() => setStep('ended')}
      />
    );
  }

  if (step === 'sent') {
    return (
      <AuthLayout
      scene="start"
        title="Check your email"
        subtitle={`We sent a link to ${sentTo}. Follow the instructions in the email.${hours ? ` A new setup link works for ${hours} hours.` : ''}`}
        onHome={onHome}
        footer={
          <span className="ui-muted">
            Wrong address?{' '}
            <button type="button" className="ui-link font-medium" onClick={() => setStep('email')}>
              Use another
            </button>
          </span>
        }
      >
        <ResendLine email={sentTo} app={firstApp} plan={plan} setHours={setHours} />
      </AuthLayout>
    );
  }

  return (
    <EmailStep
      demo={demoFor(demoUrl, firstApp)}
      email={email}
      setEmail={setEmail}
      firstApp={firstApp}
      appName={appName}
      plan={plan}
      apps={apps}
      ready={ready}
      setFirstApp={setFirstApp}
      days={days}
      onHome={onHome}
      onSignIn={onSignIn}
      signedInPayroll={firstApp === 'payroll' ? signedIn : null}
      onSent={(to, linkHours) => {
        setHours(linkHours ?? options.linkHours);
        setSentTo(to);
        setStep('sent');
      }}
    />
  );
}

function EmailStep({ demo, email, setEmail, firstApp, setFirstApp, apps, ready, appName, plan, days, onHome, onSignIn, onSent, signedInPayroll }) {
  const unavailable = !apps.length || (firstApp && !apps.some(a => a.code === firstApp)) || days === 0;
  const [website, setWebsite] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const v = useFieldErrors('start', { email: () => (email.trim() ? '' : 'Enter your email.') });
  const submit = async (e) => {
    e.preventDefault();
    if (!ready || unavailable || busy) return;
    const to = email.trim().toLowerCase();
    v.reset();
    v.require('email', to, 'Enter your email.');
    if (v.failed()) return setError('');
    setBusy(true);
    setError('');
    try {
      const result = await signupStart({ email: to, app: firstApp || undefined, plan: plan || undefined, website: website || undefined });
      onSent(to, result?.linkHours);
    } catch (err) {
      setError(String(err?.message || 'Could not send the link. Try again in a minute.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <AuthLayout
      scene="start"
      title={firstApp ? `Sign up for ${appName(firstApp)}` : 'Sign up for CLOR'}
      subtitle={!ready ? 'Checking trial length…' : unavailable ? 'Choose another product or request a guided demo.' : `${days} days free, no card. Verify your email, then set up your own company.`}
      onHome={onHome}
      footer={
        <span className="ui-muted">
          {signedInPayroll ? `You’re signed in as ${signedInPayroll.name}. ` : 'Already have an account? '}
          <button type="button" className="ui-link font-medium" onClick={() => onSignIn(firstApp)}>
            {signedInPayroll ? 'Continue to Payroll' : 'Sign in'}
          </button>
        </span>
      }
    >
      <form onSubmit={submit} className="space-y-5">
        <div>
          <label className="ui-label" htmlFor="start-app">Product to try first</label>
          <SelectField id="start-app" className="ui-select h-11 w-full" disabled={busy} value={firstApp} onChange={e => { setFirstApp(e.target.value); setError(''); }}>
            <option value="">Choose during setup</option>
            {firstApp && !apps.some(a => a.code === firstApp) && <option value={firstApp} disabled>{appName(firstApp)} (demo only)</option>}
            {apps.map(a => <option key={a.code} value={a.code}>{a.name}</option>)}
          </SelectField>
          <p className="ui-caption mt-1" role="status">{ready && unavailable ? 'A free trial is unavailable for this selection.' : firstApp === 'people' ? 'Includes Attendance. You can add more products during setup.' : 'You can choose more products during setup.'}</p>
        </div>
        <div>
          <label className="ui-label" htmlFor="start-email">Work email</label>
          <input
            id="start-email"
            type="email"
            className="ui-input h-11 w-full"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              setError('');
            }}
            autoComplete="email"
            autoFocus
            {...v.props('email')}
          />
          <FieldError error={v.error('email')} id={v.errorId('email')} />
        </div>
        {/* A field people never see; a bot fills it and the server thanks it and keeps nothing. */}
        <div className="sr-only" aria-hidden="true">
          <label htmlFor="start-website">Website</label>
          <input id="start-website" className="ui-input" tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} />
        </div>
        <FieldErrorAnnounce errors={v.errors} />
        <Err>{error}</Err>
        <p className="ui-caption">
          By signing up you agree to the <a className="ui-link" href={legalHref('terms')} target="_blank" rel="noopener">terms of service</a> and confirm you have read the{' '}
          <a className="ui-link" href={legalHref('privacy')} target="_blank" rel="noopener">privacy notice</a>.
        </p>
        <button type="submit" className="ui-btn ui-btn-brand ui-btn-lg w-full" disabled={busy || !ready || unavailable}>
          {busy ? 'Sending…' : 'Send me the link'} <ArrowRight size={16} aria-hidden="true" />
        </button>
      </form>
      <p className="ui-caption text-center mt-5">Prefer a walkthrough? <a href={demo} className="ui-link font-medium" target="_blank" rel="noopener noreferrer">Request a guided demo</a></p>
    </AuthLayout>
  );
}

function ResendLine({ email, app, plan, setHours }) {
  const [state, setState] = useState('');
  const again = async () => {
    setState('busy');
    try {
      const result = await signupStart({ email, app: app || undefined, plan: plan || undefined });
      if (result?.linkHours) setHours(result.linkHours);
      setState('sent');
    } catch (err) {
      setState(String(err?.message || 'Could not send it again. Try again in a minute.'));
    }
  };
  return (
    <div className="space-y-3">
      <p className="text-sm ui-muted">Nothing after a few minutes? Look in spam, or we can send it again.</p>
      <Button variant="secondary" className="w-full" loading={state === 'busy'} disabled={state === 'sent'} onClick={again}>
        {state === 'sent' ? 'Sent again' : 'Send it again'}
      </Button>
      {state && state !== 'busy' && state !== 'sent' ? <Err>{state}</Err> : null}
    </div>
  );
}

function SetupStep({ demoUrl, link, pending, apps, appName, days: initialDays, signedIn, signOut, onHome, onEnded }) {
  const [form, setForm] = useState({ accountType: 'COMPANY', ownerName: '', companyName: '', gstin: '', password: '', state: '' });
  /* The app the pricing button named (kept with the link) is ticked first. */
  const [chosen, setChosen] = useState(() => new Set([pending.app || link.app].filter(Boolean)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  /* When the page opened: the trial's end is counted from it, not from each render. */
  const [now] = useState(() => Date.now());

  const has = (code) => chosen.has(code) || (code === 'attendance' && chosen.has('people'));
  const toggle = (code) =>
    setChosen((s) => {
      const n = new Set(s);
      if (n.has(code)) n.delete(code);
      else n.add(code);
      return n;
    });
  const set = (patch) => {
    setForm((f) => {
      const next = { ...f, ...patch };
      /* A GSTIN begins with its state's code, so typing one answers the state too. */
      if (patch.gstin !== undefined) {
        const derived = getGstStateFromGstin(patch.gstin);
        if (derived && GST_STATES.includes(derived)) next.state = derived;
      }
      return next;
    });
    setError('');
  };
  const withBooks = has('accounting');
  const gstin = form.gstin.trim();
  const fromGstin = gstin ? getGstStateFromGstin(gstin) : '';
  const askState = withBooks || Boolean(gstin);
  const picked = apps.map((a) => a.code).filter((code) => chosen.has(code));
  const days = picked.length ? pending.daysBySelection?.[[...picked].sort().join(',')] ?? initialDays : null;
  // The verified link remembers the entry product even in a new browser.
  const landing = landingAfterSetup(picked, pending.app || link.app);

  /* Each rule's words go under its own field; the line above the button is for the server's answer. */
  const rules = {
    ownerName: () => (form.ownerName.trim().length >= 2 ? '' : 'Tell us your name.'),
    companyName: () => (form.companyName.trim().length >= 2 ? '' : 'Give your company a name.'),
    password: () => (form.password.length >= 8 ? '' : 'Choose a password of at least 8 characters.'),
    apps: () => (picked.length ? '' : 'Tick at least one product.'),
    gstin: () => (!gstin || isValidGstin(gstin) ? '' : 'Check the GSTIN: it has 15 characters, like 29ABCDE1234F1ZW. Leave it blank if you are not registered yet.'),
    state: () => {
      if (withBooks && !form.state) return 'Choose the state of your head office. It decides CGST and SGST or IGST on every invoice.';
      if (gstin && !form.state) return 'Choose the state the GSTIN is registered in.';
      if (gstin && fromGstin && form.state !== fromGstin) return `This GSTIN is registered in ${fromGstin}, not ${form.state}. Check the GSTIN or the state.`;
      return '';
    },
  };
  const v = useFieldErrors('start-setup', rules);
  const submit = async (e) => {
    e.preventDefault();
    if (days === 0 || busy) return;
    v.reset();
    for (const [field, rule] of Object.entries(rules)) {
      const message = rule();
      v.check(field, !message, message);
    }
    if (v.failed()) return setError('');
    setBusy(true);
    setError('');
    try {
      /* Signed out of the other company first, so the sign-out cannot end the new session. */
      if (signedIn && signOut) await signOut();
      const r = await signupConfirm({ token: link.token, accountType: form.accountType, ownerName: form.ownerName.trim(), companyName: form.companyName.trim(), apps: picked, state: askState ? form.state : undefined, gstin: gstin || undefined, password: form.password });
      try {
        setAccessToken(r.token);
        for (const store of [localStorage, sessionStorage]) for (const key of Object.keys(store)) if (key.startsWith('clor.sel.')) store.removeItem(key);
      } catch {
        /* storage unavailable: the reload below still has the refresh cookie */
      }
      clearAppIntent();
      // Finish on this origin first so the platform can enforce any required authenticator setup.
      // The product host then restores the new session through the API's HttpOnly cookie.
      const destination = Array.isArray(r.apps)
        ? landingAfterSetup(r.apps, landing) || 'admin' : landing;
      const target = hostForApp(destination);
      const search = new URLSearchParams({ app: destination });
      if (destination === 'people' && (pending.app || link.app) === 'attendance' && chosen.has('attendance')) {
        search.set('open', 'attendance');
      }
      if (target && target !== window.location.hostname) search.set('signup', 'complete');
      window.location.replace(`/?${search}`);
    } catch (err) {
      if (err?.code === 'LINK_ENDED' || err?.status === 410) return onEnded();
      setError(String(err?.message || 'Could not make the account. Try again.'));
      setBusy(false);
    }
  };

  return (
    <AuthLayout
      scene="start"
      title="Set up your company"
      subtitle={`${pending.email} is confirmed.${days ? ` Your trial runs ${days} days, no card.` : ''}`}
      wide
      onHome={onHome}
    >
      <form onSubmit={submit} className="space-y-5">
        {signedIn ? <p className="ui-caption">You’re signed in as {signedIn.name}. Opening the trial signs you out of that company here.</p> : null}
        <AccountTypeField value={form.accountType} disabled={busy} onChange={accountType => set({ accountType })} />
        <div className="grid gap-5 sm:grid-cols-2">
          <div>
            <label className="ui-label" htmlFor="start-name">Your name</label>
            <input id="start-name" className="ui-input h-11 w-full" value={form.ownerName} onChange={(e) => set({ ownerName: e.target.value })} autoComplete="name" autoFocus {...v.props('ownerName')} />
            <FieldError error={v.error('ownerName')} id={v.errorId('ownerName')} />
          </div>
          <div>
            <label className="ui-label" htmlFor="start-company">Company name</label>
            <input id="start-company" className="ui-input h-11 w-full" value={form.companyName} onChange={(e) => set({ companyName: e.target.value })} autoComplete="organization" {...v.props('companyName')} />
            <FieldError error={v.error('companyName')} id={v.errorId('companyName')} />
          </div>
        </div>

        <div className="grid gap-5 sm:grid-cols-2">
          <div>
            <label className="ui-label" htmlFor="start-gstin">
              GSTIN <span className="ui-caption">· optional</span>
            </label>
            <input id="start-gstin" className="ui-input h-11 w-full ui-mono" value={form.gstin} onChange={(e) => set({ gstin: e.target.value.toUpperCase() })} autoComplete="off" spellCheck={false} maxLength={15} placeholder="29ABCDE1234F1ZW" {...v.props('gstin')} aria-describedby={[v.error('gstin') ? v.errorId('gstin') : '', 'start-gstin-hint'].filter(Boolean).join(' ')} />
            <FieldError error={v.error('gstin')} id={v.errorId('gstin')} />
            <p id="start-gstin-hint" className="ui-caption mt-1">Leave it blank if you are not registered yet. You can add it later.</p>
          </div>
          {askState ? (
            <div>
              <label className="ui-label" htmlFor="start-state">State of your head office</label>
              <SelectField id="start-state" className="ui-select h-11 w-full" value={form.state} onChange={(e) => set({ state: e.target.value })} {...v.props('state')} aria-describedby={[v.error('state') ? v.errorId('state') : '', 'start-state-hint'].filter(Boolean).join(' ')}>
                <option value="">Choose a state</option>
                {GST_STATES.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </SelectField>
              <FieldError error={v.error('state')} id={v.errorId('state')} />
              <p id="start-state-hint" className="ui-caption mt-1">
                {fromGstin && form.state === fromGstin ? 'Taken from the GSTIN.' : 'For GST: it decides CGST and SGST or IGST on every invoice.'}
              </p>
            </div>
          ) : null}
        </div>

        <div>
          {/* The address the password belongs to, for a password manager; not shown. */}
          <div className="sr-only" aria-hidden="true">
            <input type="email" className="ui-input" tabIndex={-1} autoComplete="username" value={pending.email} readOnly />
          </div>
          <label className="ui-label" htmlFor="start-password">Choose a password</label>
          <input id="start-password" type="password" className="ui-input h-11 w-full" value={form.password} onChange={(e) => set({ password: e.target.value })} autoComplete="new-password" {...v.props('password')} aria-describedby={[v.error('password') ? v.errorId('password') : '', 'start-password-hint'].filter(Boolean).join(' ')} />
          <FieldError error={v.error('password')} id={v.errorId('password')} />
          <p id="start-password-hint" className="ui-caption mt-1">At least 8 characters. You sign in with {pending.email} and this password.</p>
        </div>

        <fieldset ref={(el) => v.register('apps', el)} aria-invalid={v.error('apps') ? true : undefined} aria-describedby={v.error('apps') ? v.errorId('apps') : undefined}>
          <legend className="ui-label">Which apps first</legend>
          <div className="grid gap-2 mt-1">
            {apps.map((a) => {
              const implied = a.code === 'attendance' && chosen.has('people');
              return (
                <label key={a.code} className="flex items-start gap-3 rounded-lg p-3" style={{ border: '1px solid rgb(var(--border))', cursor: implied ? 'default' : 'pointer' }}>
                  <input type="checkbox" className="ui-checkbox mt-0.5" checked={has(a.code)} disabled={implied} onChange={() => toggle(a.code)} aria-label={a.name} aria-describedby={`start-app-${a.code}`} />
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold">{a.name}</span>
                    <span id={`start-app-${a.code}`} className="block ui-caption">
                      {implied ? 'Included with People.' : WHAT[a.code] || ''}
                    </span>
                  </span>
                </label>
              );
            })}
          </div>
          {chosen.has('people') ? <p className="ui-caption mt-2">People includes Attendance, so both are on.</p> : null}
          <FieldError error={v.error('apps')} id={v.errorId('apps')} />
        </fieldset>


        <FieldErrorAnnounce errors={v.errors} />
        <Err>{error}</Err>
        <button type="submit" className="ui-btn ui-btn-brand ui-btn-lg w-full" disabled={busy || days === 0}>
          {busy ? 'Opening…' : (landing === 'admin' ? 'Open Admin Centre' : landing ? `Open ${appName(landing)}` : 'Create account')} <ArrowRight size={16} aria-hidden="true" />
        </button>
        <p role="status" className="ui-caption text-center">
          {days === 0 ? <>This selection has no free trial. Change products or <a className="ui-link" href={demoFor(demoUrl, picked[0])} target="_blank" rel="noopener noreferrer">request a guided demo</a>.</> : days ? `Trial ends ${onDay(now + days * 86_400_000)}. No card is taken.` : 'Choose a product to see your trial length.'}
        </p>
      </form>
    </AuthLayout>
  );
}
