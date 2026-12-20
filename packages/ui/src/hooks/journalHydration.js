// The embedded and standalone Books apps keep the same ledger identities.
const num = (value) => Number(value) || 0;

/** ASSET → Asset, and which half of the statements it belongs to. */
const ACCOUNT_CLASS = {
  ASSET: ['Asset', 'Balance Sheet'],
  LIABILITY: ['Liability', 'Balance Sheet'],
  EQUITY: ['Equity', 'Balance Sheet'],
  INCOME: ['Income', 'P&L'],
  REVENUE: ['Income', 'P&L'],
  EXPENSE: ['Expense', 'P&L'],
};

export const mapLedgerAccount = (a, companyId) => {
  const [type, main] = ACCOUNT_CLASS[String(a?.accountType || '').toUpperCase()] || ['Asset', 'Balance Sheet'];
  return {
    companyId,
    branchId: a.branchId || null,
    backendLedgerId: String(a.id),
    serverLedgerAccountId: String(a.id),
    code: String(a.code || ''),
    name: String(a.name || ''),
    type,
    main,
    ledgerCategory: 'General',
    /* Left for normalizeDB, which puts an account in the right group and knows
       the local group ids this browser happens to have. */
    groupId: null,
    controlKind: a.controlKind || null,
    active: a.isActive !== false,
    isActive: a.isActive !== false,
    openingBalance: 0,
    balance: 0,
    isSystem: Boolean(a.controlKind),
    hiddenFromChart: false,
  };
};

/** A durable Books journal, or a Payroll posting used by the reports. */
export const mapJournalEntry = (e, companyId) => ({
  companyId,
  branchId: e.branchId || null,
  sourceDocType: e.sourceDocType,
  reversedById: e.reversedById || null,
  reversesId: e.reversesId || null,
  backendEntryId: e.id,
  number: e.entryNo || '',
  date: String(e.date || '').slice(0, 10),
  narration: e.narration || '',
  lines: (Array.isArray(e.lines) ? e.lines : []).map((l) => ({
    accountName: l.ledgerAccount?.name || '',
    accountCode: l.ledgerAccount?.code || '',
    serverLedgerAccountId: l.ledgerAccountId || null,
    debit: num(l.debit),
    credit: num(l.credit),
    description: l.description || '',
    dimensions: l.dimensions || [],
  })),
  totalDebit: num((e.lines || []).reduce((t, l) => t + num(l.debit), 0)),
  totalCredit: num((e.lines || []).reduce((t, l) => t + num(l.credit), 0)),
  status: e.status || 'POSTED',
  // A contra's reconciliation lives on the server now; without it a
  // reconciled contra read unreconciled after every reload.
  reconciled: e.reconciled === true,
  bankDate: e.bankDate ? String(e.bankDate).slice(0, 10) : null,
  statementRef: e.statementRef || '',
  createdAt: e.createdAt,
  hydratedFromServer: true,
});

const ledgerId = (row) => String(row.serverLedgerAccountId || row.backendLedgerId || '');
const ledgerName = (row) => String(row.name || '').trim().toLowerCase();
const isOperatingExpenseLedger = (row) => ledgerName(row) === 'operating expenses' && String(row.type).toLowerCase() === 'expense';

const ledgerIdentity = (row, account) => ({
  active: account.active,
  isActive: account.isActive,
  // Older local charts also used TDS Payable's code for this liability.
  ...(ledgerName(row) === 'outstanding expenses' && account.code ? { code: account.code } : {}),
  ...(account.controlKind === 'EXPENSES' || isOperatingExpenseLedger(row)
    ? { code: account.code, controlKind: account.controlKind } : {}),
});

// Keep one local ledger for a server ID. A legacy Books ledger can claim a
// shared account with the same name and class, even if its old code differs.
const mergeLedgerAccounts = (existing, incoming, companyId) => {
  const hasIndirectExpenses = incoming.some((account) => !account.branchId && account.controlKind === 'EXPENSES' && account.code === '5100');
  const rows = existing.map((row) => {
    if (row.companyId !== companyId || !hasIndirectExpenses || ledgerId(row) || !row.isSystem || row.code !== '5100' || !isOperatingExpenseLedger(row)) return row;
    // Keep historical postings under this local account ID. The server's
    // Indirect Expenses account is the only ledger that uses code 5100.
    return { ...row, code: 'SYS-OPERATING-EXPENSES' };
  });
  let nextId = rows.reduce((max, row) => Math.max(max, Number(row.id) || 0), 0);
  for (const account of incoming) {
    const known = rows.findIndex((row) => row.companyId === companyId && ledgerId(row) === account.backendLedgerId);
    if (known >= 0) {
      rows[known] = { ...rows[known], ...ledgerIdentity(rows[known], account) };
      continue;
    }

    const matchingSharedAccount = (row) => !row.branchId && ledgerName(row) === ledgerName(account)
      && (!row.type || String(row.type).toLowerCase() === account.type.toLowerCase());
    const sharedNameIsUnique = incoming.filter(matchingSharedAccount).length === 1;
    const index = account.branchId ? -1 : rows.findIndex((row) => row.companyId === companyId && !ledgerId(row)
      && matchingSharedAccount(row) && (row.code === account.code || sharedNameIsUnique));
    if (index === -1) {
      rows.push({ ...account, id: ++nextId });
    } else {
      rows[index] = {
        ...rows[index],
        backendLedgerId: account.backendLedgerId,
        serverLedgerAccountId: account.serverLedgerAccountId,
        ...ledgerIdentity(rows[index], account),
      };
    }
  }
  return rows;
};

const mapJournalAccounts = (entry, accountByServerId) => ({
  ...entry,
  lines: entry.lines.map((line) => ({
    ...line,
    accountId: accountByServerId.get(String(line.serverLedgerAccountId || '')),
  })),
});

const mergeManualJournals = (existing, incoming, companyId) => {
  const byId = new Map(incoming.map((entry) => [String(entry.backendEntryId), entry]));
  let nextId = existing.reduce((max, entry) => Math.max(max, Number(entry.id) || 0), 0);
  const rows = existing.map((entry) => {
    if (entry.companyId !== companyId) return entry;
    const id = String(entry.backendEntryId || '');
    const saved = byId.get(id);
    if (!saved) return entry;
    byId.delete(id);
    return { ...entry, ...saved, id: entry.id };
  });
  for (const entry of byId.values()) rows.push({ ...entry, id: ++nextId });
  return rows;
};

export function mergeJournalData(next, previous, collected, currentCompanyId) {
  if (collected.chartOfAccounts?.length) {
    next.chartOfAccounts = mergeLedgerAccounts(previous.chartOfAccounts || [], collected.chartOfAccounts, currentCompanyId);
  }
  const accountByServerId = new Map((next.chartOfAccounts || [])
    .filter((account) => account.companyId === currentCompanyId && ledgerId(account))
    .map((account) => [ledgerId(account), String(account.id)]));
  if (collected.journalEntries) {
    const manual = collected.journalEntries.map((entry) => mapJournalAccounts(entry, accountByServerId));
    next.journalEntries = mergeManualJournals(previous.journalEntries || [], manual, currentCompanyId);
  }
  if (collected.payrollJournalEntries) {
    // These are a reporting input. They never enter the manual editor.
    next.payrollJournalEntries = [
      ...(previous.payrollJournalEntries || []).filter((entry) => entry.companyId !== currentCompanyId),
      ...new Map(collected.payrollJournalEntries.map(entry => [entry.backendEntryId, mapJournalAccounts(entry, accountByServerId)])).values(),
    ];
  }
  return accountByServerId;
}
