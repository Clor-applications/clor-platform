import { useQueue, useQueueView } from './useQueue';
import React, { useCallback, useEffect, useState } from 'react';
import { confirmDialog, notify } from '@ui/components/ui/notify';

import { PageHead } from '../../apps/admin/src/screens/wsKit';
import './approvals.css';
import { inr } from './money';
import { appsText, Empty, Err, Loading, Pager, ReasonDrawer, Tabs, countsChanged, useRowBusy, when, errorWords } from './kit';
import { opsApprovalLimit, opsApprovalStep, opsApprovals } from './api';
import { Button } from '@ui/components/ui/Primitives';

/**
 * Approvals (operator console, Trust; server: routes/opsApprovals.ts). A deal
 * whose discount is over the limit, or apps given free or cheaper by hand
 * (a grant, services/ops/grants.ts), waits here until someone other than the
 * person who asked approves it, with their authenticator code. Only then is
 * it applied. The owner sets the limit.
 */
const PILL = { PENDING: 'ws-pill ws-pill--warn', APPROVED: 'ws-pill ws-pill--ok', REJECTED: 'ws-pill ws-pill--off', CANCELLED: 'ws-pill ws-pill--off', EXPIRED: 'ws-pill ws-pill--off', FAILED: 'ws-pill ws-pill--danger' };

const STEP = {
  approve: { title: 'Approve', what: a => (a.terms ? '' : a.summary + '. ') + 'Approval changes this customer’s plan immediately. The decision records your name and the request from ' + a.askedBy + '.', done: 'Approved and saved on the customer’s account.', optional: true },
  reject: { title: 'Turn down', what: a => (a.terms ? '' : a.summary + '. ') + 'The plan stays the same. ' + a.askedBy + ' will see your reason.', done: 'Turned down.', optional: false },
};

function DealTerms({ terms, status = 'PENDING' }) {
  const { reviewedPrice: price } = terms;
  const period = price.period === 'YEARLY' ? 'year' : 'month';
  return <div className="ops-approval-terms">
    <strong>{price.plan.name} · {terms.units}</strong>
    <div>{appsText(price.plan.apps)}</div>
    {terms.endsTrial && status === 'PENDING' && <div>Approval ends the trial and starts paid access.</div>}
    {terms.endsTrial && status === 'APPROVED' && <div>The trial ended when paid access started.</div>}
    {terms.trialDays && <div>Includes a {terms.trialDays}-day trial.</div>}
    {terms.startsOn && <div>Starts {terms.startsOn}</div>}
    {price.offer && <div>{price.offer.code} · {price.offer.words}</div>}
    <dl>
      <dt>List price</dt><dd>{inr(price.listAmount)}</dd>
      <dt>Discount</dt><dd>−{inr(price.discount)}</dd>
      <dt>GST</dt><dd>{inr(price.tax.amount)}</dd>
      <dt><strong>Total</strong></dt><dd><strong>{inr(price.total)} per {period}</strong></dd>
      {terms.renewal != null && <><dt>After offer</dt><dd>{inr(terms.renewal)} per {period}</dd></>}
    </dl>
    {terms.draftInvoice && <div>First invoice draft requested. Billing must check and issue it separately.</div>}
  </div>;
}

function Outcome({ request: a }) {
  if (a.status === 'PENDING') {
    if (a.mine) return 'Waiting for a colleague. You cannot approve your own request.';
    if (!a.canDecide) return 'Only Billing or the owner can decide this request.';
    return null;
  }
  if (a.status === 'EXPIRED') return 'No change was made. Check today’s prices before asking again.';
  if (a.status === 'FAILED') return 'Check the current subscription before making a new request.';
  if (a.status !== 'APPROVED') return 'This request did not change the customer’s plan.';
  if (a.result?.apps) return 'Apps set on approval · ' + appsText(a.result.apps);
  if (a.result?.invoiceId) return <>Plan saved. <a className="ws-name-link" href={'#/invoices/' + encodeURIComponent(a.result.invoiceId)}>Check the first invoice</a> before sending it.</>;
  if (a.result?.invoiceProblem || a.result?.invoiceCheck) return <>
    Plan saved. {a.result.invoiceProblem ? 'The invoice draft failed.' : 'The first invoice is unconfirmed.'}
    {' '}<a className="ws-name-link" href="#/invoices">Check Invoices</a> for an existing draft before creating one. Do not repeat the plan change.
  </>;
  if (a.result?.invoiceCheck === false) return 'Plan saved. No invoice draft was requested.';
  return 'Check the customer’s subscription and invoices before taking another step.';
}

