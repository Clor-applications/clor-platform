import React, { useCallback, useEffect, useRef, useState } from 'react';

import { invoiceHistory } from '../invoiceHistory';
import { notify } from '@ui/components/ui/notify';
import { requestOpenScreen } from '@platform/context';
import { apiFetch } from '@platform/http';
import { printElement } from '@ui/utils/printElement';
import { WsDrawer } from './wsKit';
import { InvoiceDocument, inr } from './InvoiceDocument';
import { errorWords } from '@ui/utils/errorWords';
import { Button } from '@ui/components/ui/Primitives';

/**
 * CLOR's invoices to this account (roadmap item 8, server: routes/billing.ts),
 * shared by Billing & seats and Invoices: the list, one invoice opened as the
 * document, paying it online on the active gateway's page, and the way back
 * from that page (?paid=<invoice>), where the server is asked whether it was
 * paid before the invoice is shown again. The link in CLOR's invoice emails
 * (?invoice=<invoice>) opens that invoice the same way, once.
 */
export const BILLING_ROLE_MESSAGE = 'Account owners, administrators and billing admins can view these billing documents.';

export function useInvoices() {
  const [invoices, setInvoices] = useState(null);
  /* A list that could not be read stays unread (null): an empty list would say "No invoices yet". */
  const [failure, setFailure] = useState(null);
  const [payOnline, setPayOnline] = useState(false);
  const [open, setOpen] = useState(null);
  const [paying, setPaying] = useState(false);
  const [paymentRevision, setPaymentRevision] = useState(0);

  const live = useRef(true);
  const detailRequest = useRef(0);
  const listRequest = useRef(0);
  const listInvoices = useCallback(async () => {
    const request = ++listRequest.current;
    try {
      const r = await invoiceHistory(() => live.current && request === listRequest.current);
      if (!r || !live.current || request !== listRequest.current) return;
      setFailure(null);
      setInvoices(r.invoices);
      setPayOnline(Boolean(r.payOnline));
    } catch (error) {
      if (!live.current || request !== listRequest.current) return;
      setFailure(error?.status === 403 ? 'restricted' : 'unavailable');
      setInvoices(null);
      setPayOnline(false);
    }
  }, []);
  const reload = () => {
    setInvoices(null);
    setPayOnline(false);
    setFailure(null);
    listInvoices();
  };

  // A late response must never replace a different invoice or reopen a closed drawer.
  const close = () => {
    detailRequest.current++;
    setOpen(null);
    setPaying(false);
  };
  const loadInvoice = useCallback(async (id, check = false) => {
    const request = ++detailRequest.current;
    const current = () => live.current && request === detailRequest.current;
    const path = '/billing/invoices/' + encodeURIComponent(id);
    setOpen({ loading: true, check });
    setPaying(false);
    let result;
    if (check) {
      try {
        result = await apiFetch(path + '/pay/check', { method: 'POST', body: {} });
      } catch (error) {
        if (error?.status === 403 || error?.status === 404) {
          if (current()) setOpen({ error: error.status === 403 ? BILLING_ROLE_MESSAGE : 'This invoice is unavailable.' });
          return;
        }
      } finally {
        // The status check can settle a renewal even if its reply is lost.
        if (live.current) {
          setPaymentRevision(n => n + 1);
          listInvoices();
        }
      }
    }
    if (!current()) return;
    try {
      const inv = await apiFetch(path);
      if (!current()) return;
      if (inv?.id !== id) throw new Error();
      const pending = inv.status === 'ISSUED' && !inv.checkingPayment && (check || inv.paymentStarted);
      setOpen({ inv, pending, canResume: pending && result?.canResume === true && result.paid === false,
        unavailable: pending && check && !result });
      if (check && inv.status === 'PAID') notify.success('Paid. Thank you. The invoice is marked paid.');
    } catch (error) {
      if (current()) setOpen({ error: error?.status === 403 ? BILLING_ROLE_MESSAGE : errorWords(error, 'open this invoice'),
        retry: [403, 404].includes(error?.status) ? null : { id, check } });
    }
  }, [listInvoices]);
  const openInvoice = useCallback(id => loadInvoice(id), [loadInvoice]);

  useEffect(() => {
    live.current = true;
    // Defer reading and consuming the one-use link until the mount is confirmed.
    let cancelled = false;
    Promise.resolve().then(() => {
      if (cancelled) return;
      const url = new URL(window.location.href);
      const back = url.searchParams.get('paid');
      const asked = url.searchParams.get('invoice');
      if (back || asked) {
        url.searchParams.delete('paid');
        url.searchParams.delete('invoice');
        window.history.replaceState(window.history.state, '', url.toString());
        loadInvoice(back || asked, Boolean(back));
      }
      if (!back) listInvoices();
    });
    return () => {
      cancelled = true;
      live.current = false;
    };
  }, [loadInvoice, listInvoices]);

  const payNow = async (inv) => {
    if (paying || inv !== open?.inv || !inv.payOnline || inv.status !== 'ISSUED' || inv.checkingPayment || open.pending) return;
    const request = ++detailRequest.current;
    setPaying(true);
    try {
      const here = new URL(window.location.href);
      here.searchParams.set('paid', inv.id);
      const r = await apiFetch(`/billing/invoices/${encodeURIComponent(inv.id)}/pay`, { method: 'POST', body: { returnTo: here.toString() } });
      if (!live.current || request !== detailRequest.current) return;
      if (!r?.url) throw new Error();
      window.location.assign(r.url);
    } catch (error) {
      if (!live.current || request !== detailRequest.current) return;
      setPaying(false);
      if (error?.status === 403) {
        setOpen({ error: 'You cannot start this payment. Ask the account owner to check the invoice.' });
      } else {
        setOpen({ inv, pending: true, unavailable: true });
      }
      listInvoices();
    }
  };

  const resume = () => setOpen(previous => previous?.canResume ? { inv: previous.inv } : previous);
  return { invoices, failed: Boolean(failure), restricted: failure === 'restricted', reload, payOnline,
    open, openInvoice, loadInvoice, close, payNow, paying, resume, paymentRevision };
}

