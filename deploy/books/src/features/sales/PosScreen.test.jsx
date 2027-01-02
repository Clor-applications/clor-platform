import { setAccessToken } from '../../api/accessToken';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';

vi.mock('../../api/masters', async importOriginal => ({
  ...await importOriginal(),
  createCustomer: vi.fn(),
}));

vi.mock('../../api/invoices', () => ({ createInvoiceApi: vi.fn() }));
vi.mock('../../api/purchaseDocs', () => ({ hasApiSession: vi.fn(() => false) }));

vi.mock('../../api/posCheckout', async importOriginal => ({
  ...await importOriginal(),
  posCheckoutApi: vi.fn(),
}));

vi.mock('./posOptions', async importOriginal => ({ ...await importOriginal(), posApi: vi.fn() }));

import * as http from '../../api/http';
import { posApi } from './posOptions';
import { createCustomer } from '../../api/masters';
import { posCheckoutApi } from '../../api/posCheckout';
import { hasApiSession } from '../../api/purchaseDocs';
import PosScreen from './PosScreen';
import { normalizeDB, buildLedgerStatement } from '../../data/db';
import { computeInventorySummaryByItemId } from '../../utils/inventory';

const COMPANY = { id: 1, name: 'Neev Kirana', state: 'Karnataka', gstEnabled: true };

const dbWith = () => ({
  companies: [COMPANY],
  items: [{ id: 11, companyId: 1, name: 'Sugar 1kg', salePrice: 55, gstRate: 5, unit: 'Nos' }],
  invoices: [],
});

async function renderConfigured(element, configuredTenders = ['CASH', 'UPI', 'CARD'], paymentOptions = []) {
  hasApiSession.mockReturnValue(true);
  posApi.mockResolvedValueOnce({
    settings: element.props.currentCompany.posSettings || {}, warehouses: element.props.db.warehouses || [],
    configuredTenders, paymentOptions,
  });
  try {
    const view = render(element);
    await screen.findByLabelText('Next invoice number');
    return view;
  } finally {
    hasApiSession.mockReturnValue(false);
  }
}

it('only shows mapped options even when their underlying type has no default ledger', async () => {
  await renderConfigured(<PosScreen db={dbWith()} setDb={vi.fn()} currentCompany={COMPANY} />,
    [], [{ id: 'qr', name: 'PhonePe', tender: 'UPI' }]);
  for (const name of ['Cash', 'Card', 'UPI']) expect(screen.queryByRole('button', { name })).toBeNull();
  expect(screen.getByRole('button', { name: 'PhonePe' })).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(screen.getByRole('button', { name: /Sugar 1kg/ }));
  expect(screen.getByRole('button', { name: /Charge/ })).toBeEnabled();
});

it('blocks checkout and links to setup when a location has no payment accounts', async () => {
  await renderConfigured(<PosScreen db={dbWith()} setDb={vi.fn()} currentCompany={COMPANY} />, []);
  fireEvent.click(screen.getByRole('button', { name: /Sugar 1kg/ }));
  expect(screen.queryByRole('group', { name: 'Payment method' })).toBeNull();
  expect(screen.getByRole('button', { name: /Charge/ })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Configure payment accounts' })).toBeEnabled();
});

it('opens POS billing with the active company and adds an item to the cart', async () => {
  const db = dbWith();
  db.items.push({ id: 12, companyId: 2, name: 'Other company item', salePrice: 10 });
  await renderConfigured(<PosScreen db={db} setDb={vi.fn()} currentCompany={COMPANY} />);

  expect(screen.getByLabelText('Next invoice number')).toBeTruthy();
  expect(screen.queryByText('Other company item')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /Sugar 1kg/ }));
  expect(screen.getByLabelText('Sugar 1kg quantity').value).toBe('1');
  expect(screen.getByRole('button', { name: /Charge/ }).disabled).toBe(false);
});

it('keeps customer, search, cart and payment method separate across bills and POS views', async () => {
  await renderConfigured(<PosScreen db={dbWith()} setDb={vi.fn()} currentCompany={COMPANY} />);
  const button = name => screen.getByRole('button', { name });
  expect(screen.queryByRole('button', { name: 'Dashboard' })).toBeNull();
  expect(screen.queryByText(/(?:cost|profit) centre/i)).toBeNull();
  fireEvent.change(screen.getByLabelText('Mobile no.'), { target: { value: '9123456780' } });
  fireEvent.change(screen.getByLabelText('Customer name'), { target: { value: 'Sample buyer' } });
  fireEvent.click(button(/Sugar 1kg/));
  fireEvent.click(button('Increase Sugar 1kg'));
  fireEvent.click(button('POS actions'));
  fireEvent.click(await screen.findByRole('button', { name: 'Dashboard' }));
  fireEvent.click(button('Back to billing'));
  expect(screen.getByLabelText('Sugar 1kg quantity').value).toBe('2');
  expect(screen.queryByRole('button', { name: /^(Hold|Recall)/ })).toBeNull();
  fireEvent.click(button('UPI'));
  fireEvent.change(screen.getByLabelText('Find item'), { target: { value: 'Sug' } });
  fireEvent.click(button('New bill'));
  expect(button('Bill 2').getAttribute('aria-pressed')).toBe('true');
  expect(button('Cash').getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByLabelText('Find item').value).toBe('');
  expect(screen.getByLabelText('Mobile no.').value).toBe('');
  expect(button(/Charge/).disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('Mobile no.'), { target: { value: '9123456000' } });
  fireEvent.click(button(/Sugar 1kg/));
  fireEvent.click(button('New bill'));
  fireEvent.click(button('Bill 1 · Sample buyer'));
  expect(screen.getByLabelText('Find item').value).toBe('Sug');
  expect(button('UPI').getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByLabelText('Customer name').value).toBe('Sample buyer');
  expect(screen.getByLabelText('Mobile no.').value).toBe('9123456780');
  expect(screen.getByLabelText('Sugar 1kg quantity').value).toBe('2');
  fireEvent.click(button('Bill 2 · 6000'));
  expect(screen.getByLabelText('Sugar 1kg quantity').value).toBe('1');
  expect(screen.getByLabelText('Customer name').value).toBe('');
  expect(screen.getByLabelText('Mobile no.').value).toBe('9123456000');
});

