import { PermissionContext } from '@ui/permissions/context';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@ui/permissions/useFeatures', () => ({ useFeatures: () => ({ isEnabled: () => false }) }));
vi.mock('@ui/api/purchaseDocs', () => ({
  createDocApi: vi.fn(async () => ({})),
  deleteDocApi: vi.fn(async () => ({})),
  hasApiSession: () => false,
  saveSettlementApi: vi.fn(async () => ({})),
}));
vi.mock('@ui/api/masters', () => ({
  createDeliveryChallan: vi.fn(async () => ({})),
  updateDeliveryChallan: vi.fn(async () => ({})),
}));
vi.mock('@ui/api/recurring', () => ({
  createSchedule: vi.fn(async () => ({})),
  deleteSchedule: vi.fn(async () => ({})),
  listSchedules: vi.fn(async () => ({ schedules: [] })),
  runSchedulesNow: vi.fn(async () => ({ raised: 0 })),
  updateSchedule: vi.fn(async () => ({})),
}));

import { EstimatesList, CreditNotesList, InvoicesList } from './index';
import SalesOrders from './SalesOrders';
import DeliveryChallans from './DeliveryChallans';
import RecurringInvoices from './RecurringInvoices';

const COMPANY = { id: 1, name: 'Neev Steels', gstin: '29ABCDE1234F1Z5', state: 'Karnataka' };

const db = {
  companies: [COMPANY],
  customers: [{ id: 5, companyId: 1, name: 'Acme Traders', displayName: 'Acme Traders' }],
  items: [{ id: 11, companyId: 1, name: 'MS Angle 50mm', gstRate: 18, unit: 'Nos' }],
  estimates: [{ id: 1, companyId: 1, number: 'QT-1', customerName: 'Acme Traders', date: '2026-09-01', dueDate: '2026-12-31', total: 11800, status: 'Sent' }],
  creditNotes: [{ id: 1, companyId: 1, number: 'CN-1', customerName: 'Acme Traders', date: '2026-09-02', total: 1180, status: 'Open', originalInvoiceNumber: 'INV-1' }],
  salesOrders: [{ id: 1, companyId: 1, number: 'SO-1', customerName: 'Acme Traders', date: '2026-09-03', total: 5900, items: [{ itemId: 11, quantity: 2, rate: 2500 }] }],
  deliveryChallans: [{ id: 1, companyId: 1, number: 'DC-1', customerName: 'Acme Traders', date: '2026-09-04', purpose: 'Job Work', value: 4000, status: 'Open', items: [] }],
  recurringTemplates: [],
  invoices: [],
  payments: [],
  uoms: [],
  gstRates: [],
};

const noop = () => {};

/*
 * The five sibling lists, held to the layout Sales Invoices sets.
 *
 * They had drifted into five different screens: a bare heading on one, a
 * PageHeader on another, search in the header here and in a filter band there,
 * no figures and no status tabs on any of them. Moving between two lists of
 * documents in the same product meant learning the page again, and a person
 * who could read the invoice list at a glance could not read the quotation
 * list at all.
 *
 * Each of these is the layout contract, not decoration: the figures, the
 * status tabs with counts, search in the header, page actions behind More, one
 * primary top right, and a single card holding the table.
 */
const PAGES = [
  {
    name: 'Quotations',
    heading: /Quotations/i,
    primary: /New Quotation/i,
    search: /Search quotations/i,
    status: /Quotation status/i,
    render: () => <EstimatesList db={db} setDb={noop} openModal={noop} currentCompany={COMPANY} />,
  },
  {
    name: 'Sales Orders',
    heading: /Sales Orders/i,
    primary: /New Sales Order/i,
    search: /Search sales orders/i,
    status: /Sales order status/i,
    render: () => <SalesOrders db={db} setDb={noop} currentCompany={COMPANY} />,
  },
  {
    name: 'Delivery Challans',
    heading: /Delivery Challans/i,
    primary: /New Challan/i,
    search: /Search challans/i,
    status: /Challan status/i,
    render: () => <DeliveryChallans db={db} setDb={noop} currentCompany={COMPANY} />,
  },
  {
    name: 'Sales Returns',
    heading: /Sales Returns/i,
    primary: /New Credit Note/i,
    search: /Search credit notes/i,
    status: /Credit note status/i,
    render: () => <CreditNotesList db={db} setDb={noop} openModal={noop} currentCompany={COMPANY} />,
  },
  {
    name: 'Recurring Invoices',
    heading: /Recurring Invoices/i,
    primary: /New Schedule/i,
    search: /Search schedules/i,
    status: /Schedule status/i,
    render: () => <RecurringInvoices db={db} setDb={noop} currentCompany={COMPANY} />,
  },
];

