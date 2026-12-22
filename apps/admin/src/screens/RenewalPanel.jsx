import React, { useEffect, useState } from 'react';
import { apiFetch } from '@platform/http';
import { errorWords } from '@ui/utils/errorWords';
import { inr } from './InvoiceDocument';
import { LoadError } from './wsKit';

const day = date => date ? new Date(date + 'T00:00:00+05:30').toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' }) : '';
const hour = value => (value % 12 || 12) + (value >= 12 ? ' pm' : ' am');

function Period({ period: p, openInvoice }) {
  const inv = p.invoice;
  const ended = p.ended;
  const label = p.trial ? 'Free trial' : inv ? 'Renewal invoice' : p.stopping || p.paused ? 'Renewal status' : 'Estimated next bill';
  return <div className="grid gap-2">
    <h2 className="ws-h2">{label}</h2>
    {p.total != null && <strong className="ws-billing-plan-name">{inr(p.total)}</strong>}
    <p>{p.stopping ? 'Renewal is off.' : p.paused ? 'The plan is paused. Contact support before renewing.' :
      p.trial ? (p.date ? (ended ? 'Trial ended on ' : 'Trial ends on ') + day(p.date) + '.' : 'Ask CLOR when your trial ends.') :
      inv?.status === 'VOID' ? 'This invoice was cancelled. Nothing is due on it.' :
      p.total == null ? 'The next amount is not available yet. Contact support for a price.' :
      [p.plan, p.interval === 'year' ? 'Yearly' : 'Monthly', 'Period starts ' + day(p.date)].filter(Boolean).join(' · ')}</p>
    {p.total != null && <p className="ws-billing-note">Plan and add-ons {inr(p.subtotal)} · GST {inr(p.tax)}</p>}
    {p.offerEnds && !p.paused && <p className="ws-billing-note">Offer end date {day(p.offerEnds)}. {p.regular
      ? 'The regular plan price applies to this period.' : 'This period still includes your discount.'}</p>}
    {p.offerPrice != null && p.base != null && p.offerPrice !== p.base && <p>
      Plan before GST · {inr(p.offerPrice)} with the offer, {inr(p.base)} at renewal.
    </p>}
    {p.stopping && inv && inv.status === 'ISSUED' && <p>Turning renewal off leaves this invoice in place. Check with Billing before paying if you expected it to be cancelled.</p>}
    {inv?.held ? <p className="ws-notice">Finance is checking this payment. Please do not pay again.</p> :
      inv?.status === 'ISSUED' && inv.due ? <p>Due {day(inv.due)}</p> : inv?.status === 'PAID' ? <p>Paid</p> : null}
    {inv && <button className="ws-name-link justify-self-start" onClick={() => openInvoice(inv.id)}>Open invoice {inv.number}</button>}
  </div>;
}

function Delivery({ data, reload }) {
  const [form, setForm] = useState(data.preferences);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const dirty = Object.keys(data.preferences).some(key => form[key] !== data.preferences[key]);
  const invalid = form.fromHour >= form.untilHour;
  const change = key => e => setForm({ ...form, [key]: e.target.type === 'checkbox' ? e.target.checked : Number(e.target.value) });
  async function save(e) {
    e.preventDefault();
    if (!dirty || invalid || busy) return;
    setBusy(true);
    setError('');
    try {
      await apiFetch('/billing/renewal/reminders', { method: 'PUT', body: form });
      reload(true);
    } catch (err) {
      setError(err.status === 409 ? 'Another person changed these settings. Reload the saved choices before editing.' : errorWords(err, 'save reminder settings'));
      setBusy(false);
    }
  }
  const pref = data.preferences;
  return <div className="grid gap-2">
    <h2 className="ws-h2">Reminder emails</h2>
    <p className="ws-billing-note">{[pref.trials && 'Trial reminders', pref.renewals && (pref.trials ? 'renewal reminders' : 'Renewal reminders')].filter(Boolean).join(' and ') || 'Off'}
      {(pref.trials || pref.renewals) && ' · ' + hour(pref.fromHour) + ' to ' + hour(pref.untilHour) + ' IST'}</p>
    {data.declined ? <p>Follow-ups have stopped for this period. Contact support to resume them.</p> :
      data.dates?.length > 0 && <p>Earliest next reminder · {day(data.dates[0])}</p>}
    {data.mayEdit ? <details>
      <summary className="ws-name-link cursor-pointer">Change reminder settings</summary>
      <form className="grid gap-3 mt-3" onSubmit={save}>
        <p>These settings apply to every company on this billing account. You will still receive invoices.</p>
        <fieldset className="grid gap-3" disabled={busy}>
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
          {error && <p role="alert">{error}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="submit" className="ws-btn ws-btn--primary" disabled={!dirty || invalid || busy}>{busy ? 'Saving…' : 'Save reminders'}</button>
            <button type="button" className="ws-btn ws-btn--quiet" onClick={() => reload(false)}>{error ? 'Reload saved choices' : 'Cancel'}</button>
          </div>
        </fieldset>
      </form>
    </details> : <p className="ws-billing-note">The account owner can change these settings.</p>}
  </div>;
}

export function RenewalPanel({ openInvoice, refresh = 0 }) {
  const [state, setState] = useState(null);
  const [request, setRequest] = useState({ id: 0, saved: false });
  const reload = saved => { setState(null); setRequest(prev => ({ id: prev.id + 1, saved })); };
  useEffect(() => {
    let live = true;
    apiFetch('/billing/renewal').then(result => {
      if (live) setState(result?.preferences ? { ...result, refresh } : { error: true });
    }).catch(err => { if (live) setState({ error: true, denied: err.status === 403 }); });
    return () => { live = false; };
  }, [request, refresh]);
  if (!state) return <p role="status">Checking your next bill…</p>;
  if (state.denied) return null;
  if (state.error) return <LoadError onRetry={() => reload(false)}>Your next bill and reminder settings could not be loaded.</LoadError>;
  return <section className="ws-billing-summary" aria-label="Renewal and reminders" style={{ overflowWrap: 'anywhere' }}>
    {state.refresh !== refresh ? <p role="status">Checking your next bill…</p> : state.period ? <Period period={state.period} openInvoice={openInvoice} /> : <p>No subscription to renew.</p>}
    <div>{request.saved && <p role="status">Reminder settings saved.</p>}<Delivery data={state} reload={reload} /></div>
  </section>;
}
