import React, { useCallback, useEffect, useMemo, useState } from 'react';
import CopyWord from '@ui/components/ui/CopyWord';
import { emoji } from '@ui/components/ui/emoji';
import { ArrowDownUp, ArrowRight, Plus, Search } from '@ui/components/ui/lineIcons';

import { GST_STATE_BY_CODE, getGstStateFromGstin } from '@ui/utils/gst';
import { isValidGstin } from '@ui/utils/gstin';
import { archiveCompany, getAccountOverview, reactivateCompany } from '@platform/admin/admin';
import { exceptionsFirst } from '@ui/components/ui/ExceptionTag';
import { AppMark, Empty, LoadError, Loading, PageHead, WsDrawer } from './wsKit';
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
const PAGE = 20;
const day = (d) => (d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '');

/** Search, sort and page the directory rows. */
export function companyRows(companies, { q = '', sort = 'name', dir = 1, page = 0 }) {
  const needle = q.trim().toLowerCase();
  const sorted = companies
    .filter((c) => !needle || `${c.name} ${c.gstin} ${c.state}`.toLowerCase().includes(needle))
    .sort((a, b) => {
      const x = a[sort];
      const y = b[sort];
      return (typeof x === 'number' ? x - y : String(x || '').localeCompare(String(y || ''))) * dir;
    });
  /* Rows with a tag (archived, or no GSTIN) come first (DESIGN.md "Status tags"). */
  const rows = exceptionsFirst(sorted, (c) => c.archived || !c.gstin);
  return { total: rows.length, rows: rows.slice(page * PAGE, page * PAGE + PAGE), pages: Math.max(1, Math.ceil(rows.length / PAGE)) };
}

