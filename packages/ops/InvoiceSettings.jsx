import { inr } from './money';
import { renewalRunWords, plural } from './invoiceSettingsText';
import React, { useCallback, useEffect, useState } from 'react';

import { confirmDialog, notify } from '@ui/components/ui/notify';
import { PageHead, Panel } from '../../apps/admin/src/screens/wsKit';
import { opsBooksChoices, opsInvoicing, opsPreviewReminders, opsRenewals, opsRunRenewals, opsSaveBooksLink, opsSaveInvoicing, opsSaveSelfServe, opsTestBooks } from './api';
import { PageFeedback, Pager, Err, ErrorSummary, FieldMsg, Loading, day, fieldErr, may, errorWords } from './kit';
import { Button } from '@ui/components/ui/Primitives';

/**
 * Invoice settings (server: routes/opsInvoices.ts, billing/invoicing.ts).
 * How CLOR's invoices are numbered and worded, where the seller details and
 * the way to pay come from, and the CLOR Books connector (roadmap item 10):
 * which of CLOR's own Books companies receives each issued invoice as a
 * draft, switched on when CLOR is ready (a CA, the GSTIN). Nothing is in code.
 */
function Field({ id, label, hint, children }) {
  return (
    <div className="grid gap-1 content-start">
      <label htmlFor={id} className="text-sm font-semibold">
        {label}
      </label>
      {children}
      {hint ? <span className="ws-card-blurb">{hint}</span> : null}
    </div>
  );
}
/* Every problem at once, in a summary that takes the focus; `list` is { field: message } or a list from the server. */
const Problems = ({ list }) => <ErrorSummary errors={Array.isArray(list) ? Object.fromEntries(list.map((m, i) => [`p${i}`, m])) : list} />;
export function InvoiceSettings({ role, openTax, openPayments, openTemplates, openCustomer }) {
  const [s, setS] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    opsInvoicing()
      .then((r) => (setS(r), setError('')))
      .catch((e) => setError(errorWords(e, 'load the invoice settings')));
  }, []);
  useEffect(load, [load]);
  if (!s) return <PageFeedback title="Invoice settings" error={error} onRetry={load} />;
  const mayChange = may(role, 'BILLING');
  return (
    <>
      <PageHead crumbs={['Billing and setup']} title="Invoice settings" counts={`Next invoice: ${s.nextNumber}`} />
      <div className="ops-invoice-settings">
        <Numbering s={s} mayChange={mayChange} onSaved={load} />
        <Renewals s={s} mayChange={mayChange} onSaved={load} openCustomer={openCustomer} />
        <Reminders s={s} mayChange={mayChange} openTemplates={openTemplates} />
        <SelfServeSeats s={s} mayChange={mayChange} onSaved={load} />
        <Panel title="Seller and how customers pay">
          <dl className="ops-seller-details">
            <dt className="ws-item-sub">GST</dt>
            <dd>
              {s.gst.registered ? `Registered, GSTIN ${s.gst.gstin}, SAC ${s.gst.sac}, ${s.gst.ratePercent}%. Invoices are tax invoices.` : 'Not registered yet: invoices carry no GST.'}{' '}
              <button type="button" className="ws-name-link" onClick={openTax}>
                Change under Billing and setup, Tax
              </button>
            </dd>
            <dt className="ws-item-sub">Legal name</dt>
            <dd>{s.gst.legalName || 'CLOR Applications Private Limited (set it under Billing and setup, Tax)'}</dd>
            <dt className="ws-item-sub">Way to pay</dt>
            <dd>
              {s.manualPayments ? 'UPI QR and bank account, from Manual: UPI and bank transfer.' : 'Not set up: invoices show no UPI QR or bank account.'}{' '}
              {s.online?.available ? `Customers can also pay online through ${s.online.gateway === 'razorpay' ? 'Razorpay' : 'Cashfree'}: card, UPI or netbanking.` : 'Online payment is off: turn on Razorpay or Cashfree to let customers pay by card.'}{' '}
              <button type="button" className="ws-name-link" onClick={openPayments}>
                {s.manualPayments ? 'Change under Billing and setup, Payments' : 'Set it up under Billing and setup, Payments'}
              </button>
            </dd>
          </dl>
        </Panel>
        <BooksConnector s={s} mayChange={mayChange} onSaved={load} />
      </div>
    </>
  );
}

