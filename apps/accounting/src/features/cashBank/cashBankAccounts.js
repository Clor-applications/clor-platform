import { buildLedgerStatement } from '../../data/db';

const lower = (s) => String(s || '').trim().toLowerCase();

/** Whether a group, or anything above it, is named `rootLowerName`. */
const isUnderNamedRoot = (groupById, groupId, rootLowerName) => {
  let cur = groupById.get(String(groupId || '')) || null;
  const seen = new Set();
  while (cur && !seen.has(String(cur.id))) {
    seen.add(String(cur.id));
    if (lower(cur.name) === rootLowerName) return true;
    const pid = cur.parentGroupId;
    if (pid === null || pid === undefined || pid === '') return false;
    cur = groupById.get(String(pid)) || null;
  }
  return false;
};

/**
 * The accounts this module is about, with what each one is worth.
 *
 * Cash and bank are told apart by the group the ledger sits under, not by a
 * flag on the row: the chart is where a company already said which is which,
 * and a second answer here is a second answer to disagree with.
 */
export const cashBankAccounts = (db, companyId) => {
  const cid = Number(companyId);
  const groups = (Array.isArray(db?.accountGroups) ? db.accountGroups : []).filter(
    (g) => Number(g?.companyId) === cid
  );
  const groupById = new Map(groups.map((g) => [String(g.id), g]));

  return (Array.isArray(db?.chartOfAccounts) ? db.chartOfAccounts : [])
    .filter((a) => Number(a?.companyId) === cid)
    .map((a) => {
      const bank = isUnderNamedRoot(groupById, a.groupId, 'bank accounts');
      const cash = isUnderNamedRoot(groupById, a.groupId, 'cash-in-hand');
      if (!bank && !cash) return null;
      const statement = buildLedgerStatement(db, cid, a.id);
      const rows = Array.isArray(statement?.rows) ? statement.rows : [];
      const balance = rows.length
        ? Number(rows[rows.length - 1]?.runningBalance || 0)
        : Number(statement?.openingBalance || 0);
      const accountType = String(a.bankDetails?.accountType || a.bankAccountType || a.accountSubType || '').trim();
      const isOdCashCredit = bank && /(overdraft|cash\s*credit|(^|\W)od(\W|$)|(^|\W)cc(\W|$))/i.test(accountType);
      return {
        id: a.id,
        name: String(a.name || '').trim(),
        type: isOdCashCredit ? 'OD / Cash Credit' : bank ? 'Bank' : 'Cash',
        /* The ledger master keeps these under `bankDetails`; older rows kept
           them flat, and both are still in the wild. */
        bankName: String(a.bankDetails?.bankName || a.bankName || '').trim(),
        accountNumber: String(a.bankDetails?.accountNumber || a.bankAccountNumber || '').trim(),
        branch: String(a.bankDetails?.branch || a.bankDetails?.branchAddress || '').trim(),
        balance,
        isActive: a.isActive !== false,
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.name.localeCompare(b.name));
};
