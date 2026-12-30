import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ExpenseForm } from '../../App';
import ContraForm from '../cashBank/ContraForm';
import { StockTransferEditor } from '../inventory/StockTransferModule';
import RecordDisbursementForm from '../payments/RecordDisbursementForm';
import RecordReceiptForm from '../payments/RecordReceiptForm';
import { BillForm, DebitNoteForm } from '../purchase';
import ChallanForm from '../tds/ChallanForm';
import { CreditNoteForm, InvoiceForm } from '.';

vi.mock('../../permissions/useFeatures', () => ({ useFeatures: () => ({ isEnabled: () => false }) }));
vi.mock('../../api/attachments', () => ({
  listAttachments: vi.fn(async () => ({ attachments: [] })),
  addAttachment: vi.fn(),
  downloadAttachment: vi.fn(),
  removeAttachment: vi.fn(),
}));
vi.mock('../payments/usePaymentModes', () => ({
  default: () => ({
    modes: [{ id: 'bank', name: 'Main Bank', controlKind: 'BANK' }],
    loading: false,
    error: '',
  }),
  modeLabel: (mode) => mode.name,
}));

const company = { id: 1, name: 'Books Test', state: 'Karnataka' };
const branches = [
  { id: 'branch-1', companyId: 1, name: 'Bengaluru', state: 'Karnataka' },
  { id: 'branch-2', companyId: 1, name: 'Chennai', state: 'Tamil Nadu' },
];
const warehouses = [
  { id: 'store-1', companyId: 1, name: 'Main Store', branchId: 'branch-1' },
  { id: 'store-2', companyId: 1, name: 'Other Store', branchId: 'branch-2' },
];
const db = {
  companies: [company], customers: [], vendors: [], items: [], bills: [], invoices: [],
  debitNotes: [], creditNotes: [], payments: [], expenses: [], batches: [], uoms: [],
  gstRates: [], purchaseOrders: [], journalEntries: [], accountGroups: [],
  chartOfAccounts: [
    { id: 'igst-in', companyId: 1, name: 'Input IGST', controlKind: 'IGST_IN' },
    { id: 'igst-out', companyId: 1, name: 'Output IGST', controlKind: 'IGST_OUT' },
  ],
};
const callbacks = { setDb: vi.fn(), onClose: vi.fn(), onBack: vi.fn(), onCreateOut: vi.fn() };
const props = { ...callbacks, db, currentCompany: company, branches, warehouses, defaultWarehouseId: 'store-1' };
const transfer = {
  id: 'tr-1', number: 'BT-1', sourceBranchId: 'branch-1', targetBranchId: 'branch-2',
  sourceWarehouseId: 'store-1', targetWarehouseId: 'store-2',
  lines: [{ itemId: 'item-1', qty: 1, rate: 100, gstRate: 18 }],
};

describe('journal tabs on transaction forms', () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('activeBranchId', 'branch-1');
  });

  it('blocks invoice creation and drafts through the saved Sales cutoff', () => {
    const sales = { enabled: true, manualThrough: '2026-11-30' };
    const policy = { enabled: true, modules: { sales } };
    const locked = { ...db, periodLockPolicies: [{ companyId: company.id, policy }] };
    const { container } = render(<InvoiceForm {...props} db={locked} />);
    const date = container.querySelector('#invoice-date');
    const create = screen.getByRole('button', { name: 'Create Invoice' });
    const draft = screen.getByRole('button', { name: 'Save Draft' });
    fireEvent.change(date, { target: { value: '2026-11-30' } });
    expect(screen.getByText(/Sales is locked through/)).toBeInTheDocument();
    expect(create).toBeDisabled();
    expect(draft).toBeDisabled();
    fireEvent.change(date, { target: { value: '2026-12-01' } });
    expect(screen.queryByText(/Sales is locked through/)).toBeNull();
    expect(create).toBeEnabled();
    expect(draft).toBeEnabled();
  });

  it.each([
    ['sales invoice', InvoiceForm],
    ['sales return', CreditNoteForm],
    ['purchase bill', BillForm],
    ['purchase return', DebitNoteForm],
    ['expense', ExpenseForm],
    ['payment', RecordDisbursementForm],
    ['receipt', RecordReceiptForm],
    ['contra', ContraForm],
    ['stock transfer', StockTransferEditor],
    ['TDS challan', ChallanForm],
  ])('opens a read-only journal and preserves entry fields on the %s form', (_, Form) => {
    render(<Form {...props} />);
    const journalLabel = Form === InvoiceForm || Form === StockTransferEditor ? 'Journal' : 'Journal Items';
    const lines = screen.getByRole('tab', { name: 'Line Items' });
    const journal = screen.getByRole('tab', { name: journalLabel });
    expect(lines).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel', { name: 'Line Items' })).toBeVisible();

    fireEvent.keyDown(lines, { key: 'ArrowRight' });
    expect(journal).toHaveAttribute('aria-selected', 'true');
    expect(journal).toHaveFocus();
    expect(screen.queryByRole('tabpanel', { name: 'Line Items' })).toBeNull();
    const preview = screen.getByRole('tabpanel', { name: journalLabel });
    expect(preview).toBeVisible();
    expect(within(preview).queryByRole('textbox')).toBeNull();
    expect(within(preview).queryByRole('spinbutton')).toBeNull();

    fireEvent.click(lines);
    expect(screen.getByRole('tabpanel', { name: 'Line Items' })).toBeVisible();
    expect(screen.queryByRole('tabpanel', { name: journalLabel })).toBeNull();
  });

  it('updates a purchase journal from edited lines without clearing those lines', () => {
    render(<BillForm {...props} />);
    const lines = screen.getByRole('tab', { name: 'Line Items' });
    const journal = screen.getByRole('tab', { name: 'Journal Items' });
    const row = document.querySelector('[data-line-row="0"]');
    const [, rate] = within(row).getAllByRole('spinbutton');
    fireEvent.change(rate, { target: { value: '100' } });

    fireEvent.click(journal);
    const preview = () => within(screen.getByRole('tabpanel', { name: 'Journal Items' }));
    const purchaseLedger = preview().getAllByRole('cell', { name: 'Purchase Accounts' })
      .filter(cell => cell.cellIndex === 0);
    expect(purchaseLedger).toHaveLength(1);
    expect(purchaseLedger[0]).toBeVisible();
    expect(preview().getAllByRole('cell', { name: /100/ }).length).toBeGreaterThan(1);

    fireEvent.click(lines);
    expect(rate).toHaveValue(100);
    fireEvent.change(rate, { target: { value: '125' } });
    fireEvent.click(journal);
    expect(preview().getAllByRole('cell', { name: /125/ }).length).toBeGreaterThan(1);
  });

  it('shows the named IGST ledgers on an interstate transfer', () => {
    render(<StockTransferEditor {...props} initial={transfer} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Journal' }));
    const preview = within(screen.getByRole('tabpanel', { name: 'Journal' }));
    expect(preview.getByRole('cell', { name: 'Input IGST' })).toBeVisible();
    expect(preview.getByRole('cell', { name: 'Output IGST' })).toBeVisible();
  });
});
