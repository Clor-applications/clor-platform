import React, { useEffect, useRef, useState } from 'react';
import { firstVisit } from '../firstVisit.js';
import { Link, useLeaveGuard, useSearch } from '../router.jsx';
import { SITE, signUpFor } from '../site.js';
import { useProducts } from '../catalogue.js';
import { PageHead } from './Pages.jsx';

/*
 * Request a demo. Saved on the CLOR API (server/src/routes/demoRequests.ts):
 * the team sees it in the operator console, calls, holds the demo, then makes
 * the account. ?app=books|payroll|people|attendance ticks that app; the
 * header's button comes with nothing ticked.
 *
 * Errors sit beside their field and focus moves to the first one. The button
 * stays enabled until sending starts. `noValidate` so the browser's bubbles do
 * not replace the inline messages; the server checks everything again.
 */
const ORDER = ['name', 'company', 'email', 'phone', 'apps'];
const EMPTY = { name: '', company: '', email: '', phone: '', message: '', website: '' };
function check(f, apps, method, firm) {
  const e = {};
  if (f.name.trim().length < 2) e.name = 'Enter your name.';
  if (f.company.trim().length < 2) e.company = firm ? 'Enter your firm’s name.' : 'Enter your company’s name.';
  if (method === 'email') {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim())) e.email = f.email.trim() ? 'Enter an email address like name@company.in.' : 'Enter your work email.';
  } else {
    const digits = f.phone.replace(/[\s\-().]/g, '').replace(/^(\+91|0091|91(?=\d{10}$)|0(?=\d{10}$))/, '');
    if (!/^[1-9]\d{9}$/.test(digits)) e.phone = f.phone.trim() ? 'Enter a 10-digit Indian phone number.' : 'Enter a phone number.';
  }
  if (!apps.size) e.apps = 'Choose a product for your demo.';
  return e;
}

function Field({ id, label, hint, error, children }) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {hint ? (
        <span className="field-hint" id={`${id}-hint`}>
          {hint}
        </span>
      ) : null}
      {children}
      {error ? (
        <span className="field-error" id={`${id}-error`}>
          {error}
        </span>
      ) : null}
    </div>
  );
}

