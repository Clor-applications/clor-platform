import { apiFetch } from './http';

/**
 * A counter sale, rung up by the server.
 *
 * The till used to raise an invoice through the ordinary route and then write
 * its own receipt into browser storage. That receipt was the only record the
 * money was ever taken: the ledger showed the sale as still owed, and the
 * invoice said Paid on the strength of the till saying so. One call now does
 * the whole thing — invoice, sale posting, receipt, allocation, receipt
 * posting, settlement — or none of it.
 */

const requireOrgId = () => {
  const id = String(localStorage.getItem('activeOrgId') || '').trim();
  if (!id) throw new Error('Missing active org. Please select an organization.');
  return id;
};

/**
 * The id for one checkout ATTEMPT, which a retry must reuse.
 *
 * `randomUUID` needs a secure context and is missing on older Safari, so there
 * is a fallback — but it has to be as unguessable as the real thing, because
 * two tills colliding on one id would mean one of them silently taking the
 * other's sale as its own.
 */
export function newCheckoutId() {
  const c = globalThis.crypto;
  if (c?.randomUUID) return c.randomUUID();
  if (c?.getRandomValues) {
    const b = c.getRandomValues(new Uint8Array(16));
    return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  }
  return `pos-${Date.now()}-${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
}

/**
 * Ring up the sale.
 *
 * Resolves with the server's own record of it — invoice id and number, payment
 * id and number, what it settled to. `replayed` is true when this attempt had
 * already been committed and the server handed back the sale that exists
 * rather than taking the money twice.
 */
export async function posCheckoutApi(payload) {
  const orgId = requireOrgId();
  return apiFetch(`/orgs/${orgId}/pos/checkout`, { method: 'POST', body: payload });
}

/** The code on a refusal, when the server named one. */
export const checkoutErrorCode = (err) => String(err?.data?.code || '');

// A tab stores only the attempt reference and its expiry, never the cart or tender.
export const attemptKey = (org, branch) => 'clor.pos.' + JSON.stringify([org, branch]);
export function pendingAttempt(key) {
  const raw = sessionStorage.getItem(key);
  if (!raw) return null;
  const record = JSON.parse(raw);
  if (record.expires > Date.now() && typeof record.id === 'string') return record.id;
  sessionStorage.removeItem(key);
  return null;
}
export function rememberAttempt(key, id) {
  sessionStorage.setItem(key, JSON.stringify({ id, expires: Date.now() + 86400000 }));
}
export function forgetAttempt(key, id) {
  if (pendingAttempt(key) === id) sessionStorage.removeItem(key);
}
export function checkoutOutcome(id) {
  return apiFetch('/orgs/' + encodeURIComponent(requireOrgId()) + '/pos/checkout/outcome?checkoutId=' + encodeURIComponent(id));
}
