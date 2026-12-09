import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';

const count = z.number().int().nonnegative();
const result = z.object({
  version: z.literal(1),
  runs: z.array(z.object({
    id: z.uuid(),
    at: z.iso.datetime(),
    stores: z.object({ platform: z.boolean(), people: z.boolean(), payroll: z.boolean(), accounting: z.boolean() }).nullable(),
    workers: z.object({ total: count, late: count, failing: count }).nullable(),
    signals: z.object({ flagged: count }).nullable(),
  })).max(12),
});

export async function savedPlatformChecks(stateDir: string) {
  try {
    const text = await readFile(join(stateDir, 'platform-checks', 'runs.json'), 'utf8');
    return result.parse(JSON.parse(text)).runs;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}
