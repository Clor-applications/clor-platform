import { apiFetch } from '@platform/http';
import { requireOrgId as orgId } from '@platform/context';

const base = () => `/orgs/${encodeURIComponent(orgId())}`;
const opts = { skipWarehouseHeader: true };

/**
 * The cash and bank book.
 *
 * These are the account's own movements — a bank charge, interest, a transfer
 * between two of your own accounts — as opposed to a payment, which is a
 * voucher against a party.
 */
export const listBankBook = (ledgerAccountId, { limit, offset } = {}) => {
  const query = new URLSearchParams();
  if (ledgerAccountId) query.set('ledgerAccountId', ledgerAccountId);
  if (limit) query.set('limit', String(limit));
  if (offset) query.set('offset', String(offset));
  const params = query.toString();
  return apiFetch(`${base()}/bank-book${params ? `?${params}` : ''}`, opts);
};

export const createBankBookEntry = (entry) =>
  apiFetch(`${base()}/bank-book`, { method: 'POST', body: entry, ...opts });

export const updateBankBookEntry = (id, patch) =>
  apiFetch(`${base()}/bank-book/${encodeURIComponent(id)}`, { method: 'PATCH', body: patch, ...opts });

export const deleteBankBookEntry = (id) =>
  apiFetch(`${base()}/bank-book/${encodeURIComponent(id)}`, { method: 'DELETE', ...opts });

export const reconcileBankBookEntry = (id, { reconciled, bankDate, statementRef } = {}) =>
  apiFetch(`${base()}/bank-book/${encodeURIComponent(id)}/reconcile`, {
    method: 'PATCH',
    body: { reconciled: Boolean(reconciled), bankDate: bankDate ?? null, statementRef: statementRef ?? null },
    ...opts,
  });

/** Every bank-date change the server recorded, newest first, with who made it. */
export const listBankDateAudit = () => apiFetch(`${base()}/bank-date-audit`, opts);
