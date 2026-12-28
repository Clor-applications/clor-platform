import FollowUpOwner from './FollowUpOwner';
import { demoNotice } from './trialContact';
import React, { useCallback, useEffect, useState } from 'react';
import { PageHead, WsDrawer } from '../../apps/admin/src/screens/wsKit';
import { Empty, Err, Loading, Pager, may, errorWords } from './kit';
import { useQueue, useQueueView } from './useQueue';
import { inr } from './money';
import { opsFollowUps, opsSaveFollowUp } from './api';
import './lists.css';

const views = [
  ['all', 'Open follow-ups'], ['mine', 'Assigned to me'], ['trial', 'Trials ending'],
  ['offers', 'Offers ending'], ['renewal', 'Renewals due'], ['review', 'Needs review'], ['declined', 'Declined'],
];
const mail = {
  'billing.trial_ending': 'Trial ending', 'billing.trial_ended': 'Trial ended', 'billing.renewal_invoice': 'Renewal invoice',
  'billing.payment_failed': 'Payment failed notice', 'billing.invoice_reminder': 'Payment reminder', 'billing.invoice_overdue': 'Overdue reminder',
};
const trialStop = {
  TRIAL_COUNTDOWN: 'The number of days left changed. Check the current trial date. Leave the old email stopped.',
  TRIAL_CHANGED: 'The timing changed. Check the trial date and latest notice before following up.',
  TRIAL_OWNER: 'The recipient changed. Ask the current account owner to check the trial in Admin Centre.',
  TRIAL_PREFERENCE: 'A contact choice stopped this email. Respect the saved settings and check for any agreed callback.',
};
const states = { SENT: 'Sent', SUPPRESSED: 'Stopped', QUEUED: 'Queued', FAILED: 'Failed' };
const today = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const date = v => v ? new Date(v).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : '—';
const time = v => new Date(v).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' });
const checkPayment = item => item.invoice?.status === 'ISSUED' && item.invoice.paymentStarted && !item.invoice.held;
const blocked = item => item.paused || item.invoice?.held || item.invoice?.status === 'VOID';

function instruction(item, transfer = false) {
  if (item.declined && blocked(item)) return 'Follow-ups are off. Keep them off while the account or invoice is under review. Ask Billing to check before contacting the customer.';
  if (item.declined) return 'Customer declined. Leave reminders off unless they ask to resume.';
  if (item.invoice?.held) return 'Finance is checking payment. Do not ask the customer to pay again.';
  if (item.paused) return 'Access is paused. Check the account with Support before contacting the customer.';
  if (item.invoice?.status === 'VOID') return 'Invoice cancelled. Ask Finance to check the next period.';
  if (checkPayment(item)) return 'A payment link exists. Ask Finance to check the invoice and payment record before contacting the customer. Do not ask for a second payment.';
  if (item.priceCheck) return 'The offer ends by renewal and the regular plan price is missing. Ask Billing to verify the agreed price before contacting the customer. Leave any draft unissued.';
  if (item.status === 'past_due') return 'Check the overdue balance with Finance before following up.';
  if (item.total === 0 && !item.invoice) return 'The offer covers this period. Do not request payment. If the renewal date has passed, ask Billing to check access.';
  if (item.priceChanged || item.attention) return 'Compare the previous price with the next bill before contacting the customer.';
  if (transfer) return '';
  if (item.trial && item.trialContact?.demo) return 'Check Demo requests for the current owner and call result. Agree who will call before contacting the client.';
  if (item.trial && !item.enabled) return 'Trial reminder emails are off. Check the agreed contact and any requested callback before calling.';
  if (item.trial) return 'Check whether the customer needs help getting started or choosing a plan.';
  if (!item.enabled) return 'Reminder emails are off. Respect the customer’s contact preferences.';
  return item.invoice ? 'Check the invoice and recent emails before calling.' : 'Confirm the next amount and renewal date with the customer.';
}

