// Payroll posts to a branch, even when Books is displaying one warehouse.
export function payrollForLocation(rows, { activeWh, activeBr, warehouseBranch, hasBranchRestriction, allowedBranchIdSet }) {
  const selected = activeWh ? warehouseBranch.get(activeWh) : activeBr;
  if (activeWh && !selected) return [];
  return (rows || []).filter(row => {
    const branch = String(row.branchId || '').trim();
    if (hasBranchRestriction && (!branch || !allowedBranchIdSet.has(branch))) return false;
    return !selected || branch === selected;
  });
}

// The two collections are kept separate in Books so Payroll entries cannot be edited as manual ones.
export function journalsForTally(db, companyId) {
  const seen = new Set();
  const entries = [];
  const add = (row, payroll) => {
    if (row.companyId !== companyId) return;
    const status = String(row.status || '').trim().toUpperCase();
    const id = row.backendEntryId;
    if (payroll || row.sourceDocType === 'PAYROLL_RUN') {
      if (!id || !['POSTED', 'REVERSED'].includes(status)) return;
    } else {
      if (['DRAFT', 'CANCELLED', 'PENDING', 'PENDING APPROVAL', 'REJECTED'].includes(status)) return;
      if (status === 'REVERSED' && (!id || !row.reversedById)) return;
    }
    if (id && seen.has(id)) return;
    if (id) seen.add(id);
    entries.push(row);
  };
  for (const row of db.journalEntries || []) add(row, false);
  for (const row of db.payrollJournalEntries || []) add(row, true);
  return entries;
}
