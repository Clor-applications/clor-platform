import { randomUUID } from 'node:crypto';
import { afterAll, expect, it } from 'vitest';
import request from 'supertest';
import { buildApp } from '../app.js';
import { platformPrisma as db } from '../utils/platformPrisma.js';
import { opsKit, rnd, bearer } from './opsTestKit.js';

const app = buildApp().listen(0, '127.0.0.1');
const { staff, company } = opsKit(app);
afterAll(() => new Promise(done => app.close(done)));
const url = '/api/ops/demo-requests';

it('keeps saved lead filters private to the operator and current role, requiring confirmation and a current revision', async () => {
  const sales = await staff('SALES'), other = await staff('SALES'), viewer = await staff('READ_ONLY');
  const client = await company('buyer');
  const id = randomUUID();
  const view = { id, name: 'Old calls', view: 'mineOverdue', status: 'all', source: 'direct',
    dateBy: 'followUp', from: '2026-12-01', to: '2026-12-31', hidden: ['size'] };
  const settings = { views: [view], pinned: id };
  const payload = { settings, revision: 0 };
  const path = url + '/views';
  const save = (body: object) => request(app).put(path).set(sales.h).send(body);
  const read = async (h: object) => (await request(app).get(path).set(h).expect(200)).body;
  await request(app).get(path).expect(401);
  await request(app).get(path).set(bearer(client)).expect(403);
  await request(app).get(path).set(viewer.h).expect(403);
  await request(app).put(path).set(viewer.h).send(payload).expect(403);
  await request(app).put(path).set(bearer(sales)).send(payload).expect(403);
  await save({ ...payload, userId: other.userId }).expect(400);
  await save({ ...payload, settings: { ...settings, pinned: randomUUID() } }).expect(400);
  for (const invalid of [{ name: '' }, { from: '2026-02-30' }, { to: '2026-11-30' }, { hidden: ['status'] }, { email: 'no@example.com' }, { page: 2 }]) {
    await save({ ...payload, settings: { ...settings, views: [{ ...view, ...invalid }] } }).expect(400);
  }
  await save({ ...payload, settings: { ...settings, views: [view, { ...view, id: randomUUID(), name: 'OLD CALLS' }] } }).expect(400);
  await save({ ...payload, settings: { ...settings, views: [view, { ...view, id: randomUUID(), name: 'Same filters' }] } }).expect(400);
  const attempts = await Promise.all([save(payload), save(payload)]);
  expect(attempts.map(r => r.status).sort()).toEqual([200, 409]);
  expect(await read(sales.h)).toEqual({ revision: 1, settings });
  const empty = { revision: 0, settings: { views: [], pinned: null } };
  expect(await read(other.h)).toEqual(empty);
  await db.platformOperator.update({ where: { userId: sales.userId }, data: { role: 'SUPPORT' } });
  expect(await read(sales.h)).toEqual(empty);
  await db.platformOperator.update({ where: { userId: sales.userId }, data: { role: 'SALES' } });
  await save({ ...empty, revision: 1 }).expect(200);
  await save({ ...payload, revision: 1 }).expect(409);
  expect(await read(sales.h)).toEqual({ ...empty, revision: 2 });
  const events = await db.operatorAuditEvent.findMany({ where: { operatorUserId: sales.userId, action: 'DEMO_VIEWS_CHANGED' } });
  expect(events).toHaveLength(2);
  expect(JSON.stringify(events)).not.toContain(view.name);
  await db.platformOperator.update({ where: { userId: sales.userId }, data: { active: false } });
  await request(app).get(path).set(sales.h).expect(403);
  await request(app).get(url).set(sales.h).expect(403);
});

it('matches the signed-in owner, filters by inclusive India dates before paging and recounts after reassignment', async () => {
  const sales = await staff('SALES'), next = await staff('SALES');
  const source = 'views-' + rnd();
  const day = 86400000;
  const start = Math.floor((Date.now() + 19800000) / day) * day - 19800000;
  const yesterday = new Date(start - day + 19800000).toISOString().slice(0, 10);
  const add = (time: number, extra = {}) => db.demoRequest.create({ data: {
    name: rnd(), company: 'Test', assignedToUserId: sales.userId, source, apps: [], followUpAt: new Date(time), ...extra,
  } });
  const first = await add(start - day, { demoAt: new Date(start - 1), demoMinutes: 20 });
  const last = await add(start - 1);
  await add(start - day - 1);
  await add(start - 1, { assignedToUserId: next.userId });
  await add(start - 1, { status: 'NOT_A_FIT' });
  await add(start, { demoAt: new Date(Date.now() + day), demoMinutes: 30 });
  const list = async (params: object) => (await request(app).get(url).set(sales.h).query({ source, ...params }).expect(200)).body;
  const period = { dateBy: 'followUp', from: yesterday, to: yesterday };
  const mine = await list({ view: 'mineOverdue', ...period });
  expect(mine.requests.map(r => r.id)).toEqual([first.id, last.id]);
  expect(mine).toMatchObject({ total: 2, views: { mineOverdue: 2, due: 3 }, counts: { NEW: 2 } });
  expect(mine.sources.find(r => r.source === source).count).toBe(2);
  expect((await list({ view: 'minePast', ...period, dateBy: 'demo' })).requests.map(r => r.id)).toEqual([first.id]);
  expect((await list({ view: 'mineOverdue' })).total).toBe(3);
  await db.demoRequest.update({ where: { id: first.id }, data: { assignedToUserId: next.userId } });
  expect((await list({ view: 'minePast' })).total).toBe(0);
  for (let i = 0; i < 25; i++) await add(start - 100);
  const page = await list({ view: 'mineOverdue', ...period, page: 1 });
  expect(page.total).toBe(26);
  expect(page.requests.map(r => r.id)).toEqual([last.id]);
  await request(app).get(url).set(sales.h).query({ from: '2026-03-01', to: '2026-02-28' }).expect(400);
});