it('cancels only the selected bill and leaves an empty counter after closing the last one', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true);
  try {
    render(<PosScreen db={dbWith()} setDb={vi.fn()} currentCompany={COMPANY} />);
    const click = name => fireEvent.click(screen.getByRole('button', { name }));
    click(/Sugar 1kg/);
    click('New bill');
    click('Cancel bill');
    expect(screen.queryByText('Bill 2')).toBeNull();
    expect(confirm).not.toHaveBeenCalled();
    click('Cancel bill');
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(screen.getByLabelText('Sugar 1kg quantity').value).toBe('1');
    click('Cancel bill');
    await screen.findByText('Cart is empty');
    expect(screen.getByRole('button', { name: 'Bill 1' })).toBeTruthy();
    click('New bill');
    expect(screen.getByRole('button', { name: 'Bill 2' })).toBeTruthy();
  } finally {
    confirm.mockRestore();
  }
});

it('charges only the chosen bill, retaining the original retry ID across a different sale', async () => {
  const setDb = vi.fn();
  const originalBranch = localStorage.getItem('activeBranchId');
  const print = vi.spyOn(window, 'open').mockReturnValue(null);
  const sale = {
    invoice: { id: 5, number: 'POS-5', status: 'Paid', paidAmount: 57.76 },
    payment: { id: 6, number: 'R-6', amount: 57.76 },
    allocation: { amount: 57.76 },
  };
  try {
    localStorage.setItem('activeBranchId', 'shop');
    await renderConfigured(<PosScreen db={dbWith()} setDb={setDb} currentCompany={COMPANY} />);
    hasApiSession.mockReturnValue(true);
    posCheckoutApi.mockRejectedValueOnce(new Error('Lost response'))
      .mockResolvedValueOnce(sale).mockRejectedValueOnce(new Error('Offline'));
    const click = name => fireEvent.click(screen.getByRole('button', { name }));
    fireEvent.change(screen.getByLabelText('Customer name'), { target: { value: 'First' } });
    click(/Sugar 1kg/);
    click('UPI');
    click(/Charge/);
    await waitFor(() => expect(screen.getByText('New bill').disabled).toBe(false));
    expect(posCheckoutApi).toHaveBeenCalledTimes(1);
    click('New bill');
    fireEvent.change(screen.getByLabelText('Customer name'), { target: { value: 'Second' } });
    click(/Sugar 1kg/);
    click(/Charge/);
    await waitFor(() => expect(screen.queryByText('Bill 2 · Second')).toBeNull());
    expect(screen.getByLabelText('Customer name').value).toBe('First');
    click(/Charge/);
    await waitFor(() => expect(screen.getByText('New bill').disabled).toBe(false));
    const [first, second, retry] = posCheckoutApi.mock.calls.map(([payload]) => payload);
    expect(first).toMatchObject({ customerName: 'First', tender: 'UPI' });
    expect(second).toMatchObject({ customerName: 'Second', tender: 'CASH' });
    expect(second.checkoutId).not.toBe(first.checkoutId);
    expect(retry.checkoutId).toBe(first.checkoutId);
    expect(setDb).toHaveBeenCalledTimes(1);
  } finally {
    if (originalBranch == null) localStorage.removeItem('activeBranchId');
    else localStorage.setItem('activeBranchId', originalBranch);
    hasApiSession.mockReturnValue(false);
    posCheckoutApi.mockReset();
    print.mockRestore();
  }
});

it('shows the warehouse balance, flags depleted stock and skips untracked items', () => {
  const db = dbWith();
  db.items[0] = { ...db.items[0], type: 'Goods', openingWarehouseId: 'A', openingQty: 5 };
  db.items.push(
    { id: 12, companyId: 1, type: 'Goods', salePrice: 10, name: 'Tea', openingWarehouseId: 'B', openingQty: 4 },
    { id: 13, companyId: 1, type: 'Service', salePrice: 20, name: 'Repairs' },
    { id: 14, companyId: 1, type: 'Goods', salePrice: 5, name: 'Packing', trackInventory: false },
  );
  const stockDb = { ...db, invoices: [{ companyId: 1, date: '2025-01-01', warehouseId: 'A',
    status: 'Paid', items: [{ itemId: '11', quantity: 2 }] }] };
  db.warehouses = [{ id: 'A', branchId: 'shop', name: 'Main' }];
  render(<PosScreen branchId="shop" db={db} stockDb={stockDb} setDb={vi.fn()} currentCompany={COMPANY} />);
  expect(screen.getByRole('button', { name: /Sugar 1kg/ }).textContent).toContain('Available 3 Nos');
  expect(screen.getByRole('button', { name: /Tea/ }).classList.contains('pos-sold-out')).toBe(true);
  expect(screen.getAllByText('Out of stock')).toHaveLength(1);
  expect(screen.getByRole('button', { name: /Tea/ })).toBeDisabled();
  const scan = screen.getByLabelText('Find item');
  fireEvent.change(scan, { target: { value: 'Tea' } });
  fireEvent.keyDown(scan, { key: 'Enter' });
  expect(screen.queryByLabelText('Tea quantity')).toBeNull();
  expect(screen.getByRole('button', { name: /Repairs/ })).toBeEnabled();
});

