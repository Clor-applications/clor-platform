import { useLayoutEffect } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import * as api from './api';
import { DemoPricing } from './DemoPricing';
import { QuoteCheck, SavedQuote } from './SavedQuote';

afterEach(() => vi.restoreAllMocks());

const plan = { name: 'Books Starter', ref: 'books', unit: 'USER', apps: ['accounting'], includedUnits: 1, monthly: {}, yearly: {} };
const offer = { code: 'START20', words: '20% off for 2 months', periods: ['MONTHLY'], planCodes: ['books'] };
const deal = { plan, quantity: 3, period: 'MONTHLY', total: 72000, periodAmount: 72000, listAmount: 90000, discount: 18000, tax: { amount: 0 }, offer };
const quote = { id: 'q1', deal, createdAt: '2026-12-19', validThrough: '2027-01-01', version: 1, renewal: 90000 };
const data = { request: { id: 'd1', company: 'Asha Books', users: 3 }, account: { id: 'a1', name: 'Asha Books' }, quote };
const click = name => fireEvent.click(screen.getByRole('button', { name }));

it('prefills the previous quote and saves a new revision only after reviewing published prices and choosing an end date', async () => {
  const go = vi.fn();
  vi.spyOn(api, 'opsDemoPricing').mockResolvedValue({ version: 2, plans: [plan], samples: [plan], offers: [offer] });
  vi.spyOn(api, 'opsDemoRequest').mockResolvedValue(data);
  vi.spyOn(api, 'opsDemoQuote').mockResolvedValue({ deal, renewal: 90000, sample: false, version: 2, needsApproval: false });
  const save = vi.spyOn(api, 'opsSaveDemoQuote').mockResolvedValue({ quoteId: 'q2' });
  render(<DemoPricing initial={{ request: 'd1' }} role="SALES" go={go} />);
  expect(await screen.findByText('₹720', { selector: 'strong' })).toBeInTheDocument();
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
  const price = vi.spyOn(api, 'opsDemoQuote').mockImplementation(async input => ({
    version: 2, sample: false, renewal: null, needsApproval: false,
    deal: { ...deal, plan: replacement, period: input.period, offer: null, discount: 0, periodAmount: 90000, total: 90000 },
  }));
  render(<DemoPricing initial={{ request: 'd1' }} role="SALES" go={vi.fn()} />);
  expect(await screen.findByText(prompt)).toBeInTheDocument();
  expect(screen.getByLabelText(label)).toHaveValue('');
  expect(price).not.toHaveBeenCalled();
  expect(screen.queryByText('Replace quote')).toBeNull();
  fireEvent.change(screen.getByLabelText(label), { target: { value: label === 'Plan' ? replacement.ref : 'YEARLY' } });
  expect(await screen.findByText('Was ₹720. Now ₹900.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Replace quote' })).toBeDisabled();
});

it.each([
  ['Check saved quote', deal],
  ['Check subscription status', null],
])('focuses the recovery action before the first paint for %s', (label, estimate) => {
  let initialFocus;
  function Recovery() {
    useLayoutEffect(() => { initialFocus = document.activeElement; }, []);
    return <QuoteCheck data={data} estimate={estimate} />;
  }
  render(<Recovery />);
  expect(initialFocus).toBe(screen.getByRole('button', { name: label }));
});

