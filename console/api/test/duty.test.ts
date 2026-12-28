import { describe, expect, it } from 'vitest';
import { world } from './helpers.js';

const path = '/monitoring/duty';
async function team() {
  const w = await world();
  const { agent: owner } = await w.as('OWNER');
  const { agent: engineer } = await w.as('ENGINEER');
  const { agent: viewer } = await w.as('VIEWER');
  const read = async (agent = viewer) => (await agent.get('/api' + path).expect(200)).body;
  const { people } = await read(owner);
  const select = (id: string) => ({ id, revision: people.find((p: { id: string }) => p.id === id).revision });
  const start = Math.floor(w.clock.at / 60000) * 60000;
  const shift = { action: 'add', lead: select(w.ids.engineer), backup: select(people.find((p: { id: string }) => p.id !== w.ids.engineer).id),
    start, end: start + 3600000, reason: 'Confirmed overnight cover' };
  return { ...w, owner, engineer, viewer, read, shift };
}

describe('staff duty', () => {
  it('protects the directory and changes, refuses invalid times, overlapping cover and a stale cancellation', async () => {
    const { post, owner, engineer, viewer, shift, read, store, ids } = await team();
    for (const agent of [viewer, engineer]) {
      expect(await read(agent)).toEqual({ checkedAt: expect.any(Number), current: null, nextAt: null, preview: false });
      await post(agent, path, shift).expect(403);
    }
    for (const invalid of [{ backup: shift.lead }, { end: shift.start }, { start: shift.start - 3600000 },
      { end: shift.start + 90000000 }, { reason: ' ' }, { name: 'unverified' }]) {
      await post(owner, path, { ...shift, ...invalid }).expect(400);
    }
    await post(owner, path, { ...shift, lead: { id: ids.viewer, revision: 1 } }).expect(409);
    const create = () => post(owner, path, shift);
    const replies = await Promise.all([create(), create()]);
    expect(replies.map(r => r.status).sort()).toEqual([200, 409]);
    const id = replies.find(r => r.status === 200)!.body.id;
    const remove = () => post(owner, path, { action: 'remove', reason: 'Shift cancelled', id });
    await remove().expect(200);
    await create().expect(200);
    await remove().expect(409);
    expect((await read(owner)).shifts).toHaveLength(1);
    expect(store.audit.filter(e => e.action.startsWith('DUTY_')).map(e => e.action)).toEqual(['DUTY_ADDED', 'DUTY_REMOVED', 'DUTY_ADDED']);
  });

  it('uses the new team at the boundary and rechecks unavailable contacts without exposing the member directory', async () => {
    const { post, owner, shift, read, clock, store, ids } = await team();
    await post(owner, path, shift).expect(200);
    await post(owner, path, { ...shift, lead: shift.backup, backup: null, start: shift.end, end: shift.end + 3600000 }).expect(200);
    expect(await read()).toEqual({ preview: false, checkedAt: clock.at, nextAt: shift.end, current: {
      lead: 'dev-engineer', backup: 'suresh-3333', hasBackup: true, start: shift.start, end: shift.end } });
    await store.updateMember(ids.engineer, { active: false });
    expect((await read()).current.lead).toBeNull();
    clock.at = shift.end;
    expect((await read()).current).toMatchObject({ lead: 'suresh-3333', backup: null, hasBackup: false });
    clock.at += 3600000;
    expect((await read()).current).toBeNull();
  });

  it('rejects an old access review and avoids sending private or ambiguous names', async () => {
    const { post, owner, shift, read, store, ids } = await team();
    await store.updateMember(ids.engineer, { name: 'Mira@example.org' });
    await post(owner, path, shift).expect(409);
    const person = (await read(owner)).people.find((p: { name: string }) => p.name === 'Mira');
    await post(owner, path, { ...shift, lead: { id: person.id, revision: person.revision } }).expect(200);
    expect((await read()).current.lead).toBe('Mira');
    await store.updateMember(shift.backup.id, { name: 'mira' });
    expect((await read()).current).toMatchObject({ lead: null, backup: null });
    expect((await read(owner)).ambiguous).toBe(true);
  });
});
