/*
 * Two parts of one page asking the same question at the same moment send it once.
 *
 * Only a question still waiting for its answer is shared, never an answer already given, so nothing on screen can be
 * older than the request that filled it. `withinMs` limits it further to questions asked that close together: used
 * where something the reader just did may have changed the answer.
 */
const waiting = new Map();

export function shareWhile(key, ask, { withinMs = Infinity } = {}) {
  const now = Date.now();
  const earlier = waiting.get(key);
  if (earlier && now - earlier.at <= withinMs) return earlier.answer;
  const entry = { at: now, answer: ask() };
  waiting.set(key, entry);
  const done = () => { if (waiting.get(key) === entry) waiting.delete(key); };
  entry.answer.then(done, done);
  return entry.answer;
}
