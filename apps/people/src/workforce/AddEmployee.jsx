import { useForm, useWatch } from 'react-hook-form';
import { errorWords } from '@ui/utils/errorWords';
import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Camera, Check, ChevronDown } from '@ui/components/ui/lineIcons';

import PhoneInput from '@ui/components/ui/PhoneInput';
import HelpTip from '@ui/components/ui/HelpTip';
import { PageHeader, SkeletonCard, Button } from '@ui/components/ui/Primitives';
import Alert from '@ui/components/ui/Alert';
import ErrorState from '@ui/components/ui/ErrorState';
import DatePicker, { formatDate } from '@ui/components/ui/DatePicker';
import PopupSelect from '@ui/components/pickers/PopupSelect';
import { confirmDialog, notify } from '@ui/components/ui/notify';
import useRequest from '@ui/components/ui/useRequest';
import useUnsavedChanges from '@ui/components/ui/useUnsavedChanges';
import { usePermissions } from '@ui/permissions/usePermissions';
import { Avatar, GENDER_WORDS, shrinkPhoto } from '@ui/personnel/Employees';
import UnderEighteen from '@ui/personnel/UnderEighteen';
import { HOURS_WORDS, datesFor, kindOf, probationEndFor } from '@ui/personnel/employmentKinds';
import { hasApp } from '@platform/context';
import { clearUnsaved } from '@platform/unsaved';

import SuggestInput from '@ui/components/ui/SuggestInput';
import { refreshSuggestions, useEmailSuggestions, useSuggestions } from './suggestions';
import { createEmployee, deleteDraft, getDraft, listContractors, listAllEmployees, listTags, nextEmployeeCode, saveDraft, structure } from './api';
import { createItem, listBranches } from '../organization/api';
import { lastChoices, nextFieldAfter, properName, rememberChoices } from '@ui/picks/round56';
import { can } from './shared';
import { BackLink } from '../components/Core';
import { todayIst } from '@ui/utils/dates';
import { probationHint } from './round59';

/**
 * Workforce → Add employee (People design spec v1 §4.3 EMP-02; Workforce
 * package WF-05, WF-09, WF-11). Four steps: Personal, Employment,
 * Organization, Review. Labels above fields, two columns where fields relate,
 * one on a phone. Continue checks the step and puts the cursor on the first
 * problem; Back keeps everything typed. Enter in a field never creates the
 * employee. Save draft is a real, private, 30-day draft on the server
 * (statutory numbers are never kept in it). Create is sent once, with an
 * idempotency key, and the server checks everything again.
 */
const STEPS = [['personal', 'Personal'], ['employment', 'Employment'], ['organization', 'Organisation'], ['review', 'Review']];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const BLANK = {
  firstName: '', lastName: '', preferredName: '', workEmail: '', workPhone: '', email: '', phone: '', dateOfBirth: '', gender: '', guardianName: '', photoUrl: '',
  emergencyContactName: '', emergencyContactRelation: '', emergencyContactPhone: '',
  code: '', employeeTypeId: '', workTypeId: '', jobRoleId: '', dateOfJoining: '', probationEndDate: '', contractEndDate: '', hours: 'FULL_TIME', status: 'ACTIVE',
  departmentId: '', jobPositionId: '', branchId: '', areaId: '', establishmentId: '', businessUnitId: '', teamId: '', seatId: '', reportingManagerId: '', dottedManagerId: '', costCenterId: '', gradeId: '', workLocation: '',
  tagIds: [], devicePin: '', cardNumber: '', contractorId: '', attendanceRequired: true,
};
/* Where each checked field is asked, and which show their message under the field. */
const FIELD_STEP = { firstName: 'personal', workEmail: 'personal', email: 'personal', phone: 'personal', dateOfBirth: 'personal', emergencyContactPhone: 'personal', code: 'employment', dateOfJoining: 'employment', probationEndDate: 'employment', contractEndDate: 'employment', seatId: 'organization' };
const SHOWN_INLINE = new Set(['firstName', 'workEmail', 'email', 'phone', 'dateOfBirth', 'emergencyContactPhone', 'code', 'dateOfJoining', 'probationEndDate', 'contractEndDate']);

const CODE_MISSING = 'Enter an employee ID.';
/* Round 56 (optionalfold A): what most people fill comes first; the rest waits under "More details", open on a click,
   and open already when anything in it is filled in or needs fixing. */
const FOLDED = {
  personal: ['preferredName', 'email', 'workPhone', 'dateOfBirth', 'gender', 'guardianName', 'photoUrl', 'emergencyContactName', 'emergencyContactRelation', 'emergencyContactPhone'],
  organization: ['jobRoleId', 'areaId', 'establishmentId', 'dottedManagerId', 'businessUnitId', 'teamId', 'seatId', 'tagIds', 'devicePin', 'cardNumber', 'contractorId', 'costCenterId', 'gradeId'],
};
const filled = (v) => (Array.isArray(v) ? v.length > 0 : Boolean(v));
/* What the next person added starts with after "Create and add another" (round 56, saveaddnext A). */
const CARRIED = ['branchId', 'departmentId', 'employeeTypeId', 'workTypeId', 'hours', 'dateOfJoining', 'reportingManagerId'];

