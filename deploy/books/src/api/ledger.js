import { apiFetch } from './http';

const orgId = () => {
  const id = String(localStorage.getItem('activeOrgId') || '').trim();
  if (!id) throw new Error('Missing active org. Please select an organization.');
  return id;
};
const base = () => `/orgs/${encodeURIComponent(orgId())}/ledger`;

// The ledger is branch-scoped, not warehouse-scoped. Sending x-warehouse-id
// would make tenantContext check warehouse access the caller may not have, and
// reject a request that has nothing to do with stock.
const opts = { skipWarehouseHeader: true };

export const getTrialBalance = (allBranches = false, from = '', to = '') => {
  const q = new URLSearchParams();
  if (allBranches) q.set('allBranches', 'true');
  if (from) q.set('from', from);
  if (to) q.set('to', to);
  const qs = q.toString();
  return apiFetch(`${base()}/trial-balance${qs ? `?${qs}` : ''}`, opts);
};

export const getProfitLoss = ({ from = '', to = '', allBranches = false } = {}) => {
  const q = new URLSearchParams();
  if (allBranches) q.set('allBranches', 'true');
  if (from) q.set('from', from);
  if (to) q.set('to', to);
  const qs = q.toString();
  return apiFetch(`${base()}/profit-loss${qs ? `?${qs}` : ''}`, opts);
};

export const getAccountLedgerLines = (ledgerAccountId, { from = '', to = '', allBranches = false } = {}) => {
  const q = new URLSearchParams();
  if (allBranches) q.set('allBranches', 'true');
  if (from) q.set('from', from);
  if (to) q.set('to', to);
  const qs = q.toString();
  return apiFetch(`${base()}/accounts/${encodeURIComponent(ledgerAccountId)}/lines${qs ? `?${qs}` : ''}`, opts);
};

export const getLedgerAccounts = (includeInactive = false) => apiFetch(`${base()}/accounts${includeInactive ? '?includeInactive=true' : ''}`, opts);

/**
 * Creates (or re-syncs, keyed by sourceKey) one server ledger account.
 * Used when a cash/bank ledger is added to the client chart of accounts so it
 * becomes a real payment mode in receipt/payment entry.
 */
export const getLedgerCodeFormat = () => apiFetch(base() + '/code-format', opts);

export const createLedgerAccount = ({ code, name, accountType, controlKind, sourceKey, useLedgerSeries, unavailableCodes }) =>
  apiFetch(`${base()}/accounts`, {
    ...opts,
    method: 'POST',
    body: { code, name, accountType, controlKind, sourceKey, useLedgerSeries, unavailableCodes },
  });

export const getDocumentPostings = async (docType, docId, { includeReversals = false } = {}) => {
  const key = String(docId || '').trim();
  if (!key) return [];
  const query = `docType=${encodeURIComponent(String(docType || ''))}&docId=${encodeURIComponent(key)}&limit=200`;
  const { entries } = await apiFetch(`${base()}/entries?${query}`, opts);
  const rows = Array.isArray(entries) ? entries : [];
  // A receipt opens a specific immutable journal, even after its reversal.
  if (includeReversals) return rows.filter((e) => e?.status === 'POSTED' || e?.status === 'REVERSED');
  const contras = new Set(rows.map((e) => e?.reversedById).filter(Boolean));
  return rows.filter((e) => e?.status === 'POSTED' && !contras.has(e.id));
};

export const getJournalEntries = (limit = 50, docType = '', offset = 0, allBranches = false) => {
  let cursor = '', docId = '';
  if (offset && typeof offset === 'object') ({ cursor = '', docId = '', allBranches = false, offset = 0 } = offset);
  const query = new URLSearchParams({ limit: String(limit) });
  if (docType) query.set('docType', docType);
  if (offset) query.set('offset', String(offset));
  if (docId) query.set('docId', docId);
  if (cursor) query.set('cursor', cursor);
  if (allBranches) query.set('allBranches', 'true');
  return apiFetch(`${base()}/entries?${query}`, opts);
};

/**
 * A manual journal entry, posted to the general ledger on the server.
 *
 * The route has existed since the ledger was built and nothing called it: a
 * journal entry raised in the app was written to the browser and nowhere else.
 * That is worse than losing a document — a journal is a ledger posting, so the
 * trial balance, the P&L and the balance sheet differed by machine, and the
 * server's own books were missing entries somebody had made on purpose.
 */
export const postJournalEntry = ({ date, journalCode = 'JV', narration, lines, branchId, replacesEntryId, requestId, entryNo, seriesId, refNo, refDate }) =>
  apiFetch(`${base()}/entries`, {
    method: 'POST',
    body: { date, journalCode, narration: narration || null, lines, replacesEntryId, requestId, entryNo, seriesId, refNo: refNo?.trim() || null, refDate: refDate || null },
    ...opts,
    headers: {
      ...(branchId ? { 'x-branch-id': String(branchId) } : {}),
      ...(requestId ? { 'Idempotency-Key': requestId } : {}),
    },
  });

/**
 * Reversing a posted entry, which is how a journal is taken back.
 *
 * A posting that has reached the ledger is never edited or erased — it is
 * reversed by an equal and opposite entry, so the audit trail shows both what
 * was recorded and that it was undone.
 */
export const reverseJournalEntry = (entryId, narration, branchId) =>
  apiFetch(`${base()}/entries/${entryId}/reverse`, {
    method: 'POST',
    body: { narration: narration || undefined },
    ...opts,
    ...(branchId ? { headers: { 'x-branch-id': String(branchId) } } : {}),
  });

/** The fiscal years the server knows about, and how far each is locked. */
export const getFiscalYears = () => apiFetch(`${base()}/fiscal-years`, opts);

/**
 * Locking (or unlocking) a fiscal year on the server.
 *
 * The server refuses to post into a locked period, so this is what makes a
 * closed year actually closed. A lock held only in the browser stops the
 * machine that set it and nothing else.
 */
export const lockFiscalYear = (name, lockedThrough) =>
  apiFetch(`${base()}/fiscal-years/${encodeURIComponent(name)}/lock`, {
    method: 'POST',
    body: { lockedThrough: lockedThrough || null },
    ...opts,
  });

export const reconcileJournalEntry = (entryId, { reconciled, bankDate, statementRef } = {}) =>
  apiFetch(`${base()}/entries/${encodeURIComponent(entryId)}/reconcile`, {
    method: 'PATCH',
    body: { reconciled: Boolean(reconciled), bankDate: bankDate ?? null, statementRef: statementRef ?? null },
    ...opts,
  });
