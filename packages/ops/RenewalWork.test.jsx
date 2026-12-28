import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { RenewalWork } from './RenewalWork';

const api = vi.hoisted(() => ({ get: vi.fn(), save: vi.fn(), team: vi.fn() }));
vi.mock('./api', () => ({ opsFollowUps: api.get, opsSaveFollowUp: api.save, opsFollowUpTeam: api.team }));
const item = { accountId: 'a1', cycle: 'renewal:2030-01-01', date: '2030-01-01', version: 3, status: 'active',
  mine: true, name: 'Bright Textiles', owner: 'Priya', total: 118000, subtotal: 100000, tax: 18000, delivery: [],
  enabled: true, fromHour: 9, untilHour: 19 };
beforeEach(() => {
  api.team.mockReset().mockResolvedValue({ team: [{ userId: 'old', name: 'Priya' }, { userId: 'new', name: 'Dev' }] });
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


const due = { ...item, ownerId: 'old', next: '2024-03-31', note: 'Asked for one call' };
const moved = { ...due, version: 4, ownerId: 'new', owner: 'Dev', mine: false };
async function reviewOwner(row = due) {
  api.get.mockResolvedValue({ items: [row] });
  render(<RenewalWork role="SALES" />);
  fireEvent.click(await screen.findByText('View follow-up'));
  fireEvent.click(await screen.findByText(row.ownerId ? 'Hand over follow-up' : 'Choose owner'));
  const select = await screen.findByLabelText('New owner');
  if (row.ownerId) expect(screen.queryByRole('option', { name: 'Priya' })).toBeNull();
  expect(screen.getByText('Review owner')).toBeDisabled();
  fireEvent.change(select, { target: { value: 'new' } });
  fireEvent.click(screen.getByText('Review owner'));
  expect(await screen.findByText('Give this follow-up to Dev?')).toHaveFocus();
  expect(api.save).not.toHaveBeenCalled();
}

it('keeps the original contact date and protects a separate demo from an owner change', async () => {
  const row = { ...due, trial: true, trialContact: { demo: '2024-04-01' } };
  await reviewOwner(row);
  expect(screen.getByText('Overdue').parentElement).toHaveTextContent('31 Mar 2024');
  expect(screen.getByText(/stays with its host/)).toBeVisible();
  fireEvent.click(screen.getByText('Keep editing'));
  expect(screen.getByLabelText('New owner')).toHaveFocus();
  fireEvent.click(screen.getByText('Review owner'));
  api.save.mockResolvedValue(moved);
  fireEvent.click(screen.getByText('Confirm owner'));
  expect(await screen.findByText(/Dev now owns/)).toHaveTextContent('31 Mar 2024');
  expect(api.save).toHaveBeenCalledWith('a1', { action: 'TRANSFER', ownerId: 'new', previousOwnerId: 'old', cycle: item.cycle, version: 3 });
});

it.each(['lost', 'different owner', 'different account', 'changed date', 'new period', 'declined', 'new version'])('checks a transfer once without repeating it after %s', async mode => {
  await reviewOwner();
  const current = { ...moved };
  if (mode === 'different owner') current.ownerId = 'other';
  if (mode === 'different account') current.accountId = 'other';
  if (mode === 'changed date') current.next = '2024-04-01';
  if (mode === 'new period') current.cycle = 'renewal:2030-02-01';
  if (mode === 'declined') current.declined = true;
  if (mode === 'new version') current.version++;
  if (mode === 'lost') api.save.mockRejectedValueOnce(new Error('offline'));
  else api.save.mockResolvedValueOnce(current);
  fireEvent.click(screen.getByText('Confirm owner'));
  const check = await screen.findByText('Check saved owner');
  expect(screen.queryByText('Confirm owner')).toBeNull();
  api.get.mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ items: [current] });
  fireEvent.click(check);
  await screen.findByText(/Could not check the current owner/);
  fireEvent.click(check);
  expect(await screen.findByText(mode === 'lost' ? /Saved record checked.*Dev now owns/ : /Owner change unconfirmed.*Open follow-ups/)).toBeVisible();
  expect(api.save).toHaveBeenCalledOnce();
});

it('handles a failed team check and no eligible replacement', async () => {
  api.team.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ team: [{ userId: 'old', name: 'Priya' }] });
  api.get.mockResolvedValue({ items: [due] });
  render(<RenewalWork role="BILLING" />);
  fireEvent.click(await screen.findByText('View follow-up'));
  fireEvent.click(await screen.findByText('Hand over follow-up'));
  fireEvent.click(await screen.findByRole('button', { name: /try again|retry/i }));
  expect(await screen.findByText(/No other staff available/)).toBeVisible();
  expect(screen.getByText('Review owner')).toBeDisabled();
  fireEvent.click(screen.getByText('Back to follow-up'));
  expect(await screen.findByText('Hand over follow-up')).toBeVisible();
  expect(api.save).not.toHaveBeenCalled();
});

it.each(['READ_ONLY', 'SUPPORT', 'DECLINED'])('hides handover controls for %s', async who => {
  api.get.mockResolvedValue({ items: [{ ...due, declined: who === 'DECLINED' }] });
  render(<RenewalWork role={who === 'DECLINED' ? 'SALES' : who} />);
  fireEvent.click(await screen.findByText('View follow-up'));
  await screen.findByText('Contact history');
  expect(screen.queryByText('Hand over follow-up')).toBeNull();
  expect(api.team).not.toHaveBeenCalled();
});

it('explains a stopped trial countdown without exposing a provider failure or asking to send again', async () => {
  const delivery = ['TRIAL_COUNTDOWN', 'TRIAL_PREFERENCE', 'unknown provider message'].map(stoppedBecause => ({
    templateKey: 'billing.trial_ending', status: 'SUPPRESSED', attempts: 1, createdAt: item.date, stoppedBecause,
  }));
  api.get.mockResolvedValue({ items: [{ ...item, trial: true, enabled: false, total: null, delivery }] });
  render(<RenewalWork role="READ_ONLY" />);
  expect(await screen.findByText('Check contact choices')).toBeVisible();
  fireEvent.click(screen.getByText('View follow-up'));
  fireEvent.click(await screen.findByText('Recent billing emails'));
  expect(screen.getByText(/The number of days left changed/)).toBeVisible();
  expect(screen.getByText(/A contact choice stopped/)).toBeVisible();
  expect(screen.queryByText(/unknown provider message/)).toBeNull();
  expect(screen.getByText(/Trial reminder emails are off/)).toBeVisible();
  expect(api.save).not.toHaveBeenCalled();
});

it('directs staff to Billing before contacting the customer about an unpriced renewal', async () => {
  api.get.mockResolvedValue({ items: [{ ...item, priceCheck: true, total: null, attention: true }] });
  render(<RenewalWork role="READ_ONLY" />);
  expect(await screen.findByText('Confirm regular price')).toBeVisible();
  fireEvent.click(screen.getByText('View follow-up'));
  expect(await screen.findByText(/regular plan price is missing/)).toHaveTextContent('Leave any draft unissued');
  expect(screen.queryByText('Assign to me')).toBeNull();
});
