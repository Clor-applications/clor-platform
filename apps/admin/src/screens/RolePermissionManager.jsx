import React, { useEffect, useMemo, useState } from 'react';
import { Check, RotateCcw, Save } from '@ui/components/ui/lineIcons';
import { emoji } from '@ui/components/ui/emoji';

import { listRoles, updateRole } from '@platform/admin/admin';
import { expandPreset, getPermissionCatalog, getRolePermissions, setRolePermissions } from '@ui/api/permissions';
import { Spinner } from '@ui/components/ui/Primitives';
import { confirmDialog, notify } from '@ui/components/ui/notify';
import useUnsavedChanges from '@ui/components/ui/useUnsavedChanges';
import { can } from '@ui/permissions/can';
import { usePermissions } from '@ui/permissions/usePermissions';
import { hasApp, orgId as platformOrgId, requestOpenScreen } from '@platform/context';
import PermissionMatrix from './PermissionMatrix';
import TemplateDrift from './TemplateDrift';
import { PERMISSION_APPS, catalogKeys, moduleKeys, visibleModules } from './permissionKeys';
import { Empty, Loading, Meter, PageHead, Panel } from './wsKit';
import './workspace.css';
import { errorWords } from '@ui/utils/errorWords';

/* The colour icon an empty list shows: the one its menu item wears. */
const EMPTY_ICON = emoji('passport-control');

