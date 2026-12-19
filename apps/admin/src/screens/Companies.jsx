import { companyRows } from './companyRows';
import ColumnGrip from '@ui/components/list/ColumnGrip';
import ListViews from '@ui/components/list/ListViews';
import useListNavigation from '@ui/components/list/useListNavigation';
import { ListSkeleton, ListMessage } from '@ui/components/ui/ListFeedback';
import React, { useCallback, useLayoutEffect, useEffect, useMemo, useState } from 'react';
import { PartsRing } from '@ui/components/ui/FigureViews';
import CopyWord from '@ui/components/ui/CopyWord';
import { emoji } from '@ui/components/ui/emoji';
import { ArrowDown, ArrowUp, ArrowDownUp, ArrowRight, Plus, Search } from '@ui/components/ui/lineIcons';

import { GST_STATE_BY_CODE, getGstStateFromGstin } from '@ui/utils/gst';
import { isValidGstin } from '@ui/utils/gstin';
import { archiveCompany, getAccountOverview, reactivateCompany } from '@platform/admin/admin';
import { AppMark, PageHead, WsDrawer } from './wsKit';
import CompanyDetail from './CompanyDetail';
import './workspace.css';
import './ws-home.css';
import './ws-security.css';
import { errorWords } from '@ui/utils/errorWords';
import { Button } from '@ui/components/ui/Primitives';
import { SelectField } from '@ui/components/ui/SelectField';

/* This page's colour icon, the one its menu item wears. */
const PAGE_ICON = emoji('classical-building');

/**
 * Workspace → Company → Companies (redesign W-R5).
 *
 * The legal entities in this account: a directory with search, sorting and
 * paging, the plan's company allowance, and adding a company. Figures are the
 * server's (/account/overview); "setup incomplete" means what it says — no
 * GSTIN on record — not a guess. Adding a company goes through the same
 * server route as signup (plan limit and quota lock included); it switches to
 * the new company when made.
 */
const STATES = [...new Set(Object.values(GST_STATE_BY_CODE))].sort((a, b) => a.localeCompare(b));
const day = (d) => (d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '');

