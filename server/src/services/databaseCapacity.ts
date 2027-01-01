import { prisma } from '../utils/prisma.js';
import { poolOptions } from '../utils/runtimeLimits.js';
import { outsideTenant } from '../utils/tenantScope.js';

type Capacity = { maximum: number; reserved: number; roleLimit: number };

// The four application databases share one RDS instance and login. Read only
// PostgreSQL configuration, never tenant data or other applications' tables.
export async function readCapacity(): Promise<Capacity> {
  const [row] = await outsideTenant('startup: database connection budget', () =>
    prisma.$queryRaw<Capacity[]>`
      SELECT current_setting('max_connections')::int AS maximum,
             current_setting('superuser_reserved_connections')::int
               + COALESCE(current_setting('reserved_connections', true)::int, 0)
               + COALESCE(current_setting('rds.rds_reserved_connections', true)::int, 0) AS reserved,
             rolconnlimit AS "roleLimit"
      FROM pg_roles WHERE rolname = current_user`,
  );
  if (!row) throw new Error('Cannot determine the database connection budget.');
  return row;
}

export function checkPoolBudget(capacity: Capacity, env: NodeJS.ProcessEnv = process.env) {
  const budget = Number(env.DB_POOL_PROCESS_BUDGET);
  if (!Number.isSafeInteger(budget) || budget < 8) throw new Error('Invalid DB_POOL_PROCESS_BUDGET.');
  let total = 0;
  for (const key of ['DATABASE_URL', 'PLATFORM_DATABASE_URL', 'PEOPLE_DATABASE_URL', 'PAYROLL_DATABASE_URL']) {
    const url = env[key];
    if (!url) throw new Error('Missing ' + key + ' for pool sizing.');
    const params = new URL(poolOptions(url, env).datasourceUrl || url).searchParams;
    const limit = Number(params.get('connection_limit'));
    if (params.getAll('connection_limit').length !== 1 || !Number.isSafeInteger(limit) || limit < 2) {
      throw new Error('Expected one explicit connection_limit of at least 2 for ' + key);
    }
    total += limit;
  }
  // Budget the full candidate even during the reduced-pool AWS readiness run.
  // Two API processes, preview (8), Console (4), migrations and operations (6).
  const required = 2 * budget + 18;
  const available = Math.min(capacity.maximum - capacity.reserved, capacity.roleLimit < 0 ? Infinity : capacity.roleLimit);
  if (total > budget || required > available) {
    throw new Error(`Database capacity exceeded: ${total}/${budget} per process, ${required} required, ${available} usable.`);
  }
  return { total, budget, required, available };
}
