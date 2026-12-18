import React, { useCallback, useEffect, useState } from 'react';
import Modal from '@ui/components/ui/Modal';
import { notify } from '@ui/components/ui/notify';
import {
  changeOutsideAccess,
  endOutsideAccess,
  listOutsideAccess,
  pauseOutsideAccess,
  resumeOutsideAccess,
} from '@platform/admin/outsideAccess';
import { APP_LABEL, STATUS, actionsFor, appsText } from './outsideAccessModel';
import { requestOpenScreen } from '@platform/context';
import { Plus } from '@ui/components/ui/lineIcons';
import { Avatar, Empty, Loading, PageHead, StatusPill } from './wsKit';
import { CountLine } from '@ui/components/ui/CountLine';
import './workspace.css';
import './ws-security.css';
import './ws-access.css';
import { errorWords } from '@ui/utils/errorWords';
import { Button } from '@ui/components/ui/Primitives';
import { usePermissions } from '@ui/permissions/usePermissions';

/**
 * Workspace → Outside access (GAP-006).
 *
 * People from other accounts this company has let in — its accountant, an
 * auditor — with what each may use here, until when, and who granted it.
 * Pausing, changing or ending it takes effect on their next request. They are
 * added under Users; nobody changes their own access.
 */

const dateOf = (v) => (v ? new Date(v).toLocaleDateString('en-IN', { dateStyle: 'medium' }) : '—');
const DAY = 86_400_000;
const isoDay = (v) => (v ? new Date(v).toISOString().slice(0, 10) : '');
const ACTION_LABEL = { pause: 'Pause', resume: 'Resume', change: 'Change', end: 'End' };

/** Apps and end date, or a reason for pausing or ending. */
function Change({ action, row, apps, onDone, onClose }) {
  const [chosen, setChosen] = useState(row.apps || apps);
  const [until, setUntil] = useState(isoDay(row.expiresAt));
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const name = row.person.name || row.person.email;
  const toggle = (a) => setChosen((c) => (c.includes(a) ? c.filter((x) => x !== a) : [...c, a]));
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      if (action === 'change') {
        await changeOutsideAccess(row.id, { apps: chosen.length === apps.length ? null : chosen, expiresAt: until ? new Date(`${until}T23:59:59`).toISOString() : null });
        onDone('Changed.');
      }
      if (action === 'pause') {
        await pauseOutsideAccess(row.id, reason || null);
        onDone('Paused.');
      }
      if (action === 'end') {
        await endOutsideAccess(row.id, reason || null);
        onDone('Ended.');
      }
    } catch (err) {
      notify.error(errorWords(err, 'make the change'));
    } finally {
      setBusy(false);
    }
  };
  const words = {
    change: 'Takes effect on their next request.',
    pause: 'They are stopped at once and can be resumed.',
    end: 'Their access stops now.',
  }[action];
  return (
    <Modal title={`${ACTION_LABEL[action]} access for ${name}`} onClose={onClose} maxWidthClass="max-w-md">
      <form onSubmit={submit} className="ws space-y-3" style={{ minHeight: 0, padding: 0, background: 'none' }}>
        <p className="text-sm">{words}</p>
        {action === 'change' ? (
          <>
            <fieldset>
              <legend className="ui-label">May use</legend>
              {apps.map((a) => (
                <label key={a} className="flex items-center gap-2 py-0.5 text-sm">
                  <input type="checkbox" className="ui-checkbox" checked={chosen.includes(a)} onChange={() => toggle(a)} /> {APP_LABEL[a] || a}
                </label>
              ))}
              <p className="ui-caption">Their role decides what they can do in each app.</p>
            </fieldset>
            <label className="block"><span className="ui-label">Until</span>
              <input type="date" className="ui-input" min={isoDay(Date.now() + DAY)} value={until} onChange={(e) => setUntil(e.target.value)} />
              <span className="ui-caption block">Blank: until somebody ends it.</span>
            </label>
          </>
        ) : (
          <label className="block"><span className="ui-label">Why <span className="ui-caption">(optional)</span></span><input className="ui-input w-full" maxLength={150} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Kept in the history" /></label>
        )}
        <div className="flex gap-2">
          <Button plain className={`ws-btn ${action === 'end' ? 'ws-btn--danger' : 'ws-btn--primary'}`} loading={busy} disabled={(action === 'change' && !chosen.length)} type="submit">{ACTION_LABEL[action]}</Button>
          <button type="button" className="ws-btn ws-btn--quiet" onClick={onClose}>Cancel</button>
        </div>
      </form>
    </Modal>
  );
}

/** The pill for a state, in the Workspace's words and tones. */
const PILL = { 'ui-pill-pos': 'ok', 'ui-pill-warn': 'warn', 'ui-pill-neutral': 'neutral' };

/** How outside access works, beside the grants (CLOR-04). */
const HOW = [
  ['Scoped', 'Each grant is for this company only, and names the apps the firm may use. Their role decides what they can do there.'],
  ['Time-limited', 'Give a grant an end date and it stops on that day. Ending soon shows above, so you can extend it.'],
  ['On the record', 'Everything they do is in your audit log under their own name, never yours.'],
  ['Yours to end', 'Pause, change or end it at any time. Their history stays; their access does not.'],
];
const SOON = 30 * DAY;