function FollowUp({ item, canEdit, onClose, onDone, openCustomer, openInvoice, openDemo }) {
  const [action, setAction] = useState('');
  const [assigning, assign] = useState(false);
  const [note, setNote] = useState('');
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const claim = !item.mine && !item.declined;
  const [uncertain, setUncertain] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const reopen = action === 'REOPEN';
  const requestedDate = action === 'CONTACT' || reopen ? next : '';
  const valid = claim || (action && (!reopen || confirmed) && note.trim().length >= 5 && (requestedDate ? requestedDate >= today() : action !== 'CONTACT'));
  const outcome = claim ? 'Assigned to you.' : action === 'DECLINE' ? 'Follow-up closed for this period.' :
    (reopen ? 'Follow-up reopened and assigned to you.' : 'Contact recorded.') + (requestedDate ? ' Follow up on ' + date(requestedDate) + '.' : '');
  const submit = async () => {
    if (busy || !valid || uncertain) return;
    setBusy(true);
    setError('');
    try {
      const saved = await opsSaveFollowUp(item.accountId, { version: item.version, cycle: item.cycle, action: claim ? 'CLAIM' : action,
        ...(!claim && { note: note.trim() }), ...(requestedDate && { next: requestedDate }) });
      if (saved?.version !== item.version + 1) throw new Error('Missing follow-up confirmation');
      onDone(outcome);
    } catch (e) {
      if (!e.status || e.status >= 500 || e.status === 408 || e.status === 409) {
        setUncertain(true);
        setError('The follow-up may have changed. Check the saved record before calling or sending anything. This check only reads the record.');
      } else setError(errorWords(e, 'save the follow-up'));
    } finally {
      setBusy(false);
    }
  };
  const check = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const refused = action === 'DECLINE';
      const response = await opsFollowUps({ accountId: item.accountId, ...(refused && { view: 'declined' }) });
      const latest = response.items.find(r => r.accountId === item.accountId && r.cycle === item.cycle);
      const matches = latest?.mine && latest.version === item.version + 1 && Boolean(latest.declined) === refused &&
        (claim || (latest.note === note.trim() && (latest.next || '') === requestedDate));
      onDone(matches ? 'Saved record checked. ' + outcome :
        'Could not confirm that change. Check the open and declined lists and the staff audit log before contacting the customer.');
    } catch {
      setError('Could not check the saved follow-up. Try the check again. Leave the customer’s contact on hold.');
    } finally {
      setBusy(false);
    }
  };
  const editable = canEdit && !(item.declined && blocked(item));
  const canAssign = editable && !item.declined && item.ownerId !== undefined && !action && !busy && !uncertain && !note && !next;
  if (assigning && canAssign) return <FollowUpOwner item={item} caution={instruction(item, true)} onDone={onDone} onClose={onClose} cancel={() => assign(false)} />;
  return <WsDrawer open title={item.trial ? 'Trial follow-up' : 'Renewal follow-up'} description={item.name} onClose={onClose} busy={busy} dirty={Boolean(note || next)}
    footer={editable && <div className="ws flex flex-wrap justify-end gap-2">
      {canAssign && <button type="button" className="ws-btn ws-btn--quiet" onClick={() => assign(true)}>
        {item.ownerId ? 'Hand over follow-up' : 'Choose owner'}
      </button>}
      {uncertain ? <button type="button" className="ws-btn ws-btn--primary" disabled={busy} onClick={check}>
        {busy ? 'Checking…' : 'Check saved follow-up'}
      </button> : <button className="ws-btn ws-btn--primary" disabled={busy || !valid} onClick={submit}>
        {busy ? 'Saving…' : claim ? item.owner ? 'Take over follow-up' : 'Assign to me' :
          action === 'DECLINE' ? 'Close follow-up' : action === 'REOPEN' ? 'Reopen follow-up' : 'Save follow-up'}
      </button>}
    </div>}>
    <div className="ops-follow-up grid gap-4 text-sm" style={{ overflowWrap: 'anywhere' }}>
      {error && <p role="alert">{error}</p>}
      {!uncertain && <p className="ws-notice">{instruction(item)}</p>}
      <div>
        <h3 className="ws-h2">{item.trial ? 'Trial ends' : 'Next period'} · {date(item.date)}</h3>
        {item.offerEnds && <p>Offer ends {date(item.offerEnds)}. {item.regular && 'Regular pricing applies at renewal.'}</p>}
        {item.offerPrice != null && item.base != null && item.offerPrice !== item.base && <p>
          Plan before GST · {inr(item.offerPrice)} with the offer, {inr(item.base)} at renewal.
        </p>}
        {item.total != null && <p>{item.invoice ? 'Invoice' : 'Estimate'} · {inr(item.subtotal)} + {inr(item.tax)} GST = <strong>{inr(item.total)}</strong></p>}
        {item.afterOffer && <>
          <p>After the offer · Estimated {inr(item.afterOffer.total)} per {item.interval === 'year' ? 'year' : 'month'}.</p>
          <p>Includes current add-ons and GST. Do not collect this estimate.</p>
        </>}
        <div className="flex flex-wrap gap-3 mt-2">
          <button className="ws-link" onClick={() => openCustomer(item.accountId)}>Open subscription</button>
          {item.invoice && <button className="ws-link" onClick={() => openInvoice(item.invoice.id)}>Open {item.invoice.number}</button>}
        </div>
      </div>
      <div>
        <h3 className="ws-h2">Contact history</h3>
        <p>{item.mine ? 'Assigned to you' : item.owner || 'Unassigned'} · {item.contactAt ? 'Last contact ' + date(item.contactAt) : 'No contact recorded'}</p>
        {item.trialContact?.demo && <p>{demoNotice(item.trialContact)} (India). The separate callback stays in Demo requests.</p>}
        {item.trialContact?.demo && item.demoRequestId && openDemo && !uncertain && <button type="button" className="ws-link"
          disabled={busy || Boolean(action || note || next)} onClick={() => openDemo(item.demoRequestId)}>Review demo callback</button>}
        {item.next && <p>Next contact {date(item.next)}</p>}
        {item.note && <p>{item.note}</p>}
        <p className="ws-item-sub">{item.enabled ? 'Email window ' + item.fromHour + ':00 to ' + item.untilHour + ':00 IST' : 'Reminder emails switched off'}</p>
        <details className="mt-2">
          <summary className="cursor-pointer">Recent billing emails</summary>
          {item.delivery.length ? <ul className="grid gap-2 mt-2">{item.delivery.map((d, i) => <li key={i}>
            {mail[d.templateKey]} · {d.nextAttemptAt ? 'Waiting' : states[d.status]} · {!d.sentAt && 'Created '}{date(d.sentAt || d.createdAt)}
            {d.status === 'SUPPRESSED' && Object.hasOwn(trialStop, d.stoppedBecause) && <p>{trialStop[d.stoppedBecause]}</p>}
            <div className="ws-item-sub">{d.attempts} {d.attempts === 1 ? 'attempt' : 'attempts'}{d.nextAttemptAt && ' · Next try ' + date(d.nextAttemptAt) + ' ' + time(d.nextAttemptAt) + ' IST'}</div>
          </li>)}</ul> : <p>No recent emails.</p>}
        </details>
      </div>
      {!canEdit ? <p>Sales and Finance can manage this follow-up.</p> : !editable ? null : claim ?
        <p>Assignment changes who is responsible. It sends no message.</p> : <>
        <label className="ws-field"><span>Action</span>
          <select className="ui-select" value={action} disabled={busy || uncertain} onChange={e => { setAction(e.target.value); setNext(''); setConfirmed(false); }}>
            <option value="">Choose an action</option>
            {!item.declined && !blocked(item) && <option value="CONTACT">Record a conversation</option>}
            {!item.declined && <option value="DECLINE">Customer declined follow-up</option>}
            {item.declined && <option value="REOPEN">Customer asked to resume</option>}
          </select>
        </label>
        {(action === 'CONTACT' || reopen) && <label className="ws-field"><span>{reopen ? 'Requested callback date (IST, optional)' : 'Next contact date (IST)'}</span>
          <input className="ui-input" type="date" min={today()} value={next} disabled={busy || uncertain} onChange={e => setNext(e.target.value)} />
        </label>}
        {action && <>
          <p>{action === 'DECLINE' ? 'This stops reminders for this period. The subscription and invoices stay unchanged.' :
            action === 'REOPEN' ? 'Reminder emails may start again under the saved settings. For one call only, leave this closed and ask Support to plan the call on the ticket.' : 'This records a staff task. No message will be sent.'}</p>
          {reopen && <label className="flex items-start gap-2">
            <input type="checkbox" checked={confirmed} disabled={busy || uncertain} onChange={e => setConfirmed(e.target.checked)} />
            <span>The client asked to restart regular follow-ups for this period.</span>
          </label>}
          <label className="ws-field"><span>Staff note</span>
            <textarea rows={3} className="ui-input mb-5" disabled={busy || uncertain} maxLength={500} value={note} onChange={e => setNote(e.target.value)} />
            <span>At least 5 characters. Leave out bank details and passwords.</span>
          </label>
        </>}
      </>}
    </div>
  </WsDrawer>;
}

