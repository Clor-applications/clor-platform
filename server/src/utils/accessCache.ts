import { AsyncLocalStorage } from 'node:async_hooks';
import type { Request, Response, NextFunction } from 'express';

// Request-local promises avoid stale permissions across API workers. A new
// authenticated request must see a branch transfer even with an old token.
const requestAccess = new AsyncLocalStorage<Map<string, Promise<unknown>> | null>();
const MAX_ENTRIES = 5000;

type Entry = { value: unknown; expires: number };
const store = new Map<string, Entry>();
const inflight = new Map<string, Promise<unknown>>();
let generation = 0;

export function accessCacheTtlMs() {
  const raw = process.env.ACCESS_CACHE_TTL_MS;
  if (raw !== undefined && raw !== '') return Math.max(0, Number(raw) || 0);
  return process.env.NODE_ENV === 'production' ? 30_000 : 0;
}

/**
 * Returns the cached value for `key`, or runs `load` and caches what it returns.
 * `keep` decides whether a result is worth caching (e.g. only grants, never denials).
 */
export async function cachedAccess<T>(key: string, load: () => Promise<T>, keep: (value: T) => boolean = () => true, maxTtlMs = Infinity): Promise<T> {
  const local = requestAccess.getStore();
  if (local === null || maxTtlMs <= 0) return load();
  if (local) {
    const existing = local.get(key);
    if (existing) return existing as Promise<T>;
    const result = load();
    local.set(key, result);
    try {
      const value = await result;
      if (!keep(value)) local.delete(key);
      return value;
    } catch (err) {
      local.delete(key);
      throw err;
    }
  }
  const ttl = Math.min(accessCacheTtlMs(), maxTtlMs);
  if (ttl <= 0) return load();

  const hit = store.get(key);
  if (hit && hit.expires > Date.now()) return hit.value as T;

  const pending = inflight.get(key);
  if (pending) return pending as Promise<T>;

  // A clear that happens while this load runs must not be undone by it.
  const startedAt = generation;
  const p = load()
    .then((value) => {
      if (startedAt === generation && keep(value)) {
        if (store.size >= MAX_ENTRIES) store.clear();
        store.set(key, { value, expires: Date.now() + ttl });
      }
      return value;
    })
    .finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

export function clearAccessCache() {
  requestAccess.getStore()?.clear();
  generation++;
  store.clear();
  inflight.clear();
}

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Drops the whole cache after any request that may have written something. */
export function clearAccessCacheOnWrite(req: Request, res: Response, next: NextFunction) {
  if (!READ_METHODS.has(req.method)) res.on('finish', clearAccessCache);
  requestAccess.run(READ_METHODS.has(req.method) ? new Map() : null, next);
}

// Sensitive report reads and background deliveries must check current access.
export function withFreshAccess<T>(fn: () => T) {
  return requestAccess.run(null, fn);
}
