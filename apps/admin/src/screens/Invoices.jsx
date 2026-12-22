import React, { useEffect, useRef } from 'react';
import { istDay } from '@ui/utils/dates';
import { emoji } from '@ui/components/ui/emoji';

import { CountLine } from '@ui/components/ui/CountLine';
import { Empty, LoadError, Loading, PageHead } from './wsKit';
import { inr } from './InvoiceDocument';
import { BILLING_ROLE_MESSAGE, InvoiceDrawer, InvoiceTable, invoiceDay, useInvoices } from './InvoiceDrawer';
import BillingDocs from './BillingDocs';
import './workspace.css';
import './ws-plan.css';

/* The colour icon an empty list shows: the one its menu item wears. */
const EMPTY_ICON = emoji('page-facing-up');

/**
 * Workspace → Plan → Invoices (R&D hand-off WS-10): every tax invoice CLOR
 * has issued to this account (server: routes/billing.ts GET /billing/invoices),
 * the money paid this financial year, and the next one to pay. Each opens as
 * the document — with its GST breakup and place of supply — to print, save as
 * PDF or pay.
 *
 * The list carries each invoice's period, taxable value, GST and total, so the
 * table and fiscal-year GST total are the server's own figures. The
 * CGST/SGST or IGST split and the place of supply are on the document.
 */

/** 1 April of the Indian financial year that `now` falls in. */
export function fyStart(now = new Date()) {
  const date = istDay(now);
  const y = Number(date.slice(0, 4)) - (date.slice(5, 7) < '04' ? 1 : 0);
  return new Date(`${y}-04-01T00:00:00+05:30`);
}

/** The Invoices page's figures, from the list alone. */
export function invoiceFigures(invoices, now = new Date()) {
  const from = fyStart(now);
  const until = new Date(`${Number(istDay(from).slice(0, 4)) + 1}-04-01T00:00:00+05:30`);
  const inYear = value => new Date(value) >= from && new Date(value) < until;
  const paid = invoices.filter(i => i.status === 'PAID' && inYear(i.paidAt || i.issueDate));
  let paidThisFy = 0, credits = 0, withheld = 0, waived = 0;
  for (const i of paid) {
    const tds = i.tdsDeducted ?? 0;
    const credit = i.creditApplied ?? 0;
    const settled = i.paidAmount ?? i.total - tds;
    paidThisFy += Math.max(0, settled - credit);
    credits += credit;
    withheld += tds;
    waived += Math.max(0, i.total - tds - settled);
  }
  const unpaid = invoices.filter((i) => i.status === 'ISSUED' && !i.checkingPayment);
  /* GST charged on this year's issued and paid invoices. */
  const thisFy = invoices.filter((i) => (i.status === 'PAID' || i.status === 'ISSUED') && inYear(i.issueDate || i.createdAt));
  const next = [...unpaid].sort((a, b) => new Date(a.dueDate || a.issueDate) - new Date(b.dueDate || b.issueDate))[0] || null;
  return {
    paidThisFy, credits, withheld, waived,
    paidCount: paid.length,
    next,
    unpaidTotal: unpaid.reduce((n, i) => n + Number(i.total || 0), 0),
    unpaidCount: unpaid.length,
    overdue: unpaid.filter((i) => i.overdue).length,
    gstThisFy: thisFy.reduce((n, i) => n + Number(i.taxTotal || 0), 0),
    gstCount: thisFy.filter((i) => Number(i.taxTotal || 0) > 0).length,
  };
}

export default function Invoices({ params }) {
  const viewer = useInvoices();
  const { invoices, failed, restricted, reload, payOnline, openInvoice } = viewer;
  /* From the search bar: an invoice found by its number opens here, once the list is in. */
  const wanted = typeof params?.invoice === 'string' ? params.invoice : '';
  const opened = useRef('');
  useEffect(() => {
    if (!wanted || opened.current === wanted || !invoices?.some((i) => i.id === wanted)) return;
    opened.current = wanted;
    openInvoice(wanted);
  }, [wanted, invoices, openInvoice]);
  const f = invoices ? invoiceFigures(invoices) : null;
  const year = Number(istDay(fyStart()).slice(0, 4));
  const fyName = `FY ${year}–${String(year + 1).slice(2)}`;
  const exclusions = f ? [
    f.credits && `${inr(f.credits)} in subscription credits`,
    f.withheld && `${inr(f.withheld)} in tax withheld (TDS)`,
    f.waived && `${inr(f.waived)} waived by CLOR`,
  ].filter(Boolean) : [];

  return (
    <div className="ws ws-billing-invoices">
      <div className="ws-inner ws-board">
        <PageHead
          crumbs={['Billing', 'Invoices']} scope="account"
          title="Invoices"
          description="Tax invoices issued to this account by CLOR."
          actions={
            invoices?.length ? (
              <button type="button" className="ws-btn ws-btn--quiet" onClick={() => openInvoice(invoices[0].id)}>
                Open latest invoice
              </button>
            ) : null
          }
        />

        {f ? (
          <CountLine label="Invoice figures" items={[
            { key: 'due', label: f.next ? `${f.overdue ? 'to pay, overdue since' : 'to pay, next due'} ${invoiceDay(f.next.dueDate)}` : 'to pay', value: f.unpaidTotal ? inr(f.unpaidTotal) : null, tone: f.overdue ? 'neg' : undefined },
            { key: 'paid', label: `paid in ${fyName}`, value: f.paidCount ? inr(f.paidThisFy) : null },
            { key: 'gst', label: `GST on invoices in ${fyName}`, value: f.gstThisFy ? inr(f.gstThisFy) : null },
          ]} />
        ) : null}

        {exclusions.length > 0 && (
          <p className="ws-foot-note">The amount paid excludes {new Intl.ListFormat('en-IN').format(exclusions)}.</p>
        )}

        <section className="ws-section" aria-label="Invoice history">
          {restricted ? (
            <p className="ws-foot-note">{BILLING_ROLE_MESSAGE}</p>
          ) : failed ? (
            <LoadError onRetry={reload}>Invoices could not be loaded. Try again in a minute.</LoadError>
          ) : invoices === null ? (
            <Loading shape="rows" label="Loading invoices…" />
          ) : !invoices.length ? (
            <Empty icon={EMPTY_ICON} compact>No invoices yet. CLOR’s tax invoices for your plan will appear here.</Empty>
          ) : (
            <>
              {invoices.some(i => i.checkingPayment) && <p className="ws-notice">Finance is checking a payment. Please do not pay the invoice under review again.</p>}
              <p className="ws-foot-note ws-invoice-hint">
                Open an invoice to print, save as PDF, or see the GST breakdown.
                {invoices.some(i => i.paymentStarted) ? <span>Open the invoice to check the payment before paying again.</span> : f.unpaidCount ? (
                  <span>{payOnline ? 'Pay an unpaid invoice online, by UPI QR, or by bank transfer.' : 'Card payments are unavailable. Open an unpaid invoice to see the UPI QR and bank details.'}</span>
                ) : null}
              </p>
              <InvoiceTable invoices={invoices} onOpen={openInvoice} detail />
            </>
          )}
        </section>

        <BillingDocs />

        <InvoiceDrawer viewer={viewer} />
      </div>
    </div>
  );
}
