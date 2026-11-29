import { describe, expect, it } from 'vitest';
import { adminApp } from '../manifest';
import { resolveScreenOpen } from '../../../packages/shell/openParams';
import { readScreenSearch, screenSearch } from '../../../packages/shell/splitNav';

describe('retired Admin Center Company users links', () => {
  it('redirects the former screen without adding a menu entry', () => {
    expect(resolveScreenOpen(adminApp, 'users', null)).toEqual({ open: 'members', params: null });
    expect(adminApp.nav.some(({ key }) => key === 'users')).toBe(false);
  });

  it.each([
    '?app=admin&open=users&s.user=staff123&s.do=leave',
    '?app=admin&open=users&user=staff123&do=leave',
  ])('keeps the selected person and leave action from %s', (address) => {
    const { open, params } = readScreenSearch(address);
    const route = resolveScreenOpen(adminApp, open, params);
    expect(route).toEqual({ open: 'members', params: { do: 'leave', member: 'staff123' } });
    const canonical = new URLSearchParams(screenSearch(address, { app: 'admin', ...route }));
    expect(canonical.get('open')).toBe('members');
    expect(canonical.get('s.member')).toBe('staff123');
    expect(canonical.get('s.do')).toBe('leave');
    expect(canonical.has('s.user') || canonical.has('user') || canonical.has('do')).toBe(false);
  });
});