function check(step, f) {
  const e = {};
  if (step === 'personal') {
    if (!f.firstName.trim()) e.firstName = 'Enter the legal first name.';
    if (f.workEmail && !EMAIL.test(f.workEmail.trim())) e.workEmail = 'Enter a valid work email, like name@company.com.';
    if (f.email && !EMAIL.test(f.email.trim())) e.email = 'Enter a valid email.';
    if (f.phone && f.phone.replace(/\D/g, '').length < 10) e.phone = 'Enter at least 10 digits.';
    if (f.dateOfBirth && f.dateOfBirth > todayIst()) e.dateOfBirth = 'The date of birth cannot be in the future.';
    if (f.emergencyContactPhone && f.emergencyContactPhone.replace(/\D/g, '').length < 10) e.emergencyContactPhone = 'Enter at least 10 digits.';
  }
  if (step === 'employment') {
    if (!f.code.trim()) e.code = CODE_MISSING;
    if (!f.dateOfJoining) e.dateOfJoining = 'Enter the joining date.';
    if (f.probationEndDate && f.dateOfJoining && f.probationEndDate < f.dateOfJoining) e.probationEndDate = 'Probation cannot end before the joining date.';
    if (f.contractEndDate && f.dateOfJoining && f.contractEndDate < f.dateOfJoining) e.contractEndDate = 'The contract cannot end before the joining date.';
  }
  return e;
}

