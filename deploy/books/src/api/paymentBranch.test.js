import { afterEach, expect, it, vi } from 'vitest';
import { apiFetch } from './http';
import { createPayment } from './payments';

vi.mock('./http', () => ({ apiFetch: vi.fn() }));
afterEach(() => { localStorage.removeItem('activeOrgId'); vi.clearAllMocks(); });

it('sends both the selected branch and the retry key, including when a receipt is held', async () => {
  localStorage.setItem('activeOrgId', 'company');
  apiFetch.mockResolvedValue({ approvalRequired: true, docId: 'held' });
  const payload = { direction: 'RECEIPT', branchId: 'north', seriesId: 'receipt-series' };
  const result = await createPayment(payload, { idempotencyKey: 'retry' });
  expect(apiFetch).toHaveBeenCalledWith('/orgs/company/payments', expect.objectContaining({
    method: 'POST', body: payload, skipWarehouseHeader: true,
    headers: { 'x-branch-id': 'north', 'Idempotency-Key': 'retry' },
  }));
  expect(result).toMatchObject({ approvalRequired: true, docId: 'held' });
});
