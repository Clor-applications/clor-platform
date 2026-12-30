import React, { useState } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import InventoryJournals from './InventoryJournals';
import { buildItemTransactionHistory } from './itemTransactionHistory';
import { runListExport } from '../../components/list/exportMenu';
import NumberingSeriesDesigner from '../settings/NumberingSeriesDesigner';
import { prepareInventoryJournal } from './inventoryJournalModel';

vi.mock('../../components/list/exportMenu', async (importOriginal) => ({
  ...await importOriginal(), runListExport: vi.fn(),
}));
vi.mock('../../api/attachments', () => ({ listAttachments: async () => ({ attachments: [] }) }));
vi.mock('../../permissions/usePermissions', () => ({ usePermissions: () => ({ can: () => true }) }));
vi.mock('../../components/pickers/ItemPicker', () => ({
  default: ({ db, value, onChange }) => <select aria-label="Stock item" value={value} onChange={(event) => onChange(event.target.value)}>
    <option value="">Select item</option>
    {db.items.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
  </select>,
}));

const company = { id: 1 };
const warehouses = [{ id: 'main', branchId: 'factory', name: 'Main Store' }];
const db = {
  warehouses,
  branches: [{ id: 'factory', name: 'Factory' }],
  items: [
    { id: 1, companyId: 1, type: 'Goods', code: 'MAT-01', name: 'Material', unit: 'Kg', openingQty: 10, openingWarehouseId: 'main', purchasePrice: 20 },
    { id: 2, companyId: 1, type: 'Goods', name: 'Finished product', unit: 'Pieces' },
  ],
};
const form = {
  date: '2026-12-11', warehouseId: 'main', consumption: [{ itemId: '1', quantity: 10, rate: 20 }],
  production: [{ itemId: '2', quantity: 1, rate: 200 }],
};
const readHistory = (data, itemId) => buildItemTransactionHistory({ db: data, companyId: company.id, itemId, warehouseId: 'main' });

describe('Inventory Journal', () => {
  it('posts both stock movements together and opens their shared source document', () => {
    let posted;
    function Host() {
      const [data, setData] = useState(db);
      posted = data;
      return <InventoryJournals db={data} setDb={setData} currentCompany={company} warehouses={warehouses} activeWarehouseId="main" />;
    }
    render(<Host />);
    fireEvent.click(screen.getByRole('button', { name: 'New Inventory Journal' }));
    expect(screen.getByLabelText('Location')).toHaveValue('Factory');
    expect(screen.getByLabelText('Warehouse')).toHaveValue('Main Store');
    expect(screen.getByRole('button', { name: 'Attach documents' })).toBeInTheDocument();
    expect(screen.getByLabelText('Journal No.')).toHaveValue('IJ-1');
    fireEvent.change(screen.getByLabelText('Ref No.'), { target: { value: 'PROD-21' } });
    fireEvent.change(screen.getByLabelText('Ref Date'), { target: { value: '2026-12-10' } });
    const [material, product] = screen.getAllByLabelText('Stock item');
    fireEvent.change(material, { target: { value: '1' } });
    fireEvent.change(product, { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText('Consumption quantity 1'), { target: { value: '10' } });
    fireEvent.change(screen.getByLabelText('Production quantity 1'), { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add Expense' }));
    fireEvent.change(screen.getByLabelText('Expense name 1'), { target: { value: 'Labour' } });
    fireEvent.change(screen.getByLabelText('Expense amount 1'), { target: { value: '25' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Draft' }));
    expect(posted.stockAdjustments[0]).toMatchObject({ status: 'Draft', number: 'IJ-1' });
    expect(readHistory(posted, '1')).toMatchObject({ closingQty: 10, rows: [] });
    expect(readHistory(posted, '2')).toMatchObject({ closingQty: 0, rows: [] });

    fireEvent.click(screen.getByRole('button', { name: 'IJ-1' }));
    expect(screen.getByLabelText('Ref No.')).toHaveValue('PROD-21');
    expect(screen.getByLabelText('Consumption quantity 1')).toHaveValue(10);
    expect(screen.getByLabelText('Expense name 1')).toHaveValue('Labour');
    expect(screen.getByLabelText('Expense amount 1')).toHaveValue(25);
    fireEvent.click(screen.getByRole('button', { name: 'Post Journal' }));

    expect(screen.getByRole('heading', { name: 'IJ-1' })).toBeInTheDocument();
    expect(posted.stockAdjustments).toHaveLength(1);
    expect(posted.stockAdjustments[0]).toMatchObject({ number: 'IJ-1', refNo: 'PROD-21', refDate: '2026-12-10' });
    expect(screen.getByText('Ref No. PROD-21')).toBeInTheDocument();
    expect(readHistory(posted, '1')).toMatchObject({ closingQty: 0, rows: [{ qtyOut: 10, amount: 200, typeLabel: 'Inventory Journal' }] });
    expect(posted.stockAdjustments[0].expenses).toEqual([{ name: 'Labour', amount: 25 }]);
    expect(readHistory(posted, '2')).toMatchObject({ closingQty: 1, rows: [{ qtyIn: 1, amount: 225, typeLabel: 'Inventory Journal' }] });
  });

  it.each([
    ['both sections', 'Consumption,MAT-01,,2,20\nProduction,,Finished product,3,20', 2, 3],
    ['production only', 'Consumption,,,,\nProduction,,Finished product,3,20', null, 3],
    ['consumption only', 'Consumption,MAT-01,,2,20\nProduction,,,,', 2, null],
  ])('imports %s and offers a CSV template', async (_label, rows, consumed, produced) => {
    render(<InventoryJournals db={db} setDb={vi.fn()} currentCompany={company} warehouses={warehouses} activeWarehouseId="main" />);
    fireEvent.click(screen.getByRole('button', { name: 'New Inventory Journal' }));
    fireEvent.click(screen.getByRole('button', { name: 'Import' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Import line items' }));
    expect(dialog.getByRole('button', { name: 'Download template' })).toBeInTheDocument();
    fireEvent.change(dialog.getByLabelText(/CSV file/), {
      target: { files: [new File([`Section,Item Code,Item Name,Quantity,Rate\n${rows}`], 'journal.csv')] },
    });
    await waitFor(() => expect(dialog.getByRole('button', { name: 'Import lines' })).toBeEnabled());
    fireEvent.click(dialog.getByRole('button', { name: 'Import lines' }));
    expect(screen.getByLabelText('Production quantity 1')).toHaveValue(produced);
    expect(screen.getByLabelText('Consumption quantity 1')).toHaveValue(consumed);
  });

  it('customizes the number in the creation form and advances the saved series', () => {
    let snapshot;
    function Host() {
      const [data, setData] = useState({ ...db, companies: [company] });
      snapshot = data;
      return <InventoryJournals db={data} setDb={setData} currentCompany={data.companies[0]} warehouses={warehouses} activeWarehouseId="main" />;
    }
    render(<Host />);
    fireEvent.click(screen.getByRole('button', { name: 'New Inventory Journal' }));
    expect(screen.getByLabelText('Inventory Journal number series')).toHaveValue('default');
    fireEvent.click(screen.getByRole('button', { name: 'Inventory journal numbering settings' }));
    fireEvent.change(screen.getByLabelText('Custom text 1'), { target: { value: 'MFG-' } });
    fireEvent.change(screen.getByLabelText('Starting Number'), { target: { value: '12' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save', exact: true }));
    expect(screen.getByLabelText('Journal No.')).toHaveValue('MFG-12');
    fireEvent.click(screen.getByRole('button', { name: 'Save Draft' }));
    expect(snapshot.stockAdjustments[0].number).toBe('MFG-12');
    expect(snapshot.companies[0].docSettings.numbering.inventoryJournal.nextNumber).toBe(13);
  });

  it('lists Inventory Journal separately from Stock Adjustment in Document Numbering', () => {
    render(<NumberingSeriesDesigner db={{ ...db, stockAdjustments: [
      { companyId: 1, number: 'ADJ-1' }, { companyId: 1, number: 'IJ-1', kind: 'inventoryJournal' },
    ] }} currentCompany={company} setDb={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Inventory Journal', exact: true }));
    expect(screen.getByRole('heading', { name: 'Inventory Journal series' })).toBeInTheDocument();
    expect(screen.getByText('IJ-2')).toBeInTheDocument();
  });

  it('filters journals by a custom period and exports the same rows', () => {
    const journal = (number, date) => ({
      id: number, kind: 'inventoryJournal', companyId: 1, number, date, createdAt: date,
      warehouseId: 'main', warehouseName: 'Main Store', status: 'Posted',
      production: [{ itemName: 'Finished product', quantity: 1, rate: 200 }],
    });
    render(<InventoryJournals db={{ ...db, stockAdjustments: [
      journal('IJ-1', '2026-11-11'), journal('IJ-2', '2026-12-11'),
    ] }} setDb={vi.fn()} currentCompany={company} warehouses={warehouses} />);
    expect(screen.getByRole('button', { name: 'IJ-1' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Period' }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Period selection' }), { target: { value: 'custom' } });
    fireEvent.change(screen.getByLabelText('From date'), { target: { value: '2026-12-01' } });
    fireEvent.change(screen.getByLabelText('To date'), { target: { value: '2026-12-31' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(screen.queryByRole('button', { name: 'IJ-1' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'IJ-2' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Export inventory journals' }));
    expect(screen.getByRole('menuitem', { name: 'PDF' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Excel' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('menuitem', { name: 'CSV' }));
    expect(runListExport).toHaveBeenCalledWith(expect.objectContaining({
      format: 'csv', rows: [expect.objectContaining({ number: 'IJ-2', amount: 200 })],
    }));
  });

  it('rejects combined consumption above available stock and unbalanced values', () => {
    const consumption = [{ itemId: '1', quantity: 6, rate: 20 }, { itemId: '1', quantity: 5, rate: 20 }];
    expect(prepareInventoryJournal(db, 1, { ...form, consumption, production: [{ itemId: '2', quantity: 1, rate: 220 }] }).error).toMatch(/10 available/);
    expect(prepareInventoryJournal(db, 1, { ...form, production: [{ itemId: '2', quantity: 1, rate: 199 }] }).error).toMatch(/equal total consumption/);
    expect(db.stockAdjustments).toBeUndefined();
  });
});