it('creates a registered customer through the regular form, links checkout and resets the last bill', async () => {
  const db = { ...dbWith(), customers: [], chartOfAccounts: [], accountTypes: [],
    accountGroups: [{ id: 1, companyId: 1, name: 'Sundry Debtors' }] };
  const user = userEvent.setup();
  const setDb = vi.fn();
  const print = vi.spyOn(window, 'open').mockReturnValue(null);
  const previous = localStorage.getItem('activeBranchId');
  createCustomer.mockRejectedValueOnce(new Error('Offline'))
    .mockResolvedValueOnce({ party: { id: 'customer-1', code: '200000' } });
  try {
    localStorage.setItem('activeBranchId', 'shop');
    await renderConfigured(<PosScreen db={db} setDb={setDb} currentCompany={{ ...COMPANY, gstEnabled: true, gstin: '29ABCDE1234F1Z5' }} />);
    const button = name => screen.getByRole('button', { name });
    fireEvent.change(screen.getByLabelText('Mobile no.'), { target: { value: '9123456780' } });
    fireEvent.change(screen.getByLabelText('Customer name'), { target: { value: 'Sample traders' } });
    fireEvent.click(button(/Sugar 1kg/));
    await user.click(button('Add customer'));
    expect(screen.getByPlaceholderText('Enter customer name').value).toBe('Sample traders');
    fireEvent.change(screen.getByPlaceholderText('Enter 15 digit GSTIN'), { target: { value: '27ABCDE1234F1Z5' } });
    const state = screen.getByLabelText('State, address 1');
    if (state.tagName === 'SELECT') await user.selectOptions(state, 'Maharashtra');
    else {
      await user.click(state);
      await user.click((await screen.findAllByRole('option')).find(o => o.textContent.includes('Maharashtra')));
    }
    const form = screen.getByPlaceholderText('Enter customer name').closest('form');
    fireEvent.submit(form);
    await waitFor(() => expect(createCustomer).toHaveBeenCalledTimes(1));
    expect(setDb).not.toHaveBeenCalled();
    expect(screen.getByPlaceholderText('Enter customer name').value).toBe('Sample traders');
    fireEvent.submit(form);
    await screen.findByText('GSTIN 27ABCDE1234F1Z5');
    expect(createCustomer.mock.calls[0][0].phone).toBe('9123456780');
    expect(screen.getByLabelText('Sugar 1kg quantity').value).toBe('1');
    hasApiSession.mockReturnValue(true);
    posCheckoutApi.mockResolvedValueOnce({
      invoice: { id: 5, number: 'POS-5', status: 'Paid', paidAmount: 57.75 },
      payment: { id: 6, number: 'R-6', amount: 57.75 }, allocation: { amount: 57.75 },
    });
    fireEvent.click(button(/Charge/));
    await screen.findByText('Cart is empty');
    expect(posCheckoutApi.mock.calls[0][0]).toMatchObject({
      customerId: 'customer-1', customerName: 'Sample traders', customerMobile: '9123456780',
      taxType: 'IGST', igstTotal: 2.75, cgstTotal: 0, sgstTotal: 0,
    });
    expect(button('Bill 1')).toBeTruthy();
    fireEvent.click(button('New bill'));
    expect(button('Bill 2')).toBeTruthy();
  } finally {
    if (previous == null) localStorage.removeItem('activeBranchId');
    else localStorage.setItem('activeBranchId', previous);
    hasApiSession.mockReturnValue(false);
    posCheckoutApi.mockReset();
    print.mockRestore();
  }
});

it('keeps odd paise in the charge even with whole-number company settings and refuses a zero bill', async () => {
  await renderConfigured(<PosScreen db={dbWith()} setDb={vi.fn()} currentCompany={{ ...COMPANY, decimalPlaces: 0 }} />);
  fireEvent.click(screen.getByRole('button', { name: /Sugar 1kg/ }));
  expect(screen.getByRole('button', { name: /Charge/ })).toHaveTextContent('57.75');
  fireEvent.change(screen.getByLabelText('Sugar 1kg discount'), { target: { value: '100' } });
  expect(screen.getByRole('button', { name: /Charge/ })).toBeDisabled();
});

it('honours the GST setting for the selected location', async () => {
  const db = dbWith();
  db.branches = [{ id: 'shop', name: 'Shop', state: 'Kerala' }];
  const company = { ...COMPANY, profile: { taxCompliances: { gstEnabled: true, gstRegistrations: [
    { state: 'Karnataka', status: 'Active', primary: true }, { state: 'Kerala', status: 'Inactive' },
  ] } } };
  await renderConfigured(<PosScreen branchId="shop" db={db} setDb={vi.fn()} currentCompany={company} />);
  fireEvent.click(screen.getByRole('button', { name: /Sugar 1kg/ }));
  expect(screen.getByRole('button', { name: /Charge/ })).toHaveTextContent('55.00');
});

it('rechecks stock after editing quantity and returning to a parked bill', async () => {
  const db = dbWith();
  Object.assign(db.items[0], { type: 'Goods', openingWarehouseId: 'A', openingQty: 2 });
  db.warehouses = [{ id: 'A', branchId: 'shop', name: 'Shop' }];
  const props = { branchId: 'shop', db, currentCompany: COMPANY, setDb: vi.fn() };
  hasApiSession.mockReturnValue(true);
  posApi.mockResolvedValueOnce({ settings: { warehouseId: 'A' }, warehouses: db.warehouses, configuredTenders: ['CASH'] });
  try {
    const { rerender } = render(<PosScreen {...props} />);
    await screen.findByLabelText('Next invoice number');
    const button = name => screen.getByRole('button', { name });
    fireEvent.click(button(/Sugar 1kg/));
    fireEvent.change(screen.getByLabelText('Sugar 1kg quantity'), { target: { value: '3' } });
    expect(button(/Charge/)).toBeDisabled();
    fireEvent.click(screen.getByLabelText('Decrease Sugar 1kg'));
    expect(button(/Charge/)).toBeEnabled();
    fireEvent.click(screen.getByText('New bill'));
    rerender(<PosScreen {...props} stockDb={{ ...db, invoices: [{ companyId: 1, date: '2025-01-01',
      warehouseId: 'A', status: 'Paid', items: [{ itemId: '11', quantity: 1 }] }] }} />);
    fireEvent.click(button(/^Bill 1/));
    expect(screen.getByText('Sugar 1kg available: 1')).toBeVisible();
    expect(button(/Charge/)).toBeDisabled();
    fireEvent.click(button(/Charge/));
    expect(posCheckoutApi).not.toHaveBeenCalled();
  } finally {
    hasApiSession.mockReturnValue(false);
  }
});

