import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  list: vi.fn(),
  save: vi.fn(),
  mode: vi.fn(),
  activate: vi.fn(),
  test: vi.fn(),
  events: vi.fn(),
  review: vi.fn(),
  retry: vi.fn(),
  accounts: vi.fn(),
  record: vi.fn(),
  confirm: vi.fn(),
}));
vi.mock('./api', () => ({
  opsPayments: () => api.list(),
  opsSaveProvider: (c, b) => api.save(c, b),
  opsProviderMode: (c, m, w) => api.mode(c, m, w),
  opsActivateProvider: (c) => api.activate(c),
  opsTestProvider: (c) => api.test(c),
  opsPaymentEvents: (p) => api.events(p),
  opsReviewPayment: (...args) => api.review(...args),
  opsRetryPaymentEvent: (id) => api.retry(id),
  opsPaymentAccounts: (q) => api.accounts(q),
  opsRecordPayment: (b) => api.record(b),
}));
vi.mock('@ui/components/ui/notify', () => ({ notify: { success: vi.fn(), error: vi.fn() }, confirmDialog: (o) => api.confirm(o) }));

import { Payments } from './Payments';

const razorpay = {
  code: 'razorpay', name: 'Razorpay', enabled: true, active: false, mode: 'TEST', lastTest: null, missing: [],
  webhookUrl: 'https://api.clor.in/api/billing/webhook/razorpay',
  test: { keyId: 'rzp_test_AbCdEf123456', saved: { keySecret: '9876', webhookSecret: null } },
  live: { keyId: '', saved: { keySecret: null, webhookSecret: null } },
};
const cashfree = { code: 'cashfree', name: 'Cashfree', enabled: false, active: false, mode: 'TEST', lastTest: null, missing: ['Turn Cashfree on first.'], webhookUrl: 'https://api.clor.in/api/billing/webhook/cashfree', test: { appId: '', saved: { secretKey: null } }, live: { appId: '', saved: { secretKey: null } } };
const manual = { code: 'manual', name: 'Manual: UPI and bank transfer', enabled: true, active: true, mode: 'TEST', lastTest: { ok: true, message: 'Manual payments are ready.' }, missing: [], manual: { upiId: 'clor@okaxis', bank: null } };
const list = { providers: [cashfree, razorpay, manual] };

beforeEach(() => {
  Object.values(api).forEach((f) => f.mockReset());
  api.list.mockResolvedValue(list);
  api.confirm.mockResolvedValue(true);
  api.events.mockResolvedValue({ events: [], next: null });
});

