import React, { useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { clientQuestions } from './clientQuestions';
import { CopyHandover } from './IncidentBrief';

const invoiceAdvice = {
  'Payment under review': 'Finance is checking a possible payment. Leave this invoice out of reminders. Ask the client to open the invoice and choose Check payment status. If it stays under review, ask Billing for an update.',
  'Check payment': 'A payment link was created. That alone does not prove that money moved. Ask the client to open the invoice in Admin Centre → Billing → Invoices or the renewal invoice in Plan & seats. Choose Check payment status. If money left the account or the result is unclear, ask Billing to check the same invoice before another request.',
  'Paid': 'CLOR recorded a payment. Ask the client to check the receipt. If they see a second charge, keep the case open for Billing to check both charges.',
  'Paid but an attempt failed': 'Do not ask for another payment. A failed attempt can appear after a successful one. Ask Billing to open Payments log → Failed attempts, refresh the log and compare the same invoice and receipt with the provider. If there are two debits, keep the ticket open until Billing checks both.',
  'Due, unpaid or overdue': 'CLOR still shows an amount due. A bank update may be late. If the client says they paid, ask Billing to check the original payment before sending a reminder.',
  'Cancelled': 'Do not pay a cancelled invoice. Ask Billing whether a replacement exists and what happened to any money already taken.',
  'Cannot find it': 'Check the company and invoice number with the account owner without asking for a screenshot. Ask the owner to open the full Invoices list. If it is still missing, contact Billing.',
};

const ticketAdvice = {
  'With CLOR': 'Support has the next step. Check the latest message and any planned call. Mark solved ends the follow-up, so leave the ticket open if the client still needs help.',
  'Waiting for you': 'Ask the client to reply on the same ticket. If a reply disappeared, check the conversation before sending it again.',
  'Solved': 'Ask whether the original problem is fixed. If it continues, a reply reopens the same ticket.',
  'Closed': 'If help is still needed, ask the client to open a new ticket and mention the old number.',
  'Cannot find it': 'Check the company and the All filter with the person who opened it. Ask Support to search the number in Ops under All statuses before opening another ticket.',
};

const checkAdvice = {
  'Check the original task': 'Read the latest instructions first. Never repeat a payment or create another record as a test. If unsure, ask Support a question on the ticket.',
  'With Support again': 'The failed check was recorded. The ticket stays open under the same number. Support should confirm the next step before the client tries again.',
  'Check your answer': 'Choose Retry same result to check the original answer. If the page was closed, read the latest reply before answering.',
  'It works now': 'Only the client should choose this after verifying the result. It includes any typed reply and solves this ticket.',
  'Still not working': 'This keeps the ticket open with Support. Ask the client to describe the step that failed without sharing passwords or codes.',
};

function StatusAdvice({ label, choices, hint }) {
  const [status, setStatus] = useState('');
  return <div className="con-status-advice">
    <label>{label}
      <select value={status} onChange={event => setStatus(event.target.value)}>
        <option value="">Choose a status</option>
        {Object.keys(choices).map(label => <option key={label}>{label}</option>)}
      </select>
    </label>
    <p role="status" aria-label="Suggested next step">{choices[status] || hint}</p>
  </div>;
}

export function CallerExample({ question }) {
  if (!question?.caller) return null;
  return <div className="con-caller-example">
    <strong>What you can say</strong>
    <p>{question.caller}</p>
    {question.advice && <StatusAdvice key={question.id} {...question.advice} />}
    {question.id === 'client-payment' && <StatusAdvice label="What does the CLOR invoice say?" choices={invoiceAdvice}
      hint="Ask the account owner to open Admin Centre → Invoices. Choosing here only shows advice." />}
    {(question.id === 'client-ticket' || question.id === 'client-check') && <StatusAdvice key={question.id}
      label="What does the ticket say?" choices={question.id === 'client-ticket' ? ticketAdvice : checkAdvice}
      hint="Ask the client to read the wording in Admin Centre → Support. Choosing here leaves the ticket unchanged." />}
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
