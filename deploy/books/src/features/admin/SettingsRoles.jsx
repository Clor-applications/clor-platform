import { PermissionButton } from '../../permissions/ActionGuard';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Plus, Search } from 'lucide-react';
import { TableSkeleton } from '../../components/ui/Primitives';
import { exportFormatFromKey, exportMenuItem, runListExport } from '../../components/list/exportMenu';
import { confirmDialog } from '../../components/ui/notify';
import { listRoles, createRole, updateRole, deleteRole } from '../../api/admin';
import Popover from '../../components/ui/Popover';
import { MoreButton } from '../../components/list/ListPageParts';
import Drawer from '../../components/ui/Drawer';
import RolePermissionsGrid from './RolePermissionsGrid';
import { getPermissionCatalog } from '../../api/permissions';
import { usePermissions } from '../../permissions/usePermissions';

const permKey = (permission) => `${permission.module}::${permission.subModule || ''}::${permission.action}`;

function permLabel(p) {
  const module = String(p?.module || '').trim();
  const sub = String(p?.subModule || '').trim();
  const action = String(p?.action || '').trim();
  return `${module}${sub ? ` / ${sub}` : ''} / ${action}`;
}

function normalizeRolePermissions(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((x) => {
      if (!x) return null;
      // Backend shape: RolePermission include { permission: { module, subModule, action }, allowed }
      if (typeof x === 'object' && x.permission) {
        return {
          module: x.permission.module,
          subModule: x.permission.subModule ?? null,
          action: x.permission.action,
          allowed: x.allowed !== false,
        };
      }
      // Alternate acceptable shape
      if (typeof x === 'object' && x.module && x.action) {
        return {
          module: x.module,
          subModule: x.subModule ?? null,
          action: x.action,
          allowed: x.allowed !== false,
        };
      }
      return null;
    })
    .filter(Boolean);
}

function permissionsToSet(perms) {
  const s = new Set();
  for (const p of perms || []) {
    if (p && p.allowed !== false) s.add(permKey(p));
  }
  return s;
}

function setToPermissions(s) {
  // Convert selection set back into backend payload objects.
  const out = [];
  for (const key of s) {
    const [module, subModule, action] = String(key).split('::');
    out.push({ module, subModule: subModule || null, action, allowed: true });
  }
  return out;
}

