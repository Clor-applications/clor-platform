import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import * as api from './api';
import { DemoPricing } from './DemoPricing';
import { OpsSearch } from './OpsSearch';
import { Integrations } from './Integrations';
import { Workflows } from './Workflows';

afterEach(() => vi.restoreAllMocks());

const plan = { name: 'Books Starter', ref: 'books', unit: 'USER', apps: ['accounting'], includedUnits: 1, monthly: {}, yearly: {} };
const offer = { code: 'START20', words: '20% off', periods: ['MONTHLY'], planCodes: ['books'] };
const prices = { version: 4, plans: [plan], samples: [plan], offers: [offer] };
const deal = { plan, total: 72000, listAmount: 90000, discount: 18000, periodAmount: 72000, tax: { charged: false, amount: 0 }, offer };

function estimate(input) {
  const discounted = Boolean(input.offerCode);
  const total = discounted ? 72000 : 90000;
  return {
    version: input.version, sample: input.sample, needsApproval: discounted, renewal: discounted ? 90000 : null,
    deal: { ...deal, quantity: input.quantity, period: input.period, offer: discounted ? offer : null,
      total, periodAmount: total, discount: deal.listAmount - total },
  };
}

it('selects the requested offer, clears old totals immediately and never applies live discounts to practice prices', async () => {
  vi.spyOn(api, 'opsDemoPricing').mockResolvedValue(prices);
  const calculate = vi.spyOn(api, 'opsDemoQuote').mockImplementation(async input => estimate(input));
  render(<DemoPricing initial={{ users: '3', offer: 'START20' }} />);
  expect(await screen.findByText(/After the offer ends/)).toHaveTextContent('₹900');
  expect(screen.getByText(/second person/)).toBeInTheDocument();
  expect(calculate).toHaveBeenCalledWith({ ref: 'books', sample: false, version: 4, period: 'MONTHLY', quantity: 3, offerCode: 'START20' });
  fireEvent.change(screen.getByLabelText('Users'), { target: { value: '-3' } });
  expect(screen.queryByText('₹720')).toBeNull();
  expect(screen.getByRole('alert')).toHaveTextContent('whole number');
  fireEvent.change(screen.getByLabelText('Users'), { target: { value: '4' } });
  fireEvent.change(screen.getByLabelText('Billing period'), { target: { value: 'YEARLY' } });
  expect(screen.queryByText(/After the offer ends/)).toBeNull();
  expect(screen.getByLabelText('Offer')).toHaveValue('');
  await waitFor(() => expect(calculate).toHaveBeenLastCalledWith(expect.objectContaining({ quantity: 4, period: 'YEARLY', offerCode: null })));
  fireEvent.click(screen.getByRole('button', { name: 'Sample prices' }));
  expect(screen.queryByLabelText('Offer')).toBeNull();
  await waitFor(() => expect(calculate).toHaveBeenLastCalledWith(expect.objectContaining({ sample: true, version: null, offerCode: null })));
});

