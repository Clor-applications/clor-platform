import AdminImport from './AdminImport';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { emoji } from '@ui/components/ui/emoji';
import { ArrowDownUp, Download, MoreHorizontal, Pencil, Plus, Power, Search, Trash2 } from '@ui/components/ui/lineIcons';

import Popover from '@ui/components/ui/Popover';
import { exportRows } from '@ui/components/ListToolbar';
import { confirmDialog, notify } from '@ui/components/ui/notify';
import { GST_STATE_BY_CODE, getGstStateFromGstin, isCompanyGstEnabled } from '@ui/utils/gst';
import { gstinError } from '@ui/utils/gstinValidation';
import { PermissionButton } from '@ui/permissions/ActionGuard';
import { listBranches, createBranch, updateBranch, deleteBranch } from '@platform/admin/admin';
import { hasApp, platformContext } from '@platform/context';
import { exceptionsFirst } from '@ui/components/ui/ExceptionTag';
import { Empty, LoadError, Loading, PageHead, WsDrawer, askDiscard } from './wsKit';
import './workspace.css';
import './ws-home.css';
import './ws-security.css';
import { errorWords } from '@ui/utils/errorWords';
import { Button } from '@ui/components/ui/Primitives';
import { SelectField } from '@ui/components/ui/SelectField';

/* This page's colour icon, the one its menu item wears. */
const PAGE_ICON = emoji('convenience-store');
const EDIT_BRANCH = 'MASTERS::Company/Branch setup::EDIT';

/**
 * Workspace → Company → Branches (redesign W-R5).
 *
 * A company's places of business and GST locations: a directory with search
 * and sorting, the record in a drawer, and adding or editing one there. The
 * head office (code HO) can take the company's own address and GSTIN into
 * its empty fields, when somebody here says so (it was written on every load). A branch is deleted only while it has no
 * transactions — the server refuses otherwise and says so.
 *
 * Where the company keeps books, a branch also says what it does: Service,
 * Trading or Both. A branch that trades holds stock, so adding one adds its
 * first warehouse with it; a service branch has none.
 */
