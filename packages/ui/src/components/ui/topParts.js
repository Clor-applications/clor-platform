/** Keep at most five slices. The remaining categories still count toward the total. */
export function topParts(parts, otherLabel = 'Other') {
  const ranked = parts.filter((part) => Number.isFinite(part.value) && part.value > 0).sort((a, b) => b.value - a.value);
  if (ranked.length <= 5) return ranked;
  const other = ranked.slice(4).reduce((sum, part) => sum + part.value, 0);
  return [...ranked.slice(0, 4), { key: 'remaining-categories', label: otherLabel, value: other, tone: 'none' }];
}
