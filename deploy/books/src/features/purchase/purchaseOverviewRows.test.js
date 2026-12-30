import { expect, it } from 'vitest';
import { purchaseOverviewRows } from './purchaseOverviewRows';

it('includes current and older bills across permitted locations and isolates companies', () => {
  const rows = [
    { companyId: '1', branchId: 'east', total: 200 },
    { companyId: 1, branchId: 'west', date: '2020-01-01', total: 300 },
    { companyId: 1, warehouseId: 7, total: 50 },
    { companyId: 1, branchId: 'south', total: 900 },
    { companyId: 2, branchId: 'east', total: 800 },
  ];
  const permitted = restricted => purchaseOverviewRows(rows, 1, restricted, new Set(['east', 'west']), new Set(['7']));
  expect(permitted(true)).toEqual(rows.slice(0, 3));
  expect(permitted(false)).toEqual(rows.slice(0, 4));
});