export function SettingsRoles({ orgId }) {
  const { can, reload: reloadMyPermissions } = usePermissions();
  const [roles, setRoles] = useState([]);
  const [catalog, setCatalog] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editRole, setEditRole] = useState(null);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ name: '', description: '', permissions: new Set() });
  const [search, setSearch] = useState('');
  const [headerHost, setHeaderHost] = useState(null);
  const [openMenuForRoleId, setOpenMenuForRoleId] = useState(null);
  /** The trigger the open menu hangs from; only one row's menu is open. */
  const menuAnchorRef = useRef(null);
  const [viewRoleId, setViewRoleId] = useState(null);

  const loadRoles = async () => {
    if (!orgId) return;
    setLoading(true);
    setError('');
    try {
      const [res, permissions] = await Promise.all([listRoles(orgId), getPermissionCatalog()]);
      setCatalog(permissions.modules || []);
      const next = (Array.isArray(res.roles) ? res.roles : []).map((r) => {
        const normalized = normalizeRolePermissions(r.permissions);
        return {
          ...r,
          _normalizedPermissions: normalized,
          _permissionLabels: normalized.filter((p) => p.allowed !== false).map(permLabel),
        };
      });
      setRoles(next);
    } catch (err) {
      setError(err.message || 'Failed to load roles');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadRoles();
  }, [orgId]);

  useEffect(() => {
    setHeaderHost(document.getElementById('settings-roles-header-slot'));
  }, []);

  const openCreate = () => {
    if (!can('SETTINGS::Roles::CREATE')) return;
    setEditRole(null);
    setForm({ name: '', description: '', permissions: new Set() });
    setViewRoleId(null);
    setShowForm(true);
  };

  const openView = (roleId) => {
    setViewRoleId(String(roleId));
    setOpenMenuForRoleId(null);
  };

  const closeView = () => {
    setViewRoleId(null);
  };

  const openEdit = (r) => {
    if (!can('SETTINGS::Roles::EDIT')) return;
    setEditRole(r);
    setViewRoleId(null);
    const normalized = normalizeRolePermissions(r.permissions || r._normalizedPermissions);
    setForm({
      name: r.name,
      description: r.description || '',
      permissions: permissionsToSet(normalized),
    });
    setShowForm(true);
  };

  const onSubmit = async (e) => {
    e.preventDefault();
    if (!can(editRole ? 'SETTINGS::Roles::EDIT' : 'SETTINGS::Roles::CREATE')) return;
    setSaving(true);
    setError('');
    try {
      const payload = {
        name: String(form.name || '').trim(),
        description: String(form.description || '').trim(),
        permissions: setToPermissions(form.permissions),
      };
      if (editRole) {
        const res = await updateRole(orgId, editRole.id, payload);
        const normalized = normalizeRolePermissions(res.role?.permissions);
        const nextRole = {
          ...res.role,
          assignedUsersCount: editRole.assignedUsersCount || 0,
          _normalizedPermissions: normalized,
          _permissionLabels: normalized.filter((p) => p.allowed !== false).map(permLabel),
        };
        setRoles((prev) => prev.map((r) => (r.id === editRole.id ? nextRole : r)));
      } else {
        const res = await createRole(orgId, payload);
        const normalized = normalizeRolePermissions(res.role?.permissions);
        const nextRole = {
          ...res.role,
          assignedUsersCount: res.role?.assignedUsersCount ?? 0,
          _normalizedPermissions: normalized,
          _permissionLabels: normalized.filter((p) => p.allowed !== false).map(permLabel),
        };
        setRoles((prev) => [...prev, nextRole]);
      }
      setShowForm(false);
      reloadMyPermissions();
    } catch (err) {
      const perm = err?.data?.permission;
      const permHint = perm?.module && perm?.action ? ` (missing: ${perm.module}${perm.subModule ? ` / ${perm.subModule}` : ''} / ${perm.action})` : '';
      setError((err.message || 'Failed to save role') + permHint);
    } finally {
      setSaving(false);
    }
  };

  const removeRole = async (id) => {
    if (!can('SETTINGS::Roles::DELETE')) return;
    if (!await confirmDialog({ title: 'Please confirm', message: 'Delete this role?', confirmLabel: 'Yes, continue' })) return;
    try {
      await deleteRole(orgId, id);
      setRoles((prev) => prev.filter((r) => r.id !== id));
    } catch (err) {
      setError(err.message || 'Failed to delete role');
    }
  };

  const query = String(search || '').trim().toLowerCase();
  const filteredRoles = query
    ? roles.filter((r) => {
        const name = String(r?.name || '').toLowerCase();
        const desc = String(r?.description || '').toLowerCase();
        return name.includes(query) || desc.includes(query);
      })
    : roles;

  const selectedRole = useMemo(() => {
    if (!viewRoleId) return null;
    return roles.find((r) => String(r.id) === String(viewRoleId)) || null;
  }, [roles, viewRoleId]);
  const viewedPermissions = selectedRole
    ? permissionsToSet(normalizeRolePermissions(selectedRole.permissions || selectedRole._normalizedPermissions))
    : new Set();
  const rolesHeader = (
    <div className="flex min-w-0 flex-wrap items-center justify-end gap-2 px-3 py-1.5">
      <h2 className="ui-t-page">Roles</h2>
      <label className="relative block w-full sm:w-72">
        <Search size={15} className="ui-subtle absolute start-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
        <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search roles" aria-label="Search roles" className="ui-input ui-ctl-compact w-full ps-9 ui-surface" />
      </label>
      <MoreButton
        items={[exportMenuItem('Export roles')]}
        onSelect={(key) => {
          const format = exportFormatFromKey(key);
          if (!format) return;
          runListExport({
            format,
            fileName: 'Roles',
            label: 'role(s)',
            columns: [
              { key: 'name', label: 'Role' },
              { key: 'description', label: 'Description' },
              { key: 'roleType', label: 'Type' },
            ],
            rows: filteredRoles,
          });
        }}
      />
      <PermissionButton permission="SETTINGS::Roles::CREATE" disabled={!can('SETTINGS::Roles::CREATE')} type="button" onClick={openCreate} className="ui-btn ui-btn-primary">
        <Plus size={16} aria-hidden="true" /> Create Role
      </PermissionButton>
    </div>
  );

  return (
    <div className="roles-settings-page space-y-2">
      {headerHost ? createPortal(rolesHeader, headerHost) : rolesHeader}

      {error && <div className="text-sm text-[rgb(var(--neg))] bg-[rgb(var(--neg-soft))] border border-[rgb(var(--neg)/0.35)] rounded-lg p-3">{error}</div>}

      <Drawer
        open={Boolean(selectedRole)}
        onClose={closeView}
        title="Role Details"
        description={selectedRole?.name || ''}
        actions={selectedRole ? (
          <>
            <button type="button" onClick={closeView} className="ui-btn ui-btn-secondary">Close</button>
            <PermissionButton permission="SETTINGS::Roles::EDIT" disabled={!can('SETTINGS::Roles::EDIT')}
              type="button"
              onClick={() => {
                closeView();
                openEdit(selectedRole);
              }}
              className="ui-btn ui-btn-primary"
            >
              Edit
            </PermissionButton>
          </>
        ) : null}
      >
        {selectedRole ? (
          <div className="space-y-4">
            <div>
              <label className="ui-label">Role Name</label>
              <input className="ui-input w-full" value={selectedRole.name || ''} readOnly />
            </div>
            <div>
              <label className="block text-sm font-medium mb-2">Permissions</label>
              <RolePermissionsGrid modules={catalog} selected={viewedPermissions} readOnly />
            </div>
          </div>
        ) : null}
      </Drawer>

      <Drawer
        open={showForm && can(editRole ? 'SETTINGS::Roles::EDIT' : 'SETTINGS::Roles::CREATE')}
        onClose={() => setShowForm(false)}
        title={editRole ? 'Edit Role' : 'Create Role'}
        widthClass="w-[min(66rem,96vw)]"
        actions={(
          <>
            <button type="button" onClick={() => setShowForm(false)} className="ui-btn ui-btn-secondary">Cancel</button>
            <button type="submit" form="role-settings-form" disabled={saving} className="ui-btn ui-btn-primary disabled:opacity-50">
              {saving ? 'Saving…' : 'Save'}
            </button>
          </>
        )}
      >
        <form id="role-settings-form" onSubmit={onSubmit} className="space-y-4">
          <div>
            <label className="ui-label">Role Name *</label>
            <input className="ui-input w-full" value={form.name} onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))} required />
          </div>
          <div>
            <label className="ui-label">Description</label>
            <input className="ui-input w-full" maxLength={300} value={form.description} onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))} placeholder="What this role is for" />
          </div>
          <div>
            <label className="block text-sm font-medium mb-2">Permissions</label>
            <RolePermissionsGrid modules={catalog} selected={form.permissions} onChange={(permissions) => setForm((previous) => ({ ...previous, permissions }))} />
          </div>
        </form>
      </Drawer>

      <div className="ui-surface border rounded-xl overflow-hidden roles-list-card">
        {loading ? (
          <TableSkeleton rows={6} cols={4} />
        ) : roles.length === 0 ? (
          <div className="px-6 py-10 text-center ui-muted">No roles yet. Click "Create Role" to add one.</div>
        ) : filteredRoles.length === 0 ? (
          <div className="px-6 py-10 text-center ui-muted">No roles found.</div>
        ) : (
          <table className="ui-table w-full ui-settled roles-settings-table">
            <thead className="ui-sunken border-b">
              <tr>
                <th className="ui-th">Role Name</th>
                <th className="ui-th">Description</th>
                <th className="ui-th">Assigned Users</th>
                <th className="ui-th">Scope</th>
                <th className="ui-th ui-num">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {filteredRoles.map((r) => (
                <tr key={r.id} className="ui-hover-sunken">
                  <td className="font-medium ui-fg">
                    <button type="button" className="text-left hover:underline" onClick={() => openView(r.id)}>
                      {r.name}
                    </button>
                  </td>
                  <td className="ui-col-meta ui-fg truncate" title={r.description || ''}>{r.description || '-'}</td>
                  <td className="ui-col-meta ui-fg">{Number(r.assignedUsersCount || 0)}</td>
                  <td className="ui-col-meta ui-fg">{r.branchId ? 'Location' : 'Company'}</td>
                  <td className="text-right">
                    <div className="relative inline-block text-left">
                      <button
                        type="button"
                        ref={openMenuForRoleId === r.id ? menuAnchorRef : null}
                        onClick={(e) => {
                          e.stopPropagation();
                          setOpenMenuForRoleId((prev) => (prev === r.id ? null : r.id));
                        }}
                        className="px-2 py-1 rounded-lg ui-hover-sunken"
                        aria-label="Actions"
                      >
                        ...
                      </button>

                      {openMenuForRoleId === r.id && (
                        <Popover
                          anchorRef={menuAnchorRef}
                          onClose={() => setOpenMenuForRoleId(null)}
                          minWidth={160}
                          maxWidth={220}
                        >
                          <button
                            type="button"
                            className="w-full text-left px-3 py-2 text-sm ui-hover-sunken"
                            onClick={() => {
                              setOpenMenuForRoleId(null);
                              openView(r.id);
                            }}
                          >
                            View
                          </button>
                          <PermissionButton permission="SETTINGS::Roles::EDIT" disabled={!can('SETTINGS::Roles::EDIT')}
                            type="button"
                            className="w-full text-left px-3 py-2 text-sm ui-hover-sunken"
                            onClick={() => {
                              setOpenMenuForRoleId(null);
                              openEdit(r);
                            }}
                          >
                            Edit
                          </PermissionButton>
                          <PermissionButton permission="SETTINGS::Roles::DELETE" disabled={!can('SETTINGS::Roles::DELETE')}
                            type="button"
                            className="w-full text-left px-3 py-2 text-sm text-[rgb(var(--neg))] ui-hover-sunken"
                            onClick={() => {
                              setOpenMenuForRoleId(null);
                              removeRole(r.id);
                            }}
                          >
                            Delete
                          </PermissionButton>
                        </Popover>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
