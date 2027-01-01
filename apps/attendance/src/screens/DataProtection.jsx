import React, { useCallback, useEffect, useState } from 'react';
import TickList from '@ui/components/ui/TickList';
import { Plus, ShieldCheck, X } from '@ui/components/ui/lineIcons';

import { PageHeader, SkeletonCard, Button } from '@ui/components/ui/Primitives';
import { CountLine } from '@ui/components/ui/CountLine';
import Drawer from '@ui/components/ui/Drawer';
import { can } from '@ui/permissions/can';
import { usePermissions } from '@ui/permissions/usePermissions';
import { confirmDialog, notify } from '@ui/components/ui/notify';
import { getDataProtection, listBreaches, listEmployees, notifyBreach, recordBreach, saveDataProtection, updateBreach } from '../api/attendance';
import LoadFailed from '@ui/components/ui/LoadFailed';
import { errorWords } from '@ui/utils/errorWords';
import { dateWords } from '@ui/utils/dates';
import { countItems } from '../components/countItems';
import useSaving, { useDirty } from '../components/useSaving';

/**
 * How this company meets the Digital Personal Data Protection Act, 2023 and
 * the DPDP Rules, 2025 for attendance. The company is the Data Fiduciary;
 * CLOR is its Data Processor. Everything on this page is real state: the
 * contact, whether CLOR keeps fingerprint copies, who has read the notice,
 * requests waiting, people under 18, the breach register.
 */
