import { expect, it, vi } from 'vitest';
import { demoPlans, demoPricingStatus } from '../services/ops/demoPricing.js';
import { publishedBook } from '../services/pricing/books.js';
import { samplePlans } from '../services/pricing/seed.js';

vi.mock('../services/pricing/books.js', () => ({ publishedBook: vi.fn() }));

it('distinguishes a failed read from an empty or unusable price book', async () => {
  const plan = samplePlans()[0];
  const plans = [{ ...plan, apps: [] }, { ...plan, apps: ['retired'] }, { ...plan, prices: [], periods: [] }];
  const book = { id: 'test', version: 1, currency: 'INR', publishedAt: new Date(), plans };
  vi.mocked(publishedBook)
    .mockRejectedValueOnce(new Error('Unavailable'))
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce(book)
    .mockResolvedValueOnce({ ...book, plans: [...plans, { ...plan, showOnWebsite: false }] });

  expect(demoPlans(plans)).toEqual([]);
  for (const status of ['UNAVAILABLE', 'NO_BOOK', 'NO_PLANS', 'READY']) {
    expect(await demoPricingStatus()).toBe(status);
  }
});
