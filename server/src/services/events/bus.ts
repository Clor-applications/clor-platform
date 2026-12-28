import type { Prisma } from '../../generated/platform/index.js';
import { platformPrisma, type PlatformDb } from '../../utils/platformPrisma.js';
import { outsideTenant } from '../../utils/tenantScope.js';
import { exclusive, leaseFor } from '../jobLease.js';
import { registerJob } from '../jobRegistry.js';
import { isAppEntitled } from '../subscriptions.js';

/**
 * The platform event bus (docs/platform/PLUGINS-PLAN.md, step 2).
 *
 * People's outbox, made one for every app. An event is a row written in the
 * same transaction as the change it reports, so a crash between the change and
 * the send loses nothing: the worker finds it on its next tick. Names carry a
 * version (accounting.voucher.posted.v1).
 *
 * Handlers register with a stable id. Each handler's success with an event is
 * recorded (PlatformEventDelivery), so an event delivered again, after a crash
 * or when a second handler failed, runs only the handlers that have not yet
 * succeeded: one effect each. A handler that belongs to a plugin runs only for
 * companies whose subscription includes that plugin.
 *
 * A handler that keeps failing makes its event wait on a schedule that backs
 * off, then park with the error; Ops lists parked events and can retry one.
 */

export const PLATFORM_EVENTS = [
  'workspace.agent.drafted.v1',
  'workspace.agent.reviewed.v1',
  'accounting.voucher.posted.v1',
  'accounting.voucher.edited.v1',
  'accounting.voucher.cancelled.v1',
  'accounting.period.closed.v1',
  'accounting.period.reopened.v1',
  'accounting.invoice.issued.v1',
  'pos.sale.completed.v1',
  'pos.day.closed.v1',
  'payroll.run.approved.v1',
  'payroll.run.paid.v1',
  'filing.acknowledged.v1',
] as const;

/** People's catalogue is forwarded as it is (services/people/outbox.ts), so its names are events here too. */
export type PlatformEventName = (typeof PLATFORM_EVENTS)[number] | `people.${string}.v${number}`;

export const isEventName = (name: string): name is PlatformEventName =>
  (PLATFORM_EVENTS as readonly string[]).includes(name) || /^people\.[a-z_.]+\.v\d+$/.test(name);

export type PlatformEnvelope = {
  eventId: string;
  name: PlatformEventName;
  version: number;
  accountId: string;
  orgId: string;
  subjectId: string | null;
  occurredAt: string;
  correlationId: string | null;
  data: Record<string, unknown>;
};

export type EventWho = { accountId: string; orgId: string; correlationId?: string | null };

/** Queue an event inside the caller's platform transaction. */
export async function emitEvent(tx: PlatformDb, who: EventWho, name: PlatformEventName, data: Record<string, unknown>, subjectId: string | null = null) {
  if (!isEventName(name)) throw new Error(`Unknown event ${name}`);
  return tx.platformOutboxEvent.create({
    data: { accountId: who.accountId, orgId: who.orgId, name, subjectId, correlationId: who.correlationId ?? null, payload: data as Prisma.InputJsonValue },
    select: { id: true, name: true },
  });
}

/**
 * Bring in an event that was written transactionally to another app's outbox
 * (People's, in its own database). `sourceKey` is unique, so forwarding the
 * same source event twice queues it once.
 */
export async function forwardEvent(sourceKey: string, who: EventWho, name: PlatformEventName, data: Record<string, unknown>, subjectId: string | null, occurredAt: Date) {
  await outsideTenant('events: forward from an app outbox', () =>
    platformPrisma.platformOutboxEvent.upsert({
      where: { sourceKey },
      create: { sourceKey, accountId: who.accountId, orgId: who.orgId, name, subjectId, correlationId: who.correlationId ?? null, payload: data as Prisma.InputJsonValue, occurredAt },
      update: {},
    }),
  );
}

export type EventHandler = (event: PlatformEnvelope) => Promise<void>;
type Registered = { id: string; name: PlatformEventName | '*'; plugin: string | null; fn: EventHandler };
const registry = new Map<string, Registered>();

/**
 * Register a handler. `id` must be stable across releases (it is what records
 * a success); `plugin` is the plugin code whose subscription the company must
 * hold for the handler to run.
 */
export function onEvent(name: PlatformEventName | '*', id: string, fn: EventHandler, opts: { plugin?: string } = {}) {
  if (registry.has(id)) throw new Error(`Event handler ${id} is already registered`);
  registry.set(id, { id, name, plugin: opts.plugin ?? null, fn });
  return () => {
    registry.delete(id);
  };
}

/** A minute, five, thirty, two hours, twelve; then parked. */
export const EVENT_RETRY_MINUTES = [1, 5, 30, 120, 720];

const toEnvelope = (r: { id: string; name: string; accountId: string; orgId: string; subjectId: string | null; occurredAt: Date; correlationId: string | null; payload: unknown }): PlatformEnvelope => ({
  eventId: r.id,
  name: r.name as PlatformEventName,
  version: Number(/\.v(\d+)$/.exec(r.name)?.[1] || 1),
  accountId: r.accountId,
  orgId: r.orgId,
  subjectId: r.subjectId,
  occurredAt: r.occurredAt.toISOString(),
  correlationId: r.correlationId,
  data: (r.payload || {}) as Record<string, unknown>,
});