it('updates the charge for scanned quantities, edited rates and discounts before GST', async () => {
  const db = dbWith();
  db.items[0].barcode = '123456';
  await renderConfigured(<PosScreen db={db} setDb={vi.fn()} currentCompany={COMPANY} />);
  const scan = screen.getByLabelText('Find item');
  for (let i = 0; i < 2; i++) {
    fireEvent.change(scan, { target: { value: '123456' } });
    fireEvent.keyDown(scan, { key: 'Enter' });
  }
  expect(screen.getByLabelText('Sugar 1kg quantity').value).toBe('2');
  fireEvent.change(screen.getByLabelText('Sugar 1kg rate'), { target: { value: '100' } });
  fireEvent.change(screen.getByLabelText('Sugar 1kg discount'), { target: { value: '20' } });
  expect(screen.getByRole('button', { name: /Charge/ }).textContent).toContain('168.00');
  fireEvent.click(screen.getByRole('button', { name: 'UPI' }));
  expect(screen.getByRole('button', { name: 'UPI' }).getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(screen.getByLabelText('Remove Sugar 1kg'));
  expect(screen.getByRole('button', { name: /Charge/ }).disabled).toBe(true);
});

it('keeps day close, sessions and manual numbering out of the till', async () => {
  const db = { ...dbWith(), posDayCloses: [{ id: 1, companyId: 1, date: '2026-09-08' }] };
  await renderConfigured(<PosScreen db={db} setDb={vi.fn()} currentCompany={COMPANY} />);
  expect(screen.queryByLabelText('POS numbering settings')).toBeNull();
  expect(screen.queryByLabelText('POS Sale number series')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'POS actions' }));
  expect(screen.getByRole('button', { name: 'Transactions' })).toBeTruthy();
  expect(screen.queryByText(/day close|close day|sessions|transaction series/i)).toBeNull();
});

it('stops incomplete or invalid mobile input before checkout or customer creation', async () => {
  await renderConfigured(<PosScreen db={dbWith()} setDb={vi.fn()} currentCompany={COMPANY} />);
  const mobile = screen.getByLabelText('Mobile no.');
  expect(mobile.maxLength).toBe(10);
  expect(mobile.minLength).toBe(10);
  expect(mobile.checkValidity()).toBe(true);
  expect(fireEvent.paste(mobile, { clipboardData: { getData: () => '919876543210' } })).toBe(false);
  for (const value of ['98765A3210', '98765432101']) {
    fireEvent.change(mobile, { target: { value } });
    expect(mobile.value).toBe('');
  }
  fireEvent.change(mobile, { target: { value: '012345678' } });
  expect(mobile.checkValidity()).toBe(false);
  expect(screen.getByRole('button', { name: 'Add customer' }).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: /Sugar 1kg/ }));
  fireEvent.click(screen.getByRole('button', { name: /Charge/ }));
  expect(posCheckoutApi).not.toHaveBeenCalled();
  fireEvent.change(mobile, { target: { value: '0123456789' } });
  expect(mobile.checkValidity()).toBe(true);
  expect(screen.getByRole('button', { name: 'Add customer' }).disabled).toBe(false);
});

it('finishes one mobile lookup while the customer master refreshes and charges the saved customer', async () => {
  const customer = { id: 9, companyId: 1, backendPartyId: 'buyer', phone: '9876543210', name: 'Saved buyer' };
  const db = { ...dbWith(), customers: [customer] };
  const props = { branchId: 'shop', currentCompany: COMPANY, setDb: vi.fn() };
  const { rerender } = await renderConfigured(<PosScreen {...props} db={db} />);
  hasApiSession.mockReturnValue(true);
  vi.useFakeTimers();
  try {
    let resolve;
    posApi.mockClear().mockReturnValueOnce(new Promise(done => { resolve = done; }));
    fireEvent.click(screen.getByRole('button', { name: /Sugar 1kg/ }));
    fireEvent.change(screen.getByLabelText('Mobile no.'), { target: { value: customer.phone } });
    for (let i = 0; i < 5; i++) {
      await act(() => vi.advanceTimersByTimeAsync(100));
      rerender(<PosScreen {...props} db={{ ...db, customers: [{ ...customer }] }} />);
    }
    expect(posApi).toHaveBeenCalledTimes(1);
    expect(posApi).toHaveBeenCalledWith('customer-lookup', { mobile: customer.phone }, 'POST', 'shop');
    await act(async () => resolve({ customers: [{ backendPartyId: 'buyer', mobile: customer.phone, name: 'Updated buyer' }] }));
    expect(screen.getByLabelText('Customer name')).toHaveValue('Updated buyer');
    const charge = screen.getByRole('button', { name: /Charge/ });
    expect(charge).toBeEnabled();
    posCheckoutApi.mockRejectedValueOnce(new Error('Offline'));
    await act(async () => { fireEvent.click(charge); });
    expect(posCheckoutApi).toHaveBeenCalledWith(expect.objectContaining({
      customerId: 'buyer', customerName: 'Updated buyer', customerMobile: customer.phone,
    }));
  } finally {
    vi.useRealTimers();
    hasApiSession.mockReturnValue(false);
    posApi.mockReset();
    posCheckoutApi.mockReset();
  }
});