const needsCheck = e => !e?.status || e.status === 408 || e.status === 409 || e.status >= 500;

// Measure remaining time from the server read, even on a device with the
// wrong clock. A deadline calls for a read, never an assumed decision.
async function readApprovals(...args) {
  const start = Date.now();
  const result = await opsApprovals(...args);
  const offset = result.checkedAt ? start - Date.parse(result.checkedAt) : 0;
  return { ...result, approvals: result.approvals.map(a => ({ ...a, deadline: Date.parse(a.expiresAt) + offset })) };
}

const pastDue = a => a?.status === 'PENDING' && !(a.deadline > Date.now());

function useDeadlines(data) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!data) return;
    let timer;
    const update = () => {
      clearTimeout(timer);
      tick(n => n + 1);
      const now = Date.now();
      const next = Math.min(...data.approvals.filter(a => a.status === 'PENDING' && a.deadline > now).map(a => a.deadline));
      if (Number.isFinite(next)) timer = setTimeout(update, Math.min(next - now, 2147483647));
    };
    update();
    document.addEventListener('visibilitychange', update);
    window.addEventListener('focus', update);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', update);
      window.removeEventListener('focus', update);
    };
  }, [data]);
}

function Deadline({ request }) {
  const source = request.terms?.deadlineSource;
  if (request.status === 'EXPIRED' || pastDue(request)) {
    const label = source === 'quote' ? 'Quote deadline' : source === 'offer' ? 'Offer deadline' : 'Decision deadline';
    return <time dateTime={request.expiresAt}>{label} {when(request.expiresAt)} IST</time>;
  }
  const label = source === 'quote' ? 'Quote expires' : source === 'offer' ? 'Offer ends' : 'Decision due';
  return <time dateTime={request.expiresAt}>{label} {when(request.expiresAt)} IST</time>;
}

