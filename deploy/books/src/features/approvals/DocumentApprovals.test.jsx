import React from 'react';
import { beforeEach, describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { InvoicesList, EstimatesList, CreditNotesList } from '../sales';
import { BillsList, DebitNotesList } from '../purchase';
import { PaymentsTransactionsList, ReceiptsTransactionsList } from '../payments/TransactionsList';
import JournalEntriesList from '../accounting/JournalEntriesList';
import { ExpensesList } from '../../App';
import { getApprovals, decideApproval } from '../../api/governance';
import { submittedForApproval } from './DocumentApprovals';

vi.mock('../../api/ledger', async importOriginal => ({
  ...await importOriginal(), getJournalEntries: vi.fn(async () => ({ entries: [] })),
}));
vi.mock('../../permissions/useFeatures', () => ({ useFeatures: () => ({ isEnabled: key => key === 'approvals' }) }));
vi.mock('../../api/governance', () => ({
  getApprovals: vi.fn(), decideApproval: vi.fn(), retryApprovalPosting: vi.fn(),
  getApprovalHistory: vi.fn(async () => ({ events: [] })),
}));
vi.mock('../../components/DocumentActivityDrawer', () => ({ default: () => null }));
const company = { id: 1, name: 'Example', state: 'Karnataka' };
const db = { companies: [company], customers: [], vendors: [], invoices: [], bills: [], expenses: [],
  estimates: [], creditNotes: [], debitNotes: [], journalEntries: [], payments: [], items: [], chartOfAccounts: [] };
const props = { currentCompany: company, db, setDb: vi.fn(), openModal: vi.fn() };
const request = {
  id: 'req', docType: 'INVOICE', docId: 'serverId', amount: 500, status: 'PENDING', requestedByName: 'Requester',
  document: { number: 'INV-42', customerName: 'North Shop', date: '2026-09-10', status: 'Pending Approval',
    subtotal: 500, total: 500, items: [{ itemName: 'Soap', quantity: 5, rate: 100, amount: 500, taxableAmount: 500 }] },
};
const pending = 'Pending for approval';
function selectPending(List) {
  render(<List {...props} />);
  const selector = screen.getByRole('option', { name: pending }).closest('select');
  fireEvent.change(selector, { target: { value: pending } });
}
beforeEach(() => {
  vi.clearAllMocks();
  getApprovals.mockResolvedValue({ requests: [] });
});

describe('Document approvals', () => {
  it.each([
    [EstimatesList, 'QUOTE'], [BillsList, 'BILL'], [CreditNotesList, 'CREDIT_NOTE'], [DebitNotesList, 'DEBIT_NOTE'],
    [ExpensesList, 'EXPENSE'], [JournalEntriesList, 'JOURNAL'], [PaymentsTransactionsList, 'PAYMENT'], [ReceiptsTransactionsList, 'RECEIPT'],
  ])('loads the correct approval queue for case %#', async (List, type) => {
    selectPending(List);
    expect(await screen.findByText('No documents pending for approval.')).toBeTruthy();
    expect(getApprovals).toHaveBeenCalledWith('PENDING', 'mine', type);
    expect(getApprovals).toHaveBeenCalledWith('PENDING', 'requested', type);
  });
  it.each([
    ['BILL', 'Purchase bill'], ['CREDIT_NOTE', 'Sales return'], ['DEBIT_NOTE', 'Purchase return'],
    ['EXPENSE', 'Expense'], ['RECEIPT', 'Receipt'], ['PAYMENT', 'Payment'],
  ])('shows the journal and review controls for a %s', async (type, label) => {
    const List = { BILL: BillsList, CREDIT_NOTE: CreditNotesList, DEBIT_NOTE: DebitNotesList, EXPENSE: ExpensesList,
      PAYMENT: PaymentsTransactionsList, RECEIPT: ReceiptsTransactionsList }[type];
    const doc = { ...request.document, amount: 500, partyName: 'North Shop', direction: type };
    getApprovals.mockResolvedValueOnce({ requests: [{ ...request, docType: type, document: doc }] });
    selectPending(List);
    fireEvent.click(await screen.findByText('INV-42'));
    expect(screen.getByRole('button', { name: label })).toBeTruthy();
    fireEvent.click(screen.getByText('Journal entry'));
    expect(screen.getByText('Approve')).toBeTruthy();
    expect(screen.queryByText('Record payment')).toBeNull();
  });
  it('keeps approval history separate and only offers retry for a failed final posting', async () => {
    getApprovals.mockResolvedValueOnce({ requests: [{ ...request, status: 'APPROVED', hasLaterLevel: true }] });
    render(<InvoicesList {...props} />);
    const select = screen.getByRole('option', { name: 'Approval history' }).closest('select');
    fireEvent.change(select, { target: { value: 'Approval history' } });
    fireEvent.click(await screen.findByText('INV-42'));
    expect(screen.queryByText('Approve')).toBeNull();
    expect(screen.queryByText('Retry posting')).toBeNull();
  });
  it('opens the real invoice and journal, deduplicates overlapping scopes and refreshes after approval', async () => {
    getApprovals.mockResolvedValueOnce({ requests: [request] }).mockResolvedValueOnce({ requests: [request] });
    decideApproval.mockResolvedValue({ posted: true });
    selectPending(InvoicesList);
    fireEvent.click(await screen.findByText('INV-42'));
    expect(screen.getByRole('heading', { name: 'INV-42' })).toBeTruthy();
    expect(screen.queryByText('Record receipt')).toBeNull();
    fireEvent.click(screen.getByText('Journal entry'));
    expect(screen.getAllByText(/Sales Accounts/i).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByText('Approve'));
    expect(await screen.findByText('Approved and posted')).toBeTruthy();
    expect(decideApproval).toHaveBeenCalledWith('req', true, '');
    expect(await screen.findByText('No documents pending for approval.')).toBeTruthy();
    expect(db.invoices).toEqual([]);
  });
  it('shows Approve on an eligible self-request and respects required remarks', async () => {
    getApprovals.mockImplementation(async (_, scope) => ({ requests: scope === 'requested'
      ? [{ ...request, canReview: true, requireApprovalRemarks: true }] : [] }));
    decideApproval.mockResolvedValueOnce({ posted: true });
    selectPending(InvoicesList);
    fireEvent.click(await screen.findByText('INV-42'));
    fireEvent.click(screen.getByText('Journal entry'));
    expect(screen.getByText('Approve').disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Approval remarks'), { target: { value: 'Checked' } });
    fireEvent.click(screen.getByText('Approve'));
    expect(await screen.findByText('Approved and posted')).toBeTruthy();
    expect(decideApproval).toHaveBeenCalledWith('req', true, 'Checked');
  });
  it('allows the requester to review without deciding', async () => {
    getApprovals.mockImplementation(async (_, scope) => ({ requests: scope === 'requested' ? [request] : [] }));
    selectPending(InvoicesList);
    fireEvent.click(await screen.findByText('INV-42'));
    expect(screen.queryByText('Approve')).toBeNull();
    expect(screen.queryByText('Reject')).toBeNull();
  });
  it('retains the held invoice on an error and supports rejection with remarks', async () => {
    getApprovals.mockResolvedValue({ requests: [request] });
    decideApproval.mockRejectedValueOnce(new Error('Remarks required')).mockResolvedValueOnce({});
    selectPending(InvoicesList);
    fireEvent.click(await screen.findByText('INV-42'));
    fireEvent.click(screen.getByText('Approve'));
    expect(await screen.findByText('Remarks required')).toBeTruthy();
    expect(screen.getByText('Reject').disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Approval remarks'), { target: { value: 'Wrong quantity' } });
    fireEvent.click(screen.getByText('Reject'));
    expect(await screen.findByText('Rejected')).toBeTruthy();
    expect(decideApproval).toHaveBeenLastCalledWith('req', false, 'Wrong quantity');
  });
  it('removes only the draft that the server accepted for approval', () => {
    const draft = { id: 2, companyId: 1, status: 'Draft' };
    const other = { ...draft, companyId: 2 };
    let store = { invoices: [draft, other] };
    const setDb = fn => { store = fn(store); };
    expect(submittedForApproval(request.document, setDb, 'invoices', draft)).toBe(true);
    expect(store.invoices).toEqual([other]);
    expect(submittedForApproval({ status: 'Unpaid' })).toBe(false);
  });
});
