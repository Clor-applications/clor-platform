import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { apiFetch } from '@platform/http';
import { RenewalPanel } from './RenewalPanel';

vi.mock('@platform/http', async importOriginal => ({ ...await importOriginal(), apiFetch: vi.fn() }));
const preferences = { version: 4, fromHour: 9, untilHour: 17, trials: false, renewals: true };
const period = { date: '2030-01-01', plan: 'Growth', interval: 'year', offerEnds: '2030-01-01', regular: true,
  offerPrice: 90000, base: 120000, total: 141600, subtotal: 120000, tax: 21600 };
const data = { period, preferences, mayEdit: true };
beforeEach(() => apiFetch.mockReset().mockResolvedValue(data));

it('shows the price change and opens the exact invoice without offering edits to a billing reader', async () => {
  apiFetch.mockResolvedValue({ ...data, mayEdit: false, period: { ...period,
    invoice: { id: 'i-72', status: 'ISSUED', number: 'INV72', held: true } } });
  const open = vi.fn();
  render(<RenewalPanel openInvoice={open} />);
  expect(await screen.findByText(/Plan before GST.*900.*1,200/)).toBeVisible();
  expect(screen.getByText(/do not pay again/)).toBeVisible();
  expect(screen.queryByText('Change reminder settings')).toBeNull();
  fireEvent.click(screen.getByText('Open invoice INV72'));
  expect(open).toHaveBeenCalledWith('i-72');
});

it('checks the delivery hours and preserves a trial opt-out when saving', async () => {
  render(<RenewalPanel />);
  fireEvent.click(await screen.findByText('Change reminder settings'));
  fireEvent.change(screen.getByLabelText('From (IST)'), { target: { value: '17' } });
  const save = screen.getByRole('button', { name: 'Save reminders' });
  expect(save).toBeDisabled();
  expect(screen.getByRole('alert')).toHaveTextContent('later than the start');
  fireEvent.change(screen.getByLabelText('From (IST)'), { target: { value: '11' } });
  const latest = { ...data, preferences: { ...preferences, fromHour: 11, version: 5 } };
  apiFetch.mockResolvedValueOnce(latest).mockResolvedValueOnce(latest);
  fireEvent.click(save);
  expect(apiFetch).toHaveBeenCalledWith('/billing/renewal/reminders', { method: 'PUT', body: { ...preferences, fromHour: 11 } });
  expect(await screen.findByText('Reminder settings saved.')).toBeVisible();
});

it('requires a deliberate reload when another owner saved first', async () => {
  apiFetch.mockResolvedValueOnce(data).mockRejectedValueOnce({ status: 409 })
    .mockResolvedValueOnce({ ...data, preferences: { ...preferences, version: 5, renewals: false } });
  render(<RenewalPanel />);
  fireEvent.click(await screen.findByText('Change reminder settings'));
  fireEvent.click(screen.getByLabelText('Trial ending reminders'));
  fireEvent.click(screen.getByText('Save reminders'));
  expect(await screen.findByRole('alert')).toHaveTextContent('Another person');
  fireEvent.click(screen.getByText('Reload saved choices'));
  expect(await screen.findByText('Off')).toBeVisible();
  expect(apiFetch).toHaveBeenCalledTimes(3);
});

it('recovers from a load failure and uses the server trial status on the day it ends', async () => {
  apiFetch.mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ ...data, period: { trial: true, date: period.date, ended: true }, declined: true });
  render(<RenewalPanel />);
  expect(screen.getByRole('status')).toHaveTextContent('Checking');
  fireEvent.click(await screen.findByRole('button', { name: /try again|retry/i }));
  expect(await screen.findByText(/Trial ended on/)).toBeVisible();
  expect(screen.getByText(/Follow-ups have stopped/)).toBeVisible();
  expect(screen.queryByText(/Estimated next bill/)).toBeNull();
});

it('does not show billing information to a user without access', async () => {
  apiFetch.mockRejectedValueOnce({ status: 403 });
  const { container } = render(<RenewalPanel />);
  await waitFor(() => expect(container).toBeEmptyDOMElement());
});

it('keeps an issued invoice visible when renewal stops and preserves unfinished reminder edits', async () => {
  apiFetch.mockResolvedValueOnce(data).mockResolvedValueOnce({ ...data, period: { ...period, stopping: true,
    invoice: { id: 'i-88', status: 'ISSUED', number: 'INV88' } } });
  const view = render(<RenewalPanel refresh={0} />);
  await screen.findByText('Estimated next bill');
  fireEvent.click(screen.getByText('Change reminder settings'));
  fireEvent.click(screen.getByLabelText('Trial ending reminders'));
  view.rerender(<RenewalPanel refresh={1} />);
  expect(screen.queryByText('Estimated next bill')).toBeNull();
  expect(await screen.findByText(/Renewal is off/)).toBeVisible();
  expect(screen.getByText('Open invoice INV88')).toBeVisible();
  expect(screen.getByLabelText('Trial ending reminders')).toBeChecked();
});

