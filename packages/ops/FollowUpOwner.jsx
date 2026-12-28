import React, { useEffect, useRef, useState } from 'react';
import { sameCallDay } from './trialContact';
import { WsDrawer } from '../../apps/admin/src/screens/wsKit';
import { opsFollowUps, opsFollowUpTeam, opsSaveFollowUp } from './api';
import { Err, Loading } from './kit';
import { useQueue } from './useQueue';

const date = value => new Date(value).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
const today = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);

export default function FollowUpOwner({ item, caution, onClose, onDone, cancel }) {
  const { data, error, reload } = useQueue(opsFollowUpTeam, 'check who can take this follow-up');
  const [ownerId, choose] = useState('');
  const [step, setStep] = useState('pick');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const team = data?.team?.filter(p => p.userId !== item.ownerId) ?? [];
  const person = team.find(p => p.userId === ownerId);
  const reviewing = step === 'review';
  const checking = step === 'check';
  const target = useRef(null);
  const heading = useRef(null);
  useEffect(() => {
    if (reviewing || checking) heading.current?.focus();
    else if (data && (document.activeElement === document.body || document.activeElement?.getAttribute('role') === 'dialog')) target.current?.focus();
  }, [reviewing, checking, data]);
  const matches = r => r?.accountId === item.accountId && r.cycle === item.cycle && r.version === item.version + 1 &&
    r.ownerId === ownerId && r.next === item.next && !r.declined;
  const outcome = () => person.name + ' now owns the follow-up for ' + item.name + '. ' +
    (item.next ? 'Next contact ' + date(item.next) + ' (India).' : 'No callback added.') +
    ' No message was sent. Confirm the handover directly.';
  const save = async () => {
    if (!reviewing || !person || busy) return;
    setBusy(true);
    try {
      const saved = await opsSaveFollowUp(item.accountId, { action: 'TRANSFER', version: item.version, cycle: item.cycle,
        previousOwnerId: item.ownerId, ownerId });
      if (matches(saved)) return onDone(outcome());
    } catch (e) {
      if ([401, 403, 404].includes(e.status)) return onDone('Access could not be confirmed. Ask an Ops owner to check access before continuing.');
    } finally {
      setBusy(false);
    }
    setStep('check');
  };
  const check = async () => {
    if (busy) return;
    setBusy(true);
    setFailure('');
    try {
      const latest = await opsFollowUps({ accountId: item.accountId });
      const current = latest.items.find(matches);
      onDone(current ? 'Saved record checked. ' + outcome()
        : 'Owner change unconfirmed. Check the team and the current period in Open follow-ups and Declined before contacting the client.');
    } catch {
      setFailure('Could not check the current owner. Try this check again. Keep calls on hold.');
    } finally {
      setBusy(false);
    }
  };
  return <WsDrawer open title={item.trial ? 'Trial owner' : 'Renewal owner'} description={item.name}
    onClose={onClose} busy={busy} footer={<div className="ws flex flex-wrap justify-end gap-2">
      {!checking && <button type="button" className="ws-btn ws-btn--quiet" disabled={busy}
        onClick={() => reviewing ? setStep('pick') : cancel()}>{reviewing ? 'Keep editing' : 'Back to follow-up'}</button>}
      <button type="button" className="ws-btn ws-btn--primary" disabled={busy || !person}
        onClick={checking ? check : reviewing ? save : () => setStep('review')}>
        {busy ? checking ? 'Checking…' : 'Saving…' : checking ? 'Check saved owner' : reviewing ? 'Confirm owner' : 'Review owner'}
      </button>
    </div>}>
    <div className="ops-follow-up grid gap-4 text-sm" style={{ overflowWrap: 'anywhere' }}>
      {checking ? <>
        <h3 ref={heading} tabIndex={-1} className="ws-h2">Owner change unconfirmed</h3>
        <p>Check whether {person.name} now owns this follow-up before anyone calls. This check sends nothing.</p>
        {failure && <p role="alert">{failure}</p>}
      </> : <>
        {reviewing && <h3 ref={heading} tabIndex={-1} className="ws-h2">Give this follow-up to {person.name}?</h3>}
        <p>{item.trial ? 'Trial ends' : 'Next period'} · {date(item.date)} (India)</p>
        <p>Current owner · <strong>{item.owner || 'Unassigned'}</strong></p>
        {!reviewing && (error ? <Err onRetry={reload}>{error}</Err> : !data ? <Loading label="Checking Sales and Finance…" /> :
          !team.length ? <p role="status">No other staff available. Ask an Ops owner to check Sales and Finance access.</p> :
            <label className="ws-field"><span>New owner</span>
              <select className="ui-select" ref={target} value={ownerId} onChange={event => choose(event.target.value)}>
                <option value="">Choose a colleague</option>
                {team.map(p => <option key={p.userId} value={p.userId}>{p.name}</option>)}
              </select>
            </label>)}
        <p>{item.next ? <><strong>{item.next < today() ? 'Overdue' : 'Next contact'}</strong> · {date(item.next)} (India)</> : 'No callback scheduled.'}</p>
        {caution && <p className="ws-notice">{caution}</p>}
        {item.trialContact?.demo && <p className="ws-notice">{sameCallDay(item.trialContact)
          ? 'Both callbacks share this date. The demo stays with its host.'
          : 'The separate demo callback on ' + date(item.trialContact.demo) + ' stays with its host.'} Agree who will call first.</p>}
        <p>Only the owner changes. Dates, staff notes and reminder choices stay the same. No message is sent.</p>
        {reviewing && <p>Tell the new owner directly. Ask them to confirm this period and date in My work before contacting the client.</p>}
      </>}
    </div>
  </WsDrawer>;
}
