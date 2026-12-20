// A first post can create a ledger or resolve a local code collision. The
// server returns unordered lines with ledger IDs. Only trust chart rows
// referenced by this voucher, never a row selected by its old code alone.
export async function postedLedgerUpdates(entry, submitted, posted, getLedgerAccounts, notify) {
  const updates = new Map();
  if (!submitted.some(line => line.chartAccount)) return updates;
  const ids = new Set((Array.isArray(posted.lines) ? posted.lines : []).map(line => line?.ledgerAccountId).filter(Boolean));
  if (!ids.size) return updates;
  try {
    const { accounts } = await getLedgerAccounts(true);
    const used = accounts.filter(a => ids.has(a.id) && !a.branchId);
    submitted.forEach(({ chartAccount }, index) => {
      if (!chartAccount) return;
      const matches = used.filter(a => a.accountType === chartAccount.accountType
        && a.name.trim().toLowerCase() === chartAccount.name.trim().toLowerCase());
      const account = matches.length === 1 ? matches[0] : matches.find(a => a.code === chartAccount.code);
      if (!account?.code) return;
      updates.set(String(entry.lines[index].accountId), {
        serverLedgerAccountId: account.id, backendLedgerId: account.id, code: account.code,
      });
    });
  } catch {
    // The posting already committed. A later chart refresh can supply the code.
    notify.info('Journal saved. Refresh Books to load the ledger codes.');
  }
  return updates;
}

export function applyJournalLedgers(ledgerPatch, resolveLines, companyId) {
  const { ledgerUpdates = new Map(), ...journalFields } = ledgerPatch;
  const postedLines = resolveLines.map(line => {
    const saved = ledgerUpdates.get(String(line.accountId));
    return saved ? { ...line, accountCode: saved.code, serverLedgerAccountId: saved.serverLedgerAccountId } : line;
  });
  const updatedChart = (rows = []) => rows.map(account => {
    const saved = ledgerUpdates.get(String(account.id));
    if (!saved || account.companyId !== companyId) return account;
    const linked = account.serverLedgerAccountId || account.backendLedgerId;
    return linked && linked !== saved.serverLedgerAccountId ? account : { ...account, ...saved };
  });
  return { journalFields, postedLines, updatedChart };
}