export default function Companies({ tenant, addCompany, switchCompany, companies: tenants = [], catalog = [], openScreen, params }) {
  const [data, setData] = useState(null);
  /* A read that failed says so with a retry: "No company yet" after a failed read is not true. */
  const [loadError, setLoadError] = useState('');
  const [view, setView] = useState({ q: '', sort: 'name', dir: 1, page: 0 });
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

  const companies = data?.companies || [];
  const list = useMemo(() => companyRows(companies, view), [companies, view]);
  const limit = data?.plan?.limits?.maxCompanies ?? null;
  const incomplete = companies.filter((c) => !c.gstin && !c.archived).length;
  /* Archived companies are kept for their records and do not take a place on the plan. */
  const activeCount = companies.filter((c) => !c.archived).length;
  const archivedCount = companies.length - activeCount;
  const atLimit = limit != null && activeCount >= limit;
  const sortBy = (key) => setView((v) => ({ ...v, sort: key, dir: v.sort === key ? -v.dir : 1, page: 0 }));
  const th = (key, label, num) => (
    <th className={num ? 'ws-mid' : undefined} aria-sort={view.sort === key ? (view.dir > 0 ? 'ascending' : 'descending') : 'none'}>
      <button type="button" onClick={() => sortBy(key)}>
        {label} <ArrowDownUp size={12} aria-hidden="true" />
      </button>
    </th>
  );

  return (
    <div className="ws">
      <div className="ws-inner">
        <PageHead
          crumbs={['Companies', 'All companies']} scope="account"
          icon={PAGE_ICON}
          /* Search and the count sit on the title's row: a row of their own under it left the page top half empty (owner, 17 Nov 2026). */
          tools={
            <div className="ws-filters ws-head-tools" role="search">
              <label className="ws-search">
                <span className="sr-only">Search companies</span>
                <Search size={16} aria-hidden="true" />
                <input className="ui-input" value={view.q} onChange={(e) => setView((v) => ({ ...v, q: e.target.value, page: 0 }))} placeholder="Search by name, GSTIN or state" />
              </label>
              {data ? (
                <span className="ws-list-meta">
                  {activeCount} {activeCount === 1 ? 'company' : 'companies'}
                  {limit != null ? ` · ${limit} allowed on your plan` : ''}
                  {archivedCount ? ` · ${archivedCount} archived` : ''}
                  {incomplete ? ` · ${incomplete} without a GSTIN` : ''}
                </span>
              ) : null}
            </div>
          }
          title="Companies"
          actions={
            addCompany ? (
              <button type="button" className="ws-btn ws-btn--primary" onClick={() => setAdding(true)} disabled={atLimit} title={atLimit ? 'Your plan’s company allowance is used up.' : undefined}>
                <Plus size={16} aria-hidden="true" /> Add company
              </button>
            ) : null
          }
        />

        {data === null && loadError ? (
          <LoadError onRetry={() => { setLoadError(''); load(); }}>{loadError}</LoadError>
        ) : data === null ? (
          <Loading shape="rows" rows={3} label="Loading companies…" />
        ) : list.total === 0 ? (
          <Empty icon={PAGE_ICON} compact action={!companies.length && addCompany && !atLimit ? { label: 'Add company', onClick: () => setAdding(true) } : null}>
            {companies.length ? 'No company matches this search.' : 'No company yet.'}
          </Empty>
        ) : (
          <div className="ws-activity-layout">
          <div className="ws-activity-main">
          <div className="ws-table-wrap">
            <table className="ws-table ws-sec-table ws-activity-table ws-co-table">
              <caption className="sr-only">Companies in this account</caption>
              <colgroup>
                <col className="ws-co-name" />
                <col className="ws-co-gstin" />
                <col className="ws-co-pan" />
                <col className="ws-co-apps" />
                <col className="ws-co-people" />
                <col className="ws-co-status" />
                <col className="ws-co-act" />
              </colgroup>
              <thead>
                <tr>
                  {th('name', 'Company')}
                  <th>GSTIN</th>
                  <th>PAN</th>
                  <th className="ws-mid">Apps</th>
                  {th('people', 'Members', true)}
                  <th className="ws-mid">Status</th>
                  <th className="ws-th-menu"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {list.rows.map((c) => {
                  const current = c.orgId === tenant?.id;
                  const sub = [c.state, c.since ? `added ${day(c.since)}` : '', c.invoices ? `${c.invoices} invoice${c.invoices === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · ');
                  return (
                    <tr key={c.orgId} data-current={current ? '' : undefined}>
                      <td>
                        <button type="button" className="ws-name-link" onClick={() => setOpenId(c.orgId)}>{c.name}</button>
                        {current ? <span className="ws-here">You are here</span> : null}
                        {sub ? <span className="ws-cell-sub">{sub}</span> : null}
                      </td>
                      <td className="ws-mono">{c.gstin ? <><span>{c.gstin}</span> <CopyWord value={c.gstin} what="GSTIN" /></> : <span className="ws-missing">Not added</span>}</td>
                      <td className="ws-mono">{c.pan || '—'}</td>
                      <td className="ws-mid">
                        <span className="ws-appmarks">
                          {(c.apps || []).length ? c.apps.map((id) => <AppMark key={id} app={id} size={20} />) : <span className="ws-cell-sub">None</span>}
                        </span>
                      </td>
                      <td className="ws-mid ui-num">{c.people}</td>
                      <td className="ws-mid">
                        {c.archived ? (
                          <span className="ws-state" data-tone="off">Archived</span>
                        ) : c.gstin ? (
                          /* The expected state wears no tag; a screen reader still hears it. */
                          <span className="sr-only">Active</span>
                        ) : (
                          <span className="ws-state" data-tone="warn">Needs GSTIN</span>
                        )}
                      </td>
                      <td className="num">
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
          </div>

          {/* The right side (owner, 19 Nov 2026): the plan's allowance, what is left to set up, and the apps in use. */}
          <aside className="ws-activity-side" aria-label="Companies summary">
            <section className="ws-activity-box">
              <p className="ws-activity-box-title">On your plan</p>
              <p className="ws-activity-big"><span className="ui-num">{activeCount}</span> {limit != null ? `of ${limit}` : ''} {activeCount === 1 && limit == null ? 'company' : 'companies'}</p>
              {limit != null ? (
                <span className="ws-activity-bar ws-plan-bar"><span style={{ width: `${Math.min(100, Math.round((activeCount / Math.max(1, limit)) * 100))}%` }} /></span>
              ) : null}
              <p className="ws-activity-sub">{atLimit ? 'Allowance used up: change plan to add one.' : limit != null ? `${limit - activeCount} more can be added` : 'No limit on your plan'}</p>
            </section>
            <section className="ws-activity-box">
              <p className="ws-activity-box-title">To finish</p>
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
              <p className="ws-activity-box-title">Members</p>
              <p className="ws-activity-big"><span className="ui-num">{companies.reduce((n, c) => n + (c.people || 0), 0)}</span> members, counted by company</p>
              <p className="ws-side-note">One person in two companies counts in each.</p>
              {openScreen ? (
                <button type="button" className="ws-row-link" onClick={() => openScreen('members')}>
                  See members <ArrowRight size={14} aria-hidden="true" />
                </button>
              ) : null}
            </section>
          </aside>
          </div>
        )}

        {list.pages > 1 ? (
          <nav className="flex items-center gap-2" aria-label="Pages">
            <button type="button" className="ws-btn ws-btn--quiet ws-btn--small" disabled={view.page === 0} onClick={() => setView((v) => ({ ...v, page: v.page - 1 }))}>Previous</button>
            <span className="ws-head-meta">Page {view.page + 1} of {list.pages}</span>
            <button type="button" className="ws-btn ws-btn--quiet ws-btn--small" disabled={view.page + 1 >= list.pages} onClick={() => setView((v) => ({ ...v, page: v.page + 1 }))}>Next</button>
          </nav>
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