it('allows retry after a stalled lookup and ignores its late response', async () => {
  await renderConfigured(<PosScreen branchId="shop" db={dbWith()} setDb={vi.fn()} currentCompany={COMPANY} />);
  hasApiSession.mockReturnValue(true);
  vi.useFakeTimers();
  try {
    let resolve;
    const mobile = '9876543210';
    posApi.mockReturnValueOnce(new Promise(done => { resolve = done; }))
      .mockResolvedValueOnce({ customers: [{ backendPartyId: 'buyer', mobile, name: 'Correct buyer' }] });
    fireEvent.click(screen.getByRole('button', { name: /Sugar 1kg/ }));
    fireEvent.change(screen.getByLabelText('Mobile no.'), { target: { value: mobile } });
    await act(() => vi.advanceTimersByTimeAsync(8500));
    fireEvent.click(screen.getByRole('button', { name: 'Retry customer lookup' }));
    await act(() => vi.advanceTimersByTimeAsync(300));
    await act(async () => resolve({ customers: [] }));
    expect(screen.getByLabelText('Customer name')).toHaveValue('Correct buyer');
    expect(screen.getByRole('button', { name: /Charge/ })).toBeEnabled();
    expect(posCheckoutApi).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
    hasApiSession.mockReturnValue(false);
    posApi.mockReset();
  }
});

it('uses the shared customer master, excludes other companies, and opens the full form before charging an unknown mobile', async () => {
  const db = dbWith();
  db.customers = [
    { id: 5, companyId: 1, backendPartyId: 'retail', displayName: 'Retail customer', mobile: '+91 98765 43210', rewardBalance: 12 },
    { id: 6, companyId: 2, backendPartyId: 'other', displayName: 'Elsewhere', mobile: '9876543210' },
  ];
  await renderConfigured(<PosScreen db={db} setDb={vi.fn()} currentCompany={{ ...COMPANY, posSettings: { rewards: true, spend: 50, points: 3 } }} />);
  const mobile = screen.getByLabelText('Mobile no.');
  fireEvent.change(mobile, { target: { value: '9876543210' } });
  expect(screen.getByLabelText('Customer name').value).toBe('Retail customer');
  expect(screen.getByText('12')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /Sugar 1kg/ }));
  expect(screen.getByText('+3 on this bill')).toBeTruthy();
  fireEvent.change(mobile, { target: { value: '9999900000' } });
  expect(screen.getByLabelText('Customer name').value).toBe('');
  fireEvent.click(screen.getByRole('button', { name: /Charge/ }));
  expect(await screen.findByPlaceholderText('Enter customer name')).toBeTruthy();
  expect(posCheckoutApi).not.toHaveBeenCalled();
});

it('shows one location workspace and includes sales from all former terminals', async () => {
  const branch = { id: 'long', name: 'Doddaballapur Industrial Area Main Showroom and Service Centre' };
  const company = { ...COMPANY, posSettings: { terminals: [{ code: 'front' }, { code: 'back' }] } };
  const invoices = ['front', 'back'].map((code, i) => ({ id: i + 1, companyId: 1, posSale: true,
    branchId: branch.id, posTerminalCode: code, number: 'POS-' + (i + 1), total: 100, date: '2026-06-10' }));
  const db = { ...dbWith(), branches: [branch], invoices };
  await renderConfigured(<PosScreen db={db} branchId={branch.id} onBranchChange={vi.fn()} setDb={vi.fn()} currentCompany={company} />);
  expect(screen.getByLabelText('Location')).toHaveAttribute('title', branch.name);
  expect(screen.queryByLabelText('POS terminal')).toBeNull();
  const button = name => screen.getByRole('button', { name });
  fireEvent.click(button('POS actions'));
  fireEvent.click(button('Transactions'));
  expect(screen.queryByLabelText('Filter terminal')).toBeNull();
  expect(screen.queryByRole('columnheader', { name: 'POS' })).toBeNull();
  expect(button('POS-1')).toBeTruthy();
  expect(button('POS-2')).toBeTruthy();
  fireEvent.click(button('POS actions'));
  fireEvent.click(button('Settings'));
  expect(screen.queryByText(/terminal/i)).toBeNull();
});

it('keeps custom fields and payment choices separate across open bills', async () => {
  const company = { ...COMPANY, posSettings: {
    fields: [{ id: 'field_1', label: 'Table', type: 'text', required: true }] } };
  await renderConfigured(<PosScreen db={dbWith()} setDb={vi.fn()} currentCompany={company} />);
  const table = () => screen.getByRole('textbox', { name: /Table/ });
  const button = name => screen.getByRole('button', { name });
  fireEvent.change(table(), { target: { value: '11' } });
  fireEvent.click(button('Card'));
  fireEvent.click(button(/Sugar 1kg/));
  fireEvent.click(button('New bill'));
  expect(table().value).toBe('');
  expect(button('Cash')).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(button('Bill 1'));
  expect(table().value).toBe('11');
  expect(button('Card')).toHaveAttribute('aria-pressed', 'true');
});