function Numbering({ s, mayChange, onSaved }) {
  const [f, setF] = useState({ prefix: s.prefix, nextNumber: String(s.nextNumberValue), dueDays: String(s.dueDays), address: s.address || '', footer: s.footer || '' });
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState([]);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: k === 'prefix' ? e.target.value.toUpperCase() : e.target.value }));
  const preview = `${f.prefix || 'CLOR'}/${s.financialYear}/${String(Number(f.nextNumber) || 1).padStart(4, '0')}`;
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    setProblems([]);
    try {
      const body = { prefix: f.prefix, dueDays: Number(f.dueDays), address: f.address.trim() || null, footer: f.footer.trim() || null };
      if (Number(f.nextNumber) !== s.nextNumberValue) body.nextNumber = Number(f.nextNumber);
      await opsSaveInvoicing(body);
      notify.success('Saved.');
      onSaved();
    } catch (err) {
      setProblems(err?.data?.problems?.length ? err.data.problems : [errorWords(err, 'save the numbering')]);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel title="Numbering and wording">
      <form className="grid gap-5" onSubmit={save}>
        <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(10rem, 1fr))' }}>
          <Field id="inv-prefix" label="Prefix" hint="1 to 6 capital letters or digits.">
            <input id="inv-prefix" className="ui-input ui-mono" maxLength={6} disabled={!mayChange} value={f.prefix} onChange={set('prefix')} />
          </Field>
          <Field id="inv-next" label="Next number" hint={`The next one issued is ${preview}. It starts again at 1 each April.`}>
            <input id="inv-next" className="ui-input ui-num" inputMode="numeric" disabled={!mayChange} value={f.nextNumber} onChange={set('nextNumber')} />
          </Field>
          <Field id="inv-due" label="Payment due in, days">
            <input id="inv-due" className="ui-input ui-num" inputMode="numeric" disabled={!mayChange} value={f.dueDays} onChange={set('dueDays')} />
          </Field>
        </div>
        <Field id="inv-address" label="CLOR’s address on invoices">
          <textarea id="inv-address" className="ui-input" rows={3} disabled={!mayChange} value={f.address} onChange={set('address')} />
        </Field>
        <Field id="inv-footer" label="Line at the foot of every invoice (optional)" hint="For example: Questions about this invoice? Write to billing@clor.in.">
          <textarea id="inv-footer" className="ui-input" rows={2} disabled={!mayChange} value={f.footer} onChange={set('footer')} />
        </Field>
        <Problems list={problems} />
        {mayChange ? (
          <div>
            <Button plain className="ws-btn ws-btn--primary" loading={busy} type="submit">
              Save numbering
            </Button>
            <span className="ws-card-blurb" style={{ marginLeft: 12 }}>
              Asks for a code from your authenticator app.
            </span>
          </div>
        ) : null}
      </form>
    </Panel>
  );
}

/**
 * Renewal invoices (server: billing/renewals.ts): on, how many days before a
 * paid period ends, what is coming up, and Issue now.
 */
