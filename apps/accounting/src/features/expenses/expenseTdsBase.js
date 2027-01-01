import { round2 } from '@ui/utils/money';

/** Only expense ledgers explicitly marked TDS-applicable form the deduction base. */
export const expenseTdsBase = (lines = [], ledgers = []) => {
  const applicable = new Set(
    (Array.isArray(ledgers) ? ledgers : [])
      .filter((ledger) => ledger?.tdsApplicable === true)
      .map((ledger) => String(ledger.id))
  );
  return round2(
    (Array.isArray(lines) ? lines : []).reduce(
      (sum, line) => sum + (applicable.has(String(line?.ledgerId || '')) ? Number(line?.amount || 0) : 0),
      0
    )
  );
};