export default function AddEmployee({ params = {}, updateParams, openScreen }) {
  const perms = usePermissions();
  const { control, getValues, setValue, reset } = useForm({ defaultValues: BLANK, mode: 'onTouched' });
  const form = useWatch({ control });
  const setForm = (update) => reset(typeof update === 'function' ? update(getValues()) : update);
  const [saved, setSaved] = useState(BLANK);
  const [draftId, setDraftId] = useState(params.draft || null);
  const locallySavedDraft = useRef(null);
  const [loading, setLoading] = useState(Boolean(params.draft));
  const [errors, setErrors] = useState({});
  const invalidDates = useRef(new Set());
  const trackDate = (key) => (valid) => {
    if (valid) invalidDates.current.delete(key);
    else invalidDates.current.add(key);
  };

  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState(null);
  const [duplicates, setDuplicates] = useState(null);
  const [duplicateReason, setDuplicateReason] = useState('');
  const [lists, setLists] = useState(null);
  /* The employment type decides which end dates are asked for (an intern has no probation, a permanent hire no contract end). */
  const dates = datesFor(kindOf(lists?.types, form.employeeTypeId));
  /* The type's probation length fills the end date once both are known, and follows a corrected joining date while it is still the date filled in; a date typed by hand is never replaced. */
  const probationMonths = (lists?.types || []).find((t) => t.id === form.employeeTypeId)?.probationMonths;
  const suggestedProbation = dates.probation ? probationEndFor(form.dateOfJoining, probationMonths) : '';
  const filledProbation = useRef('');
  useEffect(() => {
    if (!suggestedProbation) return;
    if (form.probationEndDate && form.probationEndDate !== filledProbation.current) return;
    filledProbation.current = suggestedProbation;
    if (form.probationEndDate !== suggestedProbation) setForm((f) => ({ ...f, probationEndDate: suggestedProbation }));
  }, [suggestedProbation]); // eslint-disable-line react-hooks/exhaustive-deps
  const [more, setMore] = useState({});
  const stepKey = STEPS.some(([k]) => k === params.step) ? params.step : 'personal';
  const stepIndex = STEPS.findIndex(([k]) => k === stepKey);
  const managers = useRequest(async () => {
    const result = await listAllEmployees({ sort: 'name' });
    return (result?.employees || []).filter((employee) => employee.status !== 'LEFT');
  }, [], { enabled: stepKey === 'organization' || stepKey === 'review' || !!form.reportingManagerId || !!form.dottedManagerId });
  const people = managers.data || [];
  const bodyRef = useRef(null);
  /* The suggested employee ID while it is on its way, and a Continue waiting for it (one at a time). */
  const suggestedCode = useRef(null);
  const continuing = useRef(false);
  /* What is on screen now, read after that wait: the person may have typed or moved meanwhile. */
  const latest = useRef({ form: BLANK, stepKey });
  /* A field to put the caret in once its step is drawn (a server answer about it, after Create). */
  const [focusField, setFocusField] = useState(null);
  useEffect(() => {
    const el = focusField && document.getElementById(focusField);
    if (!el) return;
    el.focus();
    setFocusField(null);
  }, [focusField, stepKey]);
  const dirty = JSON.stringify(form) !== JSON.stringify(saved);

  useEffect(() => {
    Promise.all([...['departments', 'job-positions', 'employee-types', 'work-types', 'areas', 'establishments', 'teams', 'cost-centres', 'grades', 'business-units', 'seats', 'job-roles'].map((k) => structure(k).catch(() => [])), hasApp('attendance') ? listContractors() : Promise.resolve([]), listTags().catch(() => []), listBranches().catch(() => [])])
      .then(([departments, positions, types, workTypes, areas, establishments, teams, centres, grades, units, seats, roles, contractors, tags, branchRows]) => setLists({ departments, positions, types, workTypes, areas, establishments, teams, centres, grades, units, seats, roles, contractors, tags , branches: branchRows.filter((b) => b.isActive !== false).map((b) => ({ id: b.id, name: b.branchName, isActive: true })) }));
  }, []);
  /* A draft named in the address opens as it was left; otherwise the next ID is suggested. */
  useEffect(() => {
    let live = true;
    if (params.draft) {
      // The first autosave adds the draft to the URL. The form already holds its latest values.
      if (params.draft === locallySavedDraft.current) {
        locallySavedDraft.current = null;
        return;
      }
      getDraft(params.draft).then((d) => { if (!live) return; const next = { ...BLANK, ...d.data }; setForm(next); setSaved(next); setDraftId(d.id); }).catch((e) => live && setFailure(e)).finally(() => live && setLoading(false));
    } else {
      /* The suggestion is not an edit: the baseline takes it too, so an untouched wizard leaves without a warning. */
      const pending = nextEmployeeCode().then((code) => {
        if (!live || !code) return null;
        setForm((f) => (f.code ? f : { ...f, code }));
        setSaved((f) => (f.code ? f : { ...f, code }));
        /* A Continue pressed before it came asked for an ID the field now holds: that message is out of date. */
        setErrors((e) => (e.code === CODE_MISSING ? (({ code: _gone, ...rest }) => rest)(e) : e));
        return code;
      }).catch(() => null).finally(() => { if (suggestedCode.current === pending) suggestedCode.current = null; });
      suggestedCode.current = pending;
    }
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useUnsavedChanges(dirty);
  /* Round 56 (lastchoice A): a new person starts at the branch, department and type of the last one added here,
     when those still exist. Not an edit: the baseline takes them too. */
  const startedFromLast = useRef(false);
  useEffect(() => {
    if (!lists || params.draft || startedFromLast.current) return;
    startedFromLast.current = true;
    const last = lastChoices();
    const exists = { branchId: lists.branches, departmentId: lists.departments, employeeTypeId: lists.types, workTypeId: lists.workTypes };
    const start = Object.fromEntries(Object.entries(last).filter(([k, v]) => (exists[k] ? (exists[k] || []).some((x) => x.id === v) : true)));
    if (!Object.keys(start).length) return;
    setForm((f) => ({ ...f, ...start }));
    setSaved((f) => ({ ...f, ...start }));
  }, [lists]); // eslint-disable-line react-hooks/exhaustive-deps

  const draftLock = useRef(false);
  const goStep = async (k) => {
    if (draftLock.current || busy) return;
    let id = draftId;
    if (dirty) {
      draftLock.current = true;
      setBusy(true);
      try {
        const snapshot = getValues();
        const { photoUrl: _photo, ...data } = snapshot;
        const draft = await saveDraft(id, { step: STEPS.findIndex(([key]) => key === k) + 1, data });
        id = draft.id;
        locallySavedDraft.current = id;
        setDraftId(id);
        setSaved(snapshot);
      } catch (error) {
        notify.error(errorWords(error, 'save this step'));
        return;
      } finally { draftLock.current = false; setBusy(false); }
    }
    updateParams?.({ step: k === 'personal' ? null : k, ...(id ? { draft: id } : {}) }, { push: true });
    bodyRef.current?.focus();
    window.scrollTo(0, 0);
  };
  const emailHints = useEmailSuggestions(form.workEmail, form.firstName, form.lastName);
  const relationHints = useSuggestions('relation');
  const field = (k) => ({ value: form[k], onChange: (v) => {
    const child = { jobPositionId: 'jobRoleId', teamId: 'seatId' }[k];
    if (child && v !== getValues(k)) setValue(child, '', { shouldDirty: true });
    setValue(k, v, { shouldDirty: true });
    if (errors[k] || errors[child]) setErrors((e) => { const n = { ...e }; delete n[k]; if (child) delete n[child]; return n; });
  },
    /* Round 56 (errortiming A): a mistake shows when the field is left, under it; an empty field is not nagged until Continue. */
    onBlur: () => { const f = latest.current.form; const msg = f[k] ? check(latest.current.stepKey, f)[k] : null; if (msg) setErrors((e) => (e[k] === msg ? e : { ...e, [k]: msg })); } });
  latest.current = { form, stepKey };
  const next = async () => {
    if (continuing.current) return;
    let f = form;
    /* On a slow line the suggested employee ID can still be on its way when Continue is pressed on Employment:
       wait for it rather than ask for an ID that is about to appear (H1 on a phone, 31 Oct 2026). */
    if (stepKey === 'employment' && !f.code.trim() && suggestedCode.current) {
      continuing.current = true;
      try {
        const code = await suggestedCode.current;
        if (latest.current.stepKey !== stepKey) return;
        f = latest.current.form;
        if (!f.code.trim() && code) f = { ...f, code };
      } finally {
        continuing.current = false;
      }
    }
    const e = check(stepKey, f);
    for (const key of invalidDates.current) {
      if (FIELD_STEP[key] !== stepKey || (key === 'probationEndDate' && !dates.probation) || (key === 'contractEndDate' && !dates.contract)) continue;
      e[key] ||= 'Correct the date or clear the field if it is optional.';
    }
    setErrors(e);
    if (Object.keys(e).length) {
      setTimeout(() => bodyRef.current?.querySelector('[aria-invalid="true"]')?.focus(), 0);
      return;
    }
    goStep(STEPS[stepIndex + 1][0]);
  };
  const back = () => goStep(STEPS[stepIndex - 1][0]);
  const saveAsDraft = async () => {
    if (busy) return;
    setBusy(true);
    try {
      /* The photo is left out of a draft: it is the one large value, and is quick to choose again. */
      const { photoUrl: _photo, ...kept } = form;
      const d = await saveDraft(draftId, { step: stepIndex + 1, data: kept });
      setDraftId(d.id);
      setSaved(form);
      updateParams?.({ draft: d.id });
      notify.success('Draft saved. Only you can see it; it is kept for 30 days.');
    } catch (e) {
      notify.error(`${errorWords(e, 'save the draft')} Your entries are still here.`);
    } finally {
      setBusy(false);
    }
  };
  const cancel = async () => {
    if (dirty && !(await confirmDialog({ title: 'Discard unsaved changes?', message: draftId ? 'The saved draft stays; only the changes since it are lost.' : 'Nothing has been saved.', confirmLabel: 'Discard' }))) return;
    setSaved(form);
    clearUnsaved();
    openScreen?.('employees');
  };
  const discardDraft = async () => {
    if (!(await confirmDialog({ title: 'Delete the saved draft?', confirmLabel: 'Delete draft' }))) return;
    try { await deleteDraft(draftId); setDraftId(null); updateParams?.({ draft: null }); notify.success('Draft deleted.'); } catch (e) { notify.error(errorWords(e, 'delete it')); }
  };
  const create = async (again = false) => {
    for (const [k] of STEPS.slice(0, 3)) {
      const e = check(k, form);
      if (Object.keys(e).length) { setErrors(e); goStep(k); return; }
    }
    if (busy) return;
    setBusy(true);
    setFailure(null);
    try {
      const body = Object.fromEntries(Object.entries(form).filter(([k, v]) => v !== '' && v !== null && !(k === 'tagIds' && !v.length) && !(k === 'attendanceRequired' && !hasApp('attendance')) && !(k === 'probationEndDate' && !dates.probation) && !(k === 'contractEndDate' && !dates.contract)));
      refreshSuggestions();
      const r = await createEmployee({ ...body, ...(duplicateReason ? { duplicateReason } : {}), ...(draftId ? { draftId } : {}) });
      rememberChoices(form);
      if (again === true) {
        /* The form clears for the next joiner; their branch, department, type, joining date and manager stay. */
        const fresh = { ...BLANK, ...Object.fromEntries(CARRIED.map((k) => [k, form[k]])) };
        setForm(fresh);
        setSaved(fresh);
        setDraftId(null);
        setDuplicates(null);
        setDuplicateReason('');
        setErrors({});
        setMore({});
        notify.success(`${r.employee.name} added. Now the next person.`);
        updateParams?.({ step: null, draft: null }, { push: true });
        window.scrollTo(0, 0);
        nextEmployeeCode().then((code) => { if (code) { setForm((f) => (f.code ? f : { ...f, code })); setSaved((f) => (f.code ? f : { ...f, code })); } }).catch(() => {});
        setFocusField('firstName');
        return;
      }
      setSaved(form);
      clearUnsaved();
      notify.success(`${r.employee.name} added.`);
      openScreen?.('employee', { id: r.employee.id });
    } catch (e) {
      if (e?.status === 409 && e?.data?.code === 'DUPLICATE') setDuplicates(e.data.duplicates || []);
      else if (e?.status === 409) {
        /* A seat someone holds is on Organization; anything else taken (the employee ID) on Employment. Review lists it with a link there. */
        const k = /seat/i.test(e.message || '') ? 'seatId' : 'code';
        setErrors({ [k]: e.message || 'That employee ID is already used in this company.' });
      }
      else setFailure(e);
    } finally {
      setBusy(false);
    }
  };

  if (!can(perms, 'PEOPLE::Employees::CREATE')) return <ErrorState kind="forbidden" body="You do not have access to add employees. Ask an admin to allow it in Roles & permissions." />;
  if (loading || !lists) return <div className="space-y-4" aria-busy="true"><SkeletonCard lines={2} /><SkeletonCard lines={8} /></div>;

  const opts = (arr) => [{ value: '', label: 'Not set' }, ...arr.map((x) => ({ value: x.id, label: x.name }))];
  /* A list narrowed to what belongs under the choice above it; the current pick stays, so nothing is dropped silently. */
  const nameIn = (items, id) => items.find((x) => x.id === id)?.name;
  const within = (items, key, parent, current) => items.filter((x) => !parent || !x[key] || x[key] === parent || x.id === current);
  const opened = (step) => Boolean(more[step]) || FOLDED[step].some((k) => filled(form[k]) || errors[k]);
  const moreToggle = (step) => <MoreDetails open={opened(step)} onOpen={() => setMore((m) => ({ ...m, [step]: true }))} />;
  /* Round 56 (createinline A): a department not in the list is made from the list itself, by whoever may add departments. */
  const canAddDepartment = can(perms, 'PEOPLE::Org Structure::CREATE');
  const addDepartment = async (name) => {
    try {
      const r = await createItem('departments', { name });
      const item = r?.item;
      if (!item?.id) return;
      setLists((l) => ({ ...l, departments: [...(l.departments || []), { id: item.id, name: item.name }] }));
      field('departmentId').onChange(item.id);
      notify.success(`${item.name} added to departments.`);
    } catch (e) {
      notify.error(errorWords(e, 'add the department'));
    }
  };
  const errorList = Object.entries(errors).map(([k, message]) => ({ field: k, message }));
  /* One message the step cannot show by its field (a server answer on Review, a taken seat) still gets the summary. */
  const summarise = errorList.length > 1 || errorList.some((x) => !SHOWN_INLINE.has(x.field) || FIELD_STEP[x.field] !== stepKey);
  const showField = (k) => {
    setMore({ personal: true, organization: true });
    if (FIELD_STEP[k] && FIELD_STEP[k] !== stepKey) goStep(FIELD_STEP[k]);
    setFocusField(k);
  };

  return (
    <div className="space-y-6 ui-wizard people-add-employee">
      <div className="pc-head">
        <BackLink label="Employees" onClick={cancel} />
        <PageHeader title="Add employee" description={`Step ${stepIndex + 1} of ${STEPS.length}`}
          actions={<>
            {draftId ? <button type="button" className="ui-link text-sm" onClick={discardDraft}>Delete saved draft</button> : null}
            <button type="button" className="ui-btn ui-btn-secondary" disabled={busy} onClick={saveAsDraft}>Save draft</button>
          </>} />
      </div>
      <ol className="people-hire-steps" aria-label="Steps">
        {STEPS.map(([k, label], i) => (
          <li key={k} aria-current={i === stepIndex ? 'step' : undefined}>
            {i < stepIndex ? (
              <button type="button" disabled={busy} onClick={() => goStep(k)} aria-label={`Return to ${label}`}>
                <Check size={16} aria-hidden="true" /> {label}
              </button>
            ) : <span><b>{i + 1}</b> {label}</span>}
          </li>
        ))}
      </ol>

      <div className="pc-wizard-grid">
      {/* noValidate: `check` asks for each field in plain words. The browser's own "fill in this field" stopped Continue
          before `next` ran, so an employee ID still on its way kept the wizard on Employment (H1 on a phone). */}
      <form ref={bodyRef} tabIndex={-1} noValidate className="ui-record-section ui-wizard-body" aria-label={STEPS[stepIndex][1]}
        onSubmit={(e) => { e.preventDefault(); if (stepKey === 'review') create(false); else next(); }}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.target.tagName !== 'INPUT' || e.nativeEvent.isComposing || e.defaultPrevented) return;
          /* Round 56 (enterkey A): Enter moves to the next field; only Continue or Create sends. */
          e.preventDefault();
          nextFieldAfter(e.currentTarget, e.target)?.focus();
        }}>
        {summarise ? (
          <div className="ui-alert ui-alert-neg" role="alert">
            <div><p className="ui-alert-title">{errorList.length === 1 ? 'One field needs attention' : `${errorList.length} fields need attention`}</p>
              <ul className="ui-alert-body list-disc pl-4">{errorList.map((x) => <li key={x.field}><a href={`#${x.field}`} className="ui-link" onClick={(e) => { e.preventDefault(); showField(x.field); }}>{x.message}</a></li>)}</ul>
            </div>
          </div>
        ) : null}
        {failure ? <ErrorState error={failure} compact onRetry={stepKey === 'review' ? () => create(false) : null} retryLabel="Try again" body={failure?.network ? 'Nothing was created. Everything you entered is still here.' : undefined} /> : null}

        {stepKey === 'personal' ? (
          <Step title="Personal details">
            <Text id="firstName" label="First name" required nameCase {...field('firstName')} error={errors.firstName} autoFocus />
            <Text id="lastName" label="Last name" nameCase {...field('lastName')} />
            <Text id="workEmail" label="Work email" optional type="email" inputMode="email" placeholder="name@company.com" {...field('workEmail')} error={errors.workEmail} suggestions={emailHints} />
            <Text id="phone" label="Phone" optional type="tel" inputMode="tel" placeholder="98765 43210" {...field('phone')} error={errors.phone} />
            {moreToggle('personal')}
            {opened('personal') ? <>
            <Text id="preferredName" label="Preferred name" optional nameCase {...field('preferredName')} />
            <Text id="email" label="Personal email" optional type="email" inputMode="email" {...field('email')} error={errors.email} />
            <Text id="workPhone" label="Work phone" optional type="tel" inputMode="tel" {...field('workPhone')} />
            <DateField id="dateOfBirth" onValidityChange={trackDate('dateOfBirth')} label="Date of birth" optional max={todayIst()} {...field('dateOfBirth')} error={errors.dateOfBirth} />
            <UnderEighteen dob={form.dateOfBirth} on={form.dateOfJoining || todayIst()} className="sm:col-span-2" />
            <SelectField id="gender" label="Gender" optional options={[{ value: '', label: 'Not set' }, ...Object.entries(GENDER_WORDS).map(([value, label]) => ({ value, label }))]} {...field('gender')} />
            <Text id="guardianName" label="Father / husband name" optional nameCase {...field('guardianName')} />
            <PhotoField value={form.photoUrl} onChange={(v) => field('photoUrl').onChange(v)} name={[form.firstName, form.lastName].filter(Boolean).join(' ')} />
            <h3 className="ui-t-sec sm:col-span-2 mt-2">Emergency contact</h3>
            <Text id="emergencyContactName" label="Name" nameCase {...field('emergencyContactName')} />
            <Text id="emergencyContactRelation" label="Relationship" {...field('emergencyContactRelation')} suggestions={relationHints} />
            <Text id="emergencyContactPhone" label="Phone" type="tel" inputMode="tel" {...field('emergencyContactPhone')} error={errors.emergencyContactPhone} />
            </> : null}
          </Step>
        ) : null}

        {stepKey === 'employment' ? (
          <Step title="Employment">
            <Text id="code" label="Employee ID" required {...field('code')} error={errors.code} max={40} />
            <SelectField id="employeeTypeId" label="Employment type" optional options={opts(lists.types)} {...field('employeeTypeId')} />
            <DateField id="dateOfJoining" onValidityChange={trackDate('dateOfJoining')} label="Joining date" required {...field('dateOfJoining')} error={errors.dateOfJoining} />
            <SelectField id="hours" label="Hours" options={Object.entries(HOURS_WORDS).map(([value, label]) => ({ value, label }))} {...field('hours')} />
            <SelectField id="workTypeId" label="Work mode" optional options={opts(lists.workTypes)} {...field('workTypeId')} />
            {dates.probation ? <DateField id="probationEndDate" onValidityChange={trackDate('probationEndDate')} label="Probation ends" optional min={form.dateOfJoining || ''} {...field('probationEndDate')} error={errors.probationEndDate} hint={probationHint(form, suggestedProbation, probationMonths)} /> : null}
            {dates.contract ? <DateField id="contractEndDate" onValidityChange={trackDate('contractEndDate')} label={dates.contractLabel} optional min={form.dateOfJoining || ''} {...field('contractEndDate')} error={errors.contractEndDate} /> : null}
          </Step>
        ) : null}

        {stepKey === 'organization' ? (
          <Step title="Organisation" hint={Object.keys(lastChoices()).length ? 'Works at and department start at the ones chosen for the last person added.' : undefined}>
            {(lists.branches || []).length > 1 ? <SelectField id="branchId" label="Works at" optional options={opts(lists.branches)} {...field('branchId')} /> : null}
            <SelectField id="departmentId" label="Department" optional options={opts(lists.departments)} {...field('departmentId')} onCreate={canAddDepartment ? addDepartment : null} />
            <SelectField id="jobPositionId" label="Designation" optional options={opts(within(lists.positions, 'departmentId', form.departmentId, form.jobPositionId))} {...field('jobPositionId')} />
            {managers.error && <Alert tone="warn" title="Couldn’t load managers" action={<button type="button" className="ui-link" onClick={managers.reload}>Retry</button>} />}
            {managers.loading && <p className="ui-caption" role="status">Loading managers…</p>}
            <SelectField id="reportingManagerId" label="Manager" optional options={[{ value: '', label: 'Not set' }, ...people.map((e) => ({ value: e.id, label: e.code ? `${e.name} (${e.code})` : e.name }))]} {...field('reportingManagerId')} />
            {moreToggle('organization')}
            {opened('organization') ? <>
            {lists.roles.length ? <SelectField id="jobRoleId" label="Job role" optional options={opts(lists.roles.filter((role) => !role.jobPositionId || role.jobPositionId === form.jobPositionId))} {...field('jobRoleId')} /> : null}
            {lists.areas.length ? <SelectField id="areaId" label="Location" optional options={opts(lists.areas)} {...field('areaId')} /> : null}
            {lists.establishments.length ? <SelectField id="establishmentId" label="Work site" optional options={opts(lists.establishments)} {...field('establishmentId')} /> : null}
            <SelectField id="dottedManagerId" label="Secondary manager" optional options={[{ value: '', label: 'Not set' }, ...people.map((e) => ({ value: e.id, label: e.code ? `${e.name} (${e.code})` : e.name }))]} {...field('dottedManagerId')} />
            {lists.units.length ? <SelectField id="businessUnitId" label="Business unit" optional options={opts(lists.units)} {...field('businessUnitId')} /> : null}
            {lists.teams.length ? <SelectField id="teamId" label="Team" optional options={opts(within(lists.teams, 'departmentId', form.departmentId, form.teamId))} {...field('teamId')} /> : null}
            {lists.seats.length ? <SelectField id="seatId" label="Position" optional options={opts(lists.seats.filter((seat) => !seat.teamId || seat.teamId === form.teamId))} {...field('seatId')} /> : null}
            {lists.tags.length ? (
              <fieldset className="sm:col-span-2">
                <legend className="ui-label">Tags</legend>
                <div className="flex flex-wrap gap-1.5">
                  {lists.tags.map((t) => { const on = form.tagIds.includes(t.id); return <button key={t.id} type="button" aria-pressed={on} className="ui-choice-chip" onClick={() => field('tagIds').onChange(on ? form.tagIds.filter((x) => x !== t.id) : [...form.tagIds, t.id])}>{t.name}</button>; })}
                </div>
              </fieldset>
            ) : null}
            {hasApp('attendance') ? (
              <>
                <h3 className="ui-t-sec sm:col-span-2 mt-2">Attendance device</h3>
                <Text id="devicePin" label="Attendance ID" placeholder={form.code} max={20} {...field('devicePin')} />
                <Text id="cardNumber" label="Card number" optional max={20} {...field('cardNumber')} />
                {lists.contractors.length ? <SelectField id="contractorId" label="Contractor" optional options={opts(lists.contractors)} {...field('contractorId')} /> : null}
                <label className="flex items-center gap-2 text-sm self-end pb-2"><input type="checkbox" className="ui-checkbox" checked={form.attendanceRequired !== false} onChange={(e) => field('attendanceRequired').onChange(e.target.checked)} />Expected to mark attendance</label>
              </>
            ) : null}
            {lists.centres.length ? <SelectField id="costCenterId" label="Cost centre" optional options={opts(lists.centres)} {...field('costCenterId')} /> : null}
            {lists.grades.length ? <SelectField id="gradeId" label="Grade" optional options={opts(lists.grades)} {...field('gradeId')} /> : null}
            </> : null}
          </Step>
        ) : null}

        {stepKey === 'review' ? (
          <div className="space-y-4 ui-panel-in">
            <h2 className="ui-t-sec">Review</h2>
            {duplicates?.length ? (
              <Alert tone="warn" title="This may be someone already here">
                <ul className="mt-1 space-y-1">{duplicates.map((d) => <li key={d.id}><button type="button" className="ui-link" onClick={() => openScreen?.('employee', d.left ? { id: d.id, tab: 'employment' } : { id: d.id })}>{d.name}{d.code ? ` (${d.code})` : ''}</button> has the same {d.field}.{d.left ? ' They left earlier: open them and Rehire instead, to keep their history.' : ''}</li>)}</ul>
                <label className="block mt-2"><span className="ui-label">Why is this a different person? *</span><input className="ui-input w-full" value={duplicateReason} onChange={(e) => setDuplicateReason(e.target.value)} maxLength={300} /></label>
              </Alert>
            ) : null}
            {[['personal', 'Personal', [['Name', [form.firstName, form.lastName].filter(Boolean).join(' ')], ['Preferred name', form.preferredName], ['Photo', form.photoUrl ? 'Added' : ''], ['Work email', form.workEmail], ['Phone', form.phone], ['Work phone', form.workPhone], ['Personal email', form.email], ['Date of birth', form.dateOfBirth && formatDate(form.dateOfBirth)], ['Gender', GENDER_WORDS[form.gender]], ['Father / husband name', form.guardianName], ['Emergency contact', [form.emergencyContactName, form.emergencyContactRelation, form.emergencyContactPhone].filter(Boolean).join(' · ')]]],
              ['employment', 'Employment', [['Employee ID', form.code], ['Employment type', nameIn(lists.types, form.employeeTypeId)], ['Joining date', form.dateOfJoining && formatDate(form.dateOfJoining)], ['Hours', HOURS_WORDS[form.hours]], ['Work mode', nameIn(lists.workTypes, form.workTypeId)], ['Probation ends', dates.probation && form.probationEndDate && formatDate(form.probationEndDate)], [dates.contractLabel, dates.contract && form.contractEndDate && formatDate(form.contractEndDate)]]],
              ['organization', 'Organisation', [...((lists.branches || []).length > 1 ? [['Works at', nameIn(lists.branches, form.branchId)]] : []), ['Department', nameIn(lists.departments, form.departmentId)], ['Designation', nameIn(lists.positions, form.jobPositionId)], ...(lists.roles.length ? [['Job role', nameIn(lists.roles, form.jobRoleId)]] : []), ...(lists.areas.length ? [['Location', nameIn(lists.areas, form.areaId)]] : []), ...(lists.establishments.length ? [['Work site', nameIn(lists.establishments, form.establishmentId)]] : []), ['Manager', people.find((x) => x.id === form.reportingManagerId)?.name], ['Secondary manager', people.find((x) => x.id === form.dottedManagerId)?.name], ...(lists.units.length ? [['Business unit', nameIn(lists.units, form.businessUnitId)]] : []), ...(lists.teams.length ? [['Team', nameIn(lists.teams, form.teamId)]] : []), ...(lists.seats.length ? [['Position', nameIn(lists.seats, form.seatId)]] : []), ...(lists.centres.length ? [['Cost centre', nameIn(lists.centres, form.costCenterId)]] : []), ...(lists.grades.length ? [['Grade', nameIn(lists.grades, form.gradeId)]] : []), ['Tags', lists.tags.filter((t) => form.tagIds.includes(t.id)).map((t) => t.name).join(', ')], ...(hasApp('attendance') ? [['Attendance ID', form.devicePin || (form.code ? `${form.code} (employee ID)` : '')], ['Card number', form.cardNumber], ...(lists.contractors.length ? [['Contractor', nameIn(lists.contractors, form.contractorId)]] : []), ['Marks attendance', form.attendanceRequired === false ? 'No, door only' : 'Yes']] : [])]],
            ].map(([k, title, rows]) => (
              <section key={k} className="ui-review-block" aria-label={title}>
                <header className="flex items-center justify-between"><h3 className="text-sm font-semibold">{title}</h3><button type="button" className="ui-link text-sm" onClick={() => goStep(k)}>Edit</button></header>
                <dl className="ui-field-grid mt-2">{rows.filter(([, v]) => v).map(([l, v]) => <div key={l} className="ui-field-row"><dt className="ui-caption">{l}</dt><dd className="text-sm">{v}</dd></div>)}</dl>
              </section>
            ))}
          </div>
        ) : null}

        <div className="ui-wizard-actions">
          <button type="button" className="ui-btn ui-btn-secondary" onClick={cancel}>Cancel</button>
          <span className="flex flex-wrap gap-2 ml-auto">
            {stepIndex > 0 ? <button type="button" className="ui-btn ui-btn-secondary" onClick={back}><ArrowLeft size={16} aria-hidden="true" /> Back</button> : null}
            {stepKey === 'review' ? <button type="button" className="ui-btn ui-btn-secondary" disabled={busy || (duplicates?.length && !duplicateReason.trim())} onClick={() => create(true)}>Create and add another</button> : null}
            {stepKey === 'review'
              ? <Button variant="primary" loading={busy} disabled={(duplicates?.length && !duplicateReason.trim())} type="submit">Create employee</Button>
              : <button type="submit" className="ui-btn ui-btn-primary" disabled={busy}>Continue <ArrowRight size={16} aria-hidden="true" /></button>}
          </span>
        </div>
      </form>
      <WizardSummary form={form} lists={lists} people={people} stepIndex={stepIndex} />
      </div>
    </div>
  );
}

