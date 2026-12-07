import { selectedDimensionOrg } from '../../api/dimensions';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { FileText, MoreVertical, Plus, Settings, Upload, Network } from 'lucide-react';
import { EmptyState } from '../../components/ui/Primitives';
import Drawer from '../../components/ui/Drawer';
import DocumentListShell from '../../components/list/DocumentListShell';
import { ListSearch } from '../../components/list/ListPageParts';
import { exportFormatFromKey, exportMenuItem, runListExport } from '../../components/list/exportMenu';
import { apiFetch } from '../../api/http';
import { activateCentreRecord, createCentreGroup, createCentreRecord, deactivateCentreRecord, deleteCentreGroup, importDimensions, listCentreGroups, listDimensions, updateCentreGroup, updateCentreRecord } from '../../api/dimensions';
import { downloadCsvTemplate, parseCsv, readFileText } from '../../utils/csv';
import { confirmDialog, notify } from '../../components/ui/notify';

const blank = { type: 'COST_CENTRE', name: '', description: '', branchIds: null, groupId: '' };
const blankGroup = { name: '', description: '', parentGroupId: '' };
const centreLabel = (kind) => kind === 'BOTH' ? 'Both' : kind === 'PROFIT_CENTRE' ? 'Profit Centre' : 'Cost Centre';

