import React, { useCallback, useEffect, useState } from 'react';
import OutsideAccessForm from './OutsideAccessForm';
import { listOutsideAccess } from '@platform/admin/outsideAccess';
import { actionLabel, STATUS, actionsFor, appsText, indiaTime } from './outsideAccessModel';
import { requestOpenScreen } from '@platform/context';
import { Plus } from '@ui/components/ui/lineIcons';
import { Avatar, Empty, Loading, PageHead, StatusPill } from './wsKit';
import { CountLine } from '@ui/components/ui/CountLine';
import './workspace.css';
import './ws-security.css';
import './ws-access.css';
import { errorWords } from '@ui/utils/errorWords';
import { usePermissions } from '@ui/permissions/usePermissions';

const DAY = 86400000;

/** The pill for a state, in the Workspace's words and tones. */
const PILL = { 'ui-pill-pos': 'ok', 'ui-pill-warn': 'warn', 'ui-pill-neutral': 'neutral' };

/** How outside access works, beside the grants (CLOR-04). */
const HOW = [
  ['Confirm the address', 'Use the email verified at their own firm. For a staff member, use Members instead.'],
  ['Limit access', 'Choose the branch by switching to it first. Select only the apps needed and set an end date in India.'],
  ['Choose a role', 'Open Review role, then Change role in Members. Tell the accountant which company to open. They use their own password.'],
  ['Check the end date', 'Change the date to extend access. A pause also needs Resume. End keeps the history and requires a new grant to return.'],
];
const SOON = 30 * DAY;

export default function OutsideAccess(props) {
  const { tenant, params, user } = props;
  return <GrantList key={JSON.stringify([tenant?.accountId, tenant?.id, tenant?.branchId, user?.id, params?.grant])} {...props} />;
}

