import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { apiFetch } from '../../api/http';
import CodeNumberingSettings from './CodeNumberingSettings';

vi.mock('../../api/http', () => ({ apiFetch: vi.fn(async () => ({ partyCodeSettings: {}, counters: [] })) }));
vi.mock('../../components/ui/notify', () => ({ notify: { error: vi.fn(), success: vi.fn() } }));

beforeEach(() => localStorage.setItem('activeOrgId', 'org-1'));

it('lets the operator type any next number within the selected digit width', async () => {
  await act(async () => { render(<CodeNumberingSettings db={{ branches: [], customers: [], vendors: [] }} setDb={vi.fn()} currentCompany={{ id: 'company-1', profile: { backendCompanyId: 'org-1' } }} />); });
  fireEvent.change(screen.getByText('Number of digits').nextSibling, { target: { value: '3' } });
  const input = screen.getByText('Next number').nextSibling;
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: '201' } });
  expect(input.value).toBe('201');
  fireEvent.blur(input);
  expect(input.value).toBe('201');
  expect(screen.getByText('CUST-201')).toBeTruthy();
});

it('omits removed components from both previews, ordering and saves', async () => {
  const legacy = {
    includeBranchCode: true, includeYear: true, suffix: 'X',
    componentOrder: ['year', 'suffix', 'branch', 'prefix', 'sequence'],
  };
  apiFetch.mockResolvedValueOnce({ partyCodeSettings: { customer: legacy, vendor: legacy }, counters: [] });
  const company = { id: 'one', profile: { backendCompanyId: 'org-1' } };
  await act(async () => { render(<CodeNumberingSettings db={{}} currentCompany={company} setDb={vi.fn()} />); });
  for (const [name, prefix] of [['Customer', 'CUST'], ['Vendor', 'VEND']]) {
    fireEvent.click(screen.getByRole('tab', { name }));
    expect(screen.queryByText(/^(Optional components|Location code|Year|Preview location)$/)).toBeNull();
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
    expect(screen.getByText(prefix === 'CUST' ? 'X-CUST-00001' : 'X-VEND-00001')).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save Changes' })); });
    const { format } = apiFetch.mock.calls.at(-1)[1].body;
    expect(format.componentOrder).toEqual(['suffix', 'prefix', 'sequence']);
    expect(format).not.toHaveProperty('includeBranchCode');
    expect(format).not.toHaveProperty('includeYear');
  }
});

it('lists Other Ledgers after Vendor and saves the ledger format with its own next number', async () => {
  const settings = { ledger: { prefix: 'GL', digits: 3 } };
  apiFetch.mockResolvedValueOnce({ partyCodeSettings: settings, counters: [{ kind: 'LEDGER', nextNumber: 12 }] });
  const company = { id: 'one', profile: { backendCompanyId: 'org-1' } };
  const db = { chartOfAccounts: [{ companyId: 'one', code: 'GL-012' }] };
  await act(async () => { render(<CodeNumberingSettings db={db} currentCompany={company} setDb={vi.fn()} />); });
  expect(screen.getAllByRole('tab').map(tab => tab.textContent)).toEqual(['Customer', 'Vendor', 'Other Ledgers']);
  fireEvent.click(screen.getByRole('tab', { name: 'Other Ledgers' }));
  expect(screen.getByText('GL-013')).toBeTruthy();
  fireEvent.change(screen.getByRole('textbox', { name: 'Prefix' }), { target: { value: 'ld' } });
  expect(screen.getByText('LD-012')).toBeTruthy();
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save Changes' })); });
  expect(apiFetch.mock.calls.at(-1)[1].body).toMatchObject({
    kind: 'ledger', format: { prefix: 'LD', digits: 3, nextNumber: 12 },
  });
});