function Renewals({ s: settings, mayChange, onSaved, openCustomer }) {
  const s = { ...settings, renewals: settings.renewals || { on: true, daysBefore: 7 } };
  const [on, setOn] = useState(s.renewals.on);
  const [days, setDays] = useState(String(s.renewals.daysBefore));
  const [busy, setBusy] = useState('');
  const [problems, setProblems] = useState([]);
  const [list, setList] = useState(null);
  const [listError, setListError] = useState('');
  const [page, setPage] = useState(0);
  const [excluded, setExcluded] = useState([]);
  const [more, setMore] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const loadList = () => setRefresh(n => n + 1);
  useEffect(() => {
    let current = true;
    setList(null);
    setListError('');
    opsRenewals(page)
      .then(r => {
        if (!current) return;
        setList(r.upcoming);
        setMore(Boolean(r.more));
      })
      .catch(e => { if (current) setListError(errorWords(e, 'load the renewals coming up')); });
    return () => { current = false; };
  }, [page, refresh]);
  const changed = on !== s.renewals.on || Number(days) !== s.renewals.daysBefore;
  const save = async (e) => {
    e.preventDefault();
    if (on && !s.renewals.on) {
      const ok = await confirmDialog({
        title: 'Turn on renewal invoices?',
        message: `This applies to every customer on every page. Within six hours CLOR will issue and email eligible invoices due in the next ${plural(Number(days), 'day')} or already due. Fully covered periods renew without an invoice. Issued invoices can only be cancelled.`,
        confirmLabel: 'Turn on renewal invoices',
        tone: 'primary',
      });
      if (!ok) return;
    }
    setBusy('save');
    setProblems([]);
    try {
      await opsSaveInvoicing({ renewalsOn: on, renewalDaysBefore: Number(days) });
      notify.success(on ? `Renewal invoices go out ${days} ${Number(days) === 1 ? 'day' : 'days'} before each period ends.` : 'Renewal invoices are off. Finance drafts each one by hand.');
      onSaved();
      loadList();
    } catch (err) {
      setProblems(err?.data?.problems?.length ? err.data.problems : [errorWords(err, 'save the renewal settings')]);
    } finally {
      setBusy('');
    }
  };
  const canIssue = r => r.dueNow && !r.priceCheck && !r.invoice && !r.covered && !r.paused && r.version && r.total > 0;
  const dueRows = (list || []).filter(r => canIssue(r) && !excluded.includes(r.accountId));
  const runNow = async () => {
    if (busy || !dueRows.length) return;
    const reviewed = dueRows.map(({ accountId, version, renewsOn, total }) => ({ accountId, version, renewsOn, total }));
    const words = renewalRunWords(dueRows);
    if (!(await confirmDialog({ ...words, tone: 'primary' }))) return;
    setBusy('run');
    setProblems([]);
    try {
      const r = await opsRunRenewals(reviewed);
      if (r.issued) notify.success(`${plural(r.issued, 'renewal invoice')} issued.`);
      const failures = (r.failed || []).map(f => f.reason);
      if (r.skipped) failures.push('Some renewals changed during the run. Check the updated list and any saved drafts before issuing again.');
      setProblems(failures);
    } catch (err) {
      setProblems([err?.status === 409
        ? 'Renewals changed. Check the refreshed dates, amounts and invoice status before confirming again.'
        : 'Could not confirm the result. Check Invoices for each customer before trying again.']);
    } finally {
      loadList();
      setBusy('');
    }
  };
  const due = dueRows.length;
  const unpriced = list?.filter(r => r.priceCheck).length ?? 0;
  return (
    <Panel title="Renewal invoices">
      <form className="grid gap-5" onSubmit={save}>
        <p className="ws-card-blurb">
          CLOR uses the price on the renewal date. If the plan and add-ons are fully covered, no invoice is due.
          Paid add-ons can still be billed during a free month. Plans set to end skip renewal.
        </p>
        <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(12rem, 1fr))', alignItems: 'end' }}>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={on} disabled={!mayChange} onChange={(e) => setOn(e.target.checked)} />
            Issue renewal invoices automatically and email the account owner
          </label>
          <Field id="renew-days" label="Days before the period ends">
            <input id="renew-days" className="ui-input ui-num" inputMode="numeric" disabled={!mayChange || !on} value={days} onChange={(e) => setDays(e.target.value.replace(/\D/g, '').slice(0, 2))} style={{ maxWidth: '8rem' }} />
          </Field>
        </div>
        {listError ? (
          <Err onRetry={loadList}>{listError}</Err>
        ) : list === null ? (
          <Loading />
        ) : list.length ? (
          <>
            {(page > 0 || more) && <p className="ws-card-blurb" role="status">Page {page + 1} · Issue now applies only to this page. Automatic renewals apply to all pages.</p>}
            {mayChange && s.renewals.on && list.some(canIssue) && <p className="ws-card-blurb">
              Choose which invoices to issue now. Unchecking a customer leaves their automatic renewal on.
            </p>}
            {unpriced > 0 && <p role="status" className="ws-notice">
              <strong>On this page · {plural(unpriced, 'renewal')} on hold.</strong> Billing must confirm the regular price after the offer.
              {' '}Until then, automatic invoicing skips the plan and its add-ons. {changed && 'Finish or undo your settings changes before leaving.'}
              <button type="button" className="ws-link" disabled={Boolean(busy)} onClick={loadList}>Refresh prices</button>
            </p>}
            <ul className="ws-list" aria-label="Renewals in the next 30 days">
              {list.map((r) => (
                <li key={r.accountId} className="ws-item" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
                  {mayChange && s.renewals.on && canIssue(r) && <input type="checkbox" disabled={Boolean(busy)}
                    aria-label={`Issue now for ${r.name} · ${inr(r.total)}`} checked={!excluded.includes(r.accountId)}
                    onChange={e => setExcluded(e.target.checked ? excluded.filter(id => id !== r.accountId) : [...excluded, r.accountId])} />}
                  <span className="ws-item-text">
                    <span className="ws-item-title">{r.name}</span>
                    <span className="ws-item-sub">
                      {r.planName}, {r.interval === 'year' ? 'yearly' : 'monthly'} · renews {day(r.renewsOn)}
                    </span>
                  </span>
                  <span className="ws-item-sub">
                    {r.priceCheck ? <>
                      {r.invoice?.status === 'DRAFT' ? 'Regular price missing · Keep draft unissued' : 'Regular price missing'}
                      {openCustomer && <span className="block"><button type="button" className="ws-link" disabled={Boolean(busy) || changed}
                        aria-label={`Check subscription for ${r.name}`} onClick={() => openCustomer(r.accountId)}>Check subscription</button></span>}
                    </> : r.invoice ? (r.invoice.status === 'VOID' ? 'Invoice cancelled' : r.invoice.status === 'DRAFT' ? 'Draft saved' : `Invoice ${r.invoice.number}`)
                      : r.paused ? 'Access paused' : r.covered ? 'Covered by offer · No invoice'
                        : !r.version || !r.total ? 'Check price with Billing' : `${inr(r.total)} · ${r.dueNow ? 'Due now' : 'Not yet'}`}
                  </span>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="ws-card-blurb">{page ? 'No renewals remain on this page.' : 'No paid subscription renews in the next 30 days.'}</p>
        )}
        {list && !busy && <Pager page={page} hasMore={more} onPage={next => { setProblems([]); setPage(next); }} />}
        <Problems list={problems} />
        {mayChange ? (
          <div className="flex flex-wrap items-center gap-3">
            <Button plain className="ws-btn" loading={busy === 'save'} disabled={Boolean(busy) || !changed || (on && !/^\d{1,2}$/.test(days))} type="submit">
              Save renewals
            </Button>
            {s.renewals.on ? (
              <Button plain className="ws-btn ws-btn--quiet" loading={busy === 'run'} disabled={Boolean(busy) || !due} onClick={runNow}>
                {due ? `Issue ${plural(due, 'selected invoice')}` : list === null ? 'Issue invoices' : list.some(canIssue) ? 'Select invoices' : unpriced ? 'Check prices first' : page || more ? 'Nothing due on this page' : 'Nothing due now'}
              </Button>
            ) : null}
          </div>
        ) : null}
      </form>
    </Panel>
  );
}

/**
 * Payment reminders (server: the reminder schedule in billing): off until
 * someone turns it on, which days around the due date a reminder goes, and
 * after how many CLOR stops. What turning it on would do today is said before
 * saving, because it emails customers.
 */
const NO_REMINDERS = { on: false, daysBefore: [3], onDueDate: true, daysAfter: [3, 7, 14], cap: 4, since: null };
const daysText = (list) => (list || []).join(', ');
const sameDays = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
/* "7, 3" as numbers; null when something in it is not a whole number. */
const daysIn = (text) => {
  const parts = text.split(/[\s,]+/).filter(Boolean);
  return parts.every((p) => /^\d{1,3}$/.test(p)) ? parts.map(Number) : null;
};

function Reminders({ s: settings, mayChange, openTemplates }) {
  // Keep the basis of unsaved edits even if another panel reloads its settings.
  const [source, setSource] = useState(settings);
  const saved = { ...NO_REMINDERS, ...source.reminders };
  const [preview, setPreview] = useState(null);
  const [recheck, setRecheck] = useState('');
  const [outcome, setOutcome] = useState('');
  const [on, setOn] = useState(saved.on);
  const [before, setBefore] = useState(daysText(saved.daysBefore));
  const [onDue, setOnDue] = useState(saved.onDueDate);
  const [after, setAfter] = useState(daysText(saved.daysAfter));
  const [cap, setCap] = useState(String(saved.cap));
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState([]);
  const b = daysIn(before);
  const a = daysIn(after);
  const changed = on !== saved.on || onDue !== saved.onDueDate || Number(cap) !== saved.cap || !b || !a || !sameDays(b, saved.daysBefore) || !sameDays(a, saved.daysAfter);
  const locked = busy || Boolean(recheck);
  const changedElsewhere = recheck === 'conflict';
  const reload = async (reason) => {
    setBusy(true);
    try {
      const current = await opsInvoicing();
      const rules = current?.reminders;
      if (!rules || !current.reminderRevision) throw new Error('Missing schedule');
      const matches = rules.on === on && rules.onDueDate === onDue && rules.cap === Number(cap)
        && b && a && sameDays([...b].sort((x, y) => y - x), rules.daysBefore) && sameDays([...a].sort((x, y) => x - y), rules.daysAfter);
      setSource(current);
      setOn(rules.on);
      setOnDue(rules.onDueDate);
      setBefore(daysText(rules.daysBefore));
      setAfter(daysText(rules.daysAfter));
      setCap(String(rules.cap));
      setRecheck('');
      setProblems([]);
      setPreview(null);
      setOutcome(reason === 'conflict' ? 'Latest schedule loaded. Review any changes before saving.' :
        !matches ? 'The saved schedule differs from your changes. Check the current rules below.' :
          reason === 'saved' ? 'Reminder schedule saved.' : 'The saved schedule matches your changes.');
    } catch {
      setRecheck(reason);
      setProblems(['Could not check the saved schedule. Check it again before making another change.']);
    } finally {
      setBusy(false);
    }
  };
  const save = async (e) => {
    e.preventDefault();
    if (locked || !changed || !mayChange) return;
    const wrong = {};
    if (!b || b.length > 3 || b.some((d) => d < 1 || d > 30)) wrong.before = 'Days before the due date: up to three numbers, each from 1 to 30.';
    if (!a || a.length > 4 || a.some((d) => d < 1 || d > 60)) wrong.after = 'Days after the due date: up to four numbers, each from 1 to 60.';
    if (!/^[1-6]$/.test(cap)) wrong.cap = 'Stop after this many reminders: a number from 1 to 6.';
    setProblems(wrong);
    if (Object.keys(wrong).length) return;
    const rules = { remindersOn: on, reminderDaysBefore: b, reminderOnDueDate: onDue, reminderDaysAfter: a, reminderCap: Number(cap) };
    setBusy(true);
    setOutcome('');
    try {
      if (!source.reminderRevision) {
        setRecheck('conflict');
        setProblems(['Reload the schedule to check the current settings.']);
        return;
      }
      if (!preview) {
        const result = await opsPreviewReminders({ ...rules, revision: source.reminderRevision });
        if (!result?.review || !result.day || ![result.before, result.due, result.after, result.count].every(n => Number.isInteger(n) && n >= 0)
          || result.before + result.due + result.after !== result.count) throw new Error('Could not verify the schedule.');
        setPreview(result);
        return;
      }
      const response = await opsSaveInvoicing({ ...rules, reminderReview: preview.review });
      if (response?.ok !== true) throw new Error('Missing confirmation');
      await reload('saved');
    } catch (err) {
      setPreview(null);
      if (err.status === 409) {
        setRecheck('conflict');
        setProblems(['The schedule or matching invoices changed. Reload the schedule before deciding. This replaces your edits.']);
      } else if (preview && (!err.status || err.status === 408 || err.status >= 500)) {
        setRecheck('uncertain');
        setProblems(['The save was interrupted. Check the saved schedule before trying again. This replaces your edits.']);
      } else setProblems(err?.data?.problems?.length ? err.data.problems : [errorWords(err, preview ? 'save the reminders' : 'review the schedule')]);
    } finally {
      setBusy(false);
    }
  };
  const off = !mayChange || !on || locked;
  return (
    <Panel title="Reminders">
      <form aria-label="Automatic invoice reminders" className="grid gap-5" onSubmit={save}
        onChange={() => { setPreview(null); setOutcome(''); setProblems([]); }}>
        <p className="ws-notice">Saved schedule · {saved.on ? 'On' : 'Off'}. {saved.since
          ? `First enabled on ${day(saved.since)}. Restarting can include unpaid invoices issued during a pause.`
          : 'The first switch-on excludes invoices already issued.'}</p>
        {outcome && <p role="status">{outcome}</p>}
        <p className="ws-card-blurb">
          To stop reminders for one customer invoice, open that invoice. This schedule affects every CLOR customer.{' '}
          {openTemplates ? (
            <button type="button" className="ws-link" onClick={openTemplates}>
              See the wording
            </button>
          ) : null}
        </p>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={on} disabled={!mayChange || locked} onChange={(e) => setOn(e.target.checked)} />
          Remind customers automatically
        </label>
        <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(12rem, 100%), 1fr))' }}>
          <Field id="remind-before" label="Days before the due date" hint="Up to three, with commas: 7, 3. Leave empty for none.">
            <input id="remind-before" className="ui-input ui-num" inputMode="numeric" disabled={off} value={before} onChange={(e) => setBefore(e.target.value)} {...fieldErr(problems, 'before', 'remind')} />
            <FieldMsg errors={problems} k="before" idBase="remind" />
          </Field>
          <Field id="remind-after" label="Days after the due date" hint="Up to four, with commas: 3, 7, 14. Leave empty for none.">
            <input id="remind-after" className="ui-input ui-num" inputMode="numeric" disabled={off} value={after} onChange={(e) => setAfter(e.target.value)} {...fieldErr(problems, 'after', 'remind')} />
            <FieldMsg errors={problems} k="after" idBase="remind" />
          </Field>
          <Field id="remind-cap" label="Stop after this many reminders" hint="From 1 to 6 for one invoice.">
            <input id="remind-cap" className="ui-input ui-num" inputMode="numeric" disabled={off} value={cap} onChange={(e) => setCap(e.target.value.replace(/\D/g, '').slice(0, 1))} style={{ maxWidth: '8rem' }} {...fieldErr(problems, 'cap', 'remind')} />
            <FieldMsg errors={problems} k="cap" idBase="remind" />
          </Field>
        </div>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={onDue} disabled={off} onChange={(e) => setOnDue(e.target.checked)} />
          On the due date
        </label>
        {preview && <div className="ws-notice grid gap-2" role="status">
          {on ? <>
            <strong>{preview.count === preview.limit ? 'At least ' : ''}{preview.count} {preview.count === 1 ? 'invoice matches' : 'invoices match'} the proposed schedule for {day(preview.day)} (India)</strong>
            {preview.count > 0 && <dl className="grid grid-cols-3 gap-2">
              {[['Before due', preview.before], ['On due date', preview.due], ['After due', preview.after]].map(([label, value]) =>
                <div key={label} className="flex flex-col-reverse justify-end">
                  <dt>{label}</dt><dd className="text-lg font-semibold tabular-nums">{value}</dd>
                </div>)}
            </dl>}
            {!onDue && !b.length && !a.length && <p>No days selected. This schedule has no automatic reminders.</p>}
            {preview.count === preview.limit && <p>Showing the first {preview.limit} matches. Later runs may reach more customers.</p>}
            <p>Includes reminders still due from yesterday. CLOR checks payment and contact choices again before emailing between 9 am and 7 pm India time.</p>
            <p>This preview sends nothing. Saving applies the schedule across CLOR.</p>
          </> : <>
            <strong>Pause automatic invoice reminders across CLOR?</strong>
            <p>Unsent automatic reminders will be checked before delivery. Invoice copies and manual reminders are separate. Emails already sent cannot be recalled.</p>
          </>}
        </div>}
        <Problems list={problems} />
        {mayChange && <div className="flex flex-wrap items-center gap-3">
          {recheck ? <Button plain className="ws-btn" loading={busy} type="button" onClick={() => reload(recheck)}>
            {changedElsewhere ? 'Reload schedule' : 'Check saved schedule'}
          </Button> : <>
            <Button plain className="ws-btn" loading={busy} disabled={!changed || busy} type="submit">
              {preview ? on ? 'Save reminders' : 'Pause reminders' : 'Review schedule'}
            </Button>
            {preview && <button type="button" className="ws-link" disabled={busy} onClick={() => setPreview(null)}>Cancel review</button>}
          </>}
        </div>}
      </form>
    </Panel>
  );
}

