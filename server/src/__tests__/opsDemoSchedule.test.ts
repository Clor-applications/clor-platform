import { afterAll, expect, it } from 'vitest';
import request from 'supertest';

const { buildApp } = await import('../app.js');
const { platformPrisma: db } = await import('../utils/platformPrisma.js');
const { opsKit, rnd, bearer } = await import('./opsTestKit.js');
const app = buildApp().listen(0, '127.0.0.1');
const { staff } = opsKit(app);
afterAll(() => new Promise(done => app.close(done)));
const make = (name: string) => db.demoRequest.create({ data: { name, company: 'South Mill', apps: ['people'] } });
const at = (minutes: number) => new Date((Math.floor(Date.now() / 60000) + minutes) * 60000).toISOString();
const url = '/api/ops/demo-requests/';
type Operator = Awaited<ReturnType<typeof staff>>;
const patch = (op: Operator, id: string, reviewedAt: string | Date, body: object) =>
  request(app).patch(url + id).set(op.h).send({ reviewedAt, ...body });
const queue = async (user: Operator, name: string) => (await request(app).get('/api/ops/my-work').set(user.h)
  .query({ kind: 'demo', q: name, view: 'mine' }).expect(200)).body;

it('keeps a timed demo separate from a call, hands both over and records the outcome', async () => {
  const sales = await staff('SALES'), support = await staff('SUPPORT'), read = await staff('READ_ONLY');
  const lead = await make(rnd());
  const appointment = { at: at(120), minutes: 30 };
  const body = { assignedToUserId: sales.userId, appointment, followUpAt: at(-2880) };
  await request(app).patch(url + lead.id).set(bearer(sales)).send(body).expect(403);
  await patch(read, lead.id, lead.updatedAt, body).expect(403);
  await patch(sales, lead.id, lead.updatedAt, { appointment }).expect(400);
  await patch(sales, lead.id, lead.updatedAt, { ...body, assignedToUserId: read.userId }).expect(400);
  await patch(sales, lead.id, lead.updatedAt, { ...body, appointment: { ...appointment, at: at(-1) } }).expect(400);
  await patch(sales, lead.id, lead.updatedAt, { ...body, appointment: { ...appointment, minutes: 0 } }).expect(400);
  const first = (await patch(sales, lead.id, lead.updatedAt, body).expect(200)).body.request;
  expect(first).toMatchObject({ demoAt: appointment.at, demoMinutes: 30, followUpAt: body.followUpAt });
  const list = async () => (await request(app).get(url).set(sales.h).query({ view: 'scheduled' }).expect(200)).body;
  expect((await list()).requests.map(r => r.id)).toContain(lead.id);
  const items = (await queue(sales, lead.name)).items;
  expect(items).toHaveLength(2);
  expect(items[0]).toMatchObject({ timing: 'overdue', demoMinutes: null });
  expect(items[1]).toMatchObject({ demoMinutes: 30 });
  expect(Date.parse(items[1].dueAt)).toBe(Date.parse(appointment.at));
  await patch(sales, lead.id, lead.updatedAt, { appointment: null }).expect(409);
  await patch(sales, lead.id, first.updatedAt, { assignedToUserId: null }).expect(400);
  const moved = (await patch(sales, lead.id, first.updatedAt, { assignedToUserId: support.userId, appointment: { at: at(240), minutes: 45 } }).expect(200)).body.request;
  expect((await queue(sales, lead.name)).total).toBe(0);
  expect((await queue(support, lead.name)).total).toBe(2);
  const finished = (await patch(support, lead.id, moved.updatedAt, { appointment: 'done' }).expect(200)).body.request;
  expect(finished).toMatchObject({ demoAt: null, demoMinutes: null, status: 'DEMO_DONE', followUpAt: body.followUpAt });
  expect((await list()).requests.map(r => r.id)).not.toContain(lead.id);
  expect((await queue(support, lead.name)).total).toBe(1);
  const history = (await request(app).get(url + lead.id).set(read.h).expect(200)).body.history;
  expect(history.filter(e => e.action === 'DEMO_APPOINTMENT')).toHaveLength(3);
  await patch(support, lead.id, finished.updatedAt, { status: 'NOT_A_FIT' }).expect(200);
  expect((await queue(support, lead.name)).total).toBe(0);
});

it('prevents overlapping bookings for one host even under concurrency, permits adjacent slots and releases cancelled time', async () => {
  const host = await staff('SALES');
  const leads = [await make(rnd()), await make(rnd())];
  const time = at(180);
  const book = (lead: typeof leads[number], start = time) => patch(host, lead.id, lead.updatedAt, { assignedToUserId: host.userId, appointment: { at: start, minutes: 60 } });
  const attempts = await Promise.all(leads.map(lead => book(lead)));
  expect(attempts.map(a => a.status).sort()).toEqual([200, 409]);
  const index = attempts.findIndex(a => a.status === 200);
  const other = leads[1 - index];
  expect(attempts[1 - index].body.code).toBe('DEMO_OVERLAP');
  const plus = (mins: number) => new Date(Date.parse(time) + mins * 60000).toISOString();
  await book(other, plus(-59)).expect(409);
  const adjacent = (await book(other, plus(60)).expect(200)).body.request;
  await patch(host, other.id, adjacent.updatedAt, { appointment: { at: plus(59), minutes: 30 } }).expect(409);
  await patch(host, leads[index].id, attempts[index].body.request.updatedAt, { appointment: null }).expect(200);
  await patch(host, other.id, adjacent.updatedAt, { appointment: { at: time, minutes: 30 } }).expect(200);
});

