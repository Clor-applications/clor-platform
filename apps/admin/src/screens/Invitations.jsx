import AdminImport from './AdminImport';
import { useInvitationForm } from './useInvitationForm';
import { ROLE_LABEL } from './invitationRoles';
import { ListSkeleton, ListMessage } from '@ui/components/ui/ListFeedback';
import React, { useCallback, useEffect, useState } from 'react';
import { Plus, RotateCw, Send, XCircle } from '@ui/components/ui/lineIcons';

import { listInvitations, resendInvitation, revokeInvitation } from '@platform/admin/account';
import { confirmDialog } from '@ui/components/ui/notify';
import { PageHead, WsDrawer } from './wsKit';
import { CountLine } from '@ui/components/ui/CountLine';
import './workspace.css';
import './ws-security.css';
import { errorWords } from '@ui/utils/errorWords';

/**
 * Workspace → Invitations (W-3).
 *
 * Inviting replaces "an administrator types a password for somebody else":
 * the person gets a link and chooses their own. The form says in plain words
 * what the person will get before it is sent (the access preview), and the
 * list shows every invitation's state with resend and revoke.
 *
 * The server decides everything shown here: who may invite (owners and
 * administrators), which roles may be given (never owner), and whether the
 * companies are the account's. This screen only asks and reports.
 */

const STATUS = {
  PENDING: ['Invited', 'ws-pill ws-pill--warn'],
  ACCEPTED: ['Joined', 'ws-pill ws-pill--ok'],
  REVOKED: ['Withdrawn', 'ws-pill ws-pill--neutral'],
  EXPIRED: ['Expired', 'ws-pill ws-pill--neutral'],
};
const day = (d) => (d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '');

