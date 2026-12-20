import {fireEvent,render,screen,within} from '@testing-library/react';
import {expect,it,vi} from 'vitest';
import InventoryModule from './InventoryModule';
import ItemTransactionPage from './ItemTransactionPage';
import {book,company} from './itemTransactionHistory.fixtures';
const exports=vi.hoisted(()=>({runListExport:vi.fn()}));
vi.mock('../../components/list/exportMenu',async original=>({...await original(),runListExport:exports.runListExport}));
it('opens a full item page instead of a popup and returns to the inventory list',()=>{
 const openModal=vi.fn();render(<InventoryModule db={book} currentCompany={company} warehouses={book.warehouses} openModal={openModal}/>);
 fireEvent.click(screen.getByRole('button',{name:'View transactions for Cycle'}));
 expect(screen.getByRole('region',{name:'Item transaction page'})).toBeTruthy();expect(openModal).not.toHaveBeenCalled();
 expect(screen.getByRole('button',{name:'Period'}).textContent).toContain('PeriodAll periods');expect(screen.getByRole('button',{name:'View BILL-1'})).toBeTruthy();
 fireEvent.click(screen.getByRole('button',{name:'Back to inventory'}));expect(screen.getByRole('heading',{name:'Inventory'})).toBeTruthy();
});
it('shows reference dates, the full source entry and consistent export fields',()=>{
 render(<ItemTransactionPage db={book} currentCompany={company} itemId={1} onBack={()=>{}}/>);
 const table=screen.getByRole('table',{name:'Item transactions'});expect(within(table).getAllByRole('columnheader').map(cell => cell.textContent)).toEqual(['Date', 'Document no.', 'Transaction type', 'Party', 'Location', 'Warehouse', 'Quantity', 'Amount']);
 fireEvent.click(screen.getByRole('button',{name:'View BILL-1'}));
 const record=screen.getByRole('region',{name:'Purchase bill details'});
 expect(within(record).getByRole('heading',{name:'BILL-1'})).toBeTruthy();
 expect(within(record).getByRole('button',{name:'Journal entry'})).toBeTruthy();
 fireEvent.click(screen.getByRole('button',{name:'Back to transactions',exact:true}));
 fireEvent.click(screen.getByRole('button',{name:/^Layout/}));
 fireEvent.click(screen.getByRole('button',{name:/Create new layout/}));
 fireEvent.click(screen.getByRole('checkbox',{name:'Ref no.'}));
 fireEvent.click(screen.getByRole('button',{name:'Save',exact:true}));
 expect(within(screen.getByRole('table',{name:'Item transactions'})).getByText('SUP-009')).toBeTruthy();
 fireEvent.click(screen.getByRole('button',{name:'Export',exact:true}));fireEvent.click(screen.getByRole('menuitem',{name:'Excel'}));
 const call=exports.runListExport.mock.calls.at(-1)[0];expect(call.rows).toHaveLength(7);expect(call.columns.find(column=>column.header==='Ref no.').cell(call.rows[0])).toBe('SUP-009');
});
it('filters by custom dates without losing preceding opening movements',()=>{
 render(<ItemTransactionPage db={book} currentCompany={company} itemId={1} onBack={()=>{}}/>);
 fireEvent.click(screen.getByRole('button',{name:'Period'}));
 fireEvent.change(screen.getByRole('combobox',{name:'Period selection'}),{target:{value:'custom'}});fireEvent.change(screen.getByLabelText('From date'),{target:{value:'2023-01-02'}});fireEvent.change(screen.getByLabelText('To date'),{target:{value:'2023-01-04'}});
 expect(screen.getByRole('button',{name:'View BILL-1'})).toBeTruthy();
 fireEvent.click(screen.getByRole('button',{name:'Apply'}));
 expect(screen.queryByLabelText('From date')).toBeNull();
 expect(screen.queryByRole('button',{name:'View BILL-1'})).toBeNull();expect(screen.getByRole('button',{name:'View INV-1'})).toBeTruthy();
});

it('opens the Sales invoice page and a dedicated transfer page from the same history', () => {
 render(<ItemTransactionPage db={book} currentCompany={company} itemId={1}/>);
 fireEvent.click(screen.getByRole('button',{name:'View INV-1'}));
 expect(within(screen.getByRole('region',{name:'Invoice details'})).getByRole('button',{name:'Journal entry'})).toBeTruthy();
 fireEvent.click(screen.getByRole('button',{name:'Back to transactions'}));
 fireEvent.click(screen.getAllByRole('button',{name:'View WT-1'})[0]);
 const transfer = screen.getByRole('region',{name:'Warehouse transfer details'});
 expect(within(transfer).getByRole('heading',{name:'WT-1',level:1})).toBeTruthy();
 expect(screen.queryByRole('table',{name:'Item transactions'})).toBeNull();
 fireEvent.click(within(transfer).getByRole('button',{name:'Back to list'}));
 expect(screen.getByRole('table',{name:'Item transactions'})).toBeTruthy();
});

it.each([
 ['Warehouse transfer', 'WT-1', 1],
 ['Location transfer', 'WT-1', 2],
 ['Stock adjustment', 'ADJ-1', 1],
])('reuses the %s detail tabs and preserves the history filter', (label, number, targetBranchId) => {
 const db = {
  ...book,
  stockTransfers: [{ ...book.stockTransfers[0], sourceBranchId: 1, targetBranchId }],
  stockAdjustments: [{ ...book.stockAdjustments[0], number: 'ADJ-1' }],
 };
 render(<ItemTransactionPage db={db} currentCompany={company} itemId={1}/>);
 fireEvent.change(screen.getByRole('searchbox'), { target: { value: number } });
 fireEvent.click(screen.getAllByRole('button', { name: `View ${number}` })[0]);
 const page = screen.getByRole('region', { name: `${label} details` });
 expect(within(page).getByRole('button', { name: 'Attachments' })).toBeTruthy();
 expect(within(page).getByRole('button', { name: 'Activity log' })).toBeTruthy();
 fireEvent.click(within(page).getByRole('button', { name: 'Back to list' }));
 expect(screen.getByRole('searchbox').value).toBe(number);
 expect(screen.queryByRole('button', { name: 'View BILL-1' })).toBeNull();
});
