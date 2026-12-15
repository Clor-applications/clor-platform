import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('../api/currencies', () => ({ listCurrencies: vi.fn() }));

import { listCurrencies } from '../api/currencies';
import useEnabledCurrencies from './useEnabledCurrencies';

afterEach(() => localStorage.removeItem('activeOrgId'));

it('keeps the active company currencies when a previous company request finishes last', async () => {
  let finishPreviousRequest;
  listCurrencies.mockImplementationOnce(() => new Promise((resolve) => { finishPreviousRequest = resolve; }));
  listCurrencies.mockResolvedValueOnce({ baseCurrency: 'EUR', currencies: [{ code: 'CHF' }] });

  localStorage.setItem('activeOrgId', 'first-org');
  const { result, rerender } = renderHook(useEnabledCurrencies, { initialProps: { currency: 'INR' } });
  expect(result.current.baseCurrency).toBe('INR');

  localStorage.setItem('activeOrgId', 'second-org');
  rerender({ currency: 'EUR' });
  await waitFor(() => expect(result.current.options.map(({ code }) => code)).toEqual(['EUR', 'CHF']));

  await act(async () => finishPreviousRequest({ baseCurrency: 'INR', currencies: [{ code: 'USD' }] }));
  expect(result.current.options.map(({ code }) => code)).toEqual(['EUR', 'CHF']);
});
