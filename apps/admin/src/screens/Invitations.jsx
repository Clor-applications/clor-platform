import { Pagination } from '@ui/components/list/ListPageParts';
import InvitationReview from './InvitationReview';
import { invitationDeliveryLabel } from '@platform/admin/invitationDelivery';
import AdminImport from './AdminImport';
import { useInvitationForm } from './useInvitationForm';
import { ROLE_LABEL } from './invitationRoles';
import { ListSkeleton, ListMessage } from '@ui/components/ui/ListFeedback';
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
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
  const [filters, setFilters] = useState(() => ({
    view: params?.status === 'DELIVERY' ? 'delivery' : params?.status === 'PENDING' ? 'pending' : 'all',
    email: typeof params?.email === 'string' ? params.email.toLowerCase() : '',
    q: '', page: 1, pageSize: 25,
  }));
  const [query, setQuery] = useState('');
  const [data, setData] = useState(null);
  const [denied, setDenied] = useState(false);
  const rows = data?.invitations ?? null;
  const onlyWaiting = filters.view === 'open';
  const delivery = filters.view === 'delivery';
  const pendingOnly = delivery || filters.view === 'pending';
  const onlyEmail = filters.email;
  const editing = filters.q !== query.trim().toLowerCase();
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
  const invalidateReview = useCallback(() => { request.current++; }, []);
  const pageStart = useRef(null);
  const movingPage = useRef(false);
  useLayoutEffect(() => {
    if (movingPage.current && data) {
      movingPage.current = false;
      // The old pager unmounts while loading. Respect focus moved to Search or another control.
      if (document.activeElement === document.body) pageStart.current?.focus();
    }
  }, [data]);
  const hideInvitations = useCallback(() => {
    setDenied(true);
    setImporting(false);
    setInviting(false);
    setError('');
    setData(null);
    setResult(null);
    setNotice('');
    setReview(null);
  }, []);
  const load = useCallback(async () => {
    const attempt = ++request.current;
    setLoading(true);
    setLoadError('');
    try {
      const latest = await listInvitations(filters);
      if (!Array.isArray(latest?.invitations)) throw new Error();
      if (attempt === request.current) {
        setDenied(false);
        setData(latest);
        return latest;
      }
    } catch (e) {
      if (attempt === request.current) {
        if ([401, 403].includes(e?.status)) {
          hideInvitations();
        }
        setLoadError(errorWords(e, 'load the invitations'));
      }
    } finally {
      if (attempt === request.current) setLoading(false);
    }
  }, [filters, hideInvitations]);
  useEffect(() => {
    load();
    return invalidateReview;
  }, [load, invalidateReview]);

  const invitation = useInvitationForm({
    tenant, companies, open: inviting, close: () => setInviting(false),
    onSent: (message) => { setResult(null); setNotice(message); setInviting(false); load(); },
  });

  const disabled = loading || !!loadError || !!rowBusy || !!review || editing;
  const change = (next) => {
    movingPage.current = !!next.page || !!next.pageSize;
    invalidateReview();
    setData(null);
    setLoading(true);
    setLoadError('');
    setResult(null);
    setNotice('');
    setError('');
    setFilters(current => ({ ...current, page: 1, ...next }));
  };
  const search = value => {
    const q = value.trim().toLowerCase();
    setQuery(q);
    change({ q, email: '' });
  };
  const withdraw = async (r) => {
    if (disabled) return;
    if (!Number.isSafeInteger(r.sendCount) || r.sendCount < 1) {
      setError('Request number unavailable. Refresh invitations before withdrawing a link.');
      return;
    }
    const attempt = request.current;
    const details = [assigned(r).join(', '), ROLE_LABEL[r.accountRole] || r.accountRole, 'Request ' + r.sendCount,
      r.lastSentAt && dayTimeText(r.lastSentAt) + ' IST'].filter(Boolean).join(' · ');
    const confirmed = await confirmDialog({
      title: `Withdraw the invitation to ${r.email}?`,
      message: details + '. This link stops working. Existing member access stays the same. You can invite them again.',
      confirmLabel: 'Withdraw invitation', tone: 'danger',
    });
    if (!confirmed || request.current !== attempt) return;
    setRowBusy(r.id);
    setResult(null);
    setError('');
    setNotice('');
    const joined = 'This person already joined. Check their access in Members.';
    let uncertain = false;
    try {
      const receipt = await revokeInvitation(r.id, r.sendCount);
      if (attempt !== request.current) return;
      if (receipt?.revoked !== true || receipt.id !== r.id || receipt.sendCount !== r.sendCount) throw new Error();
      setNotice('Withdrew the invitation to ' + r.email + '.');
    } catch (e) {
      if (attempt !== request.current) return;
      if ([401, 403].includes(e?.status)) {
        hideInvitations();
        setLoadError('Access changed. Ask an account administrator to check the invitation.');
        return;
      }
      if (e?.code === 'ALREADY_ACCEPTED') {
        setError(joined);
      } else if (e?.status === 409 || e?.status === 404) {
        setError('The invitation changed. Check the latest request before withdrawing any link.');
      } else {
        uncertain = true;
        const check = pendingOnly ? 'Choose Show all invitations and search by email.'
          : onlyWaiting ? 'Choose All and search by email.' : 'Check invitation history before trying again.';
        setError('Could not confirm withdrawal. ' + check);
      }
    } finally {
      setRowBusy('');
    }
    const latest = await load();
    if (uncertain) {
      const reviewed = latest?.invitations.find(item => item.id === r.id && item.sendCount === r.sendCount);
      if (reviewed?.status === 'REVOKED') {
        setError('');
        setNotice('The reviewed link is withdrawn. Check for a separate invitation before sending another.');
      } else if (reviewed?.status === 'ACCEPTED') {
        setError(joined);
      }
    }
  };

  const count = st => data?.counts?.[st] ?? (rows || []).filter(r => r.status === st).length;
  const openCount = count('PENDING') + count('EXPIRED');
  const allCount = openCount + count('ACCEPTED') + count('REVOKED');
  // Keep exact-address drills and old service responses scoped on the client too.
  const shown = (rows || []).filter(r => (!onlyEmail || r.email.toLowerCase() === onlyEmail)
    && (!filters.q || r.email.toLowerCase().includes(filters.q))
    && (!delivery || (r.delivery !== 'sent' && (r.companies || r.grants || []).some(c => c.orgId === tenant?.id)))
    && (!pendingOnly || r.status === 'PENDING') && (!onlyWaiting || ['PENDING', 'EXPIRED'].includes(r.status)));
  const total = data?.total ?? shown.length;
  const page = data?.page ?? filters.page;
  const pageCount = Math.ceil(total / filters.pageSize);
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
          actions={!denied && <>
            {rows && <button className="ws-btn ws-btn--quiet" disabled={loading || !!rowBusy} onClick={load}>Refresh invitations</button>}
            {!delivery && tenant?.id && rows && !loadError && <button className="ws-btn ws-btn--quiet" onClick={() => setImporting(true)}>Import invitations</button>}
            {!delivery && <button type="button" className="ws-btn ws-btn--primary" onClick={() => { setInviting(true); setNotice(''); setError(''); }}>
              <Plus size={16} aria-hidden="true" /> Invite people
            </button>}
          </>}
        />
        {importing && tenant?.id && <AdminImport key={tenant.id} kind="invitations" orgId={tenant.id} companyName={tenant.name} onClose={() => setImporting(false)} onChange={load} />}

        {!denied && !onlyEmail && <form className="ws-invitation-search" role="search" aria-label="Invitation history"
          onSubmit={e => { e.preventDefault(); if (!loading && !rowBusy) search(query); }}>
          <input type="search" className="ui-input" aria-label="Search invitations by email" maxLength={254}
            placeholder="Search by email" value={query} onChange={e => setQuery(e.target.value)} />
          <button type="submit" className="ws-btn ws-btn--quiet" disabled={loading || !!rowBusy}>Search</button>
          {(query || filters.q) && <button type="button" className="ws-row-link" disabled={loading || !!rowBusy} onClick={() => search('')}>Clear search</button>}
        </form>}
        {!denied && editing && <p className="ws-item-sub" role="status">Choose Search to update the list before making changes.</p>}
        {!delivery && rows && allCount > 0 ? (
          <CountLine label="Invitation figures" items={[
            { key: 'waiting', label: 'waiting', value: count('PENDING') },
            { key: 'joined', label: 'joined', value: count('ACCEPTED') },
            { key: 'expired', label: 'expired, resend to try again', value: count('EXPIRED'), tone: 'warn' },
          ]} />
        ) : null}

        {!onlyEmail && !pendingOnly && rows && (openCount || onlyWaiting) ? (
          <div className="ws-filters ws-filters--one-row" role="group" aria-label="People who have not joined">
            <div className="ws-tabs ws-tone-tabs">
              <button type="button" className="ws-tab" style={{ '--tab': 'var(--cat-1)' }} aria-pressed={!onlyWaiting} disabled={disabled} onClick={() => change({ view: 'all' })}>
                All <span className="ws-tone-count">{allCount}</span>
              </button>
              <button type="button" className="ws-tab" style={{ '--tab': 'var(--cat-3)' }} aria-pressed={onlyWaiting} disabled={disabled} onClick={() => change({ view: 'open' })}>
                Not joined yet <span className="ws-tone-count">{openCount}</span>
              </button>
            </div>
            {recipients.length > 1 && <button type="button" className="ws-row-link ws-filters-end" disabled={disabled} onClick={() => begin(recipients)}>
              <Send size={14} aria-hidden="true" /> Review {recipients.length} recipients{pageCount > 1 ? ' on this page' : ''}
            </button>}
          </div>
        ) : null}

        {pendingOnly && rows && <p className="ws-item-sub" role="status">
          {delivery ? <><strong>{tenant?.name || 'This company'}</strong> · {shown.length
            ? 'Refresh to check delivery. Resending cancels the old link.'
            : filters.q ? 'No matching invitation emails.' : 'No invitation emails need checking for this company.'}</>
            : shown.length ? 'Showing pending invitations.' : filters.q ? 'No matching pending invitations.' : 'No pending invitations.'}{' '}
          <button type="button" className="ws-row-link" onClick={() => change({ view: 'all' })}>Show all invitations</button>
        </p>}
        {onlyEmail && rows ? (
          <p className="ws-item-sub" role="status">
            {shown.length ? 'Showing ' + onlyEmail + ' only.' : 'No matching invitations in this list.'} <button type="button" className="ws-row-link" onClick={() => change({ email: '', view: 'all' })}>Show all</button>
          </p>
        ) : null}

        {review && <InvitationReview rows={review} onClose={() => setReview(null)} onFinish={finish} />}
        {rows && !data?.counts && rows.length === 200 && <p className="ws-card-blurb">This list may be incomplete. Contact Support if an invitation is missing.</p>}
        {rows && filters.q && !pendingOnly && <p role="status" className="ws-item-sub">
          {total === 0 ? 'No matching invitations.' : total + (total === 1 ? ' matching invitation.' : ' matching invitations.')}
        </p>}
        {result && <div className="ws-notice" role="status">
          <strong>{result.sent.length} sent to the email service. {result.skipped ? result.skipped + ' skipped.' : ''}</strong>
          {result.sent.length > 0 && <details><summary>Addresses sent</summary><ul>{result.sent.map(email => <li key={email}>{email}</li>)}</ul></details>}
          {result.problems.length > 0 && <ul>{result.problems.map(message => <li key={message}>{message}</li>)}</ul>}
        </div>}
        {rows && loading && <p role="status">Refreshing invitations…</p>}
        {rows && loadError && <p role="alert">This list may be out of date. Refresh invitations before making changes.</p>}
        {notice ? <p role="status" className="ws-notice">{notice}</p> : null}
        {error && !inviting ? <p role="alert" className="text-sm" style={{ color: 'rgb(var(--ws-danger))' }}>{error}</p> : null}

        {rows && (pageCount > 1 || filters.pageSize !== 25) && <p ref={pageStart} tabIndex={-1} className="ws-item-sub">
          Page {page} of {Math.max(1, pageCount)}
        </p>}
        {rows === null && loadError ? (
          <ListMessage error title="Couldn’t load invitations" onAction={() => { setLoadError(''); load(); }}>{loadError}</ListMessage>
        ) : rows === null ? (
          <ListSkeleton label="Loading invitations…" />
        ) : (pendingOnly || onlyEmail || filters.q) && !shown.length ? null : onlyWaiting && openCount === 0 ? (
          <p className="ws-item-sub">No open invitations. <button type="button" className="ws-row-link" disabled={disabled} onClick={() => change({ view: 'all' })}>Show all</button></p>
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
                      <td><span className={pill}>{label}</span></td>
                      <td>{open ? <>
                        <span className="block">{r.status === 'PENDING' ? 'Invited' : 'Last request'} {dayTimeText(r.lastSentAt)} IST</span>
                        <span className="ws-cell-sub">{invitationDeliveryLabel(r.delivery)}</span>
                        {r.status === 'PENDING' && <span className="ws-cell-sub">Expires {dayTimeText(r.expiresAt)} IST</span>}
                      </> : r.status === 'ACCEPTED' ? 'Joined ' + day(r.acceptedAt) : 'Withdrawn ' + day(r.revokedAt)}</td>
                      <td className="num">
                        {open ? (
                          <span className="inline-flex flex-wrap gap-x-4">
                            {(!delivery || r.delivery !== 'waiting') && <button type="button" className="ws-row-link" disabled={disabled} onClick={() => begin([r])}>
                              <RotateCw size={14} aria-hidden="true" /> Resend
                            </button>}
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
        {rows && !disabled && (pageCount > 1 || filters.pageSize !== 25) && <Pagination
          className="ws-invitation-pages" total={total} page={page} perPage={filters.pageSize} pageCount={pageCount}
          onPage={target => change({ page: target })} onPerPage={pageSize => change({ pageSize })} noun="invitations" />}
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
