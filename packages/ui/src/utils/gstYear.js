/**
 * The financial year a GST return belongs to.
 *
 * March is filed in April, when the calendar has already moved to the next
 * year, so the year a return screen opens on is that of the last finished
 * month, and older years can be chosen.
 */

/** The year a date's financial year starts in: "2026-03-31" is 2025. Null when it is not a date. */
export const financialYearOf = (date) => {
  const m = /^(\d{4})-(\d{2})/.exec(String(date || ''));
  return m ? Number(m[1]) - (Number(m[2]) < 4 ? 1 : 0) : null;
};

/** 2025 is "2025-26". */
export const financialYearLabel = (year) => `${year}-${String(year + 1).slice(-2)}`;

/** The financial year of the last finished month. */
export const returnYear = (today = new Date()) => (today.getMonth() < 4 ? today.getFullYear() - 1 : today.getFullYear());

/** Years to offer, newest first: the current one, the one before, and every year with documents. */
export const returnYears = (documents = [], today = new Date()) => {
  const current = today.getMonth() < 3 ? today.getFullYear() - 1 : today.getFullYear();
  const years = new Set([current, current - 1]);
  for (const doc of documents) {
    const year = financialYearOf(doc?.date || doc?.invoiceDate || doc?.billDate);
    if (year && year >= 2017 && year <= current) years.add(year); // GST began in July 2017
  }
  return [...years].sort((a, b) => b - a);
};