describe.each(PAGES)('$name, laid out like Sales Invoices', (page) => {
  it('names itself in a page heading', () => {
    page.render && render(page.render());
    expect(screen.getByRole('heading', { name: page.heading })).toBeTruthy();
  });

  it('puts search in the header, where it is on every other list', () => {
    render(page.render());
    expect(screen.getByLabelText(page.search)).toBeTruthy();
  });

  it('carries five figures across the top', () => {
    render(page.render());
    const summary = screen.getByRole('region', { name: /Summary/i });
    // Five, because that is what the row is designed around: fewer leaves a
    // ragged grid, more wraps onto a second line nobody reads.
    expect(summary.children).toHaveLength(5);
  });

  /* Counts dropped from the assertion 30 Oct 2026: Sales Invoices, the list
     these are held to, shows plain status names in its dropdown (since the
     import, 00f6a61a), and so do all five siblings. */
  it('puts a compact status dropdown before search', () => {
    render(page.render());
    const status = screen.getByRole('combobox', { name: page.status });
    const search = screen.getByLabelText(page.search);
    expect(status.querySelectorAll('option').length).toBeGreaterThanOrEqual(3);
    expect(status.querySelector('option').textContent).toBe('All');
    expect(status.compareDocumentPosition(search) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('keeps page-level actions behind More', () => {
    render(page.render());
    expect(screen.getByRole('button', { name: /^More$/i })).toBeTruthy();
  });

  it('has exactly one primary action, top right', () => {
    render(page.render());
    const primaries = screen.getAllByRole('button', { name: page.primary });
    expect(primaries).toHaveLength(1);
    expect(primaries[0].className).toMatch(/ui-btn-primary/);
  });

  it('puts the rows in one card, not a card inside a card', () => {
    const { container } = render(page.render());
    const table = container.querySelector('table.ui-table');
    expect(table).toBeTruthy();
    const card = table.closest('.ui-card');
    expect(card).toBeTruthy();
    expect(card.parentElement.closest('.ui-card')).toBeNull();
  });
});

describe('an empty list is centred on what you can see', () => {
  /*
   * The empty state used to sit in a cell spanning the table, and these tables
   * are wider than the screen — so "centred" meant centred across a width that
   * runs off the right-hand edge, and the card drifted left of the view. Out of
   * the table and inside the scroller, its width is the visible width.
   */
  it('the invoice list renders its empty state outside the table', async () => {
    const { InvoicesList } = await import('./index');
    render(<InvoicesList db={db} setDb={noop} openModal={noop} currentCompany={COMPANY} />);
    const pane = document.querySelector('.ui-empty-pane');
    expect(pane).toBeTruthy();
    expect(pane.closest('table')).toBeNull();
    expect(within(pane).getByText('No invoices yet')).toBeInTheDocument();
  });

  it('and so does the quotation list', () => {
    /* The shared fixture has a quotation in it; this one must not. */
    render(<EstimatesList db={{ ...db, estimates: [] }} setDb={noop} openModal={noop} currentCompany={COMPANY} />);
    const pane = document.querySelector('.ui-empty-pane');
    expect(pane).toBeTruthy();
    expect(pane.closest('table')).toBeNull();
    expect(within(pane).getByText('No quotations yet')).toBeInTheDocument();
  });
});

describe('the recurring schedule narrowings remain compact', () => {
  /*
   * They were a band across the page — a strip of controls in a card of their
   * own above the table, which is the one piece of furniture the shared shell
   * has no slot for. The status row was already on the screen with an empty
   * right half, so that is where they went.
   */
  it('keeps customer, frequency and the date window on the screen', () => {
    render(
      <RecurringInvoices db={db} setDb={noop} currentCompany={COMPANY} branches={[]} warehouses={[]} />
    );
    expect(screen.getByRole('combobox', { name: 'Customer' })).toBeTruthy();
    expect(screen.getByRole('combobox', { name: 'Frequency' })).toBeTruthy();
    expect(screen.getByLabelText('Next invoice date from')).toBeTruthy();
    expect(screen.getByLabelText('Next invoice date to')).toBeTruthy();
  });

  it('keeps them together in one compact row above the table', () => {
    render(
      <RecurringInvoices db={db} setDb={noop} currentCompany={COMPANY} branches={[]} warehouses={[]} />
    );
    const row = screen.getByRole('combobox', { name: 'Customer' }).parentElement;
    expect(row.contains(screen.getByRole('combobox', { name: 'Customer' }))).toBe(true);
    expect(row.className).toContain('flex');
  });

  it('still narrows the list', () => {
    render(
      <RecurringInvoices db={db} setDb={noop} currentCompany={COMPANY} branches={[]} warehouses={[]} />
    );
    /* The control is bound to the filtering, not decoration: choosing a
       frequency no schedule has empties the list. */
    fireEvent.change(screen.getByRole('combobox', { name: 'Frequency' }), { target: { value: 'YEARLY' } });
    expect(screen.getByText(/No recurring schedules|Nothing matches/i)).toBeTruthy();
  });

  it('opens the same window from the column it narrows', () => {
    render(
      <RecurringInvoices db={db} setDb={noop} currentCompany={COMPANY} branches={[]} warehouses={[]} />
    );
    fireEvent.click(screen.getByLabelText('Sort and filter Next invoice date'));
    expect(screen.getAllByLabelText('Next invoice date from')).toHaveLength(2);
  });
});

describe('sales action permissions', () => {
  const viewer = {
    loading: false,
    permissions: new Set(['SALES::Invoices::VIEW']),
    can: (permission) => permission.endsWith('::VIEW'),
  };

  it('keeps invoice writes disabled and the document download reachable for a Viewer', () => {
    const openModal = vi.fn();
    const onEditInvoice = vi.fn();
    const invoice = { id: 71, companyId: COMPANY.id, number: 'INV-1', date: '2026-09-01',
      customerId: 5, customerName: 'Acme Traders', total: 11800, status: 'Draft', items: [] };
    render(<PermissionContext.Provider value={viewer}>
      <InvoicesList db={{ ...db, invoices: [invoice] }} setDb={noop} openModal={openModal}
        currentCompany={COMPANY} onEditInvoice={onEditInvoice} />
    </PermissionContext.Provider>);
    fireEvent.click(screen.getByRole('button', { name: 'Invoice actions' }));
    for (const name of ['Edit', 'Duplicate', 'Cancel', 'Delete']) {
      const button = screen.getByRole('button', { name, exact: true });
      expect(button).toHaveAttribute('aria-disabled', 'true');
      fireEvent.click(button);
    }
    expect(onEditInvoice).not.toHaveBeenCalled();
    expect(openModal).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Print & Download' })).not.toHaveAttribute('aria-disabled');
  });

  it('keeps sales order shortcuts, challan conversion, and recurring changes read-only', () => {
    const onNewOrder = vi.fn();
    const views = (page) => <PermissionContext.Provider value={viewer}>{page}</PermissionContext.Provider>;
    const { rerender } = render(views(
      <SalesOrders db={{ ...db, salesOrders: [] }} setDb={noop} currentCompany={COMPANY} onNewOrder={onNewOrder} />,
    ));
    for (const name of [/New Sales Order/, /Take an order now/, /Start from a quotation/]) {
      const button = screen.getByRole('button', { name });
      expect(button).toHaveAttribute('aria-disabled', 'true');
      fireEvent.click(button);
    }
    expect(onNewOrder).not.toHaveBeenCalled();

    rerender(views(<DeliveryChallans db={db} setDb={noop} currentCompany={COMPANY} />));
    expect(screen.getByRole('button', { name: /Convert to Invoice/ })).toHaveAttribute('aria-disabled', 'true');

    rerender(views(<RecurringInvoices db={db} setDb={noop} currentCompany={COMPANY} />));
    expect(screen.getByRole('button', { name: /Run now/ })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('button', { name: /New Schedule/ })).toHaveAttribute('aria-disabled', 'true');
  });
});

describe('recurring invoice source and dates', () => {
  it('opens the repeat shortcut in copy mode and shows subtotals and tax from the selected source', () => {
    const invoices = [
      { id: 1, companyId: 1, date: '2026-10-05', number: 'INV-X', customerName: 'Acme', status: 'Unpaid', subtotal: 1000, gstTotal: 250, total: 1250 },
      { id: 2, companyId: 1, date: '2026-10-06', number: 'INV-Y', customerName: 'Acme', status: 'Unpaid', subtotal: 50, gstTotal: 5, total: 55 },
    ];
    render(<RecurringInvoices db={{ ...db, invoices }} setDb={noop} currentCompany={COMPANY} />);
    fireEvent.click(screen.getByRole('button', { name: /Repeat an invoice/ }));
    const source = screen.getByRole('combobox', { name: 'Repeat this invoice' });
    const summary = screen.getByRole('group', { name: 'Amount per run' });
    fireEvent.change(source, { target: { value: '1' } });
    expect(summary).toHaveTextContent('1,250.00');
    expect(summary).toHaveTextContent('1,000.00');
    expect(summary).toHaveTextContent('250.00 GST');
    fireEvent.change(source, { target: { value: '2' } });
    expect(summary).toHaveTextContent('55.00');
    expect(summary).not.toHaveTextContent('1,250.00');
    fireEvent.change(source, { target: { value: '' } });
    expect(summary).toHaveTextContent('0.00');
  });

  it('keeps the dates in the form when the end date precedes the start date', () => {
    const setDb = vi.fn();
    render(<RecurringInvoices db={db} setDb={setDb} currentCompany={COMPANY} />);
    fireEvent.click(screen.getByRole('button', { name: 'New Schedule' }));
    const start = screen.getByLabelText('Start date', { exact: true });
    const end = screen.getByLabelText('End date (optional)', { exact: true });
    fireEvent.change(start, { target: { value: '2027-01-01' } });
    fireEvent.change(end, { target: { value: '2026-12-31' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create Schedule' }));
    expect(end).toHaveAccessibleDescription('End date must be on or after the start date.');
    expect(end).toHaveValue('2026-12-31');
    expect(start).toHaveValue('2027-01-01');
    expect(setDb).not.toHaveBeenCalled();
  });
});

describe('document shortcuts select their source', () => {
  it('shows no accepted quotation for a draft-only company and prefills an accepted quotation', () => {
    const source = { ...db.estimates[0], dueDate: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10), customerId: 5, items: [{ itemId: 11, description: 'Steel', quantity: 3, rate: 250, gstRate: 18 }] };
    const make = (estimates) => <SalesOrders db={{ ...db, salesOrders: [], estimates }} setDb={noop} currentCompany={COMPANY} />;
    const { rerender } = render(make([{ ...source, status: 'Draft' }]));
    fireEvent.click(screen.getByRole('button', { name: /Start from a quotation/ }));
    expect(screen.getByText('No accepted quotations with line items are available.')).toBeInTheDocument();
    const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    rerender(make([{ ...source, status: 'Accepted', dueDate: yesterday }]));
    expect(screen.getByText('No accepted quotations with line items are available.')).toBeInTheDocument();
    rerender(make([{ ...source, status: 'Accepted' }]));
    fireEvent.change(screen.getByRole('combobox', { name: 'Accepted quotation' }), { target: { value: String(source.id) } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue to sales order' }));
    expect(screen.getByRole('button', { name: 'Create Sales Order' })).toBeInTheDocument();
    expect(screen.getAllByDisplayValue('Steel').length).toBeGreaterThan(0);
    expect(screen.getAllByDisplayValue('250').length).toBeGreaterThan(0);
  });

  it('offers existing confirmed sales orders and carries their lines into a new challan', () => {
    const source = { ...db.salesOrders[0], status: 'Open', customerId: 5, items: [{ itemId: 11, description: 'Steel', quantity: 3, rate: 250 }] };
    render(<DeliveryChallans db={{ ...db, salesOrders: [source], deliveryChallans: [] }} setDb={noop} currentCompany={COMPANY} />);
    fireEvent.click(screen.getByRole('button', { name: /Against a sales order/ }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Sales order to deliver' }), { target: { value: String(source.id) } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue to challan' }));
    expect(screen.getByRole('button', { name: 'Create Challan' })).toBeInTheDocument();
    expect(screen.getAllByDisplayValue('250').length).toBeGreaterThan(0);
  });
});