/*
 * The side summary (PEOPLE-04): who is being added, the steps already filled and when they start, and what the
 * company's apps do once they are saved. Read from the form; nothing here is a setting.
 */
function WizardSummary({ form, lists, people, stepIndex }) {
  const name = [form.firstName, form.lastName].filter(Boolean).join(' ');
  const contact = [form.workEmail || form.email, form.phone].filter(Boolean).join(' · ');
  const nameIn = (items, id) => (items || []).find((x) => x.id === id)?.name;
  const role = [nameIn(lists.positions, form.jobPositionId), nameIn(lists.departments, form.departmentId)].filter(Boolean).join(' · ');
  const manager = people.find((x) => x.id === form.reportingManagerId)?.name;
  const after = [
    'Their record opens, with joining tasks if the company has a joining checklist.',
    hasApp('payroll') ? 'Payroll can pay them from their joining month.' : null,
    hasApp('attendance') ? 'Attendance starts counting their days from the joining date.' : null,
    'Send them the joining form or employee app access from their record.',
    'Anything left out now is listed on their record, to finish later.',
  ].filter(Boolean);
  return (
    <aside className="pc-aside" aria-label="Summary">
      <section aria-labelledby="add-summary-h">
        <h2 id="add-summary-h" className="pc-section-title">Summary</h2>
        <div className="pc-card">
          <div className="pc-who">
            <Avatar person={{ name: name || '?', photoUrl: form.photoUrl || null }} size={40} />
            <span className="pc-who-text"><span className="pc-who-name">{name || 'New employee'}</span><span className="pc-who-sub">{contact || 'No email or phone yet'}</span></span>
          </div>
          <dl>
            {stepIndex > 0 ? <div><dt>{stepIndex === 1 ? 'Step 1' : `Steps 1–${stepIndex}`}</dt><dd>{STEPS.slice(0, stepIndex).map(([, l]) => l).join(', ')} <Check size={14} aria-hidden="true" className="inline" /></dd></div> : null}
            {form.code ? <div><dt>Employee ID</dt><dd>{form.code}</dd></div> : null}
            {role ? <div><dt>Role</dt><dd>{role}</dd></div> : null}
            {manager ? <div><dt>Reports to</dt><dd>{manager}</dd></div> : null}
            <div><dt>Starts</dt><dd>{form.dateOfJoining ? formatDate(form.dateOfJoining) : 'Joining date not set'}</dd></div>
          </dl>
        </div>
      </section>
      <section aria-labelledby="add-after-h">
        <h2 id="add-after-h" className="pc-section-title">After you save</h2>
        <ul className="pc-next">{after.map((t) => <li key={t}><Check size={16} aria-hidden="true" /><span>{t}</span></li>)}</ul>
      </section>
    </aside>
  );
}