/** One invoice as the document, with Print or save as PDF and, when CLOR takes payments online, Pay. */
export function InvoiceDrawer({ viewer }) {
  const paper = useRef(null);
  const { open, close, payNow, paying, resume, loadInvoice } = viewer;
  if (!open) return null;
  const { inv, pending, canResume, retry } = open;
  const showPay = inv?.payOnline && inv.status === 'ISSUED' && !inv.checkingPayment && !pending;
  const help = () => {
    close();
    requestOpenScreen('support', { payment: { invoiceId: inv.id } });
  };
  return (
    <WsDrawer
      open
      onClose={close}
      widthClass="w-[min(56rem,96vw)]"
      title={open.inv?.number ? `Invoice ${open.inv.number}` : 'Invoice'}
      footer={
        <div className="ws flex flex-wrap justify-end gap-2">
          <button type="button" className="ws-btn ws-btn--quiet" onClick={close}>
            Close
          </button>
          {open.inv ? (
            <button type="button" className={showPay ? 'ws-btn ws-btn--quiet' : 'ws-btn ws-btn--primary'} onClick={() => paper.current?.firstElementChild && printElement({ element: paper.current.firstElementChild, title: `CLOR invoice ${open.inv.number}` })}>
              Print or save as PDF
            </button>
          ) : null}
          {showPay ? (
            <Button plain className="ws-btn ws-btn--primary" loading={paying} onClick={() => payNow(open.inv)}>
              {`Pay ${inr(open.inv.total)} online`}
            </Button>
          ) : null}
        </div>
      }
    >
      {inv ? <>
        {(pending || inv.checkingPayment || inv.status === 'PAID') && <div className="ws grid gap-2 mb-3">
          {pending && <div role="status" className="ws-notice">
            <strong>{open.unavailable ? 'Payment status unavailable.' : canResume ? 'No payment recorded on this page yet.' : 'Payment not confirmed.'}</strong>
            <p>Do not pay again if money left your account or the transaction is pending. Check your bank or UPI app first.</p>
            <p>Checking the status does not start a payment.</p>
          </div>}
          <div className="flex flex-wrap gap-2">
            {(pending || inv.checkingPayment) && <button type="button" className="ws-btn ws-btn--primary" onClick={() => loadInvoice(inv.id, true)}>Check payment status</button>}
            <button type="button" className="ws-btn ws-btn--quiet" onClick={help}>Ask about this payment</button>
            {canResume && inv.payOnline && <button type="button" className="ws-btn ws-btn--quiet" onClick={resume}>I checked and did not pay</button>}
          </div>
        </div>}
        <div ref={paper} className="ws-invoice-document">
          <InvoiceDocument invoice={pending || inv.paymentStarted ? { ...inv, payTo: null } : inv} />
        </div>
      </> : open.error ? <>
        <p role="alert">{open.error}{retry?.check && ' Do not pay again until you confirm the result.'}</p>
        {retry && <button type="button" className="ws-btn ws-btn--quiet" onClick={() => loadInvoice(retry.id, retry.check)}>Try again</button>}
      </> : <p role="status" className="ws-card-blurb">{open.check ? 'Checking payment status…' : 'Opening…'}</p>}
    </WsDrawer>
  );
}

