import { render } from '@testing-library/react';
import { expect, it } from 'vitest';
import BillPreview from '../features/purchase/BillPreview';
import ExpenseVoucher from '../features/expenses/ExpenseVoucher';
import DocumentPrintView from './DocumentPrintView';

const props = { db: { items: [], vendors: [], companies: [] }, currentCompany: { id: 1, name: 'Books' } };

it.each([
  ['PURCHASE BILL', doc => <BillPreview {...props} bill={doc} documentOnly />],
  ['EXPENSE VOUCHER', doc => <ExpenseVoucher {...props} expense={doc} documentOnly />],
  ['CREDIT NOTE', doc => <DocumentPrintView {...props} doc={doc} docTitle="CREDIT NOTE" />],
  ['DEBIT NOTE', doc => <DocumentPrintView {...props} doc={doc} docTitle="DEBIT NOTE" />],
])('marks the printable %s until finalised', (title, paper) => {
  const doc = { id: 1, number: 'TEST-1', items: [], total: 0 };
  const { container, rerender } = render(paper({ ...doc, status: 'Draft' }));
  const content = () => (container.querySelector('iframe')?.getAttribute('srcdoc') || container.textContent).toUpperCase();
  expect(content()).toContain('DRAFT ' + title);
  rerender(paper({ ...doc, status: 'Open' }));
  expect(content()).not.toContain('DRAFT ' + title);
  expect(content()).toContain(title);
});
