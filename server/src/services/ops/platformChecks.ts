import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { StoreChecks } from '../../routes/status.js';

const FILE = 'runs.json';
const MAX_RUNS = 12;
const AGAIN_MS = 30_000;
const PROBE_MS = 6000;

type HealthEvidence = {
  workers: { state: string }[];
  signals: { count: number }[];
};

type CheckRun = {
  id: string;
  at: string;
  stores: StoreChecks | null;
  workers: { total: number; failing: number; late: number } | null;
  signals: { flagged: number } | null;
};

async function within<T>(probe: () => Promise<T>): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      Promise.resolve().then(probe).catch(() => null),
      new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), PROBE_MS); }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export function platformCheckRunner(probes: {
  stores: () => Promise<StoreChecks>;
  health: () => Promise<HealthEvidence>;
  directory?: () => string | undefined;
  now?: () => number;
}) {
  const directory = probes.directory || (() => process.env.OPS_PLATFORM_CHECKS_DIR);
  const now = probes.now || Date.now;
  let running = false;

  async function history(dir: string): Promise<CheckRun[]> {
    try {
      const data = JSON.parse(await readFile(join(dir, FILE), 'utf8'));
      if (data.version !== 1 || !Array.isArray(data.runs)) throw new Error('Invalid platform check history');
      return data.runs.slice(0, MAX_RUNS);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
  }

  return {
    async read() {
      const dir = directory();
      return { configured: Boolean(dir), runs: dir ? await history(dir) : [] };
    },

    async run(record: (id: string) => Promise<unknown>) {
      const dir = directory();
      if (!dir) return { status: 'disabled' } as const;
      if (running) return { status: 'busy' } as const;
      running = true;
      try {
        const previous = await history(dir);
        if (previous[0] && now() - Date.parse(previous[0].at) < AGAIN_MS) return { status: 'recent', run: previous[0] } as const;
        const id = randomUUID();
        await record(id);
        const [stores, health] = await Promise.all([within(probes.stores), within(probes.health)]);
        const run: CheckRun = {
          id, at: new Date(now()).toISOString(), stores,
          workers: health ? {
            total: health.workers.length,
            failing: health.workers.filter(({ state }) => state === 'failing').length,
            late: health.workers.filter(({ state }) => state === 'late').length,
          } : null,
          signals: health ? { flagged: health.signals.filter(({ count }) => count > 0).length } : null,
        };
        const runs = [run, ...previous].slice(0, MAX_RUNS);
        const temp = join(dir, id + '.tmp');
        try {
          await writeFile(temp, JSON.stringify({ version: 1, runs }), { flag: 'wx', mode: 0o644 });
          await rename(temp, join(dir, FILE));
        } finally {
          await rm(temp, { force: true }).catch(() => {});
        }
        return { status: 'saved', runs } as const;
      } finally {
        running = false;
      }
    },
  };
}