export function Approvals({ openCustomer, views, id, back, backLabel = 'All approvals' }) {
  const [{ tab, page }, setView] = useQueueView(id ? undefined : views, 'approvals', 'all', { tab: 'PENDING', page: 0 });
  const [recovery, setRecovery] = useState(null);
  const detail = id || recovery;
  const fetchPage = useCallback(() => detail ? readApprovals('all', 0, detail) : readApprovals(tab, page), [tab, page, detail]);
  const { data: d, error, reload: load } = useQueue(fetchPage, 'load the approvals');
  useDeadlines(d);
  const [step, setStep] = useState(null);
  const elapsed = pastDue(step?.a);
  const [limitOpen, setLimitOpen] = useState(false);
  const [limit, setLimit] = useState('');
  const rowBusy = useRowBusy();

  const changeTab = tab => setView({ tab, page: 0 });
  const checkOutcome = a => {
    setStep(null);
    setRecovery(a.id);
    countsChanged();
    load();
  };
  const doStep = async (note) => {
    if (pastDue(step.a)) return checkOutcome(step.a);
    let r;
    try {
      r = await opsApprovalStep(step.a.id, step.k, note);
    } catch (e) {
      if (!needsCheck(e)) throw e;
      checkOutcome(step.a);
      return;
    }
    if (r?.invoiceProblem) notify.info(`${STEP[step.k].done} ${r.invoiceProblem}`);
    else notify.success(STEP[step.k].done);
    setStep(null);
    load();
  };
  const withdraw = async (a) => {
    if (rowBusy.busy(a.id)) return;
    const ok = await confirmDialog({
      title: `Withdraw the request for ${a.customer}?`,
      message: `${a.summary}. Nothing is set on the customer, and a colleague can no longer approve it. To set it later you ask again.`,
      confirmLabel: 'Withdraw request',
      cancelLabel: 'Keep it waiting',
    });
    if (!ok) return;
    if (pastDue(a)) return checkOutcome(a);
    await rowBusy.run(a.id, async () => {
      try {
        await opsApprovalStep(a.id, 'withdraw');
        notify.success('Withdrawn. Nothing changed for the customer.');
        countsChanged();
        load();
      } catch (e) {
        if (needsCheck(e)) checkOutcome(a);
        else notify.error(errorWords(e, 'withdraw the request'));
      }
    });
  };
  const saveLimit = async (reason) => {
    if (!limitOk) return;
    await opsApprovalLimit(Number(limit), reason);
    notify.success(`Discounts over ${Number(limit)}% now need a second person.`);
    setLimitOpen(false);
    load();
  };
  const rows = (d?.approvals || []).filter(a => !detail || a.id === detail);
  const checked = recovery && rows[0];
  const limitOk = /^\d{1,2}$/.test(limit) && Number(limit) <= 90;

  return (
    <div className="ws">
      <div className="ws-inner">
        <PageHead
          crumbs={['Trust']}
          title="Approvals"
          description={d ? `Deals over ${d.limit}% off, and apps given free or cheaper by hand, wait here until someone other than the person who asked approves them.` : 'Deals over the limit, and apps given free by hand, wait here for a second person.'}
          counts={d ? `${detail ? '' : d.waiting + ' waiting · '}Limit ${d.limit}% · Up to ${d.expiresHours} hours to decide` : null}
          actions={
            d?.canChangeLimit ? (
              <button
                type="button"
                className="ws-btn ws-btn--quiet"
                onClick={() => {
                  setLimit(String(d.limit));
                  setLimitOpen(true);
                }}
              >
                Change the limit
              </button>
            ) : null
          }
        />
        {recovery && <div role="alert" className="ws-notice">
          {checked ? <>
            <strong>{checked.statusWord} · {checked.customer}</strong>
            <p>{checked.status === 'PENDING'
              ? 'Still waiting. Check again before making another decision.'
              : <Outcome request={checked} />}</p>
          </> : <>
            <strong>Check the decision before trying again.</strong>
            <p>The request changed or the reply did not arrive. Check the customer’s subscription before taking another step.</p>
          </>}
          <p>No action was repeated.</p>
          <button type="button" className="ws-btn ws-btn--quiet" onClick={load}>Check status again</button>
        </div>}
        {detail ? <div><button type="button" className="ws-btn ws-btn--quiet" onClick={id ? back : () => setRecovery(null)}>{backLabel}</button></div> : <Tabs
          label="Which requests"
          value={tab}
          onChange={changeTab}
          tabs={[
            ['PENDING', `Waiting${d && tab === 'PENDING' ? ` (${d.waiting})` : ''}`],
            ['DONE', 'Decided'],
            ['EXPIRED', 'Expired'],
          ]}
        />}
        <Err onRetry={d ? null : load}>{error}</Err>
        {!d && !error ? (
          <Loading />
        ) : d && !rows.length ? (
          <Empty>{detail ? 'This approval could not be found.' : tab === 'PENDING' ? 'Nothing is waiting. A deal over the limit, or apps given free by hand, comes here when Finance asks for it.' : tab === 'DONE' ? 'Nothing has been decided yet.' : 'No request has expired.'}</Empty>
        ) : d ? (
          <ul className="ws-list ws-list--ground ops-approval-list" aria-label="Requests">
            {rows.map((a) => (
              <li key={a.id}>
                <div className="ws-item ws-item--wrap" style={{ alignItems: 'flex-start' }}>
                  <div className="ws-item-text">
                    <span className="ws-item-title">
                      {a.accountId ? (
                        <button type="button" className="ws-name-link" onClick={() => openCustomer(a.accountId)}>
                          {a.customer}
                        </button>
                      ) : (
                        'A customer'
                      )}
                      {a.kindWord ? <span> · {a.kindWord}</span> : null}
                      {!a.terms && a.discountPercent != null ? <span className="tabular-nums"> · {a.kind === 'GRANT' && a.discountPercent === 100 ? 'free' : `${a.discountPercent}% off`}</span> : null}
                    </span>
                    {a.terms ? <DealTerms terms={a.terms} status={pastDue(a) ? 'EXPIRED' : a.status} /> : <span className="ws-item-sub" style={{ color: 'rgb(var(--ws-ink))' }}>{a.summary}</span>}
                    <span className="ws-item-sub">
                      Requested by {a.mine ? 'you' : a.askedBy} · {when(a.createdAt)}
                    </span>
                    <span className="ws-item-sub">
                      {a.reason}
                    </span>
                    <span className="ws-item-sub">
                      <span className={PILL[a.status] || 'ws-pill'}>{pastDue(a) ? 'Check status' : a.statusWord}</span>
                      {(a.status === 'PENDING' || a.status === 'EXPIRED') && <> · <Deadline request={a} /></>}
                      {a.decidedBy && a.status !== 'CANCELLED' ? ` · by ${a.decidedBy}, ${when(a.decidedAt)}` : ''}
                      {a.decisionNote ? ` · “${a.decisionNote}”` : ''}
                      {a.result?.error ? ` · ${a.result.error}` : ''}
                    </span>
                    {!recovery && <span className="ws-item-sub">{pastDue(a)
                      ? 'The deadline has passed. Check the result before asking again.' : <Outcome request={a} />}</span>}
                  </div>
                  {!recovery && pastDue(a) ? (
                    <button type="button" className="ws-btn ws-btn--quiet" onClick={() => checkOutcome(a)}>Check current status</button>
                  ) : !recovery && (a.canDecide || a.canWithdraw) ? (
                    <span className="ws-item-actions inline-flex flex-wrap gap-2">
                      {a.canDecide ? (
                        <>
                          <button type="button" className="ws-btn ws-btn--quiet" onClick={() => setStep({ k: 'approve', a })} aria-label={`Approve the request for ${a.customer}`}>
                            Approve
                          </button>
                          <button type="button" className="ws-btn ws-btn--danger-quiet" onClick={() => setStep({ k: 'reject', a })} aria-label={`Turn down the request for ${a.customer}`}>
                            Turn down
                          </button>
                        </>
                      ) : null}
                      {a.canWithdraw ? (
                        <Button plain className="ws-btn ws-btn--quiet" loading={rowBusy.busy(a.id)} onClick={() => withdraw(a)} aria-label={`Withdraw the request for ${a.customer}`}>
                          Withdraw
                        </Button>
                      ) : null}
                    </span>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        ) : null}
        {d && !detail && <Pager page={page} pages={Math.ceil(d.total / d.pageSize)} onPage={page => setView({ tab, page })} />}
      </div>
      <ReasonDrawer
        open={Boolean(step)}
        ready={!elapsed}
        expired={elapsed}
        title={step ? `${STEP[step.k].title}: ${step.a.customer}` : ''}
        what={step && !elapsed ? STEP[step.k].what(step.a) : ''}
        confirmLabel={step ? STEP[step.k].title : ''}
        tone={step?.k === 'reject' ? 'danger' : 'primary'}
        reasonOptional={step ? STEP[step.k].optional : false}
        onClose={() => setStep(null)}
        onConfirm={doStep}
        modal
      >
        {step && <p><Deadline request={step.a} /></p>}
        {elapsed && <p role="alert" className="ws-notice">The deadline has passed. Close this review and check the current status before asking again.</p>}
        {step?.a.terms && <DealTerms terms={step.a.terms} status={elapsed ? 'EXPIRED' : 'PENDING'} />}
      </ReasonDrawer>
      <ReasonDrawer open={limitOpen} title="Approval limit" confirmLabel="Save limit" ready={limitOk} dirty={Boolean(d) && limit !== String(d.limit)} onClose={() => setLimitOpen(false)} onConfirm={saveLimit}>
        <div className="grid gap-1">
          <label htmlFor="approval-limit" className="text-sm font-semibold">
            Require approval above this discount (%)
          </label>
          <input id="approval-limit" className="ui-input tabular-nums" inputMode="numeric" value={limit} onChange={(e) => setLimit(e.target.value)} aria-invalid={!limitOk} aria-describedby="approval-limit-hint" style={{ maxWidth: '8rem' }} />
          {!limitOk && <span role="alert">Enter a whole percentage from 0 to 90.</span>}
          <span id="approval-limit-hint" className="ws-card-blurb">
            At 0%, every discount needs approval. Permanent free access always needs approval.
          </span>
        </div>
      </ReasonDrawer>
    </div>
  );
}
