import { DocumentActivityContext } from './DocumentActivityContext';
import React from 'react';
import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import DocumentActivityDrawer from './DocumentActivityDrawer';
vi.mock('../api/http', () => ({ apiFetch: vi.fn().mockResolvedValue({ entries: [{ id: 'one', action: 'CREATE', at: '2026-11-29T10:00:00Z', by: { name: 'Anand' }, metadata: {} }], nextCursor: null }) }));
it('shows the creator and creation event without category tabs', async () => {
  localStorage.setItem('activeOrgId', 'org');
  render(<DocumentActivityDrawer documentId="invoice" documentType="invoice" documentReference="INV-1" open onClose={() => {}}/>);
  expect(await screen.findByText('Invoice created.')).toBeInTheDocument();
  expect(screen.getByText('Anand')).toBeInTheDocument();
  expect(screen.queryByText('All Activity')).toBeNull();
  expect(screen.queryByText('Related Documents')).toBeNull();
});

it('refreshes local receipts when transaction data changes', async () => {
  const invoice = { id: 'local-sample', companyId: 2, sampleScenarioKey: 'sample' };
  const db = { invoices: [invoice], sampleScenarioSets: [{ key: 'sample', companyId: 2, createdAt: '2026-12-01T09:00:00Z' }], payments: [] };
  const view = (book) => <DocumentActivityContext.Provider value={{ db: book, companyId: 2 }}><DocumentActivityDrawer documentId="local-sample" documentType="invoice" open embedded currentCompany={{ id: 2 }}/></DocumentActivityContext.Provider>;
  const { rerender } = render(view(db));
  expect(await screen.findByText('Sample document generated.')).toBeInTheDocument();
  rerender(view({ ...db, payments: [{ id: 'receipt-2', companyId: 2, number: 'R-2', direction: 'IN', date: '2026-12-05', allocations: [{ voucherType: 'invoice', voucherId: 'local-sample', amount: 500 }] }] }));
  expect(await screen.findByText(/Receipt R-2 · 500 allocated/)).toBeInTheDocument();
});