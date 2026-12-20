import { describe, expect, it } from 'vitest';
import { buildItemTransactionHistory } from './itemTransactionHistory';
import {book} from './itemTransactionHistory.fixtures';
describe('item transaction records',()=>{
 it('includes old history, both returns, adjustments and transfer legs with source references',()=>{
  const ledger=buildItemTransactionHistory({db:book,companyId:1,itemId:1});
  expect(ledger.rows).toHaveLength(7);expect(ledger.openingQty).toBe(10);expect(ledger.closingQty).toBe(11);
  expect(ledger.rows[0]).toMatchObject({voucherNumber:'BILL-1',refNo:'SUP-009',refDate:'2022-12-30',partyName:'Vendor',warehouseName:'Main Store',locationName:'Main location'});
  expect(ledger.rows.at(-1)).toMatchObject({date:'2023-01-08',qtyIn:2,refNo:'MOVE-1'});
  expect(ledger.rows.map(row => row.typeLabel)).toEqual(['Purchase', 'Sales', 'Credit note', 'Debit note', 'Stock adjustment', 'Warehouse transfer', 'Warehouse transfer']);
  expect(ledger.rows[0].document.items).toHaveLength(2);
 });
 it('honours company, warehouse and date scope with a correct opening balance',()=>{
  const db={...book,bills:[...book.bills,{...book.bills[0],id:9,companyId:2,items:[{itemId:1,quantity:999}]}]};
  const ledger=buildItemTransactionHistory({db,companyId:1,itemId:1,warehouseIds:['1'],fromDate:'2023-01-02',toDate:'2023-01-06'});
  expect(ledger.openingQty).toBe(15);expect(ledger.rows).toHaveLength(5);expect(ledger.closingQty).toBe(9);
  expect(ledger.rows.every(row=>row.warehouseId==='1')).toBe(true);
 });
});

it('labels a transfer between distinct locations as a Location transfer', () => {
 const db = { ...book, stockTransfers: book.stockTransfers.map(row => ({ ...row, sourceBranchId: 1, targetBranchId: 2 })) };
 const ledger = buildItemTransactionHistory({ db, companyId: 1, itemId: 1 });
 expect(ledger.rows.slice(-2).map(row => row.typeLabel)).toEqual(['Location transfer', 'Location transfer']);
});