it('hides depleted products from both the cards and barcode scanner and keeps services', () => {
  const db = dbWith();
  db.items[0] = { ...db.items[0], type: 'Goods', code: 'S1', barcode: '1234', openingQty: 0 };
  db.items.push({ id: 2, companyId: 1, name: 'Repair', type: 'Service', salePrice: 10 });
  db.warehouses = [{ id: 'A', branchId: 'shop', name: 'Store' }];
  render(<PosScreen branchId="shop" db={db} setDb={vi.fn()} currentCompany={{ ...COMPANY, posSettings: { showSoldOut: false } }} />);
  expect(screen.queryByText('Sugar 1kg')).toBeNull();
  expect(screen.getByText('Repair')).toBeTruthy();
  const scanner = screen.getByLabelText('Find item');
  fireEvent.change(scanner, { target: { value: '1234' } });
  fireEvent.keyDown(scanner, { key: 'Enter' });
  expect(screen.getByRole('button', { name: /Charge/ }).disabled).toBe(true);
});

it('switches only between active locations and requires a valid warehouse for stock', () => {
  const db = dbWith();
  Object.assign(db.items[0], { type: 'Goods', openingWarehouseId: 'other', openingQty: 1 });
  db.branches = [{ id: 'shop', name: 'Shop' }, { id: 'ho', name: 'Head office' }, { id: 'old', name: 'Old', isActive: false }];
  db.warehouses = [{ id: 'other', name: 'HO Store', branchId: 'ho' }, { id: 'disabled', name: 'Closed', branchId: 'shop', isActive: false }];
  const onBranchChange = vi.fn();
  const props = { db, onBranchChange, setDb: vi.fn(), currentCompany: COMPANY };
  const { rerender } = render(<PosScreen {...props} branchId="shop" />);
  expect(screen.queryByText('Old')).toBeNull();
  expect(screen.getByLabelText('Location').closest('header')).toBeTruthy();
  expect(screen.queryByLabelText('Warehouse')).toBeNull();
  expect(screen.queryByText('HO Store')).toBeNull();
  expect(screen.getByRole('button', { name: /Sugar 1kg/ }).disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('Location'), { target: { value: 'ho' } });
  expect(onBranchChange).toHaveBeenCalledWith('ho');
  rerender(<PosScreen {...props} branchId="ho" />);
  expect(screen.queryByText('Open POS settings')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /Sugar 1kg/ }));
  fireEvent.click(screen.getByText('New bill'));
  fireEvent.change(screen.getByLabelText('Location'), { target: { value: 'shop' } });
  expect(onBranchChange).toHaveBeenCalledTimes(1);
});

it('deducts only a successful sale once from the location warehouse', async () => {
  const db = dbWith();
  Object.assign(db.items[0], { type: 'Goods', backendItemId: 'sugar', openingQty: 5, openingWarehouseId: 'A' });
  db.branches = [{ id: 'shop', name: 'Shop' }];
  db.warehouses = ['A', 'B'].map(id => ({ id, name: 'Shelf ' + id, branchId: 'shop' }));
  db.bills = [{ companyId: 1, warehouseId: 'B', date: '2026-01-01', status: 'Paid', items: [{ itemId: '11', quantity: 8 }] }];
  const setDb = vi.fn();
  const print = vi.spyOn(window, 'open').mockReturnValue(null);
  try {
    const company = { ...COMPANY, posSettings: { warehouseId: 'B' } };
    await renderConfigured(<PosScreen branchId="shop" db={db} setDb={setDb} currentCompany={company} />);
    const button = name => screen.getByRole('button', { name });
    expect(button(/^Sugar 1kg/).textContent).toContain('Available 8 Nos');
    fireEvent.click(button(/^Sugar 1kg/));
    hasApiSession.mockReturnValue(true);
    posCheckoutApi.mockRejectedValueOnce(new Error('Lost response')).mockResolvedValueOnce({
      replayed: true, invoice: { id: 'paid', status: 'Paid', number: 'POS-3', paidAmount: 57.75 },
      payment: { id: 'pay', number: 'R-3', amount: 57.75 }, allocation: { amount: 57.75 },
    });
    fireEvent.click(button(/Charge/));
    await waitFor(() => expect(button(/Charge/).disabled).toBe(false));
    expect(setDb).not.toHaveBeenCalled();
    expect(screen.queryByRole('combobox', { name: 'Warehouse' })).toBeNull();
    fireEvent.click(button(/Charge/));
    await waitFor(() => expect(setDb).toHaveBeenCalledTimes(1));
    expect(posCheckoutApi.mock.calls[1][0]).toMatchObject({ branchId: 'shop', warehouseId: 'B',
      checkoutId: posCheckoutApi.mock.calls[0][0].checkoutId, total: 57.75, gstTotal: 2.75, cgstTotal: 1.38, sgstTotal: 1.37,
      items: [{ backendItemId: 'sugar', quantity: 1, lineTotal: 57.75 }] });
    expect(posCheckoutApi.mock.calls[1][0]).not.toHaveProperty('terminalCode');
    const apply = setDb.mock.calls[0][0];
    const saved = apply(db);
    expect(saved.invoices[0]).toMatchObject({ branchId: 'shop', warehouseId: 'B' });
    const balance = warehouseId => computeInventorySummaryByItemId({ db: saved, companyId: 1, warehouseId }).get('11').closingQty;
    expect(balance('A')).toBe(5);
    expect(balance('B')).toBe(7);
    expect(apply(saved).invoices).toHaveLength(1);
  } finally {
    hasApiSession.mockReturnValue(false);
    posCheckoutApi.mockReset();
    print.mockRestore();
  }
});