// Subscriptions has a plan estimate, but no reviewed follow-up version.
// Open the current period read-only. Edits still start in the Renewals queue.
export function SubscriptionReview({ plan, onClose, openCustomer, openInvoice }) {
  const { accountId, renewsAt, nextPlanAmount } = plan;
  const { data, error, reload } = useQueue(useCallback(() => opsFollowUps({ accountId }), [accountId]), 'check this renewal');
  const item = data?.items.find(r => r.accountId === accountId && !r.declined && !r.trial &&
    r.status === 'active' && r.date && date(r.date) === date(renewsAt));
  if (item && (item.invoice || item.paused || (item.base === nextPlanAmount && item.total != null))) {
    return <FollowUp item={item} canEdit={false} onClose={onClose} openCustomer={openCustomer} openInvoice={openInvoice} />;
  }
  return <WsDrawer open title="Check renewal" description={plan.name} onClose={onClose}>
    {error ? <Err onRetry={reload}>{error}</Err> : data ? <div className="grid gap-3">
      <p role="alert">We couldn’t confirm this renewal. It may have changed, been paid or been declined. Ask Billing to check before contacting the customer.</p>
      <button className="ws-btn ws-btn--quiet" onClick={onClose}>Close and refresh</button>
    </div> : <Loading label="Checking the renewal and payment status…" />}
  </WsDrawer>;
}

