import React, { useState } from 'react';

const observations = {
  unknown: ['Old or missing report', 'Keep the case open. Ask the office administrator to check power and internet and refresh Integrations in Admin Centre. If a new report does not arrive, ask Engineering to check the connection.'],
  stuck: ['Count unchanged or rising', 'Ask Engineering to investigate now. Give the two report times and counts in the private ticket. Ask Support to flag any rejected punches.'],
  falling: ['Count falling', 'Records are moving. Ask Support to compare the next report. Keep the case open until the count reaches zero and the office checks the register.'],
  empty: ['New report shows zero', 'Ask the office administrator to check one new punch and the whole affected period. Records can be missing even with zero waiting.'],
  shared: ['Several companies affected', 'Contact the engineer on duty now. Check for an existing incident. Ask Support to link each case and confirm recovery separately with each office.'],
};

function Handover({ text }) {
  const [notice, setNotice] = useState('');
  const [manual, setManual] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setManual(false);
      setNotice('Copied. Paste into the private ticket. Nothing was sent.');
    } catch {
      setManual(true);
      setNotice('Select the handover above and copy it manually.');
    }
  }
  return <div className="con-queue-note">
    {manual && <p>{text}</p>}
    <button type="button" className="ui-btn ui-btn-secondary" onClick={copy}>Copy handover</button>
    <span role="status">{notice || 'Copies the observation and next step only.'}</span>
  </div>;
}

export default function AttendanceGuide({ practice }) {
  const [observation, setObservation] = useState('unknown');
  const [matched, setMatched] = useState(false);
  const [complete, setComplete] = useState(false);
  const [label, instruction] = observations[observation];
  const checked = observation === 'empty' && matched && complete && !practice;
  const next = checked ? 'Both checks were ticked. Ask Support to compare the results with the office. Keep the ticket open until the client confirms recovery there.' : instruction;
  const summary = (practice ? 'Practice only. ' : '') + 'Attendance delay. ' + label + '. ' + next;
  return <div className="con-queue">
    <h3>Check delayed attendance</h3>
    <p>The office connector sends clock-ins and clock-outs to CLOR. Records waiting to be sent form a queue. Missing entries can change pay. If payroll is due soon, call Support and the engineer on duty now.</p>
    <ol>
      <li>Ask Support to open the customer in Ops → Connections. Compare the ticket’s Reader report at opening with current results. Keep the same ticket even after a lost reply. A viewer can follow this guide. Only staff with access should open the customer record.</li>
      <li>Compare the time and count on two consecutive queue reports. Last contact only means the connector called in. If the report time has not advanced, choose “Old or missing report”.</li>
      <li>Keep the connector running. Do not clear the queue, repeat an import or ask for passwords. Keep employee details out of the handover.</li>
    </ol>
    <label htmlFor="queue-result">What did Support confirm?</label>
    <select className="ui-select" id="queue-result" value={observation}
      onChange={e => { setObservation(e.target.value); setMatched(false); setComplete(false); }}>
      {Object.entries(observations).map(([key, [name]]) => <option key={key} value={key}>{name}</option>)}
    </select>
    {observation === 'empty' && <fieldset>
      <legend>Confirm with the office before closing</legend>
      <label><input type="checkbox" checked={matched} onChange={e => setMatched(e.target.checked)} /> A new punch appears exactly once in the attendance register.</label>
      <label><input type="checkbox" checked={complete} onChange={e => setComplete(e.target.checked)} /> All expected punches are accounted for and every rejection was reviewed.</label>
      <p>If anything is missing or duplicated, keep the case open and ask Engineering for help.</p>
    </fieldset>}
    <div aria-live="polite" className="con-queue-next"><h4>Next step</h4><p>{next}</p></div>
    <Handover key={summary} text={summary} />
    <p className="con-quiet">This guide uses your answers. It cannot read the office queue, change pay or close a ticket. Refreshing the page clears your answers.</p>
  </div>;
}