it('assigns the warehouse under General, limits it to this location and protects open bills', async () => {
  const db = dbWith();
  db.branches = [{ id: 'store', name: 'Shop' }];
  db.warehouses = [{ id: 'A', name: 'A store', branchId: 'store' }, { id: 'B', name: 'B store', branchId: 'store' },
    { id: 'C', name: 'Other location', branchId: 'other' }];
  Object.assign(db.items[0], { type: 'Goods', openingWarehouseId: 'B', openingQty: 8 });
  posApi.mockImplementationOnce(async (_, settings) => ({ settings }));
  render(<PosScreen branchId="store" db={db} setDb={vi.fn()} currentCompany={COMPANY} />);
  const button = name => screen.getByRole('button', { name });
  expect(button(/Sugar 1kg/).disabled).toBe(true);
  fireEvent.click(button('Open POS settings'));
  const select = screen.getByRole('combobox', { name: 'Warehouse' });
  expect(screen.queryByText('Other location')).toBeNull();
  fireEvent.change(select, { target: { value: 'B' } });
  fireEvent.click(button('Save POS settings'));
  await waitFor(() => expect(button('Save POS settings').disabled).toBe(false));
  expect(posApi).toHaveBeenCalledWith('settings', expect.objectContaining({ warehouseId: 'B' }), 'PUT', 'store');
  fireEvent.click(button('Back to billing'));
  expect(screen.queryByLabelText('Warehouse')).toBeNull();
  expect(button(/Sugar 1kg/).textContent).toContain('Available 8 Nos');
  fireEvent.click(button(/Sugar 1kg/));
  fireEvent.click(button('POS actions'));
  fireEvent.click(await screen.findByRole('button', { name: 'Settings' }));
  expect(screen.getByRole('combobox', { name: 'Warehouse' }).disabled).toBe(true);
});

it('does not replace an inaccessible warehouse with a different one', () => {
  const db = dbWith();
  db.warehouses = [{ id: 'A', name: 'Available', branchId: 'shop' }];
  db.items[0].type = 'Goods';
  const company = { ...COMPANY, posSettings: { warehouseId: 'closed' } };
  render(<PosScreen branchId="shop" db={db} setDb={vi.fn()} currentCompany={company} />);
  expect(screen.getByRole('button', { name: /Sugar 1kg/ }).disabled).toBe(true);
  expect(screen.getByText('Open POS settings')).toBeTruthy();
});

