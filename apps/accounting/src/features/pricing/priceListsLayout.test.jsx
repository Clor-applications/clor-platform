import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@ui/utils/masterSync', () => ({
  pushMaster: vi.fn(async () => ({})),
  removeMaster: vi.fn(async () => ({})),
  saveMaster: vi.fn(async () => ({})),
}));

import PriceLists from './PriceLists';

const COMPANY = { id: 1, name: 'Neev Steels', state: 'Karnataka' };

const db = {
  companies: [COMPANY],
  items: [{ id: 11, companyId: 1, name: 'MS Angle 50mm', salePrice: 1200 }],
  priceLists: [
    { id: 1, companyId: 1, name: 'Retail', applyTo: 'all', validFrom: '2026-04-01', validTo: '', createdAt: '2026-04-01', description: 'Default retail prices', isActive: true, rates: { 11: 1250 } },
    { id: 2, companyId: 1, name: 'Wholesale', applyTo: 'selected', validFrom: '2026-01-01', validTo: '2026-03-31', createdAt: '2026-01-01', isActive: true, rates: {} },
  ],
  customers: [], invoices: [], uoms: [], gstRates: [],
};

const noop = () => {};
const view = () => render(<PriceLists db={db} setDb={noop} currentCompany={COMPANY} />);

/*
 * Price Lists, on the shared layout.
 *
 * It had the tabs and the search already but no figures, and its export was a
 * lone download icon parked beside the tabs where no other list keeps one.
 */
describe('Price Lists, laid out like every other list', () => {
  it('names itself and puts search in the header', () => {
    view();
    expect(screen.getByRole('heading', { name: /Price Lists/i })).toBeTruthy();
    expect(screen.getByLabelText(/Search price lists/i)).toBeTruthy();
  });

  it('finds lists with no usable prices and updates the count after search', async () => {
    const stale = { ...db.priceLists[1], id: 3, name: 'Legacy', rates: { 11: 0, 99: 150 } };
    render(<PriceLists db={{ ...db, priceLists: [...db.priceLists, stale] }} setDb={noop} currentCompany={COMPANY} />);
    const status = screen.getByRole('combobox', { name: 'Price list status' });
    expect(screen.getByRole('option', { name: 'No prices (2)' })).toBeTruthy();
    fireEvent.change(status, { target: { value: 'Unpriced' } });
    expect(screen.queryByRole('button', { name: 'Retail' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Wholesale' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Legacy' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Search price lists/i), { target: { value: 'Legacy' } });
    expect(await screen.findByRole('option', { name: 'No prices (1)' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Wholesale' })).toBeNull();
  });

  it('counts each status in the dropdown, over what search left standing', () => {
    view();
    const options = [...screen.getByRole('combobox', { name: 'Price list status' }).querySelectorAll('option')].map((o) => o.textContent);
    /* Wholesale ran to 31 March, so it is expired whatever today is after that. */
    expect(options).toEqual(['All (2)', 'Active (1)', 'Inactive (0)', 'Expired (1)', 'No prices (1)']);
  });

  it('keeps the status filter in the header and export behind More', () => {
    view();
    expect(screen.getByRole('button', { name: /^More$/i })).toBeTruthy();
    expect(screen.getByRole('combobox', { name: 'Price list status' })).toBeTruthy();
    expect(screen.queryByRole('tablist')).toBeNull();
  });

  it('puts the rows in one card, not a card inside a card', () => {
    const { container } = view();
    const card = container.querySelector('table.ui-table').closest('.ui-card');
    expect(card).toBeTruthy();
    expect(card.parentElement.closest('.ui-card')).toBeNull();
  });
});