const ANNOUNCE_KEY = 'clor.dpdp.announcement.2026-10-19';
const CATEGORIES = ['identity', 'attendance', 'location', 'selfie', 'biometric', 'payroll', 'bank', 'contact'];
const fmt = (d) => (d ? new Date(d).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—');

function Announcement() {
  const [hidden, setHidden] = useState(() => {
    try {
      return localStorage.getItem(ANNOUNCE_KEY) === 'seen';
    } catch {
      return false;
    }
  });
  if (hidden) return null;
  const hide = () => {
    try {
      localStorage.setItem(ANNOUNCE_KEY, 'seen');
    } catch {
      /* private window: shown again next time */
    }
    setHidden(true);
  };
  return (
    <section className="ui-card p-4 text-sm" aria-labelledby="dpdp-new-h">
      <div className="flex items-start justify-between gap-3">
        <h2 id="dpdp-new-h" className="ui-t-sec flex items-center gap-2"><ShieldCheck size={16} aria-hidden="true" /> What changed for data protection (19 October 2026)</h2>
        <button type="button" className="ui-icon-btn" aria-label="Hide this" onClick={hide}><X size={16} aria-hidden="true" /></button>
      </div>
      <ul className="mt-2 list-disc space-y-1 ps-5">
        <li><strong>Fingerprint and face copies are off by default.</strong> Readers still recognise people. CLOR keeps a copy, to put someone enrolled at one gate on the others, only if you switch it on below and confirm employees were told and agreed. Each employee must also opt in under My data. Copies are encrypted and any held records are blocked from use after withdrawal.</li>
        <li><strong>Nobody under 18</strong> has their location read for phone punches or a fingerprint copy kept. Add dates of birth so CLOR can tell.</li>
        <li><strong>Employees see a privacy notice</strong> in the portal, built from your settings, and are asked to read each new version. Set your privacy contact below.</li>
        <li><strong>People can use their rights in the portal:</strong> download their data, correct it, ask for erasure, withdraw consent, name a nominee and raise a grievance. Each request shows an answer-by date 30 days out.</li>
        <li><strong>Breach register:</strong> record a breach, tell the affected people by email, and track the Data Protection Board’s 72-hour report.</li>
        <li><strong>Retention:</strong> phone-punch locations go after 13 months (the punch stays), originals of what readers sent after 13 months, selfies as set. Logs are kept at least a year.</li>
      </ul>
    </section>
  );
}

export default function DataProtection({ openScreen }) {
  const mayEdit = can(usePermissions(), 'ATTENDANCE::Employee Portal::EDIT');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [breaches, setBreaches] = useState([]);
  const [form, setForm] = useState(null);
  const [attest, setAttest] = useState(false);
  const [busy, setBusy] = useState('');
  const [recording, setRecording] = useState(false);
  const load = useCallback(() => {
    getDataProtection()
      .then((d) => { setData(d); setError(''); setForm({ privacyContactName: d.settings.privacyContactName || '', privacyContactEmail: d.settings.privacyContactEmail || '', privacyContactPhone: d.settings.privacyContactPhone || '' }); })
      .catch((e) => setError(errorWords(e, 'load data protection')));
    listBreaches().then(setBreaches).catch(() => setBreaches([]));
  }, []);
  useEffect(() => { load(); }, [load]);

  const save = async (body, done) => {
    if (!mayEdit || busy) return;
    setBusy(Object.keys(body)[0]);
    try {
      const r = await saveDataProtection(body);
      notify.success(done(r));
      setAttest(false);
      load();
    } catch (e) {
      notify.error(errorWords(e, 'save the changes'));
    } finally {
      setBusy('');
    }
  };
  const copyOff = async () => {
    if (!mayEdit) return;
    const n = data.status.templatesStored;
    if (!(await confirmDialog({ title: 'Stop keeping fingerprint and face copies?', message: `CLOR stops using ${n ? `the ${n} cop${n === 1 ? 'y' : 'ies'} it holds` : 'any copies it holds'} now and deletes them unless a hold requires preservation. Readers keep their own copies.`, confirmLabel: 'Stop and delete' }))) return;
    save({ biometricCopy: false }, (r) => `Copying off. ${r.templatesDeleted} cop${r.templatesDeleted === 1 ? 'y' : 'ies'} deleted.`);
  };

  if (!data) return <div className="space-y-3"><PageHeader entity="privacy" title="Data protection" /><div className="pb-8 max-w-3xl"><LoadFailed message={error} onRetry={load} />{error ? null : <SkeletonCard lines={8} />}</div></div>;
  const s = data.status;
  return (
    <div className="space-y-3">
      <PageHeader
        entity="privacy"
        title="Data protection"
        introduction="How this company meets the DPDP Act for attendance."
        description="You are the Data Fiduciary; CLOR processes the data for you."
        actions={s.requestsWaiting && openScreen ? <button type="button" className="ui-btn ui-btn-secondary" onClick={() => openScreen('dataRequests')}>Answer data requests</button> : null}
      />
      <div className="pb-8 space-y-6 max-w-3xl">
      <Announcement />

      {/* Totals in the count line under the title, not tiles; a figure at zero is left out (DESIGN.md "Page header"). */}
      <CountLine label="Data protection figures" items={countItems([
        s.employees ? { label: `of ${s.employees.toLocaleString('en-IN')} read the current notice`, value: s.noticeReadCurrent } : null,
        { label: 'read an older notice', value: Math.max(0, (s.noticeRead || 0) - (s.noticeReadCurrent || 0)) },
        { label: s.requestsWaiting === 1 ? 'request waiting' : 'requests waiting', value: s.requestsWaiting, tone: s.requestsOverdue ? 'overdue' : 'outstanding', onSelect: openScreen ? () => openScreen('dataRequests') : undefined },
        { label: 'past the answer-by date', value: s.requestsOverdue, tone: 'overdue' },
        { label: s.breachesOpen === 1 ? 'open breach' : 'open breaches', value: s.breachesOpen, tone: 'outstanding' },
        { label: 'under 18', value: s.minors.length },
        { label: 'without a date of birth', value: s.noBirthDate },
      ])} />

      <section className="ui-form-part" aria-labelledby="contact-h">
        <div className="ui-form-part-head"><div className="min-w-0"><h2 id="contact-h" className="ui-t-sec">Privacy contact</h2></div></div>
        <div className="ui-form-part-body space-y-3">
        <p className="ui-caption">Who employees reach about their data and grievances. It is printed in their privacy notice (the DPDP Rules ask for a published contact).</p>
        <div className="grid gap-3 md:grid-cols-3">
          <label className="block"><span className="ui-label">Name or role</span><input className="ui-input w-full" maxLength={120} readOnly={!mayEdit} value={form.privacyContactName} onChange={(e) => setForm({ ...form, privacyContactName: e.target.value })} placeholder="e.g. HR Manager" /></label>
          <label className="block"><span className="ui-label">Email</span><input type="email" className="ui-input w-full" maxLength={200} readOnly={!mayEdit} value={form.privacyContactEmail} onChange={(e) => setForm({ ...form, privacyContactEmail: e.target.value })} placeholder="privacy@yourcompany.in" /></label>
          <label className="block"><span className="ui-label">Phone</span><input className="ui-input w-full" maxLength={40} readOnly={!mayEdit} value={form.privacyContactPhone} onChange={(e) => setForm({ ...form, privacyContactPhone: e.target.value })} /></label>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" size="sm" loading={busy === 'privacyContactName'} disabled={!mayEdit || Boolean(busy)} onClick={() => save({ ...form, publishNotice: true }, () => 'Saved. Employees will be asked to read the updated notice.')}>Save and publish the notice</Button>
          {data.settings.privacyNoticeAt ? <span className="ui-caption self-center">Last published {fmt(data.settings.privacyNoticeAt)}</span> : <span className="ui-caption self-center">Not published yet</span>}
        </div>
        </div>
      </section>

      <section className="ui-form-part" aria-labelledby="bio-h">
        <div className="ui-form-part-head">
        <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-2">
          <h2 id="bio-h" className="ui-t-sec">Fingerprint and face copies</h2>
          <span className={`ui-pill ${data.settings.biometricCopy ? 'ui-pill-pos' : 'ui-pill-neutral'}`}>{data.settings.biometricCopy ? 'Copying enabled' : 'Copying disabled'}</span>
        </div>
        </div>
        <div className="ui-form-part-body space-y-3">
        <p className="text-sm">Readers hold fingerprints and faces to recognise people. With copying on, CLOR keeps an encrypted copy so a person enrolled at one reader is put on the company’s other readers. It is biometric data, so it is off unless you switch it on, only available for matched employees with a date of birth confirming they are at least 18. Each eligible employee must also opt in under My data. Leaving or withdrawing stops use immediately. Copies protected by a hold are deleted after release.</p>
        {data.settings.biometricCopy ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className="ui-caption">On since {fmt(data.settings.biometricCopyAt)} · {s.templatesStored} cop{s.templatesStored === 1 ? 'y' : 'ies'} held · {s.optedOut} withdrew</span>
            <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" disabled={!mayEdit || Boolean(busy)} onClick={copyOff}>Stop and delete copies</button>
          </div>
        ) : (
          <div className="space-y-2">
            {data.status.biometricGraceUntil ? <p className="text-sm" role="status">{s.templatesStored} cop{s.templatesStored === 1 ? 'y' : 'ies'} kept before this rule {s.templatesStored === 1 ? 'is' : 'are'} not used, and will be deleted on {dateWords(data.status.biometricGraceUntil)} unless you switch copying on. <button type="button" className="ui-link" disabled={!mayEdit} onClick={copyOff}>Delete now</button></p> : null}
            <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="ui-checkbox mt-0.5" checked={attest} disabled={!mayEdit} onChange={(e) => setAttest(e.target.checked)} /> <span>Employees were told that CLOR keeps an encrypted copy of their fingerprints and face to put them on all our readers, and they agreed. Each of them can withdraw in the portal.</span></label>
            <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" disabled={!mayEdit || !attest || Boolean(busy)} onClick={() => save({ biometricCopy: true, attest: true }, () => 'Copying on. Your confirmation is recorded in the audit log.')}>Switch copying on</button>
          </div>
        )}
        </div>
      </section>

      {s.minors.length ? (
        <section className="ui-form-part" aria-labelledby="minor-h">
          <div className="ui-form-part-head"><div className="min-w-0"><h2 id="minor-h" className="ui-t-sec">Under 18</h2></div></div>
          <div className="ui-form-part-body space-y-3">
          <p className="ui-caption">The DPDP Act forbids tracking children. For these people the phone never reads a location, and CLOR keeps no fingerprint copy.</p>
          <ul className="text-sm">{s.minors.map((m) => <li key={m.id}>{m.name}{m.mobilePunch ? <span className="ui-caption"> · phone punching switched on, but refused while under 18</span> : null}</li>)}</ul>
          </div>
        </section>
      ) : null}

      <section className="ui-form-part" aria-labelledby="breach-h">
        <div className="ui-form-part-head">
        <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-2">
          <h2 id="breach-h" className="ui-t-sec">Breach register</h2>
          <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" disabled={!mayEdit} onClick={() => setRecording(true)}><Plus size={14} aria-hidden="true" /> Record a breach</button>
        </div>
        </div>
        <div className="ui-form-part-body space-y-3">
        <p className="ui-caption">If personal data is lost, stolen, or seen by someone who should not: record it here at once. Tell the Data Protection Board without delay and send it the full report within 72 hours of becoming aware, and tell each affected person.</p>
        {breaches.length ? (
          <ul className="divide-y">
            {breaches.map((b) => <BreachRow key={b.id} b={b} onChanged={load} mayEdit={mayEdit} />)}
          </ul>
        ) : <p className="ui-caption">Nothing recorded.</p>}
        </div>
      </section>

      <section className="ui-form-part" aria-labelledby="ret-h">
        <div className="ui-form-part-head"><div className="min-w-0"><h2 id="ret-h" className="ui-t-sec">How long data is kept</h2></div></div>
        <div className="ui-form-part-body space-y-3">
        <table className="ui-table w-full text-sm">
          <tbody>
            <tr><td>Selfies from phone punches</td><td className="text-end">{data.retention.selfieDays} days</td></tr>
            <tr><td>Location of a phone punch (the punch stays)</td><td className="text-end">{Math.round(data.retention.locationDays / 30.4)} months</td></tr>
            <tr><td>Originals of what readers sent</td><td className="text-end">{Math.round(data.retention.readerEventDays / 30.4)} months</td></tr>
            <tr><td>Fingerprint and face copies</td><td className="text-end">until exit or withdrawal, subject to holds</td></tr>
            <tr><td>Punches, days, leave</td><td className="text-end">as labour and wage laws require of you</td></tr>
            <tr><td>Logs of processing</td><td className="text-end">at least 1 year</td></tr>
          </tbody>
        </table>
        </div>
      </section>

      <section className="ui-form-part" aria-labelledby="notice-h">
        <div className="ui-form-part-head">
        <div className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-2">
          <h2 id="notice-h" className="ui-t-sec">The employee privacy notice</h2>
          <span className="ui-caption">Version {data.notice.version}</span>
        </div>
        </div>
        <div className="ui-form-part-body space-y-3">
        <p className="ui-caption">What employees see in the portal. It changes with your settings; each change asks them to read it again.</p>
        <div className="space-y-3 text-sm">
          {data.notice.sections.map((x) => (
            <div key={x.id}>
              <h3 className="font-semibold">{x.title}</h3>
              <ul className="list-disc space-y-0.5 ps-5">{x.items.map((t) => <li key={t}>{t}</li>)}</ul>
            </div>
          ))}
        </div>
        </div>
      </section>

      <section className="ui-form-part" aria-labelledby="clor-h">
        <div className="ui-form-part-head"><div className="min-w-0"><h2 id="clor-h" className="ui-t-sec">What CLOR does as your Data Processor</h2></div></div>
        <div className="ui-form-part-body space-y-3">
        <ul className="list-disc space-y-1 ps-5">
          <li>Processes your employees’ data only to run attendance for you, never for anything else, and never sells it or uses it for advertising.</li>
          <li>Stores it in India (Google Cloud, Mumbai). Each company’s data is kept apart, and every request is checked against the company it belongs to.</li>
          <li>Encrypts reader and integration credentials and fingerprint copies; every change is in the audit trail; logs are kept at least a year.</li>
          <li>Tells you without delay of any breach affecting your data, with what you need to tell the Board and your employees.</li>
          <li>When you leave CLOR, ask us for an export of your records and for the rest to be deleted, apart from what the law makes us keep.</li>
        </ul>
        </div>
      </section>

      {mayEdit && recording ? <BreachForm onClose={() => setRecording(false)} onSaved={() => { setRecording(false); load(); }} /> : null}
      </div>
    </div>
  );
}

