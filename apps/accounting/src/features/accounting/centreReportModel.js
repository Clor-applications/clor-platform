const cents = (value) => Math.round(Number(value || 0) * 100);
import { classifyProfitLossAccount } from '../reports/profitLossModel';

export function combineCentreReports(reports) {
  const centres = new Map();
  const aliases = new Map();
  for (const report of reports) for (const centre of report?.centres || []) {
    const key = centre.sharedKey || centre.id;
    aliases.set(centre.id, key);
    if (!centres.has(key)) centres.set(key, { ...centre, id: key });
  }
  const entries = reports.flatMap((report, index) => (report?.entries || [])
    .filter((entry) => index === (entry.accountType === 'EXPENSE' ? 0 : 1))
    .map((entry) => ({
      ...entry, centreKey: entry.dimensionId ? aliases.get(entry.dimensionId) || entry.dimensionId : 'UNALLOCATED',
    })));
  const totals = new Map();
  for (const entry of entries) {
    const key = entry.centreKey;
    const row = totals.get(key) || { centreKey: key, name: centres.get(key)?.name || 'Unallocated', incomeCents: 0, expenseCents: 0 };
    if (entry.accountType === 'INCOME') row.incomeCents += cents(entry.amount);
    if (entry.accountType === 'EXPENSE') row.expenseCents += cents(entry.amount);
    totals.set(key, row);
  }
  const summary = [...totals.values()].map(({ incomeCents, expenseCents, ...row }) => ({ ...row, income: incomeCents / 100, expense: expenseCents / 100, net: (incomeCents - expenseCents) / 100 })).sort((a, b) => a.name.localeCompare(b.name));
  return { centres: [...centres.values()], summary, entries };
}

export const centreDebitCredit = (entry) => {
  const amount = cents(entry.amount) / 100;
  const debitSigned = entry.accountType === 'EXPENSE' ? amount : -amount;
  return { debit: Math.max(0, debitSigned), credit: Math.max(0, -debitSigned) };
};

export function centreBalanceRows(centres, entries, range) {
  const rows = new Map(centres.map((centre) => [centre.id, { centreKey: centre.id, name: centre.name, openingCents: 0, debitCents: 0, creditCents: 0 }]));
  for (const entry of entries) {
    const date = String(entry.date || '').slice(0, 10);
    if (range.end && date > range.end) continue;
    const key = entry.centreKey;
    if (!rows.has(key)) rows.set(key, { centreKey: key, name: key === 'UNALLOCATED' ? 'Unallocated' : key, openingCents: 0, debitCents: 0, creditCents: 0 });
    const row = rows.get(key);
    const { debit, credit } = centreDebitCredit(entry);
    if (range.start && date < range.start) row.openingCents += cents(debit) - cents(credit);
    else { row.debitCents += cents(debit); row.creditCents += cents(credit); }
  }
  return [...rows.values()].map(({ openingCents, debitCents, creditCents, ...row }) => ({
    ...row, opening: openingCents / 100, debit: debitCents / 100, credit: creditCents / 100,
    closing: (openingCents + debitCents - creditCents) / 100,
  })).sort((a, b) => a.name.localeCompare(b.name));
}

