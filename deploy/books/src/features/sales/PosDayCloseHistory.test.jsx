import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../api/invoices', () => ({ createInvoiceApi: vi.fn() }));
vi.mock('../../api/posDayClose', () => ({ createPosDayClose: vi.fn() }));
vi.mock('../../api/purchaseDocs', () => ({ hasApiSession: vi.fn(() => false) }));
vi.mock('../../api/posCheckout', async (load) => ({ ...await load(), checkoutOutcome: vi.fn(), newCheckoutId: () => 'discount-test', checkoutErrorCode: () => '', posCheckoutApi: vi.fn() }));
vi.mock('../../api/dimensions', () => ({ listDimensions: async () => ({}) }));

import { hasApiSession } from '../../api/purchaseDocs';
import { posCheckoutApi, checkoutOutcome, rememberAttempt, attemptKey } from '../../api/posCheckout';

import PosScreen from './PosScreen';
import { formatDateIn } from '../../utils/dates';

const COMPANY = { id: 1, name: 'Neev Kirana', state: 'Karnataka' };

const dbWith = (posDayCloses) => ({
  companies: [COMPANY],
  items: [{ id: 11, companyId: 1, name: 'Sugar 1kg', salePrice: 55, gstRate: 5, unit: 'Nos' }],
  invoices: [],
  posDayCloses,
});

/*
 * The count is a cash control, and a control nobody can read is a number typed
 * into a form. Before this the till stored the day close and no screen ever
 * showed it back — not even to the owner, who is the person it is for.
 */
describe('recent day closes', () => {
  it('shows what was taken, what was counted and the difference', () => {
    render(
      <PosScreen
        db={dbWith([
          { id: 1, companyId: 1, date: '2026-09-08', invoices: 12, total: 6300.5, countedCash: 4250.5, overShort: -50 },
        ])}
        setDb={() => {}}
        currentCompany={COMPANY}
      />
    );

    const row = screen.getByText(formatDateIn('2026-09-08', COMPANY)).closest('tr');
    expect(row).toBeTruthy();
    expect(row.textContent).toMatch(/12/);
    expect(row.textContent).toMatch(/6,300\.50/);
    expect(row.textContent).toMatch(/4,250\.50/);
    expect(row.textContent).toMatch(/Short/);
    expect(row.textContent).toMatch(/50/);
  });

  it('says a drawer that agreed with the till agreed', () => {
    render(
      <PosScreen
        db={dbWith([{ id: 1, companyId: 1, date: '2026-09-07', invoices: 4, total: 900, countedCash: 900, overShort: 0 }])}
        setDb={() => {}}
        currentCompany={COMPANY}
      />
    );

    expect(screen.getByText(formatDateIn('2026-09-07', COMPANY)).closest('tr').textContent).toMatch(/Tallied/);
  });

  it('leaves another company\'s till out of it', () => {
    render(
      <PosScreen
        db={dbWith([{ id: 1, companyId: 2, date: '2026-09-06', invoices: 9, total: 5000, countedCash: 5000, overShort: 0 }])}
        setDb={() => {}}
        currentCompany={COMPANY}
      />
    );

    expect(screen.queryByText('06/09/2026')).toBeNull();
    expect(screen.queryByText(/Recent day closes/i)).toBeNull();
  });
});


describe('cart discounts', () => {
  it('uses the same discounted number for a line, total and charge after recall', () => {
    const db = dbWith([]);
    db.items[0] = { ...db.items[0], name: 'Counter service', salePrice: 1250, gstRate: 0 };
    render(<PosScreen db={db} setDb={() => {}} currentCompany={COMPANY} />);
    fireEvent.click(screen.getByRole('button', { name: /Counter service/ }));
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Counter service quantity' }), { target: { value: 2 } });
    const charge = (amount) => screen.getByRole('button', { name: new RegExp(`^Charge .*${amount}`) });
    const discount = (percent) => fireEvent.change(screen.getByRole('spinbutton', { name: 'Counter service discount' }), { target: { value: percent } });
    expect(charge('2,500')).toBeInTheDocument();
    discount(10);
    expect(charge('2,250')).toBeInTheDocument();
    expect(screen.getAllByText(/2,250/).length).toBeGreaterThan(2);
    fireEvent.click(screen.getByRole('button', { name: 'Hold' }));
    fireEvent.click(screen.getByRole('button', { name: /Recall/ }));
    expect(charge('2,250')).toBeInTheDocument();
    discount(100);
    expect(charge('0\\b')).toBeInTheDocument();
    discount(0);
    expect(charge('2,500')).toBeInTheDocument();
  });
});

it('charges a recalled taxable item against the saved stock ID in this company', async () => {
  const db = dbWith([]);
  db.items = [
    { ...db.items[0], companyId: 2, backendItemId: 'other-stock' },
    { ...db.items[0], backendItemId: 'saved-stock', salePrice: 100, gstRate: 18 },
  ];
  const oldBranch = localStorage.getItem('activeBranchId');
  localStorage.setItem('activeBranchId', 'local-branch');
  vi.mocked(hasApiSession).mockReturnValue(true);
  vi.mocked(posCheckoutApi).mockRejectedValueOnce(new Error('Test only'));
  try {
    render(<PosScreen db={db} setDb={() => {}} currentCompany={COMPANY} />);
    fireEvent.click(screen.getByRole('button', { name: /Sugar 1kg/ }));
    fireEvent.change(screen.getByLabelText('Sugar 1kg discount'), { target: { value: '25' } });
    fireEvent.click(screen.getByRole('button', { name: 'Hold' }));
    fireEvent.click(screen.getByRole('button', { name: /Recall/ }));
    fireEvent.click(screen.getByRole('button', { name: /Charge ₹88.50/ }));
    await waitFor(() => expect(posCheckoutApi).toHaveBeenCalledTimes(1));
    expect(vi.mocked(posCheckoutApi).mock.calls[0][0]).toMatchObject({
      subtotal: 75, gstTotal: 13.5, total: 88.5,
      items: [{ itemId: 'saved-stock', quantity: 1, discountPct: 25, gstRate: 18 }],
    });
  } finally {
    vi.mocked(hasApiSession).mockReturnValue(false);
    if (oldBranch === null) localStorage.removeItem('activeBranchId');
    else localStorage.setItem('activeBranchId', oldBranch);
  }
});

it('recovers a recorded sale after reload without another checkout', async () => {
  const key = attemptKey(localStorage.getItem('activeOrgId'), 'recovery-branch');
  const oldBranch = localStorage.getItem('activeBranchId');
  localStorage.setItem('activeBranchId', 'recovery-branch');
  const before = vi.mocked(posCheckoutApi).mock.calls.length;
  try {
    rememberAttempt(key, 'recovery-test');
    vi.mocked(checkoutOutcome).mockResolvedValueOnce({ outcome: 'resolved', invoiceNumber: 'INV1', receiptNumber: 'RC1' });
    render(<PosScreen db={dbWith([])} setDb={() => {}} currentCompany={COMPANY} />);
    expect(await screen.findByText(/INV1 and receipt RC1/)).toBeInTheDocument();
    expect(checkoutOutcome).toHaveBeenCalledWith('recovery-test');
    expect(posCheckoutApi).toHaveBeenCalledTimes(before);
  } finally {
    sessionStorage.removeItem(key);
    if (oldBranch === null) localStorage.removeItem('activeBranchId');
    else localStorage.setItem('activeBranchId', oldBranch);
  }
});