export default function DimensionMasters({ currentCompany, availableKinds = [], onOpenSettings = null, canCreateKinds = [], canEditKinds = [] }) {
  const kindsKey = availableKinds.join('|');
  const [centres, setCentres] = useState([]);
  const [branches, setBranches] = useState([]);
  const [groups, setGroups] = useState([]);
  const [query, setQuery] = useState('');
  const [view, setView] = useState('centres');
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState(blank);
  const readOnly = Boolean(editingId) && (form.type === 'BOTH' ? !canEditKinds.includes('COST_CENTRE') || !canEditKinds.includes('PROFIT_CENTRE') : !canEditKinds.includes(form.type));
  const canEditRow = (row) => row.kind === 'BOTH' ? canEditKinds.includes('COST_CENTRE') && canEditKinds.includes('PROFIT_CENTRE') : canEditKinds.includes(row.kind);
  const [open, setOpen] = useState(false);
  const [groupOpen, setGroupOpen] = useState(false);
  const [groupForm, setGroupForm] = useState(blankGroup);
  const [editingGroupId, setEditingGroupId] = useState(null);
  const [groupFromCentre, setGroupFromCentre] = useState(false);
  const [groupBusy, setGroupBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [menu, setMenu] = useState(null);
  const importInput = useRef(null);
  const orgId = selectedDimensionOrg(currentCompany);

  useEffect(() => {
    if (!menu) return undefined;
    const close = (event) => { if (!event.target.closest('[data-centre-menu]')) setMenu(null); };
    const closeOnEscape = (event) => { if (event.key === 'Escape') setMenu(null); };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', closeOnEscape);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', closeOnEscape); };
  }, [menu]);

  const load = useCallback(async () => {
    try {
      const rows = await Promise.all(kindsKey.split('|').filter(Boolean).map(async (kind) => ({ kind, data: await listDimensions(kind, orgId) })));
      const seen = new Set();
      setCentres(rows.flatMap(({ kind, data }) => (data.centres || []).map((centre) => ({ ...centre, kind }))).filter((centre) => {
        if (!centre.sharedKey) return true;
        if (seen.has(centre.sharedKey)) return false;
        seen.add(centre.sharedKey);
        return true;
      }).map((centre) => ({ ...centre, kind: centre.sharedKey ? 'BOTH' : centre.kind })));
    } catch (error) {
      notify.error(String(error?.message || error));
    }
  }, [kindsKey, orgId]);

  useEffect(() => {
    setOpen(false); setEditingId(null); setForm(blank); setCentres([]);
    if (!orgId) return;
    load();
    apiFetch(`/orgs/${encodeURIComponent(orgId)}/branches`, { skipWarehouseHeader: true, headers: { 'x-org-id': orgId } })
      .then((data) => setBranches(data.branches || [])).catch(() => setBranches([]));
    listCentreGroups(kindsKey.split('|')[0], orgId).then((data) => setGroups(data.groups || [])).catch(() => setGroups([]));
  }, [orgId, kindsKey, load]);

  const visibleCentres = centres.filter((row) => `${row.name} ${centreLabel(row.kind)} ${groups.find((group) => group.id === row.groupId)?.name || ''} ${row.description || ''}`.toLowerCase().includes(query.toLowerCase()));
  const visibleGroups = groups.filter((row) => `${row.name} ${row.description || ''} ${groups.find((group) => group.id === row.parentGroupId)?.name || ''}`.toLowerCase().includes(query.toLowerCase()));
  const unavailableGroupIds = new Set([editingGroupId]);
  if (editingGroupId) {
    let changed = true;
    while (changed) {
      changed = false;
      for (const group of groups) if (unavailableGroupIds.has(group.parentGroupId) && !unavailableGroupIds.has(group.id)) { unavailableGroupIds.add(group.id); changed = true; }
    }
  }
  const branchLabel = (row) => {
    const ids = row.branchIdsJson ? JSON.parse(row.branchIdsJson) : row.branchId ? [row.branchId] : null;
    if (ids === null) return 'All locations';
    return ids.map((id) => branches.find((branch) => branch.id === id)?.branchName || 'Unknown location').join(', ');
  };
  const exportColumns = [
    { key: 'name', label: 'Centre' },
    { key: 'kind', label: 'Type', value: (row) => centreLabel(row.kind) },
    { key: 'branch', label: 'Location', value: branchLabel },
    { key: 'group', label: 'Group', value: (row) => groups.find((group) => group.id === row.groupId)?.name || '' },
    { key: 'description', label: 'Description' },
    { key: 'status', label: 'Status', value: (row) => row.isActive ? 'Active' : 'Inactive' },
  ];

  const start = (row = null) => {
    setMenu(null); setEditingId(row?.id || null);
    setForm(row ? { type: row.kind, name: row.name, description: row.description || '', branchIds: row.branchIdsJson ? JSON.parse(row.branchIdsJson) : row.branchId ? [row.branchId] : null, groupId: row.groupId || '' } : { ...blank, type: canCreateKinds[0] || 'COST_CENTRE' });
    setOpen(true);
  };

  const startGroup = (row = null, fromCentre = false) => {
    setMenu(null);
    setEditingGroupId(row?.id || null);
    setGroupForm(row ? { name: row.name, description: row.description || '', parentGroupId: row.parentGroupId || '' } : blankGroup);
    setGroupFromCentre(fromCentre);
    setGroupOpen(true);
  };

  const save = async (event) => {
    event?.preventDefault();
    if (readOnly || !form.name.trim() || !form.groupId || (editingId ? false : form.type === 'BOTH' ? canCreateKinds.length !== 2 : !canCreateKinds.includes(form.type))) return;
    setBusy(true);
    try {
      const routeKind = form.type === 'BOTH' ? 'COST_CENTRE' : form.type;
      const body = { type: form.type, name: form.name.trim(), description: form.description.trim() || null, branchIds: form.branchIds, groupId: form.groupId };
      if (editingId) await updateCentreRecord(routeKind, editingId, body, orgId);
      else await createCentreRecord(routeKind, body, orgId);
      notify.success(`Centre ${editingId ? 'updated' : 'created'}`);
      setOpen(false); setEditingId(null); setForm(blank);
      await load();
      const groupData = await listCentreGroups(routeKind, orgId);
      setGroups(groupData.groups || []);
    } catch (error) { notify.error(String(error?.message || error)); }
    finally { setBusy(false); }
  };

  const saveGroup = async (event) => {
    event?.preventDefault();
    if (!groupForm.name.trim() || (editingGroupId ? !canEditKinds.length : !canCreateKinds.length)) return;
    setGroupBusy(true);
    try {
      const kind = (editingGroupId ? canEditKinds : canCreateKinds)[0];
      const body = { name: groupForm.name.trim(), description: groupForm.description.trim() || null, parentGroupId: groupForm.parentGroupId || null };
      const result = editingGroupId ? await updateCentreGroup(kind, editingGroupId, body, orgId) : await createCentreGroup(kind, body, orgId);
      const data = await listCentreGroups(kind, orgId);
      setGroups(data.groups || []);
      if (groupFromCentre) setForm((previous) => ({ ...previous, groupId: result.group.id }));
      setGroupOpen(false);
      notify.success(`Group ${editingGroupId ? 'updated' : 'created'}`);
    } catch (error) { notify.error(String(error?.message || error)); }
    finally { setGroupBusy(false); }
  };

  const removeGroup = async (row) => {
    setMenu(null);
    if (!await confirmDialog({ title: 'Delete group', message: `Delete ${row.name}? Groups with centres or child groups cannot be deleted.`, confirmLabel: 'Delete' })) return;
    try {
      await deleteCentreGroup(canEditKinds[0], row.id, orgId);
      setGroups((previous) => previous.filter((group) => group.id !== row.id));
      notify.success('Group deleted');
    } catch (error) { notify.error(String(error?.message || error)); }
  };

  const deactivate = async (row) => {
    setMenu(null);
    if (!await confirmDialog({ title: `Deactivate ${centreLabel(row.kind)}`, message: `Deactivate ${row.name}? Existing transactions will keep this reference.`, confirmLabel: 'Deactivate' })) return;
    try { await deactivateCentreRecord(row.kind === 'BOTH' ? 'COST_CENTRE' : row.kind, row.id, orgId); await load(); notify.success(`${centreLabel(row.kind)} deactivated`); }
    catch (error) { notify.error(String(error?.message || error)); }
  };

  const activate = async (row) => {
    setMenu(null);
    try { await activateCentreRecord(row.kind === 'BOTH' ? 'COST_CENTRE' : row.kind, row.id, orgId); await load(); notify.success('Centre activated'); }
    catch (error) { notify.error(String(error?.message || error)); }
  };

  const importFile = async (file) => {
    try {
      const { headers, rows } = parseCsv(await readFileText(file));
      if (!headers.includes('Name') || !headers.includes('Type') || !headers.includes('Group')) throw new Error('CSV needs Type, Name and Group columns');
      const importedKinds = [...new Set(rows.map((row) => String(row.Type || '').trim().toLowerCase()))];
      if (importedKinds.length !== 1 || !['cost centre', 'profit centre'].includes(importedKinds[0])) throw new Error('Import one centre type per file: Cost Centre or Profit Centre');
      const importKind = importedKinds[0] === 'profit centre' ? 'PROFIT_CENTRE' : 'COST_CENTRE';
      if (!canCreateKinds.includes(importKind)) throw new Error('You cannot create this centre type');
      const mapped = rows.map((row) => ({
        name: row.Name, groupName: row.Group,
        description: row.Description || '', branchCode: row['Branch Code'] || '',
        responsibleUserId: row['Responsible User ID'] || '',
        status: row.Status || 'Active',
      }));
      if (!mapped.length) throw new Error('The file has no centres');
      const result = await importDimensions(importKind, mapped, orgId);
      await load();
      notify.success(`${result.centres?.length || mapped.length} centres imported`);
    } catch (error) { notify.error(String(error?.message || error)); }
  };

  const downloadTemplate = () => downloadCsvTemplate({
    fileName: 'Centre_Import_Template',
    columns: ['Type', 'Name', 'Group', 'Description', 'Branch Code', 'Responsible User ID', 'Status'].map((key) => ({ key, label: key.replace(/\bBranch\b/g, 'Location') })),
    sample: [{ Type: 'Cost Centre', Name: 'Administration', Group: 'Operations', Description: '', 'Branch Code': '', 'Responsible User ID': '', Status: 'Active' }],
  });

  return <DocumentListShell
    entity="chartOfAccounts"
    title="Cost & Profit Centres"
    className="coa-list-page"
    headerExtras={onOpenSettings ? <button type="button" className="ui-icon-btn" aria-label="Cost & Profit Centre Settings" title="Settings" onClick={onOpenSettings}><Settings size={17} aria-hidden="true" /></button> : null}
    moreItems={view === 'groups' ? [exportMenuItem('Export Groups')] : [...(canCreateKinds.length ? [{ key: 'import', label: 'Import Centres', Icon: Upload }, { key: 'template', label: 'Download import template', Icon: FileText }] : []), exportMenuItem('Export Centres')]}
    onMoreSelect={(key) => {
      if (key === 'import') return importInput.current?.click();
      if (key === 'template') return downloadTemplate();
      const format = exportFormatFromKey(key);
      if (format && view === 'groups') runListExport({ format, title: 'Centre Groups', fileName: 'Centre_Groups', label: 'groups', columns: [{ key: 'name', label: 'Group' }, { key: 'under', label: 'Under', value: (row) => groups.find((group) => group.id === row.parentGroupId)?.name || '' }, { key: 'description', label: 'Description' }], rows: visibleGroups });
      else if (format) runListExport({ format, title: 'Cost & Profit Centres', fileName: 'Centres', label: 'centres', columns: exportColumns, rows: visibleCentres });
    }}
    primary={canCreateKinds.length ? <button className="ui-btn ui-btn-primary" type="button" onClick={() => view === 'groups' ? startGroup() : start()}><Plus size={16} /> New {view === 'groups' ? 'Group' : 'Centre'}</button> : null}
    tabs={[{ value: 'centres', label: 'Centres', tone: 'all' }, { value: 'groups', label: 'Groups', tone: 'sent' }]}
    tabsLabel="Centres and groups"
    statusValue={view}
    statusCounts={{ centres: centres.length, groups: groups.length }}
    onStatusChange={(value) => { setView(value); setQuery(''); setMenu(null); }}
    tabsExtras={<ListSearch value={query} onChange={setQuery} placeholder={view === 'groups' ? 'Search groups…' : 'Search centres…'} label={view === 'groups' ? 'Search groups' : 'Search centres'} />}
    above={<input ref={importInput} type="file" accept=".csv,text/csv" className="sr-only" aria-label="Import centres CSV" onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; if (file) importFile(file); }} />}
  >
    <div className="coa-list-body">
      <div className="ui-table-scroll">
        {view === 'centres' ? (
        <table className="ui-table ui-table-sticky coa-table centre-master-table">
          <colgroup><col style={{ width: canEditKinds.length ? '30%' : '34%' }} /><col style={{ width: '13%' }} /><col style={{ width: '18%' }} /><col style={{ width: '23%' }} /><col style={{ width: canEditKinds.length ? '9%' : '12%' }} />{canEditKinds.length > 0 && <col style={{ width: '7%' }} />}</colgroup>
          <thead><tr><th scope="col">Centre</th><th scope="col">Type</th><th scope="col">Group</th><th scope="col">Location</th><th scope="col">Status</th>{canEditKinds.length > 0 && <th scope="col" className="text-right">Action</th>}</tr></thead>
          <tbody className="ui-rows">
            {visibleCentres.length ? visibleCentres.map((row) => <tr key={row.id}>
              <td className="ui-col-entity"><button type="button" className="font-semibold text-left text-[rgb(var(--brand))] hover:underline max-w-full truncate" title={row.name} onClick={() => start(row)}>{row.name}</button></td>
              <td className="ui-col-meta ui-fg">{centreLabel(row.kind)}</td>
              <td className="ui-col-meta ui-fg" title={groups.find((group) => group.id === row.groupId)?.name || ''}>{groups.find((group) => group.id === row.groupId)?.name || '—'}</td>
              <td className="ui-col-meta ui-fg" title={branchLabel(row)}>{branchLabel(row)}</td>
              <td className="ui-col-meta ui-fg">{row.isActive ? 'Active' : 'Inactive'}</td>
              {canEditKinds.length > 0 && <td className="text-right">{canEditRow(row) && <button type="button" className="coa-action-btn ui-hover-sunken inline-flex" aria-label={`Actions for ${row.name}`} data-centre-menu onClick={(event) => { if (menu?.id === row.id) return setMenu(null); const box = event.currentTarget.getBoundingClientRect(); setMenu({ type: 'centre', id: row.id, left: Math.max(8, box.right - 176), top: Math.min(box.bottom + 4, window.innerHeight - 100) }); }}><MoreVertical size={18} /></button>}</td>}
            </tr>) : <tr><td colSpan={canEditKinds.length ? 6 : 5}><EmptyState icon={Network} kind="new" title={centres.length ? 'No centres match' : 'No centres yet'} description={centres.length ? 'Try another search.' : 'Create your first centre to start allocating entries.'} /></td></tr>}
          </tbody>
        </table>
        ) : (
          <table className="ui-table ui-table-sticky coa-table centre-master-table">
            <colgroup><col style={{ width: canEditKinds.length ? '37%' : '45%' }} /><col style={{ width: canEditKinds.length ? '33%' : '35%' }} /><col style={{ width: '20%' }} />{canEditKinds.length > 0 && <col style={{ width: '10%' }} />}</colgroup>
            <thead><tr><th scope="col">Group</th><th scope="col">Under</th><th scope="col">Centres</th>{canEditKinds.length > 0 && <th scope="col" className="text-right">Action</th>}</tr></thead>
            <tbody className="ui-rows">{visibleGroups.length ? visibleGroups.map((row) => <tr key={row.id}>
              <td className="ui-col-entity"><button type="button" className="font-semibold text-left text-[rgb(var(--brand))] hover:underline" onClick={() => startGroup(row)}>{row.name}</button></td>
              <td className="ui-col-meta ui-fg">{groups.find((group) => group.id === row.parentGroupId)?.name || 'Top level'}</td>
              <td className="ui-col-meta ui-fg">{centres.filter((centre) => centre.groupId === row.id).length}</td>
              {canEditKinds.length > 0 && <td className="text-right"><button type="button" className="coa-action-btn ui-hover-sunken inline-flex" aria-label={`Actions for group ${row.name}`} data-centre-menu onClick={(event) => { if (menu?.type === 'group' && menu.id === row.id) return setMenu(null); const box = event.currentTarget.getBoundingClientRect(); setMenu({ type: 'group', id: row.id, left: Math.max(8, box.right - 176), top: Math.min(box.bottom + 4, window.innerHeight - 100) }); }}><MoreVertical size={18} /></button></td>}
            </tr>) : <tr><td colSpan={canEditKinds.length ? 4 : 3}><EmptyState icon={Network} kind="new" title={groups.length ? 'No groups match' : 'No groups yet'} description={groups.length ? 'Try another search.' : 'Create a group to organise your centres.'} /></td></tr>}</tbody>
          </table>
        )}
      </div>
    </div>
    {menu && <div className="fixed w-44 ui-surface border ui-border-c rounded-xl shadow-lg overflow-hidden" data-centre-menu style={{ left: menu.left, top: menu.top, zIndex: 'var(--z-popover)' }}>
      {menu.type === 'group' ? (() => { const row = groups.find((item) => item.id === menu.id); return row ? <><button type="button" className="w-full px-4 py-2 text-left text-sm ui-hover-sunken" onClick={() => startGroup(row)}>Edit</button><button type="button" className="w-full px-4 py-2 text-left text-sm ui-hover-sunken text-[rgb(var(--neg))]" onClick={() => removeGroup(row)}>Delete</button></> : null; })() : (() => { const row = centres.find((item) => item.id === menu.id); return row ? <><button type="button" className="w-full px-4 py-2 text-left text-sm ui-hover-sunken" onClick={() => start(row)}>Edit</button><button type="button" className="w-full px-4 py-2 text-left text-sm ui-hover-sunken" onClick={() => row.isActive ? deactivate(row) : activate(row)}>{row.isActive ? 'Make inactive' : 'Make active'}</button></> : null; })()}
    </div>}
    <Drawer
      open={open && !groupOpen}
      onClose={() => { setOpen(false); setEditingId(null); }}
      title={editingId ? readOnly ? 'View Centre' : 'Edit Centre' : 'New Centre'}
      widthClass="w-[min(29rem,94vw)]"
      actions={<><button type="button" className="ui-btn ui-btn-secondary" onClick={() => setOpen(false)}>{readOnly ? 'Close' : 'Cancel'}</button>{!readOnly && <button type="submit" form="centre-form" className="ui-btn ui-btn-primary" disabled={busy || !form.name.trim() || !form.groupId}>{busy ? 'Saving…' : 'Save'}</button>}</>}
    >
      <form id="centre-form" onSubmit={save} className="space-y-4">
        <label className="ui-label block">Name *<input className="ui-input w-full mt-1" autoFocus maxLength={160} required disabled={readOnly} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="Enter centre name" /></label>
        <label className="ui-label block">Description<textarea className="ui-input w-full mt-1" rows={3} maxLength={1000} disabled={readOnly} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} placeholder="Optional description" /></label>
        <label className="ui-label block">Type *<select className="ui-select w-full mt-1" value={form.type} disabled={Boolean(editingId)} onChange={(event) => setForm({ ...form, type: event.target.value })}>
          {[...new Set([...(editingId ? [form.type] : []), ...canCreateKinds, ...(canCreateKinds.length === 2 ? ['BOTH'] : [])])].map((type) => <option key={type} value={type}>{centreLabel(type)}</option>)}
        </select></label>
        <div><span className="ui-label block mb-1">Location</span>
          <details className="ui-card border ui-border-c rounded-md">
            <summary className="cursor-pointer px-3 py-2 text-sm">{form.branchIds === null ? 'All locations' : form.branchIds.length === 1 ? branches.find((branch) => branch.id === form.branchIds[0])?.branchName || '1 location selected' : `${form.branchIds.length} branches selected`}</summary>
            <div className="max-h-52 overflow-y-auto border-t ui-border-c p-2 space-y-1">
              <label className="flex items-center gap-2 px-2 py-1 text-sm"><input type="checkbox" checked={form.branchIds === null} disabled={readOnly} onChange={() => setForm({ ...form, branchIds: null })} />All locations</label>
              {branches.filter((branch) => branch.isActive).map((branch) => <label key={branch.id} className="flex items-center gap-2 px-2 py-1 text-sm"><input type="checkbox" checked={form.branchIds?.includes(branch.id) || false} disabled={readOnly} onChange={() => { const next = form.branchIds === null ? [] : [...form.branchIds]; const branchIds = next.includes(branch.id) ? next.filter((id) => id !== branch.id) : [...next, branch.id]; setForm({ ...form, branchIds: branchIds.length ? branchIds : null }); }} />{branch.branchCode} · {branch.branchName}</label>)}
            </div>
          </details>
        </div>
        <div><label className="ui-label block">Group *<select className="ui-select w-full mt-1" value={form.groupId} disabled={readOnly} onChange={(event) => { const next = event.target.value; if (next === '__new__') startGroup(null, true); else setForm({ ...form, groupId: next }); }}><option value="">Select group</option>{groups.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}{canCreateKinds.length > 0 && <option value="__new__">+ Create new group</option>}</select></label>
        </div>
      </form>
    </Drawer>
    <Drawer
      open={groupOpen}
      onClose={() => setGroupOpen(false)}
      title={editingGroupId ? canEditKinds.length ? 'Edit Group' : 'View Group' : 'New Group'}
      widthClass="w-[min(28rem,94vw)]"
      actions={<><button type="button" className="ui-btn ui-btn-secondary" onClick={() => setGroupOpen(false)}>{editingGroupId && !canEditKinds.length ? 'Close' : 'Cancel'}</button>{(!editingGroupId || canEditKinds.length > 0) && <button type="submit" form="centre-group-form" className="ui-btn ui-btn-primary" disabled={groupBusy || !groupForm.name.trim()}>{groupBusy ? 'Saving…' : 'Save'}</button>}</>}
    >
      <form id="centre-group-form" onSubmit={saveGroup} className="space-y-4">
        <label className="ui-label block">Group Name *<input className="ui-input w-full mt-1" autoFocus required maxLength={120} disabled={Boolean(editingGroupId) && !canEditKinds.length} value={groupForm.name} onChange={(event) => setGroupForm({ ...groupForm, name: event.target.value })} placeholder="Enter group name" /></label>
        <label className="ui-label block">Under<select className="ui-select w-full mt-1" value={groupForm.parentGroupId} disabled={Boolean(editingGroupId) && !canEditKinds.length} onChange={(event) => setGroupForm({ ...groupForm, parentGroupId: event.target.value })}><option value="">Top level</option>{groups.filter((group) => !unavailableGroupIds.has(group.id)).map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}</select></label>
        <label className="ui-label block">Description<textarea className="ui-input w-full mt-1" rows={3} maxLength={1000} disabled={Boolean(editingGroupId) && !canEditKinds.length} value={groupForm.description} onChange={(event) => setGroupForm({ ...groupForm, description: event.target.value })} placeholder="Optional description" /></label>
      </form>
    </Drawer>
  </DocumentListShell>;
}
