import { expect, it } from 'vitest';
import { localDocuments, serverLines } from './documentItems';

it('round trips stock lines without changing free text, unknown items or the source', () => {
  const catalogue = [{ id: 5, backendItemId: 'itm-2' }];
  const items = [{ itemId: 'itm-2', quantity: 3 }, { description: 'Freight' }, { itemId: 'unknown' }];
  const [doc] = localDocuments([{ items }], catalogue);
  expect(doc.items[0].itemId).toBe(5);
  expect(serverLines(doc.items, catalogue)).toEqual(items);
  expect(serverLines([{ itemId: '5' }], catalogue)).toEqual([{ itemId: 'itm-2' }]);
  expect(items[0].itemId).toBe('itm-2');
});
