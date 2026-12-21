import { describe, it, expect, afterAll, vi } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';

/*
 * Workspace W-6.1: a plan's company and user limits hold when requests arrive
 * at the same moment. Before, each request counted and then created, so a
 * burst could all see room and all create.
 */
const quota = await import('../services/quotaLock.js');
const entitlements = await import('../services/entitlements.js');
const { buildApp } = await import('../app.js');
const { platformPrisma } = await import('../utils/platformPrisma.js');
const { outsideTenant } = await import('../utils/tenantScope.js');
const { PLAN_CATALOG } = await import('../constants/planCatalog.js');

const app = buildApp().listen(0, '127.0.0.1');
afterAll(() => new Promise((done) => app.close(done)));
const rnd = () => Math.random().toString(36).slice(2, 8);
const PASSWORD = 'Passw0rd!23';

async function owner(label: string) {
  const email = `quota.${label}.${Date.now()}.${rnd()}@example.com`;
  const signup = await request(app).post('/api/auth/signup').send({ email, password: PASSWORD, name: label }).expect(200);
  const setup = await request(app).post('/api/auth/setup-company').set('Authorization', `Bearer ${signup.body.token}`).send({ companyName: `Q ${label} ${Date.now()}-${rnd()}`, state: 'Karnataka' }).expect(200);
  const claims = jwt.decode(signup.body.token) as any;
  return { token: signup.body.token as string, orgId: setup.body.company.orgId as string, branchId: setup.body.branch.id as string, accountId: claims.accountId as string };
}
const plan = (accountId: string, planKey: string) =>
  outsideTenant('test: plan', () => platformPrisma.accountEntitlement.upsert({ where: { accountId }, update: { planKey }, create: { accountId, planKey } }));
const limited = (pick: (l: any) => number | null) => {
  const p = (PLAN_CATALOG as any[]).find((x) => { const n = pick(x.limits || {}); return n != null && n >= 2 && n <= 10; });
  if (!p) throw new Error('No plan with a small limit in the catalogue');
  return p;
};

describe('plan limits under simultaneous requests', () => {
  it('lets exactly the plan’s number of companies be made by a burst', async () => {
    const o = await owner('companies');
    const p = limited((l) => l.maxCompanies);
    await plan(o.accountId, p.key);
    const burst = 5;
    const results = await Promise.all(
      Array.from({ length: burst }, (_, i) =>
        request(app).post('/api/auth/setup-company').set('Authorization', `Bearer ${o.token}`).send({ companyName: `Q burst ${i} ${Date.now()}-${rnd()}`, state: 'Karnataka' })
      )
    );
    const made = results.filter((r) => r.status === 200).length;
    expect(made).toBe(p.limits.maxCompanies - 1);
    expect(results.filter((r) => r.status !== 200).every((r) => r.body.code === 'COMPANY_LIMIT')).toBe(true);
    const count = await outsideTenant('test', () => platformPrisma.org.count({ where: { accountId: o.accountId } }));
    expect(count).toBe(p.limits.maxCompanies);
  });

  it('lets exactly the plan’s number of users be added by a burst', async () => {
    const o = await owner('users');
    const p = limited((l) => l.maxUsers);
    await plan(o.accountId, p.key);
    const burst = p.limits.maxUsers + 2;
    const results = await Promise.all(
      Array.from({ length: burst }, (_, i) =>
        request(app)
          .post('/api/users')
          .set({ Authorization: `Bearer ${o.token}`, 'x-org-id': o.orgId, 'x-branch-id': o.branchId })
          .send({ email: `quota.u${i}.${Date.now()}.${rnd()}@example.com`, fullName: `U${i}`, password: PASSWORD, orgIds: [o.orgId], branchIdsByOrg: { [o.orgId]: [o.branchId] } })
      )
    );
    expect(results.filter((r) => r.status === 201).length).toBe(p.limits.maxUsers - 1);
    const active = await outsideTenant('test', () => platformPrisma.user.count({ where: { accountId: o.accountId, isActive: true } }));
    expect(active).toBe(p.limits.maxUsers);
    /* The lock is released whatever the outcome. */
    expect(await outsideTenant('test', () => platformPrisma.accountQuotaLock.count({ where: { accountId: o.accountId } }))).toBe(0);
  });
});

it('finishes releasing a refused seat before replying', async () => {
  const o = await owner('refused');
  const lock = quota.lockQuota;
  let released = false;
  const spy = vi.spyOn(quota, 'lockQuota').mockImplementationOnce(async (accountId, metric) => {
    const release = await lock(accountId, metric);
    return async () => { await release(); released = true; };
  });
  const limit = vi.spyOn(entitlements, 'userLimitReason').mockResolvedValueOnce('No seats left');
  let releasedAtReply = false;
  app.prependOnceListener('request', (_req, res) => res.once('finish', () => { releasedAtReply = released; }));
  try {
    const response = await request(app).post('/api/users')
      .set({ Authorization: `Bearer ${o.token}`, 'x-org-id': o.orgId, 'x-branch-id': o.branchId })
      .send({ email: 'refusal.' + rnd() + '@example.com', fullName: 'Refused', password: PASSWORD, orgIds: [o.orgId], branchIdsByOrg: { [o.orgId]: [o.branchId] } })
      .expect(403);
    expect(response.body.code).toBe('USER_LIMIT');
    expect(releasedAtReply).toBe(true);
  } finally {
    spy.mockRestore();
    limit.mockRestore();
  }
});

it('keeps the seat lock while a disconnected request is still checking the limit', async () => {
  const o = await owner('disconnect');
  let entered!: () => void, finish!: () => void, done!: () => void;
  const checking = new Promise<void>(resolve => { entered = resolve; });
  const resume = new Promise<void>(resolve => { finish = resolve; });
  const released = new Promise<void>(resolve => { done = resolve; });
  const closed = new Promise<void>(resolve => app.prependOnceListener('request', (_req, res) => res.once('close', resolve)));
  const lock = quota.lockQuota;
  const releaseStarted = vi.fn();
  const spy = vi.spyOn(quota, 'lockQuota').mockImplementationOnce(async (accountId, metric) => {
    const release = await lock(accountId, metric);
    return async () => { releaseStarted(); await release(); done(); };
  });
  const limit = vi.spyOn(entitlements, 'userLimitReason').mockImplementationOnce(async () => {
    entered();
    await resume;
    return 'No seats left';
  });
  try {
    const pending = request(app).post('/api/users')
      .set({ Authorization: `Bearer ${o.token}`, 'x-org-id': o.orgId, 'x-branch-id': o.branchId })
      .send({ email: 'left.' + rnd() + '@example.com', fullName: 'Left', password: PASSWORD, orgIds: [o.orgId], branchIdsByOrg: { [o.orgId]: [o.branchId] } });
    pending.end(() => {});
    await checking;
    pending.abort();
    await closed;
    expect(releaseStarted).not.toHaveBeenCalled();
    finish();
    await released;
    expect(releaseStarted).toHaveBeenCalledTimes(1);
  } finally {
    finish();
    spy.mockRestore();
    limit.mockRestore();
  }
});