// A queue snapshot is never enough to contact a client. Load the current
// invoice, contact restrictions and history before showing any decision.
export function QueueFollowUp({ row, canEdit = true, onClose, onDone, openCustomer, openInvoice, openDemo }) {
  const accountId = row.accountId;
  const declined = Boolean(row.declined);
  const { data, error, reload } = useQueue(useCallback(() =>
    opsFollowUps({ accountId, ...(declined && { view: 'declined' }) }), [accountId, declined]), 'check this follow-up');
  const item = data?.items.find(r => r.accountId === accountId && r.cycle === row.followUp.cycle && r.version === row.followUp.version);
  if (item && Boolean(item.declined) === declined) return <FollowUp item={item} canEdit={canEdit} onClose={onClose} onDone={onDone} openCustomer={openCustomer} openInvoice={openInvoice} openDemo={openDemo} />;
  return <WsDrawer open title="Check follow-up" description={row.customer} onClose={onClose}>
    {error ? <Err onRetry={reload}>{error}</Err> : data ? <div className="grid gap-3">
      <p role="alert">This follow-up changed or closed. Check the latest details before contacting the client.</p>
      <button className="ws-btn ws-btn--quiet" onClick={onClose}>Close and refresh</button>
    </div> : <Loading label="Checking the account and recent contact…" />}
  </WsDrawer>;
}