it('clearly labels the fallback when no prices are published and allows a failed quote to be retried', async () => {
  vi.spyOn(api, 'opsDemoPricing').mockResolvedValue({ ...prices, version: null, plans: [] });
  vi.spyOn(api, 'opsDemoQuote').mockRejectedValueOnce(new Error('Offline')).mockImplementation(async input => estimate(input));
  render(<DemoPricing />);
  expect(await screen.findByText(/no published price list/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Published prices' })).toBeDisabled();
  fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
  expect(await screen.findByText(/Practice only/)).toBeInTheDocument();
});

it('lets Sales go back when the price list stalls and ignores a late first reply after retry', async () => {
  vi.useFakeTimers();
  try {
    let finish;
    vi.spyOn(api, 'opsDemoRequest').mockResolvedValue({ request: { id: 'd1', company: 'Test shop', apps: [], users: 1 } });
    vi.spyOn(api, 'opsDemoPricing').mockReturnValueOnce(new Promise(resolve => { finish = resolve; }))
      .mockResolvedValue({ ...prices, plans: [], version: null });
    const go = vi.fn();
    await act(async () => { render(<DemoPricing initial={{ request: 'd1', from: 'trials', ending: '7' }} role="SALES" go={go} />); });
    await act(async () => { await vi.advanceTimersByTimeAsync(30_001); });
    expect(screen.getByText(/took too long/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Back to demo request' }));
    expect(go).toHaveBeenCalledWith('demos', { from: 'trials', ending: '7' }, 'd1');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Try again' })); });
    await act(async () => { finish(prices); });
    expect(screen.getByText(/Ask Finance/)).toBeVisible();
    expect(screen.queryByLabelText('Plan')).toBeNull();
  } finally { vi.useRealTimers(); }
});

it('does not show an old price when the operator returns to a quantity while a recheck is pending', async () => {
  vi.spyOn(api, 'opsDemoPricing').mockResolvedValue(prices);
  vi.spyOn(api, 'opsDemoQuote').mockImplementationOnce(async input => estimate(input)).mockReturnValue(new Promise(() => {}));
  render(<DemoPricing initial={{ users: '3' }} />);
  expect(await screen.findByText('₹900', { selector: 'strong' })).toBeVisible();
  const users = screen.getByLabelText('Users');
  fireEvent.change(users, { target: { value: '4' } });
  fireEvent.change(users, { target: { value: '3' } });
  expect(screen.queryByText('₹900', { selector: 'strong' })).toBeNull();
});

it.each([
  ['sample', r => ({ ...r, sample: true })],
  ['version', r => ({ ...r, version: 3 })],
  ['quantity', r => ({ ...r, deal: { ...r.deal, quantity: 8 } })],
  ['tax', r => ({ ...r, deal: { ...r.deal, tax: { amount: 3000 } } })],
  ['approval', r => ({ ...r, needsApproval: undefined })],
])('blocks saving a quote with an inconsistent %s and permits a fresh preview', async (_, change) => {
  vi.useFakeTimers();
  try {
    vi.spyOn(api, 'opsDemoRequest').mockResolvedValue({ request: { id: 'd1', company: 'Test shop', apps: [], users: 3 } });
    vi.spyOn(api, 'opsDemoPricing').mockResolvedValue(prices);
    const calc = vi.spyOn(api, 'opsDemoQuote').mockImplementationOnce(async input => change(estimate(input)))
      .mockImplementation(async input => estimate(input));
    const save = vi.spyOn(api, 'opsSaveDemoQuote');
    await act(async () => { render(<DemoPricing initial={{ request: 'd1' }} role="SALES" go={vi.fn()} />); });
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    fireEvent.change(screen.getByLabelText('Valid through (India)'), { target: { value: '2027-02-28' } });
    expect(screen.getByText(/could not confirm this estimate/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Save quote' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(screen.getByRole('button', { name: 'Save quote' })).toBeEnabled();
    expect(calc).toHaveBeenCalledTimes(2);
    expect(save).not.toHaveBeenCalled();
  } finally { vi.useRealTimers(); }
});

it('keeps a completed save from moving staff away from a different request', async () => {
  const go = vi.fn();
  vi.spyOn(api, 'opsDemoRequest').mockResolvedValue({ request: { id: 'd1', company: 'Test shop', apps: [], users: 3 } });
  vi.spyOn(api, 'opsDemoPricing').mockResolvedValue(prices);
  vi.spyOn(api, 'opsDemoQuote').mockImplementation(async input => estimate(input));
  let finish;
  const save = vi.spyOn(api, 'opsSaveDemoQuote').mockReturnValue(new Promise(resolve => { finish = resolve; }));
  const page = render(<DemoPricing initial={{ request: 'd1' }} role="SALES" go={go} />);
  await screen.findByText('₹900', { selector: 'strong' });
  fireEvent.change(screen.getByLabelText('Valid through (India)'), { target: { value: '2027-02-28' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save quote' }));
  page.unmount();
  await act(async () => { finish({ quoteId: 'q2' }); });
  expect(save).toHaveBeenCalledOnce();
  expect(go).not.toHaveBeenCalled();
});

it('keeps the estimate unavailable when a slow calculation finishes after the deadline', async () => {
  vi.useFakeTimers();
  try {
    vi.spyOn(api, 'opsDemoPricing').mockResolvedValue(prices);
    let complete;
    vi.spyOn(api, 'opsDemoQuote').mockImplementation(input => new Promise(resolve => {
      complete = () => resolve(estimate(input));
    }));
    await act(async () => { render(<DemoPricing initial={{ users: '3' }} />); });
    await act(async () => { await vi.advanceTimersByTimeAsync(30_251); });
    await act(async () => { complete(); });
    expect(screen.getByText(/took too long/)).toBeVisible();
    expect(screen.queryByText('₹900')).toBeNull();
  } finally { vi.useRealTimers(); }
});

it('keeps working services visible when a check fails and retries only that check', async () => {
  const go = vi.fn();
  const sms = vi.spyOn(api, 'opsSms').mockRejectedValueOnce(new Error('Offline')).mockResolvedValue({ sms: { ready: true } });
  const payments = vi.spyOn(api, 'opsPayments').mockResolvedValue({ providers: [{ code: 'manual', active: true }] });
  vi.spyOn(api, 'opsEmailSenders').mockResolvedValue({ sending: false, senders: [] });
  vi.spyOn(api, 'opsBrokenConnections').mockResolvedValue({ items: [{}] });
  render(<Integrations go={go} has={() => true} />);
  expect(await screen.findByText('Manual payments')).toBeInTheDocument();
  expect(screen.getByText('Delivery off')).toBeInTheDocument();
  expect(screen.getByText('1 to review')).toBeInTheDocument();
  expect(screen.getByText('Compliance')).toBeInTheDocument();
  expect(screen.getByText('Analytics')).toBeInTheDocument();
  fireEvent.click(screen.getByText('Try again'));
  expect(await screen.findByText('Ready')).toBeInTheDocument();
  expect(sms).toHaveBeenCalledTimes(2);
  expect(payments).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByText('Offline readers'));
  expect(go).toHaveBeenCalledWith('connections', { view: 'readers-offline' });
  fireEvent.click(screen.getByText('Failed emails'));
  expect(go).toHaveBeenCalledWith('emailLog', { status: 'FAILED' });
});

it('filters workflows by role and group and opens the chosen task', () => {
  const go = vi.fn();
  render(<Workflows me={{ role: 'SALES' }} go={go} has={path => ['offers', 'demos'].includes(path)} />);
  expect(screen.queryByText('Create offers')).toBeNull();
  expect(screen.queryByText('Demo pricing')).toBeNull();
  fireEvent.change(screen.getByLabelText('Workflow group'), { target: { value: 'Sales and trials' } });
  fireEvent.change(screen.getByLabelText('Search workflows'), { target: { value: 'OFFER' } });
  fireEvent.click(screen.getByText('Clear filters'));
  fireEvent.click(screen.getByText('Review offers'));
  expect(go).toHaveBeenCalledWith('offers');
});

it('cannot open an old customer while searching for another, and distinguishes a failure from no matches', async () => {
  vi.spyOn(api, 'opsSearch').mockResolvedValueOnce({ customers: [{ id: 'one', title: 'First company' }], people: [], invoices: [] })
    .mockRejectedValueOnce(new Error('Network unavailable'));
  const go = vi.fn();
  render(<OpsSearch go={go} />);
  const search = screen.getByLabelText('Search the console');
  fireEvent.change(search, { target: { value: 'first' } });
  await screen.findByText('First company');
  fireEvent.change(search, { target: { value: 'second' } });
  fireEvent.keyDown(search, { key: 'Enter' });
  expect(go).not.toHaveBeenCalled();
  expect(await screen.findByRole('alert')).toHaveTextContent('Search is unavailable');
  expect(screen.queryByText(/Nothing matches/)).toBeNull();
});

it('keeps day-long outages separate from offline readers and marks limited results', async () => {
  const go = vi.fn();
  const check = vi.spyOn(api, 'opsBrokenConnections').mockImplementation(async view => view
    ? { items: [{}], total: 4 } : { items: [{}, {}], truncated: true });
  const payments = vi.spyOn(api, 'opsPayments');
  render(<Integrations go={go} has={path => path === 'connections'} />);
  expect(await screen.findByText('2 shown · Partial list')).toBeVisible();
  expect(screen.getByText('4 offline')).toBeVisible();
  expect(screen.getByText(/30 minutes/)).toBeVisible();
  expect(payments).not.toHaveBeenCalled();
  expect(check).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole('button', { name: 'Failed app updates' }));
  expect(go).toHaveBeenCalledWith('connections', { view: 'webhooks-failed' });
  fireEvent.click(screen.getByRole('button', { name: 'Open Attendance readers' }));
  expect(go).toHaveBeenCalledWith('connections', { view: 'readers-offline' });
});

it('explains restricted service access without requesting protected data', () => {
  const check = vi.spyOn(api, 'opsBrokenConnections');
  render(<Integrations go={vi.fn()} has={() => false} />);
  expect(screen.getByText(/Your role cannot check/)).toBeVisible();
  expect(screen.queryByText('Refresh status')).toBeNull();
  expect(check).not.toHaveBeenCalled();
});

it('expires each result independently and retries only the chosen service', async () => {
  vi.useFakeTimers();
  try {
    const read = vi.spyOn(api, 'opsBrokenConnections').mockResolvedValue({ items: [], total: 0 });
    await act(async () => { render(<Integrations go={vi.fn()} has={path => path === 'connections'} />); });
    expect(screen.getByText('None reported offline')).toBeVisible();
    await act(async () => { await vi.advanceTimersByTimeAsync(300000); });
    expect(screen.queryByText('None reported offline')).toBeNull();
    expect(read).toHaveBeenCalledTimes(2);
    const buttons = screen.getAllByRole('button', { name: 'Try again' });
    expect(buttons).toHaveLength(2);
    await act(async () => { fireEvent.click(buttons[1]); });
    expect(read).toHaveBeenCalledTimes(3);
    expect(read).toHaveBeenLastCalledWith('readers-offline');
    expect(screen.getByText('None reported offline')).toBeVisible();
    expect(screen.getByText(/out of date/)).toBeVisible();
  } finally { vi.useRealTimers(); }
});

it('keeps a client request out of practice mode until chosen and rechecks the published prices on refresh', async () => {
  const go = vi.fn();
  const lead = { request: { id: 'd1', company: 'Test shop', apps: ['accounting'], users: 3 } };
  vi.spyOn(api, 'opsDemoRequest').mockResolvedValue(lead);
  vi.spyOn(api, 'opsDemoPricing').mockResolvedValueOnce({ ...prices, version: null, plans: [] }).mockResolvedValue(prices);
  const calc = vi.spyOn(api, 'opsDemoQuote').mockImplementation(async input => estimate(input));
  render(<DemoPricing initial={{ request: 'd1' }} role="SALES" go={go} />);
  expect(await screen.findByText(/Ask Finance/)).toBeVisible();
  expect(screen.queryByText('Sample estimate')).toBeNull();
  expect(screen.queryByLabelText('Plan')).toBeNull();
  expect(calc).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Sample prices' }));
  await waitFor(() => expect(calc).toHaveBeenCalledOnce());
  expect(calc.mock.calls[0][0]).toMatchObject({ sample: true, version: null, offerCode: null });
  expect(calc.mock.calls[0][0]).not.toHaveProperty('requestId');
  expect(screen.queryByRole('button', { name: 'Save quote' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Refresh prices' }));
  await waitFor(() => expect(calc).toHaveBeenLastCalledWith(expect.objectContaining({ requestId: 'd1', sample: false, version: 4 })));
  expect(screen.getByRole('button', { name: 'Save quote' })).toBeDisabled();
});

it('distinguishes an unusable published book from an absent one on an offer link', async () => {
  vi.spyOn(api, 'opsDemoPricing').mockResolvedValue({ ...prices, plans: [] });
  const calc = vi.spyOn(api, 'opsDemoQuote');
  const go = vi.fn();
  render(<DemoPricing initial={{ offer: 'START20' }} role="BILLING" go={go} />);
  expect(await screen.findByText(/No published plan is available/)).toBeVisible();
  expect(screen.queryByText(/no published price list/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Open price books' }));
  expect(go).toHaveBeenCalledWith('pricing');
  expect(calc).not.toHaveBeenCalled();
});

it('shows open attendance alerts even with no device outages', async () => {
  vi.spyOn(api, 'opsBrokenConnections').mockImplementation(async view => view
    ? { total: 0, items: [] } : { items: [], attendanceAlerts: { total: 1 } });
  render(<Integrations go={() => {}} has={path => path === 'connections'} />);
  expect(await screen.findByText('1 attendance alert')).toBeVisible();
  expect(screen.queryByText('No reported faults in this list')).toBeNull();
  expect(screen.getByText('None reported offline')).toBeVisible();
});
