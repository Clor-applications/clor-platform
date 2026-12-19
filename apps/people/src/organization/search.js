import { findPeople } from '@ui/personnel/search';
import { listBranches } from './api';

export async function findPeopleAndBranches(query) {
  const code = query.trim().toLowerCase();
  const branches = code.length >= 2 ? listBranches().catch(() => []) : Promise.resolve([]);
  const [people, rows] = await Promise.all([findPeople(query).catch(() => []), branches]);
  const exact = rows.filter((branch) => String(branch.branchCode || '').toLowerCase() === code);
  return [
    ...exact.map((branch) => ({
      key: `branch:${branch.id}`,
      label: branch.branchName,
      detail: branch.branchCode,
      group: 'Branches',
      screen: 'branches',
      params: { branch: String(branch.id) },
      _s: 125,
    })),
    ...people,
  ];
}
