import React, { useCallback, useEffect, useState } from 'react';

import { notify } from '@ui/components/ui/notify';
import { PageHead, Panel, ago } from '../../apps/admin/src/screens/wsKit';
import { Err, Loading, ROLE, ROLE_CAN, ROLE_ORDER, ReasonDrawer, day, errorWords } from './kit';
import { opsAddOperator, opsChangeOperator, opsOperators, opsRemoveOperator, opsWithdrawInvite } from './api';

/**
 * Staff and roles (operator console, Trust): who at CLOR works on the console,
 * with which role, and whether their authenticator is set up. The owner
 * invites by email, changes roles and removes people. The server enforces the
 * roles; this screen only shows what each one may do.
 */
export function Staff({ me, go, onHandover }) {
  if (me?.role !== 'SUPER_ADMIN') return <p role="alert">Only owners can manage staff.</p>;
  return <StaffDirectory me={me} go={go} onHandover={onHandover} />;
}

function StaffDirectory({ me, go, onHandover }) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [act, setAct] = useState(null); // { kind: 'invite' | 'role' | 'remove' | 'withdraw', row, role }
  const [form, setForm] = useState({ email: '', role: 'SUPPORT' });
  const load = useCallback(() => {
    opsOperators()
      .then((r) => (setD(r), setError('')))
      .catch((e) => setError(errorWords(e, 'load the staff list')));
  }, []);
  useEffect(load, [load]);

  const run = async (reason) => {
    if (act.kind === 'invite') {
      if (duplicate || !emailOk) return;
      const r = await opsAddOperator({ email: form.email.trim(), role: form.role, reason });
      notify.success(r.invite ? `Invitation sent to ${form.email.trim()}. They become staff when they sign in with that address.` : `${form.email.trim()} is now ${ROLE[form.role]}. They set up an authenticator on first visit.`);
      setForm({ email: '', role: 'SUPPORT' });
    }
    if (act.kind === 'role') {
      await opsChangeOperator(act.row.userId, { role: act.role, reason });
      notify.success(`${act.row.name || act.row.email} is now ${ROLE[act.role]}.`);
    }
    if (act.kind === 'access') {
      await opsChangeOperator(act.row.userId, { active: !act.row.active, reason });
      notify.success(act.row.active ? 'Ops access paused.' : 'Ops access restored.');
    }
    if (act.kind === 'remove') {
      await opsRemoveOperator(act.row.userId, reason);
      notify.success(`${act.row.name || act.row.email} can no longer open Ops.`);
    }
    if (act.kind === 'withdraw') {
      await opsWithdrawInvite(act.row.id, reason);
      notify.success(`Invitation to ${act.row.email} withdrawn.`);
    }
    setAct(null);
    load();
  };

  const rows = d ? [...d.bootstrap.map((b) => ({ ...b, bootstrap: true, active: true })), ...d.operators] : [];
  const active = rows.filter(r => r.active);
  const query = search.trim().toLowerCase();
  const matches = r => [r.name, r.email, ROLE[r.role]].some(v => v?.toLowerCase().includes(query));
  const visible = rows.filter(r => matches(r) && (filter === 'all' || (filter === 'paused' ? !r.active : r.active && !r.authenticator)));
  const invites = filter === 'all' ? d?.invites.filter(matches) : [];
  const duplicate = [...rows, ...(d?.invites || [])].some(r => r.email.toLowerCase() === form.email.trim().toLowerCase());
  const name = act?.row ? act.row.name || act.row.email : '';
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim());
  const emailBad = Boolean(form.email.trim()) && !emailOk;
  return (
    <>
      <PageHead
        crumbs={['Trust']}
        title="Staff and roles"
        counts={d ? `${active.length} active · ${rows.length - active.length} paused${d.invites.length ? ` · ${d.invites.length} invited` : ''}` : null}
        actions={<>
          <button type="button" className="ws-btn ws-btn--quiet" onClick={onHandover}>Review handovers</button>
          <button type="button" className="ws-btn ws-btn--primary" disabled={!d} onClick={() => { setForm({ email: '', role: 'SUPPORT' }); setAct({ kind: 'invite' }); }}>Invite staff</button>
        </>}
      />
      <div className="ops-report-controls" role="search">
        <input className="ui-input" type="search" aria-label="Search staff" placeholder="Name, email or role" value={search} onChange={e => setSearch(e.target.value)} />
        <select className="ui-select" aria-label="Access filter" value={filter} onChange={e => setFilter(e.target.value)}>
          <option value="all">Everyone</option>
          <option value="setup">Needs authenticator</option>
          <option value="paused">Paused access</option>
        </select>
      </div>
      <Err onRetry={load}>{error}</Err>
      {!d ? (
        error ? null : <Loading />
      ) : !visible.length ? (invites?.length ? null : <p role="status">No matching staff.</p>) : (
        <div className="ws-table-wrap">
          <table className="ws-table ops-stack ops-queue-table">
            <caption className="sr-only">CLOR staff in Ops</caption>
            <thead>
              <tr>
                <th>Name</th>
                <th>Role</th>
                <th>Authenticator</th>
                <th>Last sign-in</th>
                <th><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {visible.map((r) => {
                const fixed = r.bootstrap || r.userId === me.user.id;
                return (
                  <tr key={r.userId}>
                    <td className="ops-primary">
                      <strong style={{ fontWeight: 600 }}>{r.name || '—'}</strong>
                      {r.userId === me.user.id ? <span className="ws-item-sub"> (you)</span> : null}
                      <div className="ws-item-sub">{r.email}</div>
                    </td>
                    <td data-label="Role">
                      {fixed || !r.active ? (
                        <span>
                          {ROLE[r.role] || r.role}
                          {!r.active && <span className="ws-pill ws-pill--warn" style={{ marginInlineStart: 6 }}>Paused</span>}
                          {r.bootstrap ? <span className="ws-item-sub" style={{ display: 'block' }}>set by engineering</span> : null}
                        </span>
                      ) : (
                        <select
                          className="ui-select"
                          style={{ width: 'auto' }}
                          aria-label={`Role of ${r.email}`}
                          value={r.role}
                          onChange={(e) => setAct({ kind: 'role', row: r, role: e.target.value })}
                        >
                          {ROLE_ORDER.map((k) => (
                            <option key={k} value={k}>{ROLE[k]}</option>
                          ))}
                        </select>
                      )}
                    </td>
                    <td data-label="Authenticator">{r.authenticator ? <span className="ws-pill ws-pill--ok">Set up</span> : <span className="ws-pill ws-pill--warn">Not yet</span>}</td>
                    <td data-label="Last sign-in">{r.lastLoginAt ? ago(r.lastLoginAt) : 'Never'}</td>
                    <td className="num ops-stack-actions">
                      <span className="ops-staff-actions">
                        {go && <button type="button" className="ws-name-link" onClick={() => go('audit', { operator: r.userId })}>View activity</button>}
                        {!fixed && <button type="button" className="ws-btn ws-btn--quiet ws-btn--small" onClick={() => setAct({ kind: 'access', row: r })}>{r.active ? 'Pause access' : 'Restore access'}</button>}
                        {!fixed && <button type="button" className="ws-btn ws-btn--quiet ws-btn--small" onClick={() => setAct({ kind: 'remove', row: r })}>Remove</button>}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {invites?.length ? (
        <Panel title="Invited, not signed in yet">
          <ul className="ws-list">
            {invites.map((i) => (
              <li key={i.id}>
                <div className="ws-item">
                  <span className="ws-item-text">
                    <span className="ws-item-title">{i.email}</span>
                    <span className="ws-item-sub">{ROLE[i.role] || i.role} · invited {day(i.since)}</span>
                  </span>
                  <button type="button" className="ws-btn ws-btn--quiet ws-btn--small" onClick={() => setAct({ kind: 'withdraw', row: i })}>Withdraw</button>
                </div>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}

      <Panel title="What each role can do">
        <dl className="ops-facts">
          {ROLE_ORDER.map((k) => (
            <React.Fragment key={k}>
              <dt>{ROLE[k]}</dt>
              <dd>{ROLE_CAN[k]}</dd>
            </React.Fragment>
          ))}
        </dl>
        <p className="ws-card-blurb" style={{ marginTop: 12 }}>Everybody signs in with an authenticator app, and is asked for a fresh code before any change.</p>
      </Panel>

      {act && <ReasonDrawer
        open
        title={{ access: act?.row?.active ? 'Pause access' : 'Restore access', invite: 'Invite staff', role: 'Change role', remove: 'Remove from Ops', withdraw: 'Withdraw the invitation' }[act?.kind] || ''}
        what={
          act?.kind === 'access'
            ? act.row.active ? act.row.email + ' will lose Ops access until an owner restores it.' : act.row.email + ' will regain Ops access as ' + ROLE[act.row.role] + '.'
            : act?.kind === 'invite'
            ? 'They receive an email. If they already use this address for CLOR, they join staff immediately. Otherwise they create a login and confirm their address first. They need an authenticator to open Ops.'
            : act?.kind === 'role'
              ? `${name} becomes ${ROLE[act.role]}: ${ROLE_CAN[act.role]}`
              : act?.kind === 'remove'
                ? `${name} can no longer open Ops. Their CLOR login stays.`
                : act?.kind === 'withdraw'
                  ? `The invitation to ${act.row.email} stops working.`
                  : ''
        }
        confirmLabel={{ access: act?.row?.active ? 'Pause access' : 'Restore access', invite: 'Send invitation', role: 'Change role', remove: 'Remove', withdraw: 'Withdraw' }[act?.kind] || ''}
        tone={act?.kind === 'remove' || act?.kind === 'withdraw' ? 'danger' : 'primary'}
        ready={act?.kind !== 'invite' || (emailOk && !duplicate)}
        dirty={act?.kind === 'invite' && (Boolean(form.email.trim()) || form.role !== 'SUPPORT')}
        onClose={() => setAct(null)}
        onConfirm={run}
      >
        {['access', 'remove', 'role'].includes(act.kind) && <p className="ws-notice">
          {act.kind === 'access' && !act.row.active
            ? 'They can resume work still in their name if their role allows it. Work someone else took stays with that person.'
            : 'Open work they can no longer handle appears in My work under Needs handover. Dates and notes stay in place. Choose Review handovers after saving to arrange cover.'}
        </p>}
        {act?.kind === 'invite' ? (
          <>
            <label className="grid gap-1">
              <span className="text-sm font-semibold">Email</span>
              <input
                className="ui-input"
                type="email"
                autoComplete="off"
                value={form.email}
                onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
                aria-invalid={emailBad || duplicate || undefined}
                aria-describedby={emailBad ? 'ops-staff-email-err' : undefined}
              />
              {emailBad ? <span id="ops-staff-email-err" className="text-xs" style={{ color: 'rgb(var(--ws-danger))' }}>Write a whole email address, such as name@clor.in.</span> : null}
            </label>
            {duplicate && <p role="alert">This address is already on staff or has a pending invitation.</p>}
            <fieldset className="grid gap-2">
              <legend className="text-sm font-semibold" style={{ marginBottom: 6 }}>Role</legend>
              {ROLE_ORDER.map((k) => (
                <label key={k} className="flex items-start gap-2">
                  <input type="radio" name="ops-role" value={k} checked={form.role === k} onChange={() => setForm((f) => ({ ...f, role: k }))} style={{ marginTop: 4 }} />
                  <span>
                    <strong style={{ fontWeight: 600 }}>{ROLE[k]}</strong>
                    <span className="ws-item-sub" style={{ display: 'block' }}>{ROLE_CAN[k]}</span>
                  </span>
                </label>
              ))}
            </fieldset>
          </>
        ) : null}
      </ReasonDrawer>}
    </>
  );
}
