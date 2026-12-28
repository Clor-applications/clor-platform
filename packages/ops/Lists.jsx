import ColumnGrip from '@ui/components/list/ColumnGrip';
import ListViews from '@ui/components/list/ListViews';
import { PageCheckbox, useReviewSelection } from '@ui/components/ui/ReviewTable';
import { RecordPreview } from '@ui/components/list/RecordPreview';
import useListNavigation from '@ui/components/list/useListNavigation';
import { ListSkeleton, ListMessage } from '@ui/components/ui/ListFeedback';
import React, { useEffect, useState } from 'react';
import { dayTimeText } from '@ui/utils/errorWords';
import { AlertTriangle, Eye, Search, X } from '@ui/components/ui/lineIcons';

import { PageHead, ago } from '../../apps/admin/src/screens/wsKit';
import { APP_NAMES, Pager, REASON, reasonShort, when, errorWords } from './kit';
import { opsDenials, opsFeatureSwitches, opsOrganisations, opsUsers } from './api';
import './lists.css';
import { FilteredExport } from './FilteredExport';

/**
 * The console's lists across every account (R&D OPS-05, 06, 08, 09; server:
 * routes/opsLists.ts): every organisation, every person who can sign in,
 * every refusal the platform made, and every module CLOR can switch per
 * account. Read-only: a change happens on the account's own page, with a
 * reason, as before.
 */

/* ----------------------------------------------------------------- shared */
/** Fetch `load(view)` whenever the view changes, a little after typing stops. */
function useList(load, view, setView) {
  const { searchRef, resultsRef, focusSearch, focusResults } = useListNavigation();
  const [result, setResult] = useState(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      load(view)
        .then((data) => live && setResult({ view, tick, data }))
        .catch((e) => live && setResult({ view, tick, error: errorWords(e, 'load the list') }));
    }, 200);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [load, view, tick]);
  const retry = () => {
    setTick((n) => n + 1);
    focusResults();
  };
  const goToPage = (page) => {
    setView((v) => ({ ...v, page }));
    focusResults();
  };
  const clear = (patch) => {
    setView((v) => ({ ...v, ...patch, q: '', page: 0 }));
    focusSearch();
  };
  // Never export or link to rows belonging to a previous filter.
  const current = result?.view === view && result.tick === tick;
  return { searchRef, resultsRef, goToPage, clear, data: current ? result.data : null, error: current ? result.error : null, retry };
}

export function SearchBox({ label, value, onChange, placeholder, inputRef }) {
  return (
    <label className="ops-search-field">
      <span className="sr-only">{label}</span>
      <Search size={16} aria-hidden="true" />
      <input ref={inputRef} type="search" className="ui-input" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
    </label>
  );
}

/** A filter that reads "Status: All", as the designs draw them. */
export function Filter({ label, value, options, onChange }) {
  return (
    <label className="ops-filter">
      <span className="sr-only">{label}</span>
      <select className="ui-select" value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map(([k, text]) => (
          <option key={k} value={k}>
            {label}: {text}
          </option>
        ))}
      </select>
    </label>
  );
}

/** A filter set from elsewhere (an account's page), shown so it can be taken off. */
function Chip({ children, onClear }) {
  return (
    <span className="ops-chip">
      {children}
      <button type="button" aria-label="Remove this filter" onClick={onClear}>
        <X size={14} aria-hidden="true" />
      </button>
    </span>
  );
}