/**
 * Seats customers add themselves (server: billing/selfServe.ts): off until
 * switched on. On, a customer on an active paid plan priced by the user or
 * the employee adds seats from Workspace; they work at once and a prorated
 * invoice is issued, due in the days to pay. Unpaid by then, that invoice is
 * cancelled and those seats come off by themselves.
 */
const NO_SELF_SERVE = { on: false, maxPerChange: 20, payDays: 14 };
function SelfServeSeats({ s: settings, mayChange, onSaved }) {
  const saved = { ...NO_SELF_SERVE, ...(settings.selfServe || {}) };
  const [on, setOn] = useState(saved.on);
  const [max, setMax] = useState(String(saved.maxPerChange));
  const [daysToPay, setDaysToPay] = useState(String(saved.payDays));
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState([]);
  const changed = on !== saved.on || Number(max) !== saved.maxPerChange || Number(daysToPay) !== saved.payDays;
  const save = async (e) => {
    e.preventDefault();
    const wrong = {};
    if (!/^\d{1,3}$/.test(max) || Number(max) < 1 || Number(max) > 500) wrong.max = 'At most at a time: a number from 1 to 500.';
    if (!/^\d{1,2}$/.test(daysToPay) || Number(daysToPay) < 3 || Number(daysToPay) > 30) wrong.days = 'Days to pay: a number from 3 to 30.';
    setProblems(wrong);
    if (Object.keys(wrong).length) return;
    setBusy(true);
    try {
      await opsSaveSelfServe({ on, maxPerChange: Number(max), payDays: Number(daysToPay) });
      notify.success(on ? 'Customers can add seats themselves.' : 'Customers ask CLOR to add seats.');
      onSaved();
    } catch (err) {
      setProblems(err?.data?.problems?.length ? err.data.problems : [errorWords(err, 'save the seat settings')]);
    } finally {
      setBusy(false);
    }
  };
  const off = !mayChange || !on;
  return (
    <Panel title="Seats customers add themselves">
      <form className="grid gap-5" onSubmit={save}>
        <p className="ws-card-blurb">
          A customer on an active paid plan, priced by the user or the employee, with nothing overdue, adds seats from the Admin center. They work at once, and an invoice for the rest of the paid period is issued and emailed. If it is not paid within the days to pay, it is cancelled and those seats come off. Removing seats, apps and refunds stay with CLOR.
        </p>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={on} disabled={!mayChange} onChange={(e) => setOn(e.target.checked)} />
          Let customers add seats themselves
        </label>
        <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(12rem, 1fr))' }}>
          <Field id="seats-max" label="At most at a time" hint="From 1 to 500. More than this is a request to CLOR.">
            <input id="seats-max" className="ui-input ui-num" inputMode="numeric" disabled={off} value={max} onChange={(e) => setMax(e.target.value.replace(/\D/g, '').slice(0, 3))} style={{ maxWidth: '8rem' }} {...fieldErr(problems, 'max', 'seats')} />
            <FieldMsg errors={problems} k="max" idBase="seats" />
          </Field>
          <Field id="seats-days" label="Days to pay" hint="From 3 to 30. Then the seats come off.">
            <input id="seats-days" className="ui-input ui-num" inputMode="numeric" disabled={off} value={daysToPay} onChange={(e) => setDaysToPay(e.target.value.replace(/\D/g, '').slice(0, 2))} style={{ maxWidth: '8rem' }} {...fieldErr(problems, 'days', 'seats')} />
            <FieldMsg errors={problems} k="days" idBase="seats" />
          </Field>
        </div>
        <Problems list={problems} />
        {mayChange ? (
          <div className="flex flex-wrap items-center gap-3">
            <Button plain className="ws-btn" loading={busy} disabled={!changed} type="submit">
              Save seat settings
            </Button>
            <span className="ws-card-blurb">Asks for a code from your authenticator app.</span>
          </div>
        ) : null}
      </form>
    </Panel>
  );
}

