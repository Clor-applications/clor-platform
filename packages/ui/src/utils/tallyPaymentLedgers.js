// Synced payments carry a server ledger ID. Older offline books have only a
// local cash/bank ID. Use the same lookup for the masters and the vouchers.
export function tallyPaymentLedgers(db, companyId) {
  const chart = new Map();
  const legacy = new Map();
  const masters = new Map();
  const parent = (kind, name) =>
    kind === 'BANK' ? 'Bank Accounts' : kind === 'CASH' || /cash/i.test(name) ? 'Cash-in-Hand' : 'Bank Accounts';
  for (const a of db.chartOfAccounts || []) {
    if (a.companyId !== companyId || !a.name) continue;
    for (const id of [a.id, a.serverLedgerAccountId, a.backendLedgerId, a.backendAccountId, a.ledgerAccountId, a.uuid]) {
      if (id != null && id !== '') chart.set(String(id), a);
    }
  }
  for (const a of db.cashBankAccounts || []) {
    if (a.companyId !== companyId || !a.name) continue;
    if (a.id != null) legacy.set(String(a.id), a);
    masters.set(a.name, parent(a.controlKind, a.name));
  }
  const resolve = (payment) => {
    const localId = String(payment.cashBankAccountId ?? '');
    const account = chart.get(String(payment.ledgerAccountId ?? '')) || legacy.get(localId) || chart.get(localId);
    const name = account?.name || payment.ledgerAccountName || 'Cash';
    const kind = account?.controlKind || payment.ledgerControlKind;
    return { name, parent: parent(kind, name) };
  };
  for (const payment of db.payments || []) {
    if (payment.companyId !== companyId || !['receipt', 'payment'].includes(payment.voucherType)) continue;
    const ledger = resolve(payment);
    masters.set(ledger.name, ledger.parent);
  }
  if (!masters.size) masters.set('Cash', 'Cash-in-Hand');
  return { masters, nameFor: (payment) => resolve(payment).name };
}
