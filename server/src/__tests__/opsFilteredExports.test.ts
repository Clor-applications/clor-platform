import { afterAll, expect, it } from 'vitest';
import request from 'supertest';
import { buildApp } from '../app.js';
import { platformPrisma as db } from '../utils/platformPrisma.js';
import { opsKit, rnd, bearer } from './opsTestKit.js';

const app = buildApp().listen(0, '127.0.0.1');
const { staff, company } = opsKit(app);
afterAll(() => new Promise(done => app.close(done)));

it('exports all filtered lead pages in India dates, checking scope and omitting hidden fields and notes', async () => {
  const sales = await staff('SALES'), viewer = await staff('READ_ONLY'), buyer = await company('buyer');
  const path = '/api/ops/demo-requests/export';
  const source = 'event-' + rnd();
  const filters = { source, status: 'NEW', view: 'mine', dateBy: 'followUp', from: '2026-12-01', to: '2026-12-01' };
  const options = { ...filters, expected: 26, hidden: ['size', 'owner', 'apps', 'users', 'date'] };
  const post = (h: object, patch = {}) => request(app).post(path).set(h).send({ ...options, ...patch });
  const lead = {
    company: 'Test', assignedToUserId: sales.userId, name: 'Pat', apps: ['people'], users: 42, companySize: '21-50',
    email: 'private@example.test', phone: '+919999999999', note: 'hidden note', message: 'private message',
    source, followUpAt: new Date('2026-11-30T18:30:00Z'),
  };
  await db.demoRequest.createMany({ data: [
    ...Array.from({ length: 26 }, (_, i) => ({ ...lead, name: 'Lead ' + i, email: i ? lead.email : null })),
    { ...lead, assignedToUserId: viewer.userId }, { ...lead, followUpAt: new Date('2026-12-01T18:30:00Z') },
    { ...lead, status: 'CONTACTED' }, { ...lead, source: 'other' },
  ] });
  await request(app).post(path).send(options).expect(401);
  await post(bearer(buyer)).expect(403);
  await post(viewer.h).expect(403);
  await post(bearer(sales)).expect(403);
  for (const patch of [{ expected: 5001 }, { page: 1 }, { userId: viewer.userId }, { hidden: ['email'] }, { to: '2026-11-30' }]) {
    await post(sales.h, patch).expect(400);
  }
  await post(sales.h, { expected: 25 }).expect(409);
  const page = async (page: number) => (await request(app).get('/api/ops/demo-requests').set(sales.h).query({ ...filters, page }).expect(200)).body.requests;
  const result = await post(sales.h).expect(200);
  expect(result.headers['cache-control']).toContain('no-store');
  const rows = result.body.rows;
  expect(rows.map(row => row.id)).toEqual([...await page(0), ...await page(1)].map(row => row.id));
  expect(rows.find(r => r.name === 'Lead 0').contact).toBe(lead.phone);
  expect(rows.find(r => r.name === 'Lead 1').contact).toBe(lead.email);
  expect(Object.keys(rows[0]).sort()).toEqual(['id', 'updatedAt', 'name', 'contact', 'city', 'company', 'status', 'followUpAt', 'demoAt', 'demoMinutes', 'source'].sort());
  const events = await db.operatorAuditEvent.findMany({ where: { operatorUserId: sales.userId, action: 'DEMO_LIST_EXPORTED' } });
  expect(events).toHaveLength(1);
  expect(events[0].detail).toMatchObject({ rows: 26, view: 'mine', hidden: options.hidden, source: true });
  for (const value of [lead.email, lead.phone, source, lead.note]) expect(JSON.stringify(events)).not.toContain(value);
  await db.demoRequest.update({ where: { id: rows[0].id }, data: { assignedToUserId: null } });
  await post(sales.h).expect(409);
  await db.platformOperator.update({ where: { userId: sales.userId }, data: { role: 'READ_ONLY' } });
  await post(sales.h, { expected: 25 }).expect(403);
}, 120_000);

it('exports all matching users in order with current operator access and no secrets or raw search in the audit', async () => {
  const reader = await staff('READ_ONLY'), client = await company('directory');
  const q = 'Directory-' + rnd() + '-';
  const names = Array.from({ length: 51 }, (_, i) => q + String(i).padStart(2, '0'));
  await db.user.createMany({ data: names.map(fullName => ({
    accountId: client.accountId, fullName, email: fullName + '@example.test', passwordHash: 'disabled',
  })) });
  const get = (h: object, exportCount = 51) => request(app).get('/api/ops/users').set(h)
    .query({ q, sort: 'nameDesc', account: client.accountId, signIn: 'password', exportCount });
  await get(bearer(client)).expect(403);
  await get(reader.h, 5001).expect(400);
  await get(reader.h, 50).expect(409);
  const result = await get(reader.h).expect(200);
  expect(result.headers['cache-control']).toContain('no-store');
  expect(result.body.rows.map(row => row.name)).toEqual(names.reverse());
  expect(Object.keys(result.body.rows[0]).sort()).toEqual(['id', 'name', 'email', 'accounts', 'companies', 'role', 'signIn', 'lastLoginAt', 'status'].sort());
  expect(typeof result.body.rows[0].accounts[0]).toBe('string');
  const events = await db.operatorAuditEvent.findMany({ where: { operatorUserId: reader.userId, action: 'USER_LIST_EXPORTED' } });
  expect(events).toHaveLength(1);
  expect(events[0].detail).toMatchObject({ searched: true, rows: 51, account: client.accountId });
  expect(JSON.stringify(events)).not.toContain(q);
  await db.platformOperator.update({ where: { userId: reader.userId }, data: { active: false } });
  await get(reader.h).expect(403);
}, 120_000);

it('counts all single sign-on matches beyond 5,000 and refuses a partial download', async () => {
  const reader = await staff('READ_ONLY');
  const prefix = 'many-' + rnd() + '-';
  const users = Array.from({ length: 5001 }, (_, i) => ({
    id: prefix + i, accountId: reader.accountId, fullName: prefix + i, email: prefix + i + '@example.test', passwordHash: 'disabled',
  }));
  await db.user.createMany({ data: users });
  await db.authEvent.createMany({ data: users.map(u => ({ userId: u.id, eventType: 'LOGIN_SUCCESS', detail: 'SSO Test' })) });
  const get = (extra = {}) => request(app).get('/api/ops/users').set(reader.h).query({ signIn: 'sso', q: prefix, ...extra });
  const last = await get({ page: 100 }).expect(200);
  expect(last.body.total).toBe(5001);
  expect(last.body.users).toHaveLength(1);
  await get({ exportCount: 5000 }).expect(409);
  await get({ exportCount: 5001 }).expect(400);
}, 120_000);
