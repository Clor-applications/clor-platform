import React, { useEffect, useState } from 'react';
import { requestOpenScreen } from '@platform/context';
import { apiFetch } from '@platform/http';
import { errorWords } from '@ui/utils/errorWords';
import { inr } from './InvoiceDocument';
import { LoadError } from './wsKit';

const day = date => date ? new Date(date + 'T00:00:00+05:30').toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' }) : '';
const hour = value => (value % 12 || 12) + (value >= 12 ? ' pm' : ' am');

function Period({ period: p, openInvoice }) {
  const inv = p.invoice;
  const ended = p.ended;
  if (p.priceCheck && !inv) return <div className="grid gap-2">
    <h2 className="ws-h2">Renewal price needs confirmation</h2>
    <p>The offer does not cover the period starting {day(p.date)}. We need to confirm the regular plan price before billing you, including any add-ons.</p>
    <p className="ws-billing-note">Please wait for a confirmed invoice before paying. This check leaves your plan unchanged.</p>
  </div>;
  const label = p.trial ? 'Free trial' : inv ? 'Renewal invoice' : p.stopping || p.paused ? 'Renewal status' : 'Estimated next bill';
  return <div className="grid gap-2">
    <h2 className="ws-h2">{label}</h2>
    {p.total != null && <strong className="ws-billing-plan-name">{inr(p.total)}</strong>}
    <p>{p.stopping ? 'Renewal is off.' : p.paused ? 'The plan is paused. Contact support before renewing.' :
      p.trial ? (p.date ? (ended ? 'Trial ended on ' : 'Trial ends on ') + day(p.date) + '.' : 'Ask CLOR when your trial ends.') :
      inv?.status === 'VOID' ? 'This invoice was cancelled. Nothing is due on it.' :
      p.total == null ? 'The next amount is not available yet. Contact support for a price.' :
      [p.plan, p.interval === 'year' ? 'Yearly' : 'Monthly', 'Period starts ' + day(p.date)].filter(Boolean).join(' · ')}</p>
    {p.total === 0 && !inv && <p>Your offer covers this period. No payment is needed for it.</p>}
    {p.total != null && <p className="ws-billing-note">Plan and add-ons {inr(p.subtotal)} · GST {inr(p.tax)}</p>}
    {p.offerEnds && !p.paused && <p className="ws-billing-note">Offer end date {day(p.offerEnds)}. {p.regular
      ? 'The regular plan price applies to this period.' : 'This period still includes your discount.'}</p>}
    {p.offerPrice != null && p.base != null && p.offerPrice !== p.base && <p>
      Plan before GST · {inr(p.offerPrice)} with the offer, {inr(p.base)} at renewal.
    </p>}
    {p.afterOffer && <div className="ws-billing-note">
      <p>After the offer · Estimated {inr(p.afterOffer.total)} per {p.interval === 'year' ? 'year' : 'month'}.</p>
      <p>Includes current add-ons and GST. This amount is for a later period.</p>
    </div>}
    {p.stopping && inv && inv.status === 'ISSUED' && <p>Turning renewal off leaves this invoice in place. Check with Billing before paying if you expected it to be cancelled.</p>}
    {inv?.status === 'ISSUED' && inv.paymentStarted && !inv.held && <div className="ws-notice">
      <p>A payment link was created. Open this invoice and choose Check payment status.</p>
      <p>Do not pay again if money left your account or payment is pending. Ask Billing if you are unsure.</p>
    </div>}
    {inv?.held ? <p className="ws-notice">Finance is checking this payment. Please do not pay again.</p> :
      inv?.status === 'ISSUED' && inv.due ? <p>Due {day(inv.due)}</p> : inv?.status === 'PAID' ? <p>Paid</p> : null}
    {inv && <button className="ws-name-link justify-self-start" onClick={() => openInvoice(inv.id)}>Open invoice {inv.number}</button>}
  </div>;
}

const sameChoices = (a, b) => ['trials', 'renewals', 'fromHour', 'untilHour'].every(key => a[key] === b[key]);

