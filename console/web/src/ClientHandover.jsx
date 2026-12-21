import React, { useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { clientQuestions } from './clientQuestions';
import { CopyHandover } from './IncidentBrief';

export function CallerExample({ question }) {
  if (!question?.caller) return null;
  return <div className="con-caller-example">
    <strong>What you can say</strong>
    <p>{question.caller}</p>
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
