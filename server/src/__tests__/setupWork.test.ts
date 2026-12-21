import { afterAll, expect, it, vi } from 'vitest';
import request from 'supertest';
import { buildApp } from '../app.js';
import { platformPrisma as db } from '../utils/platformPrisma.js';
import { runInTenant } from '../utils/tenantScope.js';
import { at, opsKit, rnd, type Ctx } from './opsTestKit.js';

const mail = vi.hoisted(() => vi.fn(async (_data: { templateKey: string }) => ({ status: 'SENT' })));
vi.mock('../services/mailer.js', async original => ({ ...await original<object>(), sendTemplate: mail }));
const app = buildApp().listen(0, '127.0.0.1');
afterAll(() => new Promise(done => app.close(done)));
const { company, staff } = opsKit(app);
const path = (c: Ctx) => '/api/orgs/' + c.orgId + '/setup-work';
const get = (c: Ctx) => request(app).get(path(c)).set(at(c));
const post = (c: Ctx, change: object) => request(app).post(path(c)).set(at(c)).send({ step: 'invite', ...change });
const step = async (c: Ctx) => (await get(c).expect(200)).body.steps.find((row: { step: string }) => row.step === 'invite');

async function colleague(c: Ctx) {
  const email = rnd() + '@example.com', password = 'Passw0rd!23';
  const { user } = (await request(app).post('/api/users').set(at(c)).send({ email, fullName: 'Office administrator', password,
    orgIds: [c.orgId], branchIdsByOrg: { [c.orgId]: [c.branchId] } }).expect(201)).body;
  const { token } = (await request(app).post('/api/auth/login').send({ email, password }).expect(200)).body;
  return { ...c, userId: user.id, token, email };
}

it('requires an active internal administrator, isolates companies and drops a former assignee immediately', async () => {
  const owner = await company(), person = await colleague(owner), other = await company();
  expect(await step(owner)).toMatchObject({ ownerId: owner.userId, version: 0, ticket: null });
  await get(person).expect(403);
  await request(app).get(path(owner)).set(at(other)).expect(403);
  const assign = { version: 0, action: 'assign', ownerId: person.userId };
  await post(owner, assign).expect(403);
  await post(owner, { ...assign, ownerId: other.userId }).expect(403);
  const where = { accountId_userId: { accountId: owner.accountId, userId: person.userId } };
  await db.accountMembership.update({ where, data: { role: 'ADMIN' } });
  await post(owner, assign).expect(200);
  expect(await step(person)).toMatchObject({ ownerId: person.userId, version: 1 });
  expect(await runInTenant(owner.orgId, () => db.notification.count({ where: { orgId: owner.orgId, userId: person.userId, kind: 'workspace.setup_assigned' } }))).toBe(1);
  await post(owner, assign).expect(409);
  await db.accountMembership.update({ where, data: { role: 'MEMBER' } });
  expect((await step(owner)).ownerId).toBeNull();
  await post(person, { version: 1, action: 'block', issue: 'error' }).expect(403);
  expect((await step(other)).version).toBe(0);
});

it('keeps blockers internal and sends one reviewed ticket to Ops even when two administrators confirm together', async ({ onTestFinished }) => {
  const c = await company(), other = await company(), support = await staff('SUPPORT');
  onTestFinished(async () => { await db.supportTicket.deleteMany({ where: { accountId: c.accountId } }); });
  const count = () => db.supportTicket.count({ where: { accountId: c.accountId } });
  await post(c, { version: 0, action: 'block', issue: 'error', privateNote: 'secret' }).expect(400);
  await post(c, { version: 0, action: 'block', issue: 'error' }).expect(200);
  const blocked = await step(c);
  expect(blocked.issue).toBe('error');
  const input = { version: 1, action: 'share', ...blocked.preview, consent: true };
  await post(c, { ...input, consent: false }).expect(400);
  await post(c, { ...input, body: 'private notes' }).expect(409);
  await post(c, { ...input, engineeringConsent: true }).expect(400);
  expect(await count()).toBe(0);
  const replies = await Promise.all([post(c, input), post(c, input)]);
  expect(replies.map(r => r.status).sort()).toEqual([200, 409]);
  const sent = await step(c);
  expect(sent).toMatchObject({ version: 2, preview: null, ticket: { status: 'OPEN' } });
  await post(c, { ...input, version: 2 }).expect(409);
  expect(await count()).toBe(1);
  const { id, code } = sent.ticket;
  await request(app).get('/api/support/tickets/' + id).set(at(other)).expect(404);
  const queue = (await request(app).get('/api/ops/tickets').query({ q: code }).set(support.h).expect(200)).body;
  expect(queue.tickets[0]).toMatchObject({ id, subject: input.subject });
  const ops = '/api/ops/tickets/' + id;
  const detail = (await request(app).get(ops).set(support.h).expect(200)).body;
  expect(JSON.stringify(detail)).toContain(input.body);
  expect(JSON.stringify(detail)).not.toContain('private notes');
  await request(app).post(ops + '/reply').set(support.h).send({ body: 'Please try again.', internal: false }).expect(200);
  expect((await step(c)).ticket.status).toBe('WAITING');
  await post(c, { version: 2, action: 'clear' }).expect(200);
  expect(await step(c)).toMatchObject({ issue: null, ticket: { id, status: 'WAITING' } });
  await request(app).post('/api/support/tickets/' + id + '/solved').set(at(c)).send({}).expect(200);
  expect((await step(c)).ticket.status).toBe('SOLVED');
});

it('keeps a scheduled closure read-only even if the administrator already opened the review', async () => {
  const c = await company();
  await post(c, { version: 0, action: 'block', issue: 'permission' }).expect(200);
  const prior = await step(c);
  await runInTenant(c.orgId, () => db.orgClosure.create({ data: { accountId: c.accountId, orgId: c.orgId, orgName: 'Closing',
    requestedByUserId: c.userId, status: 'SCHEDULED', requestedAt: new Date(), deleteAfter: new Date(Date.now() + 86400000) } }));
  const view = await get(c).expect(200);
  expect(view.body.readOnly).toContain('scheduled to close');
  await post(c, { version: 1, action: 'share', ...prior.preview, consent: true }).expect(403);
  expect(await step(c)).toMatchObject({ ticket: null, version: 1 });
});