export const invoiceDay = (d) => (d ? new Date(d).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' }) : '—');

/** Paid is ordinary text. Reserve coloured tags for exceptions. */
export function InvoicePill({ inv }) {
  if (inv.checkingPayment) return <span className="ws-pill ws-pill--warn">Payment under review</span>;
  if (inv.paymentStarted) return <span className="ws-pill ws-pill--warn">Check payment</span>;
  if (inv.status === 'PAID') return <span>{inv.creditApplied ? 'Paid with credits' : 'Paid'}</span>;
  if (inv.status === 'VOID') return <span className="ws-pill ws-pill--neutral">Cancelled</span>;
  if (inv.status === 'ISSUED' && inv.overdue) return <span className="ws-pill ws-pill--danger">Overdue</span>;
  if (inv.status === 'ISSUED') {
    const due = inv.dueDate ? new Date(inv.dueDate).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' }) : null;
    return <span className="ws-pill ws-pill--warn">{due ? `Due ${due}` : 'Unpaid'}</span>;
  }
  return <span className="ws-pill ws-pill--neutral">{inv.status}</span>;
}

/**
 * The months an invoice bills, short: "1–30 Nov 2026", "15 Oct – 14 Nov 2026".
 * An invoice without a period (an older one, or a one-off) says when it was issued.
 */
export function invoicePeriod(inv) {
  const parse = (d) => (d ? new Date(`${String(d).slice(0, 10)}T00:00:00`) : null);
  const a = parse(inv?.periodStart);
  const b = parse(inv?.periodEnd);
  if (!a || Number.isNaN(a.getTime())) return inv?.issueDate ? `Issued ${invoiceDay(inv.issueDate)}` : '—';
  const fmt = (d, o) => d.toLocaleDateString('en-IN', o);
  if (!b || Number.isNaN(b.getTime())) return `From ${fmt(a, { day: 'numeric', month: 'short', year: 'numeric' })}`;
  if (a.getFullYear() !== b.getFullYear()) return `${fmt(a, { day: 'numeric', month: 'short', year: 'numeric' })} – ${fmt(b, { day: 'numeric', month: 'short', year: 'numeric' })}`;
  if (a.getMonth() !== b.getMonth()) return `${fmt(a, { day: 'numeric', month: 'short' })} – ${fmt(b, { day: 'numeric', month: 'short', year: 'numeric' })}`;
  return `${a.getDate()}–${fmt(b, { day: 'numeric', month: 'short', year: 'numeric' })}`;
}

/**
 * CLOR's invoices as a table (R&D CLOR-03 / WS-10): number (opens it), the
 * period billed, the money, the state and the PDF. `detail` adds the taxable
 * value and the GST before the total, as the Invoices page draws it.
 */
export function InvoiceTable({ invoices, onOpen, caption = 'Invoices from CLOR', detail = false }) {
  return (
    <div className="ws-table-wrap">
      <table className="ws-table ws-invoice-table">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <th>Invoice</th>
            <th className="ws-invoice-wide">Period</th>
            {detail ? <th className="num ws-invoice-wide">Taxable</th> : null}
            {detail ? <th className="num ws-invoice-wide">GST</th> : null}
            <th className="num">{detail ? 'Total' : 'Amount'}</th>
            <th className="ws-invoice-wide">Status</th>
            <th className="ws-invoice-wide"><span className="sr-only">Document</span></th>
          </tr>
        </thead>
        <tbody>
          {invoices.map((i) => (
            <tr key={i.id}>
              <td>
                <button type="button" className="ws-name-link ws-inv-number" onClick={() => onOpen(i.id)}>
                  {i.number}
                </button>
                <div className="ws-invoice-narrow">
                  <div className="ws-invoice-meta">
                    <span>{invoicePeriod(i)}</span>
                    <InvoicePill inv={i} />
                  </div>
                  {detail ? (
                    <div className="ws-invoice-meta ws-invoice-tax">
                      <span>Taxable {inr(i.subtotal)}</span>
                      <span>GST {inr(i.taxTotal)}</span>
                    </div>
                  ) : null}
                </div>
              </td>
              <td className="ws-invoice-wide">{invoicePeriod(i)}</td>
              {detail ? <td className="num ws-invoice-wide">{inr(i.subtotal)}</td> : null}
              {detail ? <td className="num ws-invoice-wide">{inr(i.taxTotal)}</td> : null}
              <td className={`num${detail ? ' ws-inv-total' : ''}`}>{inr(i.total)}</td>
              <td className="ws-invoice-wide"><InvoicePill inv={i} /></td>
              <td className="num ws-invoice-wide">
                <button type="button" className="ws-link" aria-label={`PDF options for ${i.number}`} onClick={() => onOpen(i.id)}>
                  PDF
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