it('sends the named payment option only for the bill that selected it', async () => {
  hasApiSession.mockReturnValue(true);
  posApi.mockResolvedValueOnce({ settings: {}, configuredTenders: ['CASH', 'UPI', 'CARD'], paymentOptions: [{ id: 'option1', name: 'PhonePe', tender: 'UPI' }] });
  posCheckoutApi.mockClear().mockRejectedValueOnce(new Error('Offline'));
  try {
    render(<PosScreen branchId="shop" db={dbWith()} setDb={vi.fn()} currentCompany={COMPANY} />);
    const button = name => screen.getByRole('button', { name });
    await screen.findByRole('button', { name: 'PhonePe' });
    fireEvent.click(button(/Sugar 1kg/));
    fireEvent.click(button('PhonePe'));
    expect(button('UPI')).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(button('New bill'));
    expect(button('PhonePe')).toHaveAttribute('aria-pressed', 'false');
    expect(button('Cash')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(button(/^Bill 1/));
    expect(button('PhonePe')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(button(/Charge/));
    await waitFor(() => expect(posCheckoutApi).toHaveBeenCalledWith(expect.objectContaining({
      tender: 'UPI', paymentOptionId: 'option1', branchId: 'shop',
    })));
    await waitFor(() => expect(button('New bill').disabled).toBe(false));
    fireEvent.click(button('Card'));
    expect(button('PhonePe')).toHaveAttribute('aria-pressed', 'false');
  } finally {
    hasApiSession.mockReturnValue(false);
    posCheckoutApi.mockReset();
  }
});

it('uses the location default despite a saved manual selection and refreshes after charging', async () => {
  const previous = ['activeOrgId'].map(k => [k, localStorage.getItem(k)]);
  const api = vi.spyOn(http, 'apiFetch')
    .mockResolvedValueOnce({ number: 'POS-2627-00001' })
    .mockResolvedValue({ number: 'POS-2627-00003' });
  const company = { ...COMPANY, posSettings: { autoPrint: false }, docSettings: {
    numberingByBranch: { shop: { pos: { serverId: 'pos2', prefix: 'EXP-', locationSpecific: true } } },
    numberingSeries: { pos: [{ id: 'extra', branchId: 'shop', serverId: 'pos2', name: 'Express', prefix: 'EXP-' }] },
  } };
  const db = dbWith();
  const setDb = vi.fn();
  try {
    localStorage.setItem('activeOrgId', 'org1');
    setAccessToken('mock');
    hasApiSession.mockReturnValue(true);
    const real = await vi.importActual('./posOptions');
    posApi.mockResolvedValueOnce({ settings: company.posSettings, configuredTenders: ['CASH'] })
      .mockImplementation(real.posApi);
    posCheckoutApi.mockReset().mockResolvedValueOnce({
      invoice: { id: 'paid', status: 'Paid', number: 'POS-2627-00002', paidAmount: 57.75 },
      payment: { id: 'pay', number: 'R-3', amount: 57.75 }, allocation: { amount: 57.75 },
    });
    const props = { branchId: 'shop', db, currentCompany: company, setDb };
    render(<PosScreen {...props} />);
    const preview = () => screen.getByRole('status', { name: 'Next invoice number' });
    await waitFor(() => expect(preview()).toHaveTextContent('POS-2627-00001'));
    expect(api).toHaveBeenCalledWith(expect.stringMatching(/^\/orgs\/org1\/pos\/next-invoice\?date=[0-9-]+$/),
      expect.objectContaining({ headers: { 'x-branch-id': 'shop' }, skipWarehouseHeader: true }));
    fireEvent.click(screen.getByRole('button', { name: /Sugar 1kg/ }));
    fireEvent.click(screen.getByRole('button', { name: /Charge/ }));
    await waitFor(() => expect(preview()).toHaveTextContent('POS-2627-00003'));
    expect(posCheckoutApi.mock.calls[0][0]).not.toHaveProperty('seriesId');
    expect(posCheckoutApi.mock.calls[0][0]).not.toHaveProperty('number');
  } finally {
    api.mockRestore();
    posApi.mockReset();
    hasApiSession.mockReturnValue(false);
    posCheckoutApi.mockReset();
    setAccessToken(null);
    for (const [key, value] of previous) {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    }
  }
});


it('links the walk-in sale and receipt to one customer ledger immediately', async () => {
  const db = { ...dbWith(), chartOfAccounts: [], customers: [], payments: [] };
  const setDb = vi.fn();
  const automaticCustomer = { id: 'walk-in', name: 'Walk-in Customer', code: 'CU01' };
  const company = { ...COMPANY, posSettings: { autoPrint: false } };
  await renderConfigured(<PosScreen branchId="shop" db={db} setDb={setDb} currentCompany={company} />);
  hasApiSession.mockReturnValue(true);
  try {
    posCheckoutApi.mockResolvedValueOnce({
      invoice: { id: 'sale', number: 'POS-1', status: 'Paid', paidAmount: 57.75,
        customerId: automaticCustomer.id, customerName: automaticCustomer.name, automaticCustomer },
      payment: { id: 'pay', number: 'R-1', amount: 57.75 }, allocation: { amount: 57.75 },
    });
    fireEvent.click(screen.getByRole('button', { name: /Sugar 1kg/ }));
    fireEvent.click(screen.getByRole('button', { name: /Charge/ }));
    await waitFor(() => expect(setDb).toHaveBeenCalledTimes(1));
    const apply = setDb.mock.calls[0][0];
    const saved = normalizeDB(apply(db));
    expect(saved.customers).toHaveLength(1);
    const party = saved.customers[0];
    expect(party.backendPartyId).toBe('walk-in');
    expect(saved.invoices[0].customerId).toBe(party.id);
    expect(saved.payments[0].customerId).toBe(party.id);
    const statement = buildLedgerStatement(saved, 1, party.accountId);
    expect(statement.account.name).toBe('Walk-in Customer');
    // Before journal sync the statement breaks the debit into sales, CGST and SGST.
    const totals = statement.rows.reduce((byVoucher, row) => {
      byVoucher[row.voucherNo] = (byVoucher[row.voucherNo] || 0) + Math.round(100 * (row.debit - row.credit));
      return byVoucher;
    }, {});
    expect(totals).toEqual({ 'POS-1': 5775, 'R-1': -5775 });
    expect(apply(saved)).toBe(saved);
  } finally {
    posCheckoutApi.mockReset();
    hasApiSession.mockReturnValue(false);
  }
});

it('changes the POS series for the location under General and protects open bills', async () => {
  const previous = ['activeOrgId'].map(k => [k, localStorage.getItem(k)]);
  const invoiceSeries = () => screen.getByRole('combobox', { name: 'Invoice series' });
  const button = name => screen.getByRole('button', { name });
  const preview = () => screen.getByRole('status', { name: 'Next invoice number' });
  const series = [{ id: 'a', name: 'Standard', isDefault: true }, { id: 'b', name: 'Express' }];
  const db = { ...dbWith(), branches: [{ id: 'shop', name: 'Shop' }], customers: [
    { companyId: 1, backendPartyId: 'shared', name: 'Retail counter' },
    { companyId: 1, backendPartyId: 'private', name: 'Other counter', branchId: 'other' },
    { companyId: 1, backendPartyId: 'disabled', name: 'Inactive', isActive: false },
    { companyId: 2, backendPartyId: 'outside', name: 'Other company' },
  ] };
  let saved = {};
  try {
    localStorage.setItem('activeOrgId', 'org1');
    setAccessToken('mock');
    hasApiSession.mockReturnValue(true);
    posApi.mockImplementation(async (path, body) => {
      if (path === 'settings') {
        if (body) saved = body;
        return { settings: saved, configuredTenders: ['CASH'] };
      }
      if (path === 'series') return { series };
      return { number: saved.seriesId === 'b' ? 'EXP-0001' : 'POS-0001' };
    });
    render(<PosScreen branchId="shop" db={db} setDb={vi.fn()} currentCompany={COMPANY} />);
    await waitFor(() => expect(preview()).toHaveTextContent('POS-0001'));
    fireEvent.click(button('POS actions'));
    fireEvent.click(button('Settings'));
    await waitFor(() => expect(invoiceSeries()).toHaveDisplayValue('Standard'));
    expect(posApi).toHaveBeenCalledWith('series', undefined, 'GET', 'shop');
    const ledger = screen.getByRole('combobox', { name: 'Default customer ledger' });
    expect([...ledger.options].map(o => o.value)).toEqual(['', 'shared']);
    fireEvent.change(ledger, { target: { value: 'shared' } });
    fireEvent.change(invoiceSeries(), { target: { value: 'b' } });
    fireEvent.click(button('Save POS settings'));
    await waitFor(() => expect(button('Save POS settings')).toBeEnabled());
    expect(saved.seriesId).toBe('b');
    expect(saved.walkInCustomerId).toBe('shared');
    expect(saved).not.toHaveProperty('terminals');
    fireEvent.click(button('Back to billing'));
    await waitFor(() => expect(preview()).toHaveTextContent('EXP-0001'));
    fireEvent.click(button(/Sugar 1kg/));
    fireEvent.click(button('New bill'));
    fireEvent.click(button('POS actions'));
    fireEvent.click(button('Settings'));
    await waitFor(() => expect(invoiceSeries()).toHaveDisplayValue('Express'));
    expect(invoiceSeries()).toBeDisabled();
  } finally {
    posApi.mockReset();
    hasApiSession.mockReturnValue(false);
    setAccessToken(null);
    for (const [key, value] of previous) {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    }
  }
});