export default function Demo() {
  const [form, setForm] = useState(EMPTY);
  const [chosenApps, setChosenApps] = useState(null);
  const [errors, setErrors] = useState({});
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState('');
  const [done, setDone] = useState(null);
  /* The product page they came from: sent first, so their account opens in it (roadmap item 5). */

  const formRef = useRef(null);
  const thanksRef = useRef(null);
  const defaults = useRef(EMPTY);
  const search = useSearch();
  const params = new URLSearchParams(search);
  const available = useProducts().filter((p) => p.status === 'available');
  const cameFor = available.find((p) => p.slug === params.get('app'))?.slug;
  const apps = new Set(available.filter((p) => chosenApps ? chosenApps.has(p.slug) : p.slug === cameFor).map((p) => p.slug));
  const primary = apps.has(cameFor) ? cameFor : [...apps][0];
  const trialUrl = signUpFor(primary);
  const firm = params.get('audience') === 'firm';
  const [method, setMethod] = useState('email');

  /* An email typed in the home page's hero comes along in this tab's storage; it is used once. */
  useEffect(() => {
    let v = '';
    try {
      v = sessionStorage.getItem('clor.demo.email') || '';
    } catch {
      /* Private mode: nothing was kept. */
    }
    if (!v) return undefined;
    const frame = requestAnimationFrame(() => {
      try {
        sessionStorage.removeItem('clor.demo.email');
      } catch {
        /* Nothing to clear. */
      }
      defaults.current = { ...EMPTY, email: v };
      setForm((f) => (f.email ? f : { ...f, email: v }));
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    if (done) thanksRef.current?.focus();
  }, [done]);
  /* Half a form filled in: leaving the page asks first, by an in-site link or a reload. Not once it is sent. */
  const defaultProducts = cameFor ? apps.size === 1 && apps.has(cameFor) : apps.size === 0;
  const dirty = !done && (!defaultProducts || method !== 'email' || Object.keys(EMPTY).some((key) => form[key] !== defaults.current[key]));
  useLeaveGuard(dirty, 'Leave this page? Your demo request is not sent yet, and what you typed will be lost.');

  const set = (k) => (e) => {
    setForm((f) => ({ ...f, [k]: e.target.value }));
    if (errors[k]) setErrors(({ [k]: _gone, ...rest }) => rest);
  };
  const toggle = (slug) => {
    setChosenApps((previous) => {
      const n = new Set(previous ?? apps);
      if (n.has(slug)) n.delete(slug);
      else n.add(slug);
      return n;
    });
    if (errors.apps) setErrors(({ apps: _gone, ...rest }) => rest);
  };
  const focusFirst = (errs) => {
    const first = ORDER.find((k) => errs[k]);
    if (!first) return;
    const el = formRef.current?.querySelector(first === 'apps' ? 'input[name="apps"]' : `#demo-${first}`);
    el?.focus();
  };
  /* aria props for a field: invalid, and described by its hint and error. */
  const a = (k, hint) => ({
    'aria-invalid': errors[k] ? true : undefined,
    'aria-describedby': [hint ? `demo-${k}-hint` : '', errors[k] ? `demo-${k}-error` : ''].filter(Boolean).join(' ') || undefined,
  });

  const submit = async (e) => {
    e.preventDefault();
    setFailed('');
    const errs = check(form, apps, method, firm);
    setErrors(errs);
    if (Object.keys(errs).length) return focusFirst(errs);
    setSending(true);
    try {
      const r = await fetch(`${SITE.apiUrl}/public/demo-requests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: form.name, company: form.company, [method]: form[method], website: form.website, message: form.message, audience: firm ? 'firm' : undefined, apps: [...apps].sort((x, y) => (y === cameFor) - (x === cameFor)), source: firstVisit() }),
      });
      const body = await r.json().catch(() => ({}));
      if (r.ok) {
        /* Explore (roadmap item 6): a 14-day link to a sample company, also mailed to them. Only a link to the app itself is followed. */
        const explore = typeof body.explore?.url === 'string' && body.explore.url.startsWith(`${SITE.appUrl}/explore?`) ? body.explore.url : '';
        setDone({ name: form.name.trim().split(/\s+/)[0], contact: form[method].trim(), method, explore, trialUrl });
        return undefined;
      }
      if (r.status === 400 && body.fields) {
        setErrors(body.fields);
        if (ORDER.some(k => body.fields[k])) return focusFirst(body.fields);
        setFailed(`We could not accept those details. Please write to ${SITE.salesEmail} to arrange your demo.`);
        return;
      }
      setFailed(
        r.status === 429
          ? `Too many requests came from your connection just now. Wait a few minutes and try again, or write to ${SITE.salesEmail}.`
          : `We could not send your request. Try again in a minute, or write to ${SITE.salesEmail}.`,
      );
    } catch {
      setFailed(`We could not reach CLOR, so your request was not sent. Check your connection and try again, or write to ${SITE.salesEmail}.`);
    } finally {
      setSending(false);
    }
    return undefined;
  };

  if (done) {
    return (
      <>
        <PageHead eyebrow="Demo" title="Demo requested" />
        <section className="section">
          <div className="wrap demo-thanks" ref={thanksRef} tabIndex={-1} role="status">
            <h2 className="h-2">Thank you{done.name ? `, ${done.name}` : ''}.</h2>
            <p className="lede">We have your request. Someone from the CLOR team will {done.method === 'email' ? 'email' : 'call'} you at {done.contact} within one working day to fix a time.</p>
            {done.explore ? (
              <>
                <p className="body">
                  Until then, look around CLOR with a sample company: a made-up business with a few months of invoices, pay runs, people and attendance. Open any screen; nothing you change is saved. The link is in your email too, and works for 14 days.
                </p>
                <a className="btn btn--primary" href={done.explore}>
                  Explore the sample company
                </a>
              </>
            ) : null}
            <p className="body">
              Ready to work with your own company? <a href={done.trialUrl}>Start a free trial</a>. Your demo request stays open.
            </p>
            <p className="body">
              Anything to add? Write to <a href={`mailto:${SITE.salesEmail}`}>{SITE.salesEmail}</a>.
            </p>
            {done.explore ? null : (
              <Link className="btn btn--text" href="/products">
                Look around the products meanwhile
              </Link>
            )}
          </div>
        </section>
      </>
    );
  }

  return (
    <>
      <PageHead title={firm ? 'Request a CA firm walkthrough' : 'Request a demo'} intro={firm ? 'See how a client invites you, how you switch companies, and where your changes appear in the audit trail.' : 'Choose how we should reach you to arrange a product walkthrough.'} />
      <section className="section">
        <div className="wrap contact">
          <form ref={formRef} className="form" onSubmit={submit} noValidate aria-describedby={failed ? 'demo-failed' : undefined}>
            <div className="field-row">
              <Field id="demo-name" label="Your name" error={errors.name}>
                <input id="demo-name" name="name" autoComplete="name" value={form.name} onChange={set('name')} maxLength={120} {...a('name')} />
              </Field>
              <Field id="demo-company" label={firm ? 'Firm name' : 'Company'} error={errors.company}>
                <input id="demo-company" name="organization" autoComplete="organization" value={form.company} onChange={set('company')} maxLength={160} {...a('company')} />
              </Field>
            </div>
            <fieldset className="field field-set">
              <legend>How should we reach you?</legend>
              <div className="field-checks">
                {['email', 'phone'].map(value => <label className="check" key={value}><input type="radio" name="contactMethod" checked={method === value} onChange={() => { setMethod(value); setErrors(({email: _email, phone: _phone, ...rest}) => rest); }} />{value === 'email' ? 'Email me' : 'Call me'}</label>)}
              </div>
            </fieldset>
            {method === 'email' ? (<Field id="demo-email" label="Work email" error={errors.email}>
                <input id="demo-email" name="email" type="email" autoComplete="email" spellCheck={false} value={form.email} onChange={set('email')} maxLength={200} {...a('email')} />
              </Field>) : (<Field id="demo-phone" label="Phone" error={errors.phone}>
                <input id="demo-phone" name="tel" type="tel" inputMode="tel" autoComplete="tel" placeholder="98450 12345" value={form.phone} onChange={set('phone')} maxLength={20} {...a('phone')} />
              </Field>)}
            <fieldset className="field field-set" aria-invalid={errors.apps ? true : undefined} aria-describedby={errors.apps ? 'demo-apps-error' : undefined}>
              <legend>Products you want to see</legend>
              <div className="field-checks">
                {available.map((p) => (
                  <label key={p.slug} className="check">
                    <input type="checkbox" name="apps" value={p.slug} checked={apps.has(p.slug)} onChange={() => toggle(p.slug)} />
                    <span>{p.name}</span>
                  </label>
                ))}
              </div>
              {errors.apps ? (
                <span className="field-error" id="demo-apps-error">
                  {errors.apps}
                </span>
              ) : null}
            </fieldset>
            <details className="demo-details"><summary>Add a note (optional)</summary>
            <Field id="demo-message" label="Your note" error={errors.message}>
              <textarea id="demo-message" name="message" rows={2} value={form.message} onChange={set('message')} maxLength={2000} {...a('message')} />
            </Field>
            </details>
            {/* For bots: people never see it. */}
            <div className="trap" aria-hidden="true">
              <label htmlFor="demo-website">Leave this empty</label>
              <input id="demo-website" name="website" tabIndex={-1} autoComplete="off" value={form.website} onChange={set('website')} />
            </div>
            {failed ? (
              <p className="form-error" id="demo-failed" role="alert">
                {failed}
              </p>
            ) : null}
            <div className="actions">
              <button type="submit" className="btn btn--primary" disabled={sending}>
                {sending ? 'Sending…' : firm ? 'Request a CA firm walkthrough' : 'Request a demo'}
              </button>
            </div>
            <p className="small">We’ll {method === 'email' ? 'email' : 'call'} within one working day.</p>
            <p className="small">
              We keep these details to arrange your demo and, if you go ahead, to set up your account, and we use them for nothing else. See the{' '}
              <Link className="text-link" href="/legal/privacy">
                privacy notice
              </Link>
              .
            </p>
          </form>
          <aside className="contact-aside stack">
            <h2 className="h-3">What happens next</h2>
            <ol className="demo-steps body">
              <li>We agree on a time by your preferred contact method.</li>
              <li>We show you CLOR doing work like yours, on a video call.</li>
              <li>If you’ve already started a trial, tell us what you want to set up in your account.</li>
            </ol>
            <h2 className="h-3">Prefer to try it yourself?</h2>
            <p className="body">Set up your own company without waiting for a call. You can choose more products during setup.</p>
            <a className="btn btn--trial" href={trialUrl} target="_blank" rel="noopener noreferrer">Start a free trial</a>
            <h2 className="h-3">Rather write?</h2>
            <p className="body">
              <a href={`mailto:${SITE.salesEmail}`}>{SITE.salesEmail}</a>
            </p>
          </aside>
        </div>
      </section>
    </>
  );
}
