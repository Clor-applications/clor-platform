import React, { useEffect, useMemo, useRef, useState } from 'react';
import PhoneInput from '@ui/components/ui/PhoneInput';
import { MoreHorizontal, Plus, Search } from '@ui/components/ui/lineIcons';
import { emoji } from '@ui/components/ui/emoji';

import { MoreButton } from '@ui/components/list/ListPageParts';
import { exportFormatFromKey, exportMenuItem, runListExport } from '@ui/components/list/exportMenu';
import { confirmDialog, notify } from '@ui/components/ui/notify';
import {
  listUsers,
  listRoles,
  createUser,
  deleteUser,
  assignUserRole,
  updateUser,
  setUserPrimaryRole,
  changeUserPassword,
  listBranches,
  listWarehouses,
  getUserAccess,
  setUserAccess,
  assignUserBranches,
  getUserBranches,
  getUserCompanies,
  setUserCompanies,
  getLeaving,
  markUserLeft,
  reactivateUser,
} from '@platform/admin/admin';
import Popover from '@ui/components/ui/Popover';
import { useFeatures } from '@ui/permissions/useFeatures';
import { failWords } from './failWords';
import { PermissionButton } from '@ui/permissions/ActionGuard';
import { selectedBranchId } from '@platform/context';
import RoleSelect from './RoleSelect';
import UserAccessPanel from './UserAccessPanel';
import UserLocationAccessTable from './UserLocationAccessTable';
import { Avatar, Empty, FilterSelect, LoadError, Loading, PageHead, WsDrawer, askDiscard } from './wsKit';
import { CountLine } from '@ui/components/ui/CountLine';
import './workspace.css';
import './ws-security.css';
import './ws-access.css';
import { errorWords } from '@ui/utils/errorWords';
import { Button } from '@ui/components/ui/Primitives';
import { SelectField } from '@ui/components/ui/SelectField';

/* The colour icons the empty lists show: each the one its menu item wears. */
const EMPTY_ICON = emoji('bust-in-silhouette');
const COMPANY_ICON = emoji('classical-building');
const BRANCH_ICON = emoji('convenience-store');

/**
 * Workspace → Access → Users (redesign W-R6).
 *
 * The logins of this company: who they are, the role each holds here, and
 * whether they may sign in. Every act opens in one side drawer — details,
 * edit, the companies a person works in, their branches, a new password —
 * so the list stays where it is. Every call and permission check is the one
 * the screen always used; the server decides and its refusal is shown as is.
 */
const normalizeId = (v) => String(v ?? '').trim();
const uniqueIds = (ids) => Array.from(new Set((Array.isArray(ids) ? ids : []).map(normalizeId).filter(Boolean)));

const branchLabel = (b) => {
  if (!b) return '';
  const code = String(b.branchCode || b.code || '').trim();
  const name = String(b.branchName || b.name || '').trim();
  if (code && name) return `${code} - ${name}`;
  return name || code || `Branch ${String(b.id)}`;
};
const nameOf = (u) => u?.fullName || u?.name || u?.email || '';

/** Users that match the search and the status filter. */
export function filterUsers(users, { q = '', status = '' }, roleName = () => '') {
  const needle = q.trim().toLowerCase();
  return users.filter((u) => {
    if (status === 'active' && u.isActive === false) return false;
    if (status === 'inactive' && u.isActive !== false) return false;
    if (!needle) return true;
    return [nameOf(u), u.email, u.username, u.code, roleName(u.roleId)].some((s) => String(s || '').toLowerCase().includes(needle));
  });
}

const EMPTY_FORM = { fullName: '', email: '', username: '', mobile: '', password: '', roleId: '', isActive: true };
const EMPTY_ACCESS = { branches: [], warehouseIds: [], warehouseRoles: [] };

