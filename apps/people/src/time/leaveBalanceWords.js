import { amountFigure, isHourly } from '@ui/timeOff/partOfDay';

const MAX_TYPES = 3;
const shortName = (name) => String(name || 'Leave').replace(/ leave$/i, '');

/** "Earned 12 · Sick 6 · Casual 4", the paid types with a balance, biggest first, at most three. */
export function balanceWords(types) {
  /* Biggest balance first: the server lists types by name, which put a three-day Bereavement ahead of Earned. */
  const paid = (types || []).filter((t) => t.isPaid && t.available != null).sort((a, b) => Number(b.available) - Number(a.available));
  if (!paid.length) return '';
  const head = paid.slice(0, MAX_TYPES).map((t) => `${shortName(t.name)} ${amountFigure(t.available, t)}${isHourly(t) ? ' hours' : ''}`);
  const more = paid.length - head.length;
  return `${head.join(' · ')}${more > 0 ? ` and ${more} more` : ''}`;
}