function Delivery({ data, reload, onEditing, refreshing }) {
  const [form, setForm] = useState(data.preferences);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [refused, setRefused] = useState(false);
  const pref = data.preferences;
  const conflict = form.version !== pref.version || refused;
  const dirty = !sameChoices(form, pref);
  const editing = data.mayEdit && (dirty || busy || uncertain || conflict);
  useEffect(() => {
    onEditing?.(Boolean(editing));
    return () => onEditing?.(false);
  }, [editing, onEditing]);
  const invalid = form.fromHour >= form.untilHour;
  const change = key => e => setForm({ ...form, [key]: e.target.type === 'checkbox' ? e.target.checked : Number(e.target.value) });
  async function save(e) {
    e.preventDefault();
    if (!dirty || invalid || busy || uncertain || conflict) return;
    setBusy(true);
    setError('');
    try {
      const result = await apiFetch('/billing/renewal/reminders', { method: 'PUT', body: form });
      if (result?.preferences?.version !== form.version + 1 || !sameChoices(result.preferences, form)) throw new Error('Missing confirmation');
      reload({ expected: form, saved: true });
    } catch (err) {
      if (!err.status || err.status === 408 || err.status >= 500) {
        setUncertain(true);
        setError('We could not confirm the save. Check your saved choices before changing anything else.');
      } else if (err.status === 409) setRefused(true);
      else setError(errorWords(err, 'save reminder settings'));
      setBusy(false);
    }
  }
  return <div className="grid gap-2">
    {!refreshing && data.period?.priceCheck && !data.period.invoice && (data.mayEdit
      ? <button type="button" className="ws-link justify-self-start" disabled={editing}
          onClick={() => requestOpenScreen('support', { renewalPrice: true })}>Ask Billing to check the price</button>
      : <p>Ask the account owner to check the price with Billing.</p>)}
    <h2 className="ws-h2">Reminder emails</h2>
    <p className="ws-billing-note">Saved for this account · {[pref.trials && 'Trial reminders', pref.renewals && (pref.trials ? 'renewal reminders' : 'Renewal reminders')].filter(Boolean).join(' and ') || <strong>Off</strong>}
      {(pref.trials || pref.renewals) && ' · ' + hour(pref.fromHour) + ' to ' + hour(pref.untilHour) + ' IST'}</p>
    {!refreshing && (data.declined ? <div>
      <p>Follow-ups have stopped for this period. Changing email settings won’t restart them.</p>
      {data.mayEdit && !data.period?.stopping && !data.period?.paused &&
        <button type="button" className="ws-link" disabled={busy || dirty || uncertain || conflict}
          onClick={() => requestOpenScreen('support', { billingCallback: true })}>Ask about a callback</button>}
      {data.mayEdit && (dirty || uncertain || conflict) && <p>Finish reviewing your email choices before leaving this page.</p>}
    </div> :
      data.trialNotice === 'UNAVAILABLE' ? <p className="ws-notice">No trial email is expected. The account allows reminders, but delivery is unavailable. Use the trial date above or ask Support to check delivery.</p> :
      data.dates?.length > 0 && <p>{data.trialNotice === 'ENDED' ? 'Trial end notice · Earliest date' :
        data.trialNotice === 'ENDING' ? 'Earliest trial reminder' : 'Earliest next reminder'} · {day(data.dates[0])}
        {data.trialNotice === 'ENDED' && '. This notice comes after the trial ends.'}</p>)}
    {data.mayEdit ? <details>
      <summary className="ws-name-link cursor-pointer">Change reminder settings</summary>
      <form className="grid gap-3 mt-3" onSubmit={save}>
        <p>These settings apply to every company on this billing account. They do not change your plan or stop staff calls. You will still receive invoices.</p>
        <fieldset className="grid gap-3" disabled={busy || uncertain || conflict}>
          <legend className="sr-only">Email choices</legend>
          <label><input type="checkbox" checked={form.trials} onChange={change('trials')} /> Trial ending reminders</label>
          <label><input type="checkbox" checked={form.renewals} onChange={change('renewals')} /> Renewal payment reminders</label>
          <div className="flex flex-wrap gap-3">
            {['fromHour','untilHour'].map((key, index) => <label className="ws-field" key={key}>
              <span>{index ? 'Until' : 'From'} (IST)</span>
              <select className="ui-select" value={form[key]} onChange={change(key)}>
                {Array.from({ length: 10 }, (_, i) => i + 9 + index).map(h => <option key={h} value={h}>{hour(h)}</option>)}
              </select>
            </label>)}
          </div>
          {invalid && <p role="alert">Choose an end time later than the start.</p>}
        </fieldset>
        {conflict && !uncertain && <p role="alert">Another person changed these settings. Reload the saved choices before editing.</p>}
        {error && <p role="alert">{error}</p>}
        {uncertain ? <button type="button" className="ws-btn ws-btn--primary justify-self-start" onClick={() => reload({ expected: form })}>Check saved choices</button>
          : <div className="flex flex-wrap gap-2">
            <button type="submit" className="ws-btn ws-btn--primary" disabled={conflict || !dirty || invalid || busy}>{busy ? 'Saving…' : 'Save reminders'}</button>
            <button type="button" className="ws-btn ws-btn--quiet" disabled={busy} onClick={() => reload()}>{error || conflict ? 'Reload saved choices' : 'Cancel'}</button>
          </div>}
      </form>
    </details> : <p className="ws-billing-note">The account owner can change these settings.</p>}
  </div>;
}

export function RenewalPanel({ openInvoice, onEditing, refresh = 0 }) {
  const [state, setState] = useState(null);
  const [request, setRequest] = useState({});
  const reload = (check = {}) => { setState(null); setRequest({ ...check, refresh }); };
  useEffect(() => {
    let live = true;
    apiFetch('/billing/renewal').then(result => {
      if (live) setState(result?.preferences ? { ...result, refresh } : { error: true });
    }).catch(err => { if (live) setState({ error: true, denied: err.status === 403 }); });
    return () => { live = false; };
  }, [request, refresh]);
  if (!state) return <p role="status">Checking your next bill…</p>;
  if (state.denied) return null;
  if (state.error) return <LoadError onRetry={() => reload(request)}>Your next bill and reminder settings could not be loaded.</LoadError>;
  const result = request.expected && request.refresh === refresh && (sameChoices(request.expected, state.preferences)
    ? request.saved ? 'Reminder settings saved.' : 'Your current choices match the ones you submitted.'
    : 'Your current choices differ from what you submitted. Review the saved choices below before making another change.');
  return <section className="ws-billing-summary" aria-label="Renewal and reminders" style={{ overflowWrap: 'anywhere' }}>
    {state.refresh !== refresh ? <p role="status">Checking your next bill…</p> : state.period ? <Period period={state.period} openInvoice={openInvoice} /> : <p>No subscription to renew.</p>}
    <div>{result && <p role="status">{result}</p>}<Delivery data={state} refreshing={state.refresh !== refresh} reload={reload} onEditing={onEditing} /></div>
  </section>;
}
