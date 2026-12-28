import React, { useState } from 'react';
import { apiFetch } from '@platform/http';
import { orgId } from '@platform/context';
import useRequest from '@ui/components/ui/useRequest';
import { errorWords } from '@ui/utils/errorWords';
import { LoadError } from './wsKit';

const request = (company, key, action, body) => apiFetch(
  '/orgs/' + encodeURIComponent(company) + '/automations/' + encodeURIComponent(key) + '/' + action,
  { skipWarehouseHeader: true, ...(body && { method: 'POST', body }) },
);
const time = at => new Date(at).toLocaleString('en-IN', {
  timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit',
}) + ' IST';
const quiet = 'ws-btn ws-btn--quiet';
const primary = 'ws-btn ws-btn--primary';
const status = { SENT: 'Posted', FAILED: 'Failed', SKIPPED: 'Skipped' };
const days = n => n + (n === 1 ? ' day' : ' days');

function latestOutcome(action) {
  if (!action) return 'This notice may be outside the latest 50. Ask Support to check before retrying.';
  if (action.status === 'SENT') return 'This notice was posted. No further retry is needed.';
  if (action.status === 'SKIPPED') return 'This notice was skipped. Check the reason below.';
  if (action.status === 'FAILED' && action.retryable) return 'The latest attempt failed. Check the time and recipient, then choose Show all notices to review a retry.';
  return 'Check the latest reason below. Ask Support for help if the deadline is close.';
}

function Activity({ rule, company }) {
  const req = useRequest(async () => {
    const result = await request(company, rule.key, 'activity');
    if (!Array.isArray(result?.actions) || !Array.isArray(result.versions)) throw new Error();
    return result;
  }, [company, rule.key]);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState('');
  const [message, setMessage] = useState('');
  const [check, setCheck] = useState(null);
  const checkLatest = () => {
    setCheck(current => ({ ...current, requested: true }));
    req.reload();
  };
  async function retry(action) {
    if (busy || check || confirm !== action.id || req.refreshing) return;
    if (company !== orgId()) {
      setConfirm('');
      setMessage('The company changed. Open Automations in the right company before trying again.');
      return;
    }
    setBusy(true);
    setMessage('');
    try {
      const result = await request(company, rule.key, 'retry', { id: action.id, attempts: action.attempts });
      if (!Object.hasOwn(status, result?.status) || !result.reason) throw new Error();
      setMessage(result.reason);
      req.reload();
    } catch (err) {
      if (!err.status || err.status >= 500 || [404, 408, 409].includes(err.status)) {
        setCheck({ id: action.id, changed: [404, 409].includes(err.status), requested: false });
      } else {
        setMessage(errorWords(err, 'retry this notice'));
        req.reload();
      }
    } finally {
      setBusy(false);
      setConfirm('');
    }
  }
  if (check && !check.requested) return <div className="ws-notice grid gap-2 mt-3">
    <p role="alert">{check.changed ? 'This notice or rule changed.' : 'We could not confirm the retry.'} Check the latest notice before trying again. Checking posts nothing.</p>
    <button type="button" className={quiet + ' justify-self-start'} onClick={checkLatest}>Check latest notice</button>
  </div>;
  if (req.error) return <LoadError onRetry={req.reload}>Could not load notice activity.</LoadError>;
  if (!req.data || req.refreshing) return <p role="status">Checking past notices…</p>;
  const actions = check ? req.data.actions.filter(a => a.id === check.id) : req.data.actions;
  return <div className="grid gap-3 mt-3 text-sm">
    <div className="flex flex-wrap gap-2 items-center justify-between">
      <h3 className="ws-h2">Recent notices</h3>
      <button type="button" className={quiet} disabled={busy || req.refreshing} onClick={() => { setConfirm(''); req.reload(); }}>Refresh notices</button>
    </div>
    {message && <p role="status">{message}</p>}
    {check && <div className="ws-notice grid gap-2">
      <p role="status">{latestOutcome(actions[0])}</p>
      <button type="button" className={quiet + ' justify-self-start'} onClick={() => setCheck(null)}>Show all notices</button>
    </div>}
    {!actions.length ? !check && <p>No notices recorded yet.</p> : <ul className="grid gap-3">
      {actions.map(a => <li key={a.id} className="grid gap-1">
        <strong>{status[a.status]} · {a.recipient}</strong>
        <p>{rule.key === 'workspace.invitationWaiting' ? 'Invitation for ' : 'Access for '}{a.subject}</p>
        <p>{a.reason}</p>
        <p className="ws-item-sub">{time(a.at)} · Version {a.version} · {a.attempts} {a.attempts === 1 ? 'attempt' : 'attempts'}{a.manual && ' · Manual retry'}</p>
        {a.status === 'FAILED' && !a.retryable && <p>{a.attempts >= 3 ? 'The retry limit was reached. Contact support.' : 'Check the current version and whether the rule is paused.'}</p>}
        {!check && rule.on && a.retryable && (confirm === a.id ? <>
          <p>Check again and post only this notice to {a.recipient} if it still applies?</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={primary} disabled={busy} onClick={() => retry(a)}>{busy ? 'Checking…' : 'Retry this notice'}</button>
            <button type="button" className={quiet} disabled={busy} onClick={() => setConfirm('')}>Cancel</button>
          </div>
        </> : <button type="button" className={quiet + ' justify-self-start'} disabled={busy || req.refreshing} onClick={() => setConfirm(a.id)}>Review retry</button>)}
      </li>)}
    </ul>}
    {!check && req.data.history?.length > 0 && <details>
      <summary className="cursor-pointer">Daily posting history</summary>
      <ul className="mt-2 grid gap-1">{req.data.history.map(h => <li key={h.on}>
        {h.on} · {h.count} posted · {h.recipients.join(', ')}
      </li>)}</ul>
    </details>}
    {!check && <>
      <h3 className="ws-h2">Rule versions</h3>
      {!req.data.versions.length ? <p>No changes recorded yet.</p> : <ul className="grid gap-2">
        {req.data.versions.map(v => <li key={v.version}>
          <strong>Version {v.version} · {v.on ? 'On' : 'Paused'}</strong>
          <p>{days(v.n)} · {v.to?.join(', ') || 'Invitation sender'} · {time(v.at)}</p>
        </li>)}
      </ul>}
    </>}
  </div>;
}

