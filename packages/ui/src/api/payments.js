import { apiFetch } from '@platform/http';
import { requireOrgId as orgId } from '@platform/context';

/**
 * Receipts and payments.
 *
 * The server owns the number, the double-entry posting and the party balance;
 * this module only carries the request. Requirement 14 lives in
 * `listPaymentModes`: the mode a user picks is a real cash or bank ledger, not
 * a free-text label, so the money lands in a named account instead of a string
 * nobody can reconcile later.
 */

const base = () => `/orgs/${encodeURIComponent(orgId())}`;

// Payments belong to a branch, not a warehouse; sending the warehouse header
// makes the server reject the call for users with no warehouse access.
const opts = { skipWarehouseHeader: true };

/** The cash and bank ledgers this branch may receive or pay through. */
export async function listPaymentModes() {
  const data = await apiFetch(`${base()}/payment-modes`, opts);
  return Array.isArray(data?.modes) ? data.modes : [];
}

export async function listPayments({ direction = 'RECEIPT', unreconciled = false, limit, offset } = {}) {
  const params = new URLSearchParams({ direction });
  if (unreconciled) params.set('unreconciled', 'true');
  if (limit) params.set('limit', String(limit));
  if (offset) params.set('offset', String(offset));
  const data = await apiFetch(`${base()}/payments?${params.toString()}`, opts);
  return Array.isArray(data?.payments) ? data.payments : [];
}

/**
 * Creates the payment and posts it to the ledger in one server call.
 *
 * Returns the stored row, whose `number` is the series-allocated one — prefer
 * it over any number generated in the browser, which two tabs can duplicate.
 *
 * `settlements` rides along: what each allocated document is now paid, as the
 * server derived it from the allocations it just stored. The browser applies
 * those numbers rather than adding the receipt to its own copy, because its
 * own copy is the thing that used to drift.
 */
export async function createPayment(payload, { idempotencyKey } = {}) {
  const data = await apiFetch(`${base()}/payments`, {
    method: 'POST', body: payload, ...opts,
    headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined,
  });
  if (!data?.payment) return null;
  return { ...data.payment, settlements: Array.isArray(data.settlements) ? data.settlements : [] };
}

/** Replace a posted receipt and its ledger/settlement entries atomically. */
export async function updateReceipt(paymentId, payload) {
  const data = await apiFetch(`${base()}/payments/${encodeURIComponent(paymentId)}`, {
    method: 'PUT', body: { ...payload, direction: 'RECEIPT' }, ...opts,
  });
  if (!data?.payment) return null;
  return { ...data.payment, settlements: Array.isArray(data.settlements) ? data.settlements : [] };
}

/** Reversal, not deletion: the original stays in the audit trail. */
export async function reversePayment(paymentId) {
  const data = await apiFetch(`${base()}/payments/${encodeURIComponent(paymentId)}/reverse`, {
    method: 'POST',
    ...opts,
  });
  if (!data?.payment) return null;
  return { ...data.payment, settlements: Array.isArray(data.settlements) ? data.settlements : [] };
}

export async function reconcilePayment(paymentId, { reconciled, bankDate, statementRef } = {}) {
  const data = await apiFetch(`${base()}/payments/${encodeURIComponent(paymentId)}/reconcile`, {
    method: 'PATCH',
    body: { reconciled: Boolean(reconciled), bankDate: bankDate ?? null, statementRef: statementRef ?? null },
    ...opts,
  });
  return data?.payment || null;
}

/* ------------------------------------------------------------ UPI Direct */

/** A pay link for an invoice, paid straight into the company's UPI ID: { request, url, upi }. */
export const createPayRequest = (body) => apiFetch(`${base()}/pay-requests`, { ...opts, method: 'POST', body });
export const listPayRequests = (docId) => apiFetch(`${base()}/pay-requests${docId ? `?docId=${encodeURIComponent(docId)}` : ''}`, opts).then((r) => r?.requests || []);
export const confirmPayRequest = (id, paymentId) => apiFetch(`${base()}/pay-requests/${encodeURIComponent(id)}/confirm`, { ...opts, method: 'POST', body: { paymentId } });
export const cancelPayRequest = (id) => apiFetch(`${base()}/pay-requests/${encodeURIComponent(id)}/cancel`, { ...opts, method: 'POST', body: {} });
