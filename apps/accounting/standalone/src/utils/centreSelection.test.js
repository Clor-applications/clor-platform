import { describe, expect, it } from 'vitest';
import { setDocumentCentre, setDocumentLineCentre } from './centreSelection';

describe('return document centre selection', () => {
  const original = { dimensions: [], items: [{ dimensions: [] }, { dimensions: [] }] };

  it('applies a header centre and keeps a manual line override when the header changes', () => {
    const withHeader = setDocumentCentre(original, 'COST_CENTRE', 'cost-a');
    const withOverride = setDocumentLineCentre(withHeader, 'COST_CENTRE', 1, 'cost-b');
    const changedHeader = setDocumentCentre(withOverride, 'COST_CENTRE', 'cost-c');
    expect(changedHeader.items[0].dimensions[0].allocations[0].dimensionId).toBe('cost-c');
    expect(changedHeader.items[1].dimensions[0].allocations[0].dimensionId).toBe('cost-b');
    expect(changedHeader.items[1].dimensions[0].source).toBe('MANUAL');
  });

  it('reverts a cleared line override to the selected header centre', () => {
    const withHeader = setDocumentCentre(original, 'PROFIT_CENTRE', 'profit-a');
    const withOverride = setDocumentLineCentre(withHeader, 'PROFIT_CENTRE', 0, 'profit-b');
    const cleared = setDocumentLineCentre(withOverride, 'PROFIT_CENTRE', 0, '');
    expect(cleared.items[0].dimensions[0].allocations[0].dimensionId).toBe('profit-a');
    expect(cleared.items[0].dimensions[0].source).toBe('HEADER');
  });
});
