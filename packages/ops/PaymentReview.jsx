import React, { useState } from 'react';
import { WsDrawer } from '../../apps/admin/src/screens/wsKit';
import { opsReviewPayment } from './api';
import { inr, toPaise } from './money';
import { errorWords } from './kit';

export default function PaymentReview({ event, onClose, onDone }) {
  const { review, invoice } = event;
  const [action, setAction] = useState('');
  const [note, setNote] = useState('');
  const [reference, setReference] = useState('');
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const waiting = Boolean(review.proposed);
  const adjustment = review.adjustment;
  const deciding = waiting && !review.mine && !(adjustment && review.originalActor);
  const proposing = !waiting && review.mine;
  const matching = action === 'MATCH';
  const valid = action && note.trim().length >= 8 && (!matching || (reference.trim() && toPaise(amount) === invoice?.total));
  const submit = async choice => {
    if (busy || (choice !== 'TAKE' && !valid)) return;
    setBusy(true);
    setError('');
    try {
      const result = await opsReviewPayment(event.id, {
        action: choice, version: review.version, ...(choice === 'TAKE' ? {} : { note: note.trim() }),
        ...(matching ? { reference: reference.trim(), amount: toPaise(amount), currency: 'INR' } : {}),
      });
      onDone(result);
    } catch (err) {
      setError(errorWords(err, 'save the payment review'));
    } finally {
      setBusy(false);
    }
  };
  return <WsDrawer open title="Review payment" description={event.accountName || 'Customer not confirmed'} onClose={onClose} busy={busy} dirty={!!note.trim() && !busy} footer={(!waiting || deciding) && (
    <div className="ws flex flex-wrap justify-end gap-2">
      {!waiting && !review.mine && <button type="button" disabled={busy} className="ws-btn ws-btn--primary" onClick={() => submit('TAKE')}>{review.owner ? 'Take over review' : 'Assign to me'}</button>}
      {(proposing || deciding) && <button type="button" className="ws-btn ws-btn--primary" disabled={busy || !valid} onClick={() => submit(action)}>
        {busy ? 'Saving…' : proposing ? 'Send for approval' : action === 'RETURN' ? 'Return to Finance' : 'Approve decision'}
      </button>}
    </div>
  )}>
    <div className="grid gap-4 text-sm" style={{ overflowWrap: 'anywhere' }}>
      {error && <p role="alert">{error}</p>}
      <p className="ws-notice">{review.reason} {invoice?.held ? 'Payment requests are paused. Ask the customer to wait.' : 'Check the original transaction before contacting the customer.'}</p>
      <dl className="grid gap-2">
        <div><dt>Invoice</dt><dd className="font-semibold">{invoice ? invoice.number + ' · ' + inr(invoice.total) : 'No verified invoice link'}</dd></div>
        <div><dt>{adjustment ? 'Bank reference' : 'Provider reference'}</dt><dd className="font-semibold">{event.gateway} · {event.reference || 'Missing'}</dd></div>
        <div><dt>Reported payment</dt><dd className="font-semibold">{event.reportedAmount || 'Amount or currency missing'}</dd></div>
        {adjustment && <>
          <div><dt>Payment date</dt><dd>{new Date(adjustment.paidOn).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}</dd></div>
          <div><dt>Tax withheld</dt><dd>{inr(adjustment.tds)}</dd></div>
          <div><dt>Shortfall</dt><dd className="font-semibold">{inr(adjustment.shortBy)}</dd></div>
        </>}
        <div><dt>Assigned to</dt><dd className="font-semibold">{review.owner || 'Unassigned'}</dd></div>
      </dl>
      {!waiting && !review.mine && <p>Take responsibility for checking the payment record. This changes the assigned person only.</p>}
      {waiting && <>
        <h3 className="font-semibold">Proposed action</h3>
        <p>{review.proposed === 'ADJUST' && adjustment ?
          'Accept the short payment and waive ' + inr(adjustment.shortBy) + '. Approval closes this invoice and publishes a receipt for the amount received.' :
          review.proposed === 'MATCH' ? 'Mark this invoice paid for ' + inr(review.amount) + ' with reference ' + review.reference + '. The receipt becomes available to the customer.' :
          'Close without applying payment. ' + (invoice?.held ? 'This resumes collection and allows the customer to pay.' : 'No invoice will change.')}</p>
        <p>{review.note}</p>
        {!deciding && <p role="status">A different billing operator must check and approve this decision.</p>}
      </>}
      {proposing && review.decision && <p>Returned for review · {review.decision}</p>}
      {(proposing || deciding) && <>
        <p>{adjustment ? 'Check the bank statement, tax deduction and agreement to accept less. Return it for more evidence if anything is unclear. Collection stays paused until approval.' :
          'Compare the customer, payment link, date, currency, amount and reference in the provider dashboard. Never ask the customer to pay twice.'}</p>
        <label className="grid gap-1">Decision
          <select aria-label="Decision" className="ui-select" value={action} disabled={busy} onChange={e => setAction(e.target.value)}>
            <option value="">Choose an action</option>
            {proposing && adjustment && <option value="ADJUST">Resubmit the short payment</option>}
            {proposing && review.canMatch && invoice?.held && <option value="MATCH">Confirm exact payment</option>}
            {proposing && <option value="RELEASE">Close without applying payment</option>}
            {deciding && <option value="APPROVE">Approve proposed action</option>}
            {deciding && <option value="RETURN">Return for further checks</option>}
          </select>
        </label>
        {matching && <>
          <label className="grid gap-1">Provider reference
            <input className="ui-input" value={reference} maxLength={120} disabled={busy} onChange={e => setReference(e.target.value)} />
          </label>
          <label className="grid gap-1">Verified payment in rupees
            <input className="ui-input" inputMode="decimal" value={amount} disabled={busy} onChange={e => setAmount(e.target.value)} />
          </label>
          {amount && toPaise(amount) !== invoice.total && <p role="alert">The payment must match {inr(invoice.total)} exactly.</p>}
        </>}
        {action === 'RELEASE' && <p>Use this only after confirming that no funds should be applied here. {invoice?.held && 'Approval will resume collection. Verify any previous online payment link is closed first.'} This does not issue a refund.</p>}
        <label className="grid gap-1">What did you verify?
          <textarea aria-label="What did you verify?" className="ui-input" rows={3} maxLength={500} disabled={busy} value={note} onChange={e => setNote(e.target.value)} />
          <span className="mt-5">At least 8 characters. Leave out bank details, passwords and codes.</span>
        </label>
      </>}
    </div>
  </WsDrawer>;
}
