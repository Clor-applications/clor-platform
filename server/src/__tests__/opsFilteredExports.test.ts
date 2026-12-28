import { afterAll, expect, it } from 'vitest';
import request from 'supertest';
import { buildApp } from '../app.js';
import { safeUrl } from '../utils/safeUrl.js';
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
  let reviewedVersion: string;
  const post = (h: object, patch = {}) => request(app).post(path).set(h).send({ ...options, reviewedVersion, ...patch });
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
  const snapshot = await request(app).get('/api/ops/demo-requests').set(sales.h).query(filters).expect(200);
  reviewedVersion = snapshot.body.exportReview.all.version;
  expect(snapshot.headers['cache-control']).toContain('no-store');
  expect((await request(app).get('/api/ops/demo-requests').set(viewer.h).query(filters).expect(200)).body.exportReview).toBeUndefined();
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

it('rechecks other demo pages even when the count and the visible page are unchanged', async () => {
  const sales = await staff('SALES'), peer = await staff('SUPPORT'), client = await company('trial');
  const source = 'review-' + rnd(), path = '/api/ops/demo-requests';
  const lead = { source, company: 'Practice', email: 'private@example.test', name: 'Example', apps: ['people'] };
  const accountId = client.accountId;
  await db.subscription.update({ where: { accountId }, data: { status: 'trialing', trialEndsAt: null } });
  const linked = await db.demoRequest.create({ data: {
    ...lead, status: 'ACCOUNT_CREATED', accountId, createdAt: new Date('2024-01-01'),
  } });
  await db.demoRequest.createMany({ data: Array.from({ length: 25 }, (_, i) => ({ ...lead, name: 'Other ' + i })) });
  const list = async (page = 0) => (await request(app).get(path).set(sales.h).query({ source, page }).expect(200)).body;
  const send = (reviewedVersion?: string, extra = {}, staff = sales) => request(app).post(path + '/export')
    .set(staff.h).send({ source, expected: 26, hidden: [], ...(reviewedVersion && { reviewedVersion, scope: 'all' }), ...extra });
  const first = await list();
  expect(first.total).toBe(26);
  expect(first.requests.map(r => r.id)).not.toContain(linked.id);
  const review = first.exportReview?.all?.version;
  await db.demoRequest.update({ where: { id: linked.id }, data: { assignedToUserId: peer.userId } });
  await send(review).expect(409);
  const current = await list();
  expect(current.requests).toEqual(first.requests);
  expect(current.exportReview.all.version).not.toBe(review);
  await send(undefined).expect(409);
  await send(current.exportReview.all.version, {}, peer).expect(409);
  await send(current.exportReview.page.version).expect(409);
  await send(current.exportReview.page.version, { scope: 'page', page: 1 }).expect(409);
  await db.renewalFollowUp.create({ data: { accountId, ownerId: sales.userId, cycle: 'trial:undated', refusedAt: new Date() } });
  await send(current.exportReview.all.version).expect(409);
  const events = () => db.operatorAuditEvent.findMany({ where: { operatorUserId: sales.userId, action: 'DEMO_LIST_EXPORTED' } });
  expect(await events()).toHaveLength(0);
  const justFirst = await send(current.exportReview.page.version, { scope: 'page', page: 0 }).expect(200);
  expect(justFirst.body.rows.map(r => r.id)).toEqual(first.requests.map(r => r.id));
  const last = await list(1);
  expect(last.exportReview.page.stopped).toBe(1);
  expect(last.exportReview.all.stopped).toBe(1);
  expect((await list()).exportReview.page.stopped).toBe(0);
  const justLast = await send(last.exportReview.page.version, { scope: 'page', page: 1 }).expect(200);
  expect(justLast.body.rows).toMatchObject([{ id: linked.id, trialContact: { declined: true } }]);
  const full = await send(last.exportReview.all.version).expect(200);
  expect(full.body.rows).toHaveLength(26);
  expect(full.body.rows[25]).toEqual(justLast.body.rows[0]);
  const log = await events();
  expect(log).toHaveLength(3);
  expect(log.map(event => event.detail)).toEqual(expect.arrayContaining([
    expect.objectContaining({ scope: 'page', page: 1, rows: 1 }),
    expect.objectContaining({ scope: 'all', rows: 26 }),
  ]));
  for (const value of [lead.email, source, last.exportReview.all.version]) expect(JSON.stringify(log)).not.toContain(value);
  const filters = { operatorId: sales.userId, action: 'DEMO_LIST_EXPORTED' };
  const history = await request(app).get('/api/ops/audit').query(filters).set(peer.h).expect(200);
  const csv = await request(app).get('/api/ops/audit/export').query(filters).set(peer.h).expect(200);
  for (const label of ['Page 1 only', 'Page 2 only', 'All matching rows']) {
    expect(history.body.events.some(event => event.details.includes(label))).toBe(true);
    expect(csv.text).toContain(label);
  }
  expect(csv.text).not.toContain(source);
}, 120_000);

