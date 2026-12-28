import { dayText as day, dayTimeText } from '@ui/utils/errorWords';
import PaymentReview from './PaymentReview';
import { useQueueView } from './useQueue';
import { activateWords } from './paymentText';
import React, { useCallback, useEffect, useRef, useState } from 'react';

import { confirmDialog, notify } from '@ui/components/ui/notify';
import { exceptionsFirst } from '@ui/components/ui/ExceptionTag';
import { PageHead, WsDrawer } from '../../apps/admin/src/screens/wsKit';
import { opsActivateProvider, opsPaymentAccounts, opsPaymentEvents, opsPayments, opsProviderMode, opsRecordPayment, opsRetryPaymentEvent, opsSaveProvider, opsTestProvider } from './api';
import { inr, toPaise } from './money';
import { Tabs, PageFeedback, Err, ErrorSummary, FieldMsg, HoldOpen, Loading, errorWords, fieldErr, subWord } from './kit';
import { Button } from '@ui/components/ui/Primitives';

/**
 * Payments (server: routes/opsPayments.ts, billing/providers.ts). How
 * customers pay CLOR, set up here and nowhere else: Cashfree, Razorpay, or
 * manual UPI and bank transfer; Test or Live; which one is active. Keys are
 * typed here once and never shown again, only their last four characters.
 * The Payments log lists every payment event with what became of it, and
 * Record a payment marks a UPI or bank transfer as paid.
 */
const may = (role, ...roles) => role === 'SUPER_ADMIN' || roles.includes(role);
const failedAttempt = event => ['payment.failed', 'PAYMENT_FAILED_WEBHOOK'].includes(event.type);
const Problems = ({ list }) =>
  list?.length ? (
    <ul role="alert" className="text-sm grid gap-1" style={{ color: 'rgb(var(--ws-danger))' }}>
      {list.map((p) => (
        <li key={p}>{p}</li>
      ))}
    </ul>
  ) : null;
function Field({ id, label, hint, children }) {
  return (
    <div className="grid gap-1">
      <label htmlFor={id} className="text-sm font-semibold">
        {label}
      </label>
      {children}
      {hint ? <span className="ws-card-blurb">{hint}</span> : null}
    </div>
  );
}
const errorOf = (e) => ({ message: errorWords(e, 'change the payment provider'), problems: e?.data?.problems || [] });

/* Where each key is found in the provider's own dashboard. */
const HELP = {
  cashfree: {
    lines: 'Cashfree checkout, UPI, cards and netbanking.',
    idLabel: 'App ID',
    secrets: { secretKey: 'Secret key' },
    id: 'In the Cashfree dashboard: Payment Gateway, Developers, API Keys. Switch the dashboard to Test for test keys, or to Live for live keys.',
    secretKey: 'On the same page as the App ID. Cashfree shows it once; if it is lost, generate a new pair there.',
    webhook:
      'In the Cashfree dashboard: Payment Gateway, Developers, Webhooks, Add webhook endpoint. Paste this address. Cashfree signs its events with the secret key above, so there is no separate webhook secret.',
  },
  razorpay: {
    lines: 'Razorpay checkout, UPI, cards and netbanking.',
    idLabel: 'Key ID',
    secrets: { keySecret: 'Key secret', webhookSecret: 'Webhook secret' },
    id: 'In the Razorpay dashboard: Account & Settings, API keys. Test keys start rzp_test_, live keys start rzp_live_.',
    keySecret: 'Shown once, when the key is generated. If it is lost, regenerate the key there and enter both again.',
    webhookSecret: 'A secret you choose when you add the webhook in Razorpay (Account & Settings, Webhooks). Type the same secret here.',
    webhook:
      'In the Razorpay dashboard: Account & Settings, Webhooks, Add new webhook. Paste this address, type a secret of your own and enter the same secret above. Tick payment.captured, payment.failed and the subscription events.',
  },
  manual: { lines: 'Customers pay by UPI or bank transfer; you mark each payment as paid.' },
};

/* In the list, a provider that is simply on wears no tag (DESIGN.md "Status tags"): only the one customers pay
   through, and one switched off, are marked. The drawer keeps the full pill for its one provider. */
function RowStatus({ p }) {
  if (p.enabled && !p.active) return <span className="sr-only">On</span>;
  return <StatusPill p={p} />;
}
function StatusPill({ p }) {
  if (p.active) return <span className="ws-pill ws-pill--ok">Active</span>;
  if (p.enabled) return <span className="ws-pill">On</span>;
  return <span className="ws-pill ws-pill--off">Off</span>;
}
const ModePill = ({ mode }) => (mode === 'LIVE' ? <span className="ws-pill ws-pill--warn">Live</span> : <span className="ws-pill">Test</span>);
function LastTest({ t }) {
  if (!t) return <span className="ws-item-sub">Not tested yet</span>;
  return (
    <span className="text-sm" style={{ color: t.ok ? 'rgb(var(--ws-ok))' : 'rgb(var(--ws-danger))' }}>
      {t.message}
    </span>
  );
}

