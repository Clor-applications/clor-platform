import { postedLedgerUpdates } from '../../../../packages/ui/src/utils/journalLedgerCodes';
import { getLedgerAccounts, postJournalEntry, reverseJournalEntry, createLedgerAccount } from '../api/ledger';
import { hasApiSession } from '../api/purchaseDocs';
import { notify } from '../components/ui/notify';

// Map local chart account "type" values (derived from accountClass) to the
// server's accountType enum.
const toServerAccountType = (localType) => {
  const t = String(localType || '').trim().toLowerCase();
  if (t === 'income') return 'INCOME';
  if (t === 'expense') return 'EXPENSE';
  if (t === 'liability') return 'LIABILITY';
  if (t === 'equity') return 'EQUITY';
  return 'ASSET';
};

/**
 * Posting a manual journal to the general ledger on the server.
 *
 * A journal entry is not a document that merely happens to be stored — it is a
 * ledger posting. Kept only in the browser it meant the trial balance, the P&L
 * and the balance sheet said different things on different machines, and the
 * server's books were missing entries somebody had deliberately made.
 *
 * The browser's `accountId` on a line is its own numeric chart id and means
 * nothing on the server, so a line can only be posted once its account carries
 * a `serverLedgerAccountId`. Accounts without one are synced on the fly before
 * the entry is posted, using `sourceKey` so repeated calls are idempotent.
 */
export const postJournalToLedger = async ({ chartRows, entry }) => {
  if (!hasApiSession()) return {};

  const byId = new Map((Array.isArray(chartRows) ? chartRows : []).map((c) => [String(c.id), c]));
  const numbered = 'requestedNumber' in entry;
  const missingAccount = (name) => {
    notify.error(`Could not sync account "${name}" to the ledger. ${numbered ? 'Transfer was not saved.' : 'Entry saved locally only.'}`);
    return numbered ? { failed: true } : {};
  };
  const lines = [];
  for (const l of entry.lines || []) {
    const chartRow = byId.get(String(l.accountId));
    let serverId = String(chartRow?.serverLedgerAccountId || '').trim();

    // Account not yet on the server — sync it now before attempting to post.
    if (!serverId && chartRow?.name) {
      try {
        const result = await createLedgerAccount({
          name: chartRow.name,
          accountType: toServerAccountType(chartRow.type),
          sourceKey: `coa-${chartRow.companyId}-${chartRow.id}`,
        });
        serverId = String(result?.account?.id || '').trim();
      } catch {
        // If sync fails we cannot post this side of the double-entry — stop.
        return missingAccount(chartRow.name);
      }
    }

    if (!serverId) return numbered ? missingAccount(chartRow?.name || l.accountName || l.accountId) : {};
    lines.push({
      ledgerAccountId: serverId,
      debit: Number(l.debit) || 0,
      credit: Number(l.credit) || 0,
      // The server calls a line's note `description`; sent under any other
      // key zod strips it and the note is lost without a word.
      description: l.description || l.narration || undefined,
      dimensions: Array.isArray(l.dimensions) ? l.dimensions : undefined,
    });
  }
  if (!lines.length) return {};

  try {
    const posted = await postJournalEntry({
      date: String(entry.date || '').slice(0, 10),
      journalCode: 'JV',
      narration: entry.narration || null,
      refNo: entry.refNo || null,
      refDate: entry.refDate || null,
      lines,
      branchId: entry.branchId,
      seriesId: entry.seriesId, number: entry.requestedNumber,
    });
    if (posted?.approvalRequired) {
      notify.info('Entry submitted for approval — it will post once approved.');
      return { pendingApprovalDocId: String(posted.docId) };
    }
    const id = posted?.entry?.id;
    return id ? { backendEntryId: String(id), ...(posted.entry.entryNo ? { number: posted.entry.entryNo } : {}) } : {};
  } catch (e) {
    if (numbered) {
      notify.error(`Journal was not saved — ${String(e?.message || e)}`);
      return { failed: true };
    }
    notify.error(`Saved on this device only — the ledger refused it: ${String(e?.message || e)}`);
    return {};
  }
};

/**
 * The Manual Journals editor can only close after Books confirms a post or
 * approval request. The form keeps the same request id when it retries.
 */
export const saveManualJournal = async ({ chartRows, entry }) => {
  if (!hasApiSession()) {
    return { error: 'Sign back in to Books and try again.' };
  }

  const chartById = new Map(chartRows.map((account) => [String(account.id), account]));
  const lines = [];
  for (const line of entry.lines) {
    const account = chartById.get(String(line.accountId));
    const ledgerAccountId = String(account?.serverLedgerAccountId || account?.backendLedgerId || '').trim();
    const accountType = String(account?.type || '').trim().toUpperCase();
    if (!ledgerAccountId && (!account?.name || !['ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'EXPENSE'].includes(accountType))) {
      return { error: 'Choose a ledger from the company chart for every line.' };
    }
    lines.push({
      ...(ledgerAccountId ? { ledgerAccountId } : { chartAccount: { name: account.name, code: String(account.code || ''), accountType } }),
      description: line.description || undefined,
      debit: line.debit,
      credit: line.credit,
      dimensions: line.dimensions,
    });
  }

  try {
    const result = await postJournalEntry({ ...entry, lines });
    if (result?.approvalRequired && result.docId) {
      notify.info('Entry submitted for approval.');
      return { pendingApprovalDocId: String(result.docId), number: result.number };
    }
    if (result?.entry?.id && result.entry.entryNo) {
      const ledgerUpdates = await postedLedgerUpdates(entry, lines, result.entry, getLedgerAccounts, notify);
      return { backendEntryId: String(result.entry.id), number: result.entry.entryNo, status: result.entry.status, ledgerUpdates };
    }
    return { error: 'Books could not confirm this journal. Try saving it again.' };
  } catch (error) {
    return { error: String(error?.message || 'Books could not save this journal. Try again.') };
  }
};

/**
 * Taking back a journal that has already reached the ledger.
 *
 * A posting is never erased. Deleting the row here while the server kept the
 * posting would put the two books out of step again — the thing this whole
 * change exists to stop — so the entry is reversed instead: the original stays,
 * marked reversed, and the opposite entry arrives with the next sync.
 */
export const reverseJournalOnLedger = async (entry) => {
  const entryId = String(entry?.backendEntryId || '').trim();
  if (!entryId || !hasApiSession()) return { reversed: false };
  try {
    await reverseJournalEntry(entryId, `Reversal of ${entry.number || 'journal entry'}`, ...(entry.branchId ? [entry.branchId] : []));
    return { reversed: true };
  } catch (e) {
    notify.error(`The ledger would not reverse this entry: ${String(e?.message || e)}`);
    return { reversed: false, failed: true };
  }
};
