import { resolveDimensionAllocations } from './dimensionAllocation.js';
import type { DimensionAllocationInput } from './dimensionAllocation.js';
type DimensionGroups = Array<{ kind: 'COST_CENTRE' | 'PROFIT_CENTRE'; mode: 'percentage' | 'amount'; allocations: DimensionAllocationInput[] }> | undefined;

/** Convert a document-currency amount split to the base-currency journal line.
 * The last allocation absorbs the one-paisa FX remainder, so the split always
 * reconciles exactly to the posted line. Percentage groups need no conversion.
 */
export function toBaseDimensionGroups(groups: DimensionGroups, documentAmount: number, baseAmount: number, rate: number): DimensionGroups {
  if (!groups?.length || rate === 1) return groups;
  return groups.map((group) => {
    if (group.mode !== 'amount') return group;
    const resolved = resolveDimensionAllocations(documentAmount, 'amount', group.allocations);
    const targetPaise = Math.round(baseAmount * 100);
    let remaining = targetPaise;
    const allocations = resolved.map((row, index) => {
      const amountPaise = index === resolved.length - 1 ? remaining : Math.round(row.amount * rate * 100);
      remaining -= amountPaise;
      return { dimensionId: row.dimensionId, amount: amountPaise / 100 };
    });
    return { ...group, allocations };
  });
}
