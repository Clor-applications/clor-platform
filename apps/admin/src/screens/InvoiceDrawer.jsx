import React, { useCallback, useEffect, useRef, useState } from 'react';

import { notify } from '@ui/components/ui/notify';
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

  const openInvoice = useCallback((id) => {
    setOpen({ loading: true });
    apiFetch(`/billing/invoices/${encodeURIComponent(id)}`)
      .then((inv) => setOpen({ inv }))
      .catch((e) => setOpen({ error: e?.status === 403 ? BILLING_ROLE_MESSAGE : errorWords(e, 'open this invoice') }));
  }, []);

  /* A ref, not the effect's own flag: Try again reads the list from outside the effect. */
  const live = useRef(true);
  const listInvoices = useCallback(
    () =>
      apiFetch('/billing/invoices')
        .then((r) => {
          if (!live.current) return;
          setInvoices(r?.invoices || []);
          setPayOnline(Boolean(r?.payOnline));
        })
        .catch((error) => live.current && setFailure(error?.status === 403 ? 'restricted' : 'unavailable')),
    [],
  );
  const reload = () => {
    setFailure(null);
    listInvoices();
  };

  useEffect(() => {
    live.current = true;
    let cancelled = false;
    /* Back from the payment page: ask whether the invoice is paid, then show it. */
    const back = new URLSearchParams(window.location.search).get('paid');
    if (back) {
      const url = new URL(window.location.href);
      url.searchParams.delete('paid');
      window.history.replaceState(null, '', url.toString());
      apiFetch(`/billing/invoices/${encodeURIComponent(back)}/pay/check`, { method: 'POST', body: {} })
        .then((r) => {
          if (cancelled) return;
          if (r?.paid) notify.success('Paid. Thank you. The invoice is marked paid.');
          else notify.info('If you paid, please wait for confirmation before trying again.');
        })
        .catch(() => null)
        .finally(() => {
          if (cancelled) return;
          listInvoices();
          openInvoice(back);
        });
    } else {
      /* From the link in an invoice email: open that invoice, and take the name out of the address so a reload does not open it again. */
      const asked = new URLSearchParams(window.location.search).get('invoice');
      if (asked) {
        const url = new URL(window.location.href);
        url.searchParams.delete('invoice');
        window.history.replaceState(null, '', url.toString());
      }
      listInvoices().finally(() => {
        if (asked && !cancelled) openInvoice(asked);
      });
    }
    return () => {
      cancelled = true;
      live.current = false;
    };
  }, [openInvoice, listInvoices]);

  /* The gateway's page for this invoice; it sends the customer back here with ?paid=<id>. */
  const payNow = async (inv) => {
    setPaying(true);
    try {
      const here = new URL(window.location.href);
      here.searchParams.set('paid', inv.id);
      const r = await apiFetch(`/billing/invoices/${encodeURIComponent(inv.id)}/pay`, { method: 'POST', body: { returnTo: here.toString() } });
      window.location.assign(r.url);
    } catch (e) {
      notify.error(`${errorWords(e, 'open the payment page')} Nothing was charged.`);
      setPaying(false);
    }
  };

  return { invoices, failed: Boolean(failure), restricted: failure === 'restricted', reload, payOnline, open, openInvoice, close: () => setOpen(null), payNow, paying };
}

/** One invoice as the document, with Print or save as PDF and, when CLOR takes payments online, Pay. */
export function InvoiceDrawer({ viewer }) {
  const paper = useRef(null);
  const { open, close, payNow, paying } = viewer;
  if (!open) return null;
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
            <button type="button" className={open.inv.payOnline ? 'ws-btn ws-btn--quiet' : 'ws-btn ws-btn--primary'} onClick={() => paper.current?.firstElementChild && printElement({ element: paper.current.firstElementChild, title: `CLOR invoice ${open.inv.number}` })}>
              Print or save as PDF
            </button>
          ) : null}
          {open.inv?.payOnline && !open.inv.checkingPayment ? (
            <Button plain className="ws-btn ws-btn--primary" loading={paying} onClick={() => payNow(open.inv)}>
              {`Pay ${inr(open.inv.total)} online`}
            </Button>
          ) : null}
        </div>
      }
    >
      {open.inv ? (
        <div ref={paper} className="ws-invoice-document">
          <InvoiceDocument invoice={open.inv} />
        </div>
      ) : open.error ? <p role="alert">{open.error}</p> : <p className="ws-card-blurb">Opening…</p>}
    </WsDrawer>
  );
}

export const invoiceDay = (d) => (d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');

/** The status as a pill in the hand-off's words: due on a day, overdue, cancelled. A paid invoice is the expected state: no pill (DESIGN.md "Status tags"). */
export function InvoicePill({ inv }) {
  if (inv.checkingPayment) return <span className="ws-pill ws-pill--warn">Payment under review</span>;
  if (inv.status === 'PAID') return <span className="sr-only">Paid</span>;
  if (inv.status === 'VOID') return <span className="ws-pill ws-pill--neutral">Cancelled</span>;
  if (inv.status === 'ISSUED' && inv.overdue) return <span className="ws-pill ws-pill--danger">Overdue</span>;
  if (inv.status === 'ISSUED') {
    const due = inv.dueDate ? new Date(inv.dueDate).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : null;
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
