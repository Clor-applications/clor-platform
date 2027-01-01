// Connection budgets are per process and per Prisma client. An explicit URL
// option always wins, e.g. when accounting needs more capacity than payroll.
function positive(value: string | undefined, key: string, fallback?: number) {
  if (!value?.trim()) return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 2_147_483_647) throw new Error(`Invalid ${key}: expected a positive integer.`);
  return n;
}

export function poolOptions(url: string | undefined, env = process.env): { datasourceUrl?: string } {
  const limit = positive(env.DB_CONNECTION_LIMIT, 'DB_CONNECTION_LIMIT');
  const wait = positive(env.DB_POOL_TIMEOUT_SECONDS, 'DB_POOL_TIMEOUT_SECONDS');
  if (!url || (!limit && !wait)) return {};
  let db: URL;
  try {
    db = new URL(url);
  } catch {
    throw new Error('Invalid database URL for connection pooling.');
  }
  if (limit && !db.searchParams.has('connection_limit')) db.searchParams.set('connection_limit', String(limit));
  if (wait && !db.searchParams.has('pool_timeout')) db.searchParams.set('pool_timeout', String(wait));
  return { datasourceUrl: db.toString() };
}

export function httpLimits(env = process.env) {
  const requestTimeout = positive(env.HTTP_REQUEST_TIMEOUT_MS, 'HTTP_REQUEST_TIMEOUT_MS', 120_000)!;
  return {
    requestTimeout,
    headersTimeout: Math.min(requestTimeout, positive(env.HTTP_HEADERS_TIMEOUT_MS, 'HTTP_HEADERS_TIMEOUT_MS', 15_000)!),
    connectionsCheckingInterval: Math.min(5000, requestTimeout),
    idleTimeout: positive(env.HTTP_IDLE_TIMEOUT_MS, 'HTTP_IDLE_TIMEOUT_MS', 300_000)!,
  };
}
