import { webcrypto } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { importKey, rememberProgress, resumeProgress } from './importProgress';

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); localStorage.clear(); });

it('resumes by file, operator, company and kind, without storing row values or restoring consent', async () => {
  vi.stubGlobal('crypto', webcrypto);
  vi.useFakeTimers();
  const records = ['first', 'second', 'third'].map((name, i) => ({ number: i + 2, values: { email: name + '@example.test' } }));
  const id = await importKey('member', 'org', 'invitations', records);
  expect(id).toHaveLength(64);
  const fresh = records.map(row => ({ ...row, state: 'ready', body: {} }));
  expect(rememberProgress(id, [{ state: 'saved' }, { state: 'pending' }, { state: 'issue' }])).toBe(true);
  expect(JSON.stringify(localStorage)).not.toMatch(/example|email|member|org|invitations/);
  expect(resumeProgress(id, fresh).rows.map(row => row.state)).toEqual(['skipped', 'ready', 'ready']);
  for (const other of [
    await importKey('member', 'org', 'branches', records),
    await importKey('member', 'other', 'invitations', records),
    await importKey('other', 'org', 'invitations', records),
    await importKey('member', 'org', 'invitations', records.slice().reverse()),
  ]) expect(resumeProgress(other, fresh)).toBeNull();
  vi.advanceTimersByTime(7 * 86400_000);
  expect(resumeProgress(id, fresh)).toBeNull();
});

it('continues a fresh review when storage is blocked or corrupt', async () => {
  vi.stubGlobal('crypto', {});
  expect(await importKey('a', 'b', 'invitations', [])).toBeNull();
  expect(rememberProgress(null, [])).toBe(false);
  localStorage.setItem('clor.import.progress.v1', '{');
  expect(resumeProgress('test', [])).toBeNull();
});