/* --------------------------------------------------------------- the page */
export function Payments({ role, openCustomer, openInvoice, initialStatus = 'providers', views, accountId, allAccounts }) {
  const [{ tab, filter }, setView] = useQueueView(accountId ? null : views, 'payments', initialStatus,
    ['failed-week', 'failed-attempts', 'REVIEW'].includes(initialStatus) ? { tab: 'log', filter: initialStatus } : { tab: initialStatus === 'log' ? 'log' : 'providers', filter: '' });
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(null);
  const [recording, setRecording] = useState(false);
  const [logKey, setLogKey] = useState(0);
  const load = useCallback(() => {
    opsPayments()
      .then((r) => (setData(r), setError('')))
      .catch((e) => setError(errorWords(e, 'load the payments')));
  }, []);
  useEffect(load, [load]);
  const mayChange = may(role, 'BILLING');
  if (!data) return <PageFeedback title="Payments" error={error} onRetry={load} />;
  const active = data.providers.find((p) => p.active);
  const open = data.providers.find((p) => p.code === editing);

  return (
    <>
      <PageHead
        crumbs={['Billing and setup']}
        title="Payments"
        counts={active ? `Customers pay through ${active.name}${active.mode === 'LIVE' ? ', live' : active.code === 'manual' ? '' : ', in test mode'}` : 'No provider is active: subscriptions are set by hand'}
        actions={
          mayChange ? (
            <button type="button" className="ws-btn ws-btn--primary" onClick={() => setRecording(true)}>
              Record a payment
            </button>
          ) : null
        }
      />
      <Tabs label="Payments" tabs={[['providers', 'Providers'], ['log', 'Payments log']]} value={tab} onChange={tab => setView(v => ({ ...v, tab }))} />
      {!accountId && data.reviewCount > 0 && filter !== 'REVIEW' && <button className="ws-btn ws-btn--quiet" onClick={() => setView({ tab: 'log', filter: 'REVIEW' })}>Needs Finance review ({data.reviewCount})</button>}
      {tab === 'providers' ? (
        <>
          <p className="ws-notice">When Cashfree or Razorpay is the active provider, customers can pay each invoice online on its page (card, UPI or netbanking), and CLOR checks the payment before marking the invoice paid. Nothing is charged on its own: there is no saved card and no automatic charge.</p>
          <div className="ws-table-wrap">
            <table className="ws-table ops-stack">
              <caption className="sr-only">Payment providers</caption>
              <thead>
                <tr>
                  <th>Provider</th>
                  <th>Status</th>
                  <th>Mode</th>
                  <th>Last test</th>
                  <th>
                    <span className="sr-only">Set up</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {exceptionsFirst(data.providers, (p) => !p.enabled).map((p) => (
                  <tr key={p.code}>
                    <td className="ops-primary" style={{ whiteSpace: 'normal' }}>
                      <button type="button" className="ws-name-link" onClick={() => setEditing(p.code)}>
                        {p.name}
                      </button>
                      <div className="ws-item-sub">{HELP[p.code].lines}</div>
                    </td>
                    <td data-label="Status">
                      <RowStatus p={p} />
                    </td>
                    <td data-label="Mode">{p.code === 'manual' ? <span className="ws-item-sub">—</span> : <ModePill mode={p.mode} />}</td>
                    <td data-label="Last test" style={{ whiteSpace: 'normal', maxWidth: 360 }}>
                      <LastTest t={p.lastTest} />
                    </td>
                    <td className="ops-stack-actions">
                      <button type="button" className="ws-btn ws-btn--quiet ws-btn--small" onClick={() => setEditing(p.code)}>
                        {mayChange ? 'Set up' : 'View'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <PaymentsLog accountId={accountId} allAccounts={allAccounts} openInvoice={openInvoice} onReviewed={load} key={logKey + ':' + filter} status={filter} setStatus={filter => setView({ tab: 'log', filter })} mayChange={mayChange} openCustomer={openCustomer} />
      )}
      {open ? <ProviderDrawer key={open.code} p={open} current={active} mayChange={mayChange} onClose={() => setEditing(null)} onChanged={(r) => (r?.providers ? setData((d) => ({ ...d, providers: r.providers })) : load())} /> : null}
      {recording ? (
        <RecordPayment
          onClose={() => setRecording(false)}
          onDone={() => {
            setRecording(false);
            setView({ tab: 'log', filter: '' });
            setLogKey((k) => k + 1);
          }}
        />
      ) : null}
    </>
  );
}

/* ----------------------------------------------------- one provider's setup */
function SecretField({ id, label, hint, saved, value, onChange, disabled }) {
  const [replacing, setReplacing] = useState(!saved);
  return (
    <Field id={id} label={label} hint={hint}>
      {replacing ? (
        <input id={id} className="ui-input" type="password" autoComplete="off" spellCheck={false} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} placeholder={saved ? `Saved, ends in ${saved}` : ''} />
      ) : (
        <div className="flex items-center gap-3">
          <span className="text-sm">
            Saved, ends in <span className="ui-mono">{saved}</span>
          </span>
          {disabled ? null : (
            <button type="button" className="ws-btn ws-btn--quiet ws-btn--small" onClick={() => setReplacing(true)}>
              Replace
            </button>
          )}
        </div>
      )}
    </Field>
  );
}

function CopyField({ id, label, value, hint }) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      notify.success('Webhook address copied.');
    } catch {
      notify.error('Could not copy. Select the address and copy it instead.');
    }
  };
  return (
    <Field id={id} label={label} hint={hint}>
      <div className="flex gap-2">
        <input id={id} className="ui-input" readOnly value={value} onFocus={(e) => e.target.select()} />
        <button type="button" className="ws-btn ws-btn--quiet" onClick={copy}>
          Copy
        </button>
      </div>
    </Field>
  );
}

