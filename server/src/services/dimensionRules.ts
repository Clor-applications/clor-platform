import type { DimensionAllocationInput } from './dimensionAllocation.js';

export type DimensionContext = {
  date: string;
  branchId?: string | null;
  warehouseId?: string | null;
  customerId?: string | null;
  vendorId?: string | null;
  salespersonId?: string | null;
  itemId?: string | null;
  itemCategoryId?: string | null;
  transactionType?: string | null;
  pos?: boolean;
};
export type AllocationGroup = { mode: 'percentage' | 'amount'; allocations: DimensionAllocationInput[] };
export type RuleCandidate = { id: string; priority: number; effectiveFrom: string | null; effectiveTo: string | null; criteriaJson: string; allocationJson: string; isActive: boolean };

const criterionKeys = ['branchId', 'warehouseId', 'customerId', 'vendorId', 'salespersonId', 'itemId', 'itemCategoryId', 'transactionType', 'pos'] as const;
export type DimensionCriteria = Partial<Pick<DimensionContext, typeof criterionKeys[number]>>;

export function validCriteria(value: unknown): value is DimensionCriteria {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return Object.entries(value).every(([key, expected]) => criterionKeys.includes(key as any)
    && (key === 'pos' ? typeof expected === 'boolean' : typeof expected === 'string' && expected.trim().length > 0));
}

export function selectDimensionRule(rules: RuleCandidate[], context: DimensionContext): { ruleId: string; group: AllocationGroup } | null {
  const sorted = [...rules].sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id));
  for (const rule of sorted) {
    if (!rule.isActive || (rule.effectiveFrom && context.date < rule.effectiveFrom) || (rule.effectiveTo && context.date > rule.effectiveTo)) continue;
    let criteria: unknown;
    let group: AllocationGroup;
    try { criteria = JSON.parse(rule.criteriaJson); group = JSON.parse(rule.allocationJson); } catch { continue; }
    if (!validCriteria(criteria) || !Object.entries(criteria).every(([key, expected]) => context[key as keyof DimensionContext] === expected)) continue;
    if (!group || !['amount', 'percentage'].includes(group.mode) || !Array.isArray(group.allocations) || !group.allocations.length) continue;
    return { ruleId: rule.id, group };
  }
  return null;
}
