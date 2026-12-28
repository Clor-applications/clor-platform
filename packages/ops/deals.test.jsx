import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  opsOffers: vi.fn(),
  opsOfferSave: vi.fn(),
  opsOfferStep: vi.fn(),
  opsCustomPlans: vi.fn(),
  opsCustomPlanSave: vi.fn(),
  opsCustomPlanArchive: vi.fn(),
  opsAccounts: vi.fn(),
  opsDealOptions: vi.fn(),
  opsDealQuote: vi.fn(),
  opsDealCheck: vi.fn(),
  needsQuoteCheck: vi.fn(),
  opsSetDeal: vi.fn(),
  opsSubscriptions: vi.fn(),
  opsFollowUps: vi.fn(),
}));
vi.mock('./api', () => Object.fromEntries(Object.keys(api).map((k) => [k, (...a) => api[k](...a)])));
vi.mock('@ui/components/ui/notify', () => ({ notify: { success: vi.fn(), error: vi.fn() } }));

import { Offers } from './Offers';
import { CustomPlans } from './CustomPlans';
import { DealDrawer, Subscriptions } from './Deals';

const why = () => screen.getByLabelText(/^Why/);
const last = (name) => {
  const b = screen.getAllByRole('button', { name });
  return b[b.length - 1];
};

beforeEach(() => Object.values(api).forEach((f) => f.mockReset()));

