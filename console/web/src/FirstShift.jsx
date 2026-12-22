import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import './first-shift.css';

const steps = [
  {
    evidence: 'Two clients say Books stopped responding when they saved invoices. The sign-in page opens. Daily overview shows a warning about saving work.',
    question: 'What could be affected?',
    choices: [
      ['Every CLOR app is down.', 'The reports cover one task. A wider outage still needs confirmation.'],
      ['Saving invoices may be affected. Check whether each invoice was saved.', 'A sign-in page can work while saving fails. Repeating a save could create a second invoice.', true],
      ['Everything works because the sign-in page opens.', 'Only the sign-in page has been checked. The clients were already signed in.'],
    ],
  },
  {
    evidence: 'Under Needs attention, you open incident PRACTICE-7. An incident is the team’s record of a problem. Meera opened it. Ravi recorded the latest step. Nobody has confirmed responsibility yet.',
    question: 'Who should follow up?',
    choices: [
      ['Contact Meera privately to confirm who is investigating and when to check again.', 'Opening an incident and recording a step do not tell you who is on duty now. If Meera is unavailable, ask your shift lead to reach the engineer on duty. Once someone confirms, look for Handling this and the next update time.', true],
      ['Start a second incident and approve an update.', 'An incident is already open. A Viewer cannot approve updates. The designated owner makes that decision.'],
      ['Wait until another client calls.', 'Several people have reported the same problem. The engineer needs that information now.'],
    ],
  },
  {
    evidence: 'Support received two reports at 10 am. The engineer asks what happened. In Monitoring & fixes you can prepare an internal handover.',
    question: 'Which message gives the engineer what they need?',
    choices: [
      ['Here are the invoices, contact details and sign-in codes.', 'Keep client records and sign-in codes out of messages. A reference lets authorised staff find the case.'],
      ['Something broke. Please check.', 'Include the reference, time and task so the engineer can find the right problem.'],
      ['PRACTICE-7 · Two reports at 10 am. Books stopped responding during invoice save. When should we check again?', 'This includes the facts and the next question. Copying a handover sends nothing. Keep practice messages here.', true],
    ],
  },
  {
    evidence: 'The warning has cleared. The original clients have yet to confirm that their invoices were saved.',
    question: 'How do you check recovery?',
    choices: [
      ['Tell clients it is fixed as soon as the warning clears.', 'The service check has recovered. The original task still needs checking.'],
      ['Ask support to check for existing invoices, then repeat the task safely with test data.', 'Confirm the original task works and each invoice appears only once. If it still fails, update the engineer with the same reference.', true],
      ['Ask both clients to click Save again.', 'An invoice may already exist. Check for it before any retry.'],
    ],
  },
];

function Exercise({ close }) {
  const [index, setIndex] = useState(0);
  const [answer, setAnswer] = useState(null);
  const heading = useRef(null);
  const step = steps[index];
  const picked = step?.choices[answer];
  const correct = picked?.[2];
  useEffect(() => { heading.current.focus(); }, [index]);
  function advance(next) {
    setAnswer(null);
    setIndex(next);
  }
  return <div className="con-practice-body">
    <p>Fictional example. Your choices stay on this page. Nothing is sent or changed in CLOR.</p>
    <h3 ref={heading} tabIndex={-1}>{step ? `Practice ${index + 1} of ${steps.length} · ${step.question}` : 'Practice complete'}</h3>
    {step ? <>
      <p>{step.evidence}</p>
      <div role="group" aria-label={step.question} key={index}>
        {step.choices.map(([label], i) => <button type="button" key={label} aria-pressed={answer === i}
          onClick={() => setAnswer(i)}>{label}</button>)}
      </div>
      <div role="status" aria-atomic="true">
        {picked && <p><strong>{correct ? 'That’s right. ' : 'Try again. '}</strong>{picked[1]}</p>}
      </div>
      {correct && <button type="button" className="ui-btn ui-btn-secondary" onClick={() => advance(index + 1)}>
        {index + 1 === steps.length ? 'Finish practice' : 'Next question'}
      </button>}
    </> : <>
      <p>For a real warning, check the affected task, find the person investigating and share the reference privately. Ask support to confirm recovery before giving an all-clear.</p>
      <button type="button" className="ui-btn ui-btn-secondary" onClick={() => advance(0)}>Practise again</button>
    </>}
    <button type="button" className="ui-btn ui-btn-secondary" onClick={close}>Exit practice</button>
  </div>;
}

export default function FirstShift() {
  const [open, setOpen] = useState(false);
  const toggle = useRef(null);
  return <section className="con-practice" aria-label="First shift practice">
    <button type="button" ref={toggle} aria-expanded={open} onClick={() => setOpen(value => !value)}>
      <span>New to Console? Practise a service warning</span>
      <ChevronDown size={18} aria-hidden="true" />
    </button>
    {open && <Exercise close={() => { setOpen(false); toggle.current.focus(); }} />}
  </section>;
}
