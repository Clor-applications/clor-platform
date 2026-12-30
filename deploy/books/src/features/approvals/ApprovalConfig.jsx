import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, Pencil, Plus, Trash2 } from 'lucide-react';

/* Borderless table-cell input — no box, no spinners, inherits row padding */
const cellMoney = `tabular-nums text-right [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none`;
import {
  createApprovalRule,
  deleteApprovalRule,
  getApprovalRules,
  getApprovalSettings,
  saveApprovalSettings,
  updateApprovalRule,
} from '../../api/governance';
import { listBranches, listRoles, listUsers } from '../../api/admin';
import Drawer from '../../components/ui/Drawer';
import { EmptyState, PageHeader, Spinner, StatusPill, TableSkeleton } from '../../components/ui/Primitives';
import { confirmDialog, notify } from '../../components/ui/notify';

/* ─── All document types (flat list for Module dropdown) ─────────────────── */

const MODULES = [
  { docType: 'INVOICE',     label: 'Sales Invoice' },
  { docType: 'CREDIT_NOTE', label: 'Credit Note' },
  { docType: 'QUOTE',       label: 'Quotation' },
  { docType: 'BILL',        label: 'Purchase Bill' },
  { docType: 'DEBIT_NOTE',  label: 'Debit Note' },
  { docType: 'EXPENSE',     label: 'Expense' },
  { docType: 'JOURNAL',     label: 'Journal' },
  { docType: 'PAYMENT',     label: 'Payment' },
  { docType: 'RECEIPT',     label: 'Receipt' },
];

const labelForDocType = (dt) => MODULES.find((m) => m.docType === dt)?.label || dt || '—';

const APPROVAL_MODES = [
  { value: 'any_one', label: 'Any One' },
  { value: 'all',     label: 'All' },
];

const fmtAmt = (v) =>
  v != null ? `₹${Number(v).toLocaleString('en-IN')}` : '—';

/* ─── Form helpers ──────────────────────────────────────────────────────── */

let _rid = 0;
const newRange = () => ({
  _id:             `r${++_rid}`,
  fromAmount:      '',
  toAmount:        '',
  approverRoleId:  '',
  approverUserIds: [],
  approvalMode:    'any_one',
  remarks:         '',
});

const EMPTY_FORM = {
  name:    '',
  docType: '',
  branchId: 'all',
  ranges:  [newRange()],
};

const ruleToForm = (rule) => ({
  name:    rule.name || '',
  docType: rule.docType || '',
  branchId: 'all',
  ranges: [{
    _id:             'edit-0',
    fromAmount:      rule.minAmount != null ? String(rule.minAmount) : '',
    toAmount:        rule.maxAmount != null ? String(rule.maxAmount) : '',
    approverRoleId:  rule.approverRoleId || '',
    approverUserIds: [],
    approvalMode:    'any_one',
    remarks:         '',
  }],
});

/* ─── Compact approver multi-select ─────────────────────────────────────── */

