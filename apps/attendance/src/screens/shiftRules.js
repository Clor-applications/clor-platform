/**
 * The half-day rule as one sentence (round 23 pick "halfdayrule" A), the way
 * attendance is worked out on the server (services/attendance/compute.ts):
 * under the half day is absent, from it up to the full day is a half day.
 */
export function halfDaySentence(halfMin, fullMin) {
  const half = Number(halfMin);
  const full = Number(fullMin);
  if (!Number.isFinite(half) || half <= 0) return null;
  const w = (m) => `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
  if (!Number.isFinite(full) || full <= half) return `Less than ${w(half)} worked is absent.`;
  return `Less than ${w(half)} worked is absent; ${w(half)} up to ${w(full)} is a half day.`;
}
