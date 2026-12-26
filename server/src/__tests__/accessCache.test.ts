import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { clearAccessCacheOnWrite, cachedAccess, clearAccessCache, accessCacheTtlMs, forgetRequestReads, oncePerRead, withFreshAccess } from '../utils/accessCache.js';
import { runInTenant } from '../utils/tenantScope.js';

describe('accessCache', () => {
  beforeEach(() => {
    process.env.ACCESS_CACHE_TTL_MS = '60000';
    clearAccessCache();
  });
  afterEach(() => {
    delete process.env.ACCESS_CACHE_TTL_MS;
    clearAccessCache();
  });

  it('is off by default outside production', () => {
    delete process.env.ACCESS_CACHE_TTL_MS;
    expect(accessCacheTtlMs()).toBe(0);
  });

  it('runs the lookup once for repeated keys', async () => {
    let calls = 0;
    const load = async () => ++calls;
    expect(await cachedAccess('k', load)).toBe(1);
    expect(await cachedAccess('k', load)).toBe(1);
    expect(calls).toBe(1);
  });

  it('shares one in-flight lookup between concurrent callers', async () => {
    let calls = 0;
    const load = () => new Promise<number>((r) => setTimeout(() => r(++calls), 20));
    const results = await Promise.all(Array.from({ length: 25 }, () => cachedAccess('burst', load)));
    expect(new Set(results)).toEqual(new Set([1]));
    expect(calls).toBe(1);
  });

  it('does not cache results the caller rejects (denials)', async () => {
    let calls = 0;
    const load = async () => ({ denied: true, n: ++calls });
    await cachedAccess('deny', load, (v) => !v.denied);
    await cachedAccess('deny', load, (v) => !v.denied);
    expect(calls).toBe(2);
  });

  it('clearAccessCache forces a fresh lookup', async () => {
    let calls = 0;
    const load = async () => ++calls;
    await cachedAccess('c', load);
    clearAccessCache();
    expect(await cachedAccess('c', load)).toBe(2);
  });

  it('a clear during a lookup keeps that stale result out of the cache', async () => {
    let calls = 0;
    const load = () => new Promise<number>((r) => setTimeout(() => r(++calls), 20));
    const pending = cachedAccess('race', load);
    clearAccessCache();
    await pending;
    expect(await cachedAccess('race', load)).toBe(2);
  });

  it('never borrows a prior request’s permission answer for a list, download or write', async () => {
    const run = (method: string, check: () => Promise<void>) => new Promise<void>((resolve, reject) =>
      clearAccessCacheOnWrite({ method } as any, { on: () => {} } as any, () => { check().then(resolve, reject); }));
    let lookups = 0;
    const read = () => cachedAccess('access|member', async () => ++lookups);
    await run('GET', async () => { expect(await read()).toBe(1); expect(await read()).toBe(1); });
    await run('GET', async () => { expect(await read()).toBe(2); });
    await run('PUT', async () => { expect(await read()).toBe(3); expect(await read()).toBe(4); });
  });

  it('expires entries after the TTL', async () => {
    process.env.ACCESS_CACHE_TTL_MS = '10';
    let calls = 0;
    const load = async () => ++calls;
    await cachedAccess('t', load);
    await new Promise((r) => setTimeout(r, 25));
    expect(await cachedAccess('t', load)).toBe(2);
  });

  describe('a company setting read once for a page request', () => {
    const run = (method: string, check: () => Promise<void>) => new Promise<void>((resolve, reject) =>
      clearAccessCacheOnWrite({ method } as any, { on: () => {} } as any, () => { check().then(resolve, reject); }));
    let reads = 0;
    const setting = () => oncePerRead('plan|a', async () => ++reads);
    beforeEach(() => { reads = 0; });

    it('is read once in a GET, however many ask at the same time, and again in the next one', async () => {
      await run('GET', async () => {
        expect(await Promise.all([setting(), setting(), setting()])).toEqual([1, 1, 1]);
        expect(await setting()).toBe(1);
      });
      await run('GET', async () => { expect(await setting()).toBe(2); });
    });

    it('is read afresh every time in a write, in a background job and where fresh access is asked for', async () => {
      await run('POST', async () => { expect([await setting(), await setting()]).toEqual([1, 2]); });
      expect([await setting(), await setting()]).toEqual([3, 4]);
      await run('GET', async () => {
        expect(await setting()).toBe(5);
        await withFreshAccess(async () => { expect(await setting()).toBe(6); });
      });
    });

    it('never gives one company the answer read inside another', async () => {
      await run('GET', async () => {
        expect(await runInTenant('org-one', setting)).toBe(1);
        expect(await runInTenant('org-two', setting)).toBe(2);
        expect(await runInTenant('org-one', setting)).toBe(1);
      });
    });

    it('is read again after the request settles it on the way, and after a failed read', async () => {
      await run('GET', async () => {
        expect(await setting()).toBe(1);
        forgetRequestReads();
        expect(await setting()).toBe(2);
        await expect(oncePerRead('broken', async () => { throw new Error('no database'); })).rejects.toThrow('no database');
        expect(await oncePerRead('broken', async () => 'back')).toBe('back');
      });
    });
  });
});
