import { apiFetch } from './http';

/**
 * Where this branch's counter takings post.
 *
 * The server decides which accounts are eligible and returns them with the
 * configuration, so the picker offers exactly what a save would accept. It is
 * not the screen's job to work that rule out — a client that filtered for
 * itself would be a second copy of a rule about where money lands.
 */

const orgId = () => {
  const id = String(localStorage.getItem('activeOrgId') || '').trim();
  if (!id) throw new Error('Missing active org. Please select an organization.');
  return id;
};

const base = () => `/orgs/${encodeURIComponent(orgId())}/pos/tender-accounts`;

// Branch, not warehouse: these accounts belong to a counter, and sending the
// warehouse header makes the server refuse the call for users without one.
const opts = branchId => ({ skipWarehouseHeader: true, headers: branchId ? { 'x-branch-id': branchId } : {} });

/** The configuration for the branch currently in context, plus what it may choose. */
export async function getPosTenderAccounts(branchId) {
  const data = await apiFetch(base(), opts(branchId));
  return {
    branchId: data?.branchId || '',
    tenders: data?.tenders || {},
    paymentOptions: data?.paymentOptions || [],
    eligibleAccounts: Array.isArray(data?.eligibleAccounts) ? data.eligibleAccounts : [],
  };
}

export async function setPosTenderAccount({ tender, ledgerAccountId, branchId }) {
  const data = await apiFetch(base(), { method: 'PUT', body: { tender, ledgerAccountId }, ...opts(branchId) });
  return data?.tenders || {};
}

export async function clearPosTenderAccount(tender, branchId) {
  const data = await apiFetch(`${base()}/${encodeURIComponent(tender)}`, { method: 'DELETE', ...opts(branchId) });
  return data?.tenders || {};
}

export async function savePaymentOption(option, branchId) {
  const data = await apiFetch(base() + '/options', { method: 'PUT', body: option, ...opts(branchId) });
  return data.paymentOptions;
}

export async function removePaymentOption(id, branchId) {
  const data = await apiFetch(base() + '/options/' + encodeURIComponent(id), { method: 'DELETE', ...opts(branchId) });
  return data.paymentOptions;
}

export async function setPaymentEnabled({ tender, id, enabled, branchId }) {
  const { tenders, paymentOptions } = await apiFetch(base(), {
    method: 'PATCH', body: { tender, id, enabled }, ...opts(branchId),
  });
  return { tenders, paymentOptions };
}
