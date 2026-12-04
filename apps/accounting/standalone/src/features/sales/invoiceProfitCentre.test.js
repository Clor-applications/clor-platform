import { describe, expect, it } from 'vitest';
import { applyInvoiceLineProfitCentre, applyInvoiceProfitCentre } from './invoiceProfitCentre';

const selected = (item) => item.dimensions.find((group) => group.kind === 'PROFIT_CENTRE');

describe('invoice profit centre allocation', () => {
  it('applies the header to every line while preserving a manual line choice', () => {
    const invoice = { dimensions: [], items: [{ dimensions: [] }, { dimensions: [] }] };
    const first = applyInvoiceProfitCentre(invoice, 'retail');
    expect(first.items.map((item) => selected(item).allocations[0].dimensionId)).toEqual(['retail', 'retail']);
    const override = applyInvoiceLineProfitCentre(first, 1, 'services');
    const changedHeader = applyInvoiceProfitCentre(override, 'wholesale');
    expect(changedHeader.items.map((item) => selected(item).allocations[0].dimensionId)).toEqual(['wholesale', 'services']);
    expect(selected(changedHeader.items[1]).source).toBe('MANUAL');
    const reset = applyInvoiceLineProfitCentre(changedHeader, 1, '');
    expect(selected(reset.items[1]).allocations[0].dimensionId).toBe('wholesale');
  });
});