function ApproverSelect({ range, users, onUsersChange }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  const roleUsers = users.filter(
    (u) => u.roleId === range.approverRoleId && u.isActive !== false
  );
  const selected = roleUsers.filter((u) => range.approverUserIds.includes(u.id));

  /* close on outside click */
  useEffect(() => {
    if (!open) return undefined;
    const handler = (e) => {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  if (!range.approverRoleId) {
    return <span className="text-xs" style={{ color: 'rgb(var(--muted))' }}>Select role first</span>;
  }
  if (roleUsers.length === 0) {
    return <span className="text-xs" style={{ color: 'rgb(var(--muted))' }}>No users in role</span>;
  }

  const label = selected.length === 0
    ? 'Select approvers…'
    : selected.length === 1
      ? selected[0].name
      : `${selected.length} selected`;

  return (
    <div ref={ref} className="relative w-full">
      <button
        type="button"
        className="w-full flex items-center justify-between gap-1 text-left bg-transparent border-0 outline-none focus:outline-none text-sm"
        onClick={() => setOpen((o) => !o)}
      >
        <span className="truncate text-sm">{label}</span>
        <ChevronDown size={14} className="shrink-0" style={{ color: 'rgb(var(--muted))' }} />
      </button>

      {open && (
        <div
          className="absolute left-0 top-full mt-1 rounded-lg shadow-lg z-50 overflow-y-auto"
          style={{
            minWidth: '100%',
            maxHeight: 180,
            background: 'rgb(var(--surface))',
            border: '1px solid rgb(var(--border))',
          }}
        >
          {roleUsers.map((u) => (
            <label
              key={u.id}
              className="flex items-center gap-2.5 px-3 py-2 text-sm cursor-pointer select-none hover:bg-[rgb(var(--surface-hover,var(--surface-raised,var(--surface))))]"
            >
              <input
                type="checkbox"
                checked={range.approverUserIds.includes(u.id)}
                onChange={(e) => {
                  const next = e.target.checked
                    ? [...range.approverUserIds, u.id]
                    : range.approverUserIds.filter((id) => id !== u.id);
                  onUsersChange(next);
                }}
                style={{ accentColor: 'rgb(var(--pri))' }}
              />
              {u.name}
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
   DRAWER FORM
══════════════════════════════════════════════════════════════════════════════ */

function ApprovalRuleDrawer({ open, editingRule, roles, branches, users, onClose, onSaved }) {
  const [form, setForm] = useState(() =>
    editingRule ? ruleToForm(editingRule) : { ...EMPTY_FORM, ranges: [newRange()] }
  );
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setForm(editingRule ? ruleToForm(editingRule) : { ...EMPTY_FORM, ranges: [newRange()] });
    }
  }, [open, editingRule]);

  const setField = (key, val) => setForm((p) => ({ ...p, [key]: val }));
  const addRange = () => setForm((p) => ({ ...p, ranges: [...p.ranges, newRange()] }));
  const removeRange = (idx) =>
    setForm((p) => ({ ...p, ranges: p.ranges.filter((_, i) => i !== idx) }));
  const updateRange = (idx, key, val) =>
    setForm((p) => ({
      ...p,
      ranges: p.ranges.map((r, i) => (i === idx ? { ...r, [key]: val } : r)),
    }));

  const handleSave = async () => {
    if (!form.name.trim()) { notify.error('Workflow name is required.'); return; }
    if (!form.docType)      { notify.error('Module is required.'); return; }

    const activeRanges = form.ranges.filter((r) => r.approverRoleId);
    if (activeRanges.length === 0) {
      notify.error('At least one range needs an approver role.');
      return;
    }

    setSaving(true);
    try {
      for (let i = 0; i < form.ranges.length; i++) {
        const r = form.ranges[i];
        if (!r.approverRoleId) continue;

        const payload = {
          name:           form.name.trim(),
          docType:        form.docType,
          approverRoleId: r.approverRoleId,
          minAmount:      r.fromAmount ? Number(r.fromAmount) : 0,
          maxAmount:      r.toAmount   ? Number(r.toAmount)   : null,
          isActive:       true,
        };

        if (editingRule && i === 0) {
          await updateApprovalRule(editingRule.id, payload);
        } else {
          await createApprovalRule(payload);
        }
      }
      notify.success(editingRule ? 'Rule updated.' : 'Workflow created.');
      onSaved();
    } catch (e) {
      notify.error(String(e?.message || e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Drawer
      open={open}
      onClose={onClose}
      widthClass="w-[820px]"
      title={editingRule ? 'Edit Approval Rule' : 'New Approval Rule'}
      actions={
        <button
          type="button"
          className="ui-btn ui-btn-primary"
          disabled={saving}
          onClick={handleSave}
        >
          {saving && <Spinner />}
          {saving ? 'Saving…' : 'Save rule'}
        </button>
      }
    >
      <div className="space-y-6">

        {/* ── Section 1: Basic Details ── */}
        <section>
          <div
            className="flex items-center gap-2.5 pb-3 mb-4"
            style={{ borderBottom: '1px solid rgb(var(--border))' }}
          >
            <span
              className="w-5 h-5 rounded-full flex items-center justify-center text-xs font-semibold shrink-0"
              style={{ background: 'rgb(var(--pri))', color: 'rgb(var(--pri-fg))' }}
            >1</span>
            <span className="font-semibold text-sm">Basic Details</span>
          </div>

          <div className="grid grid-cols-3 gap-4">
            {/* Name spans full width */}
            <div className="col-span-3">
              <label className="ui-label" htmlFor="wf-name">
                Workflow Name <span style={{ color: 'rgb(var(--neg))' }}>*</span>
              </label>
              <input
                id="wf-name"
                className="ui-input w-full"
                placeholder="e.g. Purchase Bill Approval"
                value={form.name}
                onChange={(e) => setField('name', e.target.value)}
              />
            </div>

            <div className="col-span-2">
              <label className="ui-label" htmlFor="wf-module">
                Module <span style={{ color: 'rgb(var(--neg))' }}>*</span>
              </label>
              <select
                id="wf-module"
                className="ui-select w-full"
                value={form.docType}
                disabled={Boolean(editingRule)}
                onChange={(e) => setField('docType', e.target.value)}
              >
                <option value="">Select module…</option>
                {MODULES.map((m) => (
                  <option key={m.docType} value={m.docType}>{m.label}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="ui-label" htmlFor="wf-branch">Applicable Location</label>
              <select
                id="wf-branch"
                className="ui-select w-full"
                value={form.branchId}
                onChange={(e) => setField('branchId', e.target.value)}
              >
                <option value="all">All Locations</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>{b.branchName || b.name}</option>
                ))}
              </select>
            </div>
          </div>
        </section>

        {/* ── Section 2: Approval Limits & Approvers ── */}
        <section>
          <div
            className="flex items-center justify-between gap-3 pb-3 mb-3"
            style={{ borderBottom: '1px solid rgb(var(--border))' }}
          >
            <div className="flex items-center gap-2.5">
              <span
                className="w-5 h-5 rounded-full flex items-center justify-center text-xs font-semibold shrink-0"
                style={{ background: 'rgb(var(--pri))', color: 'rgb(var(--pri-fg))' }}
              >2</span>
              <span className="font-semibold text-sm">Approval Limits &amp; Approvers</span>
            </div>
            <button type="button" className="ui-btn" onClick={addRange}>
              <Plus size={14} /> Add Range
            </button>
          </div>

          {/* Table — no horizontal scroll: col widths sum to ≤760px */}
          <table className="ui-table w-full table-fixed">
            <colgroup>
              <col style={{ width: 76 }} />
              <col style={{ width: 76 }} />
              <col style={{ width: 150 }} />
              <col style={{ width: 88 }} />
              <col />
              <col style={{ width: 80 }} />
            </colgroup>
            <thead>
              <tr>
                <th>From</th>
                <th>To</th>
                <th>Approver Role</th>
                <th>Mode</th>
                <th>Approvers</th>
                <th>Remarks</th>
              </tr>
            </thead>
            <tbody>
              {form.ranges.map((r, idx) => (
                <tr key={r._id} style={{ verticalAlign: 'middle' }}>

                  {/* Amount From */}
                  <td>
                    <input
                      type="number"
                      step="1"
                      className={`ui-input ui-ctl-compact w-full ${cellMoney}`}
                      placeholder="0"
                      value={r.fromAmount}
                      style={{ color: 'rgb(var(--fg))' }}
                      onChange={(e) => updateRange(idx, 'fromAmount', e.target.value)}
                    />
                  </td>

                  {/* Amount To */}
                  <td>
                    <input
                      type="number"
                      step="1"
                      className={`ui-input ui-ctl-compact w-full ${cellMoney}`}
                      placeholder="∞"
                      value={r.toAmount}
                      style={{ color: 'rgb(var(--fg))' }}
                      onChange={(e) => updateRange(idx, 'toAmount', e.target.value)}
                    />
                  </td>

                  {/* Approver Role */}
                  <td>
                    <select
                      className="ui-select ui-ctl-compact w-full cursor-pointer"
                      style={{ color: 'rgb(var(--fg))' }}
                      value={r.approverRoleId}
                      onChange={(e) => updateRange(idx, 'approverRoleId', e.target.value)}
                    >
                      <option value="">Select…</option>
                      {roles.map((role) => (
                        <option key={role.id} value={role.id}>{role.name}</option>
                      ))}
                    </select>
                  </td>

                  {/* Approval Mode */}
                  <td>
                    <select
                      className="ui-select ui-ctl-compact w-full cursor-pointer"
                      style={{ color: 'rgb(var(--fg))' }}
                      value={r.approvalMode}
                      onChange={(e) => updateRange(idx, 'approvalMode', e.target.value)}
                    >
                      {APPROVAL_MODES.map((m) => (
                        <option key={m.value} value={m.value}>{m.label}</option>
                      ))}
                    </select>
                  </td>

                  {/* Approvers (multi-select dropdown) */}
                  <td>
                    <ApproverSelect
                      range={r}
                      users={users}
                      onUsersChange={(val) => updateRange(idx, 'approverUserIds', val)}
                    />
                  </td>

                  {/* Remarks */}
                  <td>
                    <input
                      type="text"
                      className="ui-input ui-ctl-compact w-full"
                      placeholder="Note"
                      value={r.remarks}
                      style={{ color: 'rgb(var(--fg))' }}
                      onChange={(e) => updateRange(idx, 'remarks', e.target.value)}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>
    </Drawer>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
   LIST PAGE
══════════════════════════════════════════════════════════════════════════════ */

function ApprovalRulesList({ rules, loading, roles, canEdit, onCreateNew, onEdit, onDelete }) {
  const roleName = (id) => roles.find((r) => r.id === id)?.name || id || '—';

  return (
    <div className="space-y-6">
      <PageHeader
        entity="settings"
        title="Approval Rules"
        actions={
          <button type="button" className="ui-btn ui-btn-primary" disabled={!canEdit} onClick={onCreateNew}>
            <Plus size={16} /> Create Rule
          </button>
        }
      />

      <div className="ui-card overflow-hidden">
        {loading ? (
          <TableSkeleton rows={4} cols={5} />
        ) : rules.length === 0 ? (
          <div className="py-16">
            <EmptyState
              title="No approval rules"
              description="Create a rule to require a second sign-off before a transaction is posted."
              action={
                <button type="button" className="ui-btn ui-btn-primary" disabled={!canEdit} onClick={onCreateNew}>
                  <Plus size={16} /> Create Rule
                </button>
              }
            />
          </div>
        ) : (
          <div className="ui-table-scroll">
            <table className="ui-table ui-table-sticky">
              <thead>
                <tr>
                  <th>Rule</th>
                  <th>Module</th>
                  <th>Approver Role</th>
                  <th className="text-end">Min Amount</th>
                  <th className="text-end">Max Amount</th>
                  <th>Status</th>
                  <th className="ui-action-col"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {rules.map((rule) => (
                  <tr key={rule.id}>
                    <td className="font-medium">{rule.name}</td>
                    <td>{labelForDocType(rule.docType)}</td>
                    <td>{roleName(rule.approverRoleId)}</td>
                    <td className="text-end ui-money">{fmtAmt(rule.minAmount)}</td>
                    <td className="text-end ui-money">{fmtAmt(rule.maxAmount)}</td>
                    <td>
                      <StatusPill status={rule.isActive !== false ? 'Active' : 'Inactive'} />
                    </td>
                    <td className="ui-action-col">
                      <div className="flex justify-center gap-1">
                        <button
                          type="button"
                          className="ui-icon-btn"
                          aria-label={`Edit ${rule.name}`}
                          disabled={!canEdit}
                          onClick={() => onEdit(rule)}
                        >
                          <Pencil size={14} />
                        </button>
                        <button
                          type="button"
                          className="ui-icon-btn"
                          aria-label={`Delete ${rule.name}`}
                          disabled={!canEdit}
                          onClick={() => onDelete(rule)}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
   ROOT
══════════════════════════════════════════════════════════════════════════════ */

export default function ApprovalConfig({ canEdit = true }) {
  const [drawerOpen,  setDrawerOpen]  = useState(false);
  const [editingRule, setEditingRule] = useState(null);

  const [rules,    setRules]    = useState([]);
  const [policy,   setPolicy]   = useState({ allowSelfApproval: false, requireApprovalRemarks: false });
  const [roles,    setRoles]    = useState([]);
  const [branches, setBranches] = useState([]);
  const [users,    setUsers]    = useState([]);
  const [loading,  setLoading]  = useState(true);
  const [savingPolicy, setSavingPolicy] = useState(false);

  const orgId = String(localStorage.getItem('activeOrgId') || '');

  useEffect(() => {
    let live = true;
    Promise.all([
      getApprovalRules(),
      getApprovalSettings(),
      listRoles(orgId),
      listBranches(orgId),
      listUsers(orgId),
    ])
      .then(([rulesData, settingsData, rolesData, branchesData, usersData]) => {
        if (!live) return;
        setRules(rulesData?.rules || []);
        setPolicy(settingsData?.policy || { allowSelfApproval: false, requireApprovalRemarks: false });
        setRoles(rolesData?.roles || []);
        setBranches(branchesData?.branches || []);
        setUsers(usersData?.members || usersData?.users || []);
      })
      .catch((e) => notify.error(String(e?.message || e)))
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [orgId]);

  const openEdit = (rule = null) => {
    if (!canEdit) return;
    setEditingRule(rule);
    setDrawerOpen(true);
  };

  const handleDelete = async (rule) => {
    if (!canEdit) return;
    const ok = await confirmDialog({
      title:        'Delete approval rule?',
      message:      `"${rule.name}" will be removed. This cannot be undone.`,
      confirmLabel: 'Delete rule',
    });
    if (!ok) return;
    try {
      await deleteApprovalRule(rule.id);
      setRules((prev) => prev.filter((r) => r.id !== rule.id));
      notify.success('Rule deleted.');
    } catch (e) {
      notify.error(String(e?.message || e));
    }
  };

  const handleSaved = () => {
    setDrawerOpen(false);
    getApprovalRules()
      .then((data) => setRules(data?.rules || []))
      .catch(() => {});
  };

  const handleSavePolicy = async () => {
    if (!canEdit) return;
    setSavingPolicy(true);
    try {
      await saveApprovalSettings(policy);
      notify.success('Policy saved.');
    } catch (e) {
      notify.error(String(e?.message || e));
    } finally {
      setSavingPolicy(false);
    }
  };

  return (
    <>
      <div className="space-y-6">
        <ApprovalRulesList
          rules={rules}
          loading={loading}
          roles={roles}
          canEdit={canEdit}
          onCreateNew={() => openEdit()}
          onEdit={openEdit}
          onDelete={handleDelete}
        />

        {/* Policy card */}
        <div className="ui-card p-5 space-y-4" style={{ maxWidth: 480 }}>
          <div className="text-sm font-semibold">Approval Policy</div>

          <label className="flex items-start gap-3 text-sm cursor-pointer">
            <input
              type="checkbox"
              className="mt-0.5 shrink-0"
              disabled={!canEdit}
              checked={policy.allowSelfApproval}
              onChange={(e) =>
                setPolicy((p) => ({ ...p, allowSelfApproval: e.target.checked }))
              }
            />
            <span>
              <span className="font-medium block">Allow self-approval</span>
              <span className="text-xs" style={{ color: 'rgb(var(--muted))' }}>
                The company owner and assigned approvers can approve their own requests. Each level still requires a decision.
              </span>
            </span>
          </label>

          <label className="flex items-start gap-3 text-sm cursor-pointer">
            <input
              type="checkbox"
              className="mt-0.5 shrink-0"
              disabled={!canEdit}
              checked={policy.requireApprovalRemarks}
              onChange={(e) =>
                setPolicy((p) => ({ ...p, requireApprovalRemarks: e.target.checked }))
              }
            />
            <span>
              <span className="font-medium block">Require remarks on approval</span>
              <span className="text-xs" style={{ color: 'rgb(var(--muted))' }}>
                Approvers must leave a note when approving or rejecting.
              </span>
            </span>
          </label>

          <div className="flex justify-end pt-1">
            <button
              type="button"
              className="ui-btn ui-btn-primary"
              disabled={!canEdit || savingPolicy}
              onClick={handleSavePolicy}
            >
              {savingPolicy && <Spinner />}
              {savingPolicy ? 'Saving…' : 'Save policy'}
            </button>
          </div>
        </div>
      </div>

      <ApprovalRuleDrawer
        open={canEdit && drawerOpen}
        editingRule={editingRule}
        roles={roles}
        branches={branches}
        users={users}
        onClose={() => setDrawerOpen(false)}
        onSaved={handleSaved}
      />
    </>
  );
}