export default function OutsideAccess({ accountRole, tenant }) {
  const { can } = usePermissions();
  const canInvite = !tenant?.supportGrant && (['OWNER', 'ADMIN'].includes(accountRole) || can('SETTINGS::Users::CREATE'));
  const canManage = !tenant?.supportGrant && can('SETTINGS::Users::EDIT');
  const addAccountant = () => requestOpenScreen('members', { add: 'people' });
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState('');
  const [change, setChange] = useState(null);

  const load = useCallback(() => {
    listOutsideAccess()
      .then((r) => {
        /* "Ending soon" is measured from when the list was read, not on every render. */
        setData({ ...r, readAt: Date.now() });
        setFailed('');
      })
      .catch((e) => setFailed(errorWords(e, 'load accountant access')));
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const act = async (row, action) => {
    if (action === 'resume') {
      await resumeOutsideAccess(row.id).then(() => notify.success('Resumed.')).catch((e) => notify.error(errorWords(e, 'resume it')));
      return load();
    }
    return setChange({ action, row });
  };
  const rows = data?.outsideAccess || [];
  const count = (state) => rows.filter((r) => r.effective === state).length;
  const endingSoon = rows.filter((r) => r.effective === 'ACTIVE' && r.expiresAt && Date.parse(r.expiresAt) - data.readAt < SOON).length;

  return (
    <div className="ws">
      <div className="ws-inner ws-board">
        <PageHead
          crumbs={['Users & access', 'Accountants']}
          title="Accountants"
          description="Let your CA firm or auditor work in this company with limited, time-bound access, separate from your staff."
          actions={canInvite ? (
            <button type="button" className="ws-btn ws-btn--primary" onClick={addAccountant}>
              <Plus size={16} aria-hidden="true" /> Add accountant
            </button>
          ) : null}
        />

        {data ? (
          <CountLine label="Outside access figures" items={[
            { key: 'active', label: 'with access now', value: count('ACTIVE') },
            { key: 'ending', label: 'ending within 30 days', value: endingSoon, tone: 'warn' },
            { key: 'paused', label: 'on pause', value: count('SUSPENDED') },
          ]} />
        ) : null}

        <div className="ws-layout">
          <section className="ws-flat ws-main" aria-labelledby="ws-grants-title">
            <h2 id="ws-grants-title" className="ws-h2">Grants</h2>
        {failed ? (
          <div className="flex flex-wrap items-center gap-2 text-sm" role="alert">
            <span>{failed}</span>
            <button type="button" className="ws-btn ws-btn--quiet ws-btn--small" onClick={load}>Try again</button>
          </div>
        ) : !data ? (
          <Loading shape="rows" rows={3} label="Loading outside access…" />
        ) : rows.length ? (
          <ul className="ws-grant-cards" aria-label="Outside access grants">
            {rows.map(r => {
              const [word, tone] = STATUS[r.effective] || ['—', 'ui-pill-neutral'];
              const name = r.person.name || r.person.email;
              return <li className="ws-grant-card" key={r.id}>
                <header>
                  <Avatar name={r.from?.name || name} />
                  <div><h3>{name}</h3><p className="ws-cell-sub">{[r.person.email !== name && r.person.email, r.from?.name && 'from ' + r.from.name].filter(Boolean).join(' · ')}</p></div>
                  <StatusPill tone={PILL[tone] || 'neutral'}>{word}</StatusPill>
                </header>
                <dl>
                  <div><dt>Can use</dt><dd>{appsText(r.apps)}</dd></div>
                  <div><dt>Approved by</dt><dd><span>{r.grantedBy || 'Carried over'}</span> · {dateOf(r.grantedAt)}</dd></div>
                  <div><dt>Ends</dt><dd>{r.expiresAt ? dateOf(r.expiresAt) : 'No end'}</dd></div>
                </dl>
                {r.endedAt && r.status !== 'ACTIVE' && <p className="ws-cell-sub">{r.endedBy || 'Someone'}, {dateOf(r.endedAt)}{r.reason ? ' — ' + r.reason : ''}</p>}
                {canManage ? <div className="ws-grant-actions">{actionsFor(r).map(a => (
                  <button key={a} type="button" className={`ws-row-link${a === 'end' ? ' ws-row-link--danger' : ''}`} aria-label={`${ACTION_LABEL[a]} access for ${name}`} onClick={() => act(r, a)}>{ACTION_LABEL[a]}</button>
                ))}</div> : null}
              </li>;
            })}
          </ul>
        ) : (
          <Empty compact action={canInvite ? { label: 'Add accountant', onClick: addAccountant } : null}>No accountant or auditor has access yet.</Empty>
        )}
          </section>
          <aside className="ws-flat ws-side" aria-labelledby="ws-how-title">
            <h2 id="ws-how-title" className="ws-h2">How it works</h2>
            <ol className="ws-steps-side">
              {HOW.map(([title, text], i) => (
                <li key={title}>
                  <span className="ws-step-num" aria-hidden="true">{i + 1}</span>
                  <span>
                    <strong>{title}</strong>
                    <p>{text}</p>
                  </span>
                </li>
              ))}
            </ol>
          </aside>
        </div>
      </div>

      {change ? (
        <Change
          action={change.action}
          row={change.row}
          apps={data?.apps || Object.keys(APP_LABEL)}
          onClose={() => setChange(null)}
          onDone={(message) => {
            setChange(null);
            notify.success(message);
            load();
          }}
        />
      ) : null}
    </div>
  );
}