export const RolePermissionManager = ({ params } = {}) => {
  /* Roles opens this editor on one role ("Edit permissions"); an app's own link opens it on the first. */
  const [askedRole] = useState(() => typeof params?.role === 'string' || typeof params?.role === 'number' ? String(params.role) : '');
  const permissions = usePermissions();
  const mayEdit = can(permissions, 'SETTINGS::Roles::EDIT');

  const [catalog, setCatalog] = useState({ modules: [], presets: [] });
  /*
   * Which app's permissions are shown (ADR-010). One editor serves every app;
   * an app's "Roles & access" link opens it on that app (?for=payroll), and
   * only the apps this company uses are offered. Filtering hides rows, never
   * grants: what is saved is always the whole role.
   */
  const offeredApps = PERMISSION_APPS.filter((a) => a.id === 'company' || hasApp(a.id));
  const [forApp, setForApp] = useState(() => {
    try {
      const asked = new URLSearchParams(window.location.search).get('for');
      return PERMISSION_APPS.some((a) => a.id === asked) ? asked : 'all';
    } catch {
      return 'all';
    }
  });
  const [roles, setRoles] = useState([]);
  const [roleId, setRoleId] = useState('');
  const [granted, setGranted] = useState(() => new Set());
  const [baseline, setBaseline] = useState(() => new Set());
  // Field levels above 0, kept so a save sends back what it did not change.
  const [levels, setLevels] = useState({});
  const [ownDocs, setOwnDocs] = useState(false);
  const [ownDocsBaseline, setOwnDocsBaseline] = useState(false);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [applying, setApplying] = useState(false);
  const [loadedRole, setLoadedRole] = useState('');
  const [listAttempt, retryList] = React.useReducer(n => n + 1, 0);
  const [grantAttempt, retryGrants] = React.useReducer(n => n + 1, 0);
  const selectedRole = roles.find(r => String(r.id) === roleId);
  const ready = Boolean(selectedRole && loadedRole === roleId);
  const busy = saving || applying;
  const editable = ready && mayEdit && !busy;
  const [error, setError] = useState('');
  const [savedAt, setSavedAt] = useState(0);

  // Initial load: catalog + role list.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError('');
      try {
        const [cat, roleRes] = await Promise.all([getPermissionCatalog(), listRoles(platformOrgId())]);
        if (cancelled) return;
        if (!Array.isArray(roleRes?.roles)) throw new Error('The role list is unavailable.');
        const list = roleRes.roles;
        if (!Array.isArray(cat?.modules) || !Array.isArray(cat?.presets)) throw new Error('The permission catalogue is unavailable.');
        setCatalog(cat);
        setRoles(list);
        // A stale link must never select an unrelated role for editing.
        setRoleId(askedRole ? (list.some(r => String(r.id) === askedRole) ? askedRole : '') : String(list[0]?.id || ''));
      } catch (e) {
        if (!cancelled) setError(errorWords(e, 'load the roles'));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [askedRole, listAttempt]);

  // Load the selected role's grants.
  useEffect(() => {
    if (!roleId) return undefined;
    let cancelled = false;
    (async () => {
      setError('');
      try {
        const res = await getRolePermissions(roleId);
        if (cancelled) return;
        if (String(res?.role?.id) !== roleId || !Array.isArray(res?.permissions)) {
          throw new Error('Could not confirm the permissions for this role.');
        }
        const set = new Set(res.permissions);
        setGranted(set);
        setBaseline(new Set(set));
        setLevels(res.levels || {});
        setLoadedRole(roleId);
      } catch (e) {
        if (!cancelled) setError(errorWords(e, 'load this role’s permissions'));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [roleId, grantAttempt]);

  // The flag lives on the role row, which the list already carries.
  const roleOwnDocs = Boolean(roles.find((r) => String(r.id) === String(roleId))?.ownDocumentsOnly);
  useEffect(() => {
    setOwnDocs(roleOwnDocs);
    setOwnDocsBaseline(roleOwnDocs);
  }, [roleId, roleOwnDocs]);

  const grantsChanged = useMemo(() => {
    if (granted.size !== baseline.size) return true;
    for (const k of granted) if (!baseline.has(k)) return true;
    return false;
  }, [granted, baseline]);
  const dirty = ready && (grantsChanged || ownDocs !== ownDocsBaseline);
  /* Leaving the page with unsaved ticks asks first, as the role switch below does. */
  useUnsavedChanges(dirty);

  const toggle = (k) => {
    if (!editable) return;
    setGranted((prev) => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });
  };

  const setMany = (keys, on) => {
    if (!editable) return;
    setGranted((prev) => {
      const next = new Set(prev);
      for (const k of keys) {
        if (on) next.add(k);
        else next.delete(k);
      }
      return next;
    });
  };

  const save = async () => {
    if (!editable || !dirty) return;
    let grantsSaved = false;
    setSaving(true);
    setSavedAt(0);
    setError('');
    try {
      // Only grants the catalogue still knows; a retired key would be refused.
      const known = catalogKeys(catalog.modules);
      const keep = Array.from(granted).filter((k) => known.has(k));
      const keptLevels = Object.fromEntries(Object.entries(levels).filter(([k]) => granted.has(k)));
      if (grantsChanged) {
        await setRolePermissions(roleId, keep, keptLevels);
        setBaseline(new Set(keep));
        setGranted(new Set(keep));
        setLevels(keptLevels);
        grantsSaved = true;
      }
      if (ownDocs !== ownDocsBaseline) {
        await updateRole(platformOrgId(), roleId, { ownDocumentsOnly: ownDocs });
        setRoles((prev) => prev.map((r) => (String(r.id) === String(roleId) ? { ...r, ownDocumentsOnly: ownDocs } : r)));
        setOwnDocsBaseline(ownDocs);
      }
      setSavedAt(Date.now());
      notify.success(`Saved the permissions of ${roles.find((r) => String(r.id) === String(roleId))?.name || 'the role'}.`);
      /* How the role now stands against its template is the server's to say. */
      listRoles(platformOrgId()).then(({ roles: list }) => {
        const saved = list?.find(role => String(role.id) === roleId);
        if (saved) setRoles(current => current.map(role => String(role.id) === roleId ? { ...role, template: saved.template } : role));
      }).catch(() => {});
    } catch (e) {
      setError(grantsSaved
        ? 'Permissions saved. We could not confirm “Own documents only”. Check the setting and save again.'
        : errorWords(e, 'save the permissions'));
    } finally {
      setSaving(false);
      permissions?.reload?.();
    }
  };

  const applyPreset = async (preset) => {
    if (!editable || !preset) return;
    setApplying(true);
    setSavedAt(0);
    setError('');
    try {
      const res = await expandPreset(roleId, preset);
      if (!Array.isArray(res?.permissions)) throw new Error('This template is unavailable.');
      setGranted(new Set(res.permissions));
      // A template is the whole shape of a role, including whether its holders
      // see only their own documents.
      const meta = catalog.presets.find((p) => p.key === preset);
      if (meta) setOwnDocs(Boolean(meta.ownDocumentsOnly));
    } catch (e) {
      setError(errorWords(e, 'apply the template'));
    } finally {
      setApplying(false);
    }
  };

  const total = catalog.modules.reduce((n, m) => n + moduleKeys(m).length, 0);
  const revert = () => {
    setError('');
    setGranted(new Set(baseline));
    setOwnDocs(ownDocsBaseline);
  };

  return (
    <div className="ws ws-permission-editor">
      <div className="ws-inner">
        <PageHead
          crumbs={['Users & access', 'Permissions']}
          title="Permissions"
          meta={applying ? 'Loading template…' : dirty ? 'Unsaved changes' : savedAt ? 'Saved' : null}
          actions={
            roles.length ? (
              <>
                <button type="button" className="ws-btn ws-btn--quiet" onClick={revert} disabled={!dirty || busy}>
                  <RotateCcw size={16} aria-hidden="true" /> Revert
                </button>
                <button type="button" className="ws-btn ws-btn--primary" onClick={save} disabled={!editable || !dirty}>
                  {saving ? <Spinner /> : <Save size={16} aria-hidden="true" />} {saving ? 'Saving…' : 'Save changes'}
                </button>
              </>
            ) : null
          }
        />

        {error ? <p role="alert" className="text-sm" style={{ color: 'rgb(var(--neg))' }}>{error}</p> : null}
        {!dirty && savedAt ? (
          <p role="status" className="sr-only">
            <Check size={11} aria-hidden="true" /> Saved
          </p>
        ) : null}

        {loading ? (
          <Loading shape="card" rows={3} label="Loading roles and permissions…" />
        ) : !roles.length && error ? (
          <button type="button" className="ws-btn ws-btn--quiet" onClick={retryList}>Retry loading roles</button>
        ) : !roles.length ? (
          <Empty icon={EMPTY_ICON} compact action={{ label: 'Open Roles', onClick: () => requestOpenScreen('roles') }}>No roles yet. Permissions are set on a role.</Empty>
        ) : (
          <>
            <div className="grid gap-1">
              <label className="text-sm font-semibold" htmlFor="rpm-role">{mayEdit ? 'Editing role' : 'Viewing role'}</label>
              <select id="rpm-role" className="ui-select w-full" value={roleId} disabled={busy} onChange={async (e) => {
                const next = e.target.value;
                /* Switching role dropped the unsaved ticks without a word (audit, 21 Nov 2026). */
                if (dirty && !(await confirmDialog({ title: `Discard the changes to ${selectedRole?.name || 'this role'}?`, message: 'The ticks you changed have not been saved. Save them first to keep them.', confirmLabel: 'Discard and switch', cancelLabel: 'Keep editing', stayFirst: true }))) return;
                setLoadedRole('');
                setError('');
                setSavedAt(0);
                setRoleId(next);
              }}>
                {!roleId && <option value="" disabled>Choose a role</option>}
                {roles.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                    {r.roleType && r.roleType !== 'CUSTOM' && r.name.toLowerCase() !== r.roleType.toLowerCase() ? ` — ${r.roleType.toLowerCase()}` : ''}
                  </option>
                ))}
              </select>
              {selectedRole?.description ? <p className="ui-caption">{selectedRole.description}</p> : null}
            </div>
            {!roleId ? (
              <p role="status" className="ws-notice">That role is no longer available. Choose another role to see its permissions.</p>
            ) : !ready ? (
              error ? <button type="button" className="ws-btn ws-btn--quiet" onClick={retryGrants}>Retry loading permissions</button>
                : <Loading shape="card" rows={3} label="Loading this role’s permissions…" />
            ) : (
              <div className="ws-layout">
                <div className="grid gap-4 min-w-0">
                  <p className="ws-card-blurb">
                    {mayEdit ? 'Saving changes affects everyone with this role. App filters only change what you see.' : 'You can review these permissions. Ask an administrator to change them.'}
                  </p>
                  {/* Filter chips (aria-pressed): they narrow one matrix, they are not tabs with panels. */}
                  <div className="flex flex-wrap gap-2" role="group" aria-label="Permissions for">
                    {[{ id: 'all', label: 'All apps' }, ...offeredApps].map((a) => (
                      <button
                        key={a.id}
                        type="button"
                        aria-pressed={forApp === a.id}
                        onClick={() => setForApp(a.id)}
                        className={`ws-btn ws-btn--small ${forApp === a.id ? 'ws-btn--quiet' : ''}`}
                        style={forApp === a.id ? { borderColor: 'rgb(var(--ws-accent))', color: 'rgb(var(--ws-accent))' } : { background: 'none' }}
                      >
                        {a.label}
                      </button>
                    ))}
                  </div>

                  <PermissionMatrix
                    key={`${roleId}:${forApp}`}
                    /* Time & Leave shows under People or Attendance, whichever the company has (TIME-LEAVE-DECISIONS M1). */
                    modules={visibleModules(catalog.modules, offeredApps.map((a) => a.id), forApp)}
                    granted={granted}
                    readOnly={!editable}
                    onToggle={toggle}
                    onSetMany={setMany}
                  />

                  <p className="ws-card-blurb">
                    To change which branches someone can access, open Members.
                  </p>
                </div>

                <aside className="ws-side">
                  <Panel title="Access limits">
                    {mayEdit && !dirty && !busy ? <TemplateDrift template={selectedRole?.template} modules={catalog.modules} onMatch={() => applyPreset(selectedRole.template.key)} /> : null}
                    <Meter coverage label="Granted" used={granted.size} limit={total || null} />
                    <label className="flex items-start gap-2 text-sm" htmlFor="rpm-own-docs">
                      <input id="rpm-own-docs" type="checkbox" className="mt-0.5" checked={ownDocs} disabled={!editable} onChange={(e) => { if (editable) setOwnDocs(e.target.checked); }} />
                      <span>
                        Own documents only
                        <span className="block ui-caption">Only documents they created.</span>
                      </span>
                    </label>
                  </Panel>
                  {mayEdit && catalog.presets.length ? (
                    <Panel title="Start from a template">
                      <select
                        id="rpm-preset"
                        disabled={busy}
                        aria-label="Template"
                        className="ui-select w-full"
                        defaultValue=""
                        onChange={(e) => {
                          applyPreset(e.target.value);
                          e.target.value = '';
                        }}
                      >
                        <option value="">Choose a template…</option>
                        {catalog.presets.map((p) => (
                          <option key={p.key} value={p.key}>{p.label}</option>
                        ))}
                      </select>
                      <p className="ws-card-blurb">Applies on Save changes.</p>
                    </Panel>
                  ) : null}
                </aside>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};

export default RolePermissionManager;
