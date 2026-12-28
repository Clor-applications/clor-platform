import { dayText } from '@ui/utils/errorWords';
import { accountPlanStatus, trialTiming } from './adminHomeData';
import { RenewalPanel } from './RenewalPanel';
import React, { useEffect, useState } from 'react';

import { emoji } from '@ui/components/ui/emoji';
import { getAccountOverview } from '@platform/admin/admin';
import { memberDirectory } from '@platform/admin/account';
import { requestOpenScreen } from '@platform/context';
import { getEntitlement } from '@ui/api/features';
import { Empty, LoadError, Loading, PageHead, SeatRow, appInfo } from './wsKit';
import { inr } from './InvoiceDocument';
import { BILLING_ROLE_MESSAGE, InvoiceDrawer, InvoiceTable, useInvoices } from './InvoiceDrawer';
import { seatsByApp } from './overviewFigures';
import PlanChange from './PlanChange';
import './workspace.css';
import './ws-plan.css';
import { planWord } from './planWords';

/**
 * Workspace → Plan → Billing & seats (redesign W-R8, R&D hand-off CLOR-03).
 *
 * The plan an account is on is real — stored, deciding what the product
 * offers, and read here from the server — and so is the usage. So are the
 * invoices CLOR has issued to this account (roadmap item 8, server:
 * routes/billing.ts GET /billing/invoices): each opens as the document, and an
 * unpaid one shows how to pay it: online by card, UPI or netbanking on the
 * active gateway's page when CLOR has one turned on (billing/payLinks.ts),
 * and a UPI QR with the amount filled in and CLOR's bank account. Back from
 * the gateway (?paid=<invoice>), the page asks whether it was paid.
 *
 * Seats per app are the Overview's: active members who can open the app in
 * any company, against the seats the subscription bought where it meters them.
 */
const used = (n, limit) => n == null ? '—' : limit == null ? n : `${n} / ${limit}`;
/** What a seat is in each app, in words; seats are counted from the account's members. */
const SEAT_IS = {
  accounting: 'A seat is one person who can open Books.',
  people: 'A seat is one person who can open People.',
  payroll: 'A seat is one person who can open Payroll.',
  attendance: 'A seat is one person who can open Attendance. Devices are free.',
};
/** How many invoices Billing & seats lists; the Invoices page has them all. */
const RECENT = 3;
/* The colour icon the empty invoice list shows: the one the Invoices menu item wears. */
const EMPTY_ICON = emoji('page-facing-up');

