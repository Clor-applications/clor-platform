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

it('keeps a linked callback in every queue, records one outcome and retains the separate appointment', async () => {
  const sales = await staff('SALES'), read = await staff('READ_ONLY'), next = await staff('SUPPORT');
  const lead = await make(rnd());
  const source = 'call-' + rnd();
  const due = at(-2880);
  const record = await db.demoRequest.update({ where: { id: lead.id }, data: {
    source, status: 'ACCOUNT_CREATED', accountId: sales.accountId, followUpAt: new Date(due),
  } });
  const list = async (view: string, op = sales) => (await request(app).get(url).set(op.h).query({ source, view }).expect(200)).body;
  const home = async () => (await request(app).get('/api/ops/home').set(sales.h).expect(200)).body.followUpsDue;
  const before = await home();
  expect(before).toBeGreaterThan(0);
  expect((await list('unassigned')).total).toBe(1);
  const claim = (await patch(sales, lead.id, record.updatedAt, { assignedToUserId: sales.userId }).expect(200)).body.request;
  expect((await list('mineOverdue'))).toMatchObject({ total: 1, views: { due: 1, mine: 1, unassigned: 0 } });
  const report = await request(app).post(url + 'export').set(sales.h)
    .send({ source, reviewedVersion: (await list('due')).exportReview.all.version, view: 'due', expected: 1, hidden: [] }).expect(200);
  expect(report.body.rows[0]).toMatchObject({ id: lead.id, followUpAt: due });
  const account = async () => (await request(app).get('/api/ops/my-work').set(sales.h)
    .query({ accountId: sales.accountId, kind: 'demo', q: lead.name }).expect(200)).body;
  const work = await account();
  expect(work.items).toMatchObject([{ id: lead.id, timing: 'overdue' }]);
  expect(Date.parse(work.items[0].dueAt)).toBe(Date.parse(due));
  const call = (h: object, body: object) => request(app).post(url + lead.id + '/callback').set(h).send(body);
  const answered = { reviewedAt: claim.updatedAt, outcome: 'REACHED', next: null, note: 'Confirmed setup' };
  await call(read.h, answered).expect(403);
  await call(bearer(sales), answered).expect(403);
  await call(sales.h, { ...answered, outcome: 'NO_ANSWER' }).expect(400);
  await call(sales.h, { ...answered, next: '2000-01-01' }).expect(400);
  await call(sales.h, { ...answered, outcome: 'CLOSED', next: '2099-09-01' }).expect(400);
  await call(sales.h, { ...answered, status: 'NEW' }).expect(400);
  await request(app).patch(url + lead.id).set(sales.h).send({ followUpAt: null }).expect(409);
  const appointment = { at: at(300), minutes: 30 };
  const moved = (await patch(sales, lead.id, claim.updatedAt, { assignedToUserId: next.userId, appointment }).expect(200)).body.request;
  await call(sales.h, answered).expect(409);
  expect((await queue(next, lead.name)).total).toBe(2);
  const retry = { reviewedAt: moved.updatedAt, outcome: 'NO_ANSWER', next: '2099-09-01' };
  const results = await Promise.all([call(next.h, retry), call(next.h, retry)]);
  expect(results.map(r => r.status).sort()).toEqual([200, 409]);
  const follow = results.find(r => r.status === 200)!.body.callback;
  expect(follow).toMatchObject({ status: 'ACCOUNT_CREATED', followUpAt: '2099-08-31T18:30:00.000Z' });
  expect((await list('mineOverdue', next)).total).toBe(0);
  expect(await home()).toBe(before - 1);
  const contact = { ...answered, reviewedAt: follow.updatedAt };
  await call(next.h, contact).expect(200);
  await call(next.h, contact).expect(409);
  expect((await account()).items).toMatchObject([{ id: lead.id, demoMinutes: 30 }]);
  const detail = (await request(app).get(url + lead.id).set(read.h).expect(200)).body;
  expect(detail.request).toMatchObject({ status: 'ACCOUNT_CREATED', accountId: sales.accountId, demoAt: appointment.at, followUpAt: null, note: null });
  const history = detail.history.filter(e => e.action === 'DEMO_CALLBACK_RECORDED');
  expect(history).toHaveLength(2);
  expect(history[0]).toMatchObject({ mine: false, detail: {
    outcome: 'REACHED', note: 'Confirmed setup', at: null, reviewedAt: follow.updatedAt, savedAt: detail.request.updatedAt,
  } });
  const author = (await request(app).get(url + lead.id).set(next.h).expect(200)).body;
  const calls = author.history.filter(e => e.action === 'DEMO_CALLBACK_RECORDED');
  expect(calls).toHaveLength(2);
  expect(calls[0]).toMatchObject({ id: history[0].id, mine: true });
  expect(calls[0]).not.toHaveProperty('operatorUserId');
  expect(calls[1]).toMatchObject({ mine: true, detail: {
    previous: due, outcome: 'NO_ANSWER', at: follow.followUpAt, reviewedAt: moved.updatedAt, savedAt: follow.updatedAt,
  } });
  const exported = await request(app).post(url + 'export').set(sales.h)
    .send({ source, reviewedVersion: (await list('all')).exportReview.all.version, expected: 1, hidden: [] }).expect(200);
  expect(JSON.stringify(exported.body.rows)).not.toContain('Confirmed setup');
  await patch(next, lead.id, detail.request.updatedAt, { appointment: 'done' }).expect(200);
  expect((await account()).total).toBe(0);
  expect((await list('mine', next)).total).toBe(0);
}, 90000);