export default function Companies({ tenant, addCompany, switchCompany, companies: tenants = [], catalog = [], openScreen, params }) {
  const { searchRef, resultsRef, focusSearch, focusResults } = useListNavigation();
  const [data, setData] = useState(null);
  /* A read that failed says so with a retry: "No company yet" after a failed read is not true. */
  const [loadError, setLoadError] = useState('');
  const [view, setView] = useState({ q: '', status: 'all', sort: 'priority', dir: 1, page: 0 });
  useLayoutEffect(() => {
    if (resultsRef.current) resultsRef.current.parentElement.scrollTop = 0;
  }, [view, resultsRef]);
  const [adding, setAdding] = useState(false);
  /* A link to one company (search) opens its page straight away. */
  const [openId, setOpenId] = useState(() => (typeof params?.open === 'string' ? params.open : ''));

  const load = useCallback(() => {
    getAccountOverview()
      .then((d) => {
        setData(d);
        setLoadError('');
      })
      .catch((e) => {
        setLoadError(errorWords(e, 'load the companies'));
      });
  }, []);
  useEffect(load, [load]);

  const companies = useMemo(() => data?.companies || [], [data]);
  const statuses = [['all', 'All statuses'], ['active', 'Active'], ['missing', 'Needs GSTIN'], ['archived', 'Archived']];
  const orders = [['priority:1', 'Flagged companies first'], ['name:1', 'Company name (A–Z)'], ['name:-1', 'Company name (Z–A)'], ['people:1', 'Fewest members'], ['people:-1', 'Most members']];
  const applyOrder = ({ order, status = view.status }) => {
    const [sort, dir] = order.split(':');
    setView(v => ({ ...v, status, sort, dir: Number(dir), page: 0 }));
  };
  const list = useMemo(() => companyRows(companies, view), [companies, view]);
  const limit = data?.plan?.limits?.maxCompanies ?? null;
  const incomplete = companies.filter((c) => !c.gstin && !c.archived).length;
  /* Archived companies are kept for their records and do not take a place on the plan. */
  const activeCount = companies.filter((c) => !c.archived).length;
  const archivedCount = companies.length - activeCount;
  const atLimit = limit != null && activeCount >= limit;
  const goToPage = (page) => {
    setView((v) => ({ ...v, page }));
    focusResults();
  };
  const sortBy = (key) => setView((v) => ({ ...v, sort: key, dir: v.sort === key ? -v.dir : 1, page: 0 }));
  const Direction = view.dir > 0 ? ArrowUp : ArrowDown;
  const th = (key, label) => (
    <th scope="col" role="columnheader" aria-label={label} data-company-column={key} aria-sort={view.sort === key ? (view.dir > 0 ? 'ascending' : 'descending') : 'none'}>
      <button type="button" onClick={() => sortBy(key)}>
        {label} {view.sort === key ? <Direction size={14} aria-hidden="true" /> : <ArrowDownUp size={14} aria-hidden="true" />}
      </button>
      {key === 'name' && <ColumnGrip label={label} />}
    </th>
  );

  return (
    <div className="ws ws-companies">
      <div className="ws-inner ws-board">
        <PageHead
          crumbs={['Companies', 'All companies']} scope="account"
          icon={PAGE_ICON}
          counts={data ? [
            `${activeCount} ${activeCount === 1 ? 'company' : 'companies'}`,
            archivedCount ? `${archivedCount} archived` : '',
            incomplete ? `${incomplete} without a GSTIN` : '',
          ].filter(Boolean).join(' · ') : null}
          title="Companies"
          actions={
            addCompany ? (
              <button type="button" className="ws-btn ws-btn--primary" onClick={() => setAdding(true)} disabled={atLimit} title={atLimit ? 'Your plan’s company allowance is used up.' : undefined}>
                <Plus size={16} aria-hidden="true" /> Add company
              </button>
            ) : null
          }
        />

        <div className="ws-board-card">
          {companies.length ? (
            <div className="ws-co-tools" role="search" aria-label="Find a company">
              <label className="ws-search">
                <span className="sr-only">Search companies</span>
                <Search size={16} aria-hidden="true" />
                <input ref={searchRef} type="search" className="ui-input" value={view.q} onChange={(event) => setView((v) => ({ ...v, q: event.target.value, page: 0 }))} placeholder="Search by name, GSTIN or state" />
              </label>
              <select className="ui-select ws-co-filter" aria-label="Filter by status" value={view.status}
                onChange={(event) => setView((v) => ({ ...v, status: event.target.value, page: 0 }))}>
                <option value="all">All statuses ({companies.length})</option>
                <option value="active">Active ({activeCount - incomplete})</option>
                <option value="missing">Needs GSTIN ({incomplete})</option>
                <option value="archived">Archived ({archivedCount})</option>
              </select>
              <div className="ws-co-sort">
                <label htmlFor="company-sort">Sort by</label>
                <select id="company-sort" className="ui-select" value={`${view.sort}:${view.dir}`} onChange={e => applyOrder({ order: e.target.value })}>
                  {orders.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                </select>
              </div>
              <ListViews scope="admin.companies" fields={{ status: statuses, order: orders }}
                value={{ status: view.status, order: `${view.sort}:${view.dir}` }} onApply={applyOrder} />
            </div>
          ) : null}

          {data === null && loadError ? (
            <ListMessage error title="Couldn’t load companies" onAction={() => { setLoadError(''); load(); }}>{loadError}</ListMessage>
          ) : data === null ? (
            <ListSkeleton label="Loading companies…" />
          ) : !companies.length ? (
            <ListMessage empty title="No company yet." action="Add company" onAction={addCompany && !atLimit ? () => setAdding(true) : null}>
              Companies in this account will appear here with their tax details, apps and members.
            </ListMessage>
          ) : !list.total ? (
            <ListMessage title={view.status === 'all' ? 'No company matches this search.' : 'No companies match these filters.'}
              action={view.status === 'all' ? 'Clear search' : 'Clear filters'}
              onAction={() => { setView((v) => ({ ...v, q: '', status: 'all', page: 0 })); focusSearch(); }} />
          ) : (
            <div className="ws-table-wrap lv-scroll">
              <table ref={resultsRef} tabIndex={-1} className="ws-table ws-co-table" role="table">
                <caption className="sr-only">Companies in this account</caption>
                <thead role="rowgroup">
                  <tr role="row">
                    {th('name', 'Company')}
                    <th scope="col" role="columnheader" data-company-column="tax">Tax IDs<ColumnGrip label="Tax IDs" /></th>
                    <th scope="col" role="columnheader" data-company-column="state">State</th>
                    <th scope="col" role="columnheader" data-company-column="apps">Apps</th>
                    {th('people', 'Members')}
                    <th scope="col" role="columnheader" data-company-column="status">Status</th>
                    <th scope="col" role="columnheader" data-company-column="actions"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody role="rowgroup">
                  {list.rows.map((c) => {
                    const current = c.orgId === tenant?.id;
                    const sub = [c.since ? `added ${day(c.since)}` : '', c.invoices ? `${c.invoices} invoice${c.invoices === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · ');
                    return (
                      <tr key={c.orgId} role="row" data-current={current ? '' : undefined}>
                        <td role="cell" data-company-column="name">
                          <button type="button" className="ws-name-link" onClick={() => setOpenId(c.orgId)}>{c.name}</button>
                          {sub ? <span className="ws-cell-sub">{sub}</span> : null}
                          {current ? <span className="ws-cell-sub">You are here</span> : null}
                        </td>
                        <td role="cell" data-company-column="tax">
                          <div className="ws-co-tax-row">
                            <span className="ws-cell-sub">GSTIN</span>
                            {c.gstin ? <><span className="ws-mono">{c.gstin}</span><CopyWord value={c.gstin} what="GSTIN" /></> : <span className="ws-cell-sub">Not added</span>}
                          </div>
                          <div className="ws-co-tax-row">
                            <span className="ws-cell-sub">PAN</span>
                            <span className="ws-mono">{c.pan || '—'}</span>
                          </div>
                        </td>
                        <td role="cell" data-company-column="state">{c.state || '—'}</td>
                        <td role="cell" data-company-column="apps">
                          <span className="ws-co-field" aria-hidden="true">Apps</span>
                          <span className="ws-appmarks">
                            {(c.apps || []).length ? c.apps.map((id) => <AppMark key={id} app={id} size={20} />) : <span className="ws-cell-sub">None</span>}
                          </span>
                        </td>
                        <td role="cell" data-company-column="people" className="ui-num">
                          <span className="ws-co-field" aria-hidden="true">Members</span>
                          {c.people}
                        </td>
                        <td role="cell" data-company-column="status">
                          <span className="ws-co-field" aria-hidden="true">Status</span>
                          {c.archived ? <span className="ws-state" data-tone="off">Archived</span>
                            : c.gstin ? <span className="ws-cell-sub">Active</span>
                            : <span className="ws-state" data-tone="warn">Needs GSTIN</span>}
                        </td>
                        <td role="cell" data-company-column="actions">
                          {!current && switchCompany ? (
                            <button type="button" className="ws-row-link" onClick={() => switchCompany(c.orgId)} aria-label={`Switch to ${c.name}`}>
                              Switch <ArrowRight size={14} aria-hidden="true" />
                            </button>
                          ) : (
                            <button type="button" className="ws-row-link" aria-label={`Open ${c.name}`} onClick={() => setOpenId(c.orgId)}>
                              Open <ArrowRight size={14} aria-hidden="true" />
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {list.pages > 1 ? (
            <nav className="flex items-center gap-2" aria-label="Pages">
              <button type="button" className="ws-btn ws-btn--quiet ws-btn--small" disabled={view.page === 0} onClick={() => goToPage(view.page - 1)}>Previous</button>
              <span className="ws-head-meta">Page {view.page + 1} of {list.pages}</span>
              <button type="button" className="ws-btn ws-btn--quiet ws-btn--small" disabled={view.page + 1 >= list.pages} onClick={() => goToPage(view.page + 1)}>Next</button>
            </nav>
          ) : null}
        </div>
        {companies.length ? (
          <aside className="ws-activity-side ws-co-summary" aria-label="Companies summary">
            <section className="ws-activity-box">
              <h2 className="ws-activity-box-title">On your plan</h2>
              {limit > 0 && activeCount <= limit ? (
                <PartsRing
                  label="Company allowance"
                  middle={activeCount}
                  middleWords={`of ${limit} companies`}
                  parts={[
                    { key: 'used', label: 'In use', value: activeCount },
                    { key: 'open', label: 'Available', value: limit - activeCount, tone: 'none' },
                  ]}
                />
              ) : (
                <p className="ws-activity-big"><span className="ui-num">{activeCount}</span> {limit != null ? `of ${limit}` : ''} {activeCount === 1 && limit == null ? 'company' : 'companies'}</p>
              )}
              <p className="ws-activity-sub">{atLimit ? 'Allowance used up: change plan to add one.' : limit != null ? `${limit - activeCount} more can be added` : 'No limit on your plan'}</p>
            </section>
            <section className="ws-activity-box">
              <h2 className="ws-activity-box-title">To finish</h2>
              {incomplete ? (
                <ul className="ws-activity-list">
                  {companies.filter((c) => !c.gstin && !c.archived).map((c) => (
                    <li key={c.orgId}>
                      <button type="button" className="ws-row-link" onClick={() => setOpenId(c.orgId)}>Add GSTIN for {c.name}</button>
                    </li>
                  ))}
                </ul>
              ) : <p className="ws-side-note">Every company has its GSTIN.</p>}
            </section>
            <section className="ws-activity-box">
              <h2 className="ws-activity-box-title">Members</h2>
              <p className="ws-activity-big"><span className="ui-num">{companies.reduce((n, c) => n + (c.people || 0), 0)}</span> members, counted by company</p>
              <p className="ws-side-note">One person in two companies counts in each.</p>
              {openScreen ? (
                <button type="button" className="ws-row-link" onClick={() => openScreen('members')}>
                  See members <ArrowRight size={14} aria-hidden="true" />
                </button>
              ) : null}
            </section>
          </aside>
        ) : null}
      </div>

      <CompanyDetail
        key={openId || 'none'}
        company={companies.find((c) => c.orgId === openId) || null}
        current={openId === tenant?.id}
        catalog={catalog}
        subscriptions={tenants.find((t) => t.id === openId)?.subscriptions || (openId === tenant?.id ? tenant?.subscriptions : null) || null}
        onClose={() => setOpenId('')}
        onSwitch={switchCompany ? () => { switchCompany(openId); setOpenId(''); } : null}
        onEdit={openScreen ? () => { setOpenId(''); openScreen('company'); } : null}
        onArchive={async (orgId, body) => { await archiveCompany(orgId, body); load(); }}
        onReactivate={async (orgId) => { await reactivateCompany(orgId); load(); }}
      />

      <WsDrawer open={adding} onClose={() => setAdding(false)} title="Add a company">
        <AddCompanyForm
          onCancel={() => setAdding(false)}
          onAdd={async (body) => {
            await addCompany(body);
            setAdding(false);
          }}
        />
      </WsDrawer>
    </div>
  );
}

/** Only what a company needs to exist: its name, its state (it decides CGST/SGST or IGST) and, if registered, its GSTIN. App settings come later, in each app. */
export function AddCompanyForm({ onAdd, onCancel }) {
  const [name, setName] = useState('');
  const [gstin, setGstin] = useState('');
  const [state, setState] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const gstinClean = gstin.trim().toUpperCase();
  const gstinState = gstinClean.length >= 2 ? getGstStateFromGstin(gstinClean) : '';
  const gstinBad = gstinClean && !isValidGstin(gstinClean);
  const effectiveState = gstinState || state;

  return (
    <form
      className="grid gap-4"
      noValidate
      onSubmit={async (e) => {
        e.preventDefault();
        if (name.trim().length < 2) return setError('Give the company its name.');
        if (gstinBad) return setError('Enter a valid 15-character GSTIN.');
        if (!effectiveState) return setError('Choose the state the company is registered in.');
        setBusy(true);
        setError('');
        try {
          await onAdd({ name: name.trim(), gstin: gstinClean || undefined, state: effectiveState });
        } catch (err) {
          setError(errorWords(err, 'add the company'));
        } finally {
          setBusy(false);
        }
      }}
    >
      {error ? <p role="alert" className="text-sm" style={{ color: 'rgb(var(--neg))' }}>{error}</p> : null}
      <div className="grid gap-1">
        <label htmlFor="co-name" className="text-sm font-semibold">Company name <span className="ui-required" aria-hidden="true">*</span></label>
        <input id="co-name" className="ui-input" value={name} onChange={(e) => setName(e.target.value)} required autoComplete="organization" />
      </div>
      <div className="grid gap-1">
        <label htmlFor="co-gstin" className="text-sm font-semibold">GSTIN <span className="ui-caption">(optional)</span></label>
        <input id="co-gstin" className="ui-input ui-mono" value={gstin} onChange={(e) => setGstin(e.target.value)} maxLength={15} aria-invalid={gstinBad || undefined} aria-describedby="co-gstin-help" spellCheck={false} />
        <span id="co-gstin-help" className="ui-caption">{gstinState ? `Registered in ${gstinState}.` : 'Leave it empty if the company is not registered yet.'}</span>
      </div>
      {gstinState ? null : (
        <div className="grid gap-1">
          <label htmlFor="co-state" className="text-sm font-semibold">State <span className="ui-required" aria-hidden="true">*</span></label>
          <SelectField id="co-state" className="ui-select" value={state} onChange={(e) => setState(e.target.value)} required>
            <option value="">Choose…</option>
            {STATES.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </SelectField>
        </div>
      )}
      <div className="flex gap-2">
        <Button plain className="ws-btn ws-btn--primary" loading={busy} type="submit">Add company</Button>
        <button type="button" className="ws-btn ws-btn--quiet" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