const pnlSections = ['sales', 'openingStock', 'purchases', 'directExpenses', 'closingStock', 'indirectIncome', 'indirectExpenses'];
export function centreProfitLoss(entries, db, companyId, centreKey, range) {
  const groups = new Map((db?.accountGroups || []).filter((row) => String(row.companyId) === String(companyId)).map((row) => [String(row.id), row]));
  const accounts = db?.chartOfAccounts || [];
  const byId = new Map(accounts.map((row) => [String(row.id), row]));
  const byCode = new Map(accounts.filter((row) => String(row.companyId) === String(companyId)).map((row) => [String(row.code), row]));
  const sections = Object.fromEntries(pnlSections.map((key) => [key, new Map()]));
  for (const entry of entries) {
    const date = String(entry.date || '').slice(0, 10);
    if ((centreKey === 'ALL' ? !entry.centreKey || entry.centreKey === 'UNALLOCATED' : entry.centreKey !== centreKey) || range.start && date < range.start || range.end && date > range.end) continue;
    const account = byId.get(String(entry.ledgerAccountId)) || byCode.get(String(entry.ledgerCode)) || { name: entry.ledgerName };
    const groupNames = [];
    const visited = new Set();
    let group = groups.get(String(account.groupId));
    while (group && !visited.has(String(group.id))) { groupNames.push(group.name); visited.add(String(group.id)); group = groups.get(String(group.parentGroupId)); }
    const section = classifyProfitLossAccount({ ...account, _class: entry.accountType.toLowerCase() }, groupNames);
    const key = String(entry.ledgerAccountId || entry.ledgerCode || entry.ledgerName);
    const ledger = sections[section].get(key) || { key, id: key, code: entry.ledgerCode, name: entry.ledgerName, amountCents: 0 };
    ledger.amountCents += (section === 'closingStock' && entry.accountType === 'EXPENSE' ? -1 : 1) * cents(entry.amount);
    sections[section].set(key, ledger);
  }
  const result = Object.fromEntries(pnlSections.map((key) => [key, [...sections[key].values()].map((row) => ({ ...row, amount: row.amountCents / 100 })).sort((a, b) => a.name.localeCompare(b.name))]));
  const sum = (key) => result[key].reduce((total, row) => total + row.amountCents, 0);
  const sales = sum('sales');
  const cogs = sum('openingStock') + sum('purchases') + sum('directExpenses') - sum('closingStock');
  const grossProfit = sales - cogs;
  const netProfit = grossProfit + sum('indirectIncome') - sum('indirectExpenses');
  return { sections: result, totals: { sales: sales / 100, cogs: cogs / 100, grossProfit: grossProfit / 100, netProfit: netProfit / 100 } };
}

export function buildCentreProfitLoss(db, companyId, entries, centreKey, currentRange, comparisonRange) {
  const current = centreProfitLoss(entries, db, companyId, centreKey, currentRange);
  const previous = centreProfitLoss(entries, db, companyId, centreKey, comparisonRange);
  const sections = Object.fromEntries(pnlSections.map((key) => {
    const ledgers = new Map();
    for (const row of current.sections[key]) ledgers.set(row.key, { ...row, current: row.amount, previous: 0, source: 'ledger' });
    for (const row of previous.sections[key]) {
      const existing = ledgers.get(row.key);
      ledgers.set(row.key, existing ? { ...existing, previous: row.amount } : { ...row, current: 0, previous: row.amount, source: 'ledger' });
    }
    return [key, [...ledgers.values()]];
  }));
  const totals = (report) => Object.fromEntries([
    ...pnlSections.map((key) => [key, report.sections[key].reduce((sum, row) => sum + row.amount, 0)]),
    ...Object.entries(report.totals),
  ]);
  return { sections, current: totals(current), previous: totals(previous) };
}

export function unallocatedLedgerRows(entries) {
  const grouped = new Map();
  for (const entry of entries) {
    if (entry.centreKey !== 'UNALLOCATED') continue;
    const key = String(entry.ledgerAccountId || entry.ledgerCode || entry.ledgerName || 'Unknown ledger');
    const row = grouped.get(key) || { key, name: entry.ledgerName || 'Unknown ledger', income: 0, expense: 0 };
    if (entry.accountType === 'INCOME') row.income += Number(entry.amount || 0);
    if (entry.accountType === 'EXPENSE') row.expense += Number(entry.amount || 0);
    grouped.set(key, row);
  }
  return [...grouped.values()].map((row) => ({ ...row, net: row.income - row.expense })).sort((a, b) => a.name.localeCompare(b.name));
}
