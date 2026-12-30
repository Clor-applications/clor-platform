import { createLedgerAccount } from '../api/ledger';
import { hasApiSession } from '../api/purchaseDocs';

/** Resolve chosen local ledgers before one payment POST; never create a second journal. */
export async function syncPaymentLedgerAllocations({ chartRows, rows, party, partyType }) {
  const accounts = new Map(chartRows.map(account => [String(account.id), account]));
  const resolved = new Map();
  const result = [];
  for (const row of rows) {
    const account = accounts.get(String(row.ledgerId));
    if (!account) throw new Error('A selected payment ledger is not in this company.');
    let id = resolved.get(String(account.id)) || account.serverLedgerAccountId || account.backendLedgerId;
    if (!id && hasApiSession()) {
      const type = String(account.type || 'ASSET').toUpperCase();
      const response = await createLedgerAccount({ name: account.name, accountType: ['ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'EXPENSE'].includes(type) ? type : 'ASSET', sourceKey: `coa-${account.companyId}-${account.id}` });
      id = response?.account?.id;
      if (!id) throw new Error(`Could not link ledger ${account.name}.`);
    }
    id ||= String(account.id);
    resolved.set(String(account.id), id);
    const isParty = String(party?.accountId || '') === String(account.id);
    result.push({ ledgerAccountId: String(id), amount: Number(row.amount), description: row.description || undefined, dimensions: row.dimensions || [], ...(isParty && party.backendPartyId ? { partyType, partyId: String(party.backendPartyId) } : {}) });
  }
  return result;
}

export async function syncTdsLedger(db, companyId, ledgerId, amount) {
  if (!ledgerId || !(amount > 0)) return undefined;
  const chartRows = (db.chartOfAccounts || []).filter(row => String(row.companyId) === String(companyId));
  const [line] = await syncPaymentLedgerAllocations({ chartRows, rows: [{ ledgerId, amount }] });
  return line.ledgerAccountId;
}