const initials = (s) =>
  String(s || '?')
    .replace(/@.*/, '')
    .split(/[\s._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase() || '?';

/* Five identity colours for initials, by the name, so a person keeps theirs from page to page. */
const tone = (s) => (String(s || '').split('').reduce((n, ch) => n + ch.charCodeAt(0), 0) % 5) + 1;
export const Initials = ({ name }) => (
  <span className="ops-initials ops-initials--list" aria-hidden="true" style={{ '--who': `var(--cat-${tone(name)})` }}>
    {initials(name)}
  </span>
);

const appList = (codes = []) => (codes.length ? codes.map((c) => APP_NAMES[c] || c).join(', ') : '—');

// Selection belongs to the current server response. A filter, page change or
// refresh must drop the old IDs before another set of records can be reviewed.
function usePageReview(rows) {
  const selection = useReviewSelection(rows || [], undefined, rows);
  const { selected: ids, setSelected: setIds, selectedRows: selected } = selection;
  const [reviewing, setReviewing] = useState(false);
  const [preview, setPreview] = useState(null);
  if (!rows && preview !== null) {
    setReviewing(false);
    setPreview(null);
  }
  const pick = (row, name) => (
    <label className="ops-page-check">
      <input type="checkbox" aria-label={`Select ${name}`} className="ui-checkbox" checked={ids.has(row.id)}
        onChange={e => {
          const next = new Set(ids);
          if (e.target.checked) next.add(row.id); else next.delete(row.id);
          setIds(next);
        }} />
    </label>
  );
  return {
    pick,
    selected,
    selectPage: <label className="ops-page-check"><PageCheckbox rows={rows || []} selection={selection} /></label>,
    actions: selected.length > 0 && (
      <div className="ops-review" role="group" aria-label="Selected records">
        <span role="status">{selected.length} selected</span>
        <button type="button" className="ui-btn ui-btn-secondary" aria-haspopup="dialog"
          onClick={() => { setReviewing(true); setPreview(selected[0].id); }}>Review selected</button>
        <button type="button" className="ui-btn ui-btn-ghost" onClick={e => {
          e.currentTarget.closest('.ops-list-panel').querySelector('thead input')?.focus();
          setIds(new Set());
        }}>Clear selection</button>
      </div>
    ),
    open: id => { setReviewing(false); setPreview(id); },
    previewProps: { rows: reviewing ? selected : rows || [], selected: preview, onSelect: setPreview },
  };
}

/* --------------------------------------------------------- organisations */
const ORG_STATUS = { active: ['Active', 'ws-pill ws-pill--ok'], archived: ['Archived', 'ws-pill ws-pill--off'], suspended: ['Account suspended', 'ws-pill ws-pill--danger'] };

const companyStatus = [['all', 'All'], ['active', 'Active'], ['archived', 'Archived'], ['suspended', 'Account suspended']];
const companyOrder = [['newest', 'Newest first'], ['nameAsc', 'Company A–Z'], ['nameDesc', 'Company Z–A']];
const userSignIn = [['all', 'All'], ['twofactor', 'Two-step verification on'], ['password', 'Two-step verification off'], ['sso', 'Last sign-in via SSO']];
const userStatus = [['all', 'All'], ['active', 'Active'], ['locked', 'Locked'], ['deactivated', 'Deactivated'], ['never', 'Never signed in'], ['left', 'Left'], ['suspended', 'Suspended'], ['no-membership', 'No membership']];
const userOrder = [['recent', 'Last seen · newest'], ['oldest', 'Last seen · oldest'], ['nameAsc', 'Name A–Z'], ['nameDesc', 'Name Z–A']];

export function Organisations({ account = '', openAccount, clearAccount }) {
  const [view, setView] = useState({ q: '', status: 'all', sort: 'newest', account, page: 0 });
  const { data, error, retry, searchRef, resultsRef, goToPage, clear } = useList(opsOrganisations, view, setView);
  const set = (patch) => setView((v) => ({ ...v, ...patch, page: 0 }));
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const review = usePageReview(data?.organisations);
  const accountName = data?.organisations?.[0]?.account?.name;
  return (
    <>
      <PageHead
        title="Companies"
        description="Every company across all accounts."
        counts={data ? `${data.total.toLocaleString('en-IN')} ${data.total === 1 ? 'company' : 'companies'}` : null}
      />
      <div className="ops-list-panel" role="region" aria-label={`Companies, page ${view.page + 1}`} tabIndex={-1} ref={resultsRef}>
        <div className="ops-filters" role="search">
          <SearchBox inputRef={searchRef} label="Search companies" value={view.q} onChange={(q) => set({ q })} placeholder="Name, ID or GSTIN" />
          <Filter
            label="Status"
            value={view.status}
            onChange={(status) => set({ status })}
            options={companyStatus}
          />
          <Filter label="Sort by" value={view.sort} onChange={sort => set({ sort })} options={companyOrder} />
          <ListViews scope="ops.companies" value={view} fields={{ status: companyStatus, sort: companyOrder }} onApply={set} />
          {view.account ? (
            <Chip
              onClear={() => {
                set({ account: '' });
                clearAccount?.();
              }}
            >
              Account: {accountName || 'this one'}
            </Chip>
          ) : null}
        </div>
        {review.actions}
        {error ? (
          <ListMessage error title="Couldn’t load this list" onAction={retry}>{error}</ListMessage>
        ) : !data ? (
          <ListSkeleton label="Loading companies…" />
        ) : !data.organisations.length ? (
          view.q || view.status !== 'all' ? (
            <ListMessage title="No companies match these filters." onAction={() => clear({ status: 'all' })} />
          ) : (
            <ListMessage empty title="No companies yet.">
              {view.account ? 'This account has no companies.' : 'Companies will appear here when account owners add them.'}
            </ListMessage>
          )
        ) : (
          <div className="ws-table-wrap lv-scroll">
            <table className="ws-table">
              <caption className="sr-only">Companies</caption>
              <thead>
                <tr>
                  <th className="ops-check-cell">{review.selectPage}Company<ColumnGrip label="Company" /></th>
                  <th className="hidden md:table-cell">Account<ColumnGrip label="Account" /></th>
                  <th className="hidden lg:table-cell">GSTIN</th>
                  <th className="hidden xl:table-cell">Apps on</th>
                  <th className="num hidden sm:table-cell">Members</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {data.organisations.map((o) => {
                  const [word, cls] = ORG_STATUS[o.status] || [o.status, 'ws-pill'];
                  return (
                    <tr key={o.id}>
                      <td className="ops-check-cell" style={{ whiteSpace: 'normal' }}>
                        {review.pick(o, o.name)}
                        <button type="button" className="ops-row-link ops-company-link" onClick={() => openAccount(o.account.id)}>{o.name}</button>
                        <button type="button" className="ops-preview-button" title="Preview company"
                          aria-label={`Preview ${o.name}${o.code ? ', ' + o.code : ''}`} aria-haspopup="dialog" onClick={() => review.open(o.id)}>
                          <span className="tabular-nums">{o.code || 'Preview'}</span><Eye size={16} aria-hidden="true" />
                        </button>
                      </td>
                      <td className="hidden md:table-cell">
                        <button type="button" className="ops-row-link" onClick={() => openAccount(o.account.id)}>
                          {o.account.name}
                        </button>
                      </td>
                      <td className="hidden lg:table-cell tabular-nums">
                        {o.gstin || '—'}
                        {o.otherGstins ? <div className="ws-item-sub">and {o.otherGstins} more</div> : null}
                      </td>
                      <td className="hidden xl:table-cell" style={{ whiteSpace: 'normal' }}>{appList(o.apps)}</td>
                      <td className="num hidden sm:table-cell">{o.members}</td>
                      <td>
                        <span className={cls}>{word}</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {data ? <Pager page={view.page} pages={pages} onPage={goToPage} /> : null}
      </div>
      <RecordPreview title="Company details" {...review.previewProps}
        describe={o => ({
          name: o.name,
          fields: [
            ['Company ID', o.code && <code>{o.code}</code>],
            ['Account', o.account.name],
            ['Status', ORG_STATUS[o.status]?.[0] || o.status],
            ['GSTIN', o.gstin ? <code>{o.gstin}</code> : 'Not added'],
            ['Other GSTINs', o.otherGstins || null],
            ['Apps', appList(o.apps)],
            ['Members', o.members],
          ],
        })} />
      <p className="ops-callout">
        <AlertTriangle size={16} aria-hidden="true" />
        Each company’s data is kept apart: nobody in one company can read another’s. Archived companies are read-only and do not count towards the plan.
      </p>
    </>
  );
}

/* ------------------------------------------------------------------ users */
const ROLE_WORD = { OWNER: 'Owner', ADMIN: 'Administrator', BILLING_ADMIN: 'Billing administrator', MEMBER: 'Member' };
const USER_STATUS = {
  active: ['Active', 'ws-pill ws-pill--ok'],
  never: ['Never signed in', 'ws-pill ws-pill--off'],
  locked: ['Locked', 'ws-pill ws-pill--warn'],
  suspended: ['Suspended', 'ws-pill ws-pill--danger'],
  deactivated: ['Deactivated', 'ws-pill ws-pill--danger'],
  left: ['Left', 'ws-pill ws-pill--off'],
  'no-membership': ['No membership', 'ws-pill ws-pill--off'],
};
const signInWords = s => {
  const method = s.method === 'sso' ? 'Single sign-on' + (s.provider ? ' (' + s.provider + ')' : '')
    : s.method === 'password' ? 'Password' : 'Method not recorded';
  const factor = s.authenticator && s.sms ? 'authenticator and SMS' : s.sms ? 'SMS'
    : s.authenticator ? 'authenticator' : s.twoFactor ? 'two-step verification' : null;
  return [method, factor].filter(Boolean).join(' · ');
};
const userColumns = [
  ['Name', 'name'], ['Email', 'email'], ['Accounts', u => u.accounts.map(a => a.name ?? a).join('; ')], ['Companies', 'companies'],
  ['Highest role', u => ROLE_WORD[u.role] || u.role], ['Sign-in', u => signInWords(u.signIn)],
  ['Last sign-in (IST)', u => dayTimeText(u.lastLoginAt)], ['Status', u => USER_STATUS[u.status]?.[0] || u.status],
];

function DirectoryExport({ data, view, selected, retry }) {
  if (!data.users.length) return null;
  const review = data.exportReview;
  if (!review?.page || (data.total <= 5000 && !review.all)) {
    return <span role="status">Refresh Users before exporting. If this continues, ask Support to check the update.</span>;
  }
  const checked = new Set(selected.map(row => row.id));
  const positions = data.users.flatMap((row, i) => checked.has(row.id) ? [i] : []).join(',');
  const selectedOnly = checked.size > 0;
  const visible = selectedOnly ? data.users.filter(row => checked.has(row.id)) : data.users;
  const count = selectedOnly ? visible.length : data.total;
  return <FilteredExport key={positions} data={data} visible={visible} refresh={retry} allowPage selectedOnly={selectedOnly}
    fileName="clor-users" subject={(selectedOnly ? 'selected ' : '') + (count === 1 ? 'user' : 'users')} columns={userColumns}
    description={selectedOnly ? 'Only the people you checked will be included. Clear the selection to choose a page or the full list. The file includes email addresses and sign-in details.'
      : 'The file includes email addresses and sign-in details. To export fewer people, cancel and tick their names.'}
    load={exportScope => opsUsers({ ...view, page: exportScope === 'all' ? 0 : data.page, exportCount: data.total,
      exportScope, reviewedVersion: exportScope === 'all' ? review.all : review.page, ...(selectedOnly && { positions }) })} />;
}

export function Users({ openAccount }) {
  const [view, setView] = useState({ q: '', signIn: 'all', status: 'all', sort: 'recent', page: 0 });
  const { data, error, retry, searchRef, resultsRef, goToPage, clear } = useList(opsUsers, view, setView);
  const review = usePageReview(data?.users);
  const set = (patch) => setView((v) => ({ ...v, ...patch, page: 0 }));
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <>
      <PageHead
        title="Users"
        description="Each person appears once across accounts. Check their status and last recorded sign-in before advising them."
        counts={data ? `${data.total.toLocaleString('en-IN')} ${data.total === 1 ? 'person' : 'people'}` : null}
        actions={data && <>
          <button type="button" className="ws-btn ws-btn--quiet" onClick={retry}>Refresh users</button>
          <DirectoryExport data={data} view={view} selected={review.selected} retry={retry} />
        </>}
      />
      <div className="ops-list-panel" role="region" aria-label={`Users, page ${view.page + 1}`} tabIndex={-1} ref={resultsRef}>
        <div className="ops-filters" role="search">
          <SearchBox inputRef={searchRef} label="Search users" value={view.q} onChange={(q) => set({ q })} placeholder="Search name or email" />
          <Filter
            label="Sign-in"
            value={view.signIn}
            onChange={(signIn) => set({ signIn })}
            options={userSignIn}
          />
          <Filter
            label="Status"
            value={view.status}
            onChange={(status) => set({ status })}
            options={userStatus}
          />
          <Filter label="Sort by" value={view.sort} onChange={sort => set({ sort })} options={userOrder} />
          <ListViews scope="ops.users" value={view} fields={{ signIn: userSignIn, status: userStatus, sort: userOrder }} onApply={set} />
        </div>
        {data?.checkedAt && <p className="ws-item-sub">Checked {dayTimeText(data.checkedAt)} IST</p>}
        {review.actions}
        {error ? (
          <ListMessage error title="Couldn’t load this list" onAction={retry}>{error}</ListMessage>
        ) : !data ? (
          <ListSkeleton avatar label="Loading users…" />
        ) : !data.users.length ? (
          view.q || view.status !== 'all' || view.signIn !== 'all' ? (
            <ListMessage title="No users match these filters." onAction={() => clear({ status: 'all', signIn: 'all' })} />
          ) : (
            <ListMessage empty title="No users yet.">New users will appear here with their accounts and sign-in status.</ListMessage>
          )
        ) : (
          <div className="ws-table-wrap lv-scroll">
            <table className="ws-table ops-user-table">
              <caption className="sr-only">Users</caption>
              <thead>
                <tr>
                  <th className="ops-check-cell">{review.selectPage}User<ColumnGrip label="User" /></th>
                  <th className="hidden md:table-cell">Accounts<ColumnGrip label="Accounts" /></th>
                  <th className="hidden lg:table-cell">Highest role</th>
                  <th className="hidden lg:table-cell">Sign-in</th>
                  <th className="num hidden sm:table-cell">Last seen</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {data.users.map((u) => {
                  const [word, cls] = USER_STATUS[u.status] || [u.status, 'ws-pill'];
                  return (
                    <tr key={u.id}>
                      <td className="ops-check-cell">
                        {review.pick(u, u.name || u.email)}
                        <span className="ops-person">
                          <Initials name={u.name || u.email} />
                          <span style={{ minWidth: 0 }}>
                            <button type="button" className="ops-row-link ops-strong" onClick={() => review.open(u.id)} aria-haspopup="dialog">{u.name || u.email}</button>
                            {u.name && u.name !== u.email && <span className="ws-item-sub ops-clip">{u.email}</span>}
                            {u.accounts.length === 1 ? <button type="button" className="ops-row-link ops-mobile-account" onClick={() => openAccount(u.accounts[0].id)}>{u.accounts[0].name}</button> : null}
                          </span>
                        </span>
                      </td>
                      <td className="hidden md:table-cell">
                        {u.accounts.length === 1 ? (
                          <button type="button" className="ops-row-link" onClick={() => openAccount(u.accounts[0].id)}>
                            {u.accounts[0].name}
                          </button>
                        ) : (
                          <span title={u.accounts.map((a) => a.name).join(', ')}>{u.accounts.length} accounts</span>
                        )}
                        <div className="ws-item-sub">{u.companies === 1 ? '1 company' : `${u.companies} companies`}</div>
                      </td>
                      <td className="hidden lg:table-cell">
                        <span className="ws-pill ws-pill--role">{u.role ? ROLE_WORD[u.role] || u.role : 'No membership'}</span>
                        {u.staff ? <div className="ws-item-sub">CLOR staff</div> : null}
                      </td>
                      <td className="hidden lg:table-cell">{signInWords(u.signIn)}</td>
                      <td className="num hidden sm:table-cell" title={u.lastLoginAt ? when(u.lastLoginAt) : undefined}>
                        {u.lastLoginAt ? ago(u.lastLoginAt) : 'Never'}
                      </td>
                      <td>
                        <span className={cls}>{word}</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {data ? <Pager page={view.page} pages={pages} onPage={goToPage} /> : null}
      </div>
      <RecordPreview title="User details" {...review.previewProps}
        describe={u => ({
          name: u.name || u.email,
          fields: [
            ['Email', u.name && u.name !== u.email ? u.email : null],
            ['Status', USER_STATUS[u.status]?.[0] || u.status],
            ['Accounts', u.accounts.map(a => a.name).join('\n') || 'None'],
            ['Companies', u.companies],
            ['Highest role', ROLE_WORD[u.role] || u.role || 'No membership'],
            ['Sign-in', signInWords(u.signIn)],
            ['Last seen', u.lastLoginAt ? when(u.lastLoginAt) : 'Never'],
          ],
        })} />
    </>
  );
}

/* ---------------------------------------------------------------- denials */
const TILES = [
  ['', 'Refused today', 1, null],
  ['APP_NOT_SUBSCRIBED', 'App not on their plan', 2, 'Could add the app'],
  ['NO_ROLE_GRANT', 'Role does not allow it', 3, 'Their role needs changing'],
  ['SUBSCRIPTION_LAPSED', 'Subscription lapsed', 4, 'Renew to reopen', 'warn'],
];
const SINCE = [
  ['hour', 'Last hour'],
  ['day', 'Last 24 hours'],
  ['week', 'Last 7 days'],
  ['month', 'Last 30 days'],
];
const clock = (d) => new Date(d).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });

export function Denials({ account = '', openAccount, clearAccount }) {
  const [view, setView] = useState({ q: '', code: '', app: '', since: account ? 'month' : 'day', account, page: 0 });
  const { data, error, retry, searchRef, resultsRef, goToPage, clear } = useList(opsDenials, view, setView);
  const set = (patch) => setView((v) => ({ ...v, ...patch, page: 0 }));
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const accountName = data?.denials?.find((d) => d.account)?.account?.name;
  const codes = [...new Set([...(data?.codes || []), ...Object.keys(REASON)])].sort();
  return (
    <>
      {/* Today's refusals as a count line, not tiles (DESIGN.md "Page header"; design audit step 2). Each reason
          filters the list; reasons at zero are left out. */}
      <PageHead
        title="Access refused"
        description="Every time CLOR refused someone, with the reason. Use it to answer “why can’t I open this?” in one search."
        counts={data ? TILES.map(([code, label, , , state]) => ({
          key: code || 'all',
          label: code ? label : 'refused today',
          value: code ? data.today?.byCode?.[code] || 0 : data.today?.total || 0,
          tone: state || undefined,
          active: Boolean(code) && view.code === code,
          onClick: code ? () => set({ code: view.code === code ? '' : code, since: 'day' }) : undefined,
        })) : null}
      />
      <div className="ops-list-panel" role="region" aria-label={`Access refused, page ${view.page + 1}`} tabIndex={-1} ref={resultsRef}>
        <div className="ops-filters" role="search">
          <SearchBox inputRef={searchRef} label="Search refusals" value={view.q} onChange={(q) => set({ q })} placeholder="Search person, company or request ID" />
          <Filter label="Reason" value={view.code} onChange={(code) => set({ code })} options={[['', 'All'], ...codes.map((c) => [c, reasonShort(c)])]} />
          <Filter
            label="App"
            value={view.app}
            onChange={(app) => set({ app })}
            options={[['', 'All'], ...Object.entries(APP_NAMES)]}
          />
          <Filter label="When" value={view.since} onChange={(since) => set({ since })} options={SINCE} />
          {view.account ? (
            <Chip
              onClear={() => {
                set({ account: '' });
                clearAccount?.();
              }}
            >
              Account: {accountName || 'this one'}
            </Chip>
          ) : null}
        </div>
        {error ? (
          <ListMessage error title="Couldn’t load this list" onAction={retry}>{error}</ListMessage>
        ) : !data ? (
          <ListSkeleton label="Loading refusals…" />
        ) : !data.denials.length ? (
          <ListMessage onAction={view.q || view.code || view.app || view.since !== (view.account ? 'month' : 'day') ? () => clear({ code: '', app: '', since: view.account ? 'month' : 'day' }) : null}>{view.q || view.code || view.app ? 'No refusal matches.' : 'Nobody was refused in this time.'}</ListMessage>
        ) : (
          <div className="ws-table-wrap">
            <table className="ws-table">
              <caption className="sr-only">Refusals</caption>
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Who</th>
                  <th className="hidden md:table-cell">Company</th>
                  <th>Reason</th>
                  <th className="hidden lg:table-cell">Request ID</th>
                </tr>
              </thead>
              <tbody>
                {data.denials.map((d) => (
                  <tr key={d.id}>
                    <td className="tabular-nums" title={when(d.at)}>
                      {view.since === 'hour' || view.since === 'day' ? clock(d.at) : when(d.at)}
                    </td>
                    <td>
                      <span className="ops-strong">{d.who?.name || d.who?.email || 'Someone signed in'}</span>
                      {d.account ? (
                        <div className="ws-item-sub">
                          <button type="button" className="ops-row-link" onClick={() => openAccount(d.account.id)}>
                            {d.account.name}
                          </button>
                        </div>
                      ) : null}
                    </td>
                    <td className="hidden md:table-cell">{d.org?.name || '—'}</td>
                    <td style={{ whiteSpace: 'normal' }} title={REASON[d.code] || undefined}>
                      <span className="ops-strong">{reasonShort(d.code)}</span>
                      {d.app || d.feature ? <span className="ops-code-sub"> · {d.feature || APP_NAMES[d.app] || d.app}</span> : null}
                      {REASON[d.code] ? <div className="ws-item-sub">{REASON[d.code]}</div> : null}
                    </td>
                    <td className="hidden lg:table-cell ui-mono" style={{ maxWidth: 220, whiteSpace: 'normal', overflowWrap: 'anywhere' }}>
                      {d.requestId || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data ? <Pager page={view.page} pages={pages} onPage={goToPage} /> : null}
      </div>
      <p className="ops-callout">
        <AlertTriangle size={16} aria-hidden="true" />
        Kept for 30 days. A customer quotes the request ID from their error; paste it in the search to see who was refused, where, and why.
      </p>
    </>
  );
}

/* -------------------------------------------------------- feature switches */
const who = (s) => {
  if (s.appSwitch) return 'Follows the subscription';
  if (s.locked) return 'Always on';
  return s.defaultEnabled ? 'Its plan; on unless a company turns it off' : 'Its plan; off until a company turns it on';
};

function AccountLinks({ list, count, openAccount }) {
  if (!count) return null;
  return (
    <span>
      {list.map((a, i) => (
        <React.Fragment key={a.id}>
          {i ? ', ' : ''}
          <button type="button" className="ops-row-link" onClick={() => openAccount(a.id)}>
            {a.name}
          </button>
        </React.Fragment>
      ))}
      {count > list.length ? ` and ${count - list.length} more` : ''}
    </span>
  );
}

export function FeatureSwitches({ openAccount }) {
  const [view, setView] = useState({ q: '', app: '', changed: 'all', page: 0 });
  const { data, error, retry, searchRef, resultsRef, goToPage, clear } = useList(opsFeatureSwitches, view, setView);
  const set = (patch) => setView((v) => ({ ...v, ...patch, page: 0 }));
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  return (
    <>
      <PageHead
        title="Feature switches"
        description="Every feature, who gets it, and the accounts CLOR switched it for. Switch one for an account on that account’s Limits tab; every change needs a reason and is logged."
        counts={data ? `${data.accountsChanged} ${data.accountsChanged === 1 ? 'account has' : 'accounts have'} a switch set by CLOR` : null}
      />
      <div className="ops-list-panel" role="region" aria-label={`Feature switches, page ${view.page + 1}`} tabIndex={-1} ref={resultsRef}>
        <div className="ops-filters" role="search">
          <SearchBox inputRef={searchRef} label="Search switches" value={view.q} onChange={(q) => set({ q })} placeholder="Search a feature" />
          <Filter label="App" value={view.app} onChange={(app) => set({ app })} options={[['', 'All'], ...Object.entries(APP_NAMES)]} />
          <Filter
            label="Show"
            value={view.changed}
            onChange={(changed) => set({ changed })}
            options={[
              ['all', 'Every switch'],
              ['changed', 'Set by CLOR somewhere'],
            ]}
          />
        </div>
        {error ? (
          <ListMessage error title="Couldn’t load this list" onAction={retry}>{error}</ListMessage>
        ) : !data ? (
          <ListSkeleton label="Loading feature switches…" />
        ) : !data.switches.length ? (
          <ListMessage onAction={view.q || view.app || view.changed !== 'all' ? () => clear({ app: '', changed: 'all' }) : null}>{view.changed === 'changed' ? 'CLOR has not switched any feature for any account.' : 'No switch matches.'}</ListMessage>
        ) : (
          <div className="ws-table-wrap">
            <table className="ws-table">
              <caption className="sr-only">Feature switches</caption>
              <thead>
                <tr>
                  <th>Switch</th>
                  <th className="hidden md:table-cell">Who gets it</th>
                  <th>Set by CLOR</th>
                  <th className="hidden lg:table-cell">Companies’ own choice</th>
                </tr>
              </thead>
              <tbody>
                {data.switches.map((s) => (
                  <tr key={s.key}>
                    <td style={{ whiteSpace: 'normal', minWidth: '14rem' }}>
                      <span className="ops-strong">{s.label}</span>
                      <div className="ws-item-sub">
                        <span className="ops-key">{s.key}</span> · {APP_NAMES[s.app] || s.appName}
                      </div>
                    </td>
                    <td className="hidden md:table-cell" style={{ whiteSpace: 'normal' }}>{who(s)}</td>
                    <td style={{ whiteSpace: 'normal' }}>
                      {!s.addedFor.count && !s.offFor.count ? (
                        <span className="ws-item-sub">Nowhere</span>
                      ) : (
                        <div className="grid gap-1">
                          {s.addedFor.count ? (
                            <div>
                              <span className="ws-pill ws-pill--ok">On for {s.addedFor.count}</span> <AccountLinks list={s.addedFor.accounts} count={s.addedFor.count} openAccount={openAccount} />
                            </div>
                          ) : null}
                          {s.offFor.count ? (
                            <div>
                              <span className="ws-pill ws-pill--off">Off for {s.offFor.count}</span> <AccountLinks list={s.offFor.accounts} count={s.offFor.count} openAccount={openAccount} />
                            </div>
                          ) : null}
                        </div>
                      )}
                    </td>
                    <td className="hidden lg:table-cell tabular-nums">
                      {s.companies.on || s.companies.off ? `On in ${s.companies.on.toLocaleString('en-IN')}, off in ${s.companies.off.toLocaleString('en-IN')}` : 'Default everywhere'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data ? <Pager page={view.page} pages={pages} onPage={goToPage} /> : null}
      </div>
      <p className="ops-callout">
        <AlertTriangle size={16} aria-hidden="true" />
        A switch CLOR sets takes effect at once and survives a renewal. Customers never see these names. When a feature is off, the refusal is listed under Access refused as “Feature switched off”.
      </p>
    </>
  );
}