function PhotoField({ value, onChange, name }) {
  const input = useRef(null);
  return (
    <div>
      <span className="ui-label">Photo</span>
      <div className="flex items-center gap-3">
        {value || name ? <Avatar person={{ name, photoUrl: value || null }} size={44} /> : <span className="ui-photo-empty" aria-hidden="true"><Camera size={18} /></span>}
        <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" onClick={() => input.current?.click()}>{value ? 'Change' : 'Choose a photo'}</button>
        {value ? <button type="button" className="ui-link text-sm" onClick={() => onChange('')}>Remove</button> : null}
        <input ref={input} type="file" accept="image/*" className="sr-only" aria-label="Choose a photo" onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return;
          try { onChange(await shrinkPhoto(f)); } catch (err) { notify.error(errorWords(err, 'use that photo')); }
        }} />
      </div>
    </div>
  );
}

/* A form part with its heading and note on the left of its fields (owner's style pick, 17 Nov 2026; stacks on narrow screens). */
function Step({ title, hint, children }) {
  return (
    <div className="ui-panel-in ui-form-part">
      <div className="ui-form-part-head">
        <h2 className="ui-t-sec">{title}</h2>
        {hint ? <p className="ui-caption">{hint}</p> : null}
      </div>
      <div className="ui-form-grid">{children}</div>
    </div>
  );
}

