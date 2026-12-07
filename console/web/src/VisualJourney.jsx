import React, { useState } from 'react';
import '@fontsource-variable/newsreader';
import { ArrowDown, ArrowLeft, ArrowRight, CalendarDays, CircleCheck, ClipboardCheck, Inbox, ListChecks } from 'lucide-react';

import leaveForm from '../../../docs/people/design-v1/evidence/access/hr-ask-leave-390.png?url';
import leaveStatus from '../../../docs/people/design-v1/evidence/access/hr-my-leave-after-390.png?url';

const AVAILABLE_DAYS = 12;

const STEPS = [
  { id: 'request', label: 'Request', icon: CalendarDays, title: 'Pick the dates', description: 'The employee opens My leave, chooses the type of leave and dates, and sends the request.' },
  { id: 'check', label: 'Check', icon: ListChecks, title: 'CLOR checks the request', description: 'CLOR checks the employee’s available leave, company policy, and whether those dates overlap another request.' },
  { id: 'review', label: 'Review', icon: Inbox, title: 'The right person reviews it', description: 'CLOR sends the request to the approver set by the company. Some leave can be approved automatically when the rules allow it.' },
  { id: 'status', label: 'Track', icon: CircleCheck, title: 'See the result in My leave', description: 'The employee can see the request after sending it. Its status changes as the company reviews it.' },
];

function ScreenExample({ src, alt, showAction = false }) {
  return (
    <figure className="con-journey-screen">
      <div className="con-journey-capture" data-show-action={showAction}>
        <img src={src} alt={alt} width="390" height="844" />
        {showAction ? <img className="con-journey-capture-action" src={src} alt="" width="390" height="844" /> : null}
      </div>
      <figcaption>CLOR People example · <a className="con-link" href={src} target="_blank" rel="noreferrer">Open full screenshot</a></figcaption>
    </figure>
  );
}

function BalanceExample({ duration, setDuration }) {
  const allowed = duration <= AVAILABLE_DAYS;
  const shownDays = Math.max(AVAILABLE_DAYS, duration);
  return (
    <div className="con-journey-diagram">
      <div className="con-journey-diagram-top"><strong>{AVAILABLE_DAYS} days available</strong><span className="con-quiet">Example leave balance</span></div>
      <div className="con-journey-balance" data-over-limit={!allowed} aria-hidden="true">
        {Array.from({ length: shownDays }, (_, i) => <span key={i} data-requested={i < duration} data-overflow={i >= AVAILABLE_DAYS} />)}
      </div>
      <div className="con-journey-options" role="group" aria-label="Choose the number of days to request">
        {[1, 14].map((days) => (
          <button className="ui-btn ui-btn-secondary" key={days} type="button" aria-pressed={duration === days} onClick={() => setDuration(days)}>
            Ask for {days} {days === 1 ? 'day' : 'days'}
          </button>
        ))}
      </div>
      <p className="con-journey-outcome" role="status">
        <strong>{allowed ? `${AVAILABLE_DAYS - duration} days left after this request` : `${duration - AVAILABLE_DAYS} days over the available balance`}</strong>
        <span>{allowed ? 'The request can move on if the other policy checks pass.' : 'With this leave policy, the employee needs to ask for fewer days.'}</span>
      </p>
    </div>
  );
}

function ReviewExample() {
  return (
    <div className="con-journey-diagram con-journey-review" role="group" aria-label="Two possible ways a leave request is reviewed">
      <div className="con-journey-review-start"><ClipboardCheck size={19} aria-hidden="true" /><strong>Request saved</strong></div>
      <ArrowDown size={18} aria-hidden="true" />
      <div className="con-journey-branches">
        <div><CircleCheck size={20} aria-hidden="true" /><strong>Automatic approval</strong><span>Company policy allows it.</span></div>
        <div><Inbox size={20} aria-hidden="true" /><strong>Waiting for approval</strong><span>A manager or HR reviews it.</span></div>
      </div>
    </div>
  );
}

export default function VisualJourney() {
  const [active, setActive] = useState(0);
  const [duration, setDuration] = useState(1);
  const step = STEPS[active];
  const last = active === STEPS.length - 1;
  const blocked = step.id === 'check' && duration > AVAILABLE_DAYS;

  function next() {
    if (last || blocked) {
      setDuration(1);
      setActive(0);
    } else {
      setActive(active + 1);
    }
  }

  return (
    <section className="con-journey" data-explore-tone="how" aria-labelledby="journey-title">
      <h2 id="journey-title">How leave works in People</h2>
      <ol className="con-journey-flow" aria-label="Stages of a leave request">
        {STEPS.map(({ id, label, icon: Icon }, index) => (
          <li key={id}>
            <button type="button" aria-current={active === index ? 'step' : undefined} aria-controls="journey-step" onClick={() => setActive(index)}>
              <Icon size={19} aria-hidden="true" />
              <span>{label}</span>
            </button>
            {index < STEPS.length - 1 ? <ArrowRight className="con-journey-arrow" size={18} aria-hidden="true" /> : null}
          </li>
        ))}
      </ol>
      <article className="con-journey-stage" id="journey-step" aria-labelledby="journey-step-title">
        <div className="con-journey-copy">
          <h3 id="journey-step-title" aria-live="polite"><span key={step.id} className="con-state-change">{step.title}</span></h3>
          <p key={step.id} className="con-state-change">{step.description}</p>
          <div className="con-journey-actions">
            {active > 0 ? <button type="button" className="ui-btn ui-btn-secondary" onClick={() => setActive(active - 1)}><ArrowLeft size={15} aria-hidden="true" />Back</button> : null}
            <button type="button" className="ui-btn ui-btn-secondary con-btn-primary" onClick={next}>
              {last ? 'Start again' : blocked ? 'Change dates' : `Next · ${STEPS[active + 1].label}`}
              {last || blocked ? null : <ArrowRight size={15} aria-hidden="true" />}
            </button>
          </div>
        </div>
        <div className="con-journey-visual">
          {step.id === 'request' ? <ScreenExample src={leaveForm} alt="CLOR People Ask for leave screen with a leave type, dates, reason, and Send button" showAction /> : null}
          {step.id === 'check' ? <BalanceExample duration={duration} setDuration={setDuration} /> : null}
          {step.id === 'review' ? <ReviewExample /> : null}
          {step.id === 'status' ? <ScreenExample src={leaveStatus} alt="My leave shows a one-day Casual leave request with a Waiting status" /> : null}
        </div>
      </article>
    </section>
  );
}
