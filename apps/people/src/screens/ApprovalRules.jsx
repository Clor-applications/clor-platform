import { errorWords, enumWords } from '@ui/utils/errorWords';
import React, { useState } from 'react';
import { Plus } from '@ui/components/ui/lineIcons';
import { EmptyState, PageHeader, Button } from '@ui/components/ui/Primitives';
import DataTable from '@ui/components/ui/DataTable';
import Drawer from '@ui/components/ui/Drawer';
import ErrorState from '@ui/components/ui/ErrorState';
import PopupSelect from '@ui/components/pickers/PopupSelect';
import useRequest from '@ui/components/ui/useRequest';
import { formatDate } from '@ui/components/ui/DatePicker';
import { can } from '@ui/permissions/can';
import { usePermissions } from '@ui/permissions/usePermissions';
import { confirmDialog, notify } from '@ui/components/ui/notify';
import { apiFetch } from '@platform/http';
import { orgId } from '@platform/context';
import { listRules, retireRule, saveRule } from '../api/approvals';
import { orgUsers } from '../api/desk';
import { listAllEmployees, structure } from '../workforce/api';
import { listLeaveTypes } from '@ui/timeOff/api';

/**
 * Approval rules (APR-01, APR-02, APR-03): who decides what, in which
 * order, by when. One rule per kind of request; saving writes a new version
 * and the old ones stay readable, so a request shows the rule as it was.
 * A condition names a real department, designation or person, never an id.
 */

const TYPE_WORDS = {
  PROFILE_CHANGE: ['Personal detail changes', 'A person changes their own details from the app, or HR changes them for them.'],
  JOB_CHANGE: ['Job changes', 'Department, designation, manager, work site, grade, type: a transfer or a promotion.'],
  LEAVING: ['Resignations and leaving', 'A resignation from the app, or a leaving HR records with a last day ahead.'],
  LEAVING_WITHDRAW: ['Taking back a resignation', 'Someone on notice asks from the app to stay after all. Approved: they are working here again and the leaving plan closes.'],
  PROBATION: ['Probation decisions', 'Confirm, extend or end after probation.'],
  POLICY_PUBLISH: ['Publishing a policy', 'A new policy version going live.'],
  DOCUMENT_REQUEST: ['Document copies', 'A person asks for a copy of a document on their file, from the employee app. Approved: a task for HR to share it.'],
  LETTER_REQUEST: ['Letter requests', 'A person asks for a letter from the employee app. Approved: the letter goes onto their documents.'],
  EXPENSE_CLAIM: ['Expense claims', 'Bills a person spent for work, sent together from the employee app.'],
  EMPLOYEE_ADVANCE: ['Advances', 'Money asked before a trip or a purchase.'],
  SALARY_ADVANCE: ['Salary advances', 'An advance on pay, repaid from salary as a Payroll loan.'],
  LEAVE: ['Leave', 'Leave of every type set to “The approval rule” in Leave policy. A short request may still be approved on its own first.'],
  SHIFT_SWAP: ['Shift swaps', 'Two people swap shifts for a few days, once the colleague has accepted.'],
};
/* Request types HR set up (Settings → Request types), FORM:<id>, named by their form when the rules load. */
const FORM_NAMES = new Map();
const APPROVERS = [['MANAGER', 'Their manager'], ['MANAGER_OF_MANAGER', 'Their manager’s manager'], ['HR', 'HR (anyone who may edit people)'], ['USER', 'A named person'], ['ROLE', 'Anyone holding a role']];
/* What a step can depend on; a field with a list says which list its value comes from. */
const FIELDS = [
  ['departmentId', 'Department', 'departments'], ['jobPositionId', 'Designation', 'job-positions'], ['reportingManagerId', 'Manager', 'people'],
  ['establishmentId', 'Work site', 'establishments'], ['gradeId', 'Grade', 'grades'], ['employeeTypeId', 'Employment type', 'employee-types'],
  ['phone', 'Phone', null], ['addressLine', 'Address', null], ['dateOfBirth', 'Date of birth', null],
];
const OPS = [['changed', 'changes'], ['eq', 'becomes'], ['ne', 'is not']];
/*
 * Leave is not a change to a record: its steps depend on how long it is and
 * which type it is. The HR step is whoever approves leave for the whole
 * company; a named person or role decides from Approvals even without the
 * leave screens.
 */
