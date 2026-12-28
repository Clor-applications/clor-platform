import { changedList, reviewedRows, useDirectoryExport } from './useDirectoryExport';
import { indiaTime } from './outsideAccessModel';
import { downloadCsv } from '@ui/utils/csv';
import { isPrivileged, filterMembers, companiesIn } from './memberFilters';
import { ListSkeleton, ListMessage } from '@ui/components/ui/ListFeedback';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pagination, usePaged, useResetPage } from '@ui/components/list/ListPageParts';
import { ArrowUpRight, ChevronRight, Plus, Search, ShieldAlert, UserX } from '@ui/components/ui/lineIcons';

import { confirmDialog, notify } from '@ui/components/ui/notify';
import { lastSignedInLine } from '@ui/picks/round60';
import { accountPeople, memberAccess, reinstateMember, removeMemberFromCompany, setAccountRole, signOutMember, suspendMember } from '@platform/admin/account';
import { AppMark, AppTag, Avatar, FilterSelect, LoadError, Loading, PageHead, StatusPill, WsDrawer } from './wsKit';
import { CountLine } from '@ui/components/ui/CountLine';
import { PermissionButton } from '@ui/permissions/ActionGuard';
import { usePermissions } from '@ui/permissions/usePermissions';
import { deleteUser } from '@platform/admin/admin';
import { useCompanyUserForms } from './companyUserForms';
import AddPeople from './AddPeople';
import UserAccessPanel from './UserAccessPanel';
import SetupHandover from './SetupHandover';
import './workspace.css';
import './ws-access.css';
import './ws-security.css';
import { errorWords } from '@ui/utils/errorWords';
import { SelectField } from '@ui/components/ui/SelectField';

/* The colour icon an empty list shows: the one its menu item wears. */

/**
 * Workspace → Members (W-4): everyone in the account, with what they can
 * reach, and the separate things an administrator can do about it.
 *
 * The list is the server's computed effective access (the same resolution
 * every request uses), not the roles somebody remembers choosing. The detail
 * drawer answers the spec's questions: which companies, which apps, which
 * roles and why (given directly — by whom, when — or through a profile), and
 * which permissions are sensitive.
 *
 * Suspend (every company of the account), remove from one company, and the
 * account role are separate acts with separate reach. Deleting a person's
 * login is not offered. Every rule is the server's; a refusal is shown as it
 * says it.
 */

const ROLE_LABEL = { OWNER: 'Owner', ADMIN: 'Administrator', BILLING_ADMIN: 'Billing admin', MEMBER: 'Member' };
const APP_LABEL = { accounting: 'Books', payroll: 'Payroll', people: 'People', attendance: 'Attendance' };
const STATUS = { ACTIVE: { tone: 'ok', label: 'Active' }, SUSPENDED: { tone: 'danger', label: 'Suspended' }, LEFT: { tone: 'neutral', label: 'Left' } };
const day = (d) => (d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : 'Never');
function memberRoles(person, companyId) {
  const roles = new Map();
  for (const company of companiesIn(person, companyId)) {
    for (const { name } of company.roles || []) {
      if (name && !roles.has(name)) roles.set(name, { name, app: company.apps.length === 1 ? company.apps[0] : null });
    }
  }
  return [...roles.values()];
}

function branchWarning(issue) {
  if (issue === 'NO_ACTIVE_BRANCH') return 'No active branch assigned';
  if (issue === 'ROLE_ELSEWHERE') return 'App roles do not match assigned branches';
  return '';
}

function memberCsvRow(m, accountReach, companyId) {
  const companies = companiesIn(m, accountReach ? companyId : '');
  return {
    Name: m.name, Email: m.email, Username: m.username, 'Employee code': m.code,
    Access: m.home === 'outside' ? 'Outside' : accountReach ? ROLE_LABEL[m.accountRole] : '',
    Status: STATUS[m.status]?.label, Companies: companies.map(c => c.name).join('; '),
    Apps: [...new Set(companies.flatMap(c => c.apps))].map(x => APP_LABEL[x] || x).join('; '),
    Roles: [...new Set(companies.flatMap(c => c.roles.map(r => r.name)))].join('; '),
    ...(accountReach && { 'Branch check': companies.filter(c => c.branchIssue).map(c => c.name + ' — ' + branchWarning(c.branchIssue)).join('; ') }),
  };
}

function MemberPhoneRow({ person, roles, status, accountReach, companyId, selected, onOpen }) {
  const name = person.name || person.email || person.username;
  const outside = person.home === 'outside';
  const companyAdmin = companiesIn(person, companyId).some((company) => company.isAdmin);
  let roleSummary = roles.slice(0, 2).map((role) => role.name).join(' · ');
  if (!roleSummary) {
    roleSummary = companyAdmin ? 'Company admin' : 'No role';
    if (accountReach && person.accountRole === 'OWNER') roleSummary = 'Full access';
  }
  const checkBranch = companiesIn(person, companyId).some(c => c.branchIssue);
  const details = [person.code, checkBranch ? 'Check branch access' : roleSummary].filter(Boolean).join(' · ');

  return (
    <li>
      <button type="button" className="ws-member-list-open" aria-haspopup="dialog" data-selected={selected || undefined} onClick={() => onOpen(person)}>
        <Avatar name={name} />
        <span className="ws-member-list-name">{name}</span>
        <span className="ws-member-list-status">{status ? <StatusPill tone={status.tone}>{status.label}</StatusPill> : '—'}</span>
        <span className="ws-member-list-roles">
          {outside ? <StatusPill tone="neutral">Outside</StatusPill> : null}
          <span>{details}{roles.length > 2 ? ` (+${roles.length - 2} more)` : ''}</span>
        </span>
        <ChevronRight size={16} className="ws-member-list-chevron" aria-hidden="true" />
      </button>
    </li>
  );
}