describe('operator console: offers', () => {
  const checkedAt = '2026-12-28T09:30:00.000Z';
  const offer = { id: '1', code: 'WINTER', name: 'Winter sale', kind: 'PERCENT', value: 15, periods: [], planCodes: [], status: 'active',
    redemptions: 9, maxRedemptions: 10, updatedAt: checkedAt, endsAt: '2026-12-28T23:59:59.999Z' };
  const page = { offers: [offer], checkedAt, total: 26, page: 0, pageSize: 25, counts: { active: 26, paused: 1, scheduled: 0, archived: 0, ended: 2, 'used-up': 3 }, plans: [] };

  it('checks remaining places and India cutoff, uses full totals and removes stale actions on a failed page', async () => {
    api.opsOffers.mockResolvedValueOnce(page).mockRejectedValueOnce(new Error('Offline'))
      .mockResolvedValueOnce({ ...page, page: 1, offers: [{ ...offer, code: 'OLDER' }] });
    render(<Offers role="SALES" quote={vi.fn()} />);
    expect(await screen.findByText('In force (26)')).toBeVisible();
    expect(screen.getByText('Over (5)')).toBeVisible();
    expect(screen.getByText(/1 place left/)).toHaveTextContent(/29 Dec 2026.*5:30 am IST/i);
    fireEvent.click(screen.getByText('Next'));
    expect(screen.queryByText('Preview price')).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: /try again/i }));
    expect(await screen.findByLabelText('Preview price with OLDER')).toBeVisible();
    expect(api.opsOffers).toHaveBeenLastCalledWith({ tab: 'active', page: 1, q: '' });
    expect(screen.getByText('Page 2 of 2')).toBeVisible();
  });

  it('checks the reviewed version on a pause and refreshes before allowing the next decision', async () => {
    api.opsOffers.mockResolvedValueOnce(page).mockResolvedValueOnce({ ...page, offers: [{ ...offer, value: 25 }] });
    api.opsOfferStep.mockRejectedValueOnce(new Error('This offer changed while you were reviewing it.'));
    render(<Offers role="BILLING" />);
    fireEvent.click(await screen.findByLabelText('Pause WINTER'));
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    await waitFor(() => expect(api.opsOfferStep).toHaveBeenCalledWith('1', 'pause', '', checkedAt));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: 'Refresh offers' }));
    expect(await screen.findByText(/25% off/)).toBeVisible();
  });

  it('makes an offer: code in capitals, rupees sent as paise', async () => {
    api.opsOffers.mockResolvedValue({ ...page, total: 0, offers: [], counts: { active: 0 }, plans: [{ code: 'books-growth', name: 'Books Growth' }] });
    api.opsOfferSave.mockResolvedValue({ offer: { code: 'FLAT500' } });
    render(<Offers role="BILLING" />);
    fireEvent.click(await screen.findByRole('button', { name: 'New offer' }));
    fireEvent.change(screen.getByLabelText('Code'), { target: { value: 'flat500' } });
    expect(screen.getByLabelText('Code')).toHaveValue('FLAT500');
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Five hundred off' } });
    fireEvent.click(screen.getByRole('radio', { name: 'An amount' }));
    fireEvent.change(screen.getByLabelText('Rupees off each period'), { target: { value: '500' } });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Books Growth' }));
    fireEvent.change(screen.getByLabelText('Lasts how many billing periods'), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Make offer' }));
    await waitFor(() =>
      expect(api.opsOfferSave).toHaveBeenCalledWith(null, expect.objectContaining({ code: 'FLAT500', kind: 'AMOUNT', value: 50000, planCodes: ['books-growth'], durationPeriods: 3, maxRedemptions: null })),
    );
  });

  it('an offer customers have taken keeps its price; only the name, last day and limit change', async () => {
    const o = { updatedAt: checkedAt, id: 'o1', code: 'DIWALI25', name: 'Diwali', kind: 'PERCENT', value: 25, planCodes: [], periods: [], durationPeriods: 3, startsAt: '2026-11-01T00:00:00Z', endsAt: null, maxRedemptions: 10, redemptions: 4, status: 'active' };
    api.opsOffers.mockResolvedValue({ ...page, offers: [o], counts: { active: 1 }, total: 1 });
    api.opsOfferSave.mockResolvedValue({ offer: o });
    render(<Offers role="BILLING" />);
    const row = within(await screen.findByRole('list', { name: 'Offers' })).getAllByRole('listitem')[0];
    expect(row).toHaveTextContent('25% off for the first 3 billing periods, on every plan.');
    expect(row).toHaveTextContent('4 of 10 taken');
    fireEvent.click(within(row).getByRole('button', { name: 'Change DIWALI25' }));
    expect(screen.getByText(/4 customers have taken this offer/)).toBeInTheDocument();
    expect(screen.getByLabelText('Code')).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Diwali 2026' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save offer' }));
    await waitFor(() => expect(api.opsOfferSave).toHaveBeenCalledWith('o1', { reviewedAt: checkedAt, name: 'Diwali 2026', description: null, endsOn: null, maxRedemptions: 10 }));
  });

  it('keeps scheduled offers out of active totals and previews only an active code', async () => {
    const active = { id: 'one', code: 'NOW', name: 'Summer', kind: 'PERCENT', value: 20, status: 'active', periods: [], planCodes: [], redemptions: 0 };
    const future = { ...active, id: 'two', code: 'LATER', name: 'Winter', status: 'scheduled', startsAt: '2028-12-10', endsAt: '2028-12-31T23:59:59.999Z' };
    api.opsOffers.mockImplementation(async ({ tab, q }) => ({
      ...page, total: q ? 0 : 1, counts: { active: 1, scheduled: q ? 0 : 1 },
      offers: tab === 'active' ? [active] : q ? [] : [future],
    }));
    const quote = vi.fn();
    render(<Offers role="SALES" quote={quote} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Preview price with NOW' }));
    expect(quote).toHaveBeenCalledWith('NOW');
    expect(screen.getByText('In force (1)')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Scheduled (1)'));
    expect(await screen.findByText(/last day 31 Dec 2028/)).toBeInTheDocument();
    expect(screen.queryByText('Preview price')).toBeNull();
    fireEvent.change(screen.getByLabelText('Search offers'), { target: { value: 'summer' } });
    expect(await screen.findByText(/No offers match/)).toBeVisible();
    expect(screen.getByText('In force (1)')).toBeVisible();
    fireEvent.click(screen.getByText('Clear search'));
    expect(await screen.findByText(/LATER/)).toBeInTheDocument();
  });

  it('blocks reversed offer dates before submitting', async () => {
    api.opsOffers.mockResolvedValue({ ...page, total: 0, offers: [], counts: { active: 0 } });
    render(<Offers role="BILLING" />);
    fireEvent.click(await screen.findByText('New offer'));
    fireEvent.change(screen.getByLabelText('First day'), { target: { value: '2028-12-20' } });
    fireEvent.change(screen.getByLabelText('Last day'), { target: { value: '2028-12-19' } });
    fireEvent.click(screen.getByText('Make offer'));
    expect(screen.getByLabelText('Last day')).toHaveAttribute('aria-invalid', 'true');
    expect(api.opsOfferSave).not.toHaveBeenCalled();
  });

  it('read-only staff see offers but cannot make or change them', async () => {
    api.opsOffers.mockResolvedValue({ ...page, total: 0, offers: [], counts: { active: 0 }, plans: [] });
    render(<Offers role="READ_ONLY" />);
    expect(await screen.findByText('No offers in force.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New offer' })).toBeNull();
  });
});

