import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import request from 'supertest';
import jwt from 'jsonwebtoken';

/*
 * GAP-006 (Batch 11): an accountant or auditor from another account reached a
 * client company by a plain membership — no record of the client's consent, no
 * scope, no end, nothing the client could pause. Now an engagement, granted by
 * the client's administrator, is what lets them in: scoped to apps, possibly
 * dated, paused or ended by the client, never changed by the person it covers.
 * Cases from Clor R&D/05 §10 that apply without partner accounts.
 */
const { buildApp } = await import('../app.js');
const { platformPrisma } = await import('../utils/platformPrisma.js');
const { outsideTenant } = await import('../utils/tenantScope.js');

const app = buildApp().listen(0, '127.0.0.1');
afterAll(() => new Promise((done) => app.close(done)));
const rnd = () => Math.random().toString(36).slice(2, 8);

type Ctx = { token: string; orgId: string; branchId: string; accountId: string; userId: string; email: string };
const at = (c: { token: string; orgId: string; branchId: string }) => ({ Authorization: `Bearer ${c.token}`, 'x-org-id': c.orgId, 'x-branch-id': c.branchId });
async function company(label: string, accountType?: 'CA_FIRM' | 'COMPANY'): Promise<Ctx> {
  const email = `oa.${label}.${Date.now()}.${rnd()}@example.com`;
  const signup = await request(app).post('/api/auth/signup').send({ email, accountType, password: 'Passw0rd!23', name: `${label} owner` }).expect(200);
  const setup = await request(app).post('/api/auth/setup-company').set('Authorization', `Bearer ${signup.body.token}`).send({ companyName: `OA ${label} ${Date.now()}-${rnd()}`, state: 'Karnataka' }).expect(200);
  const claims = jwt.decode(signup.body.token) as any;
  const c = { token: signup.body.token, orgId: setup.body.company.orgId, branchId: setup.body.branch.id, accountId: claims.accountId, userId: claims.userId, email };
  await request(app).put(`/api/orgs/${c.orgId}/features`).set(at(c)).send({ features: { people: true, attendance: true, payroll: true } }).expect(200);
  return c;
}
const login = async (email: string) => (await request(app).post('/api/auth/login').send({ email, password: 'Passw0rd!23' }).expect(200)).body.token as string;

/** The firm's accountant, invited into the client with the client's owner role and the given terms. */
async function invite(client: Ctx, firm: Ctx, terms?: Record<string, unknown>) {
  await outsideTenant('test: the accountant confirmed their address', () => platformPrisma.user.update({ where: { id: firm.userId }, data: { emailVerifiedAt: new Date() } }));
  const r = await request(app)
    .post('/api/users')
    .set(at(client))
    .send({ email: firm.email, fullName: 'Firm accountant', password: 'Irrelevant!23', orgIds: [client.orgId], branchIdsByOrg: { [client.orgId]: [client.branchId] }, ...(terms ? { outsideAccess: terms } : {}) });
  if (r.status === 201) {
    const role = await outsideTenant('test', () => platformPrisma.role.findFirst({ where: { orgId: client.orgId }, select: { id: true } }));
    await request(app).post(`/api/orgs/${client.orgId}/users/${firm.userId}/roles`).set(at(client)).send({ roleId: role!.id }).expect(201);
  }
  return r;
}
/** The accountant, working in the client company. */
const asAccountant = async (client: Ctx, firm: Ctx) => ({ token: await login(firm.email), orgId: client.orgId, branchId: client.branchId });
const engagementOf = (client: Ctx, firm: Ctx) =>
  outsideTenant('test: the engagement', () => platformPrisma.outsideAccess.findUnique({ where: { orgId_userId: { orgId: client.orgId, userId: firm.userId } } }));
