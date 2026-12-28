import React, { useEffect, useMemo, useRef, useState } from 'react';
import PhoneInput from '@ui/components/ui/PhoneInput';
import { emoji } from '@ui/components/ui/emoji';

import { confirmDialog, notify } from '@ui/components/ui/notify';
import {
  listRoles,
  createUser,
  deleteUser,
  assignUserRole,
  updateUser,
  reviewUserPrimaryRole,
  setUserPrimaryRole,
  changeUserPassword,
  listBranches,
  listWarehouses,
  getUserAccess,
  setUserAccess,
  assignUserBranches,
  getUserBranches,
  getLeaving,
  markUserLeft,
  reactivateUser,
} from '@platform/admin/admin';
import { useFeatures } from '@ui/permissions/useFeatures';
import { failWords } from './failWords';
import { selectedBranchId } from '@platform/context';
import CompanyRoleReview from './CompanyRoleReview';
import RoleSelect from './RoleSelect';
import AccessChangePreview from './AccessChangePreview';
import UserLocationAccessTable from './UserLocationAccessTable';
import { Empty, Loading, askDiscard } from './wsKit';
import './workspace.css';
import './ws-security.css';
import './ws-access.css';
import { errorWords } from '@ui/utils/errorWords';
import { Button } from '@ui/components/ui/Primitives';
import { SelectField } from '@ui/components/ui/SelectField';

/* The colour icons the empty lists show: each the one its menu item wears. */
const EMPTY_ICON = emoji('bust-in-silhouette');
const BRANCH_ICON = emoji('convenience-store');

const normalizeId = (v) => String(v ?? '').trim();
const uniqueIds = (ids) => Array.from(new Set((Array.isArray(ids) ? ids : []).map(normalizeId).filter(Boolean)));

const branchLabel = (b) => {
  if (!b) return '';
  const code = String(b.branchCode || b.code || '').trim();
  const name = String(b.branchName || b.name || '').trim();
  if (code && name) return `${code} - ${name}`;
  return name || code || `Branch ${String(b.id)}`;
};
const todayInIndia = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const nameOf = (u) => u?.fullName || u?.name || u?.email || '';

const EMPTY_FORM = { fullName: '', email: '', username: '', mobile: '', password: '', roleId: '', isActive: true };
const EMPTY_ACCESS = { branches: [], warehouseIds: [], warehouseRoles: [] };

