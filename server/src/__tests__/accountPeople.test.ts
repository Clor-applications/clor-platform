import { describe, it, expect, afterAll } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';

/*
 * One list of people (docs/admin-center/people-merge-plan-2026-11-30.md, S1 and S4).
 *
 * The risk of joining the account's members and a company's users into one
 * list is that somebody sees more than the two lists showed them. So each kind
 * of caller is named here: Owner, account Administrator, a company
 * administrator who is not one in the account, a plain member, another
 * account, a single sign-on session; and each kind of row: own, outside,
 * suspended, left, in no company.
 */
const { buildApp } = await import('../app.js');
const { platformPrisma } = await import('../utils/platformPrisma.js');
const { outsideTenant } = await import('../utils/tenantScope.js');
const { createSession, signAccessToken } = await import('../services/auth.js');

const app = buildApp().listen(0, '127.0.0.1');
afterAll(() => new Promise((done) => app.close(done)));
const rnd = () => Math.random().toString(36).slice(2, 8);
const PASSWORD = 'Passw0rd!23';

type Ctx = { token: string; orgId: string; branchId: string; accountId: string; userId: string; email: string };
const at = (c: { token: string; orgId: string; branchId: string }) => ({ Authorization: `Bearer ${c.token}`, 'x-org-id': c.orgId, 'x-branch-id': c.branchId });

async function owner(label: string): Promise<Ctx> {
  const email = `ppl.${label}.${Date.now()}.${rnd()}@example.com`;
  const signup = await request(app).post('/api/auth/signup').send({ email, password: PASSWORD, name: `${label} owner` }).expect(200);
  const setup = await request(app).post('/api/auth/setup-company').set('Authorization', `Bearer ${signup.body.token}`).send({ companyName: `PPL ${label} ${Date.now()}-${rnd()}`, state: 'Karnataka' }).expect(200);
  const claims = jwt.decode(signup.body.token) as any;
  return { token: signup.body.token, orgId: setup.body.company.orgId, branchId: setup.body.branch.id, accountId: claims.accountId, userId: claims.userId, email };
}

/** A second company in the owner's account; the owner's context for it. */
async function secondCompany(o: Ctx): Promise<Ctx> {
  const setup = await request(app).post('/api/auth/setup-company').set('Authorization', `Bearer ${o.token}`).send({ companyName: `PPL second ${Date.now()}-${rnd()}`, state: 'Karnataka' }).expect(200);
  return { ...o, orgId: setup.body.company.orgId, branchId: setup.body.branch.id };
}

/** A person added to the owner's company, holding a role with exactly these permissions (none when empty). */
async function person(o: Ctx, label: string, permissions: string[] = []): Promise<Ctx & { roleId: string | null; roleName: string | null }> {
  const email = `ppl.${label}.${Date.now()}.${rnd()}@example.com`;
  const r = await request(app).post('/api/users').set(at(o)).send({ email, fullName: label, password: PASSWORD, orgIds: [o.orgId], branchIdsByOrg: { [o.orgId]: [o.branchId] } }).expect(201);
  let roleId: string | null = null;
  let roleName: string | null = null;
  if (permissions.length) {
    roleName = `${label} ${rnd()}`;
    const role = await request(app).post(`/api/orgs/${o.orgId}/roles`).set(at(o)).send({ name: roleName, roleType: 'CUSTOM', permissions }).expect(201);
    roleId = role.body.role.id;
    await request(app).post(`/api/orgs/${o.orgId}/users/${r.body.user.id}/roles`).set(at(o)).send({ roleId, branchId: null }).expect(201);
  }
  const token = (await request(app).post('/api/auth/login').send({ email, password: PASSWORD }).expect(200)).body.token;
  return { token, orgId: o.orgId, branchId: o.branchId, accountId: o.accountId, userId: r.body.user.id, email, roleId, roleName };
}

const list = async (c: Ctx) => (await request(app).get('/api/account/people').set(at(c)).expect(200)).body;
const rowOf = (body: any, userId: string) => body.people.find((p: any) => p.userId === userId);