it('keeps the last demo page available without offering an incomplete full download', async () => {
  const sales = await staff('SALES'), source = 'limit-' + rnd(), path = '/api/ops/demo-requests';
  await db.demoRequest.createMany({ data: Array.from({ length: 5001 }, (_, i) => ({
    name: 'Test ' + i, company: 'Practice', source, apps: ['people'], phone: '+919999999999',
  })) });
  const { body } = await request(app).get(path).set(sales.h).query({ source, page: 200 }).expect(200);
  expect(body.total).toBe(5001);
  expect(body.requests).toHaveLength(1);
  expect(body.exportReview.all).toBeUndefined();
  const options = { source, expected: body.total, hidden: [], reviewedVersion: body.exportReview.page.version };
  const post = (patch: object) => request(app).post(path + '/export').set(sales.h).send({ ...options, ...patch });
  await post({ scope: 'all' }).expect(400);
  await post({ scope: 'page', page: 201 }).expect(400);
  await post({ scope: 'page' }).expect(400);
  const last = await post({ scope: 'page', page: 200 }).expect(200);
  expect(last.body.rows).toMatchObject([{ id: body.requests[0].id }]);
}, 120_000);

it('matches the displayed directory state and the latest successful sign-in before pagination', async () => {
  const staffer = await staff('READ_ONLY'), { accountId } = await company('state'), q = 'state-' + rnd();
  const now = new Date(), future = new Date(+now + 86400000);
  const states = ['active', 'never', 'left', 'deactivated', 'suspended', 'no-membership', 'locked'];
  const user = (state: string) => q + '-' + state;
  await db.user.createMany({ data: states.map(state => ({
    id: user(state), accountId, fullName: state, email: user(state) + '@example.test', passwordHash: 'disabled',
    isActive: !['left', 'deactivated'].includes(state), leftAt: state === 'left' ? now : null,
    lockedUntil: ['locked', 'left'].includes(state) ? future : null,
    lastLoginAt: ['never', 'deactivated'].includes(state) ? null : now,
    smsTwoFactorEnabledAt: state === 'active' ? now : null,
  })) });
  await db.accountMembership.createMany({ data: states.filter(s => s !== 'no-membership').map(state => ({
    accountId, userId: user(state), role: 'MEMBER', status: state === 'suspended' ? 'SUSPENDED' : 'ACTIVE',
  })) });
  await db.authEvent.createMany({ data: [
    { userId: user('active'), eventType: 'LOGIN_SUCCESS', detail: 'SSO Earlier', createdAt: new Date(+now - 1000) },
    { userId: user('active'), eventType: 'LOGIN_SUCCESS', createdAt: now },
    { userId: user('locked'), eventType: 'LOGIN_SUCCESS', detail: 'SSO Practice', createdAt: now },
    { userId: user('locked'), eventType: 'LOGIN_FAILED', createdAt: future },
  ] });
  const get = async (filters = {}) => (await request(app).get('/api/ops/users').set(staffer.h).query({ q, ...filters }).expect(200)).body;
  for (const status of states) {
    const filtered = await get({ status });
    expect(filtered.users.map(person => person.status)).toEqual([status]);
    expect(filtered.total).toBe(1);
  }
  const active = await get({ status: 'active' });
  await db.accountMembership.update({ where: { accountId_userId: { userId: user('suspended'), accountId } }, data: { status: 'ACTIVE' } });
  const old = { status: 'active', exportCount: 1, exportScope: 'all', reviewedVersion: active.exportReview.all };
  await request(app).get('/api/ops/users').set(staffer.h).query({ q, ...old }).expect(409);
  expect((await get({ status: 'active' })).total).toBe(2);
  expect((await get({ status: 'suspended' })).users).toEqual([]);
  const latest = await get({ signIn: 'sso' });
  expect(latest.users).toMatchObject([{ id: user('locked'), signIn: { method: 'sso', provider: 'Practice' } }]);
  expect((await get({ signIn: 'twofactor' })).users).toMatchObject([{ id: user('active'), signIn: { method: 'password', sms: true, authenticator: false } }]);
  expect((await get({ status: 'never' })).users[0].signIn.method).toBe('unknown');
}, 120_000);

