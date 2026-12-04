import { afterEach, expect, it } from 'vitest';
import { restoreBooksCompanyContext } from './restoreBooksCompanyContext';

afterEach(() => localStorage.clear());

it('recovers a permitted company and drops a stale branch and warehouse', () => {
  localStorage.setItem('activeOrgId', 'stale');
  localStorage.setItem('activeBranchId', 'stale-branch');
  localStorage.setItem('activeWarehouseId', 'stale-store');
  expect(restoreBooksCompanyContext({
    orgs: [{ orgId: 'archived', org: { archivedAt: '2026-12-01' } }, { orgId: 'books' }],
  }, localStorage)).toEqual({ org: 'books', branch: '', warehouse: '' });
  expect(localStorage.getItem('activeOrgId')).toBe('books');
  expect(localStorage.getItem('activeBranchId')).toBeNull();
});

it('keeps the authorized company and chooses an allowed branch when needed', () => {
  localStorage.setItem('activeOrgId', 'books');
  expect(restoreBooksCompanyContext({
    activeOrgId: 'books', allowedBranchIds: ['head-office'],
  }, localStorage)).toEqual({ org: 'books', branch: 'head-office', warehouse: '' });
  expect(localStorage.getItem('branchId')).toBe('head-office');
});
