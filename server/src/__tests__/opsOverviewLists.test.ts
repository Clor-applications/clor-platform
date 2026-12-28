import { afterAll, expect, it } from 'vitest';
import request from 'supertest';
import { buildApp } from '../app.js';
import { platformPrisma as db } from '../utils/platformPrisma.js';
import { istDate } from '../utils/istDate.js';
import { opsKit, rnd, bearer } from './opsTestKit.js';

const app = buildApp().listen(0, '127.0.0.1');
const { staff, company } = opsKit(app);
afterAll(() => new Promise(done => app.close(done)));

it('matches Overview to the actual accounts, seven-day trial queue and completed India days', async ({ onTestFinished }) => {
  const reader = await staff('READ_ONLY'), buyer = await company('buyer');
  const get = async (route: string, query = {}) =>
    (await request(app).get('/api/ops/' + route).query(query).set(reader.h).expect(200)).body;
  await request(app).get('/api/ops/accounts?status=new-week').set(bearer(buyer)).expect(403);
  const before = await get('overview');
  const q = 'Overview-' + rnd();
  const now = new Date(), day = 86400000;
  const midnight = new Date(istDate(now) + 'T00:00:00+05:30').getTime();
  const dates = [midnight - 7 * day, midnight - 7 * day - 1, midnight, midnight - 1, midnight - 14 * day, midnight - 14 * day - 1];
  const accounts = dates.map((stamp, i) => ({
    id: q + '-' + i, name: q + ' ' + i, createdAt: new Date(stamp),
    suspendedAt: i === 1 || i === 4 ? now : null, legacyUnrestrictedAt: i === 2 ? now : null,
  }));
  const ids = accounts.map(a => a.id);
  onTestFinished(async () => {
    await db.renewalFollowUp.deleteMany({ where: { accountId: { in: ids } } });
    await db.subscription.deleteMany({ where: { accountId: { in: ids } } });
    await db.account.deleteMany({ where: { id: { in: ids } } });
  });
  await db.account.createMany({ data: accounts });
  await db.subscription.createMany({ data: [
    { accountId: ids[0], status: 'active' }, { accountId: ids[1], status: 'active' },
    ...[3, 4, 5].map(i => ({ accountId: ids[i], status: 'trialing', trialEndsAt: new Date(+now + (i === 5 ? 9 : 1) * day) })),
  ] });
  await db.renewalFollowUp.create({ data: {
    accountId: ids[3], cycle: 'trial:' + istDate(new Date(+now + day)), ownerId: reader.userId,
    refusedAt: now, note: 'Private refusal reason',
  } });
  const overview = await get('overview');
  expect(overview.paying - before.paying).toBe(1);
  expect(overview.legacy - before.legacy).toBe(1);
  expect(overview.trialsEndingIn7d - before.trialsEndingIn7d).toBe(1);
  expect(overview.newThisWeek - before.newThisWeek).toBe(2);
  expect(overview.signups.at(-1).day).toBe(istDate(now));
  expect(overview.signups.at(-1).count - before.signups.at(-1).count).toBe(1);
  const home = await get('home');
  expect(home.work.trials.total).toBe(overview.trialsEndingIn7d);
  expect(home.work.trials.items.map((r: any) => r.accountId)).not.toContain(ids[4]);
  for (const [status, indices, total] of [
    ['subscribed', [0], overview.paying], ['legacy', [2], overview.legacy], ['ending', [3], overview.trialsEndingIn7d],
    ['new-week', [3, 0], overview.newThisWeek], ['suspended', [4, 1], overview.suspended],
  ] as const) {
    expect((await get('accounts', { status })).total).toBe(total);
    const list = await get('accounts', { status, q });
    if (status === 'new-week' || status === 'ending') {
      expect(list.accounts.find((a: any) => a.id === ids[3]).trialDeclined).toBe(true);
      expect(JSON.stringify(list)).not.toContain('Private refusal reason');
    }
    expect(list.accounts.map((a: any) => a.id).sort()).toEqual(indices.map(i => ids[i]).sort());
  }
  const trials = await get('accounts', { status: 'trialing', endingWithin: 7, q });
  expect(trials.accounts.map((a: any) => a.id)).toEqual([ids[3]]);
  expect((await get('accounts', { status: 'active', q })).total).toBe(2);
}, 60000);