export function useCompanyUserForms(orgId, { directory = [], onChanged, onRoleSaved, onCancel, allowStaffLogin = false, createOnOpen = false, removeUser = deleteUser, setupWarning = '' } = {}) {
  const { isEnabled } = useFeatures();
  const branchesEnabled = isEnabled('branches');
  const [roles, setRoles] = useState([]);
  const [branches, setBranches] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  /* A remove or reactivate that is out, as `${userId}:remove` / `${userId}:reactivate`: nothing is sent twice. */
  const [rowBusy, setRowBusy] = useState('');

  /* The active form and the person it applies to. */
  const [panel, setPanel] = useState(() => createOnOpen ? { kind: 'create', user: null } : null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [staffLogin, setStaffLogin] = useState(createOnOpen && allowStaffLogin);
  const [createdUserId, setCreatedUserId] = useState('');
  const [createBranchIds, setCreateBranchIds] = useState([]);
  const [editForm, setEditForm] = useState({ fullName: '', email: '', mobile: '', roleId: '' });
  /* The edit form as it opened, so closing asks only when something was changed. */
  const [editStart, setEditStart] = useState(null);
  const [roleReview, setRoleReview] = useState(null);
  const [checkRole, setCheckRole] = useState(false);
  /* Roles by branch: the person's branches with a role in each, and their warehouses. */
  const [access, setAccess] = useState(EMPTY_ACCESS);
  const [heldAccess, setHeldAccess] = useState(null);
  const [accessBranches, setAccessBranches] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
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
  const defaultBranch = () => activeBranchId || (branchesSorted[0]?.id != null ? String(branchesSorted[0].id) : '');

  const loadData = async () => {
    if (!orgId) return;
    const request = ++catalogRequest.current;
    setLoading(true);
    setError('');
    const [roleResult, branchResult] = await Promise.allSettled([
      listRoles(orgId),
      branchesEnabled ? listBranches(orgId) : null,
    ]);
    if (request !== catalogRequest.current) return;
    const rolesFailed = roleResult.status === 'rejected';
    const branchesFailed = branchResult.status === 'rejected';
    const roleError = rolesFailed ? failWords(roleResult.reason, 'load the roles') : '';
    setRoleLoadError(roleError);
    setRoles(Array.isArray(roleResult.value?.roles) ? roleResult.value.roles : []);
    setBranches(Array.isArray(branchResult.value?.branches) ? branchResult.value.branches : []);
    const messages = [roleError, branchesFailed ? failWords(branchResult.reason, 'load the branches') : ''].filter(Boolean);
    if (messages.length) setError([...new Set(messages)].join(' '));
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
  }, [orgId, branchesEnabled]);

  const refresh = () => onChanged ? onChanged() : loadData();

  const open = (kind, user = null) => {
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
    setRoleReview(null);
    setCheckRole(false);
    setEditForm({ roleId: u.roleId || '' });
    open('role', u);
  };

  const openEdit = (u) => {
    const start = { fullName: u.fullName || u.name || '', email: u.email || '', mobile: u.mobile || '' };
    setEditForm(start);
    setEditStart(start);
    open('edit', u);
  };

  const openBranches = async (u) => {
    const request = open('branches', u);
    setBranchIds([]);
    setPanelLoading(true);
    try {
      const res = await getUserBranches(orgId, u.id);
      if (request !== panelRequest.current) return;
      const ids = uniqueIds(res?.branchIds);
      if (!Array.isArray(res?.branchIds) || ids.some(id => !allBranchIds.includes(id))) {
        setError('Some branches could not be checked. Reload the member list before changing access.');
        return;
      }
      initialPanelValues.current = ids;
      setBranchIds(ids);
    } catch (e) {
      if (request !== panelRequest.current) return;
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
    setHeldAccess(null);
    setPanelLoading(true);
    try {
      const [held, branchList, warehouseList] = await Promise.all([
        getUserAccess(orgId, u.id),
        /* The branch list is not loaded with the page where the Branches feature is off; a role still belongs to a branch. */
        branches.length ? Promise.resolve({ branches }) : listBranches(orgId),
        /* Warehouses belong to Accounting: a company without it has none, and that is not an error here. */
        Promise.resolve().then(() => listWarehouses(orgId)).catch(() => ({ warehouses: [] })),
      ]);
      if (request !== panelRequest.current) return;
      const availableWarehouses = warehouseList?.warehouses || [];
      const branchIds = uniqueIds(held?.branchIds);
      const warehouseIds = uniqueIds(held?.warehouseIds);
      if (!Array.isArray(held?.branchIds) || !Array.isArray(held?.roles) || !Array.isArray(branchList?.branches)
        || branchIds.some(id => !branchList.branches.some(b => b.id === id))
        || warehouseIds.some(id => !availableWarehouses.some(w => w.id === id))) {
        setError('Some locations are missing. Reload the list or ask a company administrator to review the person’s full access.');
        return;
      }
      setHeldAccess({ ...held, branchIds, warehouseIds });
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

  const submitRole = async (e) => {
    e.preventDefault();
    if (busy || panelLoading || panel?.kind !== 'role') return;
    const request = panelRequest.current;
    const person = panel.user;
    const roleId = editForm.roleId || null;
    const saving = roleReview && !checkRole && !roleReview.unchanged;
    setBusy(true);
    setError('');
    try {
      if (!roleReview || checkRole) {
        const latest = await reviewUserPrimaryRole(orgId, person.id, roleId);
        if (request !== panelRequest.current) return;
        if (!latest?.version) throw new Error('No review available.');
        setRoleReview(latest);
        setCheckRole(false);
        return;
      }
      if (saving) await setUserPrimaryRole(orgId, person.id, roleId, roleReview.version);
      if (request !== panelRequest.current) return;
      close();
      if (saving) onRoleSaved?.(`Company role saved for ${nameOf(person)}.`);
      await refresh();
    } catch (err) {
      if (request !== panelRequest.current) return;
      if (saving) {
        setRoleReview(null);
        setCheckRole(true);
      }
      setError(saving && (!err.status || err.status >= 500)
        ? 'We could not confirm the save. Check the latest role before trying again.'
        : failWords(err, saving ? 'save their company role' : 'review their company role'));
    } finally {
      if (request === panelRequest.current) setBusy(false);
    }
  };

  const submitEdit = (e) => {
    e.preventDefault();
    const id = panel?.user?.id;
    if (!id) return;
    act(async () => {
      await updateUser(orgId, id, {
        fullName: editForm.fullName, mobile: editForm.mobile,
        ...(editForm.email || panel.user.email ? { email: editForm.email } : {}),
      });
      close();
      notify.success(`Saved the changes to ${editForm.fullName.trim() || editForm.email}.`);
      await refresh();
    }, 'save the changes');
  };

  const submitBranches = (e) => {
    e.preventDefault();
    if (!initialPanelValues.current || panelLoading || busy) return;
    const ids = uniqueIds(branchIds);
    if (!ids.length) {
      setError('Choose at least one branch.');
      return;
    }
    act(async () => {
      await assignUserBranches(orgId, panel.user.id, ids, initialPanelValues.current);
      close();
      await onChanged?.();
    }, 'save their branches');
  };

  const submitAccess = (e) => {
    e.preventDefault();
    if (!heldAccess || busy) return;
    if (!access.branches.length || access.branches.some((row) => !row.roleId)) {
      setError('Select at least one branch and a role for each selected branch.');
      return;
    }
    act(async () => {
      const changes = heldAccess.version ? { ...access, expected: heldAccess.version } : access;
      await setUserAccess(orgId, panel.user.id, changes);
      notify.success('Access updated. Ask them to refresh CLOR and check their branch list.');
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
  const checkWork = async (u, request, recheck = false) => {
    setError('');
    setLeave(l => ({ ...l, workError: '', pending: null, review: null, checking: true }));
    try {
      const info = await getLeaving(orgId, u.id);
      if (request !== panelRequest.current) return;
      const work = info?.pending;
      if (!work || !info.reasons?.length || !info.review || typeof info.departed !== 'boolean'
          || ![work.companies, work.approvals, work.deskRequests, work.exceptions].every(n => Number.isInteger(n) && n >= 0)
          || !work.companies) throw new Error('The work check is incomplete. Try again.');
      setLeave(l => ({
        ...l, reasons: info.reasons, pending: work, review: info.review, departed: info.departed,
        checking: false, recheck: false, refreshed: recheck, handoverUserId: '', releaseEmail: false,
      }));
      if (info.departed) void onChanged?.();
    } catch (err) {
      if (request === panelRequest.current) setLeave(l => ({ ...l, checking: false, workError: failWords(err, 'check what is waiting on them') }));
    }
  };
  const openLeave = async (u) => {
    const request = open('leave', u);
    const initial = { reason: '', lastWorkingDay: todayInIndia(), note: '', handoverUserId: '', releaseEmail: false };
    initialPanelValues.current = initial;
    setLeave({ ...initial, reasons: [], pending: null });
    await checkWork(u, request);
  };
  const submitLeave = async (e) => {
    e.preventDefault();
    const u = panel?.user;
    if (!u || !leave?.pending || !leave.review || leave.recheck || leave.departed || busy) return;
    const { approvals, deskRequests, exceptions } = leave.pending;
    if ((approvals || deskRequests || exceptions) && !leave.handoverUserId) {
      setError('Choose who will take over the open work first.');
      return;
    }
    const request = panelRequest.current;
    setBusy(true);
    setError('');
    try {
      const result = await markUserLeft(orgId, u.id, {
        reason: leave.reason,
        lastWorkingDay: leave.lastWorkingDay,
        note: leave.note || null,
        handoverUserId: leave.handoverUserId || null,
        releaseEmail: leave.releaseEmail,
        review: leave.review,
      });
      if (request !== panelRequest.current) return;
      const moved = result?.handover;
      if (result?.ok !== true || !moved || moved.approvals !== approvals || moved.deskRequests !== deskRequests
          || moved.exceptions !== exceptions) throw new Error('Missing handover confirmation.');
      const count = approvals + deskRequests + exceptions;
      notify.success(count ? `Sign-in stopped. Handed over ${count} open ${count === 1 ? 'item' : 'items'}.` : 'Sign-in stopped. Their records have been kept.');
      close();
      await onChanged?.();
    } catch (err) {
      if (request !== panelRequest.current) return;
      const unclear = !err.status || err.status === 408 || err.status >= 500;
      const changed = ['HANDOVER_CHANGED', 'ALREADY_LEFT', 'LEAVER_CHANGED'].includes(err.data?.code);
      if (unclear || changed) {
        setLeave(l => ({ ...l, review: null, pending: null, recheck: true, refreshed: false }));
        setError(unclear ? 'We could not confirm the save. Check the sign-in and open work before trying again.'
          : 'The person, their companies or their work changed. Check the latest status before continuing.');
      } else if (['HANDOVER_ACCESS', 'HANDOVER_SCOPE', 'HANDOVER_COVERAGE', 'BAD_HANDOVER', 'SELF_APPROVAL', 'HANDOVER_DECIDED'].includes(err.data?.code)) {
        setLeave(l => ({ ...l, handoverUserId: '', releaseEmail: false }));
        setError(failWords(err, 'transfer the open work'));
      } else if (err.data?.code === 'HANDOVER_APP') {
        setLeave(l => ({ ...l, review: null, pending: null, recheck: true, refreshed: false }));
        setError(failWords(err, 'transfer the open work'));
      } else setError(failWords(err, 'mark them as left'));
    } finally {
      if (request === panelRequest.current) setBusy(false);
    }
  };
  const bringBack = async (u) => {
    setError('');
    if (rowBusy) return;
    if (!(await confirmDialog({ title: `Reactivate ${nameOf(u)}?`, message: 'They can sign in again with their roles as they were. This takes a seat on your plan.', confirmLabel: 'Reactivate and take a seat', tone: 'neutral' }))) return;
    setRowBusy(`${u.id}:reactivate`);
    try {
      const out = await reactivateUser(orgId, u.id);
      if (out?.emailRestored === false) {
        setError('Reactivated. Their old email address now belongs to someone else. Give them a new one under Edit details.');
      } else notify.success(`${nameOf(u)} is reactivated.`);
      await onChanged?.();
    } catch (err) {
      setError(failWords(err, 'reactivate them'));
    } finally {
      setRowBusy('');
    }
  };

  const suspend = async (u) => {
    if (rowBusy || !(await confirmDialog({
      title: `Suspend sign-in for ${nameOf(u)}?`,
      message: 'They can’t sign in to CLOR until reactivated. Their roles and records stay.' + setupWarning,
      confirmLabel: 'Suspend sign-in',
      tone: 'danger',
    }))) return;
    setError('');
    setRowBusy(`${u.id}:suspend`);
    try {
      await updateUser(orgId, u.id, { isActive: false });
      notify.success(`Suspended sign-in for ${nameOf(u)}.`);
      await onChanged?.();
    } catch (err) {
      setError(failWords(err, 'suspend sign-in'));
    } finally {
      setRowBusy('');
    }
  };

  const remove = async (u) => {
    if (rowBusy) return;
    if (!(await confirmDialog({ title: `Remove ${nameOf(u)} from this company?`, message: 'They can no longer open this company, every role they hold here goes, and their seats here are freed. You can add them again later.' + setupWarning, confirmLabel: 'Remove from company', tone: 'danger' }))) return;
    setRowBusy(`${u.id}:remove`);
    try {
      await removeUser(orgId, u.id);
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
    (panel?.kind === 'role' && !roleReview?.unchanged && editForm.roleId !== (panel.user.roleId || ''))
    || (panel?.kind === 'create' && Object.keys(EMPTY_FORM).some((k) => form[k] !== EMPTY_FORM[k]))
    || (panel?.kind === 'edit' && editStart && Object.keys(editStart).some((k) => editForm[k] !== editStart[k]))
    || (panel?.kind === 'password' && Boolean(password))
    || (panel?.kind === 'leave' && leave && !leave.departed && initial && Object.keys(initial).some((key) => leave[key] !== initial[key]))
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
  const footer = (formId, label, blocked = false) => (
    <>
      <button type="button" className="ws-btn ws-btn--quiet" disabled={busy} onClick={cancel}>Cancel</button>
      <Button plain className="ws-btn ws-btn--primary" loading={busy} disabled={panelLoading || blocked} type="submit" form={formId}>{label}</Button>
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
  } else if (panel?.kind === 'role' && u) {
    const missing = editForm.roleId && !assignableRoles.some(r => r.id === editForm.roleId);
    const label = checkRole ? 'Check latest role' : !roleReview ? 'Review role' : roleReview.unchanged ? 'Back to member' : 'Save role';
    drawer = {
      title: `Company role: ${nameOf(u)}`,
      description: checkRole ? 'Check what was saved.' : roleReview?.unchanged ? 'Current role confirmed.' : roleReview ? 'Review the changes before saving.' : 'Choose what they can do across this company.',
      actions: footer('ws-user-role-edit', label, Boolean((missing || loading || roleLoadError) && !checkRole && !roleReview)),
      body: (
        <form id="ws-user-role-edit" onSubmit={submitRole} className="grid gap-4">
          {errorNote}
          {roleReview ? <CompanyRoleReview review={roleReview} company={u.company} busy={busy} onBack={() => {
            setRoleReview(null);
            setError('');
            loadData();
          }} /> : checkRole ? <p className="text-sm">Choose Check latest role to see the saved permissions. This check makes no changes.</p> : <>
            <p className="text-sm"><strong>{u.company}</strong><br />Current company roles · {u.companyRoles?.map(r => r.name).join(', ') || 'None'}</p>
            <fieldset className="min-w-0" disabled={busy || loading}>{companyRoleField}</fieldset>
            {roleLoadError && <button type="button" className="ws-btn ws-btn--quiet" disabled={loading} onClick={loadData}>Reload roles</button>}
            {missing && <p role="alert">The selected role is unavailable. Choose another role or reopen the member.</p>}
            <p className="text-sm">Saving replaces every direct company role here. Select “No role” to remove them. Branch roles and roles from profiles stay in place.</p>
          </>}
        </form>
      ),
    };
  } else if (panel?.kind === 'edit' && u) {
    drawer = {
      title: `Edit details for ${nameOf(u)}`,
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
        </form>
      ),
    };
  } else if (panel?.kind === 'branches' && u) {
    const picked = new Set(uniqueIds(branchIds));
    const before = new Set(initial || []);
    const gain = branchesSorted.filter(b => picked.has(b.id) && !before.has(b.id)).map(branchLabel);
    const lose = branchesSorted.filter(b => !picked.has(b.id) && before.has(b.id)).map(branchLabel);
    const all = allBranchIds.length > 0 && allBranchIds.every((id) => picked.has(id));
    drawer = {
      title: `Branches: ${nameOf(u)}`,
      description: '',
      actions: footer('ws-user-branches', 'Save branches', !initial || !(gain.length || lose.length)),
      body: (
        <form id="ws-user-branches" onSubmit={submitBranches} className="grid gap-3">
          {errorNote}
          {panelLoading ? <Loading shape="rows" rows={3} label="Loading branches…" /> : !initial ?
            <button type="button" className="ws-btn" onClick={() => openBranches(u)}>Retry branch check</button> : <>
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
          <div className="ws-access-preview" role="status">
            {!!gain.length && <p><strong>Gain access</strong> · {gain.join(', ')}. Company-wide roles apply. Use Roles by branch to give a different role here.</p>}
            {!!lose.length && <p><strong>Lose access</strong> · {lose.join(', ')}. This removes branch roles, profiles and warehouse access there. Adding the branch back won’t restore those permissions.</p>}
          </div>
          {branchesSorted.length === 0 ? <Empty icon={BRANCH_ICON} compact>No branches yet. Add them in Home → Branches.</Empty> : null}
          </>}
        </form>
      ),
    };
  } else if (panel?.kind === 'access' && u) {
    drawer = {
      title: `Roles by branch: ${nameOf(u)}`,
      description: 'Saving replaces the roles assigned to them in this company with the ones listed here.',
      actions: footer('ws-user-access', 'Save access', !heldAccess || !roles.length),
      wide: true,
      body: (
        <form id="ws-user-access" onSubmit={submitAccess} className="grid gap-3">
          {errorNote}
          {panelLoading ? (
            <Loading shape="card" rows={3} label="Loading their branches and roles…" />
          ) : heldAccess && roles.length ? (
            <>
              <UserLocationAccessTable branches={accessBranches} warehouses={warehouses} roles={roles} value={access} onChange={setAccess} />
              <AccessChangePreview held={heldAccess} branches={accessBranches} warehouses={warehouses} roles={roles} value={access} />
            </>
          ) : (
            <div>
              {!error && <p role="alert">{roleLoadError || 'The role list is unavailable. Reload the list before making changes.'}</p>}
              <button type="button" className="ws-btn" onClick={() => { loadData(); openAccess(u); }}>Retry access check</button>
            </div>
          )}
        </form>
      ),
    };
  } else if (panel?.kind === 'leave' && u && leave) {
    const p = leave.pending;
    const waiting = p ? p.approvals + p.deskRequests + p.exceptions : 0;
    const work = p ? [[p.approvals, 'approval'], [p.deskRequests, 'HR request'], [p.exceptions, 'attendance exception']]
      .filter(([count]) => count).map(([count, label]) => count + ' ' + label + (count === 1 ? '' : 's')).join(', ') : '';
    const successors = directory.filter((x) => x.id !== u.id && x.isActive !== false && x.status !== 'SUSPENDED');
    drawer = {
      title: `Mark ${nameOf(u)} as left?`,
      description: 'Saving ends sign-in immediately across this account. Their past work keeps their name.',
      actions: footer('ws-user-leave', 'Mark as left', !p || Boolean(waiting && !leave.handoverUserId)),
      body: (
        <form id="ws-user-leave" onSubmit={submitLeave} className="grid gap-4">
          {errorNote}
          {p && <div className="ws-notice" role="status">
            {leave.refreshed && <p>This person is not marked as left. Check any work that already moved with the receiving colleague before saving again. If the records disagree, ask Support.</p>}
            <strong>{p.companies === 1 ? '1 company affected' : `${p.companies} companies affected`}</strong>
            <p>{waiting ? `Open work includes ${work}. Choose someone who can act on these items in every affected company. CLOR checks their access before moving the work.` : 'No approvals, HR requests or attendance exceptions are waiting on them.'}</p>
          </div>}
          {leave.checking && <p role="status">Checking sign-in and open work…</p>}
          {leave.workError && <p role="alert">{leave.workError}</p>}
          {!leave.checking && (leave.recheck || leave.workError) && <button type="button" className="ws-btn justify-self-start"
            onClick={() => checkWork(u, ++panelRequest.current, leave.recheck)}>
            {leave.recheck ? 'Check sign-in and work' : 'Retry work check'}
          </button>}
          {setupWarning && <p className="ws-notice">{setupWarning.trim()}</p>}
          <fieldset className="grid gap-4 min-w-0" disabled={!p || busy}>
            <legend className="sr-only">Departure details</legend>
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
            {leave.lastWorkingDay > todayInIndia() && <p role="alert">This date is in the future. Saving now still ends sign-in immediately. Wait until their last day if they need access.</p>}
            <label className="grid gap-1">
              <span className="text-sm font-semibold">Note <span className="ui-caption">(optional)</span></span>
              <textarea className="ui-input w-full" rows={2} maxLength={1000} value={leave.note} onChange={(e) => setLeave((l) => ({ ...l, note: e.target.value }))} />
            </label>
            {waiting > 0 && <label className="grid gap-1">
              <span className="text-sm font-semibold">Hand over their work to</span>
              <SelectField aria-label="Hand over their work to" required className="ui-select w-full" value={leave.handoverUserId} onChange={(e) => setLeave((l) => ({ ...l, handoverUserId: e.target.value }))}>
                <option value="">Choose an active colleague</option>
                {successors.map((x) => <option key={x.id} value={x.id}>{nameOf(x)}</option>)}
              </SelectField>
              {p.approvals > 0 && <span className="ui-caption">Choose someone who is not involved in the request.</span>}
              {!successors.length && <span role="alert">No active colleague is available here. Reassign the work in People first.</span>}
            </label>}
            {(u.email || !u.username) ? <label className="flex items-start gap-2">
              <input type="checkbox" className="mt-1" checked={leave.releaseEmail} onChange={(e) => setLeave((l) => ({ ...l, releaseEmail: e.target.checked }))} />
              <span className="text-sm">Free their email address for the next person <span className="ui-caption">(for a shared address like accounts@)</span></span>
            </label> : null}
          </fieldset>
        </form>
      ),
    };
    if (leave.departed && p) {
      drawer = {
        title: `${nameOf(u)} is marked as left`,
        description: 'Their sign-in has stopped. No second save is needed.',
        body: <div className="grid gap-3">
          {waiting ? <p role="alert">Still assigned to them · {work}. Ask the People administrator and Support to check the handover.</p>
            : <p role="status">No approvals, HR requests or attendance exceptions are waiting on them. Confirm the new assignee can open the transferred work.</p>}
          <p>Check the change history and any shared email address before reusing it. Reactivating sign-in does not move work back.</p>
        </div>,
        actions: <button type="button" className="ws-btn ws-btn--primary" onClick={() => close()}>Done</button>,
      };
    }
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
    branchesEnabled, loading, loadData, errorNote, panel, panelDirty,
    busy: busy || Boolean(rowBusy), rowBusy, drawer, catalogOrg, roleLoadError, open, close, openCreate,
    hasCreatedUser: panel?.kind === 'create' && Boolean(createdUserId),
    openRole, openEdit, openBranches, openAccess, openLeave, bringBack, suspend, remove,
  };
}
