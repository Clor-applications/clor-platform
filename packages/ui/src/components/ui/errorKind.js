/**
 * ErrorState (People design spec v1 §8): one place that says what went wrong
 * and what to do, without losing work. `errorKind(err)` reads an apiFetch
 * error: a network failure (no answer) is "offline"; a server answer is told
 * apart by status. The browser's online flag is only a hint (§8): a request
 * that failed while "online" is still a failed request.
 */
export function errorKind(err) {
  if (!err) return null;
  if (err.network) return 'offline';
  const s = Number(err.status || 0);
  if (s === 401) return 'signedOut';
  if (s === 403) return 'forbidden';
  if (s === 404) return 'notFound';
  if (s === 409) return 'conflict';
  if (s === 429) return 'tooMany';
  if (s >= 500 || !s) return 'unavailable';
  return 'failed';
}