const LEAVE_FIELDS = [['days', 'Days asked for', null], ['leaveTypeId', 'Leave type', 'leaveTypes']];
const LEAVE_OPS = { days: [['gt', 'more than'], ['lt', 'fewer than']], leaveTypeId: [['eq', 'is'], ['ne', 'is not']] };
/* Money asked from the employee app: a step can depend on the amount (e.g. HR only above ₹5,000). */
const MONEY_RULES = ['EXPENSE_CLAIM', 'EMPLOYEE_ADVANCE', 'SALARY_ADVANCE'];
const MONEY_FIELDS = [['monthTotal', 'Sent this month, this one included', null], ['amount', 'Amount asked', null]];
const MONEY_OPS = [['gt', 'more than'], ['lt', 'less than']];
/* Money rules compare amounts, so each field takes the same two. */
const LEAVE_APPROVERS = [['MANAGER', 'Their manager'], ['MANAGER_OF_MANAGER', 'Their manager’s manager'], ['HR', 'HR (anyone who approves leave for the whole company)'], ['USER', 'A named person'], ['ROLE', 'Anyone holding a role']];
const blankStep = (order) => ({ order, approver: { kind: 'MANAGER' }, condition: null, dueDays: 3, overdue: { action: 'REMIND' } });
const typeName = (t) => TYPE_WORDS[t]?.[0] || FORM_NAMES.get(t) || t;
/* Neither a request type HR set up nor a swap changes a record: their steps have no field to depend on. */
/* The kinds whose request carries record fields a step can depend on. */
const RECORD_CHANGES = ['JOB_CHANGE', 'PROFILE_CHANGE'];

