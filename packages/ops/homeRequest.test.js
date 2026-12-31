import { expect, it, vi } from 'vitest';
import { apiFetch } from '@platform/http';
import { opsHome } from './api';

vi.mock('@platform/http', () => ({ apiFetch: vi.fn() }));

it('shares only the pending Home read from one staff check, leaving refreshes independent', async () => {
  const staff = { user: { id: 'staff-1' } };
  apiFetch.mockResolvedValue({ ticketsOpen: 7 });
  const first = opsHome(staff);
  expect(opsHome(staff)).toBe(first);
  expect(apiFetch).toHaveBeenCalledTimes(1);
  expect(opsHome({ ...staff })).not.toBe(first);
  expect(opsHome()).not.toBe(first);
  expect(apiFetch).toHaveBeenCalledTimes(3);
  await first;
  expect(opsHome(staff)).not.toBe(first);
  expect(apiFetch).toHaveBeenCalledTimes(4);
});

it('allows retry after a failed Home request', async () => {
  const staff = { user: { id: 'staff-2' } };
  apiFetch.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ ticketsOpen: 3 });
  await expect(opsHome(staff)).rejects.toThrow('offline');
  await expect(opsHome(staff)).resolves.toEqual({ ticketsOpen: 3 });
});