const LEFT_REASON = { RESIGNED: 'Resigned', TERMINATED: 'Employment ended', ROLE_CHANGED: 'Moved to a role without access', CONTRACT_ENDED: 'Contract ended', RETIRED: 'Retired', OTHER: 'Other' };
const shortDate = (iso) => {
  const d = new Date(`${iso}T00:00:00`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
};
/** "Resigned · last day 31 Oct 2026". */
const leftLine = (left) => [LEFT_REASON[left?.reason] || 'Left', left?.lastWorkingDay ? `last day ${shortDate(left.lastWorkingDay)}` : ''].filter(Boolean).join(' · ');
const statusPill = (u) =>
  u.left ? <span className="ws-pill ws-pill--neutral">Left</span> : u.isActive !== false ? <span className="ws-pill ws-pill--ok">Active</span> : <span className="ws-pill ws-pill--neutral">Inactive</span>;

export function useCompanyUserForms(orgId, { directory, onOpen, onChanged, onCancel, allowStaffLogin = false, createOnOpen = false, removeUser = deleteUser } = {}) {
  const { isEnabled } = useFeatures();
  const branchesEnabled = isEnabled('branches');
  const [loadedUsers, setUsers] = useState([]);
  const users = directory ?? loadedUsers;
  const [roles, setRoles] = useState([]);
  const [branches, setBranches] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  /* The user list itself did not load: said with a retry, never as an empty company. */
  const [usersFailed, setUsersFailed] = useState('');
  /* A remove or reactivate that is out, as `${userId}:remove` / `${userId}:reactivate`: nothing is sent twice. */
  const [rowBusy, setRowBusy] = useState('');

  /* The drawer: { kind: 'create' | 'view' | 'edit' | 'companies' | 'branches' | 'access' | 'password', user } */
  const [panel, setPanel] = useState(() => createOnOpen ? { kind: 'create', user: null } : null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [staffLogin, setStaffLogin] = useState(createOnOpen && allowStaffLogin);
  const [createdUserId, setCreatedUserId] = useState('');
  const [createBranchIds, setCreateBranchIds] = useState([]);
  const [editForm, setEditForm] = useState({ fullName: '', email: '', mobile: '', roleId: '', isActive: true });
  /* The edit form as it opened, so closing asks only when something was changed. */
  const [editStart, setEditStart] = useState(null);
  /* Roles by branch: the person's branches with a role in each, and their warehouses. */
  const [access, setAccess] = useState(EMPTY_ACCESS);
  const [accessBranches, setAccessBranches] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
  const [companyRows, setCompanyRows] = useState([]);
  const [companyChecked, setCompanyChecked] = useState([]);
  const [branchIds, setBranchIds] = useState([]);
  const [panelLoading, setPanelLoading] = useState(false);
  const [catalogOrg, setCatalogOrg] = useState('');
  const [roleLoadError, setRoleLoadError] = useState('');
  const catalogRequest = useRef(0);
  const panelRequest = useRef(0);
  const initialPanelValues = useRef(null);
  const [password, setPassword] = useState('');
  /* Mark as left (services/leavers.ts on the server). */
  const [leave, setLeave] = useState(null);

  const activeBranchId = String(selectedBranchId() || '').trim();
  const assignableRoles = roles.filter((r) => !r.branchId);
  const branchesSorted = useMemo(() => (Array.isArray(branches) ? branches : []).slice().sort((a, b) => branchLabel(a).localeCompare(branchLabel(b))), [branches]);
  const allBranchIds = useMemo(() => branchesSorted.map((b) => normalizeId(b?.id)).filter(Boolean), [branchesSorted]);
  const roleName = (roleId) => roles.find((r) => r.id === roleId)?.name || '';
  const defaultBranch = () => activeBranchId || (branchesSorted[0]?.id != null ? String(branchesSorted[0].id) : '');

  const readCompanyUsers = directory == null;
  const loadData = async () => {
    if (!orgId) return;
    const request = ++catalogRequest.current;
    setLoading(true);
    setError('');
    const [roleResult, userResult, branchResult] = await Promise.allSettled([
      listRoles(orgId),
      readCompanyUsers ? listUsers(orgId) : null,
      branchesEnabled ? listBranches(orgId) : null,
    ]);
    if (request !== catalogRequest.current) return;
    const rolesFailed = roleResult.status === 'rejected';
    const branchesFailed = branchResult.status === 'rejected';
    const roleError = rolesFailed ? failWords(roleResult.reason, 'load the roles') : '';
    setRoleLoadError(roleError);
    setRoles(Array.isArray(roleResult.value?.roles) ? roleResult.value.roles : []);
    setBranches(Array.isArray(branchResult.value?.branches) ? branchResult.value.branches : []);
    if (readCompanyUsers) {
      if (userResult.status === 'fulfilled') {
        setUsers(Array.isArray(userResult.value?.users) ? userResult.value.users : []);
        setUsersFailed('');
      } else setUsersFailed(failWords(userResult.reason, 'load the users'));
    }
    const messages = [roleError, branchesFailed ? failWords(branchResult.reason, 'load the branches') : ''].filter(Boolean);
    setError([...new Set(messages)].join(' '));
    setCatalogOrg(orgId);
    setLoading(false);
  };

  useEffect(() => {
    loadData();
    return () => {
      // Also invalidate any newer retry from this same effect.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      catalogRequest.current++;
    };
    // The account list is supplied by Members. Its updates need not fetch the catalog again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orgId, branchesEnabled, readCompanyUsers]);

  const refresh = () => onChanged ? onChanged() : loadData();

  const open = (kind, user = null) => {
    onOpen?.();
    setError('');
    initialPanelValues.current = null;
    setPanel({ kind, user });
    return ++panelRequest.current;
  };
  const close = () => {
    panelRequest.current++;
    setPanel(null);
    setBusy(false);
    setPanelLoading(false);
    setPassword('');
  };

  const openCreate = (mode) => {
    const first = defaultBranch();
    setStaffLogin(mode === 'username');
    setCreatedUserId('');
    setForm(EMPTY_FORM);
    setCreateBranchIds(first ? [normalizeId(first)] : []);
    open('create');
  };

  const openRole = (u) => {
    setEditForm({ roleId: u.roleId || '' });
    open('role', u);
  };

  const openEdit = (u) => {
    const start = { fullName: u.fullName || u.name || '', email: u.email || '', mobile: u.mobile || '', roleId: u.roleId || '', isActive: u.isActive !== false };
    setEditForm(start);
    setEditStart(start);
    open('edit', u);
  };

  /**
   * Which companies this person can work in, all on one list: access was
   * granted a company at a time, so the answer to "what can this person see?"
   * meant visiting every company. Unticking one takes the access away.
   */
  const openCompanies = async (u) => {
    open('companies', u);
    setPanelLoading(true);
    try {
      const res = await getUserCompanies(u.id);
      const rows = Array.isArray(res?.companies) ? res.companies : [];
      setCompanyRows(rows);
      setCompanyChecked(rows.filter((c) => c.hasAccess).map((c) => String(c.orgId)));
    } catch (e) {
      setCompanyRows([]);
      setCompanyChecked([]);
      setError(errorWords(e, 'load their companies'));
    } finally {
      setPanelLoading(false);
    }
  };

  const openBranches = async (u) => {
    const request = open('branches', u);
    setPanelLoading(true);
    try {
      const res = await getUserBranches(orgId, u.id);
      if (request !== panelRequest.current) return;
      const ids = uniqueIds(res?.branchIds);
      initialPanelValues.current = ids;
      setBranchIds(ids);
    } catch (e) {
      if (request !== panelRequest.current) return;
      /* Could not read what they have: still allow setting it. */
      const first = defaultBranch();
      const ids = first ? [normalizeId(first)] : [];
      initialPanelValues.current = ids;
      setBranchIds(ids);
      setError(errorWords(e, 'load their branches'));
    } finally {
      if (request === panelRequest.current) setPanelLoading(false);
    }
  };

  /**
   * Roles by branch: a role in each branch the person works in, the warehouses
   * they may use there, and any role held at one warehouse only. A role they
   * hold company-wide is offered as the starting role of every branch, because
   * saving here replaces it with the branch roles.
   */
  const openAccess = async (u) => {
    const request = open('access', u);
    setAccess(EMPTY_ACCESS);
    setPanelLoading(true);
    try {
      const [held, branchList, warehouseList] = await Promise.all([
        getUserAccess(orgId, u.id),
        /* The branch list is not loaded with the page where the Branches feature is off; a role still belongs to a branch. */
        branches.length ? Promise.resolve({ branches }) : listBranches(orgId).catch(() => ({ branches: [] })),
        /* Warehouses belong to Accounting: a company without it has none, and that is not an error here. */
        Promise.resolve().then(() => listWarehouses(orgId)).catch(() => ({ warehouses: [] })),
      ]);
      if (request !== panelRequest.current) return;
      const direct = (held?.roles || []).filter((row) => row.roleId);
      const companyWide = direct.find((row) => !row.branchId)?.roleId || '';
      setAccessBranches(Array.isArray(branchList?.branches) ? branchList.branches : []);
      setWarehouses(Array.isArray(warehouseList?.warehouses) ? warehouseList.warehouses : []);
      const initial = {
        branches: uniqueIds(held?.branchIds).map((branchId) => ({
          branchId,
          roleId: direct.find((row) => normalizeId(row.branchId) === branchId)?.roleId || companyWide,
        })),
        warehouseIds: uniqueIds(held?.warehouseIds),
        warehouseRoles: (held?.warehouseRoles || []).map((row) => ({ warehouseId: normalizeId(row.warehouseId), roleId: normalizeId(row.roleId) })),
      };
      initialPanelValues.current = initial;
      setAccess(initial);
    } catch (e) {
      if (request === panelRequest.current) setError(failWords(e, 'load their branches and roles'));
    } finally {
      if (request === panelRequest.current) setPanelLoading(false);
    }
  };

  const act = async (fn, fallback) => {
    setBusy(true);
    setError('');
    try {
      await fn();
      return true;
    } catch (err) {
      setError(failWords(err, fallback));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const submitCreate = (e) => {
    e.preventDefault();
    act(async () => {
      let id = createdUserId;
      if (!id) {
        const picked = uniqueIds(createBranchIds);
        const res = await createUser({
          ...(staffLogin ? { username: form.username.trim() } : { email: form.email }),
          fullName: form.fullName,
          mobile: form.mobile,
          password: form.password,
          /* The new login joins this company, and its branch when one is open. */
          orgIds: [orgId],
          branchIdsByOrg: { [orgId]: picked.length ? picked : activeBranchId ? [activeBranchId] : [] },
        });
        id = res.user.id;
        setCreatedUserId(id);
      }
      if (form.roleId) await assignUserRole(orgId, id, form.roleId, null);
      /* Added now, to sign in later: the login exists but stays switched off. */
      if (form.isActive === false) await updateUser(orgId, id, { isActive: false });
      close();
      notify.success(staffLogin
        ? `Added ${form.fullName.trim()}. They sign in as ${form.username.trim().toLowerCase()}.`
        : `Added ${form.fullName.trim() || form.email}.`);
      await refresh();
    }, 'add the user');
  };

  const submitRole = (e) => {
    e.preventDefault();
    act(async () => {
      await setUserPrimaryRole(orgId, panel.user.id, editForm.roleId || null);
      close();
      notify.success(`Company role saved for ${nameOf(panel.user)}.`);
      await refresh();
    }, 'save their company role');
  };

  const submitEdit = (e) => {
    e.preventDefault();
    const id = panel?.user?.id;
    if (!id) return;
    act(async () => {
      await updateUser(orgId, id, {
        fullName: editForm.fullName, mobile: editForm.mobile, isActive: Boolean(editForm.isActive),
        ...(editForm.email || panel.user.email ? { email: editForm.email } : {}),
      });
      await setUserPrimaryRole(orgId, id, editForm.roleId || null);
      close();
      notify.success(`Saved the changes to ${editForm.fullName.trim() || editForm.email}.`);
      await refresh();
    }, 'save the changes');
  };

  const submitCompanies = (e) => {
    e.preventDefault();
    act(async () => {
      await setUserCompanies(panel.user.id, companyChecked);
      close();
    }, 'save their company access');
  };

  const submitBranches = (e) => {
    e.preventDefault();
    const ids = uniqueIds(branchIds);
    if (!ids.length) {
      setError('Choose at least one branch.');
      return;
    }
    act(async () => {
      await assignUserBranches(orgId, panel.user.id, ids);
      close();
      await onChanged?.();
    }, 'save their branches');
  };

  const submitAccess = (e) => {
    e.preventDefault();
    if (!access.branches.length || access.branches.some((row) => !row.roleId)) {
      setError('Select at least one branch and a role for each selected branch.');
      return;
    }
    act(async () => {
      await setUserAccess(orgId, panel.user.id, access);
      close();
      await refresh();
    }, 'save their branches and roles');
  };

  const submitPassword = (e) => {
    e.preventDefault();
    if (password.trim().length < 8) {
      setError('The password needs at least 8 characters.');
      return;
    }
    act(async () => {
      await changeUserPassword(orgId, panel.user.id, password);
      notify.success(`New password set for ${nameOf(panel.user)}. Tell them yourself.`);
      close();
    }, 'set the password');
  };

  /* Leaving is not a switch: it asks why and when, and who takes over what was waiting on them. */
  const openLeave = async (u) => {
    const request = open('leave', u);
    const initial = { reason: '', lastWorkingDay: new Date().toISOString().slice(0, 10), note: '', handoverUserId: '', releaseEmail: false };
    initialPanelValues.current = initial;
    setLeave({ ...initial, reasons: [], pending: null });
    try {
      const info = await getLeaving(orgId, u.id);
      if (request === panelRequest.current) setLeave((l) => ({ ...l, reasons: info.reasons || [], pending: info.pending || null }));
    } catch (err) {
      if (request === panelRequest.current) setError(failWords(err, 'check what is waiting on them'));
    }
  };
  const submitLeave = (e) => {
    e.preventDefault();
    const u = panel?.user;
    if (!u || !leave) return;
    act(async () => {
      await markUserLeft(orgId, u.id, {
        reason: leave.reason,
        lastWorkingDay: leave.lastWorkingDay,
        note: leave.note || null,
        handoverUserId: leave.handoverUserId || null,
        releaseEmail: leave.releaseEmail,
      });
      setUsers((rows) => rows.map((r) => (r.id === u.id ? { ...r, isActive: false, left: { reason: leave.reason, lastWorkingDay: leave.lastWorkingDay, note: leave.note || null } } : r)));
      close();
      await onChanged?.();
    }, 'mark them as left');
  };
  const bringBack = async (u) => {
    onOpen?.();
    setError('');
    if (rowBusy) return;
    if (!(await confirmDialog({ title: `Reactivate ${nameOf(u)}?`, message: 'They can sign in again with their roles as they were. This takes a seat on your plan.', confirmLabel: 'Reactivate and take a seat', tone: 'neutral' }))) return;
    setRowBusy(`${u.id}:reactivate`);
    try {
      const out = await reactivateUser(orgId, u.id);
      setUsers((rows) => rows.map((r) => (r.id === u.id ? { ...r, isActive: true, left: null } : r)));
      if (panel?.user?.id === u.id) setPanel((p) => (p ? { ...p, user: { ...p.user, isActive: true, left: null } } : p));
      if (out?.emailRestored === false) {
        const where = directory ? 'from Company users' : 'under Edit';
        setError(`Reactivated. Their old email address now belongs to someone else. Give them a new one ${where}.`);
      } else notify.success(`${nameOf(u)} is reactivated.`);
      await onChanged?.();
    } catch (err) {
      setError(failWords(err, 'reactivate them'));
    } finally {
      setRowBusy('');
    }
  };

  const remove = async (u) => {
    onOpen?.();
    if (rowBusy) return;
    if (!(await confirmDialog({ title: `Remove ${nameOf(u)} from this company?`, message: 'They can no longer open this company, every role they hold here goes, and their seats here are freed. You can add them again later.', confirmLabel: 'Remove from company', tone: 'danger' }))) return;
    setRowBusy(`${u.id}:remove`);
    try {
      await removeUser(orgId, u.id);
      setUsers((prev) => prev.filter((x) => x.id !== u.id));
      if (panel?.user?.id === u.id) close();
      notify.success(`${nameOf(u)} is removed from this company.`);
      await onChanged?.();
    } catch (err) {
      setError(failWords(err, 'remove them from this company'));
    } finally {
      setRowBusy('');
    }
  };

  const errorNote = error ? <p role="alert" className="text-sm" style={{ color: 'rgb(var(--neg))' }}>{error}</p> : null;
  const u = panel?.user;
  const quiet = (label, onClick, extra = {}) => (
    <button type="button" className="ws-row-link" onClick={onClick} {...extra}>{label}</button>
  );
  const checkRow = (key, checked, onToggle, title, sub) => (
    <li key={key}>
      <label className="ws-item" style={{ cursor: 'pointer' }}>
        <input type="checkbox" className="ui-checkbox" checked={checked} onChange={(e) => onToggle(e.target.checked)} />
        <span className="ws-item-text">
          <span className="ws-item-title">{title}</span>
          {sub ? <span className="ws-item-sub">{sub}</span> : null}
        </span>
      </label>
    </li>
  );
  /* Typed into a form panel: closing it, by Cancel or the drawer's own ways out, asks first. */
  const initial = initialPanelValues.current;
  const panelDirty = !busy && (
    (panel?.kind === 'role' && editForm.roleId !== (panel.user.roleId || ''))
    || (panel?.kind === 'create' && Object.keys(EMPTY_FORM).some((k) => form[k] !== EMPTY_FORM[k]))
    || (panel?.kind === 'edit' && editStart && Object.keys(editStart).some((k) => editForm[k] !== editStart[k]))
    || (panel?.kind === 'password' && Boolean(password))
    || (panel?.kind === 'leave' && leave && initial && Object.keys(initial).some((key) => leave[key] !== initial[key]))
    || (panel?.kind === 'branches' && initial && JSON.stringify(branchIds) !== JSON.stringify(initial))
    || (panel?.kind === 'access' && initial && JSON.stringify(access) !== JSON.stringify(initial))
  );
  const companyRoleField = (
    <div className="grid gap-1">
      <label className="text-sm font-semibold" htmlFor="ws-user-edit-role">Role</label>
      <RoleSelect id="ws-user-edit-role" roles={assignableRoles} value={editForm.roleId} onChange={(roleId) => setEditForm((p) => ({ ...p, roleId }))} />
    </div>
  );
  const cancel = async () => {
    if (!(await askDiscard(panelDirty))) return;
    if (panel?.kind === 'create' && createdUserId) {
      close();
      await refresh();
      return;
    }
    (onCancel || close)();
  };
  const footer = (formId, label) => (
    <>
      <button type="button" className="ws-btn ws-btn--quiet" disabled={busy} onClick={cancel}>Cancel</button>
      <Button plain className="ws-btn ws-btn--primary" loading={busy} disabled={panelLoading} type="submit" form={formId}>{label}</Button>
    </>
  );

  let drawer = { title: '', description: '', actions: null, body: null };
  if (panel?.kind === 'create') {
    drawer = {
      title: 'Add user',
      description: staffLogin ? 'Give the person their username and temporary password.' : 'They sign in with this email and the temporary password.',
      actions: footer('ws-user-create', allowStaffLogin ? 'Create sign-in' : 'Add user'),
      body: (
        <form id="ws-user-create" onSubmit={submitCreate} className="grid gap-4 sm:grid-cols-2">
          {errorNote ? <div className="sm:col-span-2">{errorNote}</div> : null}
          {createdUserId ? <p className="ws-notice sm:col-span-2" role="status">The sign-in has been created. Save again to finish setting up access.</p> : null}
          <fieldset className="grid gap-4 sm:col-span-2 sm:grid-cols-2" disabled={Boolean(createdUserId) || busy}>
            <label className="grid gap-1 sm:col-span-2">
              <span className="text-sm font-semibold">Name <span className="ui-required" aria-hidden="true">*</span></span>
              <input className="ui-input w-full" value={form.fullName} onChange={(e) => setForm((f) => ({ ...f, fullName: e.target.value }))} required autoComplete="name" />
            </label>
            {allowStaffLogin ? (
              <label className="grid gap-1 sm:col-span-2">
                <span className="text-sm font-semibold">Sign in with</span>
                <select className="ui-select w-full" value={staffLogin ? 'username' : 'email'} onChange={(e) => setStaffLogin(e.target.value === 'username')}>
                  <option value="username">Username</option>
                  <option value="email">Email address</option>
                </select>
              </label>
            ) : null}
            {staffLogin ? (
              <label className="grid gap-1 sm:col-span-2">
                <span className="text-sm font-semibold">Username <span className="ui-required" aria-hidden="true">*</span></span>
                <input className="ui-input w-full" value={form.username} onChange={(e) => setForm((f) => ({ ...f, username: e.target.value }))} minLength={3} maxLength={40} pattern={String.raw`[A-Za-z0-9][A-Za-z0-9._\-]{2,39}`} title="Use 3 to 40 letters, digits, dots, underscores or hyphens" required autoComplete="off" spellCheck={false} autoCapitalize="none" />
              </label>
            ) : (
              <label className="grid gap-1 sm:col-span-2">
                <span className="text-sm font-semibold">Email <span className="ui-required" aria-hidden="true">*</span></span>
                <input type="email" className="ui-input w-full" value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} required autoComplete="off" spellCheck={false} />
              </label>
            )}
            <div className="grid gap-1">
              <label className="text-sm font-semibold" htmlFor="add-user-mobile">Mobile</label>
              <PhoneInput id="add-user-mobile" className="ui-input w-full" value={form.mobile} onChange={(v) => setForm((f) => ({ ...f, mobile: v }))} />
            </div>
            <label className="grid gap-1">
              <span className="text-sm font-semibold">Temporary password <span className="ui-required" aria-hidden="true">*</span></span>
              <input type="password" minLength={8} className="ui-input w-full" value={form.password} onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))} required autoComplete="new-password" />
              <span className="ui-caption">At least 8 characters.</span>
            </label>
          </fieldset>
          <div className="grid gap-1 sm:col-span-2">
            <label className="text-sm font-semibold" htmlFor="ws-user-role">Role</label>
            <RoleSelect id="ws-user-role" roles={assignableRoles} value={form.roleId} onChange={(roleId) => setForm((f) => ({ ...f, roleId }))} />
          </div>
          <label className="flex items-start gap-2 text-sm sm:col-span-2">
            <input type="checkbox" className="ui-checkbox mt-0.5" checked={form.isActive !== false} onChange={(e) => setForm((f) => ({ ...f, isActive: e.target.checked }))} />
            <span>
              Active user
              <span className="block ui-caption">Untick to add them now and let them sign in later.</span>
            </span>
          </label>
        </form>
      ),
    };
  } else if (panel?.kind === 'view' && u) {
    drawer = {
      title: nameOf(u),
      description: u.email || '',
      actions: null,
      body: (
        <div className="grid gap-5">
          {errorNote}
          {/* Same rows as the Members panel: label left, value right, a hairline between (owner, 19 Nov 2026). */}
          <dl className="ws-member-facts">
            <div><dt>Role</dt><dd>{roleName(u.roleId) ? <span className="ws-tag ws-tag--workspace">{roleName(u.roleId)}</span> : <span className="ws-state" data-tone="warn">No role</span>}</dd></div>
            <div><dt>Status</dt><dd>{statusPill(u)}</dd></div>
            {u.left ? (
              <div><dt>Left</dt><dd>{leftLine(u.left)}{u.left.note ? ` — ${u.left.note}` : ''}</dd></div>
            ) : null}
            <div><dt>User ID</dt><dd className="ui-num">{u.code || '—'}</dd></div>
            <div><dt>Username</dt><dd>{u.username || '—'}</dd></div>
          </dl>
          <div className="ws-member-actions">
            {quiet('Edit', () => openEdit(u))}
            {quiet('Companies', () => openCompanies(u))}
            {branchesEnabled ? quiet('Branches', () => openBranches(u)) : null}
            {quiet('Roles by branch', () => openAccess(u))}
            {quiet('Set a password', () => open('password', u))}
            {u.isActive === false
              ? quiet(rowBusy === `${u.id}:reactivate` ? 'Reactivating…' : 'Reactivate', () => bringBack(u), { disabled: Boolean(rowBusy), 'aria-busy': rowBusy === `${u.id}:reactivate` || undefined })
              : quiet('Mark as left', () => openLeave(u), { className: 'ws-row-link ws-row-link--danger' })}
          </div>
          <section aria-labelledby="ws-user-can" className="grid gap-2" style={{ borderTop: '1px solid rgb(var(--ws-line))', paddingTop: 16 }}>
            <h3 id="ws-user-can" className="ws-panel-title">What they can do</h3>
            <UserAccessPanel key={u.id} orgId={orgId} userId={u.id} />
          </section>
        </div>
      ),
    };
  } else if (panel?.kind === 'role' && u) {
    drawer = {
      title: `Company role: ${nameOf(u)}`,
      description: 'Choose the role they hold across this company.',
      actions: footer('ws-user-role-edit', 'Save role'),
      body: (
        <form id="ws-user-role-edit" onSubmit={submitRole} className="grid gap-4">
          {errorNote}
          {companyRoleField}
        </form>
      ),
    };
  } else if (panel?.kind === 'edit' && u) {
    drawer = {
      title: `Edit ${nameOf(u)}`,
      description: '',
      actions: footer('ws-user-edit', 'Save changes'),
      body: (
        <form id="ws-user-edit" onSubmit={submitEdit} className="grid gap-4 sm:grid-cols-2">
          {errorNote ? <div className="sm:col-span-2">{errorNote}</div> : null}
          <label className="grid gap-1 sm:col-span-2">
            <span className="text-sm font-semibold">Name <span className="ui-required" aria-hidden="true">*</span></span>
            <input className="ui-input w-full" value={editForm.fullName} onChange={(e) => setEditForm((p) => ({ ...p, fullName: e.target.value }))} required />
          </label>
          <label className="grid gap-1 sm:col-span-2">
            <span className="text-sm font-semibold">Email <span className="ui-required" aria-hidden="true">*</span></span>
            <input type="email" className="ui-input w-full" value={editForm.email} onChange={(e) => setEditForm((p) => ({ ...p, email: e.target.value }))} required={Boolean(u.email || !u.username)} spellCheck={false} />
          </label>
          <div className="grid gap-1 sm:col-span-2">
            <label className="text-sm font-semibold" htmlFor="edit-user-mobile">Mobile</label>
            <PhoneInput id="edit-user-mobile" className="ui-input w-full" value={editForm.mobile || ''} onChange={(v) => setEditForm((p) => ({ ...p, mobile: v }))} />
          </div>
          {companyRoleField}
          <label className="grid gap-1 content-start">
            <span className="text-sm font-semibold">Status</span>
            <select className="ui-select w-full" value={editForm.isActive ? 'active' : 'inactive'} onChange={(e) => setEditForm((p) => ({ ...p, isActive: e.target.value === 'active' }))}>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
          </label>
        </form>
      ),
    };
  } else if (panel?.kind === 'companies' && u) {
    drawer = {
      title: `Companies: ${nameOf(u)}`,
      description: 'Unticking a company removes their access and role there.',
      actions: footer('ws-user-companies', 'Save access'),
      body: (
        <form id="ws-user-companies" onSubmit={submitCompanies} className="grid gap-3">
          {errorNote}
          {panelLoading ? <Loading shape="rows" rows={3} label="Loading companies…" /> : null}
          {!panelLoading && companyRows.length === 0 ? <Empty icon={COMPANY_ICON} compact>No companies in this account yet.</Empty> : null}
          <ul className="ws-list">
            {companyRows.map((c) => {
              const id = String(c.orgId);
              const on = companyChecked.includes(id);
              return checkRow(id, on, (want) => setCompanyChecked((prev) => (want ? uniqueIds([...prev, id]) : prev.filter((x) => x !== id))), c.name, c.role?.name ? `Role: ${c.role.name}` : on ? 'No role set for this company yet' : 'No access');
            })}
          </ul>
        </form>
      ),
    };
  } else if (panel?.kind === 'branches' && u) {
    const picked = new Set(uniqueIds(branchIds));
    const all = allBranchIds.length > 0 && allBranchIds.every((id) => picked.has(id));
    drawer = {
      title: `Branches: ${nameOf(u)}`,
      description: '',
      actions: footer('ws-user-branches', 'Save branches'),
      body: (
        <form id="ws-user-branches" onSubmit={submitBranches} className="grid gap-3">
          {errorNote}
          {panelLoading ? <Loading shape="rows" rows={3} label="Loading branches…" /> : null}
          <ul className="ws-list">
            {checkRow('__all', all, (want) => setBranchIds(want ? allBranchIds : []), 'All branches', 'Access to every branch')}
            {branchesSorted.map((b) => {
              const id = normalizeId(b?.id);
              return checkRow(id, picked.has(id), (want) => setBranchIds((prev) => {
                const next = new Set(uniqueIds(prev));
                if (want) next.add(id);
                else next.delete(id);
                return [...next];
              }), branchLabel(b));
            })}
          </ul>
          {!panelLoading && branchesSorted.length === 0 ? <Empty icon={BRANCH_ICON} compact>No branches yet. Add them in Home → Branches.</Empty> : null}
        </form>
      ),
    };
  } else if (panel?.kind === 'access' && u) {
    drawer = {
      title: `Roles by branch: ${nameOf(u)}`,
      description: 'Saving replaces the roles assigned to them in this company with the ones listed here.',
      actions: footer('ws-user-access', 'Save access'),
      wide: true,
      body: (
        <form id="ws-user-access" onSubmit={submitAccess} className="grid gap-3">
          {errorNote}
          {panelLoading ? (
            <Loading shape="card" rows={3} label="Loading their branches and roles…" />
          ) : (
            <UserLocationAccessTable branches={accessBranches} warehouses={warehouses} roles={roles} value={access} onChange={setAccess} />
          )}
        </form>
      ),
    };
  } else if (panel?.kind === 'leave' && u && leave) {
    const p = leave.pending;
    const waiting = p ? p.approvals + p.deskRequests + p.exceptions : 0;
    const successors = users.filter((x) => x.id !== u.id && x.isActive !== false);
    drawer = {
      title: `${nameOf(u)} has left`,
      description: 'They stop signing in at once. Their name stays on everything they did, and their seat is free for someone new.',
      actions: footer('ws-user-leave', 'Mark as left'),
      body: (
        <form id="ws-user-leave" onSubmit={submitLeave} className="grid gap-4">
          {errorNote}
          <label className="grid gap-1">
            <span className="text-sm font-semibold">Why they left</span>
            <select className="ui-select w-full" required value={leave.reason} onChange={(e) => setLeave((l) => ({ ...l, reason: e.target.value }))}>
              <option value="">Choose a reason</option>
              {leave.reasons.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
            </select>
          </label>
          <label className="grid gap-1">
            <span className="text-sm font-semibold">Last working day</span>
            <input type="date" className="ui-input w-full" required value={leave.lastWorkingDay} onChange={(e) => setLeave((l) => ({ ...l, lastWorkingDay: e.target.value }))} />
          </label>
          <label className="grid gap-1">
            <span className="text-sm font-semibold">Note <span className="ui-caption">(optional)</span></span>
            <textarea className="ui-input w-full" rows={2} maxLength={1000} value={leave.note} onChange={(e) => setLeave((l) => ({ ...l, note: e.target.value }))} />
          </label>
          <label className="grid gap-1">
            <span className="text-sm font-semibold">Hand over their work to</span>
            <SelectField className="ui-select w-full" value={leave.handoverUserId} onChange={(e) => setLeave((l) => ({ ...l, handoverUserId: e.target.value }))}>
              <option value="">Nobody</option>
              {successors.map((x) => <option key={x.id} value={x.id}>{nameOf(x)}</option>)}
            </SelectField>
            <span className="ui-caption">
              {p == null ? 'Checking what is waiting on them…' : waiting ? `Waiting on them: ${p.approvals} approvals, ${p.deskRequests} HR requests, ${p.exceptions} attendance exceptions.` : 'Nothing is waiting on them.'}
            </span>
          </label>
          {(u.email || !u.username) ? <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-1" checked={leave.releaseEmail} onChange={(e) => setLeave((l) => ({ ...l, releaseEmail: e.target.checked }))} />
            <span className="text-sm">Free their email address for the next person <span className="ui-caption">(for a shared address like accounts@)</span></span>
          </label> : null}
        </form>
      ),
    };
  } else if (panel?.kind === 'password' && u) {
    drawer = {
      title: `New password for ${nameOf(u)}`,
      description: 'Not sent anywhere. Tell them yourself.',
      actions: footer('ws-user-password', 'Set password'),
      body: (
        <form id="ws-user-password" onSubmit={submitPassword} className="grid gap-3">
          {errorNote}
          <label className="grid gap-1">
            <span className="text-sm font-semibold">New password</span>
            <input type="password" minLength={8} className="ui-input w-full" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="new-password" />
            <span className="ui-caption">At least 8 characters.</span>
          </label>
        </form>
      ),
    };
  }

  return {
    users, roleName, branchesEnabled, loading, usersFailed, loadData, errorNote, panel, panelDirty,
    busy: busy || Boolean(rowBusy), rowBusy, drawer, catalogOrg, roleLoadError, open, close, openCreate,
    hasCreatedUser: panel?.kind === 'create' && Boolean(createdUserId),
    openRole, openEdit, openCompanies, openBranches, openAccess, openLeave, bringBack, remove,
  };
}

export function SettingsUsers({ orgId, params }) {
  const [filters, setFilters] = useState({ q: '', status: '' });
  const [menuFor, setMenuFor] = useState(null);
  const menuAnchorRef = useRef(null);
  const {
    users, roleName, branchesEnabled, loading, usersFailed, loadData, errorNote, panel, panelDirty,
    busy, rowBusy, drawer, open, close, openCreate, openEdit, openCompanies, openBranches, openAccess,
    openLeave, bringBack, remove,
  } = useCompanyUserForms(orgId, { onOpen: () => setMenuFor(null) });

  /*
   * Arriving for one person (Members' "Change role here" or "Mark as left"): their panel opens once
   * the list is in, so nobody finds the same person a second time. Once only; after that the page is its own.
   */
  const linked = useRef(false);
  useEffect(() => {
    if (linked.current || !params?.user || !users.length) return;
    const u = users.find((x) => x.id === params.user);
    if (!u) return;
    linked.current = true;
    if (params.do === 'leave' && u.isActive !== false) openLeave(u);
    else openEdit(u);
    // openEdit and openLeave are made anew each render; this runs when the list arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [users, params?.user, params?.do]);

  const rows = filterUsers(users, filters, roleName);
  const active = users.filter((u) => u.isActive !== false).length;
  const noRole = users.filter((u) => !u.roleId).length;
  const exportUsers = (key) => {
    const format = exportFormatFromKey(key);
    if (!format) return;
    runListExport({
      format,
      title: 'Users',
      fileName: 'Users',
      label: 'user(s)',
      columns: [
        { key: 'fullName', label: 'Name' },
        { key: 'code', label: 'User ID' },
        { key: 'email', label: 'Email' },
        { key: 'username', label: 'Username' },
        { key: 'role', label: 'Role', value: (r) => roleName(r.roleId) },
        { key: 'status', label: 'Status', value: (r) => (r.left ? `Left: ${leftLine(r.left)}` : r.isActive === false ? 'Inactive' : 'Active') },
      ],
      rows,
    });
  };

  return (
    <div className="ws">
      <div className="ws-inner">
        <PageHead
          crumbs={['Users & access', 'Company users']}
          title="Company users"
          description="Everyone who signs in to this company, their role here and whether they can sign in. For every company at once, open Members."
          actions={
            <>
              <MoreButton items={[exportMenuItem('Export users')]} onSelect={exportUsers} />
              <PermissionButton permission="SETTINGS::Users::CREATE" type="button" onClick={openCreate} className="ws-btn ws-btn--primary">
                <Plus size={16} aria-hidden="true" /> Add user
              </PermissionButton>
            </>
          }
        />

        {users.length ? (
          <CountLine label="User figures" items={[
            { key: 'users', label: users.length === 1 ? 'user' : 'users', value: users.length },
            { key: 'inactive', label: 'inactive, cannot sign in', value: users.length - active, tone: 'warn', onClick: () => setFilters((f) => ({ ...f, status: f.status === 'inactive' ? '' : 'inactive' })), active: filters.status === 'inactive' },
            { key: 'norole', label: 'without a role', value: noRole, tone: 'warn' },
          ]} />
        ) : null}

        <div className="ws-filters" role="search">
          <label className="ws-search" style={{ flexBasis: 360 }}>
            <span className="sr-only">Search users</span>
            <Search size={16} aria-hidden="true" />
            <input className="ui-input" value={filters.q} onChange={(e) => setFilters((f) => ({ ...f, q: e.target.value }))} placeholder="Search users" />
          </label>
          <FilterSelect label="Status" value={filters.status} onChange={(v) => setFilters((f) => ({ ...f, status: v }))} width="11rem" options={[['', 'All'], ['active', 'Active'], ['inactive', 'Inactive']]} />
          {/* The total is on the Users card above; a count here only says how far a search or filter narrowed it. */}
          {rows.length !== users.length ? <span className="ws-head-meta ws-filters-end">{rows.length} of {users.length} shown</span> : null}
        </div>

        {!panel ? errorNote : null}

        {usersFailed && !users.length && !loading ? (
          <LoadError onRetry={loadData}>{usersFailed}</LoadError>
        ) : loading && !users.length ? (
          <Loading shape="rows" rows={3} label="Loading users…" />
        ) : rows.length === 0 ? (
          <Empty icon={EMPTY_ICON} compact actionNode={users.length ? null : <PermissionButton permission="SETTINGS::Users::CREATE" type="button" onClick={openCreate} className="ws-btn ws-btn--quiet ws-btn--small">Add user</PermissionButton>}>{users.length ? 'No user matches this search.' : 'Everyone who signs in to this company will be listed here.'}</Empty>
        ) : (
          <div className="ws-table-wrap">
            <table className="ws-table ws-people-table">
              <caption className="sr-only">Users of this company</caption>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>User ID</th>
                  <th>Email</th>
                  <th>Role</th>
                  <th>Status</th>
                  <th><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <button type="button" className="inline-flex items-center gap-2 text-left" onClick={() => open('view', row)}>
                        <Avatar name={nameOf(row)} />
                        <strong style={{ fontWeight: 600 }}>{nameOf(row)}</strong>
                      </button>
                    </td>
                    <td className="ui-mono" style={{ fontSize: '0.8125rem' }}>{row.code || '—'}</td>
                    <td>{row.email || '—'}</td>
                    <td>{roleName(row.roleId) ? <span className="ws-tag ws-tag--workspace">{roleName(row.roleId)}</span> : <span className="ws-state" data-tone="warn">No role</span>}</td>
                    <td>{statusPill(row)}</td>
                    <td className="num">
                      <button
                        type="button"
                        ref={menuFor === row.id ? menuAnchorRef : null}
                        className="ws-more-btn"
                        aria-label={rowBusy.startsWith(`${row.id}:`) ? `${rowBusy.endsWith(':remove') ? 'Removing' : 'Reactivating'} ${nameOf(row)}…` : `Actions for ${nameOf(row)}`}
                        /* The shared Popover is a dialog of plain buttons, not a role=menu with arrow keys: said as what it is. */
                        aria-haspopup="dialog"
                        aria-expanded={menuFor === row.id}
                        disabled={rowBusy.startsWith(`${row.id}:`)}
                        aria-busy={rowBusy.startsWith(`${row.id}:`) || undefined}
                        onClick={(e) => {
                          e.stopPropagation();
                          setMenuFor((prev) => (prev === row.id ? null : row.id));
                        }}
                      >
                        <MoreHorizontal size={16} aria-hidden="true" />
                      </button>
                      {menuFor === row.id ? (
                        <Popover anchorRef={menuAnchorRef} onClose={() => setMenuFor(null)} minWidth={200} maxWidth={260}>
                          <button type="button" className="report-menu-item" onClick={() => open('view', row)}>Details</button>
                          <button type="button" className="report-menu-item" onClick={() => openEdit(row)}>Edit</button>
                          {row.isActive === false ? (
                            <button type="button" className="report-menu-item" onClick={() => bringBack(row)}>Reactivate</button>
                          ) : (
                            <button type="button" className="report-menu-item" onClick={() => openLeave(row)}>Mark as left</button>
                          )}
                          <button type="button" className="report-menu-item" onClick={() => openCompanies(row)}>Companies</button>
                          {branchesEnabled ? <button type="button" className="report-menu-item" onClick={() => openBranches(row)}>Branches</button> : null}
                          <button type="button" className="report-menu-item" onClick={() => openAccess(row)}>Roles by branch</button>
                          <button type="button" className="report-menu-item" onClick={() => open('password', row)}>Set a password</button>
                          <PermissionButton permission="SETTINGS::Users::DELETE" type="button" className="report-menu-item" style={{ color: 'rgb(var(--neg))' }} onClick={() => remove(row)}>
                            Remove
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

      <WsDrawer open={Boolean(panel)} onClose={close} dirty={panelDirty} busy={busy} title={drawer.title} description={drawer.description} actions={drawer.actions} widthClass={drawer.wide ? 'w-[min(52rem,96vw)]' : 'w-[min(38rem,92vw)]'}>
        {drawer.body}
      </WsDrawer>
    </div>
  );
}
