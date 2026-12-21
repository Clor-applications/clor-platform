import InvitationReview from './InvitationReview';
import { invitationDeliveryLabel } from '@platform/admin/invitationDelivery';
import AdminImport from './AdminImport';
import { useInvitationForm } from './useInvitationForm';
import { ROLE_LABEL } from './invitationRoles';
import { ListSkeleton, ListMessage } from '@ui/components/ui/ListFeedback';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Plus, RotateCw, Send, XCircle } from '@ui/components/ui/lineIcons';

import { listInvitations, revokeInvitation } from '@platform/admin/account';
import { confirmDialog } from '@ui/components/ui/notify';
import { PageHead, WsDrawer } from './wsKit';
import { CountLine } from '@ui/components/ui/CountLine';
import './workspace.css';
import './ws-security.css';
import { dayTimeText, errorWords } from '@ui/utils/errorWords';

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
const day = (d) => (d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : '');

export default function Invitations(props) {
  // A new account or search must start with a fresh list and selection.
  const { tenant, params } = props;
  return <InvitationList key={JSON.stringify([tenant?.accountId, tenant?.id, params?.email, params?.status])} {...props} />;
}

function InvitationList({ tenant, companies = [], params }) {
  const companyNames = new Map([...(tenant ? [tenant] : []), ...companies].map((company) => [company.id, company.name]));
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  const [importing, setImporting] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [rowBusy, setRowBusy] = useState('');
  const [notice, setNotice] = useState('');
  const [inviting, setInviting] = useState(false);
  const [review, setReview] = useState(null);
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(true);
  const request = useRef(0);
  const load = useCallback(async () => {
    const attempt = ++request.current;
    setLoading(true);
    setLoadError('');
    try {
      const latest = await listInvitations();
      if (!Array.isArray(latest?.invitations)) throw new Error();
      if (attempt === request.current) setRows(latest.invitations);
    } catch (e) {
      if (attempt === request.current) setLoadError(errorWords(e, 'load the invitations'));
    } finally {
      if (attempt === request.current) setLoading(false);
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const invitation = useInvitationForm({
    tenant, companies, open: inviting, close: () => setInviting(false),
    onSent: (message) => { setResult(null); setNotice(message); setInviting(false); load(); },
  });

  const disabled = loading || !!loadError || !!rowBusy || !!review;
  const withdraw = async (r) => {
    if (disabled || !(await confirmDialog({ title: `Withdraw the invitation to ${r.email}?`, message: 'Their link stops working. You can invite them again.', confirmLabel: 'Withdraw invitation', tone: 'danger' }))) return;
    setRowBusy(r.id);
    setResult(null);
    setError('');
    setNotice('');
    try {
      await revokeInvitation(r.id);
      setNotice('Withdrew the invitation to ' + r.email + '.');
    } catch {
      setError('Could not confirm withdrawal. Check the latest status before trying again.');
    } finally {
      setRowBusy('');
      load();
    }
  };

  const count = (st) => (rows || []).filter((r) => r.status === st).length;
  // Batch actions are always derived from the visible rows below.
  const [onlyWaiting, setOnlyWaiting] = useState(false);
  const notJoined = (rows || []).filter((r) => r.status === 'PENDING' || r.status === 'EXPIRED');
  /* From the search bar: one invited address, shown alone until "Show all". */
  const [onlyEmail, setOnlyEmail] = useState(() => (typeof params?.email === 'string' ? params.email.toLowerCase() : ''));
  const [pendingOnly, setPendingOnly] = useState(params?.status === 'PENDING');
  const shown = (rows || []).filter(r => (!onlyEmail || r.email.toLowerCase() === onlyEmail)
    && (!pendingOnly || r.status === 'PENDING') && (!onlyWaiting || ['PENDING', 'EXPIRED'].includes(r.status)));
  const recipients = shown.filter(r => ['PENDING', 'EXPIRED'].includes(r.status));
  const assigned = r => Array.isArray(r.companies) ? r.companies.map(c => c.name || 'Company unavailable')
    : (r.grants || []).map(g => companyNames.get(g.orgId) || 'Company unavailable');
  const begin = items => {
    if (disabled) return;
    setReview(items.map(r => ({ ...r, companyNames: assigned(r).join(', ') })));
    setResult(null);
    setNotice('');
    setError('');
  };
  const finish = outcome => {
    setReview(null);
    setResult(outcome);
    load();
  };

  return (
    <div className="ws ws-invite-page">
      <div className="ws-inner">
        <PageHead
          crumbs={['Users & access', 'Invitations']} scope="account"
          title="Invitations"
          description="People invited to this account choose their own password. Each link lasts 7 days."
          actions={<>
            {rows && <button className="ws-btn ws-btn--quiet" disabled={loading || !!rowBusy} onClick={load}>Refresh invitations</button>}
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

        {!onlyEmail && !pendingOnly && notJoined.length ? (
          <div className="ws-filters ws-filters--one-row" role="group" aria-label="People who have not joined">
            <div className="ws-tabs ws-tone-tabs">
              <button type="button" className="ws-tab" style={{ '--tab': 'var(--cat-1)' }} aria-pressed={!onlyWaiting} onClick={() => setOnlyWaiting(false)}>
                All <span className="ws-tone-count">{rows.length}</span>
              </button>
              <button type="button" className="ws-tab" style={{ '--tab': 'var(--cat-3)' }} aria-pressed={onlyWaiting} onClick={() => setOnlyWaiting(true)}>
                Not joined yet <span className="ws-tone-count">{notJoined.length}</span>
              </button>
            </div>
            {recipients.length > 1 && <button type="button" className="ws-row-link ws-filters-end" disabled={disabled} onClick={() => begin(recipients)}>
              <Send size={14} aria-hidden="true" /> Review {recipients.length} recipients
            </button>}
          </div>
        ) : null}

        {pendingOnly && rows && <p className="ws-item-sub" role="status">
          {shown.length ? 'Showing pending invitations.' : 'No pending invitations.'}{' '}
          <button type="button" className="ws-row-link" onClick={() => setPendingOnly(false)}>Show all invitations</button>
        </p>}
        {onlyEmail && rows ? (
          <p className="ws-item-sub" role="status">
            {shown.length ? 'Showing ' + onlyEmail + ' only.' : 'No matching invitations in this list.'} <button type="button" className="ws-row-link" onClick={() => { setOnlyEmail(''); setPendingOnly(false); }}>Show all</button>
          </p>
        ) : null}

        {review && <InvitationReview rows={review} onClose={() => setReview(null)} onFinish={finish} />}
        {rows?.length === 200 && <p className="ws-card-blurb">Showing up to the latest 200 invitations. Review only includes people in this list.</p>}
        {result && <div className="ws-notice" role="status">
          <strong>{result.sent.length} sent to the email service. {result.skipped ? result.skipped + ' skipped.' : ''}</strong>
          {result.sent.length > 0 && <details><summary>Addresses sent</summary><ul>{result.sent.map(email => <li key={email}>{email}</li>)}</ul></details>}
          {result.problems.length > 0 && <ul>{result.problems.map(message => <li key={message}>{message}</li>)}</ul>}
        </div>}
        {rows && loading && <p role="status">Refreshing invitations…</p>}
        {rows && loadError && <p role="alert">This list may be out of date. Refresh invitations before making changes.</p>}
        {notice ? <p role="status" className="ws-notice">{notice}</p> : null}
        {error && !inviting ? <p role="alert" className="text-sm" style={{ color: 'rgb(var(--ws-danger))' }}>{error}</p> : null}

        {rows === null && loadError ? (
          <ListMessage error title="Couldn’t load invitations" onAction={() => { setLoadError(''); load(); }}>{loadError}</ListMessage>
        ) : rows === null ? (
          <ListSkeleton label="Loading invitations…" />
        ) : (pendingOnly || onlyEmail) && !shown.length ? null : onlyWaiting && notJoined.length === 0 ? (
          <p className="ws-item-sub">No open invitations. <button type="button" className="ws-row-link" onClick={() => setOnlyWaiting(false)}>Show all</button></p>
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
                  return (
                    <tr key={r.id}>
                      <td><strong style={{ fontWeight: 600 }}>{r.email}</strong></td>
                      <td>{ROLE_LABEL[r.accountRole] || r.accountRole}</td>
                      <td>{assigned(r).join(', ') || '—'}</td>
                      <td>{r.status === 'ACCEPTED' ? <span className="sr-only">{label}</span> : <span className={pill}>{label}</span>}</td>
                      <td>{open ? <>
                        <span className="block">{r.status === 'PENDING' ? 'Invited' : 'Last request'} {dayTimeText(r.lastSentAt)} IST</span>
                        <span className="ws-cell-sub">{invitationDeliveryLabel(r.delivery)}</span>
                        {r.status === 'PENDING' && <span className="ws-cell-sub">Expires {dayTimeText(r.expiresAt)} IST</span>}
                      </> : r.status === 'ACCEPTED' ? 'Joined ' + day(r.acceptedAt) : 'Withdrawn ' + day(r.revokedAt)}</td>
                      <td className="num">
                        {open ? (
                          <span className="inline-flex flex-wrap gap-x-4">
                            <button type="button" className="ws-row-link" disabled={disabled} onClick={() => begin([r])}>
                              <RotateCw size={14} aria-hidden="true" /> Resend
                            </button>
                            <button type="button" className="ws-row-link ws-row-link--danger" disabled={disabled} aria-busy={rowBusy === r.id || undefined} onClick={() => withdraw(r)}>
                              <XCircle size={14} aria-hidden="true" /> {rowBusy === r.id ? 'Withdrawing…' : 'Withdraw'}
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