it('records first contact and can close only the next call without closing the lead', async () => {
  const op = await staff('BILLING');
  const lead = await make(rnd());
  const row = (await patch(op, lead.id, lead.updatedAt, { followUpAt: at(120) }).expect(200)).body.request;
  const call = (body: object) => request(app).post(url + lead.id + '/callback').set(op.h).send(body);
  const result = await call({ reviewedAt: row.updatedAt, outcome: 'REACHED', next: '2099-02-01' }).expect(200);
  expect(result.body.callback).toMatchObject({ status: 'CONTACTED', followUpAt: '2099-01-31T18:30:00.000Z' });
  const done = await call({ reviewedAt: result.body.callback.updatedAt, outcome: 'CLOSED', next: null }).expect(200);
  expect(done.body.callback).toMatchObject({ status: 'CONTACTED', followUpAt: null });
  await call({ reviewedAt: done.body.callback.updatedAt, outcome: 'REACHED', next: null }).expect(409);
});

it.each([{ isActive: false }, { totpEnabledAt: null }])('hands over an inaccessible host without losing the appointment or callback (%j)', async access => {
  const editor = await staff('SUPPORT'), host = await staff('SALES');
  const lead = await make(rnd()), other = await make(rnd());
  const assignment = { assignedToUserId: host.userId, appointment: { at: at(120), minutes: 30 }, followUpAt: at(-60) };
  const saved = (await patch(editor, lead.id, lead.updatedAt, assignment).expect(200)).body.request;
  await db.user.update({ where: { id: host.userId }, data: access });
  const team = (await request(app).get(url + 'team').set(editor.h).expect(200)).body.team;
  expect(team.map(t => t.userId)).not.toContain(host.userId);
  const handovers = await request(app).get('/api/ops/my-work').set(editor.h).query({ kind: 'demo', q: lead.name, view: 'handover' }).expect(200);
  expect(handovers.body.total).toBe(2);
  await patch(editor, other.id, other.updatedAt, { assignedToUserId: host.userId }).expect(400);
  for (const edit of [{ appointment: { at: at(240), minutes: 45 } }, { followUpAt: at(1440) }]) {
    const failure = await patch(editor, lead.id, saved.updatedAt, edit).expect(400);
    expect(failure.body.code).toBe('DEMO_HOST_UNAVAILABLE');
  }
  const callback = (reviewedAt: string, next: string | null) => request(app).post(url + lead.id + '/callback').set(editor.h)
    .send({ reviewedAt, next, outcome: next ? 'NO_ANSWER' : 'CLOSED' });
  await callback(saved.updatedAt, at(2880).slice(0, 10)).expect(400);
  const moved = (await patch(editor, lead.id, saved.updatedAt, { assignedToUserId: editor.userId }).expect(200)).body.request;
  expect(moved).toMatchObject({ demoAt: saved.demoAt, followUpAt: saved.followUpAt });
  await callback(saved.updatedAt, null).expect(409);
  expect((await queue(editor, lead.name)).total).toBe(2);
  await callback(moved.updatedAt, at(2880).slice(0, 10)).expect(200);
});

it('still allows cancellation and closing a callback after the host loses access', async () => {
  const editor = await staff('BILLING'), host = await staff('SALES'), lead = await make(rnd());
  const saved = (await patch(editor, lead.id, lead.updatedAt, {
    assignedToUserId: host.userId, appointment: { at: at(120), minutes: 30 }, followUpAt: at(-60),
  }).expect(200)).body.request;
  await db.user.update({ where: { id: host.userId }, data: { isActive: false } });
  const cancelled = (await patch(editor, lead.id, saved.updatedAt, { appointment: null }).expect(200)).body.request;
  await request(app).post(url + lead.id + '/callback').set(editor.h).send({ reviewedAt: cancelled.updatedAt, next: null, outcome: 'CLOSED' }).expect(200);
});