const idField = (code) => (code === 'cashfree' ? 'appId' : 'keyId');
const emptyKeys = (p, m) => ({ id: p[m]?.[idField(p.code)] || '', secrets: {} });

function ProviderDrawer({ p, current = null, mayChange, onClose, onChanged }) {
  const keyed = p.code !== 'manual';
  const [enabled, setEnabled] = useState(p.enabled);
  const [keys, setKeys] = useState(() => (keyed ? { test: emptyKeys(p, 'test'), live: emptyKeys(p, 'live') } : null));
  const [manual, setManual] = useState(() => (keyed ? null : { upiId: p.manual?.upiId || '', payeeName: p.manual?.payeeName || '', qrImage: p.manual?.qrImage || '', instructions: p.manual?.instructions || '', bank: { accountName: '', accountNumber: '', ifsc: '', bankName: '', branch: '', ...(p.manual?.bank || {}) } }));
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState(null);
  const [live, setLive] = useState(false);
  const fileRef = useRef(null);
  const h = HELP[p.code];

  const touch = (fn) => (...a) => (setDirty(true), fn(...a));
  const setKey = (m, field, isSecret) =>
    touch((v) => setKeys((k) => ({ ...k, [m]: isSecret ? { ...k[m], secrets: { ...k[m].secrets, [field]: v } } : { ...k[m], id: v } })));
  const setM = (field) => touch((e) => setManual((x) => ({ ...x, [field]: e.target.value })));
  const setB = (field) => touch((e) => setManual((x) => ({ ...x, bank: { ...x.bank, [field]: e.target.value } })));

  const run = async (what, fn, ok) => {
    setBusy(what);
    setError(null);
    try {
      const r = await fn();
      if (ok) notify.success(typeof ok === 'function' ? ok(r) : ok);
      onChanged(r);
      return r;
    } catch (e) {
      setError(errorOf(e));
      return null;
    } finally {
      setBusy('');
    }
  };
  const save = () =>
    run('save', () => opsSaveProvider(p.code, keyed ? { enabled, test: keys.test, live: keys.live } : { enabled, manual }), `${p.name} saved.`).then((r) => {
      if (r) {
        setDirty(false);
        if (keyed) setKeys((k) => ({ test: { ...k.test, secrets: {} }, live: { ...k.live, secrets: {} } }));
      }
    });
  const test = () => run('test', () => opsTestProvider(p.code));
  const activate = async () => {
    if (busy) return;
    const words = activateWords(p, current);
    if (!(await confirmDialog({ ...words, tone: p.mode === 'LIVE' || p.code === 'manual' ? 'primary' : 'danger' }))) return;
    run('activate', () => opsActivateProvider(p.code), `Customers now pay through ${p.name}.`);
  };
  const toTest = () => run('mode', () => opsProviderMode(p.code, 'TEST'), `${p.name} is in Test mode.`);

  const onQr = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!/^image\/(png|jpeg)$/.test(file.type) || file.size > 300_000) {
      setError({ message: 'The QR image must be a PNG or JPEG under 300 KB.', problems: [] });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => touch(() => setManual((x) => ({ ...x, qrImage: String(reader.result) })))();
    reader.readAsDataURL(file);
  };

  const modeKeys = (m) => (
    <fieldset className="grid gap-4" key={m}>
      <legend className="text-sm font-semibold" style={{ marginBottom: 8 }}>
        {m === 'test' ? 'Test keys' : 'Live keys'}
        {p.mode === m.toUpperCase() ? <span className="ws-item-sub"> · in use now</span> : null}
      </legend>
      <Field id={`pay-${p.code}-${m}-id`} label={h.idLabel} hint={h.id}>
        <input id={`pay-${p.code}-${m}-id`} className="ui-input" autoComplete="off" spellCheck={false} value={keys[m].id} disabled={!mayChange} onChange={(e) => setKey(m, 'id')(e.target.value.trim())} />
      </Field>
      {Object.entries(h.secrets).map(([field, label]) => (
        <SecretField key={`${field}-${p[m]?.saved?.[field] || ""}`} id={`pay-${p.code}-${m}-${field}`} label={label} hint={h[field]} saved={p[m]?.saved?.[field]} value={keys[m].secrets[field] || ''} disabled={!mayChange} onChange={setKey(m, field, true)} />
      ))}
    </fieldset>
  );

  return (
    <>
      <WsDrawer
        open
        onClose={() => !busy && onClose()}
        dirty={dirty || Boolean(busy)}
        title={p.name}
        description={keyed ? 'Keys are saved encrypted. After saving, only their last four characters are shown.' : 'What customers paying by hand are shown. You record each payment when it reaches CLOR’s account.'}
        actions={
          <>
            <button type="button" className="ws-btn ws-btn--quiet" disabled={Boolean(busy)} onClick={onClose}>
              Close
            </button>
            {mayChange ? (
              <>
                <Button plain className="ws-btn ws-btn--quiet" loading={busy === 'test'} disabled={Boolean(busy) || dirty} title={dirty ? 'Save the keys first' : undefined} onClick={test}>
                  {keyed ? 'Test connection' : 'Check details'}
                </Button>
                <Button plain className="ws-btn ws-btn--primary" loading={busy === 'save'} disabled={Boolean(busy) || !dirty} onClick={save}>
                  Save keys
                </Button>
              </>
            ) : null}
          </>
        }
      >
        <div className="grid gap-6">
          <HoldOpen active={Boolean(busy)} />
          <section className="grid gap-2" aria-label="Status">
            <div className="flex flex-wrap items-center gap-2">
              <StatusPill p={p} />
              {keyed ? <ModePill mode={p.mode} /> : null}
            </div>
            <LastTest t={p.lastTest} />
            {dirty ? <span className="ws-item-sub">Save before testing: the test uses the saved keys.</span> : null}
          </section>

          <label className="flex gap-2 items-start">
            <input type="checkbox" checked={enabled} disabled={!mayChange} onChange={touch((e) => setEnabled(e.target.checked))} />
            <span>
              {p.name} is on
              <span className="ws-card-blurb" style={{ display: 'block' }}>
                {keyed ? 'Off: its webhooks are refused and it cannot be the active provider.' : 'Off: it cannot be the active provider, and customers are not shown these details.'}
              </span>
            </span>
          </label>

          {keyed ? (
            <>
              <section className="grid gap-2" aria-label="Mode">
                <span className="text-sm font-semibold">Mode</span>
                <p className="ws-card-blurb">
                  {p.mode === 'LIVE' ? 'Live: the live keys are in use. Customers who pay an invoice online pay real money.' : 'Test: the test keys are in use, against the provider’s sandbox. No real money moves.'}
                </p>
                {mayChange && p.active ? (
                  <p className="ws-card-blurb">
                    Customers pay through {p.name} now, so its mode cannot change. Make another provider active, or turn {p.name} off, then switch it.
                  </p>
                ) : mayChange ? (
                  <div>
                    {p.mode === 'LIVE' ? (
                      <button type="button" className="ws-btn ws-btn--quiet ws-btn--small" disabled={Boolean(busy)} onClick={toTest}>
                        Go back to Test mode
                      </button>
                    ) : (
                      <button type="button" className="ws-btn ws-btn--quiet ws-btn--small" disabled={Boolean(busy)} onClick={() => setLive(true)}>
                        Switch to Live mode…
                      </button>
                    )}
                  </div>
                ) : null}
              </section>
              {modeKeys('test')}
              {modeKeys('live')}
              <CopyField id={`pay-${p.code}-hook`} label="Webhook address" value={p.webhookUrl} hint={h.webhook} />
            </>
          ) : (
            <>
              <Field id="pay-manual-upi" label="UPI ID" hint="CLOR’s UPI ID, like clor@okaxis. In your bank’s or UPI app’s profile. A QR to scan is made from it.">
                <input id="pay-manual-upi" className="ui-input" autoComplete="off" spellCheck={false} value={manual.upiId} disabled={!mayChange} onChange={setM('upiId')} />
              </Field>
              <Field id="pay-manual-payee" label="Name shown when paying" hint="The name customers see in their UPI app.">
                <input id="pay-manual-payee" className="ui-input" value={manual.payeeName} disabled={!mayChange} onChange={setM('payeeName')} />
              </Field>
              <div className="grid gap-2">
                <span className="text-sm font-semibold">Your own QR image (optional)</span>
                <span className="ws-card-blurb">The QR your bank gave you, as a PNG or JPEG under 300 KB. Without one, CLOR draws a QR from the UPI ID.</span>
                <div className="flex flex-wrap items-center gap-3">
                  {manual.qrImage ? <img src={manual.qrImage} alt="CLOR’s payment QR" width={96} height={96} style={{ borderRadius: 8, outline: '1px solid oklch(0 0 0 / 0.1)', outlineOffset: -1 }} /> : null}
                  {mayChange ? (
                    <>
                      <input ref={fileRef} type="file" accept="image/png,image/jpeg" hidden onChange={onQr} aria-label="QR image" />
                      <button type="button" className="ws-btn ws-btn--quiet ws-btn--small" onClick={() => fileRef.current?.click()}>
                        {manual.qrImage ? 'Replace QR' : 'Upload QR'}
                      </button>
                      {manual.qrImage ? (
                        <button type="button" className="ws-btn ws-btn--quiet ws-btn--small" onClick={touch(() => setManual((x) => ({ ...x, qrImage: '' })))}>
                          Remove
                        </button>
                      ) : null}
                    </>
                  ) : null}
                </div>
              </div>
              <fieldset className="grid gap-4">
                <legend className="text-sm font-semibold" style={{ marginBottom: 8 }}>
                  Bank account for transfers
                </legend>
                <Field id="pay-bank-name" label="Name on the account" hint="Exactly as the bank has it, so NEFT and IMPS transfers go through.">
                  <input id="pay-bank-name" className="ui-input" value={manual.bank.accountName || ''} disabled={!mayChange} onChange={setB('accountName')} />
                </Field>
                <Field id="pay-bank-number" label="Account number" hint="On a cheque leaf or the bank’s app.">
                  <input id="pay-bank-number" className="ui-input tabular-nums" inputMode="numeric" value={manual.bank.accountNumber || ''} disabled={!mayChange} onChange={setB('accountNumber')} />
                </Field>
                <Field id="pay-bank-ifsc" label="IFSC code" hint="11 characters, printed on a cheque leaf, like HDFC0001234.">
                  <input id="pay-bank-ifsc" className="ui-input" value={manual.bank.ifsc || ''} disabled={!mayChange} onChange={setB('ifsc')} />
                </Field>
                <Field id="pay-bank-bank" label="Bank">
                  <input id="pay-bank-bank" className="ui-input" value={manual.bank.bankName || ''} disabled={!mayChange} onChange={setB('bankName')} />
                </Field>
                <Field id="pay-bank-branch" label="Branch">
                  <input id="pay-bank-branch" className="ui-input" value={manual.bank.branch || ''} disabled={!mayChange} onChange={setB('branch')} />
                </Field>
              </fieldset>
              <Field id="pay-manual-notes" label="Note for customers (optional)" hint="Shown with the payment details, for example: put your client ID in the payment note.">
                <textarea id="pay-manual-notes" className="ui-input" rows={2} value={manual.instructions} disabled={!mayChange} onChange={setM('instructions')} />
              </Field>
            </>
          )}

          <section className="grid gap-2" aria-label="Active provider">
            <span className="text-sm font-semibold">Customers pay through</span>
            {p.active ? (
              <p className="ws-card-blurb">{p.name}. It is the active provider.</p>
            ) : (
              <>
                <p className="ws-card-blurb">Only one provider is active at a time. Making {p.name} active stops the one before it.</p>
                {p.missing?.length ? <Problems list={p.missing} /> : null}
                {mayChange ? (
                  <div>
                    <Button plain className="ws-btn ws-btn--quiet ws-btn--small" loading={busy === 'activate'} disabled={Boolean(busy) || dirty || Boolean(p.missing?.length)} onClick={activate}>
                      {`Make ${p.name} the active provider`}
                    </Button>
                  </div>
                ) : null}
              </>
            )}
          </section>
          {error ? (
            <>
              <Err>{error.message}</Err>
              <Problems list={error.problems} />
            </>
          ) : null}
        </div>
      </WsDrawer>
      {live ? <LiveConfirm p={p} onClose={() => setLive(false)} onDone={(r) => (setLive(false), onChanged(r))} /> : null}
    </>
  );
}

