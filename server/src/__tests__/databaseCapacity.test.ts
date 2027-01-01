import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { checkPoolBudget, readCapacity } from '../services/databaseCapacity.js';

const aws = Object.fromEntries(readFileSync(new URL('../../../deploy/aws/api.env', import.meta.url), 'utf8')
  .split('\n').filter(line => line.startsWith('DB_POOL_')).map(line => line.split('=')));
for (const key of ['MAIN', 'PLATFORM', 'PEOPLE', 'PAYROLL']) {
  aws[key === 'MAIN' ? 'DATABASE_URL' : key + '_DATABASE_URL'] =
    'postgresql://localhost/test?connection_limit=' + aws['DB_POOL_' + key];
}
const capacity = { maximum: 87, reserved: 9, roleLimit: -1 };

it('checks the four configured pools including overlap and operational headroom', () => {
  expect(checkPoolBudget(capacity, aws)).toEqual({ total: 30, budget: 30, required: 78, available: 78 });
  expect(() => checkPoolBudget({ ...capacity, maximum: 86 }, aws)).toThrow(/77 usable/);
  expect(() => checkPoolBudget({ ...capacity, roleLimit: 64 }, aws)).toThrow(/64 usable/);
  expect(() => checkPoolBudget(capacity, { ...aws, DATABASE_URL: 'postgresql://localhost/db?connection_limit=9' })).toThrow(/31\/30/);
  expect(() => checkPoolBudget(capacity, { ...aws, PEOPLE_DATABASE_URL: 'postgresql://localhost/db' })).toThrow(/connection_limit/);
});

it('reads server and role limits through the application connection', async () => {
  const result = await readCapacity();
  expect(result.maximum).toBeGreaterThan(result.reserved);
  expect(result.reserved).toBeGreaterThanOrEqual(0);
  expect(result.roleLimit).toBeGreaterThanOrEqual(-1);
});

// Run separately with one worker and the suite's disposable local database.
// Saturating every pool while other test files run would skew this measurement.
it.runIf(process.env.CLOR_POOL_LOAD_TEST === '1')('bounds two overlapping API processes under four times pool demand', async () => {
  const clients = [
    ['MAIN', (await import('@prisma/client')).PrismaClient],
    ['PLATFORM', (await import('../generated/platform/index.js')).PrismaClient],
    ['PEOPLE', (await import('../generated/people/index.js')).PrismaClient],
    ['PAYROLL', (await import('../generated/payroll/index.js')).PrismaClient],
  ] as const;
  const pools = [1, 2].flatMap(() => clients.map(([key, Client]) => {
    const url = new URL(process.env[key === 'MAIN' ? 'DATABASE_URL' : key + '_DATABASE_URL']!);
    if (!['127.0.0.1', 'localhost'].includes(url.hostname) || !/^\/clor_test_\d+$/.test(url.pathname) || url.searchParams.has('host')) {
      throw new Error('Pool testing requires a disposable local test database.');
    }
    const limit = Number(aws['DB_POOL_' + key]);
    url.searchParams.set('connection_limit', String(limit));
    url.searchParams.set('pool_timeout', aws.DB_POOL_TIMEOUT_SECONDS);
    return { client: new Client({ datasourceUrl: url.href }), limit };
  }));
  try {
    const used = await Promise.all(pools.map(async ({ client, limit }) => {
      const ids = await Promise.all(Array.from({ length: 4 * limit }, async () => {
        const [row] = await client.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid FROM pg_sleep(0.05)`;
        return row.pid;
      }));
      expect(new Set(ids).size).toBeLessThanOrEqual(limit);
      return ids;
    }));
    expect(used.flat()).toHaveLength(240);
    expect(new Set(used.flat()).size).toBeLessThanOrEqual(60);
  } finally {
    await Promise.all(pools.map(({ client }) => client.$disconnect()));
  }
}, 30_000);
