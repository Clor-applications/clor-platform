import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import * as api from './api';
import { DemoPricing } from './DemoPricing';
import { SavedQuote } from './SavedQuote';

afterEach(() => vi.restoreAllMocks());

const plan = { name: 'Books Starter', ref: 'books', unit: 'USER', apps: ['accounting'], includedUnits: 1, monthly: {}, yearly: {} };
const offer = { code: 'START20', words: '20% off for 2 months', periods: ['MONTHLY'], planCodes: ['books'] };
const deal = { plan, quantity: 3, period: 'MONTHLY', total: 72000, listAmount: 90000, discount: 18000, tax: { amount: 0 }, offer };
const quote = { id: 'q1', deal, createdAt: '2026-12-19', validThrough: '2027-01-01', version: 1, renewal: 90000 };
const data = { request: { id: 'd1', company: 'Asha Books' }, account: { id: 'a1', name: 'Asha Books' }, quote };
const click = name => fireEvent.click(screen.getByRole('button', { name }));

it('prefills the previous quote and saves a new revision only after reviewing published prices and choosing an end date', async () => {
  const go = vi.fn();
  vi.spyOn(api, 'opsDemoPricing').mockResolvedValue({ version: 2, plans: [plan], samples: [plan], offers: [offer] });
  vi.spyOn(api, 'opsDemoRequest').mockResolvedValue(data);
  vi.spyOn(api, 'opsDemoQuote').mockResolvedValue({ deal, renewal: 90000 });
  const save = vi.spyOn(api, 'opsSaveDemoQuote').mockResolvedValue({ quoteId: 'q2' });
  render(<DemoPricing initial={{ request: 'd1' }} role="SALES" go={go} />);
  expect(await screen.findByText('₹720')).toBeInTheDocument();
  expect(screen.getByLabelText('Offer')).toHaveValue(offer.code);
  expect(screen.getByRole('button', { name: 'Replace quote' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Valid through (India)'), { target: { value: '2027-02-28' } });
  expect(screen.getByRole('button', { name: 'Replace quote' })).toBeDisabled();
  const confirm = () => screen.getByLabelText(/I confirmed the price/);
  fireEvent.click(confirm());
  fireEvent.change(screen.getByLabelText('Valid through (India)'), { target: { value: '2027-03-01' } });
  expect(confirm()).not.toBeChecked();
  fireEvent.change(screen.getByLabelText('Valid through (India)'), { target: { value: '2027-02-28' } });
  fireEvent.click(confirm());
  click('Replace quote');
  await waitFor(() => expect(go).toHaveBeenCalledWith('demos', {}, 'd1'));
  expect(save).toHaveBeenCalledWith('d1', { version: 2, sample: false, ref: 'books', period: 'MONTHLY', quantity: 3, offerCode: 'START20', previousId: 'q1', reviewed: deal, reviewedRenewal: 90000, validThrough: '2027-02-28' });
  click('Sample prices');
  expect(screen.queryByText('Replace quote')).toBeNull();
});

it('shows the difference and withholds confirmation after a failed price check or new terms', async () => {
  vi.spyOn(api, 'opsDealQuote').mockRejectedValueOnce(new Error('Offline')).mockResolvedValue({ matches: false, deal: { ...deal, discount: 0, offer: null, total: 90000 } });
  render(<SavedQuote data={data} billing />);
  click('Review subscription');
  fireEvent.click(await screen.findByText('Try again'));
  expect(await screen.findByText('Was ₹720. Now ₹900.')).toBeInTheDocument();
  expect(screen.queryByLabelText('Why')).toBeNull();
});

it('keeps pending, converted and expired quotes out of the sale flow and limits conversion to Billing', () => {
  const view = render(<SavedQuote data={data} billing={false} />);
  expect(screen.getByText(/Ask Billing/)).toBeInTheDocument();
  for (const [change, message] of [[{ expired: true }, /Quote expired/], [{ pending: true, approvalId: 'decision-1' }, /Another decision/], [{ convertedAt: quote.createdAt }, /Subscription started/]]) {
    view.rerender(<SavedQuote data={{ ...data, quote: { ...quote, ...change } }} billing />);
    expect(screen.getByText(message)).toBeInTheDocument();
    if (change.pending) expect(screen.getByRole('link', { name: 'Check approvals' })).toHaveAttribute('href', '#/approvals/decision-1');
    expect(screen.queryByText('Review subscription')).toBeNull();
  }
});

it('requires confirmation of the reviewed trial and sends an exception to a different approver', async () => {
  const reload = vi.fn();
  vi.spyOn(api, 'opsDealQuote').mockResolvedValue({ matches: true, needsApproval: true, current: { status: 'trialing', items: [{ appCode: 'people' }], updatedAt: 'seen' } });
  const submit = vi.spyOn(api, 'opsSetDeal').mockResolvedValue({ needsApproval: true });
  render(<SavedQuote data={data} billing reload={reload} />);
  click('Review subscription');
  expect(await screen.findByText(/Access ends for/)).toHaveTextContent('People');
  expect(screen.getByRole('button', { name: 'Request approval' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Why'), { target: { value: 'Client agreed' } });
  click('Request approval');
  expect(await screen.findByText(/Sent for approval/)).toBeInTheDocument();
  expect(submit).toHaveBeenCalledWith('a1', expect.objectContaining({ quoteId: 'q1', reviewedSubscription: 'seen', reviewedApproval: true, reason: 'Client agreed' }));
  expect(reload).toHaveBeenCalledOnce();
});

it('compares an expired quote without opening a sale and shows why the offer was removed', async () => {
  const submit = vi.spyOn(api, 'opsSetDeal');
  vi.spyOn(api, 'opsDealQuote').mockResolvedValue({
    matches: false, unavailable: 'START20 has ended.', quoteExpired: true, renewal: null,
    deal: { ...deal, total: 90000, offer: null, discount: 0 },
  });
  render(<SavedQuote data={{ ...data, quote: { ...quote, expired: true } }} billing />);
  click('Compare current price');
  expect(await screen.findByText('START20 has ended.')).toBeInTheDocument();
  expect(screen.getByText('Was ₹720. Now ₹900.')).toBeInTheDocument();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(submit).not.toHaveBeenCalled();
});

it.each([
  [{ ...plan, ref: 'different' }, 'Plan', 'Choose a replacement plan'],
  [{ ...plan, monthly: null }, 'Billing period', 'Choose a new billing period'],
])('requires a choice when the old plan or period disappears', async (replacement, label, prompt) => {
  vi.spyOn(api, 'opsDemoPricing').mockResolvedValue({ version: 2, plans: [replacement], samples: [plan], offers: [] });
  vi.spyOn(api, 'opsDemoRequest').mockResolvedValue(data);
  const price = vi.spyOn(api, 'opsDemoQuote').mockResolvedValue({ deal: { ...deal, offer: null, discount: 0, total: 90000 } });
  render(<DemoPricing initial={{ request: 'd1' }} role="SALES" go={vi.fn()} />);
  expect(await screen.findByText(prompt)).toBeInTheDocument();
  expect(screen.getByLabelText(label)).toHaveValue('');
  expect(price).not.toHaveBeenCalled();
  expect(screen.queryByText('Replace quote')).toBeNull();
  fireEvent.change(screen.getByLabelText(label), { target: { value: label === 'Plan' ? replacement.ref : 'YEARLY' } });
  expect(await screen.findByText('Was ₹720. Now ₹900.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Replace quote' })).toBeDisabled();
});

it.each([false, true])('checks an interrupted save without replaying it (replacement %s)', async replacement => {
  const go = vi.fn();
  const lead = { ...data, quote: replacement ? quote : null };
  vi.spyOn(api, 'opsDemoPricing').mockResolvedValue({ version: 2, plans: [plan], samples: [], offers: [offer] });
  vi.spyOn(api, 'opsDemoQuote').mockResolvedValue({ deal, renewal: 90000 });
  const read = vi.spyOn(api, 'opsDemoRequest').mockResolvedValueOnce(lead)
    .mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(lead)
    .mockResolvedValue({ ...data, quote: { ...quote, id: 'q2', deal: { ...deal, total: 88000 } } });
  const save = vi.spyOn(api, 'opsSaveDemoQuote').mockRejectedValue({ status: replacement ? 409 : 503 });
  render(<DemoPricing initial={{ request: 'd1' }} role="SALES" go={go} />);
  await screen.findByText('₹720');
  fireEvent.change(screen.getByLabelText('Valid through (India)'), { target: { value: '2027-02-28' } });
  if (replacement) fireEvent.click(screen.getByLabelText(/I confirmed the price/));
  const action = replacement ? 'Replace quote' : 'Save quote';
  click(action);
  expect(await screen.findByText('Check saved quote')).toHaveFocus();
  expect(screen.queryByText(action)).toBeNull();
  expect(screen.getByLabelText('Valid through (India)')).toBeDisabled();
  click('Check saved quote');
  expect(await screen.findByText(/could not read the latest status/)).toBeVisible();
  click('Check saved quote');
  expect(await screen.findByText(replacement ? /same quote is on file/ : /No quote is visible/)).toBeVisible();
  click('Check saved quote');
  expect(await screen.findByText('Was ₹720. Now ₹880.')).toBeVisible();
  expect(screen.getByText(/The end date differs/)).toBeVisible();
  expect(read).toHaveBeenCalledTimes(4);
  expect(save).toHaveBeenCalledOnce();
  expect(go).not.toHaveBeenCalled();
  click('Open demo request');
  expect(go).toHaveBeenCalledWith('demos', {}, 'd1');
});

it.each([
  [true, { ...data, quote: { ...quote, pending: true } }, /A decision is pending/],
  [false, { ...data, quote: { ...quote, convertedAt: quote.createdAt } }, /Subscription started on/],
  [false, { ...data, account: { id: 'other' } }, /could not verify the company/],
  [false, data, /no start date or pending decision/],
])('checks the account after an uncertain subscription change (approval %s, %s)', async (approval, response, message) => {
  vi.spyOn(api, 'opsDealQuote').mockResolvedValue({ matches: true, needsApproval: approval, current: { status: 'trialing', items: [], updatedAt: 'seen' } });
  const submit = vi.spyOn(api, 'opsSetDeal').mockRejectedValue(new Error('offline'));
  const read = vi.spyOn(api, 'opsDemoRequest').mockResolvedValue(response);
  render(<SavedQuote data={data} billing reload={vi.fn()} />);
  click('Review subscription');
  fireEvent.change(await screen.findByLabelText('Why'), { target: { value: 'Client agreed' } });
  click(approval ? 'Request approval' : 'Start paid subscription');
  fireEvent.click(await screen.findByText('Check subscription status'));
  expect(await screen.findByText(message)).toBeVisible();
  if (approval) expect(screen.getByRole('link', { name: 'Check approvals' })).toHaveAttribute('href', '#/approvals');
  expect(read).toHaveBeenCalledWith('d1');
  expect(submit).toHaveBeenCalledOnce();
  expect(screen.queryByText('Review subscription')).toBeNull();
  expect(screen.queryByLabelText('Why')).toBeNull();
});
