import { expect, it } from 'vitest';
import { compareValues } from './compareColumnValues';

it('orders names and document references naturally', () => {
  expect(['Tara', 'Aditi', 'Kiran'].sort(compareValues)).toEqual(['Aditi', 'Kiran', 'Tara']);
  expect(['INV-10', 'REF-1', 'INV-2'].sort(compareValues)).toEqual(['INV-2', 'INV-10', 'REF-1']);
});
it('orders signed balances and formatted Indian currency numerically', () => {
  expect(['₹1,02,500.50', '₹100', '₹9', '-₹30'].sort(compareValues)).toEqual(['-₹30', '₹9', '₹100', '₹1,02,500.50']);
});