it('stops a same-count directory change off screen and exports only the selected people on a reviewed page', async () => {
  const reader = await staff('READ_ONLY'), support = await staff('SUPPORT'), { accountId } = await company('sel');
  const q = 'people-' + rnd() + '-', path = '/api/ops/users';
  const names = Array.from({ length: 51 }, (_, i) => q + String(i).padStart(2, '0'));
  await db.user.createMany({ data: names.map(id => ({ id, accountId, fullName: id, email: id + '@example.test', passwordHash: 'disabled' })) });
  const base = { q, sort: 'nameAsc' };
  const get = (query = {}, h = reader.h) => request(app).get(path).set(h).query({ ...base, ...query });
  const first = (await get().expect(200)).body;
  expect(first.total).toBe(51);
  await db.accountMembership.create({ data: { userId: names[50], accountId, role: 'ADMIN' } });
  const all = { exportCount: 51, exportScope: 'all', reviewedVersion: first.exportReview?.all };
  await get(all).expect(409);
  expect(first.users).toEqual((await get().expect(200)).body.users);
  await get({ exportCount: 51 }).expect(409);
  const page = { exportCount: 51, exportScope: 'page', page: 0, reviewedVersion: first.exportReview.page };
  const selected = { ...page, exportScope: 'selected', positions: '0,2' };
  await get(selected, support.h).expect(409);
  for (const positions of ['0,0','2,0','50','-1','0.5','0,','x']) await get({ ...selected, positions }).expect(400);
  await get({ ...page, positions: '0' }).expect(400);
  await get({ ...page, page: 1 }).expect(409);
  const result = await get(selected).expect(200);
  expect(result.body.rows.map(row => row.id)).toEqual([names[0], names[2]]);
  expect(JSON.stringify(result.body)).not.toContain(names[1]);
  const logged = safeUrl(path + '?q=' + q + '&positions=0,2&reviewedVersion=' + page.reviewedVersion);
  expect(logged).toBe(path + '?q=[redacted]&positions=[redacted]&reviewedVersion=[redacted]');
  const audit = await request(app).get('/api/ops/audit').set(support.h)
    .query({ operatorId: reader.userId, action: 'USER_LIST_EXPORTED' }).expect(200);
  expect(audit.body.events[0].details).toContain('Selected people on page 1');
  expect(audit.body.events[0].details).toContain('Rows 2');
  const log = await db.operatorAuditEvent.findMany({ where: { operatorUserId: reader.userId, action: 'USER_LIST_EXPORTED' } });
  expect(log).toHaveLength(1);
  expect(log[0].detail).toMatchObject({ scope: 'selected', page: 0, rows: 2 });
  expect(JSON.stringify(log)).not.toContain(q);
  await db.user.update({ where: { id: names[2] }, data: { email: 'changed-' + q + '@example.test' } });
  await get(selected).expect(409);
  const last = (await get({ page: 1 }).expect(200)).body;
  expect((await get({ ...page, page: 1, reviewedVersion: last.exportReview.page }).expect(200)).body.rows)
    .toMatchObject([{ id: names[50], role: 'ADMIN' }]);
  await db.platformOperator.update({ where: { userId: reader.userId }, data: { active: false } });
  await get({ ...all, reviewedVersion: last.exportReview.all }).expect(403);
}, 120_000);

