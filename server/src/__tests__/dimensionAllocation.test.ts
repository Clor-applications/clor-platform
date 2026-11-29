import { describe, expect, it } from 'vitest';
import { resolveDimensionAllocations } from '../services/dimensionAllocation.js';
import { toBaseDimensionGroups } from '../services/dimensionCurrency.js';

describe('dimension allocation arithmetic', () => {
  it('allocates percentages exactly to the paisa', () => {
    expect(resolveDimensionAllocations(100000, 'percentage', [
      { dimensionId: 'admin', percentage: 40 },
      { dimensionId: 'sales', percentage: 35 },
      { dimensionId: 'marketing', percentage: 25 },
    ])).toEqual([
      { dimensionId: 'admin', amount: 40000 },
      { dimensionId: 'sales', amount: 35000 },
      { dimensionId: 'marketing', amount: 25000 },
    ]);
    expect(resolveDimensionAllocations(0.05, 'percentage', [
      { dimensionId: 'one', percentage: 33.3333 },
      { dimensionId: 'two', percentage: 33.3333 },
      { dimensionId: 'three', percentage: 33.3334 },
    ]).reduce((sum, row) => sum + Math.round(row.amount * 100), 0)).toBe(5);
  });

  it('accepts amounts only when they reconcile to the source', () => {
    expect(resolveDimensionAllocations(1.01, 'amount', [
      { dimensionId: 'one', amount: 0.50 },
      { dimensionId: 'two', amount: 0.51 },
    ])).toHaveLength(2);
    expect(() => resolveDimensionAllocations(1.01, 'amount', [
      { dimensionId: 'one', amount: 0.50 },
    ])).toThrow('must equal');
  });

  it('rejects duplicate centres and invalid percentages', () => {
    expect(() => resolveDimensionAllocations(100, 'percentage', [
      { dimensionId: 'same', percentage: 50 },
      { dimensionId: 'same', percentage: 50 },
    ])).toThrow('twice');
    expect(() => resolveDimensionAllocations(100, 'percentage', [
      { dimensionId: 'one', percentage: 40 },
      { dimensionId: 'two', percentage: 50 },
    ])).toThrow('100%');
  });

  it('converts an amount split into base currency without losing a paisa', () => {
    const converted = toBaseDimensionGroups([{ kind: 'PROFIT_CENTRE', mode: 'amount', allocations: [{ dimensionId: 'a', amount: 0.5 }, { dimensionId: 'b', amount: 0.51 }] }], 1.01, 84.28, 83.4455);
    expect(converted?.[0].allocations.reduce((sum, row) => sum + Math.round(Number(row.amount) * 100), 0)).toBe(8428);
    expect(converted?.[0].allocations.map((row) => row.dimensionId)).toEqual(['a', 'b']);
  });
});
