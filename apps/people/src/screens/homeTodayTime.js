export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const minutesOf = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
export const clockOfMin = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** Who came in during one 15-minute step, in words. */
export function arrivalWords(b) {
  if (!b.count) return `${b.at}: nobody came in`;
  const named = b.names.join(', ');
  const more = b.count - b.names.length;
  return `${b.at}: ${plural(b.count, 'person', 'people')} came in${named ? ` (${named}${more > 0 ? ` and ${more} more` : ''})` : ''}${b.late ? `, ${b.late} late` : ''}`;
}

/** How many had come in by the end of each 15-minute step, and who came in during it. */
export function dayCurve(arrivals) {
  let total = 0;
  return arrivals.map((b) => {
    total += b.count;
    return { ...b, from: minutesOf(b.at), to: minutesOf(b.at) + 15, total };
  });
}

/** One step of the day in words, for the slider and the screen reader. */
export function stepWords(s, expected) {
  return `By ${clockOfMin(s.to)}, ${s.total} of ${expected} in. ${arrivalWords(s)}`;
}

export const clockWords = (d) => d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false });