function GrantList({ tenant, params }) {
  const { can } = usePermissions();
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState('');
  const [change, setChange] = useState(null);
  const [result, setResult] = useState('');
  const [check, setCheck] = useState(null);
  const [grant, setGrant] = useState(params?.grant || '');
  const [query, setQuery] = useState('');
  const [ending, setEnding] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const canManage = data && !tenant?.supportGrant && !data.readOnly && can('SETTINGS::Users::EDIT');
  const canInvite = canManage && data.branch?.id && tenant?.id && can('SETTINGS::Users::CREATE');
  const addAccountant = () => setChange({ action: 'add' });
  const reset = (id = '') => { setCheck(null); setResult(''); setGrant(id); setQuery(''); setEnding(false); };
  const load = useCallback(() => {
    setChange(null);
    setData(null);
    setFailed('');
    setAttempt(n => n + 1);
  }, []);
  useEffect(() => {
    let live = true;
    listOutsideAccess().then(r => {
      if (live) setData({ ...r, readAt: Date.now() });
    }).catch(e => { if (live) setFailed(errorWords(e, 'load accountant access')); });
    return () => { live = false; };
  }, [attempt]);
  const rows = data?.outsideAccess || [];
  const count = state => rows.filter(r => r.effective === state).length;
  const soon = r => r.effective === 'ACTIVE' && r.expiresAt && Date.parse(r.expiresAt) - data.readAt <= SOON;
  const endingSoon = rows.filter(soon).length;
  // A saved change can remove the person from the old filter, for example after a pause.
  // A new grant has no known id until the service responds. Never guess from a partial address.
  const matches = check && rows.filter(r => check.id ? r.id === check.id : r.person.email?.toLowerCase() === check.email);
  const visible = check ? (matches.length === 1 ? matches : []) : rows.filter(r => (!grant || grant === r.id) && (!ending || soon(r)) &&
    [r.person.name, r.person.email, r.from?.name].join(' ').toLowerCase().includes(query.trim().toLowerCase()));

  return (
    <div className="ws ws-accountants">
      <div className="ws-inner ws-board">
        <PageHead
          crumbs={['Users & access', 'Accountants']}
          title="Accountants"
          description="Give accountants and auditors access to selected apps in this company."
          actions={canInvite && !check ? (
            <button type="button" className="ws-btn ws-btn--primary" onClick={addAccountant}>
              <Plus size={16} aria-hidden="true" /> Add accountant
            </button>
          ) : null}
        />

        {data ? (
          <CountLine label="Outside access figures" items={[
            { key: 'active', label: 'active', value: count('ACTIVE') },
            { key: 'ending', label: 'ending within 30 days', value: endingSoon, tone: 'warn' },
            { key: 'paused', label: 'on pause', value: count('SUSPENDED') },
          ]} />
        ) : null}

        <div className="ws-layout">
          <section className="ws-flat ws-main" aria-labelledby="ws-grants-title">
            <h2 id="ws-grants-title" className="ws-h2">Grants</h2>
        {result && !change && <p role="status" className="ws-notice">{result}</p>}
        {failed ? (
          <div className="flex flex-wrap items-center gap-2 text-sm" role="alert">
            <span>{failed}</span>
            <button type="button" className="ws-btn ws-btn--quiet ws-btn--small" onClick={load}>Try again</button>
          </div>
        ) : !data ? (
          <Loading shape="rows" rows={3} label="Loading outside access…" />
        ) : <>
          {!canManage && <p className="text-sm">View only. Ask a company administrator to change outside access.</p>}
          {check ? <div className="ws-notice grid gap-2 text-sm">
            <p role="status">Requested action · {actionLabel[check.action]}. {visible.length
              ? 'Check the latest status below. Refreshing does not change access.'
              : 'Could not confirm one matching entry. Check the company with the administrator before trying again.'}</p>
            {visible.length > 0 && check.apps && <p>Requested apps · {appsText(check.apps)} · {indiaTime(check.ends)}</p>}
            <div className="flex flex-wrap gap-2">
              <button type="button" className="ws-btn ws-btn--quiet" onClick={load}>Check again</button>
              <button type="button" className="ws-btn ws-btn--quiet" onClick={() => reset()}>Show all</button>
            </div>
          </div> : grant ? <div className="flex flex-wrap items-center gap-2 text-sm">
            <span role="status">{visible.length ? 'Showing one accountant' : 'This entry is unavailable in this company. Check the company and your access.'}</span>
            <button type="button" className="ws-link" onClick={() => reset()}>Show all</button>
          </div> : rows.length > 0 && <div className="ws-accountant-search">
            <input type="search" className="ui-input" aria-label="Find an accountant" placeholder="Name, firm or email" value={query} onChange={e => setQuery(e.target.value)} />
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="ui-checkbox" checked={ending} onChange={e => setEnding(e.target.checked)} /> Ending within 30 days</label>
          </div>}
          {visible.length ? (
          <ul className="ws-grant-cards" aria-label="Outside access grants">
            {visible.map(r => {
              const [word, tone] = STATUS[r.effective] || ['—', 'ui-pill-neutral'];
              const name = r.person.name || r.person.email;
              const expired = r.expiresAt && Date.parse(r.expiresAt) <= data.readAt;
              const actions = r.status === 'REVOKED' && canInvite && data.mayRenew ? ['renew']
                : actionsFor(r).filter(a => !expired || !['resume', 'pause'].includes(a));
              return <li className="ws-grant-card" key={r.id}>
                <header>
                  <Avatar name={r.from?.name || name} />
                  <div><h3>{name}</h3><p className="ws-cell-sub">{[r.person.email !== name && r.person.email, r.from?.name && 'from ' + r.from.name].filter(Boolean).join(' · ')}</p></div>
                  <StatusPill tone={PILL[tone] || 'neutral'}>{word}</StatusPill>
                </header>
                <dl>
                  {r.branches?.length > 0 && <div><dt>Branches</dt><dd>{r.branches.join(', ')}</dd></div>}
                  <div><dt>App limit</dt><dd>{appsText(r.apps)}</dd></div>
                  <div><dt>Approved by</dt><dd><span>{r.grantedBy || 'Carried over'}</span> · {indiaTime(r.grantedAt)}</dd></div>
                  <div><dt>Ends</dt><dd>{r.expiresAt ? indiaTime(r.expiresAt) : 'No end'}</dd></div>
                </dl>
                {r.endedAt && r.status !== 'ACTIVE' && <p className="ws-cell-sub">{r.endedBy || 'Someone'}, {indiaTime(r.endedAt)}{r.reason ? ' — ' + r.reason : ''}</p>}
                {r.effective === 'ACTIVE' && r.hasRole === false && <p className="ws-notice">No role assigned. Choose Review role, then Change role in Members to finish setup.</p>}
                {expired && r.status !== 'REVOKED' && <p className="text-sm">The end date has passed. {r.status === 'SUSPENDED' ? 'Change the date, then resume.' : 'Changing the date restores access.'}</p>}
                {r.status === 'REVOKED' && !data.mayRenew && <p className="text-sm">A company administrator can grant access again after reviewing the roles.</p>}
                {!check && canManage && data.viewerId !== r.person.id && r.updatedAt ? <div className="ws-grant-actions">
                  {r.member !== false && <button type="button" className="ws-row-link" aria-label={'Review role for ' + name} onClick={() => requestOpenScreen('members', { member: r.person.id })}>Review role</button>}
                  {actions.map(a => (
                  <button key={a} type="button" className={`ws-row-link${a === 'end' ? ' ws-row-link--danger' : ''}`} aria-label={a === 'renew' ? 'Grant access again for ' + name : `${actionLabel[a]} access for ${name}`} onClick={() => setChange({ row: r, action: a })}>{actionLabel[a]}</button>
                ))}</div> : null}
              </li>;
            })}
          </ul>
        ) : !check && !grant && (rows.length
          ? <Empty compact action={{ label: 'Clear filters', onClick: () => reset() }}>No matching accountants.</Empty>
          : <Empty compact>No accountant or auditor has access yet.</Empty>)}
        </>}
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
        <OutsideAccessForm
          tenant={tenant}
          branch={data.branch}
          refresh={target => {
            reset();
            setCheck(target);
            load();
          }}
          action={change.action}
          row={change.row}
          apps={data.apps}
          onClose={() => setChange(null)}
          onDone={(message, id) => {
            if (id) reset(id);
            setResult(message);
            load();
          }}
        />
      ) : null}
    </div>
  );
}