function BooksConnector({ s, mayChange, onSaved }) {
  const b = s.books;
  const [picking, setPicking] = useState(!b.orgId);
  const [search, setSearch] = useState('');
  const [found, setFound] = useState([]);
  const [lookedFor, setLookedFor] = useState(null);
  const [lookError, setLookError] = useState('');
  const [lookAgain, setLookAgain] = useState(0);
  const [pick, setPick] = useState({ accountId: b.accountId || '', orgId: b.orgId || '', branchId: b.branchId || '' });
  const [busy, setBusy] = useState('');
  const [test, setTest] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!picking) return undefined;
    let live = true;
    const asked = search.trim();
    const t = setTimeout(() => {
      opsBooksChoices(asked)
        .then((r) => {
          if (!live) return;
          setLookError('');
          setFound(r.accounts || []);
          setLookedFor(asked);
        })
        .catch((e) => live && setLookError(errorWords(e, 'look up the accounts')));
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [search, picking, lookAgain]);

  const save = async (body, message) => {
    setBusy('save');
    setError('');
    try {
      await opsSaveBooksLink(body);
      notify.success(message);
      setPicking(false);
      onSaved();
    } catch (e) {
      setError(errorWords(e, 'save the Books connector'));
    } finally {
      setBusy('');
    }
  };
  const runTest = async () => {
    setBusy('test');
    try {
      setTest(await opsTestBooks());
    } catch (e) {
      setTest({ ok: false, message: errorWords(e, 'test the Books connection') });
    } finally {
      setBusy('');
    }
  };
  const account = found.find((a) => a.id === pick.accountId);
  const company = account?.companies.find((c) => c.id === pick.orgId);

  return (
    <Panel title="CLOR Books connector">
      <div className="grid gap-5">
        <p className="ws-card-blurb">Each invoice issued here is copied into CLOR’s own company in CLOR Books as a draft, with the same number. Nothing reaches CLOR’s accounts or GST returns until someone checks the draft in Books and saves it.</p>
        <div className="flex items-center gap-3 flex-wrap">
          {b.enabled ? <span className="ws-pill ws-pill--ok">On</span> : <span className="ws-pill ws-pill--off">Off</span>}
          <span>{b.companyName ? `${b.companyName}, branch ${b.branchName || '—'} (account ${b.accountName}${b.accountCode ? `, ${b.accountCode}` : ''})` : 'No Books company chosen yet.'}</span>
        </div>

        {picking && mayChange ? (
          <div className="grid gap-4">
            <Field id="books-search" label="CLOR’s account" hint="Type the account’s name, its company’s name or its account ID.">
              <input id="books-search" className="ui-input" autoComplete="off" value={search} onChange={(e) => setSearch(e.target.value)} />
            </Field>
            {lookError ? (
              <Err onRetry={() => setLookAgain((n) => n + 1)}>{lookError}</Err>
            ) : lookedFor !== search.trim() && !found.length ? (
              search.trim() ? <span className="ws-item-sub" role="status">Looking…</span> : null
            ) : found.length ? (
              <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(12rem, 1fr))' }}>
                <Field id="books-account" label="Account">
                  <select id="books-account" className="ui-input" value={pick.accountId} onChange={(e) => setPick({ accountId: e.target.value, orgId: '', branchId: '' })}>
                    <option value="">Choose</option>
                    {found.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                        {a.code ? ` (${a.code})` : ''}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field id="books-company" label="Company">
                  <select id="books-company" className="ui-input" disabled={!account} value={pick.orgId} onChange={(e) => setPick((p) => ({ ...p, orgId: e.target.value, branchId: '' }))}>
                    <option value="">Choose</option>
                    {(account?.companies || []).map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field id="books-branch" label="Branch">
                  <select id="books-branch" className="ui-input" disabled={!company} value={pick.branchId} onChange={(e) => setPick((p) => ({ ...p, branchId: e.target.value }))}>
                    <option value="">Choose</option>
                    {(company?.branches || []).map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.name}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
            ) : search.trim() ? (
              <span className="ws-item-sub" role="status">No account matches.</span>
            ) : null}
            <div className="flex gap-2">
              <button type="button" className="ws-btn ws-btn--quiet" disabled={!pick.branchId || busy === 'save'} onClick={() => save(pick, 'Books company chosen. Test the connection, then switch it on.')}>
                Use this company
              </button>
              {b.orgId ? (
                <button type="button" className="ws-btn ws-btn--quiet" onClick={() => setPicking(false)}>
                  Cancel
                </button>
              ) : null}
            </div>
          </div>
        ) : null}

        {b.orgId ? (
          <>
            <label className="flex items-start gap-3">
              <input type="checkbox" disabled={!mayChange || busy === 'save'} checked={b.autoSend} onChange={(e) => save({ autoSend: e.target.checked }, e.target.checked ? 'Each invoice now goes to Books when it is issued.' : 'Invoices go to Books only when you send them.')} />
              <span>
                <span className="font-semibold">Send each invoice by itself when it is issued</span>
                <span className="ws-card-blurb" style={{ display: 'block' }}>
                  Off, an invoice goes to Books when someone presses Send to Books on it.
                </span>
              </span>
            </label>
            {test ? (
              <p role="status" className="text-sm" style={{ color: test.ok ? 'rgb(var(--ws-ok))' : 'rgb(var(--ws-danger))' }}>
                {test.message}
              </p>
            ) : null}
            {mayChange ? (
              <div className="flex flex-wrap gap-2">
                <Button plain className="ws-btn ws-btn--quiet" loading={busy === 'test'} onClick={runTest}>
                  Test connection
                </Button>
                <button type="button" className="ws-btn ws-btn--quiet" disabled={busy === 'save'} onClick={() => save({ enabled: !b.enabled }, b.enabled ? 'The connector is off. Nothing more goes to Books.' : 'The connector is on.')}>
                  {b.enabled ? 'Switch off' : 'Switch on'}
                </button>
                {!picking ? (
                  <button type="button" className="ws-btn ws-btn--quiet" onClick={() => setPicking(true)}>
                    Choose another company
                  </button>
                ) : null}
              </div>
            ) : null}
          </>
        ) : null}
        <Err>{error}</Err>
      </div>
    </Panel>
  );
}
