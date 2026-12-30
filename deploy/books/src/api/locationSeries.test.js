import { expect, it } from 'vitest';
import { mergeLocationSeries, numberRequest } from './locationSeries';
import { getVoucherSeries } from '../utils/docSettings';

it('keeps location counters and server IDs separate on switching back', () => {
  const row = { docType: 'INVOICE', isDefault: true, isActive: true };
  const a = mergeLocationSeries({}, 'A', [{ ...row, id: 'sa', branchId: 'A', nextNumber: 8 }]);
  const docSettings = mergeLocationSeries(a, 'B', [
    { ...row, id: 'shared', nextNumber: 22 },
    { ...row, id: 'sb', branchId: 'B', nextNumber: 3 },
  ]);
  for (const [branchId, serverId, nextNumber] of [['A', 'sa', 8], ['B', 'sb', 3], ['A', 'sa', 8]]) {
    const [settings] = getVoucherSeries({ docSettings }, 'invoice', branchId);
    expect(settings).toMatchObject({ serverId, nextNumber });
    expect(numberRequest(settings, 'preview', true, branchId)).toEqual({ branchId, seriesId: serverId, number: undefined });
    expect(numberRequest(settings, 'custom', false, branchId)).toEqual({ branchId, number: 'custom' });
  }
});

it('ignores unscoped and foreign series in a location response', () => {
  const docSettings = mergeLocationSeries({}, 'B', [
    { docType: 'INVOICE', id: 'a', branchId: 'A', isDefault: true },
    { docType: 'INVOICE', id: 'legacy', branchId: null },
    { docType: 'INVOICE', id: 'b', branchId: 'B', isDefault: true },
  ]);
  expect(getVoucherSeries({ docSettings }, 'invoice', 'B').map(s => s.serverId)).toEqual(['b']);
});