it.each([true, false])('reads saved choices after an interrupted save, current choices match = %s', async matches => {
  apiFetch.mockResolvedValueOnce(data).mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ ...data, declined: true, preferences: { ...preferences, trials: matches, version: 5 } });
  render(<RenewalPanel />);
  fireEvent.click(await screen.findByText('Change reminder settings'));
  fireEvent.click(screen.getByLabelText('Trial ending reminders'));
  fireEvent.click(screen.getByText('Save reminders'));
  const check = await screen.findByRole('button', { name: 'Check saved choices' });
  expect(screen.queryByRole('button', { name: 'Save reminders' })).toBeNull();
  fireEvent.click(check);
  expect(await screen.findByText(matches ? /current choices match/ : /current choices differ/)).toBeVisible();
  expect(screen.getByText(/Follow-ups have stopped/)).toBeVisible();
  expect(apiFetch.mock.calls.filter(([,opts]) => opts?.method === 'PUT')).toHaveLength(1);
  expect(apiFetch).toHaveBeenLastCalledWith('/billing/renewal');
});

it('keeps the discounted bill separate from the later estimated amount including tax', async () => {
  apiFetch.mockResolvedValue({ ...data, period: { ...period, regular: false, offerEnds: '2031-01-01',
    offerPrice: null, base: 90000, subtotal: 90000, tax: 16200, total: 106200, afterOffer: { subtotal: 120000, tax: 21600, total: 141600 } } });
  render(<RenewalPanel />);
  expect(await screen.findByText(/After the offer.*1,416.*year/)).toBeVisible();
  expect(screen.getByText(/current add-ons and GST/i)).toBeVisible();
  expect(screen.getByText(/1,062/)).toBeVisible();
  expect(screen.queryByText(/Open invoice/)).toBeNull();
});

it('takes the owner to the same invoice to check a payment before another attempt', async () => {
  const invoice = { id: 'renew-12', status: 'ISSUED', number: 'INV12', paymentStarted: true, due: '2030-01-02' };
  apiFetch.mockResolvedValue({ ...data, period: { ...period, invoice } });
  const open = vi.fn();
  render(<RenewalPanel openInvoice={open} />);
  expect(await screen.findByText(/A payment link was created/)).toHaveTextContent(/Check payment status/);
  expect(screen.getByText(/Do not pay again/)).toBeVisible();
  expect(screen.getByText(/Due 2 Jan 2030/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Open invoice INV12' }));
  expect(open).toHaveBeenCalledWith('renew-12');
  expect(apiFetch).toHaveBeenCalledTimes(1);
});

it('keeps the end notice distinct from an advance reminder and hides an old date on refresh', async () => {
  const trial = { ...data, period: { trial: true, date: '2030-01-01' }, preferences: { ...preferences, trials: true } };
  apiFetch.mockResolvedValueOnce({ ...trial, trialNotice: 'ENDED', dates: ['2030-01-01'] })
    .mockResolvedValueOnce({ ...trial, trialNotice: 'UNAVAILABLE', dates: [] });
  const view = render(<RenewalPanel />);
  expect(await screen.findByText(/This notice comes after/)).toHaveTextContent('1 Jan 2030');
  view.rerender(<RenewalPanel refresh={1} />);
  expect(screen.queryByText(/This notice comes after/)).toBeNull();
  expect(await screen.findByText(/No trial email is expected/)).toBeVisible();
  expect(screen.queryByText(/Earliest next reminder/)).toBeNull();
  expect(screen.getByText(/Trial ends on/)).toBeVisible();
  expect(apiFetch.mock.calls.every(args => args.length === 1)).toBe(true);
});

it('withholds an unknown price and keeps unsaved settings intact before asking Billing', async () => {
  apiFetch.mockResolvedValue({ ...data, period: { ...period, priceCheck: true, total: null } });
  const open = vi.fn();
  window.addEventListener('clor:open-screen', open);
  try {
    render(<RenewalPanel />);
    expect(await screen.findByText('Renewal price needs confirmation')).toBeVisible();
    expect(screen.queryByText(/₹|No payment is needed/)).toBeNull();
    const ask = screen.getByRole('button', { name: 'Ask Billing to check the price' });
    fireEvent.click(screen.getByText('Change reminder settings'));
    fireEvent.click(screen.getByLabelText('Trial ending reminders'));
    expect(ask).toBeDisabled();
    fireEvent.click(screen.getByLabelText('Trial ending reminders'));
    fireEvent.click(ask);
    expect(open.mock.calls[0][0].detail).toEqual({ screen: 'support', params: { renewalPrice: true } });
    expect(apiFetch).toHaveBeenCalledTimes(1);
  } finally {
    window.removeEventListener('clor:open-screen', open);
  }
});

it('directs a billing reader to the owner when the renewal price is unavailable', async () => {
  apiFetch.mockResolvedValue({ ...data, mayEdit: false, period: { ...period, priceCheck: true, total: null } });
  render(<RenewalPanel />);
  expect(await screen.findByText(/Ask the account owner to check the price/)).toBeVisible();
  expect(screen.queryByRole('button', { name: /Ask Billing/ })).toBeNull();
});