/** The second confirmation for Live: the word typed out. */
function LiveConfirm({ p, onClose, onDone }) {
  const [word, setWord] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const go = async () => {
    setBusy(true);
    setError('');
    try {
      const r = await opsProviderMode(p.code, 'LIVE', word.trim().toUpperCase());
      notify.success(`${p.name} is in Live mode.`);
      onDone(r);
    } catch (e) {
      setError(errorWords(e, 'switch to Live mode'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <WsDrawer
      open
      onClose={() => !busy && onClose()}
      dirty={busy || Boolean(word.trim())}
      title={`Switch ${p.name} to Live mode?`}
      description="From now on, customers who pay an invoice online pay real money into CLOR’s account. Test the live keys straight after switching."
      actions={
        <>
          <button type="button" className="ws-btn ws-btn--quiet" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <Button plain className="ws-btn ws-btn--primary" loading={busy} disabled={word.trim().toUpperCase() !== 'LIVE'} onClick={go}>
            Switch to Live
          </Button>
        </>
      }
    >
      <div className="grid gap-3">
        <HoldOpen active={busy} />
        <Field id="pay-live-word" label="Type LIVE to confirm">
          <input id="pay-live-word" className="ui-input" autoComplete="off" value={word} onChange={(e) => setWord(e.target.value)} />
        </Field>
        <Err>{error}</Err>
      </div>
    </WsDrawer>
  );
}

/* --------------------------------------------------------- Payments log */
const EVENT_STATUS = {
  APPLIED: ['Applied', 'ws-pill ws-pill--ok'],
  PROCESSING: ['Processing', 'ws-pill'],
  REVIEW: ['Finance review', 'ws-pill ws-pill--warn'],
  RECORDED: ['Recorded', 'ws-pill'],
  FAILED: ['Failed', 'ws-pill ws-pill--danger'],
  REJECTED: ['Refused', 'ws-pill ws-pill--warn'],
};
const GATEWAY = { cashfree: 'Cashfree', razorpay: 'Razorpay', manual: 'By hand', credits: 'CLOR credits' };
/* An event applied to its account wears no tag; one only recorded (nothing changed yet), failed or refused does
   (DESIGN.md "Status tags"). The log stays newest first: it is a record of what happened, not a work list. */
function EventStatus({ status }) {
  const [word, pill] = EVENT_STATUS[status] || [status, 'ws-pill'];
  return status === 'APPLIED' ? <span className="sr-only">{word}</span> : <span className={pill}>{word}</span>;
}

function AttemptAdvice({ event }) {
  if (!failedAttempt(event)) return null;
  const invoice = event.invoice;
  let advice = 'No confirmed invoice match. Ask Billing to check the provider record before contacting the client.';
  if (invoice?.status === 'PAID') advice = 'Invoice now paid. Check the receipt on the invoice. Do not collect again.';
  else if (invoice?.status === 'VOID') advice = 'Invoice cancelled. Do not collect. Ask Billing about any debit.';
  else if (invoice?.held) advice = 'Finance is checking this invoice. Keep reminders paused.';
  else if (invoice?.status === 'ISSUED') advice = 'Invoice open. Check for another payment with Billing before sending a reminder.';
  return <div className="ws-item-sub">{advice}</div>;
}

function PaymentsLog({ accountId, allAccounts, mayChange, openCustomer, openInvoice, onReviewed, status, setStatus }) {
  const [reviewing, setReviewing] = useState(null);
  const [resultText, setResultText] = useState('');
  const eventStatus = status === 'failed-week' ? 'FAILED' : status;
  const [rows, setRows] = useState(null);
  const [next, setNext] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [again, setAgain] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const fetchPage = useCallback(cursor => opsPaymentEvents({
    status: eventStatus, ...(accountId ? { accountId } : {}), ...(status === 'failed-week' ? { window: 'week' } : {}), ...cursor,
  }), [accountId, eventStatus, status]);
  useEffect(() => {
    let live = true;
    fetchPage()
      .then((r) => live && (setRows(r.events), setNext(r.next ? { before: r.next, beforeId: r.nextId } : null), setError('')))
      .catch((e) => live && setError(errorWords(e, 'load the payments log')));
    return () => {
      live = false;
    };
  }, [fetchPage, again]);
  const more = () => {
    if (loadingMore || !next) return;
    setLoadingMore(true);
    return fetchPage(next)
      .then((r) => (setRows((x) => [...x, ...r.events]), setNext(r.next ? { before: r.next, beforeId: r.nextId } : null), setError('')))
      .catch((e) => setError(errorWords(e, 'load older payments')))
      .finally(() => setLoadingMore(false));
  };
  const retry = async (ev) => {
    if (busy) return;
    setBusy(ev.id);
    try {
      const r = await opsRetryPaymentEvent(ev.id);
      if (r.status === 'APPLIED') notify.success('Applied to the account.');
      else if (r.status === 'REVIEW') setResultText(r.detail);
      else notify.error(r.detail || 'Check the original payment with Finance before taking another action.');
      if (ev.invoice || r.status === 'REVIEW' || ev.status === 'PROCESSING') {
        setAgain(n => n + 1);
        onReviewed();
        return;
      }
      setRows((x) => x.map((e) => (e.id === ev.id ? { ...e, status: r.status, detail: r.detail, canRetry: r.status !== 'APPLIED' } : e))
        .filter(row => !eventStatus || row.status === eventStatus));
    } catch (e) {
      notify.error(errorWords(e, 'retry the payment event'));
    } finally {
      setBusy('');
    }
  };

  return (
    <div className="grid gap-4">
      {accountId && <div className="ws-notice">
        Showing payment history for {rows?.[0]?.accountName || 'the selected account'} only.{' '}
        {status === 'failed-attempts' && 'Alerts cover the last 24 hours. Older attempts also appear here. '}
        <button type="button" className="ws-name-link" onClick={allAccounts}>Show all accounts</button>
      </div>}
      <div className="flex flex-wrap items-end gap-3">
        <Field id="pay-log-status" label="Show">
          <select id="pay-log-status" className="ui-input" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">Everything</option>
            <option value="APPLIED">Applied</option>
            <option value="REVIEW">Needs Finance review</option>
            <option value="PROCESSING">Processing</option>
            <option value="RECORDED">Recorded</option>
            <option value="failed-attempts">Failed attempts</option>
            <option value="FAILED">Could not apply</option>
            <option value="failed-week">Could not apply in the last 7 days</option>
            <option value="REJECTED">Refused</option>
          </select>
        </Field>
        <button type="button" className="ws-btn ws-btn--quiet" disabled={Boolean(busy || loadingMore || !rows)}
          onClick={() => { setNext(null); setRows(null); setError(''); setAgain(n => n + 1); }}>
          Refresh log
        </button>
      </div>
      {status === 'failed-attempts' && <p className="ws-notice">These attempts failed at the provider. The invoice may have been paid another way. Refresh the log to check its latest status.</p>}
      {['FAILED', 'failed-week'].includes(status) && <p className="ws-notice">CLOR could not apply these updates. The customer may have paid. Check with Billing before another request.</p>}
      {resultText && <p role="status" className="ws-notice">{resultText}</p>}
      {status === 'PROCESSING' && <p className="ws-notice">Do not collect again. Refresh after two minutes. If Retry appears, use it to finish checking the original payment.</p>}
      {status === 'REVIEW' && <p className="ws-notice">Finance checks these payments before money is applied. A second billing operator must confirm each decision.</p>}
      {reviewing && <PaymentReview event={reviewing} onClose={() => setReviewing(null)} onDone={result => {
        setReviewing(null);
        setRows(null);
        setNext(null);
        setAgain(n => n + 1);
        onReviewed();
        if (result.status === 'FAILED') notify.error(result.detail);
        else setResultText(result.detail);
      }} />}
      <Err onRetry={() => (rows ? more() : (setError(''), setAgain((n) => n + 1)))}>{error}</Err>
      {!rows ? (
        error ? null : <Loading />
      ) : !rows.length ? (
        <div className="ws-empty">
          <p>No payment events{status ? ' of this kind' : ''} yet. Provider webhooks and payments recorded by hand show here.</p>
        </div>
      ) : (
        <div className="ws-table-wrap">
          <table className="ws-table ops-stack ops-queue-table">
            <caption className="sr-only">Payment events, newest first</caption>
            <thead>
              <tr>
                <th>When</th>
                <th>What</th>
                <th>Account</th>
                <th className="num">Amount</th>
                <th>Status</th>
                <th>
                  <span className="sr-only">Retry</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((e) => (
                <tr key={e.id}>
                  <td data-label="When" className="tabular-nums">
                    {e.at ? dayTimeText(e.at) + ' IST' : '—'}
                    <div className="ws-item-sub">{GATEWAY[e.gateway] || e.gateway}</div>
                  </td>
                  <td data-label="What" style={{ whiteSpace: 'normal' }}>
                    {failedAttempt(e) ? 'Online payment attempt failed' : e.what}
                    {e.reference ? <div className="ws-item-sub ui-mono">{e.reference}</div> : null}
                    {e.invoice && <div style={{ overflowWrap: 'anywhere' }}>
                      {openInvoice ? <button className="ws-name-link" onClick={() => openInvoice(e.invoice.id)}>{e.invoice.number}</button> : e.invoice.number}
                      {e.invoice.receipt && <div>Receipt · {e.invoice.receipt}</div>}
                      {e.invoice.subscription && <div className="ws-item-sub">Plan · {subWord(e.invoice.subscription)}{e.invoice.paidUntil ? ' until ' + day(e.invoice.paidUntil) : ''}</div>}
                    </div>}
                    <AttemptAdvice event={e} />
                    {e.detail ? <div className="ws-item-sub">{e.detail}</div> : null}
                  </td>
                  <td data-label="Account" style={{ whiteSpace: 'normal' }}>
                    {/* An event tied to an account opens that account, as every other list does; one the provider could not match stays plain text. */}
                    {e.accountId && openCustomer ? (
                      <button type="button" className="ws-name-link" onClick={() => openCustomer(e.accountId)}>{e.accountName || <span className="ui-mono">{e.accountId}</span>}</button>
                    ) : (
                      e.accountName || (e.accountId ? <span className="ui-mono">{e.accountId}</span> : '—')
                    )}
                  </td>
                  <td data-label="Amount" className="num">{e.status === 'REVIEW' ? e.reportedAmount || 'Unconfirmed' : e.amount != null ? inr(e.amount) : '—'}</td>
                  <td data-label="Status">
                    {failedAttempt(e) && e.status === 'RECORDED' ? 'Attempt only' : <EventStatus status={e.status} />}
                    {e.status === 'REVIEW' && <div className="ws-item-sub">{e.review?.owner || 'Unassigned'}</div>}
                  </td>
                  <td className="ops-stack-actions">
                    {mayChange && e.status === 'REVIEW' && e.review && <button className="ws-btn ws-btn--quiet ws-btn--small" onClick={() => { setResultText(''); setReviewing(e); }}>Review payment</button>}
                    {mayChange && e.canRetry ? (
                      <Button plain className="ws-btn ws-btn--quiet ws-btn--small" disabled={Boolean(busy)} loading={busy === e.id} onClick={() => retry(e)}>
                        Retry
                      </Button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {next ? (
        <div>
          <Button plain className="ws-btn ws-btn--quiet" loading={loadingMore} onClick={more}>
            Show older
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------- Record a payment (Mark paid) */
const today = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

function RecordPayment({ onClose, onDone }) {
  const [search, setSearch] = useState('');
  const [found, setFound] = useState([]);
  const [lookedFor, setLookedFor] = useState(null);
  const [lookError, setLookError] = useState('');
  const [lookAgain, setLookAgain] = useState(0);
  const [account, setAccount] = useState(null);
  const [first] = useState(() => ({ amount: '', reference: '', paidOn: today(), months: '1', note: '' }));
  const [f, setF] = useState(first);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [problems, setProblems] = useState({});
  const dirty = Boolean(account || search.trim()) || JSON.stringify(f) !== JSON.stringify(first);
  /* The account search: "No account matches." only once an answer for what is typed has come back. */
  useEffect(() => {
    if (account) return undefined;
    let live = true;
    const asked = search.trim();
    const t = setTimeout(() => {
      opsPaymentAccounts(asked)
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
  }, [search, account, lookAgain]);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const amount = toPaise(f.amount);
  const save = async () => {
    if (busy) return;
    setError('');
    const wrong = {};
    if (!account) wrong.account = 'Choose the customer account.';
    if (!amount || amount <= 0) wrong.amount = 'Enter the amount received, in rupees, like 11800 or 11800.50.';
    if (!/^[A-Za-z0-9/-]{6,40}$/.test(f.reference.trim())) wrong.reference = 'Enter the UTR or bank reference: 6 to 40 letters and digits.';
    if (!f.paidOn || f.paidOn > today()) wrong.paidOn = 'Enter the date the money arrived, up to today.';
    setProblems(wrong);
    if (Object.keys(wrong).length) return;
    const months = Number(f.months);
    const ok = await confirmDialog({
      title: `Record ${inr(amount)} from ${account.name}?`,
      message: account.subscription
        ? `${account.name}’s subscription is paid for ${months === 1 ? '1 month' : `${months} months`} more and becomes active. The payment goes in the Payments log.`
        : `${account.name} has no subscription yet, so the payment is recorded only. It goes in the Payments log.`,
      confirmLabel: 'Record payment',
      tone: 'primary',
    });
    if (!ok) return;
    setBusy(true);
    try {
      const r = await opsRecordPayment({ accountId: account.id, amount, reference: f.reference.trim(), paidOn: f.paidOn, months: Number(f.months), note: f.note.trim() || null });
      notify.success(r.paidUntil ? `Recorded. ${account.name} is paid until ${day(r.paidUntil)}.` : 'Recorded.');
      onDone();
    } catch (e) {
      setError(errorWords(e, 'record the payment'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <WsDrawer
      open
      onClose={() => !busy && onClose()}
      dirty={dirty || busy}
      title="Record a payment"
      description="A UPI or bank transfer that reached CLOR’s account. The account’s subscription becomes active for the months it pays for."
      actions={
        <>
          <button type="button" className="ws-btn ws-btn--quiet" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <Button plain className="ws-btn ws-btn--primary" loading={busy} onClick={save}>
            Record payment
          </Button>
        </>
      }
    >
      <div className="grid gap-5">
        <HoldOpen active={busy} />
        <ErrorSummary errors={problems} />
        {account ? (
          <div className="grid gap-1">
            <span className="text-sm font-semibold">Customer account</span>
            <div className="flex items-center gap-3">
              <span>
                {account.name}
                <span className="ws-item-sub" style={{ display: 'block' }}>
                  {account.subscription ? `Subscription: ${subWord(account.subscription.status).toLowerCase()}${account.subscription.currentPeriodEnd ? `, paid until ${day(account.subscription.currentPeriodEnd)}` : ''}` : 'No subscription yet: the payment is recorded only.'}
                </span>
              </span>
              <button type="button" className="ws-btn ws-btn--quiet ws-btn--small" onClick={() => setAccount(null)}>
                Change
              </button>
            </div>
          </div>
        ) : (
          <Field id="pay-rec-search" label="Customer account" hint="Type the account’s name or account ID.">
            <input id="pay-rec-search" className="ui-input" autoComplete="off" value={search} onChange={(e) => setSearch(e.target.value)} {...fieldErr(problems, 'account', 'pay-rec')} />
            <FieldMsg errors={problems} k="account" idBase="pay-rec" />
            {lookError ? (
              <Err onRetry={() => setLookAgain((n) => n + 1)}>{lookError}</Err>
            ) : lookedFor !== search.trim() ? (
              search.trim() ? <span className="ws-item-sub" role="status">Looking…</span> : null
            ) : found.length ? (
              <ul className="grid gap-1" aria-label="Matching accounts">
                {found.map((a) => (
                  <li key={a.id}>
                    <button type="button" className="ws-name-link" onClick={() => setAccount(a)}>
                      {a.name}
                    </button>
                    {a.code ? <span className="ws-item-sub ui-mono"> {a.code}</span> : null}
                  </li>
                ))}
              </ul>
            ) : search.trim() ? (
              <span className="ws-item-sub" role="status">No account matches.</span>
            ) : null}
          </Field>
        )}
        <Field id="pay-rec-amount" label="Amount received, ₹" hint={amount ? inr(amount) : 'As it shows on the bank statement.'}>
          <input id="pay-rec-amount" className="ui-input ui-num" inputMode="decimal" value={f.amount} onChange={set('amount')} {...fieldErr(problems, 'amount', 'pay-rec')} />
          <FieldMsg errors={problems} k="amount" idBase="pay-rec" />
        </Field>
        <Field id="pay-rec-ref" label="UTR or bank reference" hint="The 12-digit UTR from the UPI app or the bank statement. The same reference cannot be recorded twice.">
          <input id="pay-rec-ref" className="ui-input" autoComplete="off" spellCheck={false} value={f.reference} onChange={set('reference')} {...fieldErr(problems, 'reference', 'pay-rec')} />
          <FieldMsg errors={problems} k="reference" idBase="pay-rec" />
        </Field>
        <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(10rem, 1fr))' }}>
          <Field id="pay-rec-date" label="Money arrived on">
            <input id="pay-rec-date" className="ui-input" type="date" max={today()} value={f.paidOn} onChange={set('paidOn')} {...fieldErr(problems, 'paidOn', 'pay-rec')} />
            <FieldMsg errors={problems} k="paidOn" idBase="pay-rec" />
          </Field>
          <Field id="pay-rec-months" label="It pays for">
            <select id="pay-rec-months" className="ui-input" value={f.months} onChange={set('months')}>
              {[1, 3, 6, 12].map((m) => (
                <option key={m} value={m}>
                  {m === 1 ? '1 month' : `${m} months`}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <Field id="pay-rec-note" label="Note (optional)">
          <input id="pay-rec-note" className="ui-input" value={f.note} onChange={set('note')} />
        </Field>
        <Err>{error}</Err>
      </div>
    </WsDrawer>
  );
}
