// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { financialYearLabel, financialYearOf, returnYear, returnYears } from './gstYear';

describe('the year a GST return belongs to', () => {
  it('opens on last year through April, when March is filed', () => {
    expect(returnYear(new Date(2026, 2, 31))).toBe(2025);
    expect(returnYear(new Date(2026, 3, 1))).toBe(2025);
    expect(returnYear(new Date(2026, 3, 30))).toBe(2025);
    expect(returnYear(new Date(2026, 4, 1))).toBe(2026);
    expect(returnYear(new Date(2027, 0, 10))).toBe(2026);
  });
  it('reads a year from a date', () => {
    expect(financialYearOf('2026-03-31')).toBe(2025);
    expect(financialYearOf('2026-04-01')).toBe(2026);
    expect(financialYearOf('')).toBeNull();
    expect(financialYearLabel(2025)).toBe('2025-26');
    expect(financialYearLabel(2099)).toBe('2099-00');
  });
  it('offers this year, last year and every year with documents', () => {
    expect(returnYears([{ date: '2022-05-01' }, { billDate: '2010-01-01' }, { date: '2031-01-01' }], new Date(2026, 3, 1))).toEqual([2026, 2025, 2022]);
  });
});
