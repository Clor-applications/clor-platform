import { describe, expect, it, vi } from 'vitest';
import { defaults, matchingCustomers, photoKey, printPos } from './posOptions';

describe('POS options', () => {
  it('matches secondary contacts without choosing between customers that share a mobile', () => {
    const list = [{ mobile: '09876543210' }, { contacts: [{ mobile: '+91-98765-43210' }] }];
    expect(matchingCustomers(list, '9876543210')).toEqual(list);
    expect(matchingCustomers(list, '9876')).toEqual([]);
  });

  it('uses a stable photo key across devices with different local item IDs', () => {
    expect(photoKey({ backendItemId: 'abc', id: 99 })).toBe(photoKey({ backendItemId: 'abc', id: 11 }));
  });

  it('prints receipts as text, respects copy count, and hides the mobile number by default', () => {
    const doc = document.implementation.createHTMLDocument('');
    const print = vi.fn();
    const spy = vi.spyOn(window, 'open').mockReturnValue({ document: doc, focus: vi.fn(), print });
    try {
      const receipt = { number: 'POS-1', customerName: '<b>Buyer</b>', customerMobile: '1234567890',
        rewardPoints: 5, items: [], total: 500, subtotal: 500, gstTotal: 0, date: '2026-12-01',
        posFields: [{ label: 'Reference', value: 'ABC' }], tender: 'CARD', paymentOptionName: 'HDFC Card' };
      printPos(receipt, { name: 'Store' }, { ...defaults, printSize: '58mm Thermal', copies: 2 });
      expect(doc.querySelectorAll('article')).toHaveLength(2);
      expect(doc.querySelector('b')).toBeNull();
      expect(doc.body.textContent).toContain('Reference · ABC');
      expect(doc.body.textContent).toContain('Paid by HDFC Card');
      expect(doc.body.textContent).toContain('Points earned +5');
      expect(doc.body.textContent).not.toContain('1234567890');
      expect(print).toHaveBeenCalledTimes(1);
    } finally { spy.mockRestore(); }
  });
});