export default function BillingPreview() {
  const [summary, setSummary] = useState(null);
  const [members, setMembers] = useState(null);
  const [tries, setTries] = useState(0);
  const [manualRefresh, setManualRefresh] = useState(0);
  const [editingReminders, setEditingReminders] = useState(false);
  const viewer = useInvoices();
  const revision = tries + viewer.paymentRevision;
  // Responses from the previous check must disappear as soon as a new check starts.
  const { plan, usage, overview } = summary?.revision === revision ? summary : {};
  const planState = summary?.revision !== revision ? 'loading' : overview ? 'ready' : 'failed';
  const directory = members?.revision === revision ? members.directory : null;
  const { invoices, failed: invoicesFailed, restricted, reload: reloadInvoices, payOnline, openInvoice } = viewer;

  function refreshBilling() {
    if (editingReminders || planState === 'loading') return;
    setManualRefresh(n => n + 1);
    setTries(n => n + 1);
    reloadInvoices();
  }

  useEffect(() => {
    let cancelled = false;
    Promise.all([getEntitlement().catch(() => null), getAccountOverview().catch(() => null)]).then(([ent, acct]) => {
      if (cancelled) return;
      const loadedPlan = ent?.plan || acct?.plan;
      // A feature tier alone cannot confirm the sold subscription.
      setSummary({
        revision,
        plan: loadedPlan ? { ...loadedPlan, limits: ent?.limits ?? acct?.plan?.limits ?? loadedPlan.limits } : null,
        usage: acct?.usage || ent?.usage || null,
        overview: acct,
      });
    });
    /* The directory counts seats in use; only owners and administrators may read it, so anyone else sees no seats. */
    memberDirectory()
      .then((d) => !cancelled && setMembers({ revision, directory: Array.isArray(d?.members) ? d.members : 'unavailable' }))
      .catch(error => {
        if (!cancelled && error?.status !== 403) setMembers({ revision, directory: 'unavailable' });
      });
    return () => {
      cancelled = true;
    };
  }, [revision]);

  const unpaid = (invoices || []).filter((i) => i.status === 'ISSUED' && !i.checkingPayment);
  const pending = unpaid.some(i => i.paymentStarted);
  const seatApps = (overview?.seats || []).map((s) => s.app).filter((a) => appInfo(a));
  const seats = Array.isArray(directory) && seatApps.length ? seatsByApp(directory, overview?.seats, seatApps) : null;
  const runRate = overview?.runRate || null;
  const renewal = overview?.renewal || null;
  const billedTo = invoices?.[0]?.buyerName || overview?.account?.name || null;
  const trial = renewal?.status === 'trialing';
  const planStatus = accountPlanStatus(plan, renewal);
  const planWhen = renewal?.renewsAt ? `renews ${dayText(renewal.renewsAt)}` : renewal?.endsAt ? (trial ? trialTiming(renewal) : 'ends ' + dayText(renewal.endsAt)) : null;

  return (
    <div className="ws ws-billing-plan">
      <div className="ws-inner ws-board">
        <PageHead
          crumbs={['Billing', 'Plan & seats']} scope="account"
          title="Plan & seats"
          description="What you pay for, what you use, and what counts as a seat in each app."
          actions={
            <>
              <button type="button" className="ws-btn ws-btn--quiet"
                aria-disabled={editingReminders || planState === 'loading'}
                aria-describedby={editingReminders ? 'ws-refresh-help' : undefined}
                onClick={refreshBilling}>Refresh billing</button>
              <PlanChange
                key={manualRefresh}
                asButton
                onPlanChanged={() => {
                  setTries(n => n + 1);
                  reloadInvoices();
                }}
                onInvoice={(id) => {
                  reloadInvoices();
                  openInvoice(id);
                }}
              />
            </>
          }
        />

        {editingReminders && <p id="ws-refresh-help" className="ws-billing-note" role="status">
          Finish reviewing your reminder settings before refreshing billing.
        </p>}
        <section className="ws-billing-summary" aria-label="Plan and billing summary">
          <div>
            <h2 className="ws-h2">Current plan</h2>
            {planState === 'loading' ? (
              <p role="status" className="ws-billing-note">Loading the plan…</p>
            ) : planState === 'failed' ? (
              <LoadError onRetry={editingReminders ? null : refreshBilling}>The plan could not be loaded.</LoadError>
            ) : (
              <>
                <p className="ws-billing-plan-name">{overview?.plan?.name || plan?.name || 'Plan unavailable'}</p>
                {plan ? (
                  <p className="ws-billing-note">
                    {trial && planStatus === 'expired' && planWhen ? `Your trial ${planWhen}` :
                      (planStatus ? planWord(planStatus) : 'Needs attention') + (planWhen ? ` · ${planWhen}` : '')}
                  </p>
                ) : null}
                {usage ? (
                  <dl className="ws-billing-usage">
                    <div><dt>Users</dt><dd>{used(usage.users, plan?.limits?.maxUsers)}</dd></div>
                    <div><dt>Companies</dt><dd>{used(usage.companies, plan?.limits?.maxCompanies)}</dd></div>
                  </dl>
                ) : null}
              </>
            )}
          </div>
          <div>
            <h2 className="ws-h2">Billing summary</h2>
            {billedTo ? <p className="ws-billing-note">Billed to {billedTo}</p> : null}
            <dl className="ws-billing-amounts">
              {trial && !runRate?.monthly && !runRate?.periodAmount ? (
                <div><dt>After the trial</dt><dd>Ask Billing for a price</dd></div>
              ) : runRate?.periodAmount != null ? (
                <div>
                  <dt>{runRate.interval === 'year' ? 'Per year' : 'Per month'}{trial && ' after trial'}<span className="ws-billing-note">Plan and add-ons before GST</span></dt>
                  <dd>{inr(runRate.periodAmount)}</dd>
                </div>
              ) : runRate ? (
                <div>
                  <dt>{trial ? 'Monthly estimate after trial' : 'Per month'}<span className="ws-billing-note">{runRate.monthly != null ? 'At current seat counts' : (runRate.unpriced || []).map((a) => appInfo(a)?.name || a).join(', ') || 'Ask CLOR for the price'}</span></dt>
                  <dd>{runRate.monthly != null ? inr(runRate.monthly) : 'Not priced yet'}</dd>
                </div>
              ) : null}
              <div>
                <dt>To pay<span className="ws-billing-note">{invoices === null ? (invoicesFailed ? 'Invoices unavailable' : 'Loading invoices…') : pending ? 'Check payment status' : unpaid.length ? `${unpaid.length} unpaid` : invoices.some(i => i.checkingPayment) ? 'Under review' : 'Nothing unpaid'}</span></dt>
                <dd>{invoices === null ? '—' : inr(unpaid.reduce((n, i) => n + Number(i.total || 0), 0))}</dd>
              </div>
            </dl>
          </div>
        </section>

        {!restricted && <RenewalPanel refresh={revision} onEditing={setEditingReminders} openInvoice={openInvoice} />}

        {directory === 'unavailable' && seatApps.length > 0 && (
          <LoadError onRetry={editingReminders ? null : refreshBilling}>Seat usage could not be loaded.</LoadError>
        )}
        {seats ? (
          <section className="ws-section" aria-labelledby="ws-seats-title">
            <h2 id="ws-seats-title" className="ws-h2">Seats by app</h2>
            <div className="ws-seats">
              {seats.map((x) => (
                <SeatRow key={x.app} app={x.app} used={x.used} limit={x.bought} unit={x.used === 1 && x.bought == null ? 'user' : 'users'} note={SEAT_IS[x.app]} />
              ))}
            </div>
          </section>
        ) : null}

        <section className="ws-section" aria-labelledby="ws-invoices-title">
          <div className="ws-section-head">
            <h2 id="ws-invoices-title" className="ws-h2">Invoices</h2>
            <button type="button" className="ws-link" onClick={() => requestOpenScreen('invoices')}>
              View all invoices
            </button>
          </div>
          {restricted ? (
            <p className="ws-foot-note">{BILLING_ROLE_MESSAGE}</p>
          ) : invoicesFailed ? (
            <LoadError onRetry={reloadInvoices}>Invoices could not be loaded. Try again in a minute.</LoadError>
          ) : invoices === null ? (
            <Loading shape="rows" rows={3} label="Loading invoices…" />
          ) : !invoices.length ? (
            <Empty icon={EMPTY_ICON} compact>No invoices yet. CLOR’s tax invoices for your plan will appear here.</Empty>
          ) : (
            <InvoiceTable invoices={invoices.slice(0, RECENT)} onOpen={openInvoice} />
          )}
          {invoices?.some(i => i.checkingPayment) && (
            <p className="ws-notice">Finance is checking a payment. Do not pay the invoice under review again. View all invoices to check its status.</p>
          )}
          {pending ? <p className="ws-notice">Open the invoice to check the payment before paying again.</p> : unpaid.length ? (
            <p className="ws-foot-note">
              {`${unpaid.length === 1 ? 'One invoice is' : `${unpaid.length} invoices are`} unpaid. ${payOnline ? 'Open an invoice to pay online by card, UPI or netbanking, or use the UPI QR or bank details.' : 'Card payments are unavailable. Open an invoice to see the UPI QR and bank details.'}`}
            </p>
          ) : null}
        </section>

        <InvoiceDrawer viewer={viewer} />
      </div>
    </div>
  );
}