const books = (who: { token: string; orgId: string; branchId: string }) => request(app).get(`/api/orgs/${who.orgId}/ledger/accounts`).set(at(who));
const payroll = (who: { token: string; orgId: string; branchId: string }) => request(app).get(`/api/orgs/${who.orgId}/payroll/components`).set(at(who));
const meOrgs = async (token: string) => ((await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`).expect(200)).body.orgs || []).map((o: any) => o.orgId);
const admin = (client: Ctx) => ({
  list: () => request(app).get(`/api/orgs/${client.orgId}/outside-access`).set(at(client)),
  patch: (id: string, b: unknown) => request(app).patch(`/api/orgs/${client.orgId}/outside-access/${id}`).set(at(client)).send(b as any),
  post: (id: string, verb: string, b: unknown = {}) => request(app).post(`/api/orgs/${client.orgId}/outside-access/${id}/${verb}`).set(at(client)).send(b as any),
});

describe('letting an accountant in is the client’s recorded consent', () => {
  it('adding them records who granted what; their own company is unaffected', async () => {
    const [client, firm] = await Promise.all([company('client'), company('firm')]);
    await invite(client, firm, { apps: ['accounting'] }).then((r) => expect(r.status).toBe(201));
    const row = await engagementOf(client, firm);
    expect(row).toMatchObject({ status: 'ACTIVE', apps: 'accounting', approvedByUserId: client.userId, homeAccountId: firm.accountId, accountId: client.accountId });
    const list = (await admin(client).list().expect(200)).body.outsideAccess;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ person: { email: firm.email }, effective: 'ACTIVE', apps: ['accounting'], grantedBy: expect.any(String), from: { name: expect.stringMatching(/^OA firm /) } });
    /* The firm's own company is theirs: no engagement asked of them there. */
    await books({ token: await login(firm.email), orgId: firm.orgId, branchId: firm.branchId }).expect(200);
  }, 90_000);

  it('only the apps the client gave: Books yes, Payroll no (05 §10 row 5)', async () => {
    const [client, firm] = await Promise.all([company('client'), company('firm')]);
    await invite(client, firm, { apps: ['accounting'] });
    const acc = await asAccountant(client, firm);
    await books(acc).expect(200);
    const r = await payroll(acc);
    expect(r.status).toBe(403);
    expect(r.body.code).toBe('APP_NOT_IN_ENGAGEMENT');
    /* The client's own owner still reaches Payroll. */
    await payroll(client).expect(200);
  }, 90_000);

  it('terms that make no sense are refused before anything is written', async () => {
    const [client, firm] = await Promise.all([company('client'), company('firm')]);
    expect((await invite(client, firm, { apps: ['bogus'] })).status).toBe(400);
    expect((await invite(client, firm, { expiresAt: '2001-01-01' })).status).toBe(400);
    const member = await outsideTenant('test', () => platformPrisma.userOrgMembership.count({ where: { orgId: client.orgId, userId: firm.userId } }));
    expect(member).toBe(0);
  }, 90_000);
});

describe('the client stops it', () => {
  it('paused: denied, and the company leaves their list; resumed: back (05 §10 rows 3, 6)', async () => {
    const [client, firm] = await Promise.all([company('client'), company('firm')]);
    await invite(client, firm);
    const acc = await asAccountant(client, firm);
    const id = (await engagementOf(client, firm))!.id;
    expect(await meOrgs(acc.token)).toContain(client.orgId);

    await admin(client).post(id, 'suspend', { reason: 'Audit paused' }).expect(200);
    const r = await books(acc);
    expect(r.status).toBe(403);
    expect(r.body.code).toBe('OUTSIDE_ACCESS_SUSPENDED');
    expect(await meOrgs(acc.token)).not.toContain(client.orgId);
    expect(await meOrgs(acc.token)).toContain(firm.orgId);

    await admin(client).post(id, 'resume').expect(200);
    await books(acc).expect(200);
  }, 90_000);

  it('past its end: denied, the record kept (05 §10 row 7)', async () => {
    const [client, firm] = await Promise.all([company('client'), company('firm')]);
    await invite(client, firm, { expiresAt: new Date(Date.now() + 30 * 864e5).toISOString() });
    const acc = await asAccountant(client, firm);
    await books(acc).expect(200);
    const row = (await engagementOf(client, firm))!;
    await outsideTenant('test: the end date passes', () => platformPrisma.outsideAccess.update({ where: { id: row.id }, data: { expiresAt: new Date(Date.now() - 1000) } }));
    const r = await books(acc);
    expect(r.status).toBe(403);
    expect(r.body.code).toBe('OUTSIDE_ACCESS_EXPIRED');
    expect((await admin(client).list().expect(200)).body.outsideAccess[0].effective).toBe('EXPIRED');
  }, 90_000);

  it('ended: denied; cannot be resumed; adding them again is a fresh grant', async () => {
    const [client, firm] = await Promise.all([company('client'), company('firm')]);
    await invite(client, firm);
    const acc = await asAccountant(client, firm);
    const id = (await engagementOf(client, firm))!.id;
    await admin(client).post(id, 'revoke', { reason: 'Engagement over' }).expect(200);
    expect((await books(acc)).body.code).toBe('OUTSIDE_ACCESS_ENDED');
    expect((await admin(client).post(id, 'resume')).status).toBe(409);
    const again = await invite(client, firm, { apps: ['accounting'] });
    expect(again.status).toBe(200);
    expect(again.body.regranted).toBe(true);
    await books(acc).expect(200);
    expect(await engagementOf(client, firm)).toMatchObject({ status: 'ACTIVE', apps: 'accounting', endedAt: null });
  }, 90_000);

  it('a membership with no engagement opens nothing', async () => {
    const [client, firm] = await Promise.all([company('client'), company('firm')]);
    await invite(client, firm);
    const acc = await asAccountant(client, firm);
    await outsideTenant('test: as an older release or a hand edit would leave it', () => platformPrisma.outsideAccess.deleteMany({ where: { orgId: client.orgId, userId: firm.userId } }));
    expect((await books(acc)).body.code).toBe('OUTSIDE_ACCESS_ENDED');
  }, 90_000);

  it('every change is in the client’s Company trail in words', async () => {
    const [client, firm] = await Promise.all([company('client'), company('firm')]);
    await invite(client, firm);
    const id = (await engagementOf(client, firm))!.id;
    await admin(client).patch(id, { apps: ['accounting', 'payroll'], expiresAt: new Date(Date.now() + 10 * 864e5).toISOString() }).expect(200);
    await admin(client).post(id, 'suspend').expect(200);
    await new Promise((r) => setTimeout(r, 200));
    const trail = JSON.stringify((await request(app).get(`/api/orgs/${client.orgId}/audit?app=company&limit=50`).set(at(client)).expect(200)).body);
    expect(trail).toContain('Changed what an outside person may use, or until when');
    expect(trail).toContain('Paused an outside person’s access');
  }, 90_000);
});

describe('who may change it', () => {
  it('never the person it covers, even an administrator there', async () => {
    const [client, firm] = await Promise.all([company('client'), company('firm')]);
    await invite(client, firm, { apps: ['accounting'] });
    const acc = await asAccountant(client, firm);
    const id = (await engagementOf(client, firm))!.id;
    const own = await request(app).patch(`/api/orgs/${client.orgId}/outside-access/${id}`).set(at(acc)).send({ apps: ['accounting', 'payroll'] });
    expect(own.status).toBe(403);
    expect(own.body.code).toBe('own_access');
    expect((await request(app).post(`/api/orgs/${client.orgId}/outside-access/${id}/resume`).set(at(acc))).status).toBe(403);
  }, 90_000);

  it('another company sees none of it', async () => {
    const [client, firm, other] = await Promise.all([company('client'), company('firm'), company('other')]);
    await invite(client, firm);
    const id = (await engagementOf(client, firm))!.id;
    expect((await admin(other).list().expect(200)).body.outsideAccess).toEqual([]);
    expect((await admin(other).post(id, 'revoke')).status).toBe(404);
  }, 120_000);
});

describe('at deploy', () => {
  it('everyone already let in from another account keeps their access, carried over', async () => {
    const [client, firm] = await Promise.all([company('client'), company('firm')]);
    await invite(client, firm);
    const sql = fs.readFileSync(path.resolve('prisma/platform/migrations/20261024140000_outside_access/migration.sql'), 'utf8');
    const backfill = sql.slice(sql.indexOf('INSERT INTO "OutsideAccess"'), sql.indexOf('RESET clor.bypass;')).trim().replace(/;$/, '');
    const ROLLBACK = new Error('rollback');
    let after: any = null;
    await outsideTenant('test: the backfill on a database that had memberships only', () =>
      platformPrisma
        .$transaction(async (tx) => {
          await tx.$executeRawUnsafe(`SELECT set_config('clor.bypass', 'on', true)`);
          await tx.$executeRawUnsafe(`DELETE FROM "OutsideAccess" WHERE "orgId" = $1`, client.orgId);
          await tx.$executeRawUnsafe(backfill);
          after = await tx.outsideAccess.findUnique({ where: { orgId_userId: { orgId: client.orgId, userId: firm.userId } } });
          throw ROLLBACK;
        })
        .catch((e) => {
          if (e !== ROLLBACK) throw e;
        })
    );
    expect(after).toMatchObject({ status: 'ACTIVE', apps: null, expiresAt: null, approvedByUserId: null, homeAccountId: firm.accountId });
  }, 90_000);

  it('the table is under forced row-level security', async () => {
    const rows = await outsideTenant('test', () =>
      platformPrisma.$queryRawUnsafe<Array<{ relforcerowsecurity: boolean }>>(`SELECT relforcerowsecurity FROM pg_class WHERE relname = 'OutsideAccess' AND relkind = 'r'`)
    );
    expect(rows[0]?.relforcerowsecurity).toBe(true);
  });
});

describe('reviewing accountant access in Admin Centre', () => {
  it('requires an active verified external sign-in, preserves branch scope and cannot reopen an ended grant by replay', async () => {
    const [client, firm] = await Promise.all([company('client'), company('firm')]);
    const body = { email: firm.email, branchId: client.branchId, apps: ['accounting'], expiresAt: new Date(Date.now() + 86400000).toISOString() };
    const add = (extra = {}) => request(app).post('/api/orgs/' + client.orgId + '/outside-access').set(at(client)).send({ ...body, ...extra });
    const unknown = 'unknown-' + rnd() + '@example.com';
    for (const email of [unknown, client.email, firm.email]) expect((await add({ email }).expect(409)).body.code).toBe('OUTSIDE_EMAIL');
    await outsideTenant('test', async () => {
      expect(await platformPrisma.user.count({ where: { email: unknown } })).toBe(0);
      await platformPrisma.user.update({ where: { id: firm.userId }, data: { emailVerifiedAt: new Date() } });
    });
    await add({ branchId: firm.branchId }).expect(409);
    await add({ apps: [] }).expect(400);
    await add({ expiresAt: '2020-01-01T00:00:00.000Z' }).expect(400);
    expect(await engagementOf(client, firm)).toBeNull();
    const { id } = (await add().expect(201)).body;
    expect((await admin(client).list()).body.outsideAccess[0].hasRole).toBe(false);
    const access = async () => (await request(app).get('/api/orgs/' + client.orgId + '/users/' + firm.userId + '/access').set(at(client)).expect(200)).body;
    expect(await access()).toMatchObject({ branchIds: [client.branchId], roles: [], isAdmin: false });
    const acc = await asAccountant(client, firm);
    await books(acc).expect(403);
    await payroll(acc).expect(403);
    const roles = (await request(app).get('/api/orgs/' + client.orgId + '/roles').set(at(client)).expect(200)).body.roles;
    const viewer = roles.find((r: { name: string }) => r.name === 'Viewer');
    await request(app).put('/api/orgs/' + client.orgId + '/users/' + firm.userId + '/role').set(at(client)).send({ roleId: viewer.id }).expect(200);
    await books(acc).expect(200);
    expect((await payroll(acc).expect(403)).body.code).toBe('APP_NOT_IN_ENGAGEMENT');
    expect((await admin(client).list()).body.outsideAccess[0].hasRole).toBe(true);
    await admin(client).post(id, 'revoke').expect(200);
    await add().expect(409);
    const previous = { id, reviewedAt: (await engagementOf(client, firm))!.updatedAt.toISOString(), version: (await access()).version };
    await add({ previous: { ...previous, version: 'outdated' } }).expect(409);
    await books(acc).expect(403);
    await add({ previous }).expect(201);
    await add({ previous }).expect(409);
    await books(acc).expect(200);
    await outsideTenant('test', async () => {
      expect(await platformPrisma.auditLog.count({ where: { entityId: id, action: 'OUTSIDE_ACCESS_GRANTED' } })).toBe(2);
    });
  }, 90000);

  it('allows a removed member to return only after an explicit new review with no retained roles', async () => {
    const [client, firm] = await Promise.all([company('client'), company('firm')]);
    await invite(client, firm);
    await request(app).delete('/api/orgs/' + client.orgId + '/users/' + firm.userId).set(at(client)).expect(200);
    const [row] = (await admin(client).list().expect(200)).body.outsideAccess;
    expect(row).toMatchObject({ member: false, status: 'REVOKED', branches: [] });
    await request(app).post('/api/orgs/' + client.orgId + '/outside-access').set(at(client)).send({
      email: firm.email, branchId: client.branchId, apps: ['accounting'], expiresAt: new Date(Date.now() + 86400000).toISOString(),
      previous: { id: row.id, reviewedAt: row.updatedAt, version: 'removed' },
    }).expect(201);
    await books(await asAccountant(client, firm)).expect(403);
  }, 90000);

  it('rejects an old review, leaves an unchanged end time alone, and requires a new date before resuming', async () => {
    const [client, firm] = await Promise.all([company('client'), company('firm')]);
    const expiresAt = new Date(Date.now() + 86400000).toISOString();
    await invite(client, firm, { apps: ['accounting'], expiresAt });
    const current = async () => (await admin(client).list().expect(200)).body.outsideAccess[0];
    const { id, updatedAt: reviewedAt } = await current();
    expect(reviewedAt).toBeTruthy();
    await admin(client).patch(id, { apps: ['people'], reviewedAt }).expect(200);
    expect((await current()).expiresAt).toBe(expiresAt);
    expect((await admin(client).patch(id, { apps: null, reviewedAt }).expect(409)).body.code).toBe('ACCESS_CHANGED');
    await admin(client).post(id, 'revoke', { reviewedAt }).expect(409);
    await admin(client).post(id, 'suspend', { reviewedAt: (await current()).updatedAt }).expect(200);
    await outsideTenant('test', () => platformPrisma.outsideAccess.update({ where: { id }, data: { expiresAt: new Date(0) } }));
    expect((await admin(client).post(id, 'resume').expect(409)).body.code).toBe('ACCESS_EXPIRED');
    await admin(client).patch(id, { expiresAt: null }).expect(400);
    await admin(client).patch(id, { expiresAt }).expect(200);
    expect((await current()).effective).toBe('SUSPENDED');
    await admin(client).post(id, 'resume', { reviewedAt: (await current()).updatedAt }).expect(200);
    expect(await current()).toMatchObject({ effective: 'ACTIVE', apps: ['people'], expiresAt });
  }, 90000);
});

describe('what a grant leaves out stays shut, however it is reached', () => {
  const approvals = (who: { token: string; orgId: string; branchId: string }) => request(app).get(`/api/orgs/${who.orgId}/approvals`).set(at(who));

  it('a payroll-only accountant reaches no Books approvals, reports, company copy or access changes', async () => {
    const [client, firm] = await Promise.all([company('client'), company('firm')]);
    await invite(client, firm, { apps: ['payroll'] });
    const acc = await asAccountant(client, firm);
    await payroll(acc).expect(200);
    for (const r of [
      await request(app).get('/api/orgs/' + client.orgId + '/ledger/trial-balance').set(at(acc)),
      await approvals(acc),
      await request(app).post(`/api/orgs/${acc.orgId}/approvals/none/decide`).set(at(acc)).send({ approve: true }),
      await request(app).post(`/api/orgs/${acc.orgId}/approvals/none/retry-post`).set(at(acc)).send({}),
      await request(app).get(`/api/orgs/${acc.orgId}/approvals/none/history`).set(at(acc)),
    ]) {
      expect(r.status).toBe(403);
      expect(r.body.code).toBe('APP_NOT_IN_ENGAGEMENT');
    }
    const add = await request(app).post('/api/users').set(at(acc)).send({ email: `new.${rnd()}@example.com`, fullName: 'New login', password: 'Passw0rd!23' });
    expect(add.status).toBe(403);
    expect(add.body.code).toBe('own_access');
    /* The company's own people are not held to any of it. */
    await approvals(client).expect(200);
  }, 90_000);

  it('an accountant let into Books still sees Books approvals', async () => {
    const [client, firm] = await Promise.all([company('client'), company('firm')]);
    await invite(client, firm, { apps: ['accounting'] });
    await approvals(await asAccountant(client, firm)).expect(200);
  }, 90_000);

  it('somebody from outside cannot let in anybody else from outside', async () => {
    const [client, firm, third] = await Promise.all([company('client'), company('firm'), company('third')]);
    await invite(client, firm);
    const acc = await asAccountant(client, firm);
    const r = await invite({ ...client, token: acc.token }, third);
    expect(r.status).toBe(403);
    expect(r.body.code).toBe('own_access');
    expect(await engagementOf(client, third)).toBeNull();
  }, 90_000);

  it('only an administrator brings back somebody who still holds roles', async () => {
    const [client, firm] = await Promise.all([company('client'), company('firm')]);
    await invite(client, firm);
    const id = (await engagementOf(client, firm))!.id;
    await admin(client).post(id, 'revoke').expect(200);
    /* A member of staff who may add users, and is not an administrator. */
    const email = `clerk.${rnd()}@example.com`;
    const made = await request(app).post('/api/users').set(at(client)).send({ email, fullName: 'Clerk', password: 'Passw0rd!23' }).expect(201);
    await outsideTenant('test: a role that may add users', async () => {
      await platformPrisma.user.update({ where: { id: made.body.user.id }, data: { emailVerifiedAt: new Date() } });
      const perms = await platformPrisma.permission.findMany({ where: { module: 'SETTINGS', subModule: 'Users' }, select: { id: true } });
      const role = await platformPrisma.role.create({ data: { accountId: client.accountId, orgId: client.orgId, name: `Adds users ${rnd()}`, roleType: 'CUSTOM', createdByUserId: client.userId } as any });
      await platformPrisma.rolePermission.createMany({ data: perms.map((p) => ({ accountId: client.accountId, orgId: client.orgId, roleId: role.id, permissionId: p.id, allowed: true })) as any });
      await platformPrisma.userRoleAssignment.create({ data: { accountId: client.accountId, orgId: client.orgId, branchId: null, userId: made.body.user.id, roleId: role.id, createdByUserId: client.userId } });
    });
    const clerk = { ...client, token: await login(email) };
    const r = await request(app).post('/api/users').set(at(clerk)).send({ email: firm.email, fullName: 'Again', password: 'Irrelevant!23' });
    expect(r.status).toBe(403);
    expect(r.body.code).toBe('admin_only');
    expect((await engagementOf(client, firm))!.status).toBe('REVOKED');
  }, 90_000);

  it('suspended at their own firm: no client opens, and none is listed', async () => {
    const [client, firm] = await Promise.all([company('client'), company('firm')]);
    await invite(client, firm);
    const acc = await asAccountant(client, firm);
    await books(acc).expect(200);
    const set = (status: string) => outsideTenant('test: the firm suspends them', () =>
      platformPrisma.accountMembership.update({ where: { accountId_userId: { accountId: firm.accountId, userId: firm.userId } }, data: { status } as any }));
    await set('SUSPENDED');
    const r = await books(acc);
    expect(r.status).toBe(403);
    expect(r.body.code).toBe('OUTSIDE_ACCESS_HOME_SUSPENDED');
    expect(await meOrgs(acc.token)).not.toContain(client.orgId);
    await set('ACTIVE');
    await books(acc).expect(200);
  }, 90_000);

  it('notices stop with the engagement, and keep to its apps', async () => {
    const { sendNotice, usersHoldingRoles } = await import('../services/notifications.js');
    const { runInTenant } = await import('../utils/tenantScope.js');
    const [client, firm] = await Promise.all([company('client'), company('firm')]);
    await invite(client, firm, { apps: ['accounting'] });
    const role = await outsideTenant('test', () => platformPrisma.userRoleAssignment.findFirst({ where: { orgId: client.orgId, userId: firm.userId }, select: { roleId: true } }));
    const tell = (kind: string) => runInTenant(client.orgId, () => sendNotice(client.accountId, client.orgId, [client.userId, firm.userId], { kind, title: 'Something' } as any));
    const holders = () => runInTenant(client.orgId, () => usersHoldingRoles(client.accountId, client.orgId, [role!.roleId]));
    expect(await tell('approval.requested')).toBe(2);
    expect(await tell('payroll.run')).toBe(1);
    expect(await holders()).toContain(firm.userId);
    await admin(client).post((await engagementOf(client, firm))!.id, 'revoke').expect(200);
    expect(await tell('approval.requested')).toBe(1);
    expect(await holders()).not.toContain(firm.userId);
  }, 90_000);
});

it('keeps each CA client’s statements, role and consent separate in one session', async () => {
  const firm = await company('ca');
  const [trader, reviewer] = await Promise.all([company('trader'), company('review')]);
  await outsideTenant('test: verified CA', () => platformPrisma.user.update({where: {id: firm.userId}, data: {emailVerifiedAt: new Date()}}));
  const path = (client: Ctx) => '/api/orgs/' + client.orgId;
  const grant = async (client: Ctx, name: string) => {
    const res = await request(app).post(path(client) + '/outside-access').set(at(client))
      .send({email: firm.email, branchId: client.branchId, apps: ['accounting'], expiresAt: new Date(Date.now() + 86400000).toISOString()}).expect(201);
    const roles = (await request(app).get(path(client) + '/roles').set(at(client)).expect(200)).body.roles;
    const role = roles.find((r: {name: string}) => r.name === name);
    expect(role).toBeDefined();
    await request(app).post(path(client) + '/users/' + firm.userId + '/roles').set(at(client))
      .send({roleId: role.id, branchId: client.branchId}).expect(201);
    return res.body.id;
  };
  const other = await request(app).post(path(trader) + '/branches').set(at(trader)).send({
    branchCode: 'WEST', branchName: 'West', branchType: 'SERVICE', addressLine1: 'QA Street',
    city: 'Mysuru', state: 'Karnataka', country: 'India', gstRegistrationType: 'UNREGISTERED',
  }).expect(201);
  const west = {...trader, branchId: other.body.branch.id};
  const postSale = (client: Ctx, subtotal: number, token = client.token) =>
    request(app).post(path(client) + '/invoices').set(at({...client,token})).send({
      date:'2026-08-16', number: 'CA-' + rnd(), customerName: 'Client sample', status:'Unpaid',
      subtotal, cgstTotal: subtotal * 9/100, sgstTotal: subtotal * 9/100, gstTotal: subtotal * 18/100,
      igstTotal: 0, total: subtotal * 118/100, items:[{description:'Work', quantity:1, rate:subtotal, gstRate:18}],
    });
  await postSale(trader, 1000).expect(201);
  await postSale(west, 2000).expect(201);
  await postSale(reviewer, 4000).expect(201);
  const traderId = await grant(trader,'Accountant');
  const reviewId = await grant(reviewer,'Reports Only');
  const token = await login(firm.email);
  const read = (client: Ctx, url: string, user = token) =>
    request(app).get(path(client) + '/' + url).set(at({...client,token:user}));
  const trial = 'ledger/trial-balance?allBranches=true';
  expect((await meOrgs(token)).sort()).toEqual([firm.orgId,trader.orgId,reviewer.orgId].sort());
  expect((await read(trader,trial,trader.token).expect(200)).body.totals.debit).toBe(3540);
  expect((await read(trader,trial).expect(200)).body.totals.debit).toBe(1180);
  await read(west,trial).expect(403);
  await read(trader,'export?scope=data').expect(403);
  await read(trader,'payroll/components').expect(403);
  await read(reviewer,'invoices').expect(403);
  await read(reviewer,'ledger/accounts').expect(403);
  await postSale(reviewer,6000,token).expect(403);
  for (const [report,field,total] of [['trial-balance','debit',4720],['profit-loss','netProfit',4000],['balance-sheet','assets',4720]] as const) {
    const result = await read(reviewer,'ledger/'+report+'?allBranches=true');
    expect.soft([result.status,result.body.totals?.[field]],report).toEqual([200,total]);
  }
  await admin(trader).post(traderId,'suspend',{reason:'Period complete'}).expect(200);
  await read(trader,trial).expect(403);
  expect(await meOrgs(token)).not.toContain(trader.orgId);
  expect(await meOrgs(token)).toContain(reviewer.orgId);
  expect((await read(reviewer, trial).expect(200)).body.totals.debit).toBe(4720);
  await admin(trader).post(traderId, 'resume').expect(200);
  await admin(reviewer).post(reviewId,'revoke',{reason:'Review complete'}).expect(200);
  await read(reviewer,trial).expect(403);
  expect(await meOrgs(token)).not.toContain(reviewer.orgId);
  // Default accountants may prepare the invoice, but cannot set its issue status on creation.
  const draft = (await postSale(trader, 500, token).expect(201)).body;
  expect(draft.invoice.status).toBe('Draft');
  expect(draft.strippedFields).toContain('status');
  expect((await read(trader, trial).expect(200)).body.totals.debit).toBe(1180);
  await request(app).patch(path(trader) + '/invoices/' + draft.invoice.id + '/status')
    .set(at(trader)).send({ status: 'Unpaid' }).expect(200);
  expect((await read(trader,trial).expect(200)).body.totals.debit).toBe(1770);
  expect((await read(reviewer,trial,reviewer.token).expect(200)).body.totals.debit).toBe(4720);
}, 90000);

it('a single financial statement permission opens only that statement', async () => {
  const [client, firm] = await Promise.all([company('reader'), company('cabooks')]);
  await outsideTenant('test: verified firm', () => platformPrisma.user.update({
    where: { id: firm.userId }, data: { emailVerifiedAt: new Date() },
  }));
  const base = '/api/orgs/' + client.orgId;
  await request(app).post(base + '/outside-access').set(at(client)).send({
    email: firm.email, branchId: client.branchId, apps: ['accounting'],
    expiresAt: new Date(Date.now() + 86400000).toISOString(),
  }).expect(201);
  const role = await request(app).post(base + '/roles').set(at(client))
    .send({ name: 'Statement reader', roleType: 'CUSTOM', permissions: [] }).expect(201);
  const roleId = role.body.role.id;
  await request(app).put(base + '/roles/' + roleId + '/permissions').set(at(client))
    .send({ permissions: ['REPORTS::Balance Sheet::VIEW'] }).expect(200);
  await request(app).post(base + '/users/' + firm.userId + '/roles').set(at(client))
    .send({ roleId, branchId: client.branchId }).expect(201);
  const acc = await asAccountant(client, firm);
  const read = (name: string) => request(app).get(base + '/ledger/' + name).set(at(acc));
  await read('balance-sheet').expect(200);
  for (const other of ['trial-balance', 'profit-loss', 'accounts', 'entries', 'verify-chain']) {
    await read(other).expect(403);
  }
}, 90000);

it('limits the CA workspace to firm administrators and currently shared grants', async () => {
  const firm = await company('firmscope', 'CA_FIRM');
  const client = await company('ordinary');
  const read = (ctx: Ctx) => request(app).get('/api/account/ca-workspace')
    .set(at(ctx));
  await read(client).expect(403);
  const ordinary = await request(app).get('/api/auth/me').set(at(client)).expect(200);
  expect(ordinary.body.accounts[0].isCaFirm).toBeFalsy();
  await read(firm).expect(200, { clients: [] });
  const email = 'ca.staff.' + rnd() + '@example.com';
  const made = await request(app).post('/api/users').set(at(firm)).send({
    email, fullName: 'Firm colleague', password: 'Passw0rd!23', orgIds: [firm.orgId],
    branchIdsByOrg: { [firm.orgId]: [firm.branchId] },
  }).expect(201);
  const staff = { ...firm, email, userId: made.body.user.id, token: await login(email) };
  await read(staff).expect(403);
  expect((await invite(client, staff, { apps: ['accounting'] })).status).toBe(201);
  await read(firm).expect(200, { clients: [] });
  expect((await invite(client, firm, { apps: ['accounting'] })).status).toBe(201);
  const data = await read(firm).expect(200);
  expect(data.body.clients).toEqual([{ orgId: client.orgId, team: ['Firm colleague'], expiresAt: null }]);
  await read({ ...client, token: await login(firm.email) }).expect(403);
  await admin(client).post((await engagementOf(client, staff))!.id, 'suspend').expect(200);
  expect((await read(firm).expect(200)).body.clients[0].team).toEqual([]);
  await admin(client).post((await engagementOf(client, firm))!.id, 'revoke').expect(200);
  await read(firm).expect(200, { clients: [] });
}, 90000);
