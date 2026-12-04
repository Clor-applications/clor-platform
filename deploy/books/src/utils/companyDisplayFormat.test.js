import { describe, expect, it } from 'vitest';
import { formatDateIn } from './dates';
import { formatMoney, formatNumber } from './money';

describe('company display formats', () => {
  const indian = { profile: { companySettings: { baseCurrency: 'INR', numberFormat: '12,34,567.89', decimalPlaces: 2, dateFormat: 'DD-MM-YYYY' } } };
  const western = { profile: { companySettings: { baseCurrency: 'USD', numberFormat: '1,234,567.89', decimalPlaces: 0, dateFormat: 'MM/DD/YYYY' } } };

  it('keeps each company date and number conventions separate', () => {
    expect(formatDateIn('2026-11-14', indian)).toBe('14-11-2026');
    expect(formatDateIn('2026-11-14', western)).toBe('11/14/2026');
    expect(formatNumber(1234567.89, indian)).toBe('12,34,567.89');
    expect(formatNumber(1234567.89, western)).toBe('1,234,568');
    expect(formatMoney(1234567.89, indian)).toContain('12,34,567.89');
    expect(formatMoney(1234567.89, western)).toContain('1,234,568');
  });
});