/** The directory rows that pass the filters. */
/* What a link may ask this page to show: Home's "Review members" opens the admins without an authenticator, search opens one person. */
const RISKS = ['privileged', 'no2fa', 'branch'];
const COMPANY_CREATE = 'SETTINGS::Users::CREATE';
const COMPANY_EDIT = 'SETTINGS::Users::EDIT';
const COMPANY_DELETE = 'SETTINGS::Users::DELETE';
export default function Members({ params, tenant, openScreen, switchCompany, phoneLayout = false }) {
  const { can } = usePermissions();
  const [data, setData] = useState(null);
  const [adding, setAdding] = useState(false);
  const [showCompanyAccess, setShowCompanyAccess] = useState(false);
  const [error, setError] = useState('');
  /* A list that did not load says so and offers a retry: an empty list here invited re-inviting people who are already in. */
  const [loadError, setLoadError] = useState('');
  /* Which member action is out ('role', 'signout', 'suspend', 'reinstate', 'remove'): one at a time, so nothing is sent twice. */
  const [busy, setBusy] = useState('');
  const [filters, setFilters] = useState(() => ({
    q: typeof params?.q === 'string' ? params.q : '',
    status: Object.hasOwn(STATUS, params?.status) ? params.status : '',
    companyId: tenant?.id && params?.companyId === tenant.id ? tenant.id : '',
    app: '',
    role: '',
    risk: RISKS.includes(params?.risk) ? params.risk : '',
    auth: '',
  }));
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(25);
  const clearFilters = () => setFilters({ q: '', status: '', companyId: '', app: '', role: '', risk: '', auth: '' });
  const [openId, setOpenId] = useState('');
  const [detail, setDetail] = useState(null);
  const detailRequest = useRef(0);
  const [detailCompany, setDetailCompany] = useState('');
  const [notice, setNotice] = useState('');
  const accountReach = data?.reach === 'account';
  const visibleFilters = useMemo(() => (
    accountReach ? filters : { q: filters.q, status: filters.status, app: filters.app }
  ), [filters, accountReach]);
  const hasFilters = Object.values(visibleFilters).some(Boolean);
  const selected = data?.people.find((person) => person.userId === openId);
  const accountDetail = accountReach && selected?.home === 'own' && Boolean(selected.accountRole);

  const load = useCallback(() => (
    accountPeople()
      .then((d) => {
        if (!['account', 'company'].includes(d?.reach) || !Array.isArray(d.people)) throw new Error('The members list is unavailable.');
        setData(d);
        setLoadError('');
      })
      .catch((e) => {
        setLoadError(errorWords(e, 'load the members'));
      })
  ), []);
  useEffect(() => { load(); }, [load]);

  /* Only account members in account reach have the richer account drawer. */
  const openMember = (person, linkedCompany) => {
    const requestId = ++detailRequest.current;
    setOpenId(person.userId);
    setShowCompanyAccess(false);
    setDetail(null);
    const flagged = companiesIn(person, filters.companyId).filter(c => c.branchIssue);
    setDetailCompany(linkedCompany || filters.companyId || flagged.find(c => c.orgId === tenant?.id)?.orgId || flagged[0]?.orgId || '');
    setError('');
    setNotice('');
    if (accountReach && person.home === 'own' && person.accountRole) {
      memberAccess(person.userId)
        .then((access) => { if (detailRequest.current === requestId) setDetail(access); })
        .catch((e) => { if (detailRequest.current === requestId) setDetail({ error: errorWords(e, 'load this person’s access') }); });
    }
  };

  /* A link to one person (search, or another page) opens their access once the list is in. */
  const wanted = typeof params?.member === 'string' ? params.member : '';
  const openedFromLink = useRef(false);
  useEffect(() => {
    const person = data?.people.find((m) => m.userId === wanted);
    if (!person || openedFromLink.current) return;
    openedFromLink.current = true;
    openMember(person, tenant?.id);
    // Once, when the list arrives: openMember is made anew each render and must not re-run this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted, data, tenant?.id]);

  const rows = useMemo(() => (data ? filterMembers(data.people, visibleFilters) : []), [data, visibleFilters]);
  const { pageCount, safePage, pageRows } = usePaged(rows, perPage, page);
  useResetPage(setPage, [filters, perPage]);
  const set = (k) => (e) => setFilters((f) => ({ ...f, [k]: e.target.value }));
  const pick = (k) => (v) => setFilters((f) => ({ ...f, [k]: v }));

  const act = async (key, fn, done) => {
    if (busy) return;
    setError('');
    setNotice('');
    setBusy(key);
    const requestId = detailRequest.current;
    try {
      await fn();
      setNotice(done);
      notify.success(done);
      load();
      if (accountDetail) memberAccess(openId).then((access) => {
        if (detailRequest.current === requestId) setDetail(access);
      }).catch(() => {});
    } catch (e) {
      setError(errorWords(e, 'make the change'));
    } finally {
      setBusy('');
    }
  };

  const setupTransferred = async message => {
    const requestId = detailRequest.current;
    setError('');
    setNotice(message);
    try {
      const access = await memberAccess(openId);
      if (detailRequest.current === requestId) setDetail(access);
    } catch {
      if (detailRequest.current === requestId) setError('Transfer saved. Reopen the member to refresh their responsibilities.');
    }
  };

  const companyCount = data?.companies?.length || 0;
  const [exporting, exportCsv] = useDirectoryExport({
    orgId: tenant?.id, rows, label: 'Members', setError,
    read: () => accountPeople({ download: true }),
    save: fresh => {
      if (fresh.reach !== data.reach) {
        setError('Access changed. Refresh Members before exporting.');
        return;
      }
      const csvRow = person => memberCsvRow(person, accountReach, filters.companyId);
      const visible = filterMembers(fresh.people, visibleFilters);
      const current = reviewedRows(rows, visible, 'userId', csvRow);
      if (!current) {
        setData(fresh);
        setError(changedList('members list', rows.length, visible.length));
        return;
      }
      downloadCsv({
        fileName: 'members',
        columns: Object.keys(csvRow(current[0])).map(key => ({ key })),
        rows: current.map(csvRow),
      });
    },
  });
  const person = accountDetail ? detail : selected;
  const shown = person && !person.error
    ? person.companies.find((c) => c.orgId === detailCompany)
      || person.companies.find((c) => c.orgId === tenant?.id)
      || person.companies[0]
    : null;
  const selectedStatus = STATUS[selected?.status];
  const currentCompany = selected?.companies.find((c) => c.orgId === tenant?.id);
  const companyOrgId = currentCompany && shown?.orgId === currentCompany.orgId
    ? currentCompany.orgId
    : '';
  const companyDirectory = useMemo(() => (companyOrgId ? data.people
    .filter((member) => member.home === 'own' && member.companies.some((c) => c.orgId === companyOrgId))
    .map((member) => ({
      id: member.userId,
      fullName: member.name,
      email: member.email,
      isActive: member.status === 'ACTIVE',
    })) : []), [data, companyOrgId]);
  const setupWarning = accountDetail && detail?.handover?.some(h => h.key.startsWith('setup:'))
    ? ' Company setup steps stay in their name. Review them under Before they leave to choose a new administrator.' : '';
  const companyForms = useCompanyUserForms(companyOrgId, {
    setupWarning,
    directory: companyDirectory,
    onRoleSaved: setNotice,
    onChanged: async () => {
      const directory = load();
      if (accountDetail) {
        const request = detailRequest.current;
        await memberAccess(openId).then((access) => {
          if (detailRequest.current === request) setDetail(access);
        }).catch(e => {
          if (detailRequest.current === request) setDetail({ error: errorWords(e, 'refresh this person’s access') });
        });
      }
      await directory;
    },
    removeUser: accountDetail
      ? (orgId, userId) => removeMemberFromCompany(userId, orgId)
      : deleteUser,
  });
  const companyUser = useMemo(() => companyOrgId ? {
    id: selected.userId,
    fullName: selected.name,
    email: selected.email,
    username: selected.username,
    mobile: selected.mobile,
    company: currentCompany.name,
    companyRoles: currentCompany.roles.filter(role => !role.branchId),
    roleId: currentCompany.roles.findLast((role) => !role.branchId)?.id,
  } : null, [companyOrgId, currentCompany, selected]);
  const companyForm = companyOrgId ? companyForms.panel?.kind : null;
  const handledAddLink = useRef(false);
  const canOpenAdd = accountReach || Boolean(tenant?.id && can(COMPANY_CREATE));
  useEffect(() => {
    if (handledAddLink.current || params?.add !== 'people' || !data || !canOpenAdd) return;
    handledAddLink.current = true;
    setAdding(true);
  }, [data, canOpenAdd, params?.add]);

  const handledLeaveLink = useRef(false);
  const canOpenLeave = can(COMPANY_EDIT);
  const openLeave = companyForms.openLeave;
  useEffect(() => {
    if (handledLeaveLink.current || params?.do !== 'leave' || !wanted || !companyUser || !canOpenLeave) return;
    if (selected.userId !== wanted || selected.home !== 'own' || selected.status !== 'ACTIVE') return;
    handledLeaveLink.current = true;
    openLeave(companyUser);
  }, [params?.do, wanted, companyUser, selected, canOpenLeave, openLeave]);
  const companyFormBody = useRef(null);
  const returnToAction = useRef(null);
  useEffect(() => {
    if (companyForm) companyFormBody.current?.focus();
    else if (returnToAction.current) document.getElementById(returnToAction.current)?.focus();
  }, [companyForm]);
  const openCompanyForm = (open) => (event) => {
    setNotice('');
    returnToAction.current = event.currentTarget.id;
    open();
  };
  const closeMember = () => {
    detailRequest.current++;
    companyForms.close();
    returnToAction.current = null;
    setOpenId('');
    setDetail(null);
    setNotice('');
    setError('');
  };
  const isOutside = selected?.home === 'outside';
  const companyBusy = Boolean(busy) || companyForms.busy;
  const canReactivate = selected?.status === 'LEFT' || (selected?.status === 'SUSPENDED' && detail?.status !== 'SUSPENDED');
  const catalogReady = companyForms.catalogOrg === companyOrgId && !companyForms.loading;
  const companyDrawer = companyForms.drawer;
  const directoryLabel = accountReach ? 'Members of this account' : 'Members of this company';
  const directoryCompanyId = accountReach ? filters.companyId : '';
  const directoryRows = pageRows.map((person) => ({
    person,
    roles: memberRoles(person, directoryCompanyId),
    status: STATUS[person.status],
  }));

  return (
    <div className="ws">
      <div className="ws-inner ws-board">
        <PageHead
          crumbs={['Users & access', 'Members']}
          scope={accountReach ? 'account' : undefined}
          hiddenTabs={accountReach ? undefined : ['invitations']}
          title="Members"
          description={data ? (accountReach ? 'People and their access across this account.' : 'People and their access in this company.') : undefined}
          actions={
            <>
              <button type="button" className="ws-btn ws-btn--quiet" onClick={exportCsv} disabled={exporting || !rows.length} aria-busy={exporting}>
                Export
              </button>
              {data && (accountReach || tenant?.id) ? (
                <PermissionButton permission={accountReach ? undefined : COMPANY_CREATE} className="ws-btn ws-btn--primary" onClick={() => setAdding(true)}>
                  <Plus size={16} aria-hidden="true" /> Add people
                </PermissionButton>
              ) : null}
            </>
          }
        />

        {data?.people.length ? (
          (() => {
            const privileged = data.people.filter(isPrivileged);
            const exposed = privileged.filter((m) => m.authenticator === false && m.status === 'ACTIVE');
            const branchCount = filterMembers(data.people, { risk: 'branch', companyId: filters.companyId }).length;
            const suspended = data.people.filter((m) => m.status === 'SUSPENDED').length;
            const toggle = (risk) => setFilters((f) => ({ ...f, risk: f.risk === risk ? '' : risk }));
            return (
              <CountLine label="Member figures" items={[
                { key: 'members', label: data.people.length === 1 ? 'member' : 'members', value: data.people.length },
                ...(accountReach ? [
                  { key: 'privileged', label: 'can administer', value: privileged.length, onClick: () => toggle('privileged'), active: filters.risk === 'privileged' },
                  ...(branchCount || filters.risk === 'branch' ? [{
                    key: 'branch', label: branchCount === 1 ? 'needs a branch check' : 'need a branch check',
                    value: branchCount, tone: 'warn', onClick: () => toggle('branch'), active: filters.risk === 'branch',
                  }] : []),
                  { key: 'no2fa', label: exposed.length === 1 ? 'admin without an authenticator' : 'admins without an authenticator', value: exposed.length, tone: 'warn', onClick: () => toggle('no2fa'), active: filters.risk === 'no2fa' },
                ] : []),
                { key: 'suspended', label: 'suspended', value: suspended },
              ]} />
            );
          })()
        ) : null}

        <div className="ws-board-card">
          <div className="ws-filters ws-member-filters" role="search">
            <label className="ws-search">
              <span className="sr-only">Search by name, email, username, employee code or role</span>
              <Search size={16} aria-hidden="true" />
              <input className="ui-input" value={filters.q} onChange={set('q')} placeholder="Search members" />
            </label>
            {/* Menus, not native selects: a native list opened as a tall sheet in the middle of the page. */}
            {accountReach ? <FilterSelect label="Company" value={filters.companyId} onChange={pick('companyId')} options={[['', 'All'], ...data.companies.map((c) => [c.orgId, c.name])]} /> : null}
            <FilterSelect label="App" value={filters.app} onChange={pick('app')} options={[['', 'All'], ...Object.entries(APP_LABEL)]} />
            {accountReach ? <FilterSelect label="Access" value={filters.role} onChange={pick('role')} options={[['', 'All'], ...Object.entries(ROLE_LABEL), ['outside', 'Outside']]} /> : null}
            <FilterSelect label="Status" value={filters.status} onChange={pick('status')} width="11rem" options={[['', 'All'], ...Object.entries(STATUS).map(([key, status]) => [key, status.label])]} />
            {accountReach ? <FilterSelect label="Authenticator" value={filters.auth} onChange={pick('auth')} options={[['', 'All'], ['none', 'No authenticator'], ['on', 'Has authenticator']]} /> : null}
            {hasFilters ? <button type="button" className="ws-link" onClick={clearFilters}>Clear filters</button> : null}
          </div>

          {data && hasFilters ? <p role="status" className="ui-caption">{rows.length.toLocaleString('en-IN')} of {data.people.length.toLocaleString('en-IN')} members match</p> : null}

          {/* An action's result shows where it was taken: inside the panel while one is open, here otherwise. */}
          {!openId && notice ? <p role="status" className="text-sm">{notice}</p> : null}
          {!openId && error ? <p role="alert" className="text-sm" style={{ color: 'rgb(var(--neg))' }}>{error}</p> : null}

          {loadError ? <ListMessage error title="Couldn’t load members" onAction={() => { setLoadError(''); load(); }}>{loadError}</ListMessage> : null}
          {data === null && !loadError ? (
            <ListSkeleton avatar label="Loading members…" />
          ) : !data ? null : rows.length === 0 ? (
            <ListMessage empty={!data.people.length}
              title={data.people.length ? 'Nobody matches these filters.' : accountReach ? 'Nobody is in the account yet.' : 'Nobody is in this company yet.'} />
          ) : (
            <div>
              {phoneLayout ? (
                <ul className="ws-member-list" role="list" aria-label={directoryLabel}>
                  {directoryRows.map(({ person, roles, status }) => (
                    <MemberPhoneRow key={person.userId} person={person} roles={roles} status={status}
                      accountReach={accountReach} companyId={directoryCompanyId} selected={openId === person.userId} onOpen={openMember} />
                  ))}
                </ul>
              ) : (
                <div className="ws-table-wrap">
                  <table className="ws-table ws-members ws-people-table">
                    <caption className="sr-only">{directoryLabel}</caption>
                    <thead>
                      <tr>
                        <th>Person</th>
                        <th>Access</th>
                        <th>Roles</th>
                        {accountReach ? <th>Sign-in</th> : null}
                        <th>Status</th>
                        <th><span className="sr-only">Open</span></th>
                      </tr>
                    </thead>
                    <tbody>
                      {directoryRows.map(({ person: m, roles, status: st }) => (
                        <tr key={m.userId} data-selected={openId === m.userId || undefined} onClick={() => openMember(m)} style={{ cursor: 'pointer' }}>
                          <td>
                            <span className="flex items-center gap-3" style={{ minWidth: 0 }}>
                              <Avatar name={m.name || m.email} size="lg" ink={m.accountRole === 'OWNER'} />
                              <button type="button" className="ws-member-name" onClick={(e) => { e.stopPropagation(); openMember(m); }}>
                                <span className="ws-cell-main">{m.name || m.email}</span>
                                {m.code ? <span className="ws-cell-sub ui-mono">{m.code}</span> : m.name ? <span className="ws-cell-sub">{m.email}</span> : null}
                              </button>
                            </span>
                          </td>
                          <td>
                            {m.home === 'outside' ? <StatusPill tone="neutral">Outside</StatusPill> : (
                              <span className="ws-cell-main">{accountReach ? ROLE_LABEL[m.accountRole] || '—' : m.companies.some((c) => c.isAdmin) ? 'Company admin' : '—'}</span>
                            )}
                            {accountReach ? <span className="ws-cell-sub">
                              {!m.companies.length ? 'In no company' : companyCount && m.companies.length >= companyCount ? (companyCount === 1 ? 'The company' : `All ${companyCount} companies`) : `${m.companies.length} of ${companyCount || m.companies.length} companies`}
                            </span> : null}
                          </td>
                          <td style={{ whiteSpace: 'normal' }}>
                            {companiesIn(m, directoryCompanyId).some(c => c.branchIssue) ? (
                              <span className="ws-state" data-tone="warn">Check branch access</span>
                            ) : m.accountRole === 'OWNER' && !roles.length ? (
                              <span className="ws-tag ws-tag--workspace">Full access</span>
                            ) : roles.length ? (
                              <span className="ws-tags">
                                {roles.slice(0, 3).map((r) => (r.app ? <AppTag key={r.name} app={r.app}>{r.name}</AppTag> : <span key={r.name} className="ws-tag ws-tag--workspace">{r.name}</span>))}
                                {roles.length > 3 ? <span className="ws-cell-sub">+{roles.length - 3} more</span> : null}
                              </span>
                            ) : (
                              /* This person can sign in and needs a role to open an app. */
                              <span className="ws-state" data-tone="warn">No role</span>
                            )}
                          </td>
                          {/* Who signs in with an authenticator and when they last did: it was only inside each person's panel. */}
                          {accountReach ? <td>
                            {m.authenticator == null ? '—' : <>
                              <span className="ws-cell-main">{m.authenticator ? 'Authenticator on' : 'No authenticator'}</span>
                              <span className="ws-cell-sub">{lastSignedInLine(m.lastSignInAt)}</span>
                            </>}
                          </td> : null}
                          <td>{st ? <StatusPill tone={st.tone}>{st.label}</StatusPill> : '—'}</td>
                          <td className="num"><ArrowUpRight size={16} aria-hidden="true" className="ws-chev" /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {rows.length > 25 ? (
                <Pagination total={rows.length} page={safePage} perPage={perPage} pageCount={pageCount}
                  onPage={setPage} onPerPage={setPerPage} noun="members" pageSizes={[25, 50, 100]} />
              ) : null}
            </div>
          )}
        </div>
      </div>

      {adding ? (
        <AddPeople
          tenant={tenant}
          companies={(data.companies || []).map((company) => ({ id: company.orgId, name: company.name }))}
          canInvite={accountReach}
          onClose={() => setAdding(false)}
          onAdded={load}
        />
      ) : null}

      <WsDrawer
        open={Boolean(selected)}
        onClose={closeMember}
        dirty={Boolean(companyForm && companyForms.panelDirty)}
        busy={companyBusy}
        title={companyForm ? companyDrawer.title : selected?.name || selected?.email || 'Member'}
        description={companyForm ? companyDrawer.description : selected?.email || (selected?.username ? `Username: ${selected.username}` : '')}
        actions={companyForm ? companyDrawer.actions : null}
        widthClass="ws-member-drawer w-[min(30rem,100vw)]"
      >
        {companyForm ? (
          <div ref={companyFormBody} tabIndex={-1} aria-label={companyDrawer.title}>{companyDrawer.body}</div>
        ) : loadError ? (
          <LoadError onRetry={load}>Refresh the members list to check the latest access. {loadError}</LoadError>
        ) : !person ? (
          <Loading shape="card" label="Loading this person’s access…" />
        ) : person.error ? (
          <LoadError onRetry={() => openMember(selected)}>{person.error}</LoadError>
        ) : (
          <div className="ws-member-panel">
            {accountDetail && selected.status === 'SUSPENDED' && detail.status === 'ACTIVE' && <p className="ws-notice" role="status">
              This person is still a member, but the directory shows their sign-in is off. Check with the account owner before restoring access. A new invitation or role won’t turn sign-in back on.
            </p>}
            {selected.directoryActivityAt && <p className="ws-notice">
              The company directory updated this account on {day(selected.directoryActivityAt)}. Check with the directory administrator before changing sign-in details. A later sync may change them again.
            </p>}
            {/* Account role and company side by side, each as wide as its words (owner, 19 Nov 2026). */}
            {accountDetail || person.companies.length > 1 ? <div className="ws-member-fields">
            {accountDetail ? <div className="grid gap-2">
              <label htmlFor="ws-member-role" className="ws-kicker">Account role</label>
              <select
                id="ws-member-role"
                className="ui-select"
                value={detail.accountRole}
                disabled={companyBusy}
                aria-busy={busy === 'role' || undefined}
                onChange={async (e) => {
                  const next = e.target.value;
                  /* The select saved on change, so one slip of the mouse made somebody an owner. Asked first, in words. */
                  const up = next === 'OWNER' || next === 'ADMIN';
                  const ok = await confirmDialog({
                    title: `Change ${detail.name || detail.email || 'this person'}’s account role to ${ROLE_LABEL[next] || next}?`,
                    message: up ? 'They will be able to change who has access to this account.' : 'Their access to account settings changes at once.' + setupWarning,
                    confirmLabel: 'Change role',
                    tone: next === 'OWNER' ? 'danger' : 'neutral',
                  });
                  if (!ok) return;
                  act('role', () => setAccountRole(detail.userId, next), `Account role changed to ${ROLE_LABEL[next]}.`);
                }}
              >
                {Object.entries(ROLE_LABEL).map(([k, l]) => (
                  <option key={k} value={k}>{l}</option>
                ))}
              </select>
            </div> : null}

            {person.companies.length > 1 ? (
              <div className="grid gap-2">
                <label htmlFor="ws-member-company" className="ws-kicker">Company</label>
                <SelectField id="ws-member-company" className="ui-select" value={shown?.orgId || ''} onChange={(e) => setDetailCompany(e.target.value)}>
                  {person.companies.map((c) => (
                    <option key={c.orgId} value={c.orgId}>{c.name}</option>
                  ))}
                </SelectField>
              </div>
            ) : null}
            </div> : null}
            {person.companies.length === 0 ? <p className="ui-caption">Not in any company of this account.</p> : null}
            {shown ? (
              <section className="ws-member-company" aria-label={shown.name}>
                <div className="flex items-center gap-2">
                  <h3 className="ws-member-company-name">{shown.name}</h3>
                  {shown.isAdmin ? <span className="ws-tag ws-tag--workspace">Company admin</span> : null}
                </div>
                {isOutside && <p className="ws-notice">
                  {shown.outsideAccess === 'ACTIVE' ? (shown.outsideExpiresAt ? 'Outside access ends on ' + indiaTime(shown.outsideExpiresAt) + '.' : 'Outside access has no end date.')
                    : shown.outsideAccess === 'SUSPENDED' ? 'Outside access is paused.' : 'Outside access has ended.'}
                  {' '}Review the agreement in Outside access. Their own account stays separate.
                  {shown.outsideAccess === 'ACTIVE' && !shown.roles.length && ' Use Change role to choose what they may do.'}
                </p>}
                {shown.branchIssue && <div className="ws-notice grid gap-1" role="status">
                  <strong>{branchWarning(shown.branchIssue)}</strong>
                  <p>{shown.branchIssue === 'NO_ACTIVE_BRANCH'
                    ? 'Check which active branch this person should work in. A role alone cannot open a branch.'
                    : 'The assigned apps and roles below do not give this person access in any of their active branches.'}</p>
                  <p>{companyOrgId
                    ? 'Ask a company administrator to compare Branches with Roles by branch for the intended office.'
                    : 'Switch to this company and ask its administrator to check the intended branch and role.'}
                    {' '}Keep intentional limits. A new invitation will not fix this.</p>
                </div>}
                <p className="ws-kicker">{shown.branchIssue ? 'Assigned apps' : 'Apps'}</p>
                {shown.apps.length ? (
                  <ul className="ws-member-apps" aria-label={`Apps: ${shown.apps.map((a) => APP_LABEL[a] || a).join(', ')}`}>
                    {shown.apps.map((a) => (
                      <li key={a}>
                        <AppMark app={a} size={24} />
                        <span>{APP_LABEL[a] || a}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="ui-caption">No apps available in this company.</p>
                )}
                <p className="sr-only">Apps: {shown.apps.length ? shown.apps.map((a) => APP_LABEL[a] || a).join(', ') : 'none'}</p>
                <p className="ws-kicker">Roles</p>
                <ul className="ws-member-roles">
                  {shown.roles.map((r) => (
                    <li key={r.id ? `${r.id}:${r.branchId || ''}` : r.name}>
                      <span>{shown.apps.length === 1 ? <AppTag app={shown.apps[0]}>{r.name}</AppTag> : <span className="ws-tag ws-tag--workspace">{r.name}</span>}</span>
                      {accountDetail ? <span className="ui-caption">
                        {r.via === 'direct' ? `given${r.grantedBy ? ` by ${r.grantedBy}` : ''}${r.grantedAt ? ` on ${day(r.grantedAt)}` : ''}` : 'through a role profile'}
                      </span> : null}
                    </li>
                  ))}
                  {shown.roles.length === 0 ? <li className="ui-caption">No role here.</li> : null}
                </ul>
                {/* The roles above, as what they let this person do: read from the same permissions the server checks. */}
                {!shown.branchIssue && shown.words?.length ? (
                  <>
                    <p className="ws-kicker">What they can do</p>
                    <dl className="ws-member-words">
                      {shown.words.map((w) => (
                        <div key={w.app}>
                          <dt>{w.label}</dt>
                          <dd>
                            {w.lines.map((line) => (
                              <span key={line}>{line}.</span>
                            ))}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </>
                ) : null}
                {companyUser ? (
                  <div className="grid gap-2">
                    <p className="ws-kicker">This company</p>
                    {companyForms.errorNote}
                    {companyForms.roleLoadError && catalogReady ? (
                      <button type="button" className="ws-row-link justify-self-start" onClick={companyForms.loadData}>Reload roles</button>
                    ) : null}
                    <div className="flex flex-wrap gap-2">
                      <PermissionButton permission={COMPANY_EDIT} className="ws-btn ws-btn--small" disabled={companyBusy || !catalogReady || Boolean(companyForms.roleLoadError)} id="ws-member-company-role" onClick={openCompanyForm(() => companyForms.openRole(companyUser))}>
                        Change role
                      </PermissionButton>
                      {!isOutside ? (
                        <>
                          <PermissionButton permission={COMPANY_EDIT} className="ws-btn ws-btn--small" disabled={companyBusy} id="ws-member-company-edit" onClick={openCompanyForm(() => companyForms.openEdit(companyUser))}>
                            Edit details
                          </PermissionButton>
                          {companyForms.branchesEnabled ? (
                            <PermissionButton permission={COMPANY_EDIT} className="ws-btn ws-btn--small" disabled={companyBusy || !catalogReady} id="ws-member-company-branches" onClick={openCompanyForm(() => companyForms.openBranches(companyUser))}>
                              Branches
                            </PermissionButton>
                          ) : null}
                          <PermissionButton permission={COMPANY_EDIT} className="ws-btn ws-btn--small" disabled={companyBusy || !catalogReady || Boolean(companyForms.roleLoadError)} id="ws-member-company-access" onClick={openCompanyForm(() => companyForms.openAccess(companyUser))}>
                            Roles by branch
                          </PermissionButton>
                          <PermissionButton permission={COMPANY_EDIT} className="ws-btn ws-btn--small" disabled={companyBusy} id="ws-member-company-password" onClick={openCompanyForm(() => companyForms.open('password', companyUser))}>
                            Set a password
                          </PermissionButton>
                          {canReactivate ? (
                            <PermissionButton permission={COMPANY_EDIT} className="ws-btn ws-btn--small" disabled={companyBusy} onClick={() => companyForms.bringBack(companyUser)}>
                              {companyForms.rowBusy.endsWith(':reactivate') ? 'Reactivating…' : 'Reactivate'}
                            </PermissionButton>
                          ) : selected.status === 'ACTIVE' ? (
                            <PermissionButton permission={COMPANY_EDIT} className="ws-row-link ws-row-link--danger" disabled={companyBusy} id="ws-member-company-leave" onClick={openCompanyForm(() => companyForms.openLeave(companyUser))}>
                              Mark as left
                            </PermissionButton>
                          ) : null}
                          {!accountDetail && selected.status === 'ACTIVE' ? (
                            <PermissionButton permission={COMPANY_EDIT} className="ws-row-link ws-row-link--danger" disabled={companyBusy} onClick={() => companyForms.suspend(companyUser)}>
                              {companyForms.rowBusy.endsWith(':suspend') ? 'Suspending…' : 'Suspend sign-in'}
                            </PermissionButton>
                          ) : null}
                        </>
                      ) : null}
                      <PermissionButton permission={COMPANY_DELETE} className="ws-row-link ws-row-link--danger" disabled={companyBusy} onClick={() => companyForms.remove(companyUser)}>
                        {companyForms.rowBusy.endsWith(':remove') ? 'Removing…' : `Remove from ${shown.name}`}
                      </PermissionButton>
                    </div>
                    {!accountDetail ? (
                      <details open={showCompanyAccess} onToggle={(event) => setShowCompanyAccess(event.currentTarget.open)}>
                        <summary className="ws-row-link">What they can do</summary>
                        {showCompanyAccess ? <UserAccessPanel orgId={companyOrgId} userId={companyUser.id} /> : null}
                      </details>
                    ) : null}
                  </div>
                ) : tenant?.id && shown.orgId !== tenant.id ? (
                  <p className="ui-caption">
                    Roles in {shown.name} are changed from that company.{' '}
                    {switchCompany ? <button type="button" className="ws-row-link" onClick={() => switchCompany(shown.orgId)}>Switch to {shown.name}</button> : null}
                  </p>
                ) : null}
                {shown.sensitive?.length ? (
                  <p className="ws-member-sensitive">
                    <ShieldAlert size={16} aria-hidden="true" className="shrink-0" /> {shown.branchIssue ? 'Assigned roles include sensitive data' : 'Can reach sensitive data'}: {shown.sensitive.length} permission{shown.sensitive.length === 1 ? '' : 's'} on payroll, people, salary, bank or documents.
                  </p>
                ) : null}
              </section>
            ) : null}

            {/* What only this person holds or started: read before they are marked as left, suspended or removed. */}
            {accountDetail ? <section className="ws-member-handover" aria-label="Before they leave">
              <p className="ws-kicker">Before they leave</p>
              {detail.handover?.length ? (
                <ul>
                  {detail.handover.map((h) => {
                    const here = !h.orgId || h.orgId === tenant?.id;
                    return (
                      <li key={h.key}>
                        <span>{h.text}</span>{' '}
                        {here && h.key === 'setup:' + tenant?.id ? (
                          <SetupHandover key={detail.userId} orgId={tenant.id} member={detail}
                            busy={companyBusy} setBusy={setBusy} onSaved={setupTransferred} />
                        ) : openScreen && here ? (
                          <button type="button" className="ws-row-link" onClick={() => openScreen(h.screen)}>Open</button>
                        ) : switchCompany && h.orgId ? (
                          <button type="button" className="ws-row-link" onClick={() => switchCompany(h.orgId)}>Switch company</button>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="ui-caption">No account responsibilities flagged. Choose Mark as left to check their open work.</p>
              )}
            </section> : null}

            <dl className="ws-member-facts">
              <div>
                <dt>Status</dt>
                <dd>{selectedStatus ? <StatusPill tone={selectedStatus.tone}>{selectedStatus.label}</StatusPill> : '—'}</dd>
              </div>
              {selected.code ? <div><dt>Employee code</dt><dd className="ui-mono">{selected.code}</dd></div> : null}
              {selected.home === 'outside' ? <div><dt>Access</dt><dd><StatusPill tone="neutral">Outside</StatusPill></dd></div> : null}
              {selected.left?.lastWorkingDay ? <div><dt>Last working day</dt><dd>{day(selected.left.lastWorkingDay)}</dd></div> : null}
              {accountDetail ? <div>
                <dt>Sign-in</dt>
                <dd>
                  <span className="ws-state" data-tone={detail.authenticator ? 'ok' : 'warn'}>Authenticator {detail.authenticator ? 'on' : 'off'}</span>
                  <span className="ws-cell-sub">Last signed in {detail.lastSignInAt ? day(detail.lastSignInAt) : 'never'}</span>
                </dd>
              </div> : null}
              <div>
                <dt>Branches</dt>
                <dd>{shown?.branches?.length ? shown.branches.map((branch) => typeof branch === 'string' ? branch : branch.name).join(', ') : '—'}</dd>
              </div>
              {accountDetail ? <div>
                <dt>Member since</dt>
                <dd>{day(detail.memberSince)}</dd>
              </div> : null}
            </dl>

            {/* The result of an action taken here, inside the panel: under the drawer's scrim the page's own line could not be seen. */}
            {notice ? <p role="status" className="ws-member-result text-sm">{notice}</p> : null}
            {error ? <p role="alert" className="ws-member-result text-sm" style={{ color: 'rgb(var(--neg))' }}>{error}</p> : null}

            {accountDetail ? <div className="ws-member-actions">
              <button
                type="button"
                className="ws-row-link"
                disabled={companyBusy}
                aria-busy={busy === 'signout' || undefined}
                onClick={async () => {
                  if (!(await confirmDialog({ title: 'Sign out everywhere?', message: 'Ends every session now. They can sign in again.', confirmLabel: 'Sign out everywhere', tone: 'neutral' }))) return;
                  act('signout', () => signOutMember(detail.userId), 'Signed out of every session.');
                }}
              >
                {busy === 'signout' ? 'Signing out…' : 'Sign out everywhere'}
              </button>
              {detail.status === 'SUSPENDED' ? (
                <button type="button" className="ws-row-link" disabled={companyBusy} aria-busy={busy === 'reinstate' || undefined} onClick={() => act('reinstate', () => reinstateMember(detail.userId), 'Reinstated: their roles work again.')}>
                  {busy === 'reinstate' ? 'Reinstating…' : 'Reinstate in the account'}
                </button>
              ) : (
                <button
                  type="button"
                  className="ws-row-link ws-row-link--danger"
                  disabled={companyBusy || detail.handover?.some(h => h.key === 'sole-owner' || h.key.startsWith('sole-admin:'))}
                  aria-busy={busy === 'suspend' || undefined}
                  onClick={async () => {
                    if (!(await confirmDialog({ title: `Suspend ${detail.name || detail.email || 'this person'} in the account?`, message: 'They lose access to every company until reinstated. Their records stay.' + setupWarning, confirmLabel: 'Suspend in the account', tone: 'danger' }))) return;
                    act('suspend', () => suspendMember(detail.userId), 'Suspended in every company of the account.');
                  }}
                >
                  <UserX size={16} aria-hidden="true" /> {busy === 'suspend' ? 'Suspending…' : 'Suspend in the account'}
                </button>
              )}

            </div> : null}
          </div>
        )}
      </WsDrawer>
    </div>
  );
}
