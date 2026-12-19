export async function persistStatementRows({ txns, cashBankAccounts, importBatchId, importFileName, createEntry }) {
  const chart = new Map(cashBankAccounts.map((account) => [String(account.id), account]));
  const rows = [];
  const failures = [];
  let duplicateCount = 0;
  for (const txn of txns) {
    try {
      const account = chart.get(String(txn.cashBankAccountId));
      const ledgerAccountId = account?.serverLedgerAccountId || account?.backendLedgerId;
      if (!ledgerAccountId) throw new Error('This bank account has not been set up in Books.');
      const { entry, duplicate } = await createEntry({
        ledgerAccountId,
        date: txn.date,
        amount: txn.amount,
        direction: txn.direction,
        narration: txn.narration,
        reference: txn.reference,
        source: 'STATEMENT',
        statementImport: { batchId: importBatchId, fileName: importFileName, row: txn.sourceRow, originalDate: txn.originalDate },
      });
      if (duplicate) duplicateCount += 1;
      if (!entry?.id) {
        if (!duplicate) throw new Error('Books could not confirm the import.');
        continue;
      }
      rows.push({
        ...txn,
        ...(duplicate ? { ledgerId: null } : {}),
        backendBankEntryId: entry.id,
        serverLedgerAccountId: entry.ledgerAccountId,
        branchId: entry.branchId,
        savedStatement: entry.statementImport,
      });
    } catch (error) {
      failures.push(`row ${txn.sourceRow}: ${String(error?.message || error)}`);
    }
  }
  return { rows, failures, duplicateCount, importedCount: txns.length - duplicateCount - failures.length };
}
