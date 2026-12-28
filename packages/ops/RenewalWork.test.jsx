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

it('rechecks the demo callback date when opening a trial even if the renewal version did not change', async () => {
  const trial = { ...item, cycle: 'trial:2030-01-01', trial: true, status: 'trialing', total: null };
  api.get.mockResolvedValueOnce({ items: [{ ...trial, trialContact: { demo: '2029-12-28' } }] })
    .mockResolvedValueOnce({ items: [{ ...trial, trialContact: { demo: '2029-12-28' } }] })
    .mockResolvedValue({ items: [{ ...trial, demoRequestId: 'current-demo', trialContact: { demo: '2029-12-30' } }] });
  const openDemo = vi.fn(), views = new Map();
  const view = render(<RenewalWork role="SALES" views={views} openDemo={openDemo} />);
  expect(await screen.findByText(/Demo callback.*28 Dec 2029/)).toBeVisible();
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Bright' } });
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  fireEvent.click(await screen.findByText('View follow-up'));
  expect(await screen.findByText(/Agree who will call/)).toBeVisible();
  expect(screen.getByText(/Demo callback.*30 Dec 2029 .*India/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Review demo callback' }));
  expect(openDemo).toHaveBeenCalledWith('current-demo');
  view.unmount();
  render(<RenewalWork role="SALES" views={views} />);
  expect(screen.getByRole('searchbox')).toHaveValue('Bright');
  await screen.findByText('Bright Textiles');
  expect(api.get).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'Bright' }));
  expect(api.save).not.toHaveBeenCalled();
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
  expect(await screen.findByText('Bright Textiles')).toBeVisible();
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
  api.get.mockResolvedValue({ items: [{ ...item, invoice: { held: true, number: 'INV1' } }] });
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

it('reads the current choice before showing contact advice even from the full list', async () => {
  api.get.mockResolvedValueOnce({ items: [item] }).mockResolvedValue({ items: [] });
  render(<RenewalWork role="SALES" />);
  fireEvent.click(await screen.findByText('View follow-up'));
  expect(await screen.findByText(/changed or closed/)).toBeVisible();
  expect(api.get).toHaveBeenLastCalledWith({ accountId: 'a1' });
  expect(screen.queryByLabelText('Action')).toBeNull();
  expect(api.save).not.toHaveBeenCalled();
});

it('checks a lost refusal without sending the note twice', async () => {
  api.save.mockRejectedValueOnce(new Error('offline'));
  render(<RenewalWork role="SALES" />);
  fireEvent.click(await screen.findByText('View follow-up'));
  fireEvent.change(await screen.findByLabelText('Action'), { target: { value: 'DECLINE' } });
  fireEvent.change(screen.getByLabelText(/Staff note/), { target: { value: 'No more calls' } });
  fireEvent.click(screen.getByText('Close follow-up'));
  const check = await screen.findByText('Check saved follow-up');
  expect(screen.queryByText('Close follow-up')).toBeNull();
  api.get.mockRejectedValueOnce(new Error('not connected')).mockResolvedValueOnce({ items: [
    { ...item, version: 4, declined: true, note: 'No more calls', next: null },
  ] }).mockResolvedValue({ items: [] });
  fireEvent.click(check);
  await screen.findByText(/Could not check the saved follow-up/);
  fireEvent.click(screen.getByText('Check saved follow-up'));
  expect(await screen.findByText(/Follow-up closed for this period/)).toBeVisible();
  expect(api.get).toHaveBeenCalledWith({ accountId: 'a1', view: 'declined' });
  expect(api.save).toHaveBeenCalledTimes(1);
});

it('schedules a requested callback without asking the owner to enable email', async () => {
  const declined = { ...item, declined: true, enabled: false };
  api.get.mockImplementation(async ({ view }) => ({ items: view === 'declined' ? [declined] : [] }));
  render(<RenewalWork role="BILLING" />);
  fireEvent.change(screen.getByLabelText('Show'), { target: { value: 'declined' } });
  fireEvent.click(await screen.findByText('View follow-up'));
  fireEvent.change(await screen.findByLabelText('Action'), { target: { value: 'REOPEN' } });
  fireEvent.change(screen.getByLabelText(/Staff note/), { target: { value: 'Called back for help' } });
  fireEvent.change(screen.getByLabelText(/Requested callback date/), { target: { value: '2099-01-01' } });
  expect(screen.getByText('Reopen follow-up')).toBeDisabled();
  expect(screen.getByText(/Reminder emails may start again/)).toBeVisible();
  fireEvent.click(screen.getByRole('checkbox', { name: /asked to restart/ }));
  fireEvent.click(screen.getByText('Reopen follow-up'));
  expect(await screen.findByText(/Follow up on 1 Jan 2099/)).toBeVisible();
  expect(api.save).toHaveBeenCalledWith('a1', { version: 3, cycle: item.cycle, action: 'REOPEN', note: 'Called back for help', next: '2099-01-01' });
});

it('shows the same future renewal estimate without asking staff to collect it', async () => {
  api.get.mockResolvedValue({ items: [{ ...item, interval: 'month', regular: false, offerEnds: '2030-02-01', afterOffer: { subtotal: 120000, tax: 21600, total: 141600 } }] });
  render(<RenewalWork role="READ_ONLY" />);
  fireEvent.click(await screen.findByText('View follow-up'));
  expect(await screen.findByText(/After the offer.*1,416.*month/)).toBeVisible();
  expect(screen.getByText(/current add-ons and GST/i)).toBeVisible();
  expect(screen.queryByText('Save follow-up')).toBeNull();
});

it('refreshes payment advice before a call and keeps the exact invoice and opt-out available', async () => {
  const invoice = { id: 'renew-12', status: 'ISSUED', number: 'INV12', paymentStarted: true };
  const linked = { ...item, invoice, attention: true };
  api.get.mockResolvedValueOnce({ items: [item] }).mockResolvedValue({ items: [linked] });
  const open = vi.fn();
  render(<RenewalWork role="SALES" openInvoice={open} />);
  fireEvent.click(await screen.findByText('View follow-up'));
  expect(await screen.findByText(/A payment link exists/)).toHaveTextContent(/Finance/);
  expect(screen.queryByText(/Check the invoice and recent emails before calling/)).toBeNull();
  expect(screen.getByRole('option', { name: 'Customer declined follow-up' })).toBeInTheDocument();
  fireEvent.click(screen.getByText('Open INV12'));
  expect(open).toHaveBeenCalledWith('renew-12');
  expect(api.save).not.toHaveBeenCalled();
});

it('identifies payment checks in the list and keeps declined follow-ups closed', async () => {
  const invoice = { status: 'ISSUED', paymentStarted: true, number: 'INV12' };
  api.get.mockResolvedValue({ items: [{ ...item, invoice, attention: true }] });
  render(<RenewalWork role="READ_ONLY" />);
  expect(await screen.findByText('Check payment')).toBeVisible();
  api.get.mockResolvedValue({ items: [{ ...item, invoice, declined: true, enabled: false }] });
  fireEvent.change(screen.getByLabelText('Show'), { target: { value: 'declined' } });
  fireEvent.click(await screen.findByText('View follow-up'));
  expect(await screen.findByText(/Customer declined/)).toBeVisible();
  expect(screen.queryByLabelText('Action')).toBeNull();
  expect(api.save).not.toHaveBeenCalled();
});
