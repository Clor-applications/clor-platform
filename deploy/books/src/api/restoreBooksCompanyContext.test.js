import { afterEach, expect, it } from 'vitest';
import { booksCompanyCode, restoreBooksCompanyContext } from './restoreBooksCompanyContext';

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

it('uses the company named in the Books link and refuses an unassigned company', () => {
  const context = {
    activeOrgId: 'other-company', allowedBranchIds: ['other-branch'],
    orgs: [{ orgId: 'invoice-company', org: { code: '8591194751' } }],
  };
  localStorage.setItem('activeOrgId', 'other-company');
  localStorage.setItem('activeWarehouseId', 'other-warehouse');
  const code = booksCompanyCode('/o/8591194751/');
  expect(restoreBooksCompanyContext(context, localStorage, code)).toEqual({ org: 'invoice-company', branch: '', warehouse: '' });
  expect(() => restoreBooksCompanyContext(context, localStorage, '1234567890')).toThrow('You do not have access');
  expect(localStorage.getItem('activeOrgId')).toBe('invoice-company');
});

it('resolves code-less company switches only for a membership and leaves rejected switches intact', () => {
  const context = { activeOrgId: 'old', orgs: [{ orgId: 'old' }, { orgId: 'created' }] };
  localStorage.setItem('activeOrgId', 'old');
  expect(() => restoreBooksCompanyContext(context, localStorage, '', 'unassigned')).toThrow('You do not have access');
  expect(localStorage.getItem('activeOrgId')).toBe('old');
  expect(restoreBooksCompanyContext(context, localStorage, '', 'created').org).toBe('created');
});