export function RenewalWork({ role, views: savedViews, openCustomer, openInvoice, openDemo }) {
  const [filter, setFilter] = useQueueView(savedViews, 'renewals', 'queue', { view: 'all', page: 0, q: '' });
  const [search, setSearch] = useState(filter.q);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [item, setItem] = useState(null);
  const [message, setMessage] = useState('');
  const reload = (changes, notice = '') => { setMessage(notice); setError(''); setData(null); setFilter(f => ({ ...f, ...changes })); };
  useEffect(() => {
    let live = true;
    opsFollowUps(filter)
      .then(r => {
        if (!live) return;
        if (!r.items.length && filter.page) setFilter(f => ({ ...f, page: 0 }));
        else setData(r);
      })
      .catch(err => { if (live) setError(errorWords(err, 'load follow-ups')); });
    return () => { live = false; };
  }, [filter, setFilter]);
  return <>
    <PageHead title="Renewals" description="Trials, expiring offers and renewals in the next 30 days, plus overdue and paused accounts. Dates use India time."
      actions={<button className="ws-btn ws-btn--quiet" onClick={() => reload({})}>Refresh</button>} />
    <form className="flex flex-wrap gap-3 items-end" onSubmit={e => { e.preventDefault(); reload({ page: 0, q: search.trim() }); }}>
      <label className="ws-field"><span>Show</span><select className="ui-select" value={filter.view} onChange={e => reload({ view: e.target.value, page: 0 })}>
        {views.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      <label className="ws-field"><span>Account, company or plan</span>
        <input className="ui-input" maxLength={100} type="search" value={search} onChange={e => setSearch(e.target.value)} />
      </label>
      <button className="ws-btn ws-btn--quiet" type="submit">Search</button>
      {(filter.q || filter.view !== 'all') && <button type="button" className="ws-link" onClick={() => { setSearch(''); reload({ q: '', view: 'all', page: 0 }); }}>Clear filters</button>}
    </form>
    {filter.view === 'declined' && <p className="ws-card-blurb">Includes current periods outside the 30-day window. Reopen only when the client asks.</p>}
    {message && <p role="status" className="ws-notice">{message}</p>}
    {error ? <Err onRetry={() => reload({})}>{error}</Err> : !data ? <Loading label="Checking renewals…" /> :
      !data.items.length ? <Empty>No follow-ups match this view.</Empty> :
      <div className="ws-table-wrap"><table className="ws-table ops-stack ops-queue-table">
        <caption className="sr-only">Trial and renewal follow-ups</caption>
        <thead><tr><th>Customer</th><th>Next date</th><th>Amount</th><th>Owner</th><th>Next step</th></tr></thead>
        <tbody>{data.items.map(r => <tr key={r.accountId}>
          <td data-label="Customer"><button className="ws-name-link" onClick={() => setItem(r)}>{r.name}</button>
            <div className="ws-item-sub">{r.plan || (r.trial ? 'Free trial' : 'Plan not set')}</div></td>
          <td data-label="Next date">{r.trial ? 'Trial ends' : 'Renewal'} · {date(r.date)}
            {r.trialContact?.demo && <div className="ws-item-sub">{demoNotice(r.trialContact)}</div>}
            {r.offerEnds && <div className="ws-item-sub">Offer ends {date(r.offerEnds)}</div>}</td>
          <td data-label="Amount">{r.priceCheck ? 'Confirm regular price' : r.total == null ? r.trial ? 'Free trial' : 'Check plan' : inr(r.total)}
            {r.total != null && <div className="ws-item-sub">{r.invoice ? 'Invoiced' : 'Estimate'} incl. GST</div>}</td>
          <td data-label="Owner">{r.owner || 'Unassigned'}<div className="ws-item-sub">{r.contactAt ? 'Last contact ' + date(r.contactAt) : 'No contact yet'}</div></td>
          <td data-label="Next step">
            {r.declined ? 'Declined' : r.attention || checkPayment(r) || r.invoice?.held ? <span className="ws-pill ws-pill--warn">
              {r.invoice?.held ? 'Payment under review' : checkPayment(r) ? 'Check payment' : 'Needs review'}
            </span> : r.next ? (r.next < today() ? 'Overdue · ' : 'Follow up ') + date(r.next) : r.trialContact?.demo ? 'Check demo callback' : r.enabled === false ? 'Check contact choices' : 'Check with customer'}
            <div><button className="ws-link" onClick={() => setItem(r)}>View follow-up</button></div>
          </td>
        </tr>)}</tbody>
      </table></div>}
    {data && <Pager page={filter.page} hasMore={data.more} onPage={page => reload({ page })} />}
    {item && <QueueFollowUp row={{ accountId: item.accountId, followUp: item, customer: item.name, declined: item.declined }}
      canEdit={may(role, 'BILLING', 'SALES')} onClose={() => { setItem(null); reload({}); }}
      onDone={msg => { setItem(null); reload({}, msg); }} openCustomer={openCustomer} openInvoice={openInvoice} openDemo={openDemo} />}
  </>;
}
