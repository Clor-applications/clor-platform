import React, { useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { clientQuestions } from './clientQuestions';
import { CopyHandover } from './IncidentBrief';

const invoiceAdvice = {
  'Payment under review': 'Finance is checking a possible payment. Leave this invoice out of reminders. Ask the client to open the invoice and choose Check payment status. If it stays under review, ask Billing for an update.',
  'Check payment': 'A payment link was created. That alone does not prove that money moved. Ask the client to open the invoice and choose Check payment status. If it is unclear, wait for Billing.',
  'Paid': 'CLOR recorded a payment. Ask the client to check the receipt. If they see a second charge, keep the case open for Billing to check both charges.',
  'Due, unpaid or overdue': 'CLOR still shows an amount due. A bank update may be late. If the client says they paid, ask Billing to check the original payment before sending a reminder.',
  'Cancelled': 'Do not pay a cancelled invoice. Ask Billing whether a replacement exists and what happened to any money already taken.',
  'Cannot find it': 'Check the company and invoice number with the account owner without asking for a screenshot. Ask the owner to open the full Invoices list. If it is still missing, contact Billing.',
};

function InvoiceAdvice() {
  const [status, setStatus] = useState('');
  return <div className="con-invoice-advice">
    <label>What does the CLOR invoice say?
      <select value={status} onChange={event => setStatus(event.target.value)}>
        <option value="">Choose a status</option>
        {Object.keys(invoiceAdvice).map(label => <option key={label}>{label}</option>)}
      </select>
    </label>
    <p role="status">{invoiceAdvice[status] || 'Ask the account owner to open Admin Centre → Invoices. Choosing here only shows advice.'}</p>
  </div>;
}

export function CallerExample({ question }) {
  if (!question?.caller) return null;
  return <div className="con-caller-example">
    <strong>What you can say</strong>
    <p>{question.caller}</p>
    {question.id === 'client-payment' && <InvoiceAdvice />}
  </div>;
}

export function ClientHandover({ question, link = false }) {
  const { team, note, destination, workspace } = question;
  return <div className="con-handover con-client-help">
    <details>
      <summary>Prepare a note for {team}</summary>
      <p>Copying sends nothing. Share privately in the existing staff case. Leave out names, passwords and client records.</p>
      <CopyHandover brief={note} />
    </details>
    <p>Ops needs separate access. If you cannot open it, pass the note to {team}.</p>
    {link ? <a className="con-link con-external" target="_blank" rel="noreferrer" href={`https://ops.clor.in/#/${destination}`}>
      Open {workspace} in Ops <ExternalLink size={15} aria-hidden="true" />
    </a> : <p>With Ops access, open <b>{workspace}</b>.</p>}
  </div>;
}

export function ClientHelp({ initialQuestion }) {
  const [choice, setChoice] = useState(() => clientQuestions.find(q => q.id === initialQuestion)?.label || '');
  const question = clientQuestions.find(q => q.label === choice);
  return <div className="con-client-picker">
    <label className="con-control-field">What does the client need?
      <select value={choice} onChange={e => setChoice(e.target.value)}>
        <option value="">Choose a question</option>
        {clientQuestions.map(q => <option key={q.label}>{q.label}</option>)}
      </select>
    </label>
    {question && <div key={question.title} className="con-state-change">
      <h3>{question.title}</h3>
      <p><b>Check first</b> · {question.first}</p>
      <CallerExample question={question} />
      <p><b>Who can help</b> · {question.contact}</p>
      <p><b>Before you finish</b> · {question.verify}</p>
      <ClientHandover question={question} link />
    </div>}
  </div>;
}