describe('operator console: custom plans', () => {
  it('makes a plan with monthly prices in rupees, sent as paise', async () => {
    api.opsCustomPlans.mockResolvedValue({ plans: [], apps: [{ code: 'people', name: 'People' }, { code: 'payroll', name: 'Payroll' }] });
    api.opsCustomPlanSave.mockResolvedValue({ plan: { name: 'Meridian special' } });
    render(<CustomPlans role="BILLING" />);
    fireEvent.click(await screen.findByRole('button', { name: 'New custom plan' }));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Meridian special' } });
    fireEvent.click(screen.getByRole('checkbox', { name: 'People' }));
    fireEvent.change(screen.getByLabelText('Included in the price'), { target: { value: '25' } });
    fireEvent.change(screen.getByLabelText('Monthly price, ₹'), { target: { value: '2,500' } });
    fireEvent.change(screen.getByLabelText('Each user more a month, ₹'), { target: { value: '80.50' } });
    fireEvent.click(screen.getByRole('button', { name: 'Make plan' }));
    await waitFor(() =>
      expect(api.opsCustomPlanSave).toHaveBeenCalledWith(null, expect.objectContaining({ accountId: null, apps: ['people'], unit: 'USER', includedUnits: 25, monthlyPrice: 250000, monthlyExtra: 8050, yearlyPrice: null })),
    );
  });
});

