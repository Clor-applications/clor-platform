import { afterAll, expect, it } from 'vitest';
import request from 'supertest';
import { istDate } from '../utils/istDate.js';

const { buildApp } = await import('../app.js');
const { platformPrisma: db } = await import('../utils/platformPrisma.js');
const { opsKit, rnd } = await import('./opsTestKit.js');
const { setSubscription } = await import('../services/subscriptions.js');
const app = buildApp().listen(0, '127.0.0.1');
const { company, staff } = opsKit(app);

afterAll(async () => {
  await db.platformSetting.deleteMany({ where: { key: 'switch.opsCopilots' } });
  await new Promise(done => app.close(done));
});

it('checks role and switch, removes declined trials before pagination and preserves the customer list', async () => {
  const sales = await staff('SALES');
  const owner = await staff('SUPER_ADMIN');
  const billing = await staff('BILLING');
  const support = await staff('SUPPORT');
  const q = 'success' + rnd();
  const list = (page: number, status = 'all') => request(app).get('/api/ops/accounts')
    .query({ queue: 'customerSuccess', status, q, page, sort: 'health', limit: 1 });
  await list(0).set(sales.h).expect(403);
  await request(app).put('/api/ops/switches/opsCopilots').set(owner.h).send({ open: true }).expect(200);
  await list(0).set(billing.h).expect(403);
  const opened = new Date(Date.now() - 10 * 86400000);
  const end = new Date(Date.now() + 20 * 86400000);
  const ids = [];
  for (let i = 0; i < 3; i++) {
    const c = await company(q);
    ids.push(c.accountId);
    await setSubscription(c.accountId, { apps: [{ appCode: 'accounting' }], status: 'trialing', trialDays: 30 });
    await db.subscription.update({ where: { accountId: c.accountId }, data: { createdAt: opened, trialEndsAt: end } });
    await db.user.updateMany({ where: { accountId: c.accountId }, data: { lastLoginAt: opened } });
    await db.supportTicket.create({ data: { accountId: c.accountId, orgId: c.orgId, openedByUserId: c.userId, subject: 'Setup' } });
  }
  await db.renewalFollowUp.create({ data: { accountId: ids[2], cycle: 'trial:' + istDate(end), refusedAt: new Date(), ownerId: sales.userId } });
  for (const status of ['all', 'stalled']) {
    const a = (await list(0, status).set(support.h).expect(200)).body;
    const b = (await list(1, status).set(sales.h).expect(200)).body;
    expect(a.total).toBe(2);
    for (const row of [...a.accounts, ...b.accounts]) {
      expect(row).not.toHaveProperty('trialContact');
      expect(row).not.toHaveProperty('trialDeclined');
    }
    expect([a.accounts[0].id, b.accounts[0].id].sort()).toEqual(ids.slice(0, 2).sort());
  }
  const trials = (await request(app).get('/api/ops/accounts').query({ q, status: 'stalled' }).set(sales.h).expect(200)).body;
  expect(trials.total).toBe(3);
  expect(trials.accounts).toContainEqual(expect.objectContaining({
    id: ids[2], trialDeclined: true, trialContact: { declined: true, next: null, demo: null },
  }));
  expect((await request(app).get('/api/ops/accounts').query({ q }).set(billing.h).expect(200)).body.total).toBe(3);
}, 60000);