export default function Invitations({ tenant, companies = [], params }) {
  const companyNames = new Map([...(tenant ? [tenant] : []), ...companies].map((company) => [company.id, company.name]));
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  const [importing, setImporting] = useState(false);
  const [loadError, setLoadError] = useState('');
  /* The row action that is out, as `${id}:resend` or `${id}:withdraw`: that row's buttons wait, nothing is sent twice. */
  const [rowBusy, setRowBusy] = useState('');
  const [notice, setNotice] = useState('');
  const [inviting, setInviting] = useState(false);
  const load = useCallback(() => {
    listInvitations()
      .then((r) => {
        setRows(r?.invitations || []);
        setLoadError('');
      })
      .catch((e) => {
        /* Not an empty list: "No invitations yet" after a failed read invited sending them all again. */
        setLoadError(errorWords(e, 'load the invitations'));
      });
  }, []);
  useEffect(load, [load]);

  const invitation = useInvitationForm({
    tenant, companies, open: inviting, close: () => setInviting(false),
    onSent: (message) => { setNotice(message); setInviting(false); load(); },
  });

  const act = async (fn, id, key, done) => {
    if (rowBusy) return;
    setError('');
    setNotice('');
    setRowBusy(`${id}:${key}`);
    try {
      await fn(id);
      setNotice(done);
      load();
    } catch (err) {
      setError(errorWords(err, 'make the change'));
    } finally {
      setRowBusy('');
    }
  };
  const withdraw = async (r) => {
    if (!(await confirmDialog({ title: `Withdraw the invitation to ${r.email}?`, message: 'Their link stops working; you can invite them again.', confirmLabel: 'Withdraw invitation', tone: 'danger' }))) return;
    act(revokeInvitation, r.id, 'withdraw', `Withdrew the invitation to ${r.email}.`);
  };

  const count = (st) => (rows || []).filter((r) => r.status === st).length;
  /* Round 60 pendinginvites A: everyone who has not joined yet, one list, sent again one by one or all at once. */
  const [onlyWaiting, setOnlyWaiting] = useState(false);
  const notJoined = (rows || []).filter((r) => r.status === 'PENDING' || r.status === 'EXPIRED');
  /* From the search bar: one invited address, shown alone until "Show all". */
  const [onlyEmail, setOnlyEmail] = useState(() => (typeof params?.email === 'string' ? params.email.toLowerCase() : ''));
  const one = onlyEmail ? (rows || []).filter((r) => String(r.email || '').toLowerCase() === onlyEmail) : [];
  const [pendingOnly, setPendingOnly] = useState(params?.status === 'PENDING');
  const shown = pendingOnly ? (rows || []).filter(row => row.status === 'PENDING') : one.length ? one : onlyWaiting ? notJoined : rows || [];
  const [sendingAll, setSendingAll] = useState(false);
  const sendAll = async () => {
    if (!notJoined.length || sendingAll) return;
    setSendingAll(true);
    setError('');
    setNotice('');
    let sent = 0;
    const failed = [];
    for (const r of notJoined) {
      try {
        await resendInvitation(r.id);
        sent += 1;
      } catch {
        failed.push(r.email);
      }
    }
    setSendingAll(false);
    if (sent) setNotice(`Sent again to ${sent === 1 ? 'one person' : `${sent} people`}.`);
    if (failed.length) setError(`Not sent to ${failed.join(', ')}. Try them one by one.`);
    load();
  };

  return (
    <div className="ws">
      <div className="ws-inner">
        <PageHead
          crumbs={['Users & access', 'Invitations']} scope="account"
          title="Invitations"
          description="People invited to this account. They choose their own password; a link lasts 7 days."
          actions={<>
            {tenant?.id && rows && !loadError && <button className="ws-btn ws-btn--quiet" onClick={() => setImporting(true)}>Import invitations</button>}
            <button type="button" className="ws-btn ws-btn--primary" onClick={() => { setInviting(true); setNotice(''); setError(''); }}>
              <Plus size={16} aria-hidden="true" /> Invite people
            </button>
          </>}
        />
        {importing && tenant?.id && <AdminImport key={tenant.id} kind="invitations" orgId={tenant.id} companyName={tenant.name} onClose={() => setImporting(false)} onChange={load} />}

        {rows?.length ? (
          <CountLine label="Invitation figures" items={[
            { key: 'waiting', label: 'waiting', value: count('PENDING') },
            { key: 'joined', label: 'joined', value: count('ACCEPTED') },
            { key: 'expired', label: 'expired, resend to try again', value: count('EXPIRED'), tone: 'warn' },
          ]} />
        ) : null}

        {!pendingOnly && notJoined.length ? (
          /* Tabs in their own colours, as on the Inbox (owner, 19 Nov 2026); the resend is a link at the end. */
          <div className="ws-filters ws-filters--one-row" role="group" aria-label="People who have not joined">
            <div className="ws-tabs ws-tone-tabs">
              <button type="button" className="ws-tab" style={{ '--tab': 'var(--cat-1)' }} aria-pressed={!onlyWaiting} onClick={() => setOnlyWaiting(false)}>
                All <span className="ws-tone-count">{rows.length}</span>
              </button>
              <button type="button" className="ws-tab" style={{ '--tab': 'var(--cat-3)' }} aria-pressed={onlyWaiting} onClick={() => setOnlyWaiting(true)}>
                Not joined yet <span className="ws-tone-count">{notJoined.length}</span>
              </button>
            </div>
            <button type="button" className="ws-row-link ws-filters-end" disabled={sendingAll} onClick={sendAll}>
              <Send size={14} aria-hidden="true" /> {sendingAll ? 'Sending…' : notJoined.length === 1 ? 'Send again' : `Send again to all ${notJoined.length}`}
            </button>
          </div>
        ) : null}

        {pendingOnly && rows && <p className="ws-item-sub" role="status">
          {shown.length ? 'Showing pending invitations.' : 'No pending invitations.'}{' '}
          <button type="button" className="ws-row-link" onClick={() => setPendingOnly(false)}>Show all invitations</button>
        </p>}
        {!pendingOnly && one.length ? (
          <p className="ws-item-sub" role="status">
            Showing {one[0].email} only. <button type="button" className="ws-row-link" onClick={() => setOnlyEmail('')}>Show all</button>
          </p>
        ) : null}

        {notice ? <p role="status" className="ws-notice">{notice}</p> : null}
        {error && !inviting ? <p role="alert" className="text-sm" style={{ color: 'rgb(var(--ws-danger))' }}>{error}</p> : null}

        {rows === null && loadError ? (
          <ListMessage error title="Couldn’t load invitations" onAction={() => { setLoadError(''); load(); }}>{loadError}</ListMessage>
        ) : rows === null ? (
          <ListSkeleton label="Loading invitations…" />
        ) : pendingOnly && !shown.length ? null : onlyWaiting && !one.length && notJoined.length === 0 ? (
          <p className="ws-item-sub">Everyone invited has joined. <button type="button" className="ws-row-link" onClick={() => setOnlyWaiting(false)}>Show all</button></p>
        ) : rows.length === 0 ? (
          <ListMessage empty title="No invitations yet." action="Invite the first person"
            onAction={() => { setInviting(true); setNotice(''); setError(''); }} />
        ) : (
          <div className="ws-table-wrap">
            <table className="ws-table ws-people-table ws-invitations">
              <caption className="sr-only">Invitations sent</caption>
              <thead>
                <tr>
                  <th>Email</th>
                  <th>Account role</th>
                  <th>Companies</th>
                  <th>Status</th>
                  <th>When</th>
                  <th><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => {
                  const [label, pill] = STATUS[r.status] || [r.status, 'ws-pill'];
                  const open = r.status === 'PENDING' || r.status === 'EXPIRED';
                  const assigned = Array.isArray(r.companies) ? r.companies.map((c) => c.name || c.orgId) : (r.grants || []).map((g) => companyNames.get(g.orgId) || g.orgId);
                  return (
                    <tr key={r.id}>
                      <td><strong style={{ fontWeight: 600 }}>{r.email}</strong></td>
                      <td>{ROLE_LABEL[r.accountRole] || r.accountRole}</td>
                      <td>{assigned.length ? assigned.join(', ') : '—'}</td>
                      <td>{r.status === 'ACCEPTED' ? <span className="sr-only">{label}</span> : <span className={pill}>{label}</span>}</td>
                      <td>{r.status === 'ACCEPTED' ? `Joined ${day(r.acceptedAt)}` : r.status === 'PENDING' ? <>{r.lastSentAt ? <span className="block">Invited {day(r.lastSentAt)}</span> : null}<span className="ws-cell-sub">Expires {day(r.expiresAt)}</span></> : `Sent ${day(r.lastSentAt)}`}</td>
                      <td className="num">
                        {open ? (
                          <span className="inline-flex flex-wrap gap-x-4">
                            <button type="button" className="ws-row-link" disabled={Boolean(rowBusy) || sendingAll} aria-busy={rowBusy === `${r.id}:resend` || undefined} onClick={() => act(resendInvitation, r.id, 'resend', `Sent again to ${r.email}.`)}>
                              <RotateCw size={14} aria-hidden="true" /> {rowBusy === `${r.id}:resend` ? 'Sending…' : 'Resend'}
                            </button>
                            <button type="button" className="ws-row-link ws-row-link--danger" disabled={Boolean(rowBusy) || sendingAll} aria-busy={rowBusy === `${r.id}:withdraw` || undefined} onClick={() => withdraw(r)}>
                              <XCircle size={14} aria-hidden="true" /> {rowBusy === `${r.id}:withdraw` ? 'Withdrawing…' : 'Withdraw'}
                            </button>
                          </span>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <WsDrawer
        open={inviting}
        onClose={() => setInviting(false)}
        dirty={invitation.dirty}
        busy={invitation.busy}
        title="Invite people"
        description="They choose their own password. The link expires in 7 days."
        actions={invitation.actions}
      >
        {invitation.body}
      </WsDrawer>
    </div>
  );
}