describe('operator console: a subscription deal', () => {
  const plans = [
    { source: 'book', ref: 'books-growth', name: 'Books Growth', apps: ['accounting'], appNames: ['Books'], unit: 'USER', includedUnits: 1, monthly: { basePrice: 60000, extraUnitPrice: 60000 }, yearly: null, forThisCustomer: false },
    { source: 'custom', ref: 'cp1', name: 'Meridian special', apps: ['people'], appNames: ['People'], unit: 'EMPLOYEE', includedUnits: 25, monthly: { basePrice: 250000, extraUnitPrice: 8000 }, yearly: { basePrice: 2500000, extraUnitPrice: 80000 }, forThisCustomer: true },
  ];
  const deal = { plan: { name: 'Meridian special' }, period: 'MONTHLY', quantity: 30, listAmount: 290000, discount: 29000, periodAmount: 261000, tax: { charged: false, amount: 0 }, total: 261000, offer: { code: 'TEN', words: '10% off for 3 months' } };

  const preview = { current: null, renewal: null, needsApproval: false };

  it('checks an interrupted save without repeating it and keeps the date and customer fixed', async () => {
    api.opsDealOptions.mockResolvedValue({ plans, offers: [], current: null });
    api.opsDealQuote.mockResolvedValue({ ...preview, deal, renewal: 290000, current: { updatedAt: 'seen', apps: ['accounting'] } });
    api.needsQuoteCheck.mockReturnValue(true);
    api.opsSetDeal.mockRejectedValue(new Error('offline'));
    api.opsDealCheck.mockRejectedValueOnce(new Error('offline')).mockResolvedValue({
      plan: { status: 'active', planName: 'Meridian special', periodAmount: 261000 }, pending: { id: 'other' },
      invoices: [{ id: 'inv1', status: 'DRAFT', total: 261000 }],
    });
    render(<DealDrawer open account={{ id: 'acc', name: 'Meridian' }} onClose={() => {}} />);
    expect(await screen.findByText('After the offer')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Start date'), { target: { value: '2026-12-15' } });
    fireEvent.change(why(), { target: { value: 'Signed order' } });
    fireEvent.click(last('Set subscription'));
    fireEvent.click(await screen.findByRole('button', { name: 'Check current subscription' }));
    expect(screen.queryByRole('button', { name: 'Set subscription' })).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'Check again' }));
    expect(await screen.findByRole('link', { name: /Draft/ })).toHaveAttribute('href', '#/invoices/inv1');
    expect(screen.getByRole('link', { name: /waiting request/ })).toHaveAttribute('href', '#/approvals/other');
    expect(api.opsDealCheck).toHaveBeenLastCalledWith('acc', '2026-12-15');
    expect(api.opsSetDeal).toHaveBeenCalledTimes(1);
    expect(api.opsSetDeal).toHaveBeenCalledWith('acc', expect.objectContaining({ review: {
      accountId: 'acc', deal, needsApproval: false, subscriptionUpdatedAt: 'seen', renewal: 290000,
    } }));
  });

  it('shows the next price and skips the draft for a fully covered period', async () => {
    api.opsDealOptions.mockResolvedValue({ plans, offers: [], current: null });
    api.opsDealQuote.mockResolvedValue({ ...preview, deal: { ...deal, total: 0 }, renewal: 290000, needsApproval: true, limit: 20 });
    api.opsSetDeal.mockResolvedValue({ needsApproval: true });
    render(<DealDrawer open account={{ id: 'acc', name: 'Meridian' }} onClose={() => {}} onDone={vi.fn()} />);
    expect(await screen.findByText(/No first invoice/)).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).toBeNull();
    fireEvent.change(why(), { target: { value: 'Offer approved' } });
    fireEvent.click(last('Ask for approval'));
    await waitFor(() => expect(api.opsSetDeal).toHaveBeenCalledWith('acc', expect.objectContaining({ draftInvoice: false })));
  });

  it('keeps the existing yearly seats and rejects malformed quantities and trials', async () => {
    api.opsDealOptions.mockResolvedValue({ plans, offers: [], current: { planSource: 'custom', planRef: 'cp1', interval: 'year', quantity: 54, apps: ['people'] } });
    api.opsDealQuote.mockResolvedValue({ ...preview, deal });
    render(<DealDrawer open account={{ id: 'acc', name: 'Meridian' }} onClose={() => {}} />);
    const quantity = await screen.findByLabelText('How many employees');
    await waitFor(() => expect(api.opsDealQuote).toHaveBeenCalledWith('acc', expect.objectContaining({ period: 'YEARLY', quantity: 54 })));
    fireEvent.change(quantity, { target: { value: '-25' } });
    expect(quantity).toHaveAttribute('aria-invalid', 'true');
    fireEvent.click(screen.getByLabelText(/Free trial first/));
    fireEvent.change(screen.getByLabelText('Trial days'), { target: { value: '366' } });
    expect(screen.getByLabelText('Trial days')).toHaveAttribute('aria-invalid', 'true');
    expect(api.opsSetDeal).not.toHaveBeenCalled();
  });

  it('starts on the plan made for them, prices it live with the offer, and sets it with a reason', async () => {
    api.opsDealOptions.mockResolvedValue({ plans, offers: [{ code: 'TEN', words: '10% off for 3 billing periods', planCodes: [], periods: [] }, { code: 'GROWTHONLY', words: '5% off', planCodes: ['books-growth'], periods: [] }], current: null });
    api.opsDealQuote.mockResolvedValue({ ...preview, deal });
    api.opsSetDeal.mockResolvedValue({ invoiceId: 'inv1' });
    const onDone = vi.fn();
    const openInvoice = vi.fn();
    render(<DealDrawer open account={{ id: 'acc', name: 'Meridian' }} onClose={() => {}} onDone={onDone} openInvoice={openInvoice} />);
    expect(await screen.findByRole('combobox', { name: 'Plan' })).toHaveValue('custom:cp1');
    /* An offer for another plan is not offered. */
    expect(screen.queryByRole('option', { name: /GROWTHONLY/ })).toBeNull();
    fireEvent.change(screen.getByLabelText('How many employees'), { target: { value: '30' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Offer' }), { target: { value: 'TEN' } });
    await waitFor(() => expect(api.opsDealQuote).toHaveBeenLastCalledWith('acc', { source: 'custom', ref: 'cp1', period: 'MONTHLY', quantity: 30, offerCode: 'TEN' }));
    expect(screen.getByText('−₹290 (10% off for 3 months)')).toBeInTheDocument();
    expect(screen.getAllByText('₹2,610 a month').length).toBeGreaterThan(0);
    fireEvent.change(why(), { target: { value: 'Signed the order form' } });
    fireEvent.click(last('Set subscription'));
    await waitFor(() =>
      expect(api.opsSetDeal).toHaveBeenCalledWith('acc', expect.objectContaining({ source: 'custom', ref: 'cp1', quantity: 30, offerCode: 'TEN', status: 'active', draftInvoice: true, reason: 'Signed the order form' })),
    );
    expect(onDone).toHaveBeenCalled();
    /* The drafted invoice opens, so nobody hunts for it in Invoices. */
    expect(openInvoice).toHaveBeenCalledWith('inv1');
  });

  it('hides the old price and holds Set subscription while a new quote is worked out', async () => {
    api.opsDealOptions.mockResolvedValue({ plans, offers: [], current: null });
    let answer;
    api.opsDealQuote.mockResolvedValueOnce({ ...preview, deal: { ...deal, offer: null } }).mockImplementation(() => new Promise((r) => (answer = r)));
    render(<DealDrawer open account={{ id: 'acc', name: 'Meridian' }} onClose={() => {}} onDone={() => {}} />);
    expect(await screen.findAllByText('₹2,610 a month')).not.toHaveLength(0);
    fireEvent.change(why(), { target: { value: 'Signed the order form' } });
    expect(last('Set subscription')).not.toBeDisabled();
    fireEvent.change(screen.getByLabelText('How many employees'), { target: { value: '40' } });
    expect(screen.queryByText('₹2,610 a month')).toBeNull();
    expect(screen.getByText(/Working out the price for these choices/)).toBeInTheDocument();
    expect(last('Set subscription')).toBeDisabled();
    await waitFor(() => expect(api.opsDealQuote).toHaveBeenCalledTimes(2));
    answer({ ...preview, deal: { ...deal, offer: null, total: 350000 } });
    expect(await screen.findByText('₹3,500 a month')).toBeInTheDocument();
    expect(last('Set subscription')).not.toBeDisabled();
  });

  it('says a big discount needs a second person, and sends it for approval', async () => {
    api.opsDealOptions.mockResolvedValue({ plans, offers: [{ code: 'TEN', words: '40% off', planCodes: [], periods: [] }], current: null });
    api.opsDealQuote.mockResolvedValue({ ...preview, deal, needsApproval: true, limit: 20 });
    api.opsSetDeal.mockResolvedValue({ needsApproval: true, approval: { id: 'ap1', status: 'PENDING' } });
    const onDone = vi.fn();
    render(<DealDrawer open account={{ id: 'acc', name: 'Meridian' }} onClose={() => {}} onDone={onDone} />);
    expect(await screen.findByText(/takes more than 20% off the list price, so a second person must approve it/)).toBeInTheDocument();
    fireEvent.change(why(), { target: { value: 'Matching a rival quote' } });
    fireEvent.click(last('Ask for approval'));
    await waitFor(() => expect(api.opsSetDeal).toHaveBeenCalledWith('acc', expect.objectContaining({ reason: 'Matching a rival quote' })));
    expect(onDone).toHaveBeenCalled();
  });
});

describe('operator console: subscriptions', () => {
  it('pages upcoming renewals and resets the page for a new search', async () => {
    api.opsSubscriptions.mockResolvedValue({ subscriptions: [], total: 51, pageSize: 50 });
    render(<Subscriptions initialStatus="renewing" />);
    fireEvent.click(await screen.findByText('Next'));
    await screen.findByText('Page 2 of 2');
    expect(api.opsSubscriptions).toHaveBeenLastCalledWith({ status: 'renewing', q: '', page: 1 });
    fireEvent.change(screen.getByLabelText('Search subscriptions'), { target: { value: 'Rao' } });
    await screen.findByText('Page 1 of 2');
    expect(api.opsSubscriptions).toHaveBeenLastCalledWith({ status: 'renewing', q: 'Rao', page: 0 });
  });

  it('sends staff to review unknown prices instead of presenting zero at risk', async () => {
    api.opsSubscriptions.mockResolvedValue({ subscriptions: [], summary: {
      activeCount: 1, activeNeedsPrice: 1, pastDue: 1, pastDueNeedsPrice: 1, pastDueAtRisk: 0, mrr: 0,
    } });
    const openInsights = vi.fn();
    render(<Subscriptions openInsights={openInsights} />);
    expect(await screen.findByLabelText('Figures')).not.toHaveTextContent('₹0 at risk');
    expect(screen.getByText(/2 plans need a regular price/)).toBeVisible();
    fireEvent.click(screen.getByText('Review prices in Insights'));
    expect(openInsights).toHaveBeenCalledTimes(1);
  });

  it('lists what each customer pays and the monthly total', async () => {
    api.opsSubscriptions.mockResolvedValue({
      monthly: 361000,
      summary: { mrr: 361000, activeCount: 2, pastDue: 1, pastDueAtRisk: 149900, trialsEndingThisWeek: 3, legacyFailOpen: 0 },
      subscriptions: [{ accountId: 'a', name: 'Meridian', status: 'active', apps: ['people'], planName: 'Meridian special', unit: 'EMPLOYEE', quantity: 30, interval: 'month', amount: 261000, listAmount: 290000, offerCode: 'TEN', offerEndsAt: '2027-02-15T00:00:00Z', renewsAt: '2026-12-15T00:00:00Z' }],
    });
    const open = vi.fn();
    render(<Subscriptions openCustomer={open} />);
    // Totals are a count line under the title (design audit step 2); zero clauses drop out.
    const line = await screen.findByLabelText('Figures');
    expect(line).toHaveTextContent('₹3,610 MRR from 2 active, before GST');
    expect(line).toHaveTextContent('1 overdue (₹1,499 at risk)');
    expect(line).not.toHaveTextContent('no plan');
    const row = screen.getAllByRole('row')[1];
    expect(row).toHaveTextContent('₹2,610');
    expect(row).toHaveTextContent('Meridian special · monthly');
    expect(row).toHaveTextContent('30 employees');
    fireEvent.click(within(row).getByRole('button', { name: 'Meridian' }));
    expect(open).toHaveBeenCalledWith('a');
  });
});

it('reviews the complete filtered subscription count and preserves the search on download', async () => {
  const row = { id: 'a', accountId: 'a', name: 'Example', apps: [], status: 'active', amount: 10000 };
  api.opsSubscriptions.mockResolvedValue({ subscriptions: [row], page: 0, total: 51, pageSize: 50, exportReview: { all: 'complete', page: 'partial' } });
  render(<Subscriptions initialStatus="renewing" />);
  fireEvent.change(screen.getByLabelText('Search subscriptions'), { target: { value: ' Example ' } });
  fireEvent.click(await screen.findByRole('button', { name: 'Export CSV' }));
  const dialog = screen.getByRole('dialog', { name: 'Export subscriptions?' });
  expect(dialog).toHaveTextContent('Renews in 30 days');
  expect(dialog).toHaveTextContent(/add-ons and GST/i);
  expect(dialog).toHaveTextContent('Example');
  fireEvent.click(within(dialog).getByLabelText(/All matching/));
  api.opsSubscriptions.mockRejectedValueOnce({ status: 409 });
  fireEvent.click(within(dialog).getByText('Download CSV'));
  expect(await screen.findByRole('alert')).toHaveTextContent(/list changed/i);
  expect(api.opsSubscriptions).toHaveBeenLastCalledWith({ status: 'renewing', page: 0, q: 'Example', exportScope: 'all', exportCount: 51, reviewedVersion: 'complete' });
});

it('distinguishes the next plan price from a bill, an ending plan and an unknown price', async () => {
  const common = { status: 'active', apps: [], amount: 0, renewsAt: '2027-05-01T20:00:00Z' };
  api.opsSubscriptions.mockResolvedValue({ total: 4, page: 0, pageSize: 50, checkedAt: '2027-04-01T20:00:00Z',
    subscriptions: [
      { ...common, name: 'Rise', accountId: 'a', nextPlanAmount: 9950, offerCode: 'SPRING', offerEndsAt: common.renewsAt },
      { ...common, name: 'End', accountId: 'b', cancelAtPeriodEnd: true, nextPlanAmount: null },
      { ...common, name: 'Unknown', accountId: 'c', nextPlanAmount: null },
      { ...common, name: 'Covered', accountId: 'd', nextPlanAmount: 0 },
    ] });
  render(<Subscriptions initialStatus="active" />);
  const row = async name => (await screen.findByRole('button', { name })).closest('tr');
  expect(await row('Rise')).toHaveTextContent('₹99.50');
  expect(await row('Rise')).toHaveTextContent(/price rises/i);
  expect(await row('End')).toHaveTextContent('Ends 2 May 2027');
  expect(await row('Unknown')).toHaveTextContent('Check with Billing');
  expect(await row('Covered')).toHaveTextContent('Next plan ₹0');
  expect(screen.getByText(/Checked 2 Apr 2027/)).toHaveTextContent('IST');
  expect(screen.queryByRole('button', { name: 'Export CSV' })).toBeNull();
  expect(screen.getByText(/Refresh Subscriptions/)).toBeVisible();
});

it('checks the current renewal in India time and shows a payment hold without editing', async () => {
  const plan = { accountId: 'acct', name: 'Pearl', status: 'active', apps: [], amount: 80000, nextPlanAmount: 100000, renewsAt: '2027-05-01T20:00:00Z' };
  api.opsSubscriptions.mockResolvedValue({ total: 1, page: 0, pageSize: 50, subscriptions: [plan] });
  api.opsFollowUps.mockResolvedValue({ items: [{ accountId: 'acct', status: 'active', name: 'Pearl', date: '2027-05-02',
    delivery: [], invoice: { held: true, number: 'B-10', id: 'held' }, subtotal: 101000, tax: 18180, total: 119180 }] });
  const openInvoice = vi.fn();
  render(<Subscriptions initialStatus="renewing" openInvoice={openInvoice} />);
  expect(await screen.findByText('1 price rise on this page.')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Check renewal for Pearl' }));
  expect(await screen.findByText(/Do not ask the customer to pay again/)).toBeVisible();
  expect(api.opsFollowUps).toHaveBeenCalledWith({ accountId: 'acct' });
  expect(screen.queryByText('Assign to me')).toBeNull();
  fireEvent.click(screen.getByText('Open B-10'));
  expect(openInvoice).toHaveBeenCalledWith('held');
});

it('holds contact if the price, account or period changed and refreshes the list on close', async () => {
  const plan = { accountId: 'acct', name: 'Pearl', status: 'active', apps: [], amount: 10000, nextPlanAmount: 10000, renewsAt: '2027-05-02' };
  const item = { accountId: 'acct', status: 'active', date: '2027-05-02', base: 10000, total: 11800 };
  api.opsSubscriptions.mockResolvedValue({ total: 1, page: 0, pageSize: 50, subscriptions: [plan] });
  api.opsFollowUps.mockResolvedValue({ items: [{ ...item, accountId: 'other' }, { ...item, date: '2027-06-02' },
    { ...item, declined: true }, { ...item, base: 11000 }] });
  render(<Subscriptions initialStatus="renewing" openInvoice={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Check renewal for Pearl' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/before contacting/);
  fireEvent.click(screen.getByText('Close and refresh'));
  await waitFor(() => expect(api.opsSubscriptions).toHaveBeenCalledTimes(2));
});

it('returns to the last remaining page after a cancellation', async () => {
  const row = { accountId: 'a', name: 'Rao', status: 'active', apps: [] };
  const first = { subscriptions: [row], total: 51, pageSize: 50 };
  api.opsSubscriptions.mockResolvedValueOnce(first)
    .mockResolvedValueOnce({ subscriptions: [], total: 50, pageSize: 50 })
    .mockResolvedValue({ ...first, total: 50 });
  render(<Subscriptions initialStatus="renewing" />);
  fireEvent.click(await screen.findByText('Next'));
  await waitFor(() => expect(api.opsSubscriptions).toHaveBeenCalledTimes(3));
  expect(api.opsSubscriptions).toHaveBeenLastCalledWith({ status: 'renewing', q: '', page: 0 });
  expect(await screen.findByText('Rao')).toBeVisible();
  expect(screen.queryByText('Page 2 of 1')).toBeNull();
});
