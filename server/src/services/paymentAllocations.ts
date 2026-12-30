import { z } from 'zod';
import type { PostingLine } from './ledger.js';
import { toBaseDimensionGroups } from './dimensionCurrency.js';
import { round2, toBase } from './fx.js';
const dimensionGroup = z.object({ kind: z.enum(['COST_CENTRE', 'PROFIT_CENTRE']), mode: z.enum(['percentage', 'amount']), allocations: z.array(z.object({ dimensionId: z.string().min(1), percentage: z.number().optional(), amount: z.number().optional() })).min(1), source: z.enum(['MANUAL', 'HEADER', 'RULE', 'INHERITED']).optional() });
export const paymentLedgerAllocationSchema = z.object({ ledgerAccountId: z.string().min(1), amount: z.number().positive(), description: z.string().max(500).optional(), partyType: z.enum(['CUSTOMER', 'VENDOR']).optional().nullable(), partyId: z.string().optional().nullable(), dimensions: z.array(dimensionGroup).max(2).optional() });
type Allocation = z.infer<typeof paymentLedgerAllocationSchema>;
export function paymentCounterLines(body: { ledgerAllocations?: Allocation[]; direction: string; partyId?: string | null; partyType?: 'CUSTOMER' | 'VENDOR' | null }, gross: number, rate: number, fx: number): PostingLine[] | null {
  if (!body.ledgerAllocations?.length) return null;
  const allocated = round2(body.ledgerAllocations.reduce((sum, line) => sum + line.amount, 0));
  if (allocated > gross + 0.005) throw new Error('Ledger allocations exceed the payment total.');
  const remainder = round2(gross - allocated);
  if (remainder > 0.005 && !body.partyId) throw new Error('Allocate the complete payment to ledgers.');
  const incoming = body.direction === 'RECEIPT';
  const rows: Array<{ ledgerAccountId?: string; controlKind?: 'AR' | 'AP'; amount: number; description?: string; partyId?: string | null; partyType?: 'CUSTOMER' | 'VENDOR' | null; dimensions?: PostingLine['dimensions'] }> = body.ledgerAllocations.map(line => ({ ...line }));
  if (remainder > 0.005) rows.push({ controlKind: incoming ? 'AR' : 'AP', amount: remainder, partyId: body.partyId, partyType: body.partyType });
  const target = round2(toBase(gross, rate) - fx);
  let assigned = 0;
  return rows.map((row, index) => {
    const amount = index === rows.length - 1 ? round2(target - assigned) : toBase(row.amount, rate);
    assigned = round2(assigned + amount);
    return { ledgerAccountId: row.ledgerAccountId, controlKind: row.controlKind, description: row.description, partyType: row.partyType, partyId: row.partyId, debit: incoming ? 0 : amount, credit: incoming ? amount : 0, dimensions: toBaseDimensionGroups(row.dimensions, row.amount, amount, rate) };
  });
}
