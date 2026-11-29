/** Allocation arithmetic shared by cost and profit centres.
 *
 * The caller validates company ownership and dimension status against the
 * database. This module only allocates an already known line amount, in paise,
 * so the journal cannot gain or lose money through floating-point rounding.
 */
export type DimensionAllocationInput = {
  dimensionId: string;
  percentage?: number;
  amount?: number;
};

export type ResolvedDimensionAllocation = {
  dimensionId: string;
  amount: number;
};

export class DimensionAllocationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DimensionAllocationError';
  }
}

const paise = (value: number) => Math.round(value * 100);

export function resolveDimensionAllocations(
  sourceAmount: number,
  mode: 'percentage' | 'amount',
  allocations: DimensionAllocationInput[],
): ResolvedDimensionAllocation[] {
  if (!Number.isFinite(sourceAmount) || sourceAmount <= 0 || paise(sourceAmount) <= 0) {
    throw new DimensionAllocationError('Source amount must be greater than zero');
  }
  if (!Array.isArray(allocations) || !allocations.length) {
    throw new DimensionAllocationError('Choose at least one dimension');
  }

  const ids = new Set<string>();
  for (const row of allocations) {
    const id = String(row?.dimensionId || '').trim();
    if (!id) throw new DimensionAllocationError('Every allocation needs a dimension');
    if (ids.has(id)) throw new DimensionAllocationError('A dimension cannot appear twice on one line');
    ids.add(id);
  }

  const total = paise(sourceAmount);
  if (mode === 'amount') {
    const resolved = allocations.map((row) => {
      const amount = Number(row.amount);
      if (!Number.isFinite(amount) || amount <= 0 || Math.abs(amount * 100 - paise(amount)) > 1e-6) {
        throw new DimensionAllocationError('Allocated amounts must be positive to two decimal places');
      }
      return { dimensionId: row.dimensionId.trim(), amountPaise: paise(amount) };
    });
    if (resolved.reduce((sum, row) => sum + row.amountPaise, 0) !== total) {
      throw new DimensionAllocationError('Allocated amounts must equal the source amount');
    }
    return resolved.map((row) => ({ dimensionId: row.dimensionId, amount: row.amountPaise / 100 }));
  }

  if (mode !== 'percentage') throw new DimensionAllocationError('Unknown allocation mode');
  const percentages = allocations.map((row) => Number(row.percentage));
  if (percentages.some((value) => !Number.isFinite(value) || value <= 0 || value > 100)) {
    throw new DimensionAllocationError('Each percentage must be greater than zero and at most 100');
  }
  if (Math.abs(percentages.reduce((sum, value) => sum + value, 0) - 100) > 1e-6) {
    throw new DimensionAllocationError('Allocation percentages must total 100%');
  }

  let remaining = total;
  return allocations.map((row, index) => {
    const amountPaise = index === allocations.length - 1
      ? remaining
      : Math.round(total * percentages[index] / 100);
    if (amountPaise <= 0 || amountPaise > remaining) {
      throw new DimensionAllocationError('An allocation rounds to zero or exceeds the source amount');
    }
    remaining -= amountPaise;
    return { dimensionId: row.dimensionId.trim(), amount: amountPaise / 100 };
  });
}