function Editor({ rule, users, company, busy, onSave, reload, close }) {
  const [n, setDays] = useState(String(rule.n));
  const [to, setTo] = useState(rule.to?.filter(t => !t.gone).map(t => t.value));
  const [preview, setPreview] = useState(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const valid = Number.isInteger(Number(n)) && Number(n) >= rule.range.min && Number(n) <= rule.range.max;
  const draft = { n: Number(n), ...(to && { to }) };
  const changed = !rule.on || draft.n !== rule.n || (to && to.join() !== rule.to.map(t => t.value).join());
  async function check() {
    if (busy || pending || !valid || to?.length === 0) return;
    setPending(true);
    setError('');
    setPreview(null);
    try {
      setPreview(await request(company, rule.key, 'preview', draft));
    } catch (err) { setError(errorWords(err, 'preview this reminder')); }
    finally { setPending(false); }
  }
  const stale = preview && preview.version !== rule.version;
  return <div className="mt-3 grid gap-3 text-sm">
    <fieldset disabled={busy || pending} className="grid gap-3 min-w-0" onChange={() => { setPreview(null); setError(''); }}>
      <legend className="sr-only">Reminder settings</legend>
      <label className="ws-field">
        <span>{to ? 'Days before access ends' : 'Days after the latest invitation request'}</span>
        <input className="ui-input max-w-32" type="number" min={rule.range.min} max={rule.range.max} value={n} onChange={e => setDays(e.target.value)} />
      </label>
      {!valid && <p role="alert">Enter a whole number from {rule.range.min} to {rule.range.max}.</p>}
      {to && <fieldset className="grid gap-2 min-w-0">
        <legend className="font-semibold mb-1">Who should see the notice?</legend>
        <div className="grid gap-1 max-h-48 overflow-y-auto p-1">
          {[{ value: 'OWNER', name: 'Company owner' }, ...users.map(u => ({ value: 'PERSON:' + u.id, name: u.name }))].map(u =>
            <label className="flex gap-2 items-center py-1" key={u.value}>
              <input type="checkbox" checked={to.includes(u.value)} disabled={!to.includes(u.value) && to.length >= 10}
                onChange={e => setTo(e.target.checked ? [...to, u.value] : to.filter(t => t !== u.value))} />{u.name}
            </label>)}
        </div>
        {to.length === 0 && <p role="alert">Choose at least one recipient.</p>}
        <p>If nobody selected is available, the company owner gets the notice.</p>
      </fieldset>}
      <div className="flex gap-2 flex-wrap">
        <button type="button" className={quiet} disabled={!valid || to?.length === 0} onClick={check}>{pending ? 'Checking…' : 'Preview notices'}</button>
        <button type="button" className={quiet} onClick={close}>Cancel</button>
      </div>
    </fieldset>
    {error && <p role="alert">{error}</p>}
    {stale ? <LoadError onRetry={reload}>The saved rule changed. Reload it before publishing.</LoadError> : preview && <>
      <div className="ws-notice grid gap-2">
        <strong role="status">{preview.company} · {preview.total} {preview.total === 1 ? 'notice' : 'notices'} would be posted now</strong>
        <p>Preview only. Nothing has been posted. CLOR checks again each morning and skips closed or changed records.</p>
        {preview.skips.sample > 0 && <p>Sample companies receive no notices.</p>}
        <p>Excluded · {preview.skips.notified} already posted · {preview.skips.muted} muted · {preview.skips.exhausted} at the retry limit</p>
        {preview.invitationDelivery && preview.total > 0 && <div role="group" aria-label="Invitation email status" className="grid gap-1">
          <strong>Invitation email status</strong>
          <p>{preview.invitationDelivery.stopped} stopped · {preview.invitationDelivery.unknown} unconfirmed · {preview.invitationDelivery.waiting} pending · {preview.invitationDelivery.sent} sent to the email service</p>
          <p>Counted once per reminder. A posted reminder does not confirm the email arrived. Check the latest request in Members → Invited.</p>
        </div>}
        {preview.total > 10 && <p>Showing the first 10 notices.</p>}
        {preview.sample.map((s, i) => <div key={i} className="grid gap-1">
          <strong>For {s.recipient}</strong><p>{s.title}</p><p>{s.body}</p>
        </div>)}
      </div>
      {changed ? <button type="button" className={primary + ' justify-self-start'} disabled={busy}
        onClick={() => onSave(rule.key, { ...draft, on: true, version: rule.version })}>
        {busy ? 'Publishing…' : 'Publish version ' + (rule.version + 1)}
      </button> : <p>The published settings already match this preview.</p>}
    </>}
  </div>;
}

export default function ReminderRule({ rule, users, canEdit, busy, error, onSave, reload, checkingBlocked }) {
  const [open, setOpen] = useState('');
  const [company] = useState(orgId);
  const invite = rule.key === 'workspace.invitationWaiting';
  const label = invite ? 'Unanswered invitations' : 'Outside access ending';
  const toggle = name => setOpen(open === name ? '' : name);
  const save = (key, patch) => {
    if (busy || error) return;
    if (company !== orgId()) return reload();
    setOpen('');
    return onSave(key, patch);
  };
  return <li className="ui-automation-rule text-sm" aria-label={label}>
    <div className="flex flex-wrap justify-between items-baseline gap-2">
      <h3 className="ws-h2">{label}</h3>
      <strong>{rule.on ? 'On' : rule.version ? 'Paused' : 'Off'}{rule.version > 0 && ' · Version ' + rule.version}</strong>
    </div>
    <p className="mt-1">{invite
      ? 'After ' + days(rule.n) + ', remind the sender in CLOR. If they have left, tell the owner. The invitee gets no message.'
      : 'Remind ' + rule.to?.map(t => t.value === 'OWNER' ? 'the owner' : t.label || 'a selected person').join(', ') + ' in CLOR ' + days(rule.n) + ' before access ends. This does not extend access.'}</p>
    <p className="ws-item-sub">{rule.on ? 'Next check · ' + (rule.nextRun || 'Every morning') : 'No notices while this rule is off.'}</p>
    {canEdit && error && <div className="ws-notice grid gap-2 mt-2">
      <p role="alert">{error}</p>
      <p>Check whether the rule is on or paused and review its version in Activity. Checking the saved rule does not publish or retry a notice.</p>
      <button type="button" className={quiet + ' justify-self-start'} disabled={busy || checkingBlocked} onClick={reload}>Check saved rule</button>
    </div>}
    {canEdit && !error && <>
      <div className="flex flex-wrap gap-2 mt-2">
        <button type="button" className={quiet} disabled={busy} aria-expanded={open === 'edit'} onClick={() => toggle('edit')}>Review settings</button>
        <button type="button" className={quiet} disabled={busy} aria-expanded={open === 'activity'} onClick={() => toggle('activity')}>Activity</button>
        {rule.on && <button type="button" className={quiet} disabled={busy} aria-expanded={open === 'pause'} onClick={() => toggle('pause')}>Pause rule</button>}
      </div>
      {busy && <p role="status">Saving rule…</p>}
      {open === 'pause' && <div className="ws-notice grid gap-2 mt-2" role="group" aria-label="Review pause">
        <strong>Pause {invite ? 'invitation' : 'outside access'} reminders?</strong>
        <p>{invite ? 'Senders will stop getting reminders about unanswered invitations. This leaves existing invitations unchanged.'
          : 'The selected people will stop getting reminders. Outside access will still end at the agreed time.'}</p>
        <p>To resume, open Review settings, preview the notices and publish the next version.</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={quiet} disabled={busy} onClick={() => setOpen('')}>Keep rule on</button>
          <button type="button" className={primary} disabled={busy} onClick={() => save(rule.key, { on: false, version: rule.version })}>Confirm pause</button>
        </div>
      </div>}
      {open === 'edit' && <Editor {...{ rule, users, company, busy, reload }} onSave={save} close={() => setOpen('')} />}
      {open === 'activity' && <Activity rule={rule} company={company} />}
    </>}
  </li>;
}