it('exports all matching users in order with current operator access and no secrets or raw search in the audit', async () => {
  const reader = await staff('READ_ONLY'), client = await company('directory');
  const q = 'Directory-' + rnd() + '-';
  const names = Array.from({ length: 51 }, (_, i) => q + String(i).padStart(2, '0'));
  await db.user.createMany({ data: names.map(fullName => ({
    accountId: client.accountId, fullName, email: fullName + '@example.test', passwordHash: 'disabled',
  })) });
  const filters = { q, sort: 'nameDesc', account: client.accountId, signIn: 'password' };
  const list = await request(app).get('/api/ops/users').set(reader.h).query(filters).expect(200);
  const get = (h: object, exportCount = 51) => request(app).get('/api/ops/users').set(h)
    .query({ ...filters, exportCount, exportScope: 'all', reviewedVersion: list.body.exportReview.all });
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
  expect(last.body.exportReview.all).toBeUndefined();
  expect(last.headers['cache-control']).toContain('no-store');
  const download = await get({ page: 100, exportCount: 5001, exportScope: 'page', reviewedVersion: last.body.exportReview.page }).expect(200);
  expect(download.body.rows).toMatchObject([{ id: last.body.users[0].id }]);
  await get({ exportCount: 5000 }).expect(409);
  await get({ exportCount: 5001 }).expect(400);
  await db.user.update({ where: { id: users[5000].id }, data: { fullName: 'Removed', email: 'outside-' + rnd() + '@example.test' } });
  const limit = await get().expect(200);
  expect(limit.body.total).toBe(5000);
  expect(limit.body.users).toHaveLength(50);
  const file = await get({ exportCount: 5000, exportScope: 'all', reviewedVersion: limit.body.exportReview.all }).expect(200);
  expect(file.body.rows).toHaveLength(5000);
  expect(file.body.rows.slice(0, 50).map(row => row.id)).toEqual(limit.body.users.map(row => row.id));
}, 120_000);

