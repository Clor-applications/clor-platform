import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { RenewalWork } from './RenewalWork';

const api = vi.hoisted(() => ({ get: vi.fn(), save: vi.fn() }));
vi.mock('./api', () => ({ opsFollowUps: api.get, opsSaveFollowUp: api.save }));
const item = { accountId: 'a1', cycle: 'renewal:2030-01-01', date: '2030-01-01', version: 3, status: 'active',
  mine: true, name: 'Bright Textiles', owner: 'Priya', total: 118000, subtotal: 100000, tax: 18000, delivery: [],
  enabled: true, fromHour: 9, untilHour: 19 };
beforeEach(() => {
  api.get.mockReset().mockResolvedValue({ items: [item] });
  api.save.mockReset().mockResolvedValue({ version: 4 });
});

it('retries a failed list, supports empty results and clears search', async () => {
  api.get.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ items: [] });
  render(<RenewalWork role="SALES" />);
  expect(await screen.findByRole('alert')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: /try again|retry/i }));
  expect(await screen.findByText(/No follow-ups match/)).toBeVisible();
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: ' Bright ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  await screen.findByText('Bright Textiles');
  expect(api.get).toHaveBeenLastCalledWith({ view: 'all', q: 'Bright', page: 0 });
  fireEvent.click(screen.getByText('Clear filters'));
  expect(screen.getByRole('searchbox')).toHaveValue('');
});

it('shows delivery history without actions for a read-only operator', async () => {
  api.get.mockResolvedValue({ items: [{ ...item, delivery: [{ templateKey: 'billing.renewal_invoice', status: 'SENT', createdAt: item.date, attempts: 1 }] }] });
  render(<RenewalWork role="READ_ONLY" />);
  fireEvent.click(await screen.findByText('View follow-up'));
  fireEvent.click(await screen.findByText('Recent billing emails'));
  expect(screen.getByText(/Renewal invoice · Sent/)).toBeVisible();
  expect(screen.queryByLabelText('Action')).toBeNull();
  expect(screen.queryByText('Assign to me')).toBeNull();
});

it('holds collection, requires a reason to stop follow-ups, and refreshes without sending email', async () => {
  api.get.mockResolvedValueOnce({ items: [{ ...item, invoice: { held: true, number: 'INV1' } }] });
  render(<RenewalWork role="BILLING" />);
  fireEvent.click(await screen.findByText('View follow-up'));
  expect(await screen.findByText(/Finance is checking/)).toBeVisible();
  expect(screen.queryByText('Record a conversation')).toBeNull();
  fireEvent.change(screen.getByLabelText('Action'), { target: { value: 'DECLINE' } });
  expect(screen.getByText('Close follow-up')).toBeDisabled();
  fireEvent.change(screen.getByLabelText(/Staff note/), { target: { value: 'Customer declined' } });
  fireEvent.click(screen.getByText('Close follow-up'));
  await waitFor(() => expect(api.save).toHaveBeenCalledWith('a1', { cycle: item.cycle, version: 3, action: 'DECLINE', note: 'Customer declined' }));
  expect(await screen.findByText(/Follow-up closed/)).toBeVisible();
});