function BreachRow({ b, onChanged, mayEdit }) {
  const [recording, setRecording] = useState(false);
  const [names, setNames] = useState({});
  const [contact, setContact] = useState({ employeeId: '', method: 'PHONE', reference: '' });
  const pending = b.pending || [];
  const unsent = pending.filter((p) => p.status === 'UNSENT').length;
  const canClose = !pending.length && b.boardIntimatedAt && b.boardReportAt;
  const openContact = async () => {
    try {
      const people = await listEmployees();
      setNames(Object.fromEntries(people.map((p) => [p.id, [p.name, p.code].filter(Boolean).join(' · ')])));
    } catch {
      notify.error('Could not load employee names. Try again.');
      return;
    }
    setContact({ employeeId: pending[0]?.employeeId || '', method: 'PHONE', reference: '' });
    setRecording(true);
  };
  const [busy, setBusy] = useState(false);
  const run = async (fn, ok) => {
    setBusy(true);
    try {
      const r = await fn();
      notify.success(ok(r));
      onChanged();
    } catch (e) {
      notify.error(errorWords(e, 'do that'));
    } finally {
      setBusy(false);
    }
  };
  const tell = async () => {
    if (!(await confirmDialog({ title: `Email up to ${unsent} people awaiting notice?`, message: 'Each gets what happened, when, what it may mean, what was done, what they can do, and your privacy contact.', confirmLabel: 'Send' }))) return;
    run(() => notifyBreach(b.id), (r) => `Sent to ${r.sent}.${r.noEmail.length ? ` ${r.noEmail.length} have no email address: tell them another way (${r.noEmail.slice(0, 5).map((x) => x.name).join(', ')}${r.noEmail.length > 5 ? '…' : ''}).` : ''}`);
  };
  const now = () => new Date().toISOString();
  return (
    <li className="space-y-1 py-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span>{b.title}</span>
        <span className={`ui-pill ${b.status === 'CLOSED' ? 'ui-pill-neutral' : 'ui-pill-warn'}`}>{b.status === 'CLOSED' ? 'Closed' : 'Open'}</span>
        {b.boardReportLate ? <span className="ui-pill ui-pill-neg">Board report overdue</span> : null}
      </div>
      <p className="ui-caption">Found {fmt(b.discoveredAt)} · {b.affected} people · {b.categories}</p>
      <p className="ui-caption">
        Board: {b.boardIntimatedAt ? `told ${fmt(b.boardIntimatedAt)}` : 'not told yet'} · report {b.boardReportAt ? `sent ${fmt(b.boardReportAt)}` : `due by ${fmt(b.boardReportDue)}`}{b.boardReference ? ` · ref ${b.boardReference}` : ''} · People: {b.notifiedCount || 0} of {b.affected} notified
      </p>
      {pending.length > 0 && b.status === 'OPEN' ? (
        <p className="ui-caption">{pending.length} awaiting notification. Record another method if email is unavailable or fails.</p>
      ) : null}
      {mayEdit && recording && b.status === 'OPEN' && pending.length > 0 ? (
        <form className="space-y-2" onSubmit={(event) => {
          event.preventDefault();
          run(() => updateBreach(b.id, { contact }), () => {
            setRecording(false);
            return 'Notification recorded.';
          });
        }}>
          <label className="block"><span className="ui-label">Person notified</span>
            <select required className="ui-input w-full" value={contact.employeeId} onChange={(e) => setContact({ ...contact, employeeId: e.target.value })}>
              {pending.map((p) => <option key={p.employeeId} value={p.employeeId}>{names[p.employeeId] || p.employeeId} · {p.status.toLowerCase()}</option>)}
            </select>
          </label>
          <label className="block"><span className="ui-label">How you notified them</span>
            <select className="ui-input w-full" value={contact.method} onChange={(e) => setContact({ ...contact, method: e.target.value })}>
              <option value="PHONE">Phone</option><option value="IN_PERSON">In person</option><option value="POST">Post</option><option value="OTHER">Other</option>
            </select>
          </label>
          <label className="block"><span className="ui-label">Evidence reference</span>
            <input className="ui-input w-full" required minLength={3} maxLength={240} placeholder="Receipt or contact log reference" value={contact.reference} onChange={(e) => setContact({ ...contact, reference: e.target.value })} />
          </label>
          <button type="submit" className="ui-btn ui-btn-secondary ui-btn-sm" disabled={busy || contact.reference.trim().length < 3}>Save notification</button>
          <button type="button" className="ui-btn ui-btn-ghost ui-btn-sm" onClick={() => setRecording(false)}>Cancel</button>
        </form>
      ) : null}
      {mayEdit && b.status === 'OPEN' ? (
        <div className="flex flex-wrap gap-2">
          <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" disabled={busy || !unsent} onClick={tell}>Tell affected people</button>
          {pending.length && !recording ? <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" onClick={openContact} disabled={busy}>Record other notification</button> : null}
          {!b.boardIntimatedAt ? <button type="button" className="ui-btn ui-btn-ghost ui-btn-sm" disabled={busy} onClick={() => run(() => updateBreach(b.id, { boardIntimatedAt: now() }), () => 'Board intimation noted.')}>Board told now</button> : null}
          {b.boardIntimatedAt && !b.boardReportAt ? <button type="button" className="ui-btn ui-btn-ghost ui-btn-sm" disabled={busy} onClick={() => { const ref = window.prompt('Board reference, if any') || null; run(() => updateBreach(b.id, { boardReportAt: now(), boardReference: ref }), () => 'Board report noted.'); }}>Report sent now</button> : null}
          <button type="button" className="ui-btn ui-btn-ghost ui-btn-sm" disabled={busy || !canClose} onClick={() => run(() => updateBreach(b.id, { status: 'CLOSED' }), () => 'Closed.')}>Close</button>
        </div>
      ) : null}
    </li>
  );
}

function BreachForm({ onClose, onSaved }) {
  const [people, setPeople] = useState([]);
  const [f, setF] = useState({ title: '', description: '', discoveredAt: new Date().toISOString().slice(0, 16), categories: [], employeeIds: [], everyone: false, consequences: '', mitigation: '', stepsForPeople: '' });
  useEffect(() => { listEmployees().then(setPeople).catch(() => setPeople([])); }, []);
  const [saving, runSave] = useSaving();
  const [dirty] = useDirty(f);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const submit = (e) => {
    e.preventDefault();
    return runSave(async () => {
      try {
        await recordBreach({ ...f, discoveredAt: new Date(f.discoveredAt).toISOString(), employeeIds: f.everyone ? people.map((p) => p.id) : f.employeeIds });
        notify.success('Recorded. Tell the Board and the affected people next.');
        onSaved();
      } catch (err) {
        notify.error(errorWords(err, 'record it'));
      }
    });
  };
  return (
    <Drawer open onClose={onClose} title="Record a breach" widthClass="w-[min(42rem,96vw)]" dirty={dirty} actions={<><button type="button" className="ui-btn ui-btn-secondary" onClick={onClose}>Cancel</button><Button variant="primary" loading={saving} type="submit" form="breach-form">Record</Button></>}>
      <form id="breach-form" onSubmit={submit} className="grid gap-3" aria-busy={saving || undefined}>
        <label className="block"><span className="ui-label">What happened, in a line *</span><input className="ui-input w-full" required maxLength={160} value={f.title} onChange={set('title')} /></label>
        <label className="block"><span className="ui-label">Details *</span><textarea className="ui-input w-full" rows={3} required value={f.description} onChange={set('description')} /></label>
        <label className="block"><span className="ui-label">When you became aware *</span><input type="datetime-local" className="ui-input w-full" required value={f.discoveredAt} onChange={set('discoveredAt')} /></label>
        <fieldset><legend className="ui-label">Data involved *</legend>
          <div className="flex flex-wrap gap-3 text-sm">{CATEGORIES.map((c) => <label key={c} className="flex items-center gap-1.5"><input type="checkbox" checked={f.categories.includes(c)} onChange={(e) => setF({ ...f, categories: e.target.checked ? [...f.categories, c] : f.categories.filter((x) => x !== c) })} /> {c}</label>)}</div>
        </fieldset>
        <fieldset><legend className="ui-label">Who is affected</legend>
          <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={f.everyone} onChange={(e) => setF({ ...f, everyone: e.target.checked })} /> Everyone ({people.length})</label>
          {!f.everyone ? (
            <div className="mt-1"><TickList ariaLabel="Affected employees" scroll value={f.employeeIds} onChange={(ids) => setF({ ...f, employeeIds: ids })}
              options={people.map((p) => ({ value: p.id, label: `${p.name}${p.code ? ` · ${p.code}` : ''}` }))} /></div>
          ) : null}
        </fieldset>
        <label className="block"><span className="ui-label">What it may mean for them *</span><textarea className="ui-input w-full" rows={2} required value={f.consequences} onChange={set('consequences')} /></label>
        <label className="block"><span className="ui-label">What has been done *</span><textarea className="ui-input w-full" rows={2} required value={f.mitigation} onChange={set('mitigation')} /></label>
        <label className="block"><span className="ui-label">What they can do *</span><textarea className="ui-input w-full" rows={2} required value={f.stepsForPeople} onChange={set('stepsForPeople')} /></label>
      </form>
    </Drawer>
  );
}
