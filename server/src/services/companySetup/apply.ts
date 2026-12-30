import { platformPrisma } from '../../utils/platformPrisma.js';
import { peoplePrisma } from '../../utils/peoplePrisma.js';
import { payrollPrisma } from '../../utils/payrollPrisma.js';
import { outsideTenant, runInTenant } from '../../utils/tenantScope.js';
import { FILL_VERSION, ensureSampleCompany } from '../sampleCompany.js';
import { areaByKey, offeredAreas, orderAreas } from './registry.js';
import { captureAreas, loadSetup } from './setups.js';
import type { Db, IdMap } from './types.js';

/**
 * The apply engine (plan U3, KTD3). A CompanyStart row records which areas a
 * new company takes and how far each got. applyStart runs the areas in order,
 * each in one transaction on its own database, and after each one writes the
 * area's status and the grown id map back to the row. A failed area rolls back
 * whole and is marked failed; the next call skips the areas already done and
 * tries the rest again. Nothing is copied twice: done areas are skipped, and
 * every area's apply is find-or-create on a natural key besides.
 */

type AreaState = { status: 'pending' | 'done' | 'failed'; error?: string; at?: string; created?: number; reused?: number };

const scoped = <T>(fn: () => Promise<T>) => outsideTenant('company start: account-owned job record', fn);

const clients: Record<Db, any> = { platform: platformPrisma, people: peoplePrisma, payroll: payrollPrisma };

/* The sample company's setup, read once per FILL_VERSION in this process. */
let sampleCache: { version: number; data: Record<string, unknown> } | null = null;

/** Every offered area of the sample company, cached until FILL_VERSION changes. */
export async function captureSample(): Promise<Record<string, unknown>> {
  if (sampleCache && sampleCache.version === FILL_VERSION) return sampleCache.data;
  const s = await ensureSampleCompany();
  const data = await captureAreas({ accountId: s.accountId, orgId: s.orgId, userId: s.ownerUserId }, offeredAreas().map((a) => a.key));
  sampleCache = { version: FILL_VERSION, data };
  return data;
}

/** Tests only: forget the cached sample setup. */
export const forgetSampleCapture = () => {
  sampleCache = null;
};

export const pendingAreas = (keys: string[]) =>
  Object.fromEntries(keys.map(k => [k, { status: 'pending' } satisfies AreaState]));

/** Record a start for a company already made (U4, U6 make the company first, or later on proof). */
export async function createStart(input: { accountId: string; userId: string; orgId: string | null; source: 'sample' | 'setup'; setupId?: string | null; areas: unknown; clientEmail?: string | null; companyName?: string | null; status?: string }) {
  const keys = orderAreas(input.areas);
  if (input.source === 'setup') {
    const setup = await loadSetup(input.accountId, String(input.setupId || ''));
    const saved = new Set((setup.areas as string[]) || []);
    for (const k of keys.filter((k) => !saved.has(k))) keys.splice(keys.indexOf(k), 1);
  }
  const areaStatus = pendingAreas(keys);
  return scoped(() =>
    platformPrisma.companyStart.create({
      data: {
        accountId: input.accountId,
        orgId: input.orgId,
        setupId: input.source === 'setup' ? String(input.setupId) : null,
        source: input.source,
        areas: keys,
        areaStatus,
        status: input.status || 'setting_up',
        createdByUserId: input.userId,
        clientEmail: input.clientEmail ?? null,
        companyName: input.companyName ?? null,
      },
    })
  );
}

const running = new Map<string, Promise<unknown>>();

/** Apply every area of a start not yet done. Safe to call again after a failure; concurrent calls share one run. */
export function applyStart(startId: string) {
  const going = running.get(startId);
  if (going) return going as ReturnType<typeof run>;
  const p = run(startId).finally(() => running.delete(startId));
  running.set(startId, p);
  return p;
}

async function run(startId: string) {
  const start = await scoped(() => platformPrisma.companyStart.findUnique({ where: { id: startId } }));
  if (!start) throw new Error('Company start not found.');
  if (!start.orgId) throw new Error('This start has no company yet.');
  const org = await scoped(() => platformPrisma.org.findUnique({ where: { id: start.orgId! }, select: { id: true, accountId: true, createdByUserId: true } }));
  /*
   * A client start (U6) is the CA firm's row, setup and all, but its company is made in the
   * client's own account when the client takes it over: there the company's account is the
   * client's, and what the areas write is written as the client who owns it.
   */
  const forClient = start.source === 'setup' && Boolean(start.clientEmail);
  if (!org || (!forClient && org.accountId !== start.accountId)) throw new Error('The start\'s company is not in its account.');

  const data: Record<string, any> = start.source === 'setup' ? ((await loadSetup(start.accountId, String(start.setupId))).data as any) : await captureSample();
  const target = forClient
    ? { accountId: org.accountId, orgId: start.orgId, userId: String(org.createdByUserId || start.createdByUserId) }
    : { accountId: start.accountId, orgId: start.orgId, userId: start.createdByUserId };
  const status: Record<string, AreaState> = { ...((start.areaStatus as any) || {}) };
  let idMap: IdMap = { ...((start.idMap as any) || {}) };

  for (const key of (start.areas as string[]) || []) {
    if (status[key]?.status === 'done') continue;
    const area = areaByKey.get(key);
    if (!area) {
      status[key] = { status: 'failed', error: 'This area is no longer offered.', at: new Date().toISOString() };
      continue;
    }
    /* A working copy: ids made inside a transaction that rolls back must not stay in the map. */
    const working: IdMap = { ...idMap };
    try {
      const counts = await runInTenant(target.orgId, () =>
        clients[area.db].$transaction((tx: any) => area.apply(tx, target, data[key] ?? {}, working), { timeout: 120_000 })
      );
      idMap = working;
      status[key] = { status: 'done', at: new Date().toISOString(), ...counts };
    } catch (err: any) {
      status[key] = { status: 'failed', error: String(err?.message || err).slice(0, 500), at: new Date().toISOString() };
    }
    await scoped(() => platformPrisma.companyStart.update({ where: { id: startId }, data: { areaStatus: status as any, idMap: idMap as any } }));
  }

  const allDone = ((start.areas as string[]) || []).every((k) => status[k]?.status === 'done');
  return scoped(() => platformPrisma.companyStart.update({ where: { id: startId }, data: { status: allDone ? 'done' : 'failed', areaStatus: status as any, idMap: idMap as any } }));
}
