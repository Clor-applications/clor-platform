import { afterEach, expect, it, vi } from 'vitest';
import { largestQueue, planReport } from './teamModel';

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

function browserModel(value, status = 'available') {
  const prompt = vi.fn().mockResolvedValue(JSON.stringify(value));
  const destroy = vi.fn();
  const create = vi.fn().mockResolvedValue({ prompt, destroy });
  const availability = vi.fn().mockResolvedValue(status);
  vi.stubGlobal('LanguageModel', { availability, create });
  return { availability, create, prompt, destroy };
}

it('passes only the current question and prior scope to the device and preserves priority order', async () => {
  const model = browserModel({ queues: ['sales', 'support'], view: 'largest' });
  const question = 'Where is the heaviest workload?';
  expect(await planReport(question, ['sales', 'support'])).toEqual({
    queues: ['support', 'sales'], compare: false, view: 'largest', source: 'On-device AI',
  });
  expect(JSON.parse(model.prompt.mock.calls[0][0])).toEqual({ previous: ['sales', 'support'], question });
  expect(model.destroy).toHaveBeenCalledOnce();
});

it('keeps routine questions, follow-ups and refusals out of inference', async () => {
  const model = browserModel({ queues: ['sales'], view: 'current' });
  expect(planReport('Show sales').queues).toEqual(['sales']);
  expect(planReport('Which of those is busiest?', ['support', 'finance'])).toMatchObject({ queues: ['support', 'finance'], view: 'largest' });
  expect(planReport('Why?', ['support'])).toMatchObject({ queues: ['support'], view: 'reason' });
  for (const text of ['do it', 'approve payment', 'send the reminders', 'except sales', 'my password', 'for person@example.com', 'show 12 names']) {
    expect(await planReport(text)).toHaveProperty('error');
  }
  expect(model.availability).not.toHaveBeenCalled();
});

it.each([
  { queues: ['sales'], view: 'current', action: 'send' }, { queues: ['other'], view: 'current' },
  { queues: ['support', 'support'], view: 'current' }, { queues: ['sales'], view: 'dispatch' },
  { queues: ['sales'], view: 'reason' }, { queues: [], view: 'current' }, null,
])('never uses untrusted result %j', async value => {
  const model = browserModel(value);
  expect(await planReport('Where is the heaviest workload?', ['support'])).toHaveProperty('error');
  expect(model.destroy).toHaveBeenCalledOnce();
});

it('uses local matching without triggering a download', async () => {
  const model = browserModel(null, 'downloadable');
  expect(await planReport('Any new business opportunities?')).toMatchObject({ queues: ['sales'], source: 'Local match' });
  expect(await planReport('Which contracts are about to expire?')).toMatchObject({ queues: ['renewal'] });
  expect(await planReport('What is the weather?')).toHaveProperty('error');
  expect(model.create).not.toHaveBeenCalled();
});

it('returns safely if the device stalls', async () => {
  vi.useFakeTimers();
  const model = browserModel(null);
  model.prompt.mockImplementation(() => new Promise(() => {}));
  const answer = planReport('Where is the heaviest workload?');
  await vi.advanceTimersByTimeAsync(8001);
  expect(await answer).toHaveProperty('error');
  expect(model.prompt.mock.calls[0][1].signal.aborted).toBe(true);
});

it('compares actual visible counts and keeps ties', () => {
  expect(largestQueue([{ key: 'support', count: 2 }, { key: 'finance', count: 2 }, { key: 'trial' }])).toBe('Urgent tickets, Finance · 2 open each');
  expect(largestQueue([{ key: 'support', count: 0 }, { key: 'trial', count: null }])).toBe('');
});
