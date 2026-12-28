import { SubscriptionReview } from './RenewalWork';
import { FilteredExport } from './FilteredExport';
import { useQueue, useQueueView } from './useQueue';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { dayText, dayTimeText } from '@ui/utils/errorWords';
import { notify } from '@ui/components/ui/notify';

import { PageHead, WsDrawer } from '../../apps/admin/src/screens/wsKit';
import { ADD_ONS, APP_NAMES, Empty, Err, Loading, Pager, ReasonDrawer, Tabs, appWord, day, errorWords, hostedIn } from './kit';
import { inr } from './money';
import './lists.css';
import { unitName, units } from './CustomPlans';
import { needsQuoteCheck, opsDealCheck, opsDealOptions, opsDealQuote, opsSetDeal, opsSubscriptions } from './api';

/**
 * Paid subscriptions (operator console; server: routes/opsDeals.ts).
 *
 * DealDrawer, from a customer's Subscription tab: a published or custom plan,
 * monthly or yearly, how many, maybe an offer, priced live to the paisa;
 * set from a start date, with the first invoice drafted if asked.
 *
 * Subscriptions, under Customers and sales: every customer with a plan, what they pay and
 * when it renews, and the monthly total of what active ones pay.
 */
const PER = { MONTHLY: 'month', YEARLY: 'year' };
const todayIso = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