it('exports the chosen subscription scope with the same filters, consent count and operator access', async ({ onTestFinished }) => {
  const reader = await staff('READ_ONLY'), client = await company('subscription');
  const q = 'Renew-' + rnd();
  const accounts = Array.from({ length: 53 }, (_, i) => ({ id: q + '-' + i, name: q + ' ' + i }));
  const ids = accounts.map(a => a.id);
  onTestFinished(async () => {
    await db.subscription.deleteMany({ where: { accountId: { in: ids } } });
    await db.account.deleteMany({ where: { id: { in: ids } } });
  });
  await db.account.createMany({ data: accounts });
  const end = new Date(Date.now() + 60 * 60_000);
  await db.subscription.createMany({ data: accounts.map(({ id }, i) => ({
    accountId: id, status: i === 52 ? 'paused' : 'active', cancelAtPeriodEnd: i === 51,
    currentPeriodEnd: end, planName: 'Practice ' + q, billingInterval: 'month',
    periodAmount: i === 1 ? 0 : 5000, listAmount: i === 2 ? null : 9000, offerCode: 'PRACTICE',
    offerEndsAt: i === 1 ? new Date(+end + 1) : i < 3 ? end : new Date('2024-01-01'),
    gatewayCustomerId: 'private-reference',
  })) });
  const get = (h: object, patch = {}) => request(app).get('/api/ops/subscriptions').set(h).query({ q, status: 'renewing', page: 1, ...patch });
  const all = { exportScope: 'all', exportCount: 51 };
  await get(bearer(client), all).expect(403);
  for (const invalid of [{ exportCount: 51 }, { exportScope: 'all' }, { ...all, exportCount: 5001 }, { ...all, exportScope: 'invalid' }]) {
    await get(reader.h, invalid).expect(400);
  }
  await get(reader.h, { ...all, exportCount: 50 }).expect(409);
  const page = (await get(reader.h).expect(200)).body;
  expect(page.subscriptions).toHaveLength(1);
  const reviewed = { ...all, reviewedVersion: page.exportReview?.all };
  const onePage = { ...all, exportScope: 'page', reviewedVersion: page.exportReview?.page };
  // The price on page one changes while the operator is looking at page two.
  await db.subscription.update({ where: { accountId: ids[0] }, data: { listAmount: 9500 } });
  await get(reader.h, reviewed).expect(409);
  await get(reader.h, all).expect(409);
  await get(reader.h, { ...onePage, page: 0 }).expect(409);
  await get(reader.h, { ...onePage, q: 'Practice ' + q }).expect(409);
  await get(reader.h, { ...onePage, reviewedVersion: reviewed.reviewedVersion }).expect(409);
  await get((await staff('READ_ONLY')).h, onePage).expect(409);
  const part = (await get(reader.h, onePage).expect(200)).body;
  expect(part.rows).toHaveLength(1);
  expect(part.rows[0]).toMatchObject({ id: page.subscriptions[0].accountId, updatedAt: page.subscriptions[0].updatedAt, amount: 9000 });
  const fresh = (await get(reader.h, { page: 0 }).expect(200)).body;
  const home = (await request(app).get('/api/ops/home').set(reader.h).expect(200)).body;
  expect(home.work.renewals.items.find(r => r.accountId === ids[0])?.amount).toBe(9500);
  const latest = { ...all, reviewedVersion: fresh.exportReview.all };
  const full = await get(reader.h, latest).expect(200);
  expect(full.body.rows.find(r => r.id === ids[0])).toMatchObject({ amount: 5000, nextPlanAmount: 9500 });
  expect(full.body.rows.find(r => r.id === ids[1])).toMatchObject({ amount: 0, nextPlanAmount: 0 });
  expect(full.body.rows.find(r => r.id === ids[2])).toMatchObject({ amount: 5000, nextPlanAmount: null });
  const others = (await get(reader.h, { status: 'active', page: 0, q: q + ' 51' }).expect(200)).body;
  expect(others.subscriptions[0]).toMatchObject({ cancelAtPeriodEnd: true, nextPlanAmount: null });
  const paused = (await get(reader.h, { status: 'paused', page: 0 }).expect(200)).body;
  expect(paused.subscriptions[0].nextPlanAmount).toBeNull();
  expect(full.headers['cache-control']).toContain('no-store');
  expect(full.body.rows.map(row => row.id)).toEqual(ids.slice(0, 51).sort());
  expect(full.body.rows[50]).toEqual(part.rows[0]);
  expect(JSON.stringify(full.body)).not.toContain('private-reference');
  expect(full.body.summary).toBeUndefined();
  const events = await db.operatorAuditEvent.findMany({ where: { operatorUserId: reader.userId, action: 'SUBSCRIPTION_LIST_EXPORTED' } });
  expect(events).toHaveLength(2);
  expect(events.map(e => e.detail)).toEqual(expect.arrayContaining([
    expect.objectContaining({ scope: 'page', rows: 1, page: 1 }),
    expect.objectContaining({ scope: 'all', rows: 51, status: 'renewing', searched: true }),
  ]));
  expect(JSON.stringify(events)).not.toContain(q);
  await db.subscription.update({ where: { accountId: ids[0] }, data: { cancelAtPeriodEnd: true } });
  await get(reader.h, latest).expect(409);
  expect(JSON.stringify(events)).not.toContain(latest.reviewedVersion);
  await db.platformOperator.update({ where: { userId: reader.userId }, data: { active: false } });
  await get(reader.h, { ...all, exportCount: 50 }).expect(403);
}, 120_000);
