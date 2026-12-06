import { expect, it, vi } from 'vitest';
import { findPeople } from '@ui/personnel/search';
import { listBranches } from './api';
import { findPeopleAndBranches } from './search';

vi.mock('@ui/personnel/search', () => ({ findPeople: vi.fn() }));
vi.mock('./api', () => ({ listBranches: vi.fn() }));

it('finds exact branch codes despite duplicate names or a failing directory lookup', async () => {
  findPeople.mockRejectedValue(new Error('Unavailable'));
  listBranches.mockResolvedValue([{ id: 'first', branchName: 'Office', branchCode: 'QA-BR1' }, { id: 'second', branchName: 'Office', branchCode: 'QA-BR2' }]);
  const hits = await findPeopleAndBranches('qa-br2');
  expect(hits).toEqual([expect.objectContaining({ label: 'Office', detail: 'QA-BR2', screen: 'branches', params: { branch: 'second' } })]);
  expect(await findPeopleAndBranches('QA-BR')).toEqual([]);
});
