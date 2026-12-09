import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * The platform event bus (docs/platform/PLUGINS-PLAN.md, step 2): events are
 * written with the change, a crash between the change and the send loses
 * none, a redelivered event has one effect per handler, a handler that keeps
 * failing parks the event for Ops, and a plugin handler runs only for
 * companies that hold the plugin.
 */
const plan = vi.hoisted(() => ({ entitled: new Set<string>() }));
vi.mock('../services/subscriptions.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../services/subscriptions.js')>();
  return { ...real, isAppEntitled: async (accountId: string, code: string) => plan.entitled.has(`${accountId}:${code}`) };
});

const { platformPrisma } = await import('../utils/platformPrisma.js');
const { outsideTenant } = await import('../utils/tenantScope.js');
const bus = await import('../services/events/bus.js');

const rnd = () => Math.random().toString(36).slice(2, 10);
const who = () => ({ accountId: `acc_${rnd()}`, orgId: `org_${rnd()}`, correlationId: `c_${rnd()}` });
const offs: (() => void)[] = [];
afterEach(() => {
  offs.splice(0).forEach((off) => off());
  plan.entitled.clear();
});
const row = (id: string) => outsideTenant('test', () => platformPrisma.platformOutboxEvent.findUniqueOrThrow({ where: { id } }));
/* Other suites share the database: deliver until this test's event is no longer due. */
async function drain(id: string, now = new Date()) {
  for (let i = 0; i < 20; i += 1) {
    await bus.deliverEvents(now, 500);
    const r = await row(id);
    if (r.status !== 'PENDING' || (r.nextAttemptAt && r.nextAttemptAt > now)) return r;
  }
  return row(id);
}

describe('platform event bus', () => {
  it('writes the event in the same transaction as the change: a rollback leaves none', async () => {
    const w = who();
    await expect(
      outsideTenant('test', () =>
        platformPrisma.$transaction(async (tx) => {
          await bus.emitEvent(tx, w, 'payroll.run.approved.v1', { runId: 'r1' }, 'r1');
          throw new Error('crash before commit');
        }),
      ),
    ).rejects.toThrow('crash before commit');
    const n = await outsideTenant('test', () => platformPrisma.platformOutboxEvent.count({ where: { orgId: w.orgId } }));
    expect(n).toBe(0);
  });

  it('a crash after commit loses nothing: the next tick delivers', async () => {
    const w = who();
    const seen: string[] = [];
    offs.push(bus.onEvent('payroll.run.paid.v1', `t.crash.${rnd()}`, async (e) => void (e.orgId === w.orgId && seen.push(e.eventId))));
    const ev = await outsideTenant('test', () => platformPrisma.$transaction((tx) => bus.emitEvent(tx, w, 'payroll.run.paid.v1', { runId: 'r2' }, 'r2')));
    /* No worker ran; the process "restarts" and the worker picks it up. */
    const r = await drain(ev.id);
    expect(r.status).toBe('DELIVERED');
    expect(seen).toEqual([ev.id]);
  });

  it('a redelivered event runs only the handlers that have not succeeded', async () => {
    const w = who();
    let good = 0;
    let flaky = 0;
    offs.push(bus.onEvent('accounting.voucher.posted.v1', `t.good.${rnd()}`, async (e) => void (e.orgId === w.orgId && (good += 1))));
    offs.push(
      bus.onEvent('accounting.voucher.posted.v1', `t.flaky.${rnd()}`, async (e) => {
        if (e.orgId !== w.orgId) return;
        flaky += 1;
        if (flaky === 1) throw new Error('store down');
      }),
    );
    const ev = await outsideTenant('test', () => bus.emitEvent(platformPrisma, w, 'accounting.voucher.posted.v1', { voucherId: 'v1' }, 'v1'));
    const first = await drain(ev.id);
    expect(first.status).toBe('PENDING');
    expect(first.lastError).toContain('store down');
    const later = new Date(Date.now() + 2 * 60_000);
    const second = await drain(ev.id, later);
    expect(second.status).toBe('DELIVERED');
    expect(good).toBe(1);
    expect(flaky).toBe(2);
  });

  it('a handler that keeps failing parks the event; Ops lists it and can retry it', async () => {
    const w = who();
    offs.push(bus.onEvent('pos.day.closed.v1', `t.broken.${rnd()}`, async (e) => {
      if (e.orgId === w.orgId) throw new Error('always broken');
    }));
    const ev = await outsideTenant('test', () => bus.emitEvent(platformPrisma, w, 'pos.day.closed.v1', {}, null));
    let at = Date.now();
    let r = await drain(ev.id, new Date(at));
    for (let i = 0; i < bus.EVENT_RETRY_MINUTES.length && r.status === 'PENDING'; i += 1) {
      at = r.nextAttemptAt!.getTime() + 1000;
      r = await drain(ev.id, new Date(at));
    }
    expect(r.status).toBe('PARKED');
    expect(r.attempts).toBe(bus.EVENT_RETRY_MINUTES.length + 1);
    expect((await bus.parkedEvents(500)).some((p) => p.id === ev.id)).toBe(true);
    expect(await bus.retryParkedEvent(ev.id)).toBe(true);
    expect((await row(ev.id)).status).toBe('PENDING');
    expect(await bus.retryParkedEvent(ev.id)).toBe(false);
  });

  it('a plugin handler runs only for companies that hold the plugin', async () => {
    const has = who();
    const hasNot = who();
    plan.entitled.add(`${has.accountId}:compliance`);
    const got: string[] = [];
    offs.push(bus.onEvent('accounting.period.closed.v1', `t.plugin.${rnd()}`, async (e) => void ([has.orgId, hasNot.orgId].includes(e.orgId) && got.push(e.orgId)), { plugin: 'compliance' }));
    const a = await outsideTenant('test', () => bus.emitEvent(platformPrisma, has, 'accounting.period.closed.v1', {}, null));
    const b = await outsideTenant('test', () => bus.emitEvent(platformPrisma, hasNot, 'accounting.period.closed.v1', {}, null));
    expect((await drain(a.id)).status).toBe('DELIVERED');
    expect((await drain(b.id)).status).toBe('DELIVERED');
    expect(got).toEqual([has.orgId]);
  });

  it('forwarding the same source event twice queues it once', async () => {
    const w = who();
    const key = `people:${rnd()}`;
    await bus.forwardEvent(key, w, 'people.employee.created.v1', { a: 1 }, 'e1', new Date());
    await bus.forwardEvent(key, w, 'people.employee.created.v1', { a: 1 }, 'e1', new Date());
    const n = await outsideTenant('test', () => platformPrisma.platformOutboxEvent.count({ where: { sourceKey: key } }));
    expect(n).toBe(1);
  });

  it('refuses names outside the catalogue and duplicate handler ids', async () => {
    expect(bus.isEventName('people.employee.created.v1')).toBe(true);
    expect(bus.isEventName('accounting.voucher.posted.v1')).toBe(true);
    expect(bus.isEventName('made.up')).toBe(false);
    await expect(outsideTenant('test', () => bus.emitEvent(platformPrisma, who(), 'made.up' as never, {}))).rejects.toThrow('Unknown event');
    const id = `t.dup.${rnd()}`;
    offs.push(bus.onEvent('*', id, async () => {}));
    expect(() => bus.onEvent('*', id, async () => {})).toThrow('already registered');
  });
});