describe('one list of people', () => {
  it('shows the Owner everyone in every company, each person once, with account role and sign-in facts', async () => {
    const o = await owner('wide');
    const second = await secondCompany(o);
    const a = await person(o, 'first-only', ['SETTINGS::Users::VIEW']);
    const b = await person(second, 'second-only');

    const body = await list(o);
    expect(body.reach).toBe('account');
    expect(body.companies.map((c: any) => c.orgId).sort()).toEqual([o.orgId, second.orgId].sort());
    /* One row per person, however many companies they are in. */
    const ids = body.people.map((p: any) => p.userId);
    expect(new Set(ids).size).toBe(ids.length);

    const me = rowOf(body, o.userId);
    expect(me).toMatchObject({ home: 'own', accountRole: 'OWNER', status: 'ACTIVE', left: null });
    expect(me.companies.map((c: any) => c.orgId).sort()).toEqual([o.orgId, second.orgId].sort());
    expect(me.companies.every((c: any) => c.isAdmin)).toBe(true);
    expect(me).toHaveProperty('authenticator');
    expect(me).toHaveProperty('lastSignInAt');

    const first = rowOf(body, a.userId);
    expect(first).toMatchObject({ home: 'own', accountRole: 'MEMBER', status: 'ACTIVE', name: 'first-only', email: a.email });
    expect(first.code).toBeTruthy();
    expect(first.companies).toHaveLength(1);
    expect(first.companies[0]).toMatchObject({ orgId: o.orgId, isAdmin: false });
    expect(first.companies[0].roles).toEqual([{ id: a.roleId, name: a.roleName, branchId: null }]);
    expect(first.companies[0].branches.map((x: any) => x.id)).toEqual([o.branchId]);
    expect(first.companies[0]).not.toHaveProperty('outsideAccess');

    expect(rowOf(body, b.userId).companies.map((c: any) => c.orgId)).toEqual([second.orgId]);
  });

  it('shows an account Administrator the same reach as the Owner', async () => {
    const o = await owner('admin');
    const second = await secondCompany(o);
    const adm = await person(o, 'account-admin');
    const other = await person(second, 'elsewhere');
    await outsideTenant('test', () => platformPrisma.accountMembership.update({ where: { accountId_userId: { accountId: o.accountId, userId: adm.userId } }, data: { role: 'ADMIN' } }));

    const body = await list(adm);
    expect(body.reach).toBe('account');
    expect(rowOf(body, other.userId)).toMatchObject({ accountRole: 'MEMBER' });
    expect(rowOf(body, adm.userId)).toMatchObject({ accountRole: 'ADMIN' });
  });

  it('shows a company administrator only their company’s people, without account role or sign-in facts', async () => {
    const o = await owner('company');
    const second = await secondCompany(o);
    const viewer = await person(o, 'users-viewer', ['SETTINGS::Users::VIEW']);
    const colleague = await person(o, 'colleague');
    const elsewhere = await person(second, 'elsewhere');

    const body = await list(viewer);
    expect(body.reach).toBe('company');
    expect(body.companies).toEqual([expect.objectContaining({ orgId: o.orgId })]);
    expect(rowOf(body, elsewhere.userId)).toBeUndefined();

    const row = rowOf(body, colleague.userId);
    expect(row).toMatchObject({ home: 'own', status: 'ACTIVE', name: 'colleague' });
    for (const p of body.people) {
      expect(p).not.toHaveProperty('accountRole');
      expect(p).not.toHaveProperty('authenticator');
      expect(p).not.toHaveProperty('lastSignInAt');
      expect(p.companies.every((c: any) => c.orgId === o.orgId)).toBe(true);
    }
    /* The Owner is in both companies; only this one is told. */
    expect(rowOf(body, o.userId).companies).toHaveLength(1);
  });

  it('refuses a plain member, and anyone without a sign-in', async () => {
    const o = await owner('plain');
    const plain = await person(o, 'plain', ['SALES::Invoices::VIEW']);
    const refused = await request(app).get('/api/account/people').set(at(plain)).expect(403);
    expect(refused.body.people).toBeUndefined();
    await request(app).get('/api/account/people').expect(401);
  });

  it('shows another account nothing', async () => {
    const x = await owner('x');
    const y = await owner('y');
    const yp = await person(y, 'y-person');
    const body = await list(x);
    expect(body.people.map((p: any) => p.userId)).not.toContain(yp.userId);
    expect(body.people.map((p: any) => p.userId)).not.toContain(y.userId);
    /* Asking for the other account's company with one's own sign-in is refused before the list is read. */
    const crossed = await request(app).get('/api/account/people').set({ ...at(x), 'x-org-id': y.orgId, 'x-branch-id': y.branchId });
    expect(crossed.status).toBeGreaterThanOrEqual(400);
  });

  it('shows the latest directory update only to an administrator of that account', async () => {
    const o = await owner('directory');
    const viewer = await person(o, 'viewer', ['SETTINGS::Users::VIEW']);
    const at = new Date('2026-10-16T07:15:00.000Z');
    await outsideTenant('test directory history', () => platformPrisma.authEvent.createMany({ data: [
      { accountId: o.accountId, userId: viewer.userId, eventType: 'USER_UPDATED', detail: 'SCIM directory sync: fullName', createdAt: at },
      { accountId: o.accountId, userId: viewer.userId, eventType: 'USER_UPDATED', detail: 'Manual change', createdAt: new Date(at.getTime() + 1000) },
    ] }));
    expect(rowOf(await list(o), viewer.userId).directoryActivityAt).toBe(at.toISOString());
    expect(rowOf(await list(viewer), viewer.userId)).not.toHaveProperty('directoryActivityAt');
  });

  it('lists a person from another account, tagged outside, with nothing of their own account', async () => {
    const o = await owner('host');
    const guestHome = await owner('guest');
    /* An existing login from elsewhere, its email confirmed, added to this company: it keeps its own account. */
    await outsideTenant('test', () => platformPrisma.user.update({ where: { id: guestHome.userId }, data: { emailVerifiedAt: new Date() } }));
    await request(app).post('/api/users').set(at(o)).send({ email: guestHome.email, fullName: 'Ignored', password: PASSWORD, orgIds: [o.orgId], branchIdsByOrg: { [o.orgId]: [o.branchId] } }).expect(201);

    const wide = rowOf(await list(o), guestHome.userId);
    expect(wide).toMatchObject({ home: 'outside', accountRole: null, status: 'ACTIVE', left: null, authenticator: null, lastSignInAt: null });
    expect(wide.companies).toEqual([expect.objectContaining({ orgId: o.orgId, outsideAccess: 'ACTIVE' })]);
    /* Their own company is not this account's to show. */
    expect(wide.companies.map((c: any) => c.orgId)).not.toContain(guestHome.orgId);

    /* A company administrator sees them too, as the company's users list always did. */
    const viewer = await person(o, 'viewer', ['SETTINGS::Users::VIEW']);
    expect(rowOf(await list(viewer), guestHome.userId)).toMatchObject({ home: 'outside', status: 'ACTIVE' });

    /* Paused by the company: listed, and no longer active. */
    await outsideTenant('test', () => platformPrisma.outsideAccess.update({ where: { orgId_userId: { orgId: o.orgId, userId: guestHome.userId } }, data: { status: 'SUSPENDED' } }));
    const paused = rowOf(await list(o), guestHome.userId);
    expect(paused.status).toBe('SUSPENDED');
    expect(paused.companies[0].outsideAccess).toBe('SUSPENDED');
    expect(paused.companies[0].apps).toEqual([]);
    const expired = new Date(Date.now() - 60_000);
    await outsideTenant('test expired engagement', () => platformPrisma.outsideAccess.update({
      where: { orgId_userId: { orgId: o.orgId, userId: guestHome.userId } }, data: { status: 'ACTIVE', expiresAt: expired },
    }));
    expect(rowOf(await list(o), guestHome.userId).companies[0]).toMatchObject({ outsideAccess: 'ENDED', outsideExpiresAt: expired.toISOString(), apps: [] });
  });

  it('says suspended and left in the same words for both reaches', async () => {
    const o = await owner('status');
    const viewer = await person(o, 'viewer', ['SETTINGS::Users::VIEW']);
    const suspended = await person(o, 'suspended');
    const leaver = await person(o, 'leaver');
    await request(app).post(`/api/account/members/${suspended.userId}/suspend`).set(at(o)).expect(200);
    const preview = await request(app).get(`/api/orgs/${o.orgId}/users/${leaver.userId}/leaving`).set(at(o)).expect(200);
    await request(app).post(`/api/orgs/${o.orgId}/users/${leaver.userId}/leave`).set(at(o)).send({ review: preview.body.review, reason: 'RESIGNED', lastWorkingDay: '2026-10-31' }).expect(200);

    for (const body of [await list(o), await list(viewer)]) {
      expect(rowOf(body, suspended.userId)).toMatchObject({ status: 'SUSPENDED', left: null });
      const gone = rowOf(body, leaver.userId);
      expect(gone.status).toBe('LEFT');
      expect(gone.left).toMatchObject({ reason: 'RESIGNED', lastWorkingDay: '2026-10-31' });
      expect(rowOf(body, viewer.userId).status).toBe('ACTIVE');
    }
  });

  it('keeps an account member who is in no company on the Owner’s list', async () => {
    const o = await owner('nowhere');
    const p = await person(o, 'removed');
    await request(app).delete(`/api/account/members/${p.userId}/companies/${o.orgId}`).set(at(o)).expect(200);
    const row = rowOf(await list(o), p.userId);
    expect(row).toMatchObject({ home: 'own', accountRole: 'MEMBER', companies: [] });
  });

  it('holds a single sign-on session to its one company, even for the Owner', async () => {
    const o = await owner('sso');
    const second = await secondCompany(o);
    const elsewhere = await person(second, 'elsewhere');
    const session = await createSession({ accountId: o.accountId, userId: o.userId, ssoOrgId: o.orgId });
    const sso = { ...o, token: signAccessToken({ userId: o.userId, accountId: o.accountId, sid: session.session.id, so: o.orgId }) };

    const body = await list(sso);
    expect(body.reach).toBe('company');
    expect(body.companies.map((c: any) => c.orgId)).toEqual([o.orgId]);
    expect(rowOf(body, elsewhere.userId)).toBeUndefined();
    expect(rowOf(body, o.userId)).not.toHaveProperty('accountRole');
    /* The other company is closed to this session altogether. */
    await request(app).get('/api/account/people').set(at({ ...sso, orgId: second.orgId, branchId: second.branchId })).expect(403);
  });
});

it('keeps sign-in availability distinct from membership and roles during setup', async () => {
  const o = await owner('setup');
  const member = await person(o, 'sales', ['SALES::Invoices::VIEW']);
  const path = `/api/orgs/${o.orgId}/users/${member.userId}`;
  const directoryEntry = async () => {
    const { body } = await request(app).get('/api/account/members/directory').set(at(o)).expect(200);
    return body.members.find((row: { userId: string }) => row.userId === member.userId);
  };
  const active = await directoryEntry();
  expect(active).toMatchObject({ status: 'ACTIVE', canSignIn: true, companies: [{ orgId: o.orgId, apps: ['accounting'] }] });
  await request(app).patch(path).set(at(o)).send({ isActive: false }).expect(200);
  expect(await directoryEntry()).toMatchObject({ status: 'ACTIVE', canSignIn: false, companies: active.companies });
  expect(rowOf(await list(o), member.userId).status).toBe('SUSPENDED');
  await request(app).patch(path).set(at(o)).send({ isActive: true }).expect(200);
  expect(await directoryEntry()).toMatchObject({ status: 'ACTIVE', canSignIn: true, companies: active.companies });
});