function Label({ id, label, required }) {
  return <label htmlFor={id} className="ui-label">{label}{required ? <span aria-hidden="true" className="ui-required"> *</span> : null}</label>;
}

/* "More details": the fields most people skip, one click away (round 56, optionalfold A). */
function MoreDetails({ open, onOpen }) {
  if (open) return null;
  return (
    <div className="sm:col-span-2">
      <button type="button" className="ui-more-details" aria-expanded="false" onClick={onOpen}>More details <ChevronDown size={16} aria-hidden="true" /></button>
    </div>
  );
}

/* A name typed in capitals: "Use Ravi Kumar" offered under it, one tap to take it (round 56, namecase A). */
function NameCase({ value, onChange }) {
  const proper = properName(value);
  if (!proper) return null;
  return <button type="button" className="ui-name-case" onClick={() => onChange(proper)}>Use {proper}</button>;
}

function Text({ id, label, required, help, error, value, onChange, onBlur, type = 'text', inputMode, placeholder, max = 160, autoFocus, suggestions, nameCase = false }) {
  if (type === 'tel') {
    return (
      <div>
        <Label id={id} label={label} required={required} />
        <PhoneInput id={id} name={id} className={`ui-input w-full ${error ? 'is-invalid' : ''}`} placeholder={placeholder} maxLength={max} required={required}
          aria-invalid={error ? 'true' : undefined} aria-describedby={error ? `${id}-err` : undefined} value={value} onChange={onChange} onBlur={onBlur} />
        {error ? <p id={`${id}-err`} className="ui-field-error">{error}</p> : null}
      </div>
    );
  }
  const common = {
    id, name: id, className: `ui-input w-full ${error ? 'is-invalid' : ''}`, type, inputMode, placeholder, maxLength: max, required, autoFocus, onBlur,
    'aria-invalid': error ? 'true' : undefined, 'aria-describedby': [error ? `${id}-err` : '', help ? `${id}-help` : ''].filter(Boolean).join(' ') || undefined,
  };
  return (
    <div>
      <div className="ui-label-row"><Label id={id} label={label} required={required} />{help ? <HelpTip text={help} /> : null}</div>
      {/* What the company already has is offered under the field; typing stays free. */}
      {suggestions ? <SuggestInput {...common} value={value} onChange={onChange} suggestions={suggestions} /> : <input {...common} className={common.className || 'ui-input w-full'} value={value} onChange={(e) => onChange(e.target.value)} />}
      {nameCase ? <NameCase value={value} onChange={onChange} /> : null}
      {error ? <p id={`${id}-err`} className="ui-field-error">{error}</p> : help ? <span id={`${id}-help`} className="sr-only">{help}</span> : null}
    </div>
  );
}

function DateField({ id, label, required, error, value, onChange, onValidityChange, min = '', max = '', hint = '' }) {
  const described = [error ? `${id}-err` : null, hint && !error ? `${id}-hint` : null].filter(Boolean).join(' ') || undefined;
  return (
    <div>
      <Label id={id} label={label} required={required} />
      <DatePicker id={id} value={value} onChange={onChange} onValidityChange={onValidityChange} min={min} max={max} required={required} invalid={Boolean(error)} describedBy={described} />
      {error ? <p id={`${id}-err`} className="ui-field-error">{error}</p> : null}
      {hint && !error ? <p id={`${id}-hint`} className="ui-caption mt-1">{hint}</p> : null}
    </div>
  );
}

function SelectField({ label, required, options, value, onChange, onCreate = null }) {
  return (
    <div>
      <PopupSelect showValueSubtext={false} label={`${label}${required ? ' *' : ''}`} ariaLabel={label} value={value} onChange={(v) => onChange(v || '')} options={options} alwaysSearch={options.length > 8 || Boolean(onCreate)} placeholder="Not set"
        allowCustom={Boolean(onCreate)} customActionText="+ Add" onCustomAction={onCreate || undefined} />
    </div>
  );
}