function SubscriptionCheck({ account, attempt, onClose }) {
  const [result, setResult] = useState(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const { startsOn, deal, conflict, draft } = attempt;
  const check = async () => {
    setChecking(true);
    setError('');
    setResult(null);
    try {
      setResult(await opsDealCheck(account.id, startsOn));
    } catch (e) {
      setError(errorWords(e, 'check this subscription'));
    } finally {
      setChecking(false);
    }
  };
  const plan = result?.plan;
  return (
    <WsDrawer open title="Check the subscription" onClose={onClose}
      actions={<button type="button" className="ws-btn ws-btn--primary" disabled={checking} onClick={check}>
        {checking ? 'Checking…' : result || error ? 'Check again' : 'Check current subscription'}
      </button>}>
      <div className="ops-deal-check grid gap-4">
        <p className="ws-notice" role="alert">{conflict || 'We lost the confirmation. The change may have gone through.'}</p>
        <p><strong>{account.name}</strong> · You chose {deal.plan.name} from {day(startsOn)} at {inr(deal.total)} a {PER[deal.period]}.</p>
        <p>Check before trying again. Checking won’t change the plan, send an invoice or take payment.</p>
        <Err>{error}</Err>
        {checking && <p role="status">Checking the plan, approvals and invoices…</p>}
        {result && <div role="status" className="grid gap-3">
          <h3 className="ops-h2">Current subscription</h3>
          {plan ? <dl className="ops-facts">
            <dt>Status</dt><dd>{STATUS[plan.status]?.[0] || plan.status}</dd>
            {plan.planName && <><dt>Plan</dt><dd>{plan.planName} {plan.quantity ? '× ' + plan.quantity : ''}</dd></>}
            {plan.offerCode && <><dt>Offer</dt><dd>{plan.offerCode}</dd></>}
            {plan.periodAmount != null && <><dt>Before GST</dt><dd>{inr(plan.periodAmount)} a {plan.billingInterval === 'year' ? 'year' : 'month'}</dd></>}
            {plan.trialEndsAt && <><dt>Trial ends</dt><dd>{day(plan.trialEndsAt)}</dd></>}
            {plan.currentPeriodStart && <><dt>Period starts</dt><dd>{day(plan.currentPeriodStart)}</dd></>}
          </dl> : <p>No subscription is on file.</p>}
          {result.pending ? <p><a className="ws-name-link" href={'#/approvals/' + encodeURIComponent(result.pending.id)}>Review the waiting request</a>. It may be for a different change.</p>
            : <p>No plan change is waiting for approval.</p>}
          <h3 className="ops-h2">Invoices starting {day(startsOn)}</h3>
          {result.invoices.map(inv => <a className="ws-name-link" key={inv.id} href={'#/invoices/' + encodeURIComponent(inv.id)}>
            {{ DRAFT: 'Draft', PAID: 'Paid', ISSUED: 'Issued' }[inv.status] || inv.status} · {inr(inv.total)}{inv.periodEnd && ' through ' + day(inv.periodEnd)}
          </a>)}
          {result.more && <a className="ws-name-link" href="#/invoices">See all invoices</a>}
          {!result.invoices.length && <p>No matching invoice found.{draft && ' A draft can appear after the plan changes. Check again shortly.'}</p>}
          <p>Compare the dates and amounts in <a className="ws-name-link" href="#/invoices">Invoices</a>. Drafts are private to staff. If anything differs, ask Billing to check the staff audit log before starting another change.</p>
        </div>}
      </div>
    </WsDrawer>
  );
}

export function DealDrawer({ open, account, onClose, onDone, openInvoice }) {
  const [opts, setOpts] = useState(null);
  const [error, setError] = useState('');
  const [pick, setPick] = useState('');
  const [period, setPeriod] = useState('MONTHLY');
  const [quantity, setQuantity] = useState('1');
  const [offerCode, setOfferCode] = useState('');
  const [status, setStatus] = useState('active');
  const [trialDays, setTrialDays] = useState('30');
  const [startsOn, setStartsOn] = useState(todayIso());
  const [draftInvoice, setDraftInvoice] = useState(true);
  const [preview, setPreview] = useState(null);
  const quote = preview?.deal;
  const [attempt, setAttempt] = useState(null);
  /* The inputs the shown quote was worked out for; a quote for other inputs is never shown or confirmed. */
  const [quoteKey, setQuoteKey] = useState('');
  const [quoteError, setQuoteError] = useState('');
  const asked = useRef(0);
  /* Anything typed or chosen here: closing then asks first. */
  const [touched, setTouched] = useState(false);
  const [reload, setReload] = useState(0);
  /* The discount limit when this deal needs a second person (Approvals), else null. */
  const [needs, setNeeds] = useState(null);

  useEffect(() => {
    if (!open) return;
    let live = true;
    setOpts(null);
    setError('');
    setPreview(null);
    setAttempt(null);
    setQuoteKey('');
    setTouched(false);
    opsDealOptions(account.id)
      .then((o) => {
        if (!live) return;
        setOpts(o);
        const now = o.current?.planSource ? `${o.current.planSource}:${o.current.planRef}` : '';
        const first = o.plans.find((p) => `${p.source}:${p.ref}` === now) || o.plans.find((p) => p.forThisCustomer) || o.plans[0];
        const same = first && now === `${first.source}:${first.ref}`;
        setQuantity(String((same && o.current?.quantity) || first?.includedUnits || 1));
        setPeriod((same && o.current?.interval === 'year' && first.yearly) || !first?.monthly ? 'YEARLY' : 'MONTHLY');
        setStartsOn(todayIso());
        setStatus('active');
        setTrialDays('30');
        setOfferCode('');
        setDraftInvoice(true);
        setPick(first ? `${first.source}:${first.ref}` : '');
      })
      .catch((e) => { if (live) setError(errorWords(e, 'load the plans')); });
    return () => { live = false; };
  }, [open, account.id, reload]);
  const retry = useCallback(() => setReload((n) => n + 1), []);
  const edit = (fn) => (e) => {
    setTouched(true);
    fn(e);
  };

  const plan = useMemo(() => opts?.plans.find((p) => `${p.source}:${p.ref}` === pick) || null, [opts, pick]);
  useEffect(() => {
    if (plan && !(period === 'YEARLY' ? plan.yearly : plan.monthly)) setPeriod(plan.monthly ? 'MONTHLY' : 'YEARLY');
  }, [plan, period]);
  const offers = (opts?.offers || []).filter((o) => (!o.periods.length || o.periods.includes(period)) && (!o.planCodes.length || (plan?.source === 'book' && o.planCodes.includes(plan.ref))));
  useEffect(() => {
    if (offerCode && !offers.some((o) => o.code === offerCode)) setOfferCode('');
  }, [offers, offerCode]);

  const q = Number(quantity);
  const validQuantity = /^\d+$/.test(quantity) && q >= 1 && q <= 100000;
  const body = plan && validQuantity ? { source: plan.source, ref: plan.ref, period, quantity: q, offerCode: offerCode || null } : null;
  const key = JSON.stringify([account.id, body, reload]);
  useEffect(() => {
    if (!open || !opts || !body || attempt) {
      setPreview(null);
      setQuoteKey('');
      return undefined;
    }
    let live = true;
    /* Only the newest request may set the quote: an older answer arriving late is dropped. */
    const id = ++asked.current;
    setQuoteError('');
    const t = setTimeout(() => {
      opsDealQuote(account.id, body)
        .then((r) => {
          if (!live || id !== asked.current) return;
          if (r.current === undefined || r.renewal === undefined || typeof r.needsApproval !== 'boolean')
            throw new Error('The plan check is unavailable. Refresh the page before starting a subscription.');
          setPreview(r);
          setQuoteKey(key);
          setNeeds(r.needsApproval ? r.limit : null);
          setQuoteError('');
        })
        .catch((e) => live && id === asked.current && (setPreview(null), setQuoteKey(''), setQuoteError(errorWords(e, 'work out the price'))));
    }, 200);
    return () => {
      live = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, key, account.id, opts, attempt]);

  /* A quote is current only for the inputs on screen; while a new one is worked out, nothing can be set. */
  const fresh = Boolean(quote) && quoteKey === key;
  const apps = fresh ? quote.plan.apps : plan?.apps;
  const current = fresh ? preview.current : opts?.current;
  /* An add-on on a running plan stays beside an app it works with; one given on a trial ends with it (server: routes/opsDeals.ts). */
  const stays = (a) => ADD_ONS.some((x) => x.code === a) && ['active', 'past_due'].includes(current?.status) && hostedIn(a, apps);
  const closing = (current?.apps || []).filter(a => apps && !apps.includes(a) && !(a === 'attendance' && apps.includes('people')) && !stays(a));
  const pending = Boolean(body) && !fresh && !quoteError;
  const validTrial = status === 'active' || (/^\d+$/.test(trialDays) && Number(trialDays) >= 1 && Number(trialDays) <= 365);
  const ready = fresh && validTrial && Boolean(startsOn);
  const confirm = async (reason) => {
    const draft = status === 'active' && quote.total > 0 && draftInvoice;
    const review = { accountId: account.id, deal: quote, renewal: preview.renewal, needsApproval: preview.needsApproval, subscriptionUpdatedAt: preview.current?.updatedAt ?? null };
    let r;
    try {
      r = await opsSetDeal(account.id, { ...body, status, trialDays: status === 'trialing' ? Number(trialDays) : null, startsOn, draftInvoice: draft, reason, review });
    } catch (e) {
      if (!needsQuoteCheck(e)) throw e;
      setAttempt({ accountId: account.id, startsOn, deal: quote, draft, conflict: e.status === 409 ? errorWords(e, 'set this subscription') : '' });
      return;
    }
    if (r?.needsApproval) notify.success(`Sent for approval. ${account.name} moves to ${quote.plan.name} when a colleague approves it in Approvals.`);
    else if (r?.invoiceProblem) notify.info(`${account.name} is on ${quote.plan.name}. ${r.invoiceProblem}`);
    else notify.success(r.invoiceId ? `${account.name} is on ${quote.plan.name}. ${openInvoice ? 'Its first invoice is a draft, open now.' : 'The first invoice is drafted in Invoices.'}` : `${account.name} is on ${quote.plan.name}.`);
    onDone(r);
    /* The draft is the next thing to check and send, so staff land on it (toasts here carry no button). */
    if (r?.invoiceId && !r.needsApproval && !r.invoiceProblem && openInvoice) openInvoice(r.invoiceId);
  };

  if (open && attempt?.accountId === account.id) {
    return <SubscriptionCheck account={account} attempt={attempt} onClose={onDone || onClose} />;
  }

  const book = opts?.plans.filter((p) => p.source === 'book') || [];
  const custom = opts?.plans.filter((p) => p.source === 'custom') || [];
  return (
    <ReasonDrawer
      open={open}
      title="New subscription"
      what={`This replaces the current plan for every company on ${account.name}’s account. Check which apps will remain available. Saving the plan does not collect payment.`}
      confirmLabel={needs != null && fresh ? 'Ask for approval' : 'Set subscription'}
      ready={ready}
      dirty={touched}
      onClose={onClose}
      onConfirm={confirm}
    >
      <Err onRetry={retry}>{error}</Err>
      {!opts && !error ? <Loading /> : null}
      {opts && !opts.plans.length ? (
        <p className="ws-card-blurb">No plans to sell yet: publish a price list under Pricing, or make a custom plan.</p>
      ) : null}
      {opts && opts.plans.length ? (
        <>
          <div className="grid gap-1">
            <label htmlFor="deal-plan" className="text-sm font-semibold">Plan</label>
            <select id="deal-plan" className="ui-select" value={pick} onChange={edit((e) => setPick(e.target.value))} aria-describedby="deal-plan-hint">
              {book.length ? (
                <optgroup label="Price list">
                  {book.map((p) => (
                    <option key={p.ref} value={`book:${p.ref}`}>
                      {p.name}
                    </option>
                  ))}
                </optgroup>
              ) : null}
              {custom.length ? (
                <optgroup label="Custom plans">
                  {custom.map((p) => (
                    <option key={p.ref} value={`custom:${p.ref}`}>
                      {p.name}
                      {p.forThisCustomer ? ` (made for ${account.name})` : ''}
                    </option>
                  ))}
                </optgroup>
              ) : null}
            </select>
            {plan ? <span id="deal-plan-hint" className="ws-card-blurb">{fresh && quote.plan.apps ? quote.plan.apps.map(a => APP_NAMES[a] || a).join(', ') : plan.appNames.join(', ')} · counted by {unitName(plan.unit)} · {units(plan.unit, plan.includedUnits)} included</span> : null}
          </div>
          <fieldset className="grid gap-2">
            <legend className="text-sm font-semibold">Billing</legend>
            <div className="flex flex-wrap gap-x-4 gap-y-2">
              {['MONTHLY', 'YEARLY'].map((k) => {
                const has = plan && (k === 'YEARLY' ? plan.yearly : plan.monthly);
                return (
                  <label key={k} className="flex items-center gap-2" style={{ opacity: has ? 1 : 0.5 }}>
                    <input type="radio" name="deal-period" checked={period === k} disabled={!has} onChange={edit(() => setPeriod(k))} />
                    {k === 'MONTHLY' ? 'Monthly' : 'Yearly'}
                    {!has ? <span className="ws-item-sub">not sold</span> : null}
                  </label>
                );
              })}
            </div>
          </fieldset>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="grid gap-1">
              <span className="text-sm font-semibold">How many {plan ? unitName(plan.unit) : 'units'}</span>
              <input className="ui-input tabular-nums" type="text" inputMode="numeric" value={quantity} onChange={edit((e) => setQuantity(e.target.value))} aria-invalid={!validQuantity} style={{ maxWidth: 160 }} />
            </label>
            <label className="grid gap-1">
              <span className="text-sm font-semibold">Offer</span>
              <select className="ui-select" value={offerCode} onChange={edit((e) => setOfferCode(e.target.value))}>
                <option value="">No offer</option>
                {offers.map((o) => (
                  <option key={o.code} value={o.code}>
                    {o.code}: {o.words}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <fieldset className="grid gap-2">
            <legend className="text-sm font-semibold">Starts</legend>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <label className="flex items-center gap-2">
                <input type="radio" name="deal-status" checked={status === 'active'} onChange={edit(() => setStatus('active'))} />
                Paid from
              </label>
              <label className="flex items-center gap-2">
                <input type="radio" name="deal-status" checked={status === 'trialing'} onChange={edit(() => setStatus('trialing'))} />
                Free trial first, from
              </label>
              <label className="flex items-center gap-2">
                <span className="sr-only">Start date</span>
                <input className="ui-input" type="date" value={startsOn} onChange={edit((e) => setStartsOn(e.target.value))} />
              </label>
              {status === 'trialing' ? (
                <label className="flex items-center gap-2">
                  <span>for</span>
                  <input className="ui-input tabular-nums" type="text" inputMode="numeric" value={trialDays} onChange={edit((e) => setTrialDays(e.target.value))} aria-invalid={!validTrial} style={{ width: 90 }} aria-label="Trial days" />
                  <span>days</span>
                </label>
              ) : null}
            </div>
          </fieldset>
          {closing.length ? (
            <p className="ws-notice" role="status">
              {new Intl.ListFormat('en-IN').format(closing.map(appWord))} will close for {account.name}. Their data stays.
            </p>
          ) : null}
          {!validQuantity && <p role="alert">Enter a quantity from 1 to 100,000 in whole units.</p>}
          {!validTrial && <p role="alert">Enter a trial length from 1 to 365 days.</p>}
          {!startsOn && <p role="alert">Choose a start date.</p>}
          {body && <Err>{quoteError}</Err>}
          {pending ? (
            <p className="ws-card-blurb" role="status">
              Working out the price for these choices…
            </p>
          ) : null}
          {fresh ? (
            <dl className="ops-facts" aria-label="Price">
              <dt>List price</dt>
              <dd className="tabular-nums">
                {inr(quote.listAmount)} a {PER[quote.period]}
              </dd>
              {quote.offer ? (
                <>
                  <dt>{quote.offer.code}</dt>
                  <dd className="tabular-nums">
                    −{inr(quote.discount)} ({quote.offer.words})
                  </dd>
                </>
              ) : null}
              <dt>Before GST</dt>
              <dd className="tabular-nums">{inr(quote.periodAmount)}</dd>
              <dt>GST</dt>
              <dd className="tabular-nums">{quote.tax.charged ? inr(quote.tax.amount) : 'None yet'}</dd>
              <dt>{status === 'trialing' ? 'After the trial' : 'They pay'}</dt>
              <dd className="tabular-nums" style={{ fontWeight: 600 }}>
                {inr(quote.total)} a {PER[quote.period]}
              </dd>
              {preview.renewal != null && <><dt>After the offer</dt><dd>{inr(preview.renewal)} a {PER[quote.period]}</dd></>}
            </dl>
          ) : null}
          {needs != null && fresh ? (
            <p className="ws-notice" role="status">
              This takes more than {needs}% off the list price, so a second person must approve it. It goes to Approvals, and nothing changes for {account.name} until a colleague approves it.
            </p>
          ) : null}
          {status === 'active' && fresh && quote.total === 0 ? (
            <p className="ws-notice">This plan costs ₹0 for the first period. No first invoice will be drafted.</p>
          ) : status === 'active' ? (
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={draftInvoice} onChange={edit((e) => setDraftInvoice(e.target.checked))} />
              Draft the first invoice for Billing to check. The client sees it only after it is issued.
            </label>
          ) : null}
        </>
      ) : null}
    </ReasonDrawer>
  );
}

const STATUS = { active: ['Active', 'ws-pill ws-pill--ok'], trialing: ['Trial', 'ws-pill ws-pill--warn'], past_due: ['Overdue', 'ws-pill ws-pill--danger'], paused: ['Paused', 'ws-pill ws-pill--off'], cancelled: ['Cancelled', 'ws-pill ws-pill--off'] };

const subscriptionTabs = [
  ['active', 'Active'],
  ['renewing', 'Renews in 30 days'],
  ['trialing', 'Trial'],
  ['ending', 'Trial ends in 7 days'],
  ['paused', 'Paused'],
  ['past_due', 'Overdue'],
  ['cancelled', 'Cancelled'],
  ['all', 'All'],
];
function renewalReview(s) {
  if (s.status === 'trialing') return 'Trial ends';
  if (s.status === 'cancelled') return 'Cancelled';
  if (s.status === 'paused') return 'Paused';
  if (s.cancelAtPeriodEnd) return 'Plan ends';
  if (s.status === 'past_due') return 'Check payment';
  if (s.nextPlanAmount == null || s.amount == null) return 'Check with Billing';
  if (s.nextPlanAmount > s.amount) return 'Price rises';
  if (s.nextPlanAmount < s.amount) return 'Price falls';
  return 'Same price';
}

const subscriptionColumns = [
  ['Account', 'name'], ['Account ID', 'code'], ['Plan', 'planName'],
  ['Billed', s => s.interval === 'year' ? 'Yearly' : s.interval === 'month' ? 'Monthly' : ''],
  ['Apps', s => s.apps.map(appWord).join('; ')],
  ['Current plan (₹, before GST)', s => s.amount == null ? '' : (s.amount / 100).toFixed(2)],
  ['Next plan estimate (₹, before GST)', s => s.nextPlanAmount == null ? '' : (s.nextPlanAmount / 100).toFixed(2)],
  ['Review', renewalReview],
  ['Next date (IST)', s => dayText(s.status === 'trialing' ? s.trialEndsAt : s.renewsAt)],
  ['Status', s => STATUS[s.status]?.[0] || s.status],
  ['Ends at next date', s => s.status === 'trialing' || s.cancelAtPeriodEnd ? 'Yes' : ''],
];

export function Subscriptions({ openCustomer, openInvoice, openRenewals, openInsights, initialStatus = 'active', views }) {
  const [view, setView] = useQueueView(views, 'subscriptions', initialStatus, {
    tab: [...Object.keys(STATUS), 'all', 'renewing', 'ending'].includes(initialStatus) ? initialStatus : 'active',
    page: 0, q: '',
  });
  const { tab, q, page } = view;
  const setTab = tab => setView(v => ({ ...v, tab, page: 0 }));
  const fetchPage = useCallback(() => opsSubscriptions({ status: tab === 'all' ? '' : tab, page, q: q.trim() }), [tab, page, q]);
  const { data: d, error, reload: load } = useQueue(fetchPage, 'load the subscriptions', q.trim() ? 200 : 0);
  // A cancellation or payment can remove the last result on the current page.
  useEffect(() => {
    if (page > 0 && d && page * d.pageSize >= d.total) {
      setView(v => ({ ...v, page: Math.max(0, Math.ceil(d.total / d.pageSize) - 1) }));
    }
  }, [d, page, setView]);
  const [checking, setChecking] = useState(null);
  const rises = d?.subscriptions?.filter(s => renewalReview(s) === 'Price rises').length;
  const sum = d?.summary;
  const needsPrice = (sum?.activeNeedsPrice ?? 0) + (sum?.pastDueNeedsPrice ?? 0);
  const review = d?.exportReview;
  const canExport = review?.page && (d.total > 5000 || review.all);

  /* Totals as a count line under the title, never figure tiles on a list page (DESIGN.md; design audit step 2).
     Zero clauses drop out; an exception clause takes the warning or red figure and filters the list. */
  const counts = sum
    ? [
        { key: 'mrr', label: sum.activeNeedsPrice ? 'monthly revenue from confirmed prices, before GST · all accounts' : `MRR from ${sum.activeCount ?? 0} active, before GST · all accounts`, value: sum.mrr ? inr(sum.mrr) : 0 },
        { key: 'overdue', label: sum.pastDue && !sum.pastDueNeedsPrice ? `overdue (${inr(sum.pastDueAtRisk)} at risk)` : 'overdue', value: sum.pastDue, tone: 'warn', onClick: () => setTab('past_due'), active: tab === 'past_due' },
        { key: 'trials', label: 'trials end in 7 days', value: sum.trialsEndingThisWeek, onClick: () => setTab('ending'), active: tab === 'ending' },
        { key: 'legacy', label: 'older accounts with no plan (every app open)', value: sum.legacyFailOpen, tone: 'neg' },
      ]
    : null;
  return (
    <>
      <PageHead
        title="Subscriptions"
        description="Choose the account name to check its subscription."
        counts={counts}
        actions={<>
          {openRenewals && <button type="button" className="ws-btn ws-btn--primary" onClick={openRenewals}>Renewal follow-ups</button>}
          {d?.subscriptions?.length > 0 && !canExport && <span role="status">Refresh Subscriptions before exporting. If this continues, ask Support to check the update.</span>}
          {canExport && <FilteredExport data={d} visible={d.subscriptions} refresh={load} allowPage
            fileName={`clor-subscriptions-${tab}`} subject={d.total === 1 ? 'subscription' : 'subscriptions'}
            description={[subscriptionTabs.find(([key]) => key === tab)?.[1], q.trim() && `Search “${q.trim()}”`].filter(Boolean).join(' · ')}
            columns={subscriptionColumns}
            scopeNote={scope => <>{scope === 'all' ? 'All matching plans' : `Page ${page + 1}`} · Prices exclude add-ons and GST. A blank estimate means there is no confirmed next price. Check Renewal follow-ups before quoting.</>}
            load={exportScope => opsSubscriptions({ status: tab === 'all' ? '' : tab, q: q.trim(), page, exportScope, exportCount: d.total, reviewedVersion: review[exportScope] })} />}
        </>}
      />
      {needsPrice > 0 && <div className="ws-notice ops-price-check">
        <div>Across all accounts, {needsPrice} {needsPrice === 1 ? 'plan needs' : 'plans need'} a regular price after an offer ended.
        {' '}Check with Billing before quoting.</div>
        {openInsights && <button type="button" className="ws-btn" onClick={openInsights}>Review prices in Insights</button>}
      </div>}
      <Tabs
        label="Which subscriptions"
        value={tab}
        onChange={setTab}
        tabs={subscriptionTabs}
      />
      <div className="ops-price-actions">
        <input className="ui-input ops-offer-search" type="search" maxLength={120} aria-label="Search subscriptions" placeholder="Account, company, code or plan" value={q} onChange={e => setView({ tab, page: 0, q: e.target.value })} />
        {d?.total != null && <span role="status">{d.total} {d.total === 1 ? 'subscription' : 'subscriptions'}</span>}
        {d?.checkedAt && <span className="ws-item-sub">Checked {dayTimeText(d.checkedAt)} IST</span>}
      </div>
      {d?.subscriptions?.length > 0 && <p className="ws-card-blurb">
        {tab === 'renewing' && <><strong>{rises} price {rises === 1 ? 'rise' : 'rises'} on this page.</strong>{' '}
          Billing checks renewals daily before contacting customers. </>}
        Plan prices exclude add-ons and GST. Check the invoice before quoting a total.
      </p>}
      <Err onRetry={load}>{error}</Err>
      {!d?.subscriptions ? (
        error ? null : <Loading />
      ) : !d.subscriptions.length ? (
        <Empty>{q ? 'No subscriptions match this search.' : 'No subscriptions with this status.'}</Empty>
      ) : (
        <div className="ws-table-wrap">
          <table className="ws-table ops-stack ops-queue-table">
            <caption className="sr-only">Subscriptions</caption>
            <thead>
              <tr>
                <th>Account</th>
                <th className="">Plan</th>
                <th className="">Apps</th>
                <th className="num">Plan price</th>
                <th className="num">Next date</th>
                <th>State</th>
              </tr>
            </thead>
            <tbody>
              {d.subscriptions.map((s) => (
                <tr key={s.accountId}>
                  <td data-label="Account">
                    <button type="button" className="ws-name-link" onClick={() => openCustomer(s.accountId)}>
                      {s.name}
                    </button>
                  </td>
                  <td data-label="Plan" style={{ whiteSpace: 'normal' }}>
                    {s.planName ? `${s.planName}${s.interval ? ` · ${s.interval === 'year' ? 'yearly' : 'monthly'}` : ''}` : s.status === 'trialing' ? 'Trial' : <span className="ws-item-sub">No price set</span>}
                    {s.quantity && s.unit ? <div className="ws-item-sub">{units(s.unit, s.quantity)}</div> : null}
                  </td>
                  <td data-label="Apps" style={{ whiteSpace: 'normal' }}>{s.apps.map(appWord).join(', ') || '—'}</td>
                  <td data-label="Plan price" className="num">
                    <span>Now {inr(s.amount)}</span>
                    {s.nextPlanAmount != null && <div>Next plan {inr(s.nextPlanAmount)}</div>}
                    {s.status === 'active' && !s.cancelAtPeriodEnd && (s.nextPlanAmount == null || s.amount !== s.nextPlanAmount) && <div><strong>{renewalReview(s)}</strong></div>}
                    {s.offerCode && s.amount != null && s.amount !== s.listAmount ? <div className="ws-item-sub">{s.offerCode}{s.offerEndsAt && ` ends ${day(s.offerEndsAt)}`}</div> : null}
                  </td>
                  <td data-label="Next date" className="num">{s.status === 'trialing' ? `Ends ${day(s.trialEndsAt)}` : s.cancelAtPeriodEnd ? `Ends ${day(s.renewsAt)}` : day(s.renewsAt)}</td>
                  <td data-label="State">
                    {tab === 'renewing' && s.nextPlanAmount != null && openInvoice && <div>
                      <button type="button" className="ws-link" aria-label={`Check renewal for ${s.name}`} onClick={() => setChecking(s)}>Check renewal</button>
                    </div>}
                    <span className={STATUS[s.status]?.[1] || 'ws-pill'}>{STATUS[s.status]?.[0] || s.status}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {checking && <SubscriptionReview plan={checking} openCustomer={openCustomer} openInvoice={openInvoice}
        onClose={() => { setChecking(null); load(); }} />}
      {d && <Pager page={page} pages={Math.ceil(d.total / d.pageSize)} onPage={page => setView(v => ({ ...v, page }))} />}
    </>
  );
}