const STATES = [...new Set(Object.values(GST_STATE_BY_CODE).map((s) => String(s || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
const EMPTY_NEW = { branchCode: '', branchName: '', branchType: '', addressLine1: '', addressLine2: '', city: '', state: '', country: 'India', gstRegistrationType: 'UNREGISTERED', gstin: '', contactPerson: '', phone: '', email: '' };
const EMPTY_WAREHOUSE = { code: '', name: '', addressLine1: '', addressLine2: '', city: '', state: '', country: 'India' };
const BRANCH_TYPES = [
  ['SERVICE', 'Service'],
  ['TRADING', 'Trading'],
  ['BOTH', 'Both · Service and Trading'],
];
const GST_REG_WORD = { REGULAR: 'Regular', COMPOSITION: 'Composition', UNREGISTERED: 'Unregistered' };
export const branchTypeLabel = (type) => (type === 'SERVICE' ? 'Service' : type === 'TRADING' ? 'Trading' : 'Both');
/* Branch type decides whether a branch holds stock, which only matters to a company that keeps books. With no app list to go by (a screen opened outside the shell), it is shown. */
const asksBranchType = () => !(platformContext()?.apps || []).length || hasApp('accounting');

/** Search and sort the directory rows. */
export function branchRows(branches, { q = '', sort = 'branchCode', dir = 1 }) {
  const needle = q.trim().toLowerCase();
  return branches
    .filter((b) => !needle || ['branchCode', 'branchName', 'city', 'state', 'addressLine1', 'gstin', 'phone', 'email'].some((k) => String(b?.[k] || '').toLowerCase().includes(needle)))
    .sort((a, b) => String(a[sort] || '').localeCompare(String(b[sort] || '')) * dir);
}

export function SettingsBranches({ orgId, company, onBranchesChanged }) {
  const [branches, setBranches] = useState(null);
  const [error, setError] = useState('');
  const [view, setView] = useState({ q: '', sort: 'branchCode', dir: 1 });
  const [stateFilter, setStateFilter] = useState('');
  /** The drawer: { mode: 'create' } or { mode: 'view' | 'edit', id }. */
  const [drawer, setDrawer] = useState(null);
  const [menuFor, setMenuFor] = useState(null);
  const menuAnchorRef = useRef(null);
  /* A failed list: said with a retry, never as "no branches". Kept apart from an action's error. */
  const [importing, setImporting] = useState(false);
  const [loadError, setLoadError] = useState('');
  /* The row whose status change or delete is out: its menu waits, so nothing is sent twice. */
  const [rowBusy, setRowBusy] = useState(null);
  /* The open form holds edits: closing the drawer asks first. */
  const [formDirty, setFormDirty] = useState(false);
  /* What the head office lacks that the company profile has, offered as one click (not written on load). */
  const [headFill, setHeadFill] = useState(null);
  const [filling, setFilling] = useState(false);

  const companyDefaults = useMemo(() => {
    const profile = company?.profile?.companySettings || {};
    return {
      branchName: 'Head Office',
      addressLine1: company?.address || profile.regAddress1 || '',
      addressLine2: profile.regAddress2 || '',
      city: company?.city || profile.regCity || '',
      state: company?.state || profile.regStateName || '',
      country: company?.country || profile.regCountry || 'India',
      gstin: company?.gstin || profile.gstin || '',
      gstRegistrationType: company?.gstin || profile.gstin ? 'REGULAR' : 'UNREGISTERED',
      phone: profile.phone || '',
      email: profile.officialEmail || '',
    };
  }, [company]);
  const gstEnabled = isCompanyGstEnabled(company);
  const showType = asksBranchType();

  const load = useCallback(async () => {
    if (!orgId) return;
    setLoadError('');
    try {
      const res = await listBranches(orgId);
      const rows = Array.isArray(res.branches) ? res.branches : [];
      const headOffice = rows.find((b) => String(b.branchCode || '').trim().toUpperCase() === 'HO');
      if (headOffice) {
        /* A company GSTIN that fails its own check is not copied down, and a head office already carrying a bad one keeps its state and registration until that is corrected. */
        const badGstinHere = Boolean(gstinError(headOffice.gstin));
        const fill = Object.fromEntries(
          Object.entries(companyDefaults).filter(
            ([key, value]) =>
              value &&
              !String(headOffice[key] || '').trim() &&
              (key !== 'gstin' || !gstinError(value)) &&
              !(badGstinHere && ['state', 'gstRegistrationType'].includes(key))
          )
        );
        /* Reading the list never writes: the fill waits for a click (audit, 21 Nov 2026: every visit sent a PATCH). */
        setHeadFill(Object.keys(fill).length ? { id: headOffice.id, fill } : null);
      } else {
        setHeadFill(null);
      }
      setBranches(rows);
    } catch (err) {
      setLoadError(errorWords(err, 'load the branches'));
    }
  }, [orgId, companyDefaults]);
  useEffect(() => {
    load();
  }, [load]);

  const all = useMemo(() => branches || [], [branches]);
  /* Rows with a tag (inactive, or missing the GSTIN that GST asks for) come first. */
  const rows = useMemo(
    () => exceptionsFirst(branchRows(all, view).filter((b) => !stateFilter || b.state === stateFilter), (b) => b.isActive === false || (!b.gstin && gstEnabled)),
    [all, view, stateFilter, gstEnabled],
  );
  const statesHere = useMemo(() => [...new Set(all.map((b) => b.state).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [all]);
  const active = all.filter((b) => b.isActive !== false).length;
  const filtered = Boolean(view.q.trim() || stateFilter);
  const selected = drawer?.id ? all.find((b) => String(b.id) === String(drawer.id)) || null : null;

  const replace = (updated) => setBranches((prev) => (prev || []).map((b) => (String(b.id) === String(updated.id) ? updated : b)));

  const fillHeadOffice = async () => {
    if (!headFill || filling) return;
    setFilling(true);
    setError('');
    try {
      const synced = await updateBranch(orgId, headFill.id, headFill.fill);
      if (synced?.branch) replace(synced.branch);
      setHeadFill(null);
      notify.success('Head office filled in from the company profile.');
    } catch (err) {
      setError(errorWords(err, 'fill in the head office'));
    } finally {
      setFilling(false);
    }
  };

  /* An action's failure is said once, on the page; a toast as well said it twice. */
  const toggleStatus = async (branch) => {
    setMenuFor(null);
    if (rowBusy) return;
    setRowBusy(branch.id);
    setError('');
    try {
      const res = await updateBranch(orgId, branch.id, { isActive: branch.isActive === false });
      if (res?.branch) replace(res.branch);
      notify.success(`Branch marked ${res?.branch?.isActive === false ? 'inactive' : 'active'}.`);
      onBranchesChanged?.();
    } catch (err) {
      setError(errorWords(err, 'change the branch status'));
    } finally {
      setRowBusy(null);
    }
  };

  const remove = async (branch) => {
    setMenuFor(null);
    if (rowBusy) return;
    if (!(await confirmDialog({ title: `Delete ${branch.branchName || branch.branchCode || 'this branch'}?`, message: 'Only a branch with no transactions can be deleted. This cannot be undone.', confirmLabel: 'Delete branch', tone: 'danger' }))) return;
    setRowBusy(branch.id);
    setError('');
    try {
      await deleteBranch(orgId, branch.id);
      setBranches((prev) => (prev || []).filter((b) => b.id !== branch.id));
      if (String(drawer?.id) === String(branch.id)) setDrawer(null);
      notify.success('Branch deleted.');
      onBranchesChanged?.();
    } catch (err) {
      setError(errorWords(err, 'delete the branch'));
    } finally {
      setRowBusy(null);
    }
  };

  const [exporting, setExporting] = useState(false);
  const exportAll = async () => {
    if (exporting || !rows.length) return;
    setExporting(true);
    setError('');
    try {
      const fresh = await listBranches(orgId, { download: true });
      if (fresh?.download?.orgId !== orgId || !(Date.parse(fresh.download.expiresAt) > Date.now()))
        throw new Error('Access changed. Refresh Branches before exporting.');
      const visible = new Map(branchRows(fresh.branches, view).filter(b => !stateFilter || b.state === stateFilter).map(b => [b.id, b]));
      if (rows.some(row => !visible.has(row.id))) {
        setBranches(fresh.branches);
        setError('The branches changed. Check the updated list and export again.');
        return;
      }
      exportRows({
        fileName: 'Branches',
        label: 'branch(es)',
        columns: [
          { key: 'branchCode', label: 'Code' },
          { key: 'branchName', label: 'Branch' },
          ...(showType ? [{ key: 'branchType', label: 'Type', value: (b) => branchTypeLabel(b.branchType) }] : []),
          { key: 'city', label: 'City' },
          { key: 'state', label: 'State' },
          { key: 'gstin', label: 'GSTIN' },
        ],
        rows: rows.map(row => visible.get(row.id)),
      });
    } catch (e) {
      setError(errorWords(e, 'export branches'));
    } finally {
      setExporting(false);
    }
  };

  const byState = useMemo(() => {
    const m = new Map();
    for (const b of all) if (b.isActive !== false && b.state) m.set(b.state, (m.get(b.state) || 0) + 1);
    return [...m].sort((a, b) => b[1] - a[1]);
  }, [all]);
  const missingGstin = all.filter((b) => b.isActive !== false && !b.gstin);

  const sortBy = (key) => setView((v) => ({ ...v, sort: key, dir: v.sort === key ? -v.dir : 1 }));
  const th = (key, label) => (
    <th scope="col" role="columnheader" aria-label={label} data-branch-column={key} aria-sort={view.sort === key ? (view.dir > 0 ? 'ascending' : 'descending') : 'none'}>
      <button type="button" onClick={() => sortBy(key)}>
        {label} <ArrowDownUp size={12} aria-hidden="true" />
      </button>
    </th>
  );

  return (
    <div className="ws ws-branches">
      <div className="ws-inner ws-board">
        <PageHead
          crumbs={['Companies', 'Branches']}
          icon={PAGE_ICON}
          counts={branches ? [
            filtered ? `${rows.length} of ${all.length} branches` : `${all.length} ${all.length === 1 ? 'branch' : 'branches'}`,
            all.length - active ? `${all.length - active} marked inactive` : '',
            gstEnabled && missingGstin.length ? `${missingGstin.length} without a GSTIN` : '',
          ].filter(Boolean).join(' · ') : null}
          title="Branches"
          actions={
            <>
              <button type="button" className="ws-btn ws-btn--quiet" onClick={exportAll} disabled={exporting || !rows.length} aria-busy={exporting}>
                <Download size={16} aria-hidden="true" /> Export
              </button>
              {branches && !loadError && <PermissionButton permission="MASTERS::Company/Branch setup::CREATE" className="ws-btn ws-btn--quiet" onClick={() => setImporting(true)}>Import branches</PermissionButton>}
              <PermissionButton permission="MASTERS::Company/Branch setup::CREATE" className="ws-btn ws-btn--primary" onClick={() => setDrawer({ mode: 'create' })}>
                <Plus size={16} aria-hidden="true" /> Add branch
              </PermissionButton>
            </>
          }
        />

        {importing && orgId && <AdminImport key={orgId} kind="branches" orgId={orgId} companyName={company?.name || company?.orgName}
          onClose={() => setImporting(false)} onChange={() => { load(); onBranchesChanged?.(); }} />}
        <div className="ws-board-card">
          {all.length ? (
            <div className="ws-br-tools" role="search" aria-label="Find a branch">
              <label className="ws-search">
                <span className="sr-only">Search branches</span>
                <Search size={16} aria-hidden="true" />
                <input type="search" className="ui-input" value={view.q} onChange={(event) => setView((v) => ({ ...v, q: event.target.value }))} placeholder="Search by name, code, city or GSTIN" />
              </label>
              {statesHere.length > 1 ? (
                <div className="ws-br-region">
                  <label htmlFor="branch-state">State</label>
                  <select id="branch-state" className="ui-select" value={stateFilter} onChange={(event) => setStateFilter(event.target.value)}>
                    <option value="">All states</option>
                    {statesHere.map((st) => <option key={st}>{st}</option>)}
                  </select>
                </div>
              ) : null}
              <div className="ws-br-sort">
                <label htmlFor="branch-sort">Sort by</label>
                <select id="branch-sort" className="ui-select" value={`${view.sort}:${view.dir}`} onChange={(event) => {
                  const [sort, dir] = event.target.value.split(':');
                  setView((v) => ({ ...v, sort, dir: Number(dir) }));
                }}>
                  <option value="branchCode:1">Code A–Z</option>
                  <option value="branchCode:-1">Code Z–A</option>
                  <option value="branchName:1">Name A–Z</option>
                  <option value="branchName:-1">Name Z–A</option>
                  <option value="state:1">State A–Z</option>
                  <option value="state:-1">State Z–A</option>
                </select>
              </div>
            </div>
          ) : null}

          {error ? <p role="alert" className="text-sm" style={{ color: 'rgb(var(--neg))' }}>{error}</p> : null}
          {headFill ? (
            <p className="ws-notice">
              The head office is missing details the company profile has.{' '}
              <PermissionButton permission={EDIT_BRANCH} className="ws-row-link" disabled={filling} aria-busy={filling || undefined} onClick={fillHeadOffice}>
                {filling ? 'Filling in…' : 'Fill in from the company profile'}
              </PermissionButton>
            </p>
          ) : null}

          {branches === null && loadError ? (
            <LoadError onRetry={load}>{loadError}</LoadError>
          ) : branches === null ? (
            <Loading shape="rows" rows={3} label="Loading branches…" />
          ) : rows.length === 0 ? (
            <Empty icon={PAGE_ICON} compact action={filtered ? {
              label: 'Clear filters',
              onClick: () => {
                setView((v) => ({ ...v, q: '' }));
                setStateFilter('');
              },
            } : null} actionNode={all.length ? null : (
              <PermissionButton permission="MASTERS::Company/Branch setup::CREATE" type="button" className="ws-btn ws-btn--quiet ws-btn--small" onClick={() => setDrawer({ mode: 'create' })}>Add branch</PermissionButton>
            )}>
              {all.length ? 'No branch matches these filters.' : 'Each office, shop or warehouse of this company will be listed here.'}
            </Empty>
          ) : (
            <div className="ws-table-wrap">
              <table className="ws-table ws-br-table" role="table">
                <caption className="sr-only">Branches of this company</caption>
                <thead role="rowgroup">
                  <tr role="row">
                    {th('branchName', 'Branch')}
                    {showType ? <th scope="col" role="columnheader" data-branch-column="type">Type</th> : null}
                    {th('state', 'Location')}
                    <th scope="col" role="columnheader" data-branch-column="gstin">GSTIN</th>
                    <th scope="col" role="columnheader" data-branch-column="status">Status</th>
                    <th scope="col" role="columnheader" data-branch-column="actions"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody role="rowgroup">
                  {rows.map((b) => (
                    <tr key={b.id} role="row">
                      <td role="cell" data-branch-column="branchName">
                        <button type="button" className="ws-name-link" onClick={() => setDrawer({ mode: 'view', id: String(b.id) })}>
                          {b.branchName || b.branchCode}
                        </button>
                        <span className="ws-cell-sub ws-mono">{b.branchCode || '—'}</span>
                      </td>
                      {showType ? <td role="cell" data-branch-column="type"><span className="ws-br-field" aria-hidden="true">Type</span>{branchTypeLabel(b.branchType)}</td> : null}
                      <td role="cell" data-branch-column="state">
                        <span className="ws-br-field" aria-hidden="true">Location</span>
                        {b.city || b.state || '—'}
                        {b.city && b.state ? <span className="ws-cell-sub">{b.state}</span> : null}
                      </td>
                      <td role="cell" data-branch-column="gstin">
                        <span className="ws-br-field" aria-hidden="true">GSTIN</span>
                        {b.gstin ? <span className="ws-mono">{b.gstin}</span> : <span className="ws-cell-sub">{gstEnabled ? 'Not added' : '—'}</span>}
                      </td>
                      <td role="cell" data-branch-column="status">
                        <span className="ws-br-field" aria-hidden="true">Status</span>
                        {rowBusy === b.id ? (
                          <span className="ws-cell-sub" role="status">Saving…</span>
                        ) : b.isActive === false ? (
                          <span className="ws-state" data-tone="off">Inactive</span>
                        ) : !b.gstin && gstEnabled ? (
                          <span className="ws-state" data-tone="warn">Needs GSTIN</span>
                        ) : (
                          <span className="ws-cell-sub">Active</span>
                        )}
                      </td>
                      <td role="cell" className="ws-td-menu" data-branch-column="actions">
                        <button
                          type="button"
                          className="ws-rowmenu"
                          ref={menuFor === b.id ? menuAnchorRef : null}
                          aria-label={`Actions for ${b.branchName || b.branchCode}`}
                          /* The actions open in a popover panel (role="dialog"), not a role="menu" list. */
                          aria-haspopup="dialog"
                          disabled={Boolean(rowBusy)}
                          aria-busy={rowBusy === b.id || undefined}
                          aria-expanded={menuFor === b.id}
                          onClick={(e) => {
                            e.stopPropagation();
                            setMenuFor((prev) => (prev === b.id ? null : b.id));
                          }}
                        >
                          <MoreHorizontal size={16} aria-hidden="true" />
                        </button>
                        {menuFor === b.id ? (
                          <Popover anchorRef={menuAnchorRef} onClose={() => setMenuFor(null)} minWidth={176} maxWidth={240}>
                            <PermissionButton permission={EDIT_BRANCH} className="report-menu-item flex items-center gap-2" onClick={() => { setMenuFor(null); setDrawer({ mode: 'edit', id: String(b.id) }); }}>
                              <Pencil size={14} aria-hidden="true" /> Edit
                            </PermissionButton>
                            <PermissionButton permission={EDIT_BRANCH} className="report-menu-item flex items-center gap-2" onClick={() => toggleStatus(b)}>
                              <Power size={14} aria-hidden="true" /> Mark {b.isActive !== false ? 'inactive' : 'active'}
                            </PermissionButton>
                            <PermissionButton permission="MASTERS::Company/Branch setup::DELETE" className="report-menu-item flex items-center gap-2" style={{ color: 'rgb(var(--neg))' }} onClick={() => remove(b)}>
                              <Trash2 size={14} aria-hidden="true" /> Delete
                            </PermissionButton>
                          </Popover>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
        {all.length ? (
          <aside className="ws-activity-side ws-br-summary" aria-label="Branches summary">
            <section className="ws-activity-box">
              <h2 className="ws-activity-box-title">Active branches by state</h2>
              <p className="ws-activity-big"><span className="ui-num">{active}</span> active</p>
              <p className="ws-activity-sub">{all.length - active ? `${all.length - active} inactive` : 'None marked inactive'}</p>
              {byState.length ? (
                <ul className="ws-activity-bars ws-activity-bars--wide" aria-label="By state">
                  {byState.map(([st, n]) => (
                    <li key={st}>
                      <span className="ws-activity-bar-label">{st}</span>
                      <span className="ws-activity-bar"><span style={{ width: `${(n / byState[0][1]) * 100}%` }} /></span>
                      <span className="ws-activity-bar-n ui-num">{n}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </section>
            <section className="ws-activity-box">
              <h2 className="ws-activity-box-title">To finish</h2>
              {gstEnabled && missingGstin.length ? (
                <ul className="ws-activity-list">
                  {missingGstin.map((b) => (
                    <li key={b.id}>
                      <PermissionButton permission={EDIT_BRANCH} className="ws-row-link" onClick={() => setDrawer({ mode: 'edit', id: String(b.id) })}>Add GSTIN for {b.branchName || b.branchCode}</PermissionButton>
                    </li>
                  ))}
                </ul>
              ) : <p className="ws-side-note">{gstEnabled ? 'Every branch has its GSTIN.' : 'GST is off for this company, so branches need no GSTIN.'}</p>}
            </section>
            {gstEnabled ? (
              <section className="ws-activity-box">
                <h2 className="ws-activity-box-title">One GSTIN per state</h2>
                <p className="ws-side-note">A branch in another state needs its own GST registration. Branches in the same state can share the company's GSTIN.</p>
              </section>
            ) : null}
          </aside>
        ) : null}
      </div>

      <WsDrawer
        open={Boolean(drawer)}
        onClose={() => { setDrawer(null); setFormDirty(false); }}
        dirty={formDirty && (drawer?.mode === 'create' || drawer?.mode === 'edit')}
        title={drawer?.mode === 'create' ? 'Add a branch' : drawer?.mode === 'edit' ? 'Edit branch' : selected?.branchName || 'Branch'}
        description={drawer?.mode === 'create' ? '' : selected?.branchCode || ''}
        actions={
          drawer?.mode === 'view' && selected ? (
            <PermissionButton permission={EDIT_BRANCH} className="ws-btn ws-btn--quiet ws-btn--small" onClick={() => setDrawer({ mode: 'edit', id: String(selected.id) })}>
              <Pencil size={14} aria-hidden="true" /> Edit
            </PermissionButton>
          ) : null
        }
      >
        {drawer?.mode === 'create' ? (
          <BranchForm
            key="create"
            initial={{ ...EMPTY_NEW, gstRegistrationType: gstEnabled ? 'REGULAR' : 'UNREGISTERED' }}
            gstEnabled={gstEnabled}
            showType={showType}
            onDirty={setFormDirty}
            onCancel={async () => { if (await askDiscard(formDirty)) { setFormDirty(false); setDrawer(null); } }}
            submitLabel="Add branch"
            onSubmit={async (f, w) => {
              const t = (v) => String(v || '').trim();
              if (!t(f.state)) throw new Error('Choose the state the branch is in.');
              if (showType && !f.branchType) throw new Error('Choose whether this is a Service, Trading, or Both branch.');
              if (gstEnabled && !t(f.gstin)) throw new Error('Enter the branch’s GSTIN. GST is on for this company.');
              const badGstin = gstinError(f.gstin);
              if (badGstin) throw new Error(badGstin);
              const holdsStock = showType && f.branchType !== 'SERVICE';
              if (holdsStock && (!t(w.code) || !t(w.name) || !t(w.addressLine1) || !t(w.state))) {
                throw new Error('Trading branches keep stock: enter the warehouse code, name, address and state.');
              }
              const { branchType, ...rest } = f;
              const payload = {
                ...rest,
                ...(showType ? { branchType } : {}),
                gstRegistrationType: gstEnabled && f.gstRegistrationType === 'UNREGISTERED' ? 'REGULAR' : f.gstRegistrationType,
                gstin: f.gstin || null,
                contactPerson: t(f.contactPerson) || null,
                phone: t(f.phone) || null,
                email: t(f.email) || null,
                /* A branch that trades is created together with its first warehouse. */
                ...(holdsStock ? { warehouse: { ...w, code: t(w.code).toUpperCase(), name: t(w.name), addressLine1: t(w.addressLine1), state: t(w.state) } } : {}),
              };
              const res = await createBranch(orgId, payload);
              setBranches((prev) => [...(prev || []), res.branch]);
              /* Saving opens what was saved, so what was stored can be checked at once. */
              setDrawer(res?.branch?.id ? { mode: 'view', id: String(res.branch.id) } : null);
              notify.success(`Branch "${res.branch?.branchName || payload.branchName}" created.`);
              onBranchesChanged?.();
            }}
          />
        ) : drawer?.mode === 'edit' && selected ? (
          <BranchForm
            key={`edit-${selected.id}`}
            editing
            initial={{
              branchCode: String(selected.branchCode || ''),
              branchName: String(selected.branchName || ''),
              branchType: String(selected.branchType || 'BOTH'),
              addressLine1: String(selected.addressLine1 || ''),
              addressLine2: String(selected.addressLine2 || ''),
              city: String(selected.city || ''),
              state: String(selected.state || ''),
              country: String(selected.country || 'India'),
              gstRegistrationType: gstEnabled && String(selected.gstRegistrationType || '') === 'UNREGISTERED' ? 'REGULAR' : String(selected.gstRegistrationType || 'UNREGISTERED'),
              gstin: String(selected.gstin || ''),
              contactPerson: String(selected.contactPerson || ''),
              phone: String(selected.phone || ''),
              email: String(selected.email || ''),
            }}
            gstEnabled={gstEnabled}
            showType={showType}
            savedGstin={String(selected.gstin || '')}
            submitLabel="Save changes"
            onDirty={setFormDirty}
            onCancel={async () => { if (await askDiscard(formDirty)) { setFormDirty(false); setDrawer({ mode: 'view', id: String(selected.id) }); } }}
            onSubmit={async (f) => {
              const t = (v) => String(v || '').trim();
              const payload = {
                branchCode: t(f.branchCode),
                branchName: t(f.branchName),
                ...(showType ? { branchType: t(f.branchType) || 'BOTH' } : {}),
                addressLine1: t(f.addressLine1),
                addressLine2: t(f.addressLine2) || null,
                city: t(f.city) || null,
                state: t(f.state),
                country: t(f.country) || 'India',
                gstRegistrationType: t(f.gstRegistrationType) || 'UNREGISTERED',
                gstin: t(f.gstin) || null,
                contactPerson: t(f.contactPerson) || null,
                phone: t(f.phone) || null,
                email: t(f.email) || null,
              };
              if (!payload.branchCode) throw new Error('Enter a branch code.');
              if (!payload.branchName) throw new Error('Enter the branch name.');
              if (!payload.addressLine1) throw new Error('Enter the branch address.');
              if (!payload.state) throw new Error('Choose the state the branch is in.');
              if ((gstEnabled || payload.gstRegistrationType !== 'UNREGISTERED') && !payload.gstin) throw new Error('Enter the branch’s GSTIN. GST is on for this company.');
              /* A GSTIN saved before the check existed does not block other edits; a changed one must pass. */
              const gstinChanged = String(payload.gstin || '').toUpperCase() !== String(selected.gstin || '').toUpperCase();
              if (gstinChanged && gstinError(payload.gstin)) throw new Error(gstinError(payload.gstin));
              /* Only what changed is sent, so an untouched field is never re-validated or rewritten. */
              const patch = Object.fromEntries(Object.entries(payload).filter(([key, value]) => String(value ?? '') !== String(selected[key] ?? '')));
              if (!Object.keys(patch).length) {
                setDrawer({ mode: 'view', id: String(selected.id) });
                return;
              }
              const res = await updateBranch(orgId, selected.id, patch);
              if (res?.branch) replace(res.branch);
              else await load();
              /* Back to the record just saved, not out of it. */
              setDrawer({ mode: 'view', id: String(selected.id) });
              notify.success(`Branch "${payload.branchName}" saved.`);
            }}
          />
        ) : selected ? (
          <BranchDetail branch={selected} showType={showType} />
        ) : null}
      </WsDrawer>
    </div>
  );
}

/** The record, read. */
function BranchDetail({ branch: b, showType = false }) {
  const rows = [
    ['Code', b.branchCode, true],
    ['Name', b.branchName],
    ...(showType ? [['Type', branchTypeLabel(b.branchType)]] : []),
    ['Status', b.isActive !== false ? 'Active' : 'Inactive'],
    ['Address', [b.addressLine1, b.addressLine2].filter(Boolean).join(', ')],
    ['Location', [b.city, b.state, b.country].filter(Boolean).join(', ')],
    ['GST registration', GST_REG_WORD[b.gstRegistrationType] || 'Unregistered'],
    ['GSTIN', b.gstin, true],
    ['Contact person', b.contactPerson],
    ['Phone', b.phone],
    ['Email', b.email],
  ];
  return (
    <dl className="grid gap-4 sm:grid-cols-2">
      {rows.map(([label, value, mono]) => (
        <div key={label}>
          <dt className="ws-stat-note">{label}</dt>
          <dd className={`text-sm ${mono ? 'ui-mono' : ''}`}>{value || '—'}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Adding or editing a branch. `onSubmit` throws with a sentence to show. */
function BranchForm({ initial, editing = false, gstEnabled, showType = false, savedGstin = '', submitLabel, onSubmit, onCancel, onDirty }) {
  const [f, setF] = useState(initial);
  /* The first warehouse of a new branch that holds stock. */
  const [w, setW] = useState(EMPTY_WAREHOUSE);
  /* Edits not yet saved, told to the drawer so closing it asks first. */
  const [startF] = useState(() => JSON.stringify(initial));
  const dirty = JSON.stringify(f) !== startF || JSON.stringify(w) !== JSON.stringify(EMPTY_WAREHOUSE);
  useEffect(() => {
    onDirty?.(dirty);
  }, [dirty, onDirty]);
  useEffect(() => () => onDirty?.(false), [onDirty]);
  const setWarehouse = (k) => (e) => {
    const next = e.target.value;
    setError('');
    setW((p) => ({ ...p, [k]: next }));
  };
  const holdsStock = !editing && showType && Boolean(f.branchType) && f.branchType !== 'SERVICE';
  const typedGstin = String(f.gstin || '').trim();
  const gstinNote = typedGstin.length >= 15 ? gstinError(typedGstin) : '';
  const gstinIsSaved = editing && typedGstin.toUpperCase() === String(savedGstin || '').trim().toUpperCase();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => {
    const next = e.target.value;
    setError('');
    if (k === 'gstin') {
      const fromGstin = getGstStateFromGstin(String(next || '').trim());
      return setF((p) => ({ ...p, gstin: next, state: fromGstin || p.state }));
    }
    return setF((p) => ({ ...p, [k]: next }));
  };
  const field = (k, label, o = {}) => (
    <label className={`grid gap-1 ${o.wide ? 'sm:col-span-2' : ''}`}>
      <span className="text-sm font-semibold">{label}{o.required ? <span aria-hidden="true"> *</span> : null}</span>
      <input
        className={`ui-input w-full ${o.mono ? 'ui-mono' : ''}`}
        value={f[k] || ''}
        onChange={set(k)}
        required={Boolean(o.required)}
        readOnly={o.readOnly}
        aria-readonly={o.readOnly || undefined}
        title={o.title}
        type={o.type || 'text'}
        placeholder={o.placeholder}
        spellCheck={o.mono ? false : undefined}
      />
    </label>
  );
  const warehouseField = (k, label, o = {}) => (
    <label className={`grid gap-1 ${o.wide ? 'sm:col-span-2' : ''}`}>
      <span className="text-sm font-semibold">{label}{o.required ? <span aria-hidden="true"> *</span> : null}</span>
      <input
        className={`ui-input w-full ${o.mono ? 'ui-mono' : ''}`}
        value={w[k] || ''}
        onChange={setWarehouse(k)}
        required={Boolean(o.required)}
        maxLength={o.maxLength}
        spellCheck={o.mono ? false : undefined}
      />
    </label>
  );

  return (
    <form
      className="grid gap-6"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError('');
        try {
          /* Being saved: the drawer may close or move on without asking. */
          onDirty?.(false);
          await onSubmit(f, w);
        } catch (err) {
          onDirty?.(dirty);
          /* Said once, in the form beside the fields: a toast as well said it twice. */
          setError(errorWords(err, 'save the branch'));
        } finally {
          setBusy(false);
        }
      }}
    >
      {error ? <p role="alert" className="text-sm" style={{ color: 'rgb(var(--neg))' }}>{error}</p> : null}
      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="ws-panel-title mb-3">Branch</legend>
        {field('branchCode', 'Branch code', { required: true, mono: true, readOnly: editing, title: editing ? 'Branch code cannot be changed after creation' : undefined })}
        {field('branchName', 'Branch name', { required: true })}
        {showType ? (
          <label className="grid gap-1 sm:col-span-2">
            <span className="text-sm font-semibold">Branch type{editing ? null : <span aria-hidden="true"> *</span>}</span>
            <select className="ui-select" value={f.branchType || ''} onChange={set('branchType')} required={!editing}>
              {editing ? null : <option value="">Choose…</option>}
              {BRANCH_TYPES.map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
            <span className="ui-caption">
              {editing ? 'To change a service branch to Trading or Both, create its warehouse first.' : 'Trading and Both branches need a warehouse for stock.'}
            </span>
          </label>
        ) : null}
      </fieldset>
      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="ws-panel-title mb-3">Address</legend>
        {field('addressLine1', 'Address', { required: true, wide: true })}
        {field('addressLine2', 'Address line 2', { wide: true })}
        {field('city', 'City')}
        <label className="grid gap-1">
          <span className="text-sm font-semibold">State <span className="ui-required" aria-hidden="true">*</span></span>
          <SelectField className="ui-select" value={f.state} onChange={set('state')} required>
            <option value="">Choose…</option>
            {f.state && !STATES.includes(f.state) ? <option value={f.state}>{f.state}</option> : null}
            {STATES.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </SelectField>
        </label>
        {field('country', 'Country')}
      </fieldset>
      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="ws-panel-title mb-3">GST</legend>
        <label className="grid gap-1">
          <span className="text-sm font-semibold">GST registration</span>
          <select className="ui-select" value={f.gstRegistrationType} onChange={set('gstRegistrationType')}>
            <option value="REGULAR">Regular</option>
            <option value="COMPOSITION">Composition</option>
            {!gstEnabled ? <option value="UNREGISTERED">Unregistered</option> : null}
          </select>
        </label>
        {field('gstin', 'GSTIN', { mono: true, placeholder: '15 characters, e.g. 29ABCDE1234F1Z5' })}
        {gstinNote ? (
          <p role="alert" className="text-xs sm:col-span-2" style={{ color: 'rgb(var(--neg))' }}>
            {gstinNote}
            {gstinIsSaved ? ' Other branch details can still be saved.' : ''}
          </p>
        ) : null}
      </fieldset>
      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="ws-panel-title mb-3">Contact</legend>
        {field('contactPerson', 'Contact person', { wide: true })}
        {field('phone', 'Phone', { type: 'tel' })}
        {field('email', 'Email', { type: 'email' })}
      </fieldset>
      {holdsStock ? (
        <fieldset className="grid gap-4 sm:grid-cols-2">
          <legend className="ws-panel-title mb-1">Warehouse for this branch</legend>
          <p className="ui-caption sm:col-span-2">Choose the warehouse code and address. Both are saved with the branch.</p>
          {warehouseField('code', 'Warehouse code', { required: true, mono: true, maxLength: 20 })}
          {warehouseField('name', 'Warehouse name', { required: true })}
          {warehouseField('addressLine1', 'Warehouse address', { required: true, wide: true })}
          <div className="sm:col-span-2">
            <button
              type="button"
              className="ws-btn ws-btn--quiet ws-btn--small"
              onClick={() => setW((p) => ({ ...p, addressLine1: f.addressLine1, addressLine2: f.addressLine2 || '', city: f.city, state: f.state, country: f.country }))}
            >
              Use branch address
            </button>
          </div>
          {warehouseField('city', 'City')}
          <label className="grid gap-1">
            <span className="text-sm font-semibold">State <span className="ui-required" aria-hidden="true">*</span></span>
            <SelectField className="ui-select" value={w.state} onChange={setWarehouse('state')} required>
              <option value="">Choose…</option>
              {w.state && !STATES.includes(w.state) ? <option value={w.state}>{w.state}</option> : null}
              {STATES.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </SelectField>
          </label>
          {warehouseField('country', 'Country')}
        </fieldset>
      ) : null}
      <div className="flex gap-2">
        <Button plain className="ws-btn ws-btn--primary" loading={busy} type="submit">{submitLabel}</Button>
        <button type="button" className="ws-btn ws-btn--quiet" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

export default SettingsBranches;
