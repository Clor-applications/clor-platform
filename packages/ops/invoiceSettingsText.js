import { inr } from './money';

export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "Kaveri Foods, Godavari Mills and 3 more". */
export const namesText = (names, shown = 3) => {
  const list = names.filter(Boolean);
  if (list.length <= shown) return list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}` : list[0] || '';
  return `${list.slice(0, shown).join(', ')} and ${list.length - shown} more`;
};

/**
 * What "Issue the N due now" will do, in words: how many invoices, to whom, and the total when the
 * list carries each renewal's amount (paise). Used by the confirm and its test.
 */
export function renewalRunWords(due) {
  const n = due.length;
  const amounts = due.map((r) => r.amount ?? r.total);
  const known = n > 0 && amounts.every((a) => Number.isFinite(Number(a)) && a != null);
  const total = known ? amounts.reduce((t, a) => t + Number(a), 0) : null;
  return {
    title: `Issue ${plural(n, 'renewal invoice')}${total != null ? ` for ${inr(total)}` : ''}?`,
    message: `${plural(n, 'invoice')} ${n === 1 ? 'is' : 'are'} issued now and emailed to the account ${n === 1 ? 'owner' : 'owners'}: ${namesText(due.map((r) => r.name))}.${
      total != null ? ` Together they bill ${inr(total)}.` : ' Each is billed at its plan’s price, or the offer’s while it lasts.'
    } Issued invoices are numbered and cannot be changed, only cancelled.`,
    confirmLabel: `Issue ${plural(n, 'invoice')}`,
  };
}
