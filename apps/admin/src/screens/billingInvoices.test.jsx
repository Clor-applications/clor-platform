import { StrictMode } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

/* The customer's side of roadmap item 8: CLOR's invoices in Workspace, Billing, and how to pay one. */
const fetches = vi.hoisted(() => ({ call: vi.fn(), overview: vi.fn() }));
vi.mock('@platform/http', () => ({ apiFetch: (...a) => fetches.call(...a) }));
vi.mock('@platform/admin/admin', () => ({ getAccountOverview: async () => fetches.overview() ?? { usage: { companies: 1, users: 3 } } }));
vi.mock('@ui/api/features', () => ({ getEntitlement: async () => ({ plan: { name: 'People', inGoodStanding: true } }) }));
vi.mock('@ui/utils/printElement', () => ({ printElement: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock('@ui/components/ui/notify', () => ({ notify: toast }));

import BillingPreview from './BillingPreview';

const invoice = {
  id: 'i1', number: 'CLOR/26-27/0007', status: 'ISSUED', overdue: false, issueDate: '2026-11-10T06:00:00Z', dueDate: '2026-11-25T06:00:00Z',
  lines: [{ description: 'CLOR People, 25 users', quantity: 25, unitAmount: 9900, amount: 247500 }], subtotal: 247500, tax: { charged: false }, taxTotal: 0, total: 247500,
  buyer: { name: 'Kaveri Traders' }, seller: { legalName: 'Clor Applications Private Limited' },
  payTo: { upiId: 'clor@okaxis', qr: 'data:image/png;base64,AAA', bank: { accountName: 'CLOR Applications Pvt Ltd', accountNumber: '50200012345678', ifsc: 'HDFC0001234' } },
};

describe('invoices in Workspace, Billing', () => {
  it('includes older invoices and explains a hold separately from the amount due', async () => {
    fetches.call.mockImplementation(async path => path === '/billing/invoices'
      ? { invoices: [{ ...invoice, status: 'PAID' }], next: 'i1' }
      : { invoices: [{ ...invoice, id: 'old', number: 'Old' }, { ...invoice, id: 'held', number: 'Held', checkingPayment: true }] });
    render(<BillingPreview />);
    expect(await screen.findByText(/One invoice is unpaid/)).toBeVisible();
    expect(fetches.call).toHaveBeenCalledWith('/billing/invoices?after=i1');
    expect(screen.getByText(/Do not pay the invoice under review again/)).toBeVisible();
  });

  it('never reports nothing unpaid when an older page fails or repeats', async () => {
    fetches.call.mockResolvedValue({ invoices: [{ ...invoice, status: 'PAID' }], next: 'i1' });
    render(<BillingPreview />);
    expect(await screen.findByText(/Invoices could not be loaded/)).toBeVisible();
    expect(screen.queryByText('Nothing unpaid')).toBeNull();
  });

  it('removes every payment prompt while Finance is reviewing an invoice', async () => {
    const held = { ...invoice, checkingPayment: true, payOnline: true };
    fetches.call.mockImplementation(async path => path === '/billing/invoices' ? { invoices: [held] } : held);
    render(<BillingPreview />);
    fireEvent.click(await screen.findByRole('button', { name: invoice.number }));
    const drawer = within(await screen.findByRole('dialog'));
    expect(await drawer.findByText(/Please do not pay again/)).toBeVisible();
    expect(drawer.queryByRole('button', { name: /Pay .* online/ })).toBeNull();
    expect(drawer.queryByAltText(/UPI QR/)).toBeNull();
    expect(screen.queryByText(/One invoice is unpaid/)).toBeNull();
  });
  it('shows one printable receipt with the provider reference after matching', async () => {
    const paid = { ...invoice, status: 'PAID', paidAt: invoice.issueDate, paidAmount: invoice.total, receipt: 'RCPT-0007', paymentReference: 'pay_123' };
    fetches.call.mockImplementation(async path => path === '/billing/invoices' ? { invoices: [paid] } : paid);
    render(<BillingPreview />);
    fireEvent.click(await screen.findByRole('button', { name: invoice.number }));
    const drawer = within(await screen.findByRole('dialog'));
    expect(await drawer.findAllByText(/Payment receipt · RCPT-0007/)).toHaveLength(1);
    expect(drawer.getByText(/reference pay_123/)).toBeVisible();
  });

  it('explains the remaining difference and uses the Indian bank date on the receipt', async () => {
    const paid = { ...invoice, status: 'PAID', paidAt: '2026-11-09T18:30:00.000Z', paidAmount: 227500, tdsDeducted: 5000, receipt: 'RCPT-0007' };
    fetches.call.mockImplementation(async path => path === '/billing/invoices' ? { invoices: [paid] } : paid);
    render(<BillingPreview />);
    fireEvent.click(await screen.findByRole('button', { name: invoice.number }));
    const drawer = within(await screen.findByRole('dialog'));
    expect(await drawer.findByText(/Paid ₹2,275\.00 on 10 Nov 2026, with ₹50\.00 TDS deducted/)).toBeVisible();
    expect(drawer.getByText(/CLOR accepted ₹150\.00 less\. Nothing more is due/)).toBeVisible();
  });

  it('lists the account’s invoices and opens one with its UPI QR and bank account', async () => {
    fetches.call.mockImplementation(async (path) => (path === '/billing/invoices' ? { invoices: [{ ...invoice }] } : invoice));
    render(<BillingPreview />);
    fireEvent.click(await screen.findByRole('button', { name: 'CLOR/26-27/0007' }));
    expect(screen.getByText(/One invoice is unpaid/)).toBeTruthy();
    expect(screen.getByText(/Card payments are unavailable/)).toBeTruthy();
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByAltText('UPI QR code to pay ₹2,475.00 to clor@okaxis')).toBeTruthy();
    expect(within(dialog).getByText('50200012345678')).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Print or save as PDF' })).toBeTruthy();
  });

  it('pays online on the gateway’s page when CLOR has one on, and asks whether it was paid on the way back', async () => {
    const assign = vi.fn();
    const real = window.location;
    delete window.location;
    window.location = { ...new URL('http://localhost:5173/#/billing'), href: 'http://localhost:5173/#/billing', search: '', assign };
    try {
      fetches.call.mockImplementation(async (path) => {
        if (path === '/billing/invoices') return { invoices: [{ ...invoice }], payOnline: true };
        if (path.endsWith('/pay')) return { url: 'https://rzp.io/i/abc', gateway: 'razorpay' };
        return { ...invoice, payOnline: true };
      });
      render(<BillingPreview />);
      expect(await screen.findByText(/pay online by card, UPI or netbanking/)).toBeTruthy();
      expect(screen.queryByText(/card payment/i)).toBeNull();
      fireEvent.click(await screen.findByRole('button', { name: 'CLOR/26-27/0007' }));
      const dialog = await screen.findByRole('dialog');
      fireEvent.click(await within(dialog).findByRole('button', { name: 'Pay ₹2,475.00 online' }));
      await waitFor(() => expect(assign).toHaveBeenCalledWith('https://rzp.io/i/abc'));
      const pay = fetches.call.mock.calls.find(([p]) => p.endsWith('/pay'));
      expect(pay[1].body.returnTo).toMatch(/paid=i1/);
    } finally {
      window.location = real;
    }
  });

  it('back from paying, checks the invoice and shows it', async () => {
    window.history.replaceState(null, '', '/?paid=i1#/billing');
    fetches.call.mockImplementation(async (path) => {
      if (path === '/billing/invoices') return { invoices: [{ ...invoice, status: 'PAID' }], payOnline: true };
      if (path.endsWith('/pay/check')) return { paid: true, status: 'PAID' };
      return { ...invoice, status: 'PAID', paidAt: '2026-11-11T06:00:00Z', paidAmount: 247500, paymentReference: 'pay_X' };
    });
    render(<BillingPreview />);
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(expect.stringMatching(/Paid/)));
    expect(window.location.search).toBe('');
    expect(await screen.findByRole('dialog')).toBeTruthy();
  });

  it('holds payment options after a failed return check until a fresh check and explicit confirmation', async () => {
    window.history.replaceState(null, '', '/?paid=i1#/billing');
    fetches.call.mockReset();
    let offline = true;
    const started = { ...invoice, payOnline: true, paymentStarted: true };
    fetches.call.mockImplementation(async path => {
      if (path.endsWith('/pay/check')) {
        if (offline) throw new Error();
        return { paid: false, status: 'ISSUED', canResume: true };
      }
      return path === '/billing/invoices' ? { invoices: [started], payOnline: true } : started;
    });
    render(<StrictMode><BillingPreview /></StrictMode>);
    expect(await screen.findByText('Payment status unavailable.')).toBeVisible();
    expect(window.location.search).toBe('');
    expect(fetches.call.mock.calls.filter(([p]) => p.endsWith('/pay/check'))).toHaveLength(1);
    expect(screen.queryByRole('button', { name: /Pay .* online/ })).toBeNull();
    expect(screen.queryByAltText(/UPI QR/)).toBeNull();
    expect(screen.queryByText(/pay online by card/)).toBeNull();
    offline = false;
    fireEvent.click(screen.getByRole('button', { name: 'Check payment status' }));
    const confirm = await screen.findByRole('button', { name: 'I checked and did not pay' });
    expect(screen.queryByRole('button', { name: /Pay .* online/ })).toBeNull();
    fireEvent.click(confirm);
    expect(screen.getByRole('button', { name: /Pay .* online/ })).toBeVisible();
    expect(fetches.call.mock.calls.some(([p]) => p.endsWith('/pay'))).toBe(false);
    fireEvent.click(screen.getByText('Close'));
    fireEvent.click(screen.getByRole('button', { name: invoice.number }));
    expect(await screen.findByText('Payment not confirmed.')).toBeVisible();
    expect(screen.queryByRole('button', { name: /Pay .* online/ })).toBeNull();
  });

  it('does not claim a charge failed after a lost response or send a second payment to check it', async () => {
    fetches.call.mockReset();
    let settled = false;
    fetches.call.mockImplementation(async path => {
      if (path.endsWith('/pay')) throw new Error();
      if (path.endsWith('/pay/check')) { settled = true; return { paid: true }; }
      const row = settled ? { ...invoice, status: 'PAID', receipt: 'RCPT-7', paidAmount: invoice.total } : { ...invoice, payOnline: true };
      return path === '/billing/invoices' ? { invoices: [row] } : row;
    });
    render(<BillingPreview />);
    fireEvent.click(await screen.findByRole('button', { name: invoice.number }));
    fireEvent.click(await screen.findByRole('button', { name: /Pay .* online/ }));
    expect(await screen.findByText('Payment status unavailable.')).toBeVisible();
    expect(screen.queryByText(/Nothing was charged/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Check payment status' }));
    expect(await screen.findByText(/Payment receipt · RCPT-7/)).toBeVisible();
    expect(fetches.call.mock.calls.filter(([p]) => p.endsWith('/pay'))).toHaveLength(1);
  });

  it('keeps a closed invoice closed if its reply arrives after a different invoice', async () => {
    let complete;
    const second = { ...invoice, id: 'i2', number: 'OTHER' };
    fetches.call.mockImplementation(async path => {
      if (path === '/billing/invoices') return { invoices: [invoice, second] };
      if (path.endsWith('/i1')) return new Promise(resolve => { complete = resolve; });
      return second;
    });
    render(<BillingPreview />);
    fireEvent.click(await screen.findByRole('button', { name: invoice.number }));
    fireEvent.click(screen.getByText('Close'));
    fireEvent.click(screen.getByRole('button', { name: 'OTHER' }));
    const dialog = await screen.findByRole('dialog', { name: 'Invoice OTHER' });
    await act(async () => complete(invoice));
    expect(dialog).toHaveAccessibleName('Invoice OTHER');
  });

  it('the link in an invoice email opens that invoice once, and leaves the address clean', async () => {
    window.history.replaceState(null, '', '/?invoice=i1#/billing');
    fetches.call.mockReset();
    fetches.call.mockImplementation(async (path) => (path === '/billing/invoices' ? { invoices: [{ ...invoice }] } : invoice));
    render(<BillingPreview />);
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('50200012345678')).toBeTruthy();
    expect(window.location.search).toBe('');
    expect(window.location.hash).toBe('#/billing');
    expect(fetches.call.mock.calls.filter(([p]) => p === '/billing/invoices/i1')).toHaveLength(1);
    expect(fetches.call.mock.calls.some(([p]) => p.endsWith('/pay/check'))).toBe(false);
  });

  it('says so when there are none', async () => {
    fetches.call.mockResolvedValue({ invoices: [] });
    render(<BillingPreview />);
    expect(await screen.findByText(/^No invoices yet./)).toBeTruthy();
  });
});

describe('the Invoices page’s figures (WS-10)', () => {
  it('counts money received separately from credits, withheld tax and waivers at midnight in India', async () => {
    const { invoiceFigures } = await import('./Invoices');
    const paidAt = '2026-03-31T18:30:00.000Z';
    const row = { status: 'PAID', paidAt, issueDate: paidAt, total: 198000, taxTotal: 3000 };
    const figures = invoiceFigures([
      { ...row, paidAmount: 149000, tdsDeducted: 1000 },
      { ...row, paidAmount: 198000, creditApplied: 198000 },
      { ...row, paidAt: '2026-03-31T18:29:59.999Z' },
      { ...row, paidAt: '2027-03-31T18:30:00.000Z' },
    ], new Date(paidAt));
    expect(figures).toMatchObject({ paidThisFy: 149000, paidCount: 2, credits: 198000, withheld: 1000, waived: 48000, gstThisFy: 12000 });
  });

  it('says the period billed, and the year’s GST as input credit from the list alone', async () => {
    const { invoicePeriod } = await import('./InvoiceDrawer');
    const { invoiceFigures } = await import('./Invoices');
    expect(invoicePeriod({ periodStart: '2026-11-01', periodEnd: '2026-11-30' })).toBe('1–30 Nov 2026');
    expect(invoicePeriod({ periodStart: '2026-10-15', periodEnd: '2026-11-14' })).toBe('15 Oct – 14 Nov 2026');
    expect(invoicePeriod({ issueDate: '2026-11-10T06:00:00Z' })).toMatch(/^Issued /);
    const now = new Date('2026-11-14T00:00:00Z');
    const f = invoiceFigures(
      [
        { status: 'PAID', issueDate: '2026-10-01', paidAt: '2026-10-05', total: 118000, taxTotal: 18000 },
        { status: 'ISSUED', issueDate: '2026-11-01', dueDate: '2026-11-20', total: 59000, taxTotal: 9000 },
        { status: 'VOID', issueDate: '2026-11-02', total: 59000, taxTotal: 9000 },
        { status: 'PAID', issueDate: '2026-02-01', paidAt: '2026-02-05', total: 11800, taxTotal: 1800 },
      ],
      now,
    );
    expect(f.gstThisFy).toBe(27000);
    expect(f.gstCount).toBe(2);
    expect(f.paidThisFy).toBe(118000);
    expect(f.next.total).toBe(59000);
  });

  it('opened from search on one invoice: opens that invoice once the list is in', async () => {
    const { default: Invoices } = await import('./Invoices');
    fetches.call.mockReset();
    fetches.call.mockImplementation(async (path) => (path === '/billing/invoices' ? { invoices: [{ ...invoice }] } : path === '/billing/invoices/i1' ? invoice : {}));
    render(<Invoices params={{ invoice: 'i1' }} />);
    await waitFor(() => expect(fetches.call).toHaveBeenCalledWith('/billing/invoices/i1'));
    expect(await screen.findByRole('dialog')).toBeTruthy();
    /* An id that is not in the account's list asks for nothing. */
    fetches.call.mockClear();
    render(<Invoices params={{ invoice: 'someone-elses' }} />);
    await waitFor(() => expect(fetches.call).toHaveBeenCalledWith('/billing/invoices'));
    expect(fetches.call).not.toHaveBeenCalledWith('/billing/invoices/someone-elses');
  });
});


it('refreshes the next period after a payment check without resetting reminder edits or asking for another payment', async () => {
  fetches.call.mockReset();
  let settled = false;
  fetches.call.mockImplementation(async path => {
    if (path.endsWith('/pay/check')) { settled = true; return { paid: true }; }
    const row = settled ? { ...invoice, status: 'PAID', receipt: 'RCPT-8', paidAmount: invoice.total }
      : { ...invoice, paymentStarted: true, payOnline: true };
    if (path === '/billing/invoices') return { invoices: [row] };
    if (path === '/billing/renewal') return { mayEdit: true, preferences: { version: 1, fromHour: 9, untilHour: 17, trials: true, renewals: true },
      period: { plan: 'Growth', interval: 'month', date: settled ? '2030-02-01' : '2030-01-01', invoice: settled ? null : row,
        subtotal: invoice.total, tax: 0, total: invoice.total } };
    return row;
  });
  render(<BillingPreview />);
  fireEvent.click(await screen.findByText('Change reminder settings'));
  fireEvent.click(screen.getByLabelText('Renewal payment reminders'));
  fireEvent.click(screen.getByRole('button', { name: 'Open invoice ' + invoice.number }));
  const drawer = within(await screen.findByRole('dialog'));
  fireEvent.click(await drawer.findByRole('button', { name: 'Check payment status' }));
  expect(await drawer.findByText(/Payment receipt · RCPT-8/)).toBeVisible();
  fireEvent.click(drawer.getByText('Close'));
  expect(await screen.findByText(/Period starts 1 Feb 2030/)).toBeVisible();
  expect(screen.queryByText(/A payment link was created/)).toBeNull();
  expect(screen.getByLabelText('Renewal payment reminders')).not.toBeChecked();
  expect(fetches.call.mock.calls.filter(([p]) => p.endsWith('/pay/check'))).toHaveLength(1);
  expect(fetches.call.mock.calls.some(([p]) => p.endsWith('/pay'))).toBe(false);
});

describe('checking a plan after a staff change', () => {
  const preferences = { version: 1, trials: true, renewals: true, fromHour: 9, untilHour: 19 };
  const trial = { plan: { name: 'Trial plan' }, renewal: { status: 'trialing' }, seats: [{ app: 'accounting', bought: 3 }] };
  const paid = { plan: { name: 'Books Starter' }, renewal: { status: 'active' }, runRate: { periodAmount: 54000 } };
  const refresh = () => screen.getByRole('button', { name: 'Refresh billing' });
  function beforeChange(path) {
    if (path === '/billing/renewal') return { preferences, mayEdit: true, period: { trial: true, date: '2030-01-01' } };
    if (path === '/billing/invoices') return { invoices: [invoice] };
    if (path === '/account/members/directory') return { members: [{ status: 'ACTIVE', companies: [{ apps: ['accounting'] }] }] };
    return {};
  }

  it('removes old payment prompts while checking and replaces the trial with the approved plan', async () => {
    fetches.overview.mockReturnValueOnce(trial).mockReturnValueOnce(paid);
    fetches.call.mockImplementation(async path => beforeChange(path));
    render(<BillingPreview />);
    expect(await screen.findByText('Trial plan')).toBeVisible();
    expect(await screen.findByText(/One invoice is unpaid/)).toBeVisible();
    let finish;
    const pending = new Promise(resolve => { finish = resolve; });
    fetches.call.mockImplementation(async path => {
      if (path === '/billing/invoices') return pending;
      if (path === '/billing/renewal') return { preferences, period: { plan: 'Books Starter', total: 54000, subtotal: 54000, tax: 0 } };
      return {};
    });
    fireEvent.click(refresh());
    expect(await screen.findByText('Books Starter')).toBeVisible();
    expect(await screen.findByText('Estimated next bill')).toBeVisible();
    expect(screen.queryByText(/Free trial/i)).toBeNull();
    expect(screen.queryByText(/One invoice is unpaid|Nothing unpaid/)).toBeNull();
    expect(screen.queryByRole('table')).toBeNull();
    await act(async () => finish({ invoices: [] }));
    expect(screen.getByText('Nothing unpaid')).toBeVisible();
  });

  it('keeps edits safe even when the reminder settings are collapsed', async () => {
    fetches.call.mockImplementation(async path => beforeChange(path));
    render(<BillingPreview />);
    const settings = await screen.findByText('Change reminder settings');
    fireEvent.click(settings);
    const trials = screen.getByLabelText('Trial ending reminders');
    fireEvent.click(trials);
    fireEvent.click(settings);
    expect(refresh()).toHaveAttribute('aria-disabled', 'true');
    expect(refresh()).toHaveAccessibleDescription(/Finish reviewing/);
    const reads = fetches.call.mock.calls.length;
    fireEvent.click(refresh());
    expect(fetches.call.mock.calls).toHaveLength(reads);
    fireEvent.click(settings);
    expect(trials).not.toBeChecked();
    fireEvent.click(screen.getByText('Cancel'));
    await waitFor(() => expect(refresh()).toHaveAttribute('aria-disabled', 'false'));
  });

  it('reports missing details instead of showing a generic active tier or stale seat counts', async () => {
    fetches.overview.mockReturnValueOnce(trial).mockRejectedValueOnce(new Error('offline')).mockReturnValueOnce(trial);
    fetches.call.mockImplementation(async path => beforeChange(path));
    render(<BillingPreview />);
    expect(await screen.findByText('Seats by app')).toBeVisible();
    fetches.call.mockImplementation(async path => {
      if (path === '/account/members/directory') throw new Error('offline');
      return beforeChange(path);
    });
    fireEvent.click(refresh());
    expect(await screen.findByText('The plan could not be loaded.')).toBeVisible();
    expect(screen.queryByText('Active')).toBeNull();
    fireEvent.click(refresh());
    expect(await screen.findByText('Seat usage could not be loaded.')).toBeVisible();
    expect(screen.queryByText('Seats by app')).toBeNull();
  });

  it('drops previous billing documents and controls if access has changed', async () => {
    fetches.call.mockImplementation(async path => beforeChange(path));
    render(<BillingPreview />);
    expect(await screen.findByText(/One invoice is unpaid/)).toBeVisible();
    fetches.call.mockRejectedValue({ status: 403 });
    fireEvent.click(refresh());
    expect(await screen.findByText(/can view these billing documents/)).toBeVisible();
    expect(screen.queryByText('Change reminder settings')).toBeNull();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByText(/Nothing unpaid|One invoice is unpaid/)).toBeNull();
  });
});
