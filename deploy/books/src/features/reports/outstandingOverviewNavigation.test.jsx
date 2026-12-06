import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import SalesOverview from '../sales/SalesOverview';
import PurchaseOverview from '../purchase/PurchaseOverview';
import ReportsWorkspace from './ReportsWorkspace';

const currentCompany = { id: 1, name: 'QA Company' };
const companyId = currentCompany.id;
const date = '2026-10-15';
const db = {
  companies: [currentCompany],
  customers: [{ id: 10, companyId, name: 'QA Customer' }],
  vendors: [{ id: 20, companyId, name: 'QA Vendor' }],
  invoices: [{ id: 30, companyId, customerId: 10, status: 'Unpaid', number: 'QA-INV', date, dueDate: date, total: 100 }],
  bills: [{ id: 40, companyId, vendorId: 20, status: 'Unpaid', number: 'QA-BILL', date, dueDate: date, total: 110 }],
};

it.each([
  [SalesOverview, 'QA Customer', 10, 'Customer Aging'],
  [PurchaseOverview, 'QA Vendor', 20, 'Vendor Aging'],
])('opens the exact outstanding party and its matching aging report', (Overview, name, partyId, reportName) => {
  const onOpenParty = vi.fn();
  const onOpenAgeingReport = vi.fn();
  const overview = render(<Overview db={db} currentCompany={currentCompany} onOpenParty={onOpenParty} onOpenAgeingReport={onOpenAgeingReport} />);
  const row = screen.getByRole('row', { name: new RegExp(name + '.*Open') });
  fireEvent.click(within(row).getByRole('button', { name: 'Open' }));
  expect(onOpenParty).toHaveBeenCalledWith(partyId);
  fireEvent.click(screen.getByRole('button', { name: 'View ageing report' }));
  expect(onOpenAgeingReport).toHaveBeenCalledWith(reportName);
  overview.unmount();

  render(<ReportsWorkspace db={db} currentCompany={currentCompany} navigation={{ seq: 1, bucketKey: 'outstanding', report: { name: reportName, bucketKey: 'outstanding' } }} />);
  expect(screen.getByRole('heading', { name: reportName })).toBeVisible();
  expect(screen.getByLabelText('As of')).toBeVisible();
});