const approverWords = (a, users, roles) => {
  if (!a) return '—';
  if (a.kind === 'USER') return users.find((u) => u.id === a.id)?.fullName || 'a named person';
  if (a.kind === 'ROLE') return `role ${roles.find((r) => r.id === a.id)?.name || ''}`.trim();
  return APPROVERS.find(([k]) => k === a.kind)?.[1] || MORE_APPROVERS[a.kind] || 'someone';
};
/* Who decides in a version 2 rule (SPEC 5.3), named when this screen shows one it cannot edit. */
const MORE_APPROVERS = { DEPARTMENT_HEAD: 'Their department head', PAYROLL: 'Payroll', OWNER: 'The owner', COLLEAGUE_MANAGER: 'The colleague’s manager' };
const dueWords = (due) => (due?.hours ? `${due.hours} ${due.hours === 1 ? 'hour' : 'hours'}` : `${due?.workingDays || 2} working ${due?.workingDays === 1 ? 'day' : 'days'}`);
/* What a version 2 condition reads, in words: the person's own record, or what the request carries. */
const FIELD_WORDS = { departmentId: 'their department', branchId: 'their branch', establishmentId: 'their work site', employeeTypeId: 'their employment type', gradeId: 'their grade', amount: 'the amount', monthTotal: 'the month’s total', days: 'the days asked for', leaveTypeId: 'the leave type' };
const OP_WORDS = { eq: 'is', ne: 'is not', in: 'is one of', gt: 'is more than', gte: 'is at least', lt: 'is less than', lte: 'is at most', changed: 'changes' };
const MONEY_FIELDS_SET = new Set(['amount', 'monthTotal']);
/* `names` maps an id to its name (departments, grades, ...), when the screen has the lists. */
const conditionWords = (c, names) => {
  const field = c.from === 'request' && c.field !== 'days' && c.field !== 'amount' && c.field !== 'monthTotal' && c.field !== 'leaveTypeId' ? `the new ${String(FIELD_WORDS[c.field] || enumWords(c.field)).replace(/^their /, '')}` : FIELD_WORDS[c.field] || enumWords(c.field);
  if (c.op === 'changed') return `${field} changes`;
  const one = (v) => (MONEY_FIELDS_SET.has(c.field) ? `₹${Number(v).toLocaleString('en-IN')}` : names?.get(String(v)) || (FIELD_WORDS[c.field] ? 'the one chosen' : String(v)));
  const values = Array.isArray(c.value) ? c.value.map(one).join(', ') : one(c.value);
  return `${field} ${OP_WORDS[c.op] || enumWords(c.op)} ${values}`;
};
const andWords = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}` : xs[0] || '');
/* One step of a version 2 rule in words: who decides, any one or all of them, when, by when, if late, who may step in, and their own requests. */
const specLine = (s, users, roles, names) => {
  const who = (s.approvers || []).map((a) => approverWords(a, users, roles));
  const how = who.length > 1 ? (s.mode === 'ALL' ? ', all of them' : ', any one of them') : '';
  const when = s.when?.length ? `, only when ${andWords(s.when.map((c) => conditionWords(c, names)))}` : '';
  const late = s.overdue?.action === 'AUTO_APPROVE' ? ` If late, approved on its own ${s.overdue.afterHours || 24} hours after the reminder.` : s.overdue?.action === 'HAND_ON' ? ` If late, handed on to ${approverWords(s.overdue.to, users, roles).toLowerCase()}.` : '';
  const stepIn = s.stepIn ? ` ${s.stepIn === 'HR' ? 'HR' : 'The owner'} can step in.` : '';
  const own = s.ifRequester === 'NEXT_UP' ? ' If it is their own, it goes to their manager, then HR, then the owner.' : '';
  return `${andWords(who) || 'Someone'}${how}${when}. Due in ${dueWords(s.due)}.${late}${stepIn}${own}`;
};
/* The rest of a rule that is not its steps: when it is approved with nobody asked. */
const autoWords = (rule, names) => (rule.autoApprove || []).map((a) => `Approved on its own when ${andWords(a.when.map((c) => conditionWords(c, names)))}.`);
/* A short line for the list: the steps, then anything else the rule does, said plainly. */
const ruleLine = (rule, variants, users, roles) => {
  const steps = rule.editableHere === false
    ? (rule.spec || []).map((s) => `${andWords((s.approvers || []).map((a) => approverWords(a, users, roles)))}${(s.approvers || []).length > 1 ? (s.mode === 'ALL' ? ', all' : ', any one') : ''} (${s.due?.hours ? `${s.due.hours} h` : `${s.due?.workingDays || 2} d`})`).join(' → ')
    : (rule.steps || []).map((s) => `${approverWords(s.approver, users, roles)} (${s.dueDays} ${s.dueDays === 1 ? 'day' : 'days'})`).join(' → ');
  const extra = [
    (rule.autoApprove || []).length ? 'approves some on its own' : null,
    (rule.spec || []).some((s) => s.overdue?.action === 'AUTO_APPROVE') ? 'approves on its own when late' : null,
    (rule.spec || []).some((s) => s.stepIn) ? 'others can step in' : null,
    (rule.spec || []).some((s) => s.ifRequester === 'NEXT_UP') ? 'own requests go up' : null,
    variants.length ? `${variants.length} ${variants.length === 1 ? 'variant' : 'variants'}: ${variants.map((v) => v.name).join(', ')}` : null,
  ].filter(Boolean);
  return extra.length ? `${steps}; ${extra.join('; ')}` : steps;
};

export default function ApprovalRules() {
  const permissions = usePermissions();
  const mayEdit = can(permissions, 'PEOPLE::Approvals::EDIT');
  const mayRetire = can(permissions, 'PEOPLE::Approvals::DELETE');
  const req = useRequest(() => Promise.all([
    listRules(),
    orgUsers(),
    apiFetch(`/orgs/${encodeURIComponent(orgId())}/roles`, { skipWarehouseHeader: true }).then((r) => r?.roles || []).catch(() => []),
  ]), []);
  const [data, users, roles] = req.data || [null, [], []];
  FORM_NAMES.clear();
  for (const f of data?.forms || []) FORM_NAMES.set(f.requestType, f.name);
  const kinds = [...(data?.requestTypes || []), ...(data?.forms || []).filter((f) => f.active).map((f) => f.requestType)];
  const [editing, setEditing] = useState(null);
  /* The type's main rule (a variant for a branch or department is set up elsewhere until the rules builder, SPEC 8.2). */
  const active = (type) => data?.rules.find((r) => r.requestType === type && r.active && !r.variantKey) || null;
  const versions = (type) => (data?.rules || []).filter((r) => r.requestType === type && !r.variantKey);
  /* A branch's or department's own rule for the type (set up through the API until the rules builder). A standard rule CLOR keeps for a chain (`preset:`, workflow engine 2c) is not one. */
  const variantsOf = (type) => (data?.rules || []).filter((r) => r.requestType === type && r.active && r.variantKey && !r.variantKey.startsWith('preset:'));
  const open = (t) => {
    const rule = active(t);
    /* `steps` is the rule in the shape this screen edits; `editableHere` is false when the rule says more than that shape can (several people in a step, all of them, hours). */
    setEditing({ requestType: t, name: rule?.name || `${typeName(t)} rule`, readOnly: rule?.editableHere === false, spec: rule?.spec || null, autoApprove: rule?.autoApprove || [], variants: variantsOf(t), steps: rule ? (rule.steps || []).map((s, i) => ({ ...blankStep(i + 1), ...s, order: i + 1 })) : [blankStep(1)] });
  };
  const retire = async (type) => {
    if (!mayRetire) return;
    const message = MONEY_RULES.includes(type)
      ? 'Nobody can send one from the employee app until a rule is set again; those already waiting keep their steps.'
      : type === 'LEAVE'
      ? 'New leave of a type set to “The approval rule” then goes to HR; leave already waiting keeps the steps it was asked under. Earlier versions stay readable.'
      : 'Requests of this kind then apply at once with no approval; earlier versions stay readable.';
    if (!(await confirmDialog({ title: `Switch off the rule for ${typeName(type).toLowerCase()}?`, message, confirmLabel: 'Switch off' }))) return;
    try {
      await retireRule(type);
      notify.success('Switched off.');
      req.reload();
    } catch (e) {
      notify.error(errorWords(e, 'make the change'));
    }
  };
  const steps = (rule) => ruleLine(rule, variantsOf(rule.requestType), users, roles);
  const columns = [
    { key: 'type', label: 'Kind of request', always: true, render: (t) => <span className="min-w-0"><span className="block">{typeName(t)}</span><span className="block ui-caption">{TYPE_WORDS[t]?.[1] || (FORM_NAMES.has(t) ? 'A request type from Settings → Request types.' : '')}</span></span> },
    { key: 'steps', label: 'Who decides', render: (t) => { const rule = active(t); return rule ? steps(rule) : <span className="ui-muted">{t === 'LEAVE' ? 'Not set: Leave policy decides' : MONEY_RULES.includes(t) ? (versions(t).length ? 'Off: cannot be asked' : 'Not set: the default applies when first asked') : 'Nobody: applies at once'}</span>; } },
    { key: 'version', label: 'Version', render: (t) => { const rule = active(t); const all = versions(t); return rule ? <span className="tabular-nums">v{rule.version}</span> : all.length ? <span className="ui-muted tabular-nums">Off (v{all[0].version} last)</span> : '—'; } },
  ];
  const rowActions = (t) => [
    { key: 'edit', label: !mayEdit ? 'View rule' : active(t) ? 'Edit' : 'Set up', onSelect: () => open(t) },
    active(t) && mayRetire ? { key: 'off', label: 'Switch off', onSelect: () => retire(t) } : null,
  ];
  return (
    <div className="space-y-6">
      <PageHeader title="Approval rules" />
      {req.error && !req.data ? <ErrorState error={req.error} onRetry={req.reload} /> : (
        <DataTable label="Approval rules" columns={columns} rows={kinds} rowKey={(t) => t} loading={req.loading} refreshing={req.refreshing}
          total={kinds.length} pageSize={Math.max(25, kinds.length)} noun="kinds of request"
          onRowClick={open} rowActions={rowActions}
          card={(t) => { const rule = active(t); return <span className="min-w-0 flex-1"><span className="block truncate">{typeName(t)}</span><span className="block truncate ui-caption">{rule ? steps(rule) : 'Applies at once'}</span></span>; }}
          empty={<EmptyState title="No kinds of request yet" description="They come with People. Reload the page; if this stays empty, write to support@clor.in." />} />
      )}
      {editing ? <RuleDrawer rule={{ ...editing, readOnly: !mayEdit || editing.readOnly, permissionReadOnly: !mayEdit }} users={users} roles={roles} versions={versions(editing.requestType)} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); req.reload(); }} /> : null}
    </div>
  );
}

function RuleDrawer({ rule, users, roles, versions, onClose, onSaved }) {
  const [form, setForm] = useState(rule);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const dirty = JSON.stringify(form) !== JSON.stringify(rule);
  /* The values a condition can name: the company's own lists. */
  const leave = form.requestType === 'LEAVE';
  const money = MONEY_RULES.includes(form.requestType);
  /* A condition reads only what the request carries (the server refuses the rest): a job or profile change's fields, money's amounts, leave's days and type. */
  const fields = leave ? LEAVE_FIELDS : money ? MONEY_FIELDS : RECORD_CHANGES.includes(form.requestType) ? FIELDS : [];
  const lists = useRequest(async () => {
    if (money) return {};
    if (leave) return { leaveTypes: ((await listLeaveTypes().catch(() => [])) || []).filter((t) => t.isActive).map((t) => ({ value: t.id, label: t.name })) };
    const kinds = ['departments', 'job-positions', 'establishments', 'grades', 'employee-types'];
    const rows = await Promise.all(kinds.map((k) => structure(k).catch(() => [])));
    const people = await listAllEmployees({ status: 'CURRENT', sort: 'name' }).then((r) => r?.employees || []).catch(() => []);
    return { ...Object.fromEntries(kinds.map((k, i) => [k, rows[i].map((x) => ({ value: x.id, label: x.name }))])), people: people.map((p) => ({ value: p.id, label: p.code ? `${p.name} (${p.code})` : p.name })) };
  }, [leave, money]);
  /* Names for the ids a condition names (departments, grades, work sites, people, leave types), from the lists loaded above. */
  const names = new Map(Object.values(lists.data || {}).flat().map((o) => [o.value, o.label]));
  const setStep = (i, patch) => setForm((f) => ({ ...f, steps: f.steps.map((s, j) => (j === i ? { ...s, ...patch } : s)) }));
  const save = async () => {
    if (rule.readOnly || saving) return;
    if (!form.name.trim()) { setError({ message: 'Give the rule a name.' }); return; }
    const badDeadline = form.steps.findIndex((s) => !Number.isInteger(Number(s.dueDays)) || Number(s.dueDays) < 1);
    if (badDeadline >= 0) { setError({ message: `Step ${badDeadline + 1}: enter at least one working day.` }); return; }
    const bad = form.steps.findIndex((s) => (s.approver.kind === 'USER' || s.approver.kind === 'ROLE') && !s.approver.id);
    if (bad >= 0) { setError({ message: `Step ${bad + 1}: choose the ${form.steps[bad].approver.kind === 'USER' ? 'person' : 'role'}.` }); return; }
    const noValue = form.steps.findIndex((s) => s.condition?.field && s.condition.op !== 'changed' && !String(s.condition.value ?? '').trim());
    if (noValue >= 0) { setError({ message: money ? `Step ${noValue + 1}: say the amount.` : leave ? `Step ${noValue + 1}: say how many days, or which type.` : `Step ${noValue + 1}: choose what it becomes.` }); return; }
    setSaving(true);
    setError(null);
    try {
      const r = await saveRule({ requestType: form.requestType, name: form.name.trim(), steps: form.steps.map((s, i) => ({ ...s, order: i + 1, dueDays: Number(s.dueDays), condition: s.condition?.field ? s.condition : null })) });
      notify.success(`${r.rule.name} saved as version ${r.rule.version}.`);
      onSaved();
    } catch (err) { setError(err); } finally { setSaving(false); }
  };
  const approverPicker = (value, onChange, label) => (
    <>
      <div><PopupSelect showValueSubtext={false} label={label} value={value?.kind || 'MANAGER'} onChange={(v) => onChange({ kind: v || 'MANAGER' })} options={(leave ? LEAVE_APPROVERS : APPROVERS).map(([k, l]) => ({ value: k, label: l }))} /></div>
      {value?.kind === 'USER' ? <div><PopupSelect showValueSubtext={false} label="Person" value={value.id || ''} placeholder="Choose…" alwaysSearch onChange={(v) => onChange({ kind: 'USER', id: v || '' })} options={users.map((u) => ({ value: u.id, label: u.fullName || u.email }))} /></div> : null}
      {value?.kind === 'ROLE' ? <div><PopupSelect showValueSubtext={false} label="Role" value={value.id || ''} placeholder="Choose…" onChange={(v) => onChange({ kind: 'ROLE', id: v || '' })} options={roles.map((r) => ({ value: r.id, label: r.name }))} /></div> : null}
    </>
  );
  return (
    <Drawer open onClose={onClose} title={`${typeName(form.requestType)}: who decides`} widthClass="w-[min(44rem,96vw)] ui-drawer-sheet" dirty={dirty}
      footer={<><button type="button" className="ui-btn ui-btn-secondary" onClick={onClose}>{rule.readOnly ? 'Close' : 'Cancel'}</button>{rule.readOnly ? null : <Button variant="primary" loading={saving} disabled={!dirty} onClick={save}>Save as new version</Button>}</>}>
      <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); if (!rule.readOnly) save(); }}>
        {rule.readOnly ? <p className="ui-caption" role="note">{rule.permissionReadOnly ? 'You have view-only access to approval rules.' : 'This rule is managed in the workflow editor.'}</p> : null}
        {error ? <ErrorState error={error?.status ? error : null} compact title={error?.status ? undefined : error.message} body={error?.status && error.status < 500 ? error.message : undefined} /> : null}
        <label className="block"><span className="ui-label">Rule name *</span><input className="ui-input w-full" maxLength={120} readOnly={rule.readOnly} value={form.name} onChange={(e) => { if (!rule.readOnly) setForm({ ...form, name: e.target.value }); }} /></label>
        {rule.readOnly ? (
          <ol className="divide-y border-t" aria-label="Steps">
            {rule.spec?.length ? rule.spec.map((s) => <li key={s.order} className="py-3"><span>Step {s.order}: </span>{specLine(s, users, roles, names)}</li>) : rule.steps.map((s) => <li key={s.order} className="py-3">Step {s.order}: {approverWords(s.approver, users, roles)} · Due in {s.dueDays} working {s.dueDays === 1 ? 'day' : 'days'}</li>)}
            {autoWords(rule, names).map((w, i) => <li key={i} className="py-3">{w}</li>)}
          </ol>
        ) : <>
        <ol className="divide-y border-t" aria-label="Steps">
          {form.steps.map((s, i) => {
            const field = fields.find(([k]) => k === s.condition?.field);
            const ops = leave ? LEAVE_OPS[field?.[0]] || [] : money ? MONEY_OPS : field?.[2] ? OPS : OPS.slice(0, 1);
            const firstOp = (k) => (leave ? LEAVE_OPS[k][0][0] : money ? 'gt' : 'changed');
            return (
              <li key={i} className="py-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="ui-t-sec">Step {i + 1}</h3>
                  {form.steps.length > 1 ? <button type="button" className="ui-btn ui-btn-ghost ui-btn-sm" onClick={() => setForm((f) => ({ ...f, steps: f.steps.filter((_, j) => j !== i) }))}>Remove</button> : null}
                </div>
                <div className="ui-form-grid">
                  {approverPicker(s.approver, (a) => setStep(i, { approver: a }), 'Decides')}
                  <label className="block"><span className="ui-label">Within (working days)</span><input className="ui-input w-full tabular-nums" inputMode="numeric" value={s.dueDays} onChange={(e) => setStep(i, { dueDays: e.target.value.replace(/\D/g, '').slice(0, 2) })} /></label>
                </div>
                <div className="ui-form-grid">
                  {fields.length ? <div><PopupSelect showValueSubtext={false} label="Only when" value={s.condition?.field || ''} placeholder="Always" onChange={(v) => setStep(i, { condition: v ? { field: v, op: firstOp(v), value: null } : null })} options={[{ value: '', label: 'Always' }, ...fields.map(([k, l]) => ({ value: k, label: leave || money ? l : `${l} changes` }))]} /></div> : null}
                  {field ? <div><PopupSelect showValueSubtext={false} label="How" value={s.condition.op} onChange={(v) => setStep(i, { condition: { ...s.condition, op: v || ops[0][0], value: v === 'changed' ? null : s.condition.value } })} options={ops.map(([k, l]) => ({ value: k, label: `${field[1]} ${l}` }))} /></div> : null}
                  {field && !field[2] && (leave || money) ? <label className="block"><span className="ui-label">{money ? 'Amount' : 'Days'}</span><input className="ui-input w-full tabular-nums" inputMode="decimal" value={s.condition.value ?? ''} onChange={(e) => setStep(i, { condition: { ...s.condition, value: e.target.value.replace(/[^\d.]/g, '').slice(0, money ? 9 : 5) } })} /></label> : null}
                  {field?.[2] && s.condition.op !== 'changed' ? <div className="sm:col-span-2"><PopupSelect showValueSubtext={false} label={leave ? (s.condition.op === 'eq' ? 'Type' : 'Not this type') : s.condition.op === 'eq' ? 'Becomes' : 'Is not'} value={s.condition.value || ''} placeholder={lists.data ? 'Choose…' : 'Loading…'} alwaysSearch onChange={(v) => setStep(i, { condition: { ...s.condition, value: v || null } })} options={lists.data?.[field[2]] || []} /></div> : null}
                </div>
                <div className="ui-form-grid">
                  <div><PopupSelect showValueSubtext={false} label="If overdue" value={s.overdue?.action || 'REMIND'} onChange={(v) => setStep(i, { overdue: { action: v || 'REMIND', to: v === 'HAND_ON' ? s.overdue?.to || { kind: 'HR' } : undefined } })} options={[{ value: 'REMIND', label: 'Remind them' }, { value: 'HAND_ON', label: 'Hand it on' }]} /></div>
                  {s.overdue?.action === 'HAND_ON' ? approverPicker(s.overdue.to, (a) => setStep(i, { overdue: { action: 'HAND_ON', to: a } }), 'Hand on to') : null}
                </div>
              </li>
            );
          })}
        </ol>
        {form.steps.length < 8 ? <button type="button" className="ui-btn ui-btn-secondary" onClick={() => setForm((f) => ({ ...f, steps: [...f.steps, blankStep(f.steps.length + 1)] }))}><Plus size={16} aria-hidden="true" /> Add a step</button> : null}
        </>}
        {rule.variants?.length ? (
          <section className="space-y-2">
            <h3 className="ui-t-sec">Variants</h3>
            <ul className="divide-y border-t text-sm">{rule.variants.map((v) => <li key={v.id} className="py-2"><span>{v.name}</span>, when {andWords((v.appliesWhen || []).map((c) => conditionWords(c, names)))}: {(v.spec || []).map((st) => (v.spec.length > 1 ? `Step ${st.order}: ` : '') + specLine(st, users, roles, names)).join(' ')}</li>)}</ul>
          </section>
        ) : null}
        {versions.length ? (
          <section className="space-y-2">
            <h3 className="ui-t-sec">Versions</h3>
            <ul className="divide-y border-t text-sm">{versions.map((v) => <li key={v.id} className="py-2 flex flex-wrap gap-x-2"><span className="tabular-nums">v{v.version}</span><span>{v.name}</span>{v.active ? <span className="ui-pill ui-pill-pos">In use</span> : null}<span className="ui-caption ms-auto tabular-nums">{formatDate(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(v.createdAt)))} · {(v.steps || []).length} {(v.steps || []).length === 1 ? 'step' : 'steps'}</span></li>)}</ul>
          </section>
        ) : null}
      </form>
    </Drawer>
  );
}

