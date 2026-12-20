import { formatDateIn } from '../../utils/dates';

export const journalExportColumns = [
  { key: 'number', label: 'JV #' },
  { key: 'date', label: 'Date' },
  { key: 'refNo', label: 'Ref No.' },
  { key: 'refDate', label: 'Ref Date' },
  { key: 'branch', label: 'Location' },
  { key: 'status', label: 'Status' },
  { key: 'narration', label: 'Narration' },
  { key: 'lineNumber', label: 'Line #', type: 'number' },
  { key: 'ledgerCode', label: 'Ledger Code' },
  { key: 'ledgerName', label: 'Ledger Name' },
  { key: 'description', label: 'Line Description' },
  { key: 'debit', label: 'Debit', type: 'number' },
  { key: 'credit', label: 'Credit', type: 'number' },
  { key: 'totalDebit', label: 'JV Total Debit', type: 'number' },
  { key: 'totalCredit', label: 'JV Total Credit', type: 'number' },
  { key: 'createdAt', label: 'Created At' },
  { key: 'updatedAt', label: 'Updated At' },
  { key: 'postingId', label: 'Ledger Posting ID' },
];

export function journalExportRows(entries, { company, accounts = [], branches = [] } = {}) {
  const accountById = new Map(accounts.map((account) => [String(account.id), account]));
  const branchById = new Map(branches.map((branch) => [String(branch.id), branch]));
  return entries.flatMap((entry) => {
    const lines = Array.isArray(entry.lines) && entry.lines.length ? entry.lines : [null];
    const branch = branchById.get(String(entry.branchId));
    const base = {
      number: entry.number || '',
      date: formatDateIn(entry.date, company),
      refNo: entry.refNo || '',
      refDate: entry.refDate ? formatDateIn(entry.refDate, company) : '',
      branch: branch?.name || entry.branchName || '',
      status: entry.status || (entry.backendEntryId ? 'POSTED' : 'Draft'),
      narration: entry.narration || '',
      totalDebit: Number(entry.totalDebit ?? lines.reduce((sum, line) => sum + Number(line?.debit || 0), 0)),
      totalCredit: Number(entry.totalCredit ?? lines.reduce((sum, line) => sum + Number(line?.credit || 0), 0)),
      createdAt: entry.createdAt || '',
      updatedAt: entry.updatedAt || '',
      postingId: entry.backendEntryId || '',
    };
    return lines.map((line, index) => {
      const account = accountById.get(String(line?.accountId));
      return {
        ...base,
        lineNumber: line ? index + 1 : '',
        ledgerCode: line?.accountCode || account?.code || '',
        ledgerName: line?.accountName || line?.ledgerAccount?.name || account?.name || '',
        description: line?.description || '',
        debit: line ? Number(line.debit || 0) : '',
        credit: line ? Number(line.credit || 0) : '',
      };
    });
  });
}
