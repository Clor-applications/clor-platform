import { describe, expect, it } from 'vitest';
import { world } from './helpers.js';

const path = '/monitoring/incidents';
async function incident() {
  const w = await world();
  const { agent: owner } = await w.as('OWNER');
  const { agent: engineer } = await w.as('ENGINEER');
  const { agent: viewer } = await w.as('VIEWER');
  const alarm = w.cloud.state.alarms[0];
  const id = (await w.post(owner, path, { alarmId: alarm.id, detectedAt: alarm.changedAt }).expect(201)).body.id;
  const url = path + '/' + id;
  const claim = (agent: typeof owner, reviewedEvents = 1) => w.post(agent, url + '/contact', { reviewedEvents, minutes: 15 });
  const read = async (agent = viewer) => (await agent.get('/api' + path).expect(200)).body.incidents[0];
  const alert = async () => (await viewer.get('/api/notifications').expect(200)).body.events.find((e: { kind: string }) => e.kind === 'INCIDENT');
  return { w, alarm, owner, engineer, viewer, claim, read, url, alert };
}

describe('incident contacts', () => {
  it('only lets an engineer or owner volunteer, with a bounded update time and without exposing account IDs', async () => {
    const { w, owner, engineer, viewer, claim, read, url, alert } = await incident();
    expect((await read()).contact).toBeNull();
    await claim(viewer).expect(403);
    for (const extra of [{ minutes: 10 }, { memberId: w.ids.viewer }, { actor: 'other' }, { step: 'VERIFIED' }]) {
      await w.post(engineer, url + '/contact', { reviewedEvents: 1, minutes: 15, ...extra }).expect(400);
    }
    await claim(engineer).expect(200);
    const record = await read();
    expect(record).toMatchObject({ step: 'OPEN', owner: 'suresh-3333', contact: {
      mine: false, name: 'dev-engineer', available: true, overdue: false, nextAt: w.clock.at + 900_000,
    } });
    expect((await read(engineer)).contact.mine).toBe(true);
    expect(JSON.stringify([record, await alert()])).not.toContain(w.ids.engineer);
    const initial = await alert();
    w.clock.at += 900_000;
    const late = await alert();
    expect(late.contact.overdue).toBe(true);
    expect(late.id).not.toBe(initial.id);
    await claim(engineer, 2).expect(200);
    expect((await alert()).contact.overdue).toBe(false);
    await w.store.updateMember(w.ids.engineer, { role: 'VIEWER' });
    expect((await alert()).contact.available).toBe(false);
    await claim(engineer, 3).expect(403);
    await claim(owner, 3).expect(200);
    expect((await read(owner)).contact).toMatchObject({ mine: true, available: true, overdue: false });
  });

  it('rejects conflicting handovers, stale progress and closure while preserving who handled it', async () => {
    const { w, owner, engineer, claim, read, url, alarm, alert } = await incident();
    const results = await Promise.all([claim(engineer), claim(owner)]);
    expect(results.map(r => r.status).sort()).toEqual([200, 409]);
    const before = await read();
    await w.patch(owner, url, { step: 'INVESTIGATING' }).expect(200);
    await claim(owner, 2).expect(409);
    expect((await read()).contact.name).toBe(before.contact.name);
    await w.patch(owner, url, { step: 'FIX_IN_PROGRESS', note: 'Restored service.' }).expect(200);
    alarm.state = 'OK';
    alarm.changedAt = w.clock.at;
    await w.patch(owner, url, { step: 'VERIFIED' }).expect(200);
    await claim(engineer, 5).expect(409);
    const closed = await read();
    expect(closed.contact).toBeNull();
    expect(closed.events[1]).toMatchObject({ kind: 'CONTACT', actor: before.contact.name });
    expect(await alert()).toBeUndefined();
  });
});