describe('Payments', () => {
  const reviewItem = {
    id: 'payment1', status: 'REVIEW', gateway: 'razorpay', reference: 'pay_123', what: 'Payment needs review',
    at: '2026-12-10T10:00:00Z', accountName: 'Example Textile', accountId: 'client',
    invoice: { id: 'inv1', number: 'INV-01', total: 100000, held: true, subscription: 'active' },
    review: { reason: 'Currency missing', canMatch: true, version: 1, mine: true, owner: 'Asha' },
  };
  it('checks a failed attempt against its current invoice without recording or retrying a payment', async () => {
    const attempt = { id: 'try', status: 'RECORDED', at: '2026-12-10T19:00:00Z', type: 'payment.failed',
      invoice: { id: 'i', number: 'INV-04', status: 'ISSUED' } };
    const openInvoice = vi.fn();
    api.events.mockResolvedValueOnce({ events: [attempt] }).mockRejectedValueOnce(new Error('Connection lost'))
      .mockResolvedValueOnce({ events: [
        { ...attempt, invoice: { ...attempt.invoice, status: 'PAID' } },
        { ...attempt, id: 'hold', invoice: { ...attempt.invoice, number: 'INV-05', held: true } },
        { ...attempt, id: 'void', invoice: { ...attempt.invoice, number: 'INV-06', status: 'VOID' } },
        { ...attempt, id: 'unknown', type: 'PAYMENT_FAILED_WEBHOOK', invoice: null },
      ] });
    const allAccounts = vi.fn();
    render(<Payments role="READ_ONLY" initialStatus="failed-attempts" openInvoice={openInvoice} accountId="account1" allAccounts={allAccounts} />);
    expect(await screen.findByText(/Invoice open/)).toBeVisible();
    expect(api.events).toHaveBeenCalledWith({ status: 'failed-attempts', accountId: 'account1' });
    expect(screen.getByText(/11 Dec 2026.*IST/)).toBeVisible();
    expect(screen.getByText('Attempt only')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Refresh log' }));
    expect(screen.queryByText(/Invoice open/)).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: /Try again/ }));
    expect(await screen.findByText(/Invoice now paid/)).toHaveTextContent('Do not collect again');
    expect(screen.getByText(/Finance is checking this invoice/)).toBeVisible();
    expect(screen.getByText(/Invoice cancelled/)).toBeVisible();
    expect(screen.getByText(/No confirmed invoice match/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'INV-04' }));
    expect(openInvoice).toHaveBeenCalledWith('i');
    fireEvent.click(screen.getByRole('button', { name: 'Show all accounts' }));
    expect(allAccounts).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: /Record a payment|Retry/ })).toBeNull();
    expect(api.record).not.toHaveBeenCalled();
    expect(api.retry).not.toHaveBeenCalled();
  });

  it('shows payment holds to a viewer without offering a decision', async () => {
    api.events.mockResolvedValue({ events: [reviewItem] });
    render(<Payments role="READ_ONLY" initialStatus="REVIEW" />);
    expect(await screen.findByText('INV-01')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Review payment' })).toBeNull();
  });
  it('requires the exact amount and requests a separate review before settlement', async () => {
    api.list.mockResolvedValue({ ...list, reviewCount: 1 });
    api.events.mockResolvedValueOnce({ events: [reviewItem] });
    api.review.mockResolvedValue({ status: 'REVIEW', detail: 'Waiting for another operator' });
    render(<Payments role="BILLING" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Needs Finance review (1)' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Review payment' }));
    const panel = within(await screen.findByRole('dialog'));
    fireEvent.change(panel.getByRole('combobox'), { target: { value: 'MATCH' } });
    fireEvent.change(panel.getByLabelText('Provider reference'), { target: { value: 'pay_123' } });
    fireEvent.change(panel.getByLabelText('Verified payment in rupees'), { target: { value: '999.00' } });
    fireEvent.change(panel.getByRole('textbox', { name: /What did you verify/ }), { target: { value: 'Bank confirmed INR' } });
    expect(panel.getByRole('button', { name: 'Send for approval' })).toBeDisabled();
    fireEvent.change(panel.getByLabelText('Verified payment in rupees'), { target: { value: '1000' } });
    fireEvent.click(panel.getByRole('button', { name: 'Send for approval' }));
    expect(api.review).toHaveBeenCalledWith('payment1', { version: 1, amount: 100000, currency: 'INR', action: 'MATCH', reference: 'pay_123', note: 'Bank confirmed INR' });
    expect(await screen.findByText('Waiting for another operator')).toBeVisible();
  });
  it('shows the exact shortfall, tax and terms of a manual adjustment before approval', async () => {
    api.events.mockResolvedValueOnce({ events: [{ ...reviewItem, gateway: 'manual', reportedAmount: '₹800.00',
      review: { ...reviewItem.review, mine: false, proposed: 'ADJUST', note: 'Service discount approved',
        adjustment: { tds: 5000, shortBy: 15000, paidOn: '2026-12-10T18:30:00Z' } } }] });
    render(<Payments role="BILLING" initialStatus="REVIEW" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Review payment' }));
    const panel = within(await screen.findByRole('dialog'));
    expect(panel.getByText('₹50')).toBeVisible();
    expect(panel.getByText(/waive ₹150/)).toBeVisible();
    expect(panel.getByText('Service discount approved')).toBeVisible();
    expect(panel.getByRole('button', { name: 'Approve decision' })).toBeDisabled();
  });

  it('does not offer an operator approval of their own proposal', async () => {
    api.events.mockResolvedValueOnce({ events: [{ ...reviewItem, review: { ...reviewItem.review, proposed: 'RELEASE' } }] });
    render(<Payments role="BILLING" initialStatus="REVIEW" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Review payment' }));
    expect(await screen.findByText(/different billing operator/)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Approve decision' })).toBeNull();
  });

  it('opens weekly failures, pages by timestamp and ID and removes successful retries', async () => {
    const event = { id: 'a', at: '2026-12-10T10:00:00Z', what: 'First payment', status: 'FAILED', canRetry: true };
    api.events.mockResolvedValueOnce({ events: [event], next: event.at, nextId: event.id })
      .mockResolvedValueOnce({ events: [{ ...event, id: 'b', what: 'Second payment', canRetry: false }] });
    api.retry.mockResolvedValue({ status: 'APPLIED' });
    render(<Payments role="BILLING" initialStatus="failed-week" />);
    fireEvent.click(await screen.findByText('Show older'));
    await screen.findByText('Second payment');
    expect(api.events).toHaveBeenLastCalledWith({ status: 'FAILED', window: 'week', before: event.at, beforeId: 'a' });
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.queryByText('First payment')).toBeNull());
    expect(screen.getByText('Second payment')).toBeInTheDocument();
  });

  it('moves between providers and the log with the keyboard', async () => {
    render(<Payments role="BILLING" />);
    const providers = await screen.findByRole('tab', { name: 'Providers' });
    const log = screen.getByRole('tab', { name: 'Payments log' });
    providers.focus();
    fireEvent.keyDown(providers, { key: 'End' });
    expect(log).toHaveFocus();
    expect(log).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(log, { key: 'Home' });
    expect(providers).toHaveFocus();
    expect(providers).toHaveAttribute('aria-selected', 'true');
  });

  it('lists the providers and says which one customers pay through', async () => {
    render(<Payments role="BILLING" />);
    expect(await screen.findByText('Customers pay through Manual: UPI and bank transfer')).toBeTruthy();
    const rows = screen.getAllByRole('row');
    expect(rows).toHaveLength(4);
    expect(within(rows[3]).getByText('Active')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Record a payment' })).toBeTruthy();
  });

  it('shows a saved secret only by its last four, replaces it on request, and saves only what was typed', async () => {
    api.save.mockResolvedValue({ changed: ['test webhookSecret'], providers: list.providers });
    render(<Payments role="BILLING" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Razorpay' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getAllByText(/Saved, ends in/)[0].textContent).toContain('9876');
    expect(within(dialog).getByDisplayValue('https://api.clor.in/api/billing/webhook/razorpay')).toBeTruthy();
    fireEvent.change(within(dialog).getAllByLabelText('Webhook secret')[0], { target: { value: 'whsec_typed_1234' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save keys' }));
    await waitFor(() => expect(api.save).toHaveBeenCalled());
    const [code, body] = api.save.mock.calls[0];
    expect(code).toBe('razorpay');
    expect(body.test).toEqual({ id: 'rzp_test_AbCdEf123456', secrets: { webhookSecret: 'whsec_typed_1234' } });
    expect(body.live.secrets).toEqual({});
  });

  it('Live needs the word typed out before it is asked for', async () => {
    api.mode.mockResolvedValue({ providers: [cashfree, { ...razorpay, mode: 'LIVE' }, manual] });
    render(<Payments role="BILLING" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Razorpay' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Switch to Live mode…' }));
    const go = await screen.findByRole('button', { name: 'Switch to Live' });
    expect(go.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Type LIVE to confirm'), { target: { value: 'live' } });
    expect(go.disabled).toBe(false);
    fireEvent.click(go);
    await waitFor(() => expect(api.mode).toHaveBeenCalledWith('razorpay', 'LIVE', 'LIVE'));
  });

  it('a provider that is not ready says what is missing and cannot be made active', async () => {
    render(<Payments role="BILLING" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Cashfree' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Turn Cashfree on first.')).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Make Cashfree the active provider' }).disabled).toBe(true);
  });

  it('the log offers Retry where it helps, and records a payment by hand in rupees', async () => {
    api.events.mockResolvedValue({
      events: [{ id: 'e1', at: '2026-11-09T10:00:00Z', gateway: 'razorpay', what: 'Payment received', accountName: 'Kave Traders', accountId: 'a1', amount: 106200, reference: 'pay_1', status: 'RECORDED', detail: 'This account has no subscription yet, so nothing changed. Retry once it has one.', canRetry: true }],
      next: null,
    });
    api.retry.mockResolvedValue({ status: 'APPLIED', detail: 'The subscription is now active.' });
    api.accounts.mockResolvedValue({ accounts: [{ id: 'a1', name: 'Kave Traders', code: '4831920657', subscription: { status: 'trialing', currentPeriodEnd: null } }] });
    api.record.mockResolvedValue({ status: 'APPLIED', paidUntil: '2026-12-09T00:00:00Z' });
    const openCustomer = vi.fn();
    render(<Payments role="BILLING" openCustomer={openCustomer} />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Payments log' }));
    expect((await screen.findAllByText('₹1,062')).length).toBeGreaterThan(0);
    /* The account in a row opens that account's page. */
    fireEvent.click(screen.getByRole('button', { name: 'Kave Traders' }));
    expect(openCustomer).toHaveBeenCalledWith('a1');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(api.retry).toHaveBeenCalledWith('e1'));
    /* Applied is the expected state: no tag, the word kept for screen readers (DESIGN.md "Status tags"). */
    expect((await screen.findAllByText('Applied', { selector: '.sr-only' })).length).toBeGreaterThan(0);
    expect(screen.queryAllByText('Applied', { selector: '.ws-pill' })).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: 'Record a payment' }));
    /* The log row behind the drawer names the same account, so pick inside the drawer. */
    fireEvent.click(await within(await screen.findByRole('dialog')).findByRole('button', { name: 'Kave Traders' }));
    fireEvent.change(screen.getByLabelText('Amount received, ₹'), { target: { value: '1,062' } });
    fireEvent.change(screen.getByLabelText('UTR or bank reference'), { target: { value: '412345678901' } });
    fireEvent.click(screen.getByRole('button', { name: 'Record payment' }));
    await waitFor(() => expect(api.record).toHaveBeenCalled());
    expect(api.record.mock.calls[0][0]).toMatchObject({ accountId: 'a1', amount: 106200, reference: '412345678901', months: 1 });
  });

  it('SUPPORT can look but not change', async () => {
    render(<Payments role="SUPPORT" />);
    await screen.findByText('Customers pay through Manual: UPI and bank transfer');
    expect(screen.queryByRole('button', { name: 'Record a payment' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Razorpay' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByRole('button', { name: 'Save keys' })).toBeNull();
    expect(within(dialog).queryByRole('button', { name: 'Replace' })).toBeNull();
  });
});