it('accepts a single claim from My work and keeps appointments visible after the account is linked', async () => {
  const one = await staff('SALES'), two = await staff('BILLING');
  const lead = await make(rnd());
  const rows = (await request(app).get('/api/ops/my-work').set(one.h).query({ q: lead.name, view: 'unassigned' }).expect(200)).body.items;
  const results = await Promise.all([one, two].map(op => patch(op, lead.id, rows[0].updatedAt, { assignedToUserId: op.userId })));
  expect(results.map(r => r.status).sort()).toEqual([200, 409]);
  const host = results[0].status === 200 ? one : two;
  await request(app).patch(url + lead.id).set(host.h).send({ assignedToUserId: null }).expect(409);
  const linked = await db.demoRequest.update({ where: { id: lead.id }, data: { accountId: host.accountId, status: 'ACCOUNT_CREATED', demoAt: new Date(at(-70)), demoMinutes: 30 } });
  expect((await queue(host, lead.name)).items[0]).toMatchObject({ timing: 'overdue', demoMinutes: 30 });
  await patch(host, lead.id, linked.updatedAt, { appointment: 'done' }).expect(200);
  expect((await queue(host, lead.name)).total).toBe(0);
  expect((await db.demoRequest.findUniqueOrThrow({ where: { id: lead.id } })).status).toBe('ACCOUNT_CREATED');
});

it('takes a staff lead into My work once, with a private note and no customer communication', async () => {
  const a = await staff('SALES'), b = await staff('SUPPORT');
  const email = rnd() + '@example.com';
  const lead = { name: 'Devi ' + rnd(), company: 'West Silk', email: email.toUpperCase(), phone: '080 1234 5678',
    apps: ['people'], users: 3, note: 'Needs a call', followUp: '2035-04-02' };
  const attempts = await Promise.all([request(app).post(url).set(a.h).send(lead),
    request(app).post(url).set(b.h).send({ ...lead, email: undefined, phone: '+918012345678' })]);
  expect(attempts.map(r => r.status).sort()).toEqual([201, 409]);
  const winner = attempts[0].status === 201 ? a : b;
  const id = attempts.find(r => r.status === 201)!.body.id;
  expect(attempts.find(r => r.status === 409)!.body).toMatchObject({ code: 'LEAD_MATCH', matches: [{ id }] });
  const rows = await db.demoRequest.findMany({ where: { phone: '+918012345678' } });
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ id, accountId: null, assignedToUserId: winner.userId, apps: ['people'], users: 3,
    source: 'staff', note: lead.note, followUpAt: new Date('2035-04-01T18:30:00Z') });
  expect((await queue(winner, lead.name)).total).toBe(1);
  const detail = (await request(app).get(url + id).set(winner.h).expect(200)).body;
  expect(detail.history).toHaveLength(1);
  expect(detail.history[0]).toMatchObject({ action: 'DEMO_LEAD_CREATED', detail: { demoRequestId: id } });
  expect(JSON.stringify(detail.history)).not.toContain(lead.note);
  expect(await db.explorePass.count({ where: { demoRequestId: id } })).toBe(0);
  expect(await db.emailOutbox.count({ where: { relatedId: id } })).toBe(0);
});

it('finds earlier enquiries without overwriting them and requires review to reuse a shared contact for another company', async () => {
  const op = await staff('BILLING');
  const lead = { email: rnd() + '@example.com', name: 'Meena Rao', company: 'Oak Mill' };
  const first = await db.demoRequest.create({ data: { ...lead, note: 'Private', apps: [], status: 'NOT_A_FIT' } });
  const result = await request(app).post(url + 'find').set(bearer(op)).send({ email: ' ' + lead.email.toUpperCase() + ' ' }).expect(200);
  expect(result.body.matches).toMatchObject([{ id: first.id, status: first.status }]);
  expect(result.body.matches[0]).not.toHaveProperty('note');
  const create = (data: object) => request(app).post(url).set(op.h).send({ ...lead, ...data });
  await create({ company: 'Cedar Mill' }).expect(409);
  await create({ company: 'oAk  MILL', reviewed: [first.id] }).expect(409);
  await create({ company: 'Cedar Mill', reviewed: [first.id] }).expect(201);
  expect(await db.demoRequest.findUnique({ where: { id: first.id } })).toEqual(first);
  expect((await request(app).post(url + 'find').set(op.h).send({ email: lead.email }).expect(200)).body.matches).toHaveLength(2);
});

it('enforces staff roles, a fresh code, valid contact details and server-controlled ownership', async () => {
  const op = await staff('SALES'), reader = await staff('READ_ONLY'), client = await opsKit(app).company();
  const lead = { name: 'Asha Rao', company: 'Hill Mill', email: rnd() + '@example.com' };
  for (const path of [url, url + 'find']) {
    await request(app).post(path).set(bearer(client)).send(lead).expect(403);
    await request(app).post(path).set(reader.h).send(lead).expect(403);
  }
  await request(app).post(url).set(bearer(op)).send(lead).expect(403);
  for (const bad of [{ email: undefined }, { phone: 'bad' }, { assignedToUserId: reader.userId }, { followUp: '2020-01-01' }, { apps: ['fake'] }]) {
    await request(app).post(url).set(op.h).send({ ...lead, ...bad }).expect(400);
  }
  expect(await db.demoRequest.count({ where: { email: lead.email } })).toBe(0);
});