it('checks a linked demo against this trial across queues and exports without cancelling the agreed booking', async () => {
  const sales = await staff('SALES'), support = await staff('SUPPORT');
  const { accountId, email } = await opsKit(app).company();
  const source = 'handover-' + rnd(), end = new Date(at(2880));
  const { istDate } = await import('../utils/istDate.js');
  const cycle = 'trial:' + istDate(end);
  await db.subscription.update({ where: { accountId }, data: { status: 'trialing', trialEndsAt: end } });
  const callback = new Date(istDate(end) + 'T00:00:00+05:30');
  const lead = await db.demoRequest.create({ data: { name: rnd(), company: 'South Mill', source, email, apps: ['people'],
    accountId, status: 'ACCOUNT_CREATED', assignedToUserId: sales.userId, followUpAt: callback, demoAt: end, demoMinutes: 30 } });
  const separate = await db.demoRequest.create({ data: { name: rnd(), company: 'South Mill', source, email, apps: ['people'], followUpAt: callback } });
  const detail = async (id = lead.id) => (await request(app).get(url + id).set(support.h).expect(200)).body.request;
  const work = async (kind: string) => (await request(app).get('/api/ops/my-work').set(sales.h).query({ accountId, kind }).expect(200)).body.items;
  const path = '/api/ops/invoicing/follow-ups';
  const save = (version: number, action: string, extra = {}) => request(app).post(path + '/' + accountId).set(sales.h)
    .send({ action, version, cycle, ...extra }).expect(200);
  await save(0, 'CLAIM');
  await save(1, 'CONTACT', { note: 'Sensitive trial conversation', next: istDate(end) });
  const scheduled = { declined: false, next: istDate(end), demo: istDate(callback) };
  expect((await detail()).trialContact).toEqual(scheduled);
  expect((await detail(separate.id)).trialContact).toBeUndefined();
  expect(await work('renewal')).toMatchObject([{ trialContact: scheduled }]);
  expect((await request(app).get(path).set(sales.h).query({ accountId }).expect(200)).body.items[0]).toMatchObject({ demoRequestId: lead.id, trialContact: scheduled });
  await save(2, 'DECLINE', { note: 'Private refusal reason' });
  const stopped = { declined: true, next: null, demo: istDate(callback) };
  expect(await detail()).toMatchObject({ trialContact: stopped, demoAt: end.toISOString(), followUpAt: callback.toISOString() });
  expect(await work('renewal')).toEqual([]);
  const tasks = await work('demo');
  expect(tasks).toHaveLength(2);
  for (const task of tasks) expect(task.trialContact).toEqual(stopped);
  const list = (await request(app).get(url).set(support.h).query({ source }).expect(200)).body.requests;
  const review = (await request(app).get(url).set(sales.h).query({ source }).expect(200)).body.exportReview;
  const report = (await request(app).post(url + 'export').set(sales.h)
    .send({ source, expected: 2, reviewedVersion: review.all.version, hidden: ['owner'] }).expect(200)).body.rows;
  for (const rows of [list, report]) {
    expect(rows.find((r: any) => r.id === lead.id).trialContact).toEqual(stopped);
    expect(rows.find((r: any) => r.id === separate.id).trialContact).toBeUndefined();
    expect(JSON.stringify(rows)).not.toContain('Private refusal reason');
  }
  expect(JSON.stringify(report)).not.toContain(accountId);
  expect(JSON.stringify(report)).not.toContain('assignedTo');
  expect((await request(app).get('/api/ops/accounts').set(sales.h).query({ status: 'trialing', q: email }).expect(200))
    .body.accounts.find((r: any) => r.id === accountId)).toMatchObject({ trialDeclined: true, trialContact: stopped });
  await save(3, 'REOPEN', { note: 'Client asked to resume', next: istDate(end) });
  expect((await detail()).trialContact).toEqual(scheduled);
  await save(4, 'DECLINE', { note: 'Client asked to stop' });
  await db.subscription.update({ where: { accountId }, data: { trialEndsAt: new Date(+end + 86400000) } });
  expect((await detail()).trialContact).toEqual({ ...stopped, declined: false });
  await db.subscription.update({ where: { accountId }, data: { status: 'active', currentPeriodEnd: end } });
  expect((await detail()).trialContact).toBeUndefined();
}, 90000);
