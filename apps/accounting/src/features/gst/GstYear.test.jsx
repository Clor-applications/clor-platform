import { waitFor, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GstComplianceWorkspace } from './GstCompliance';

const out = vi.hoisted(() => ({ files: [] }));
vi.mock('@platform/http', async (actual) => ({ ...(await actual()), apiFetch: async path => {
  const { period, kind, gstin } = Object.fromEntries(new URL(path, 'https://local.test').searchParams);
  const data = { ...db, originals: [], invoices: db.invoices.filter(row => row.date.startsWith(period)) };
  return { complete: true, data, counts: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v.length])), orgId: 'org', period, kind, gstin };
} }));
vi.mock('@ui/utils/gstrExport', async (actual) => ({ ...(await actual()), downloadJson: (name, data) => out.files.push({ name, data }) }));

beforeEach(() => {
  localStorage.setItem('activeOrgId', 'org');
  out.files.length = 0;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 3, 5)); // 5 April: March is being filed
});
afterEach(() => { localStorage.removeItem('activeOrgId'); vi.useRealTimers(); });

const company = { profile: { backendCompanyId: 'org' }, id: 1, name: 'QA Company', gstin: '29ABCDE1234F1ZW', state: 'Karnataka', gstEnabled: true, features: { gst: true }, settings: { gstEnabled: true } };
const line = { itemId: 'i', quantity: 1, rate: 1000, amount: 1000, gstRate: 18 };
const doc = (over) => ({ companyId: 1, status: 'Sent', customerName: 'Buyer', customerGstin: '29AAAAA0000A1Z5', placeOfSupplyState: 'Karnataka', items: [line], subtotal: 1000, cgstTotal: 90, sgstTotal: 90, gstTotal: 180, total: 1180, ...over });
const db = {
  invoices: [doc({ id: 'a', number: 'MAR-1', date: '2026-03-20' }), doc({ id: 'b', number: 'APR-1', date: '2026-04-02' }), doc({ id: 'c', number: 'FEB-1', date: '2025-02-02' })],
  creditNotes: [], bills: [], debitNotes: [], expenses: [], payments: [], journalEntries: [], customers: [], vendors: [],
  items: [{ id: 'i', name: 'Rice', hsnSac: '10063020', unit: 'Kg', taxability: 'Taxable' }],
};
const exportJson = async () => {
  const before = out.files.length;
  fireEvent.click(screen.getByRole('button', { name: /Export/ }));
  fireEvent.click(screen.getByRole('menuitem', { name: /GST Portal JSON/ }));
  await waitFor(() => expect(out.files).toHaveLength(before + 1));
  return out.files.at(-1);
};

it('files March in April, and older years when chosen', async () => {
  render(<GstComplianceWorkspace db={db} currentCompany={company} />);
  const year = screen.getByLabelText('Return year');
  expect(year).toHaveValue('2025');
  expect([...year.options].map((o) => o.textContent)).toEqual(['Year · 2026-27', 'Year · 2025-26', 'Year · 2024-25']);

  fireEvent.change(screen.getByLabelText('Period'), { target: { value: '03' } });
  const march = await exportJson();
  expect(march.name).toBe('GSTR1_29ABCDE1234F1ZW_032026.json');
  expect(JSON.stringify(march.data)).toContain('MAR-1');
  expect(JSON.stringify(march.data)).not.toMatch(/APR-1|FEB-1/);

  fireEvent.change(year, { target: { value: '2024' } });
  fireEvent.change(screen.getByLabelText('Period'), { target: { value: '02' } });
  expect((await exportJson()).name).toBe('GSTR1_29ABCDE1234F1ZW_022025.json');
});

it('follows the year chosen in the top bar', () => {
  const view = render(<GstComplianceWorkspace db={db} currentCompany={company} booksYear="2026-27" />);
  expect(screen.getByLabelText('Return year')).toHaveValue('2025');
  view.rerender(<GstComplianceWorkspace db={db} currentCompany={company} booksYear="2024-25" />);
  expect(screen.getByLabelText('Return year')).toHaveValue('2024');
});
