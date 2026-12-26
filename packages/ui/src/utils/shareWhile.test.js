import { afterEach, expect, it, vi } from 'vitest';
import { shareWhile } from './shareWhile';

afterEach(() => vi.useRealTimers());
const later = () => { let give; let fail; const answer = new Promise((a, b) => { give = a; fail = b; }); return { answer, give, fail }; };

it('sends one question for everyone who asks while it is on its way, and a new one after the answer', async () => {
  const first = later();
  const ask = vi.fn().mockReturnValueOnce(first.answer).mockResolvedValue('new');
  const both = [shareWhile('a', ask), shareWhile('a', ask)];
  expect(ask).toHaveBeenCalledTimes(1);
  first.give('old');
  expect(await Promise.all(both)).toEqual(['old', 'old']);
  expect(await shareWhile('a', ask)).toBe('new');
  expect(ask).toHaveBeenCalledTimes(2);
});

it('keeps different questions apart, and asks again after a failure', async () => {
  const ask = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue('ok');
  const failed = shareWhile('b', ask);
  const other = shareWhile('c', ask);
  await expect(failed).rejects.toThrow('offline');
  expect(await other).toBe('ok');
  expect(await shareWhile('b', ask)).toBe('ok');
});

it('does not join a question asked too long ago, whose answer may be older than what the reader just did', async () => {
  vi.useFakeTimers();
  const slow = later();
  const ask = vi.fn().mockReturnValueOnce(slow.answer).mockResolvedValue('after');
  const before = shareWhile('d', ask, { withinMs: 250 });
  vi.advanceTimersByTime(251);
  expect(await shareWhile('d', ask, { withinMs: 250 })).toBe('after');
  slow.give('before');
  expect(await before).toBe('before');
});