it.each([false, true])('checks an interrupted save without replaying it (replacement %s)', async replacement => {
  const go = vi.fn();
  const lead = { ...data, quote: replacement ? quote : null };
  vi.spyOn(api, 'opsDemoPricing').mockResolvedValue({ version: 2, plans: [plan], samples: [], offers: [offer] });
  vi.spyOn(api, 'opsDemoQuote').mockResolvedValue({ deal, renewal: 90000, sample: false, version: 2, needsApproval: false });
  const read = vi.spyOn(api, 'opsDemoRequest').mockResolvedValueOnce(lead)
    .mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(lead)
    .mockResolvedValue({ ...data, quote: { ...quote, id: 'q2', deal: { ...deal, total: 88000 } } });
  const save = vi.spyOn(api, 'opsSaveDemoQuote').mockRejectedValue({ status: replacement ? 409 : 503 });
  render(<DemoPricing initial={{ request: 'd1', offer: 'START20' }} role="SALES" go={go} />);
  await screen.findByText('₹720', { selector: 'strong' });
  fireEvent.change(screen.getByLabelText('Valid through (India)'), { target: { value: '2027-02-28' } });
  if (replacement) fireEvent.click(screen.getByLabelText(/I confirmed the price/));
  const action = replacement ? 'Replace quote' : 'Save quote';
  click(action);
  expect(await screen.findByText('Check saved quote')).toHaveFocus();
  expect(screen.queryByText(action)).toBeNull();
  expect(screen.getByRole('button', { name: 'Refresh prices' })).toBeDisabled();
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

const people = { ...plan, name: 'People Starter', ref: 'people', apps: ['people'], unit: 'EMPLOYEE', includedUnits: 10 };
const time = { ...people, name: 'Attendance', ref: 'attendance', apps: ['attendance'] };
const bundle = { ...plan, name: 'Team plan', ref: 'team', apps: ['people', 'accounting'] };

function openPricing(apps, plans, extra = {}, users = 7) {
  const request = { id: 'd1', company: 'Practice company', users, apps };
  vi.spyOn(api, 'opsDemoRequest').mockResolvedValue({ request });
  vi.spyOn(api, 'opsDemoPricing').mockResolvedValue({ version: 2, plans, samples: [plan, people], offers: [offer] });
  const price = vi.spyOn(api, 'opsDemoQuote').mockImplementation(async input => ({
    sample: input.sample, version: input.version, needsApproval: false, renewal: input.offerCode ? 90000 : null,
    deal: { ...deal, offer: input.offerCode ? offer : null, plan: plans.find(p => p.ref === input.ref) || plan,
      period: input.period, quantity: input.quantity },
  }));
  const save = vi.spyOn(api, 'opsSaveDemoQuote').mockResolvedValue({ quoteId: 'q1' });
  render(<DemoPricing initial={{ request: 'd1', ...extra }} role="SALES" go={vi.fn()} />);
  return { price, save };
}

const select = (name, value) => fireEvent.change(screen.getByLabelText(name), { target: { value } });

it('uses all requested apps and the current sign-in count even when a pricing link is outdated', async () => {
  const { price } = openPricing(['accounting', 'people', 'attendance'], [plan, people, bundle], { app: 'accounting', users: '1' });
  expect(await screen.findByLabelText('Plan')).toHaveValue('team');
  expect(screen.getByLabelText('Users')).toHaveValue('7');
  await waitFor(() => expect(price).toHaveBeenCalledWith(expect.objectContaining({ ref: 'team', quantity: 7 })));
  expect(price).toHaveBeenCalledOnce();
});

it('requires a plan choice for partial coverage and separates employee counts from users', async () => {
  const { price, save } = openPricing(['accounting', 'people'], [plan, people]);
  expect(await screen.findByLabelText('Plan')).toHaveValue('');
  expect(screen.getByText(/No single published plan/)).toBeVisible();
  expect(screen.getByRole('button', { name: 'Save quote' })).toBeDisabled();
  select('Plan', 'people');
  expect(screen.getByText(/Missing from this plan/)).toHaveTextContent('Books');
  expect(screen.getByLabelText('Employees')).toHaveValue('');
  expect(price).not.toHaveBeenCalled();
  select('Employees', '28');
  await waitFor(() => expect(price).toHaveBeenCalledWith(expect.objectContaining({ ref: 'people', quantity: 28 })));
  select('Plan', 'books');
  expect(screen.getByLabelText('Users')).toHaveValue('7');
  select('Users', '6');
  expect(screen.getByText(/asked for 7 sign-ins/)).toBeVisible();
  select('Plan', 'people');
  expect(screen.getByLabelText('Employees')).toHaveValue('28');
  expect(save).not.toHaveBeenCalled();
});

it('keeps practice pricing separate when returning to a live request', async () => {
  const { price } = openPricing(['accounting'], [plan, people]);
  await screen.findByLabelText('Plan');
  select('Users', '9');
  select('Offer', offer.code);
  click('Sample prices');
  select('Users', '25');
  expect(screen.queryByText('Save quote')).toBeNull();
  click('Published prices');
  expect(screen.getByLabelText('Users')).toHaveValue('9');
  expect(screen.getByLabelText('Offer')).toHaveValue(offer.code);
  await waitFor(() => expect(price).toHaveBeenLastCalledWith(expect.objectContaining({ ref: 'books', quantity: 9, offerCode: offer.code, sample: false })));
});

it('prefers a standalone Attendance plan and never lists retained Attendance as lost', async () => {
  const { unmount } = render(<SavedQuote billing data={{ ...data, quote: { ...quote, deal: { ...deal, plan: time } } }} />);
  vi.spyOn(api, 'opsDealQuote').mockResolvedValue({ matches: true, needsApproval: false, current: { status: 'trialing', items: [{ appCode: 'people' }, { appCode: 'attendance' }], updatedAt: 'seen' } });
  click('Review subscription');
  expect(await screen.findByText(/Access ends for/)).toHaveTextContent(/^Access ends for People\.$/);
  unmount();
  openPricing(['attendance'], [people, time]);
  expect(await screen.findByLabelText('Plan')).toHaveValue('attendance');
});

it('does not quote a different company if the requested record cannot be confirmed', async () => {
  vi.spyOn(api, 'opsDemoRequest').mockResolvedValue(data);
  vi.spyOn(api, 'opsDemoPricing').mockResolvedValue({ version: 2, plans: [plan], samples: [], offers: [] });
  const price = vi.spyOn(api, 'opsDemoQuote');
  render(<DemoPricing initial={{ request: 'other' }} role="SALES" go={vi.fn()} />);
  expect(await screen.findByText(/could not confirm this demo request/)).toBeVisible();
  expect(screen.queryByText(data.request.company)).toBeNull();
  expect(price).not.toHaveBeenCalled();
});

it('asks for the missing sign-in count before pricing a real request', async () => {
  const { price } = openPricing(['accounting'], [plan], { users: '1' }, null);
  expect(await screen.findByText('Enter how many people will sign in.')).toBeVisible();
  expect(screen.getByLabelText('Users')).toHaveValue('');
  expect(screen.getByRole('button', { name: 'Save quote' })).toBeDisabled();
  expect(price).not.toHaveBeenCalled();
  select('Users', '11');
  await waitFor(() => expect(price).toHaveBeenCalledWith(expect.objectContaining({ quantity: 11 })));
});

it('keeps the original request in the final billing decision alongside the actual paid terms', async () => {
  const request = { ...data.request, apps: ['accounting', 'people'], users: 7, companySize: '21-50' };
  vi.spyOn(api, 'opsDealQuote').mockResolvedValue({ matches: true, needsApproval: false,
    current: { status: 'trialing', items: [{ appCode: 'accounting' }, { appCode: 'people' }], updatedAt: 'seen' } });
  render(<SavedQuote billing data={{ ...data, request }} />);
  click('Review subscription');
  const review = within(await screen.findByRole('dialog'));
  expect(review.getByText('Client request').parentElement).toHaveTextContent('Books, People · 7 sign-ins · 21–50 employees');
  expect(review.getByText(/Books Starter/)).toHaveTextContent('3 users');
  expect(review.getByText(/Access ends for/)).toHaveTextContent('People, Attendance');
  expect(review.getByRole('button', { name: 'Start paid subscription' })).toBeDisabled();
});

const decision = { id: 'a-17', status: 'PENDING', requestedAt: '2026-12-21T18:45:00Z', expiresAt: '2026-12-23T18:45:00Z', decidedAt: null };

it('separates the quote decision from an unrelated account change and links each to its own review', () => {
  const previous = { ...decision, status: 'REJECTED', decidedAt: '2026-12-22T06:45:00Z' };
  render(<SavedQuote data={{ ...data, quote: { ...quote, pending: true, approvalId: 'other', otherPending: true, decision: previous } }} billing />);
  expect(screen.getByText(/This quote was turned down/)).toBeVisible();
  expect(screen.getByText(/A different plan change is waiting/)).toBeVisible();
  expect(screen.getByRole('link', { name: 'View quote decision' })).toHaveAttribute('href', '#/approvals/a-17');
  expect(screen.getByRole('link', { name: 'Check other change' })).toHaveAttribute('href', '#/approvals/other');
  expect(screen.queryByText('Review subscription')).toBeNull();
});

it.each([
  ['CANCELLED', /request was withdrawn/], ['EXPIRED', /approval request expired/], ['FAILED', /change was not applied/],
])('explains %s separately from the quote end date', (status, words) => {
  render(<SavedQuote data={{ ...data, quote: { ...quote, decision: { ...decision, status } } }} billing={false} />);
  expect(screen.getByText(words)).toBeVisible();
  expect(screen.getByRole('link', { name: 'View quote decision' })).toHaveAttribute('href', '#/approvals/a-17');
  expect(screen.queryByText(/Quote expired/)).toBeNull();
});

it('reads a fast rejection after a lost reply without creating a second request', async () => {
  vi.spyOn(api, 'opsDealQuote').mockResolvedValue({ matches: true, needsApproval: true, current: { status: 'trialing', items: [], updatedAt: 'seen' } });
  const submit = vi.spyOn(api, 'opsSetDeal').mockRejectedValue(new Error('offline'));
  const read = vi.spyOn(api, 'opsDemoRequest')
    .mockResolvedValueOnce({ ...data, quote: { ...quote, decision, pending: true, approvalId: decision.id } })
    .mockResolvedValueOnce({ ...data, quote: { ...quote, decision: { ...decision, status: 'REJECTED', decidedAt: '2026-12-22T06:45:00Z' } } });
  render(<SavedQuote data={data} billing />);
  click('Review subscription');
  fireEvent.change(await screen.findByLabelText('Why'), { target: { value: 'Client agreed' } });
  click('Request approval');
  fireEvent.click(await screen.findByText('Check subscription status'));
  expect(await screen.findByText(/This quote is waiting for approval/)).toBeVisible();
  expect(screen.getByText(/24 Dec 2026/)).toHaveTextContent('IST');
  click('Check subscription status');
  expect(await screen.findByText(/This quote was turned down/)).toBeVisible();
  expect(screen.queryByText(/no start date or pending decision/)).toBeNull();
  expect(screen.queryByText('Request approval')).toBeNull();
  expect(read).toHaveBeenCalledTimes(2);
  expect(submit).toHaveBeenCalledOnce();
});