const message = (e: unknown) => String(e instanceof Error ? e.message : e).slice(0, 500);

/**
 * Deliver what is due, oldest first. Safe to call at any time: handlers that
 * already succeeded with an event are skipped.
 */
export async function deliverEvents(now = new Date(), limit = 50) {
  return outsideTenant('job: platform events', async () => {
    const due = await platformPrisma.platformOutboxEvent.findMany({
      where: { status: 'PENDING', OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] },
      orderBy: { occurredAt: 'asc' },
      take: limit,
    });
    let delivered = 0;
    let failed = 0;
    let parked = 0;
    const entitled = new Map<string, boolean>();
    const holds = async (accountId: string, plugin: string) => {
      const key = `${accountId}:${plugin}`;
      if (!entitled.has(key)) entitled.set(key, await isAppEntitled(accountId, plugin));
      return entitled.get(key)!;
    };
    for (const row of due) {
      const envelope = toEnvelope(row);
      const done = new Set((await platformPrisma.platformEventDelivery.findMany({ where: { eventId: row.id }, select: { handler: true } })).map((d) => d.handler));
      const list = [...registry.values()].filter((h) => (h.name === row.name || h.name === '*') && !done.has(h.id));
      const errors: string[] = [];
      for (const h of list) {
        if (h.plugin && !(await holds(row.accountId, h.plugin))) continue;
        try {
          await h.fn(envelope);
          await platformPrisma.platformEventDelivery.upsert({
            where: { eventId_handler: { eventId: row.id, handler: h.id } },
            create: { eventId: row.id, orgId: row.orgId, handler: h.id },
            update: {},
          });
        } catch (e) {
          errors.push(`${h.id}: ${message(e)}`);
        }
      }
      if (!errors.length) {
        await platformPrisma.platformOutboxEvent.update({ where: { id: row.id }, data: { status: 'DELIVERED', deliveredAt: new Date(), attempts: { increment: 1 }, lastError: null, nextAttemptAt: null } });
        delivered += 1;
        continue;
      }
      const attempts = row.attempts + 1;
      const park = attempts > EVENT_RETRY_MINUTES.length;
      const wait = EVENT_RETRY_MINUTES[Math.min(attempts - 1, EVENT_RETRY_MINUTES.length - 1)];
      const lastError = errors.join('; ').slice(0, 1000);
      await platformPrisma.platformOutboxEvent.update({
        where: { id: row.id },
        data: park
          ? { attempts, lastError, status: 'PARKED', parkedAt: now, nextAttemptAt: null }
          : { attempts, lastError, nextAttemptAt: new Date(now.getTime() + wait * 60_000) },
      });
      // eslint-disable-next-line no-console
      (park ? console.error : console.warn)(`[platform-events] ${row.name} ${row.id} ${park ? `parked after ${attempts} attempts` : `failed (attempt ${attempts}, next in ${wait} min)`}: ${lastError.slice(0, 300)}`);
      if (park) parked += 1;
      else failed += 1;
    }
    return { due: due.length, delivered, failed, parked };
  });
}

/** Parked events, newest first, for Ops. Across companies; names and errors, never the payload. */
export async function parkedEvents(limit = 100) {
  return outsideTenant('ops: parked platform events', () =>
    platformPrisma.platformOutboxEvent.findMany({
      where: { status: 'PARKED' },
      orderBy: { parkedAt: 'desc' },
      take: Math.min(Math.max(1, limit), 500),
      select: { id: true, accountId: true, orgId: true, name: true, subjectId: true, occurredAt: true, attempts: true, lastError: true, parkedAt: true },
    }),
  );
}

export async function parkedEventCount() {
  return outsideTenant('ops: count parked platform events', () => platformPrisma.platformOutboxEvent.count({ where: { status: 'PARKED' } }));
}

/** Put a parked event back in the queue for the next tick. Handlers that already succeeded stay skipped. */
export async function retryParkedEvent(id: string) {
  return outsideTenant('ops: retry a parked platform event', async () => {
    const r = await platformPrisma.platformOutboxEvent.updateMany({ where: { id, status: 'PARKED' }, data: { status: 'PENDING', attempts: 0, nextAttemptAt: null, parkedAt: null } });
    return r.count === 1;
  });
}

/** Every five seconds, under a lease so only one instance sends. */
export function startPlatformEvents({ intervalMs = 5_000, startupDelayMs = 20_000 } = {}) {
  if (String(process.env.PLATFORM_EVENTS || '').toLowerCase() === 'off') return () => {};
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await exclusive('platform.events', leaseFor(intervalMs), () => deliverEvents());
    } catch (e) {
      // eslint-disable-next-line no-console
      console.error('[platform-events] run failed:', message(e));
    } finally {
      running = false;
    }
  };
  registerJob('startPlatformEvents', tick, intervalMs);
  const startup = setTimeout(tick, startupDelayMs);
  const timer = setInterval(tick, intervalMs);
  startup.unref?.();
  timer.unref?.();
  return () => {
    clearTimeout(startup);
    clearInterval(timer);
  };
}
