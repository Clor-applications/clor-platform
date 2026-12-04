/** Income and expense lines share the centre master, but use their accounting role. */
export const centreKindForLedger = (ledger, db) => {
  if (!ledger) return null;
  const groupId = ledger.groupId ?? ledger.accountGroupId;
  const group = groupId == null ? null : (db?.accountGroups || []).find((item) =>
    String(item.id) === String(groupId) && String(item.companyId) === String(ledger.companyId)
  );
  const accountType = group && (db?.accountTypes || []).find((item) =>
    String(item.id) === String(group.typeId) && String(item.companyId) === String(ledger.companyId)
  );
  const type = String(accountType?.accountClass || ledger.type || ledger.accountType || '').trim().toLowerCase();
  if (type === 'expense') return 'COST_CENTRE';
  if (type === 'income' || type === 'revenue') return 'PROFIT_CENTRE';
  return null;
};
