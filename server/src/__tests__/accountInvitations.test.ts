import { describe, it, expect, afterAll, vi } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';

/*
 * Workspace W-3: an invitation instead of an administrator typing a password
 * for somebody else. Single-use, hashed, expiring, revocable; never an owner;
 * nobody grants more than they hold; accepting twice makes one membership.
 */

/* The link leaves only in the email, and the outbox forgets the token once sent: the test reads it on the way out. */
const sent: Array<{ to: string; url: string }> = [];
vi.mock('../services/mailer.js', async (importOriginal) => {
  const real: any = await importOriginal();
  return {
    ...real,
    sendTemplate: async (opts: any) => {
      if (opts.templateKey === 'account.invited') sent.push({ to: opts.to, url: String(opts.data?.inviteUrl || '') });
      return real.sendTemplate(opts);
    },
  };
});

const { buildApp } = await import('../app.js');
const { platformPrisma } = await import('../utils/platformPrisma.js');
const { outsideTenant } = await import('../utils/tenantScope.js');

const app = buildApp().listen(0, '127.0.0.1');
afterAll(() => new Promise((done) => app.close(done)));
const rnd = () => Math.random().toString(36).slice(2, 8);
const PASSWORD = 'Passw0rd!23';

type Ctx = { token: string; orgId: string; branchId: string; accountId: string; userId: string; email: string };
const at = (c: { token: string; orgId: string; branchId: string }) => ({ Authorization: `Bearer ${c.token}`, 'x-org-id': c.orgId, 'x-branch-id': c.branchId });
const mail = (label: string) => `inv.${label}.${Date.now()}.${rnd()}@example.com`;

async function owner(label: string): Promise<Ctx> {
  const email = mail(label);
  const signup = await request(app).post('/api/auth/signup').send({ email, password: PASSWORD, name: `${label} owner` }).expect(200);
  const setup = await request(app).post('/api/auth/setup-company').set('Authorization', `Bearer ${signup.body.token}`).send({ companyName: `INV ${label} ${Date.now()}-${rnd()}`, state: 'Karnataka' }).expect(200);
  const claims = jwt.decode(signup.body.token) as any;
  return { token: signup.body.token, orgId: setup.body.company.orgId, branchId: setup.body.branch.id, accountId: claims.accountId, userId: claims.userId, email };
}

const invite = (by: Ctx, body: Record<string, unknown>) => request(app).post('/api/account/invitations').set(at(by)).send(body);
const tokenFor = (email: string) => {
  const hit = [...sent].reverse().find((m) => m.to === email);
  return hit ? new URL(hit.url).searchParams.get('token') || '' : '';
};
const accept = (token: string, extra: Record<string, unknown> = {}) => request(app).post('/api/invitations/accept').send({ token, fullName: 'New Person', password: PASSWORD, ...extra });
const preview = (token: string) => request(app).post('/api/invitations/preview').send({ token });

describe('invitations', () => {
  it('invites, previews and accepts: the person chooses their own password and joins as invited', async () => {
    const o = await owner('happy');
    const email = mail('new');
    const r = await invite(o, { email, accountRole: 'MEMBER', grants: [{ orgId: o.orgId }] }).expect(201);
    expect(r.body.invitation.status).toBe('PENDING');
    expect(JSON.stringify(r.body)).not.toMatch(/tokenHash/);
    const token = tokenFor(email);
    expect(token.length).toBeGreaterThan(20);

    const p = (await preview(token).expect(200)).body;
    expect(p).toMatchObject({ email, accountRole: 'MEMBER', hasLogin: false });
    expect(p.companies).toHaveLength(1);

    await accept(token).expect(200);
    const login = await request(app).post('/api/auth/login').send({ email, password: PASSWORD }).expect(200);
    const me = (await request(app).get('/api/auth/me').set('Authorization', `Bearer ${login.body.token}`).expect(200)).body;
    expect(me.orgs.map((x: any) => x.orgId)).toContain(o.orgId);
    expect(me.accounts[0]).toMatchObject({ id: o.accountId, role: 'MEMBER' });
  });

  it('lets two different administrators review the same file but creates each branch and invitation once', async () => {
    const o = await owner('two-editors');
    const base = '/api/orgs/' + o.orgId;
    const { roles } = (await request(app).get(base + '/roles').set(at(o)).expect(200)).body;
    const adminId = roles.find((role: any) => role.roleType === 'ADMIN').id;
    const roleId = roles.find((role: any) => role.name === 'HR User').id;
    const email = mail('second-admin');
    await invite(o, { email, accountRole: 'ADMIN', grants: [{ orgId: o.orgId, roleIds: [adminId] }] }).expect(201);
    await accept(tokenFor(email)).expect(200);
    const { token } = (await request(app).post('/api/auth/login').send({ email, password: PASSWORD }).expect(200)).body;
    const userId = (jwt.decode(token) as { userId: string }).userId;
    expect(userId).not.toBe(o.userId);
    const staff = [o, { ...o, email, userId, token }];
    const recipient = mail('shared-row');
    for (const person of staff) {
      for (const route of [base + '/branches', '/api/account/invitations']) {
        const review = await request(app).post(route + '/import-review').set(at(person))
          .send({ orgId: o.orgId, purpose: 'preview', count: 1, ...(route.includes('invitations') && { emails: [recipient] }) }).expect(200);
        expect(review.body.actorUserId).toBe(person.userId);
      }
    }
    const created = await Promise.all(staff.map((person, i) => request(app).post(base + '/branches').set(at(person)).send({
      createOnly: true, reviewedBy: person.userId, branchCode: i ? 'West' : 'WEST',
      branchName: 'West', branchType: 'SERVICE', addressLine1: '11 Main Road', state: 'Karnataka',
    })));
    expect(created.map(reply => reply.status).sort()).toEqual([201, 409]);
    expect(created.find(reply => reply.status === 409)?.body.code).toBe('BRANCH_EXISTS');
    const branchId = created.find(reply => reply.status === 201)!.body.branch.id;
    const invitations = await Promise.all(staff.map(person => invite(person, {
      createOnly: true, reviewedBy: person.userId, email: recipient, accountRole: 'MEMBER',
      grants: [{ orgId: o.orgId, branchIds: [branchId], roleIds: [roleId] }],
    })));
    expect(invitations.map(reply => reply.status).sort()).toEqual([201, 409]);
    expect(invitations.find(reply => reply.status === 409)?.body.code).toBe('INVITATION_EXISTS');
    expect(sent.filter(m => m.to === recipient)).toHaveLength(1);
    const info = (await preview(tokenFor(recipient)).expect(200)).body.access;
    expect(info).toMatchObject([{ branches: ['West'], roles: ['HR User'], branchRoles: true, allBranches: false }]);
  }, 60000);

  it('protects invitation links from spreadsheet replays and rechecks every import download', async () => {
    const o = await owner('import');
    const email = mail('one-file');
    const body = { email, grants: [{ orgId: o.orgId }], createOnly: true };
    await invite(o, { ...body, reviewedBy: 'another-operator' }).expect(403);
    await invite(o, { ...body, reviewedBy: o.userId, grants: [{ orgId: 'other-company' }] }).expect(403);
    expect(sent.some(item => item.to === email)).toBe(false);
    const results = await Promise.all([invite(o, { ...body, reviewedBy: o.userId }), invite(o, body)]);
    expect(results.map(r => r.status).sort()).toEqual([201, 409]);
    const token = tokenFor(email);
    const check = (purpose: string) => request(app).post('/api/account/invitations/import-review').set(at(o))
      .send({ orgId: o.orgId, purpose, emails: [email, mail('unseen')], count: 2 });
    expect((await check('preview').expect(200)).body.existing).toEqual([email]);
    expect((await invite(o, { ...body, accountRole: 'ADMIN' }).expect(409)).body.code).toBe('INVITATION_EXISTS');
    expect(sent.filter(m => m.to === email)).toHaveLength(1);
    await preview(token).expect(200);
    await check('corrections').expect(200);
    const event = await outsideTenant('test import log', () => platformPrisma.accountAuditEvent.findFirst({ where: { accountId: o.accountId, action: 'IMPORT_DOWNLOAD_REQUESTED' } }));
    expect(event?.targetId).toBe(o.orgId);
    expect(JSON.stringify(event)).not.toContain(email);
    const id = results.find(r => r.status === 201)!.body.invitation.id;
    await request(app).post(`/api/account/invitations/${id}/revoke`).set(at(o)).send({ reviewedSendCount: 1 }).expect(200);
    await invite(o, body).expect(409);
    await outsideTenant('test revoke admin authority', () => platformPrisma.accountMembership.updateMany({ where: { accountId: o.accountId }, data: { role: 'MEMBER' } }));
    await check('results').expect(403);
  });

  it('works once: two accepts at the same moment make one person and one membership', async () => {
    const o = await owner('race');
    const email = mail('race');
    await invite(o, { email, grants: [{ orgId: o.orgId }] }).expect(201);
    const token = tokenFor(email);
    const [a, b] = await Promise.all([accept(token), accept(token)]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const n = await outsideTenant('test', () => platformPrisma.user.count({ where: { email } }));
    expect(n).toBe(1);
    await accept(token).expect(409);
  });

  it('previews and applies the People role only in the chosen workspace, even if another branch is added later', async () => {
    const o = await owner('people-branches');
    const base = `/api/orgs/${o.orgId}`;
    await request(app).put(base + '/features').set(at(o)).send({ features: { people: true } }).expect(200);
    const { body } = await request(app).post(base + '/branches').set(at(o)).send({
      branchCode: 'EAST', branchName: 'East office', branchType: 'SERVICE', addressLine1: 'East Street',
      city: 'Bengaluru', state: 'Karnataka',
    }).expect(201);
    const branchId = body.branch.id;
    const { roles } = (await request(app).get(base + '/roles').set(at(o)).expect(200)).body;
    const roleId = roles.find((role: any) => role.name === 'HR User').id;
    const adminId = roles.find((role: any) => role.roleType === 'ADMIN').id;
    const email = mail('hr');
    const grant = { orgId: o.orgId, branchIds: [branchId], roleIds: [roleId] };
    expect((await invite(o, { email, grants: [{ ...grant, roleIds: [adminId] }] }).expect(400)).body.code).toBe('ADMIN_BRANCH_SCOPE');
    await invite(o, { email, grants: [grant] }).expect(201);
    const token = tokenFor(email);
    const info = (await preview(token).expect(200)).body.access;
    expect(info).toMatchObject([{ branches: ['East office'], roles: ['HR User'], branchRoles: true, allBranches: false }]);
    for (const id of [branchId, roleId, o.orgId, o.accountId]) expect(JSON.stringify(info)).not.toContain(id);
    await accept(token).expect(200);
    const login = await request(app).post('/api/auth/login').send({ email, password: PASSWORD }).expect(200);
    const hr = { ...o, token: login.body.token, branchId };
    await request(app).get(base + '/people/employees').set(at(hr)).expect(200);
    await request(app).get(base + '/people/employees').set(at({ ...hr, branchId: o.branchId })).expect(403);
    await outsideTenant('test', async () => {
      const user = await platformPrisma.user.findFirstOrThrow({ where: { email } });
      const where = { userId: user.id, orgId: o.orgId };
      const assigned = await platformPrisma.userRoleAssignment.findMany({ where, select: { roleId: true, branchId: true } });
      expect(assigned).toEqual([{ roleId, branchId }]);
      await platformPrisma.userBranchMembership.create({ data: { ...where, accountId: o.accountId, branchId: o.branchId } });
    });
    const another = { ...hr, branchId: o.branchId };
    expect((await request(app).get('/api/account/me').set(at(hr)).expect(200)).body.apps).toContain('people');
    expect((await request(app).get('/api/account/me').set(at(another)).expect(200)).body.apps).not.toContain('people');
    await request(app).get(base + '/people/employees').set(at(another)).expect(403);
  });

  it('prevents acceptance after the inviter loses authority', async () => {
    const o = await owner('handoff');
    const email = mail('handoff');
    const pending = await invite(o, { email, grants: [{ orgId: o.orgId }] }).expect(201);
    await outsideTenant('test', () => platformPrisma.accountMembership.update({
      where: { accountId_userId: { accountId: o.accountId, userId: o.userId } }, data: { status: 'SUSPENDED' },
    }));
    expect((await preview(tokenFor(email)).expect(409)).body.code).toBe('INVITER_CHANGED');
    expect((await accept(tokenFor(email)).expect(409)).body.code).toBe('INVITER_CHANGED');
    await outsideTenant('test', async () => {
      expect(await platformPrisma.user.findFirst({ where: { email } })).toBeNull();
      const row = await platformPrisma.accountInvitation.findUniqueOrThrow({ where: { id: pending.body.invitation.id } });
      expect(row.status).toBe('PENDING');
    });
  });

  it('keeps a company role distinct from the same role limited to the default branch', async () => {
    const o = await owner('scope-change');
    const roles = (await request(app).get(`/api/orgs/${o.orgId}/roles`).set(at(o)).expect(200)).body.roles;
    const roleId = roles.find((r: any) => r.name === 'HR User').id;
    const email = mail('scope-change');
    const grant = { orgId: o.orgId, roleIds: [roleId] };
    const issued = (await invite(o, { email, grants: [grant] }).expect(201)).body.invitation;
    const first = tokenFor(email);
    expect((await preview(first).expect(200)).body.access[0].branchRoles).toBe(false);
    const scoped = { email, grants: [{ ...grant, branchIds: [o.branchId] }] };
    await invite(o, scoped).expect(409);
    await preview(first).expect(200);
    await invite(o, { ...scoped, replace: { id: issued.id, sendCount: issued.sendCount } }).expect(201);
    await preview(first).expect(410);
    expect((await preview(tokenFor(email)).expect(200)).body.access[0].branchRoles).toBe(true);
  });

  it('grants just the selected branch and rejects a retired branch even after the email was sent', async () => {
    const o = await owner('branches');
    const { body } = await request(app).post(`/api/orgs/${o.orgId}/branches`).set(at(o)).send({
      branchCode: 'KOL', branchName: 'Kolkata office', branchType: 'SERVICE', addressLine1: 'Second Street',
      city: 'Kolkata', state: 'West Bengal', country: 'India', gstRegistrationType: 'UNREGISTERED',
    }).expect(201);
    const branchId = body.branch.id;
    const grants = [{ orgId: o.orgId, branchIds: [branchId] }];
    const email = mail('selected');
    await invite(o, { email, grants }).expect(201);
    await accept(tokenFor(email)).expect(200);
    const memberships = await outsideTenant('test', async () => {
      const user = await platformPrisma.user.findFirstOrThrow({ where: { email } });
      return platformPrisma.userBranchMembership.findMany({ where: { userId: user.id, orgId: o.orgId } });
    });
    expect(memberships.map(m => m.branchId)).toEqual([branchId]);
    const pending = mail('retired');
    const existing = await invite(o, { email: pending, grants }).expect(201);
    await outsideTenant('test', () => platformPrisma.branch.update({ where: { id: branchId }, data: { isActive: false } }));
    await invite(o, { email: mail('inactive'), grants }).expect(400);
    const retry = await request(app).post('/api/account/invitations/' + existing.body.invitation.id + '/resend').set(at(o)).send({ reviewedSendCount: 1 }).expect(409);
    expect(retry.body.code).toBe('ACCESS_CHANGED');
    expect(sent.filter(r => r.to === pending)).toHaveLength(1);
    await accept(tokenFor(pending)).expect(409);
    const status = await outsideTenant('test', () => platformPrisma.accountInvitation.findUniqueOrThrow({ where: { id: existing.body.invitation.id } }));
    expect(status.status).toBe('PENDING');
  });

  it('keeps one working link and one email for simultaneous retries with the same access', async () => {
    const o = await owner('replay');
    const email = mail('same');
    const [first, second] = await Promise.all([
      invite(o, { email, grants: [{ orgId: o.orgId }] }).expect(201),
      invite(o, { email: email.toUpperCase(), grants: [{ orgId: o.orgId, branchIds: [o.branchId] }] }).expect(201),
    ]);
    expect(first.body.invitation.id).toBe(second.body.invitation.id);
    expect([first, second].filter(r => r.body.alreadyPending)).toHaveLength(1);
    const original = tokenFor(email);
    expect(original).toBeTruthy();
    const repeat = await invite(o, { email, grants: [{ orgId: o.orgId }] }).expect(201);
    expect(repeat.body.alreadyPending).toBe(true);
    expect(sent.filter(item => item.to === email)).toHaveLength(1);
    expect(tokenFor(email)).toBe(original);
    const admin = { email, accountRole: 'ADMIN', grants: [{ orgId: o.orgId }] };
    const blocked = await invite(o, admin).expect(409);
    expect(blocked.body.code).toBe('INVITATION_REVIEW_REQUIRED');
    await preview(original).expect(200);
    expect(sent.filter(item => item.to === email)).toHaveLength(1);
    const { id, sendCount } = first.body.invitation;
    const change = await invite(o, { ...admin, replace: { id, sendCount } }).expect(201);
    expect(change.body.invitation.id).not.toBe(first.body.invitation.id);
    expect(sent.filter(item => item.to === email)).toHaveLength(2);
    const list = await request(app).get('/api/account/invitations').set(at(o)).expect(200);
    expect(list.body.invitations.map((item: { status: string }) => item.status).sort()).toEqual(['PENDING', 'REVOKED']);
  });

  it('cannot replace a newer link or reopen a withdrawn invitation from a stale review', async () => {
    const o = await owner('latest');
    const email = mail('latest');
    const body = { email, grants: [{ orgId: o.orgId }] };
    const issued = (await invite(o, body).expect(201)).body.invitation;
    const { id, sendCount } = issued;
    const replace = { ...body, accountRole: 'ADMIN', replace: { id, sendCount } };
    const path = '/api/account/invitations/' + id;
    await request(app).post(path + '/resend').set(at(o)).send({ reviewedSendCount: sendCount }).expect(200);
    const newLink = tokenFor(email);
    expect((await invite(o, replace).expect(409)).body.code).toBe('INVITATION_CHANGED');
    const withdraw = (reviewedSendCount?: unknown) => request(app).post(path + '/revoke').set(at(o)).send({ reviewedSendCount });
    for (const review of [sendCount, undefined, null, '2', { equals: 2 }, 0, 2.5, 2 ** 32]) {
      expect((await withdraw(review).expect(409)).body.code).toBe('INVITATION_CHANGED');
    }
    await preview(newLink).expect(200);
    await withdraw(sendCount + 1).expect(200);
    await invite(o, { ...replace, replace: { id, sendCount: sendCount + 1 } }).expect(409);
    expect(sent.filter(item => item.to === email)).toHaveLength(2);
    await preview(newLink).expect(410);
  });

  it('only one of two reviewed access changes can replace the same invitation', async () => {
    const o = await owner('replace');
    const email = mail('replace');
    const body = { email, grants: [{ orgId: o.orgId }] };
    const { id, sendCount } = (await invite(o, body).expect(201)).body.invitation;
    const changes = await Promise.all(['ADMIN', 'BILLING_ADMIN'].map(accountRole => invite(o, { ...body, accountRole, replace: { id, sendCount } })));
    expect(changes.map(r => r.status).sort()).toEqual([201, 409]);
    expect(sent.filter(item => item.to === email)).toHaveLength(2);
    const list = await request(app).get('/api/account/invitations').set(at(o)).query({ email, view: 'open' }).expect(200);
    expect(list.body.total).toBe(1);
    expect(list.body.invitations[0].id).toBe(changes.find(r => r.status === 201)!.body.invitation.id);
    await preview(tokenFor(email)).expect(200);
  });

  it('stops working when revoked, expired or replaced by a resend', async () => {
    const o = await owner('life');
    const e1 = mail('revoked');
    const r1 = await invite(o, { email: e1, grants: [{ orgId: o.orgId }] }).expect(201);
    await request(app).post(`/api/account/invitations/${r1.body.invitation.id}/revoke`).set(at(o)).send({ reviewedSendCount: r1.body.invitation.sendCount }).expect(200);
    expect((await accept(tokenFor(e1)).expect(410)).body.code).toBe('REVOKED');

    const e2 = mail('expired');
    const r2 = await invite(o, { email: e2, grants: [{ orgId: o.orgId }] }).expect(201);
    await outsideTenant('test: let it lapse', () => platformPrisma.accountInvitation.update({ where: { id: r2.body.invitation.id }, data: { expiresAt: new Date(Date.now() - 1000) } }));
    expect((await preview(tokenFor(e2)).expect(410)).body.code).toBe('EXPIRED');

    const e3 = mail('resent');
    const r3 = await invite(o, { email: e3, grants: [{ orgId: o.orgId }] }).expect(201);
    const old = tokenFor(e3);
    await request(app).post(`/api/account/invitations/${r3.body.invitation.id}/resend`).set(at(o)).send({ reviewedSendCount: 1 }).expect(200);
    const fresh = tokenFor(e3);
    expect(fresh).not.toBe(old);
    expect((await preview(old).expect(404)).body.code).toBe('INVALID_TOKEN');
    await accept(fresh).expect(200);
    const joined = await request(app).post('/api/account/invitations/' + r3.body.invitation.id + '/revoke')
      .set(at(o)).send({ reviewedSendCount: 2 }).expect(409);
    expect(joined.body.code).toBe('ALREADY_ACCEPTED');
  });

  it('never invites an owner, and only owners and administrators invite', async () => {
    const o = await owner('rules');
    expect((await invite(o, { email: mail('o'), accountRole: 'OWNER', grants: [{ orgId: o.orgId }] }).expect(400)).body.code).toBe('BAD_ROLE');
    const email = mail('member');
    await invite(o, { email, grants: [{ orgId: o.orgId }] }).expect(201);
    await accept(tokenFor(email)).expect(200);
    const token = (await request(app).post('/api/auth/login').send({ email, password: PASSWORD }).expect(200)).body.token;
    const m = { token, orgId: o.orgId, branchId: o.branchId };
    for (const view of ['all', 'search', 'summary', 'delivery']) {
      await request(app).get('/api/account/invitations').query({ view, ...(view === 'search' ? { q: 'ab' } : {}) }).set(at(m)).expect(403);
    }
    expect((await request(app).post('/api/account/invitations').set(at(m)).send({ email: mail('x'), grants: [{ orgId: o.orgId }] }).expect(403)).body.code).toBe('ACCOUNT_ROLE_REQUIRED');
  });

  it('keeps grants inside the account and within the inviter’s authority', async () => {
    const o = await owner('scope');
    const other = await owner('other');
    expect((await invite(o, { email: mail('f'), grants: [{ orgId: other.orgId }] }).expect(400)).body.code).toBe('FOREIGN_COMPANY');

    /* An account administrator who administers no company cannot hand out a company role. */
    const email = mail('admin');
    await invite(o, { email, accountRole: 'ADMIN', grants: [{ orgId: o.orgId }] }).expect(201);
    await accept(tokenFor(email)).expect(200);
    const token = (await request(app).post('/api/auth/login').send({ email, password: PASSWORD }).expect(200)).body.token;
    const a = { token, orgId: o.orgId, branchId: o.branchId };
    const role = await outsideTenant('test', () => platformPrisma.role.findFirst({ where: { orgId: o.orgId }, select: { id: true } }));
    const r = await request(app).post('/api/account/invitations').set(at(a)).send({ email: mail('g'), grants: [{ orgId: o.orgId, roleIds: [role!.id] }] });
    expect(r.status).toBe(403);
    expect(r.body.code).toBe('ABOVE_AUTHORITY');
    /* The owner, who administers the company they signed up with, can. */
    await invite(o, { email: mail('g2'), grants: [{ orgId: o.orgId, roleIds: [role!.id] }] }).expect(201);
  });

  it('sends a person of another account to Outside access, and refuses the wrong person', async () => {
    const o = await owner('people');
    const elsewhere = await owner('elsewhere');
    expect((await invite(o, { email: elsewhere.email, grants: [{ orgId: o.orgId }] }).expect(409)).body.code).toBe('OTHER_ACCOUNT');

    const email = mail('target');
    await invite(o, { email, grants: [{ orgId: o.orgId }] }).expect(201);
    const r = await request(app).post('/api/invitations/accept-signed-in').set('Authorization', `Bearer ${elsewhere.token}`).send({ token: tokenFor(email) });
    expect(r.status).toBe(403);
    expect(r.body.code).toBe('WRONG_PERSON');
  });

  it('keeps a single replacement link and stops old mail retries after replacement or withdrawal', async () => {
    const o = await owner('review');
    const email = mail('review');
    const { invitation } = (await invite(o, { email, grants: [{ orgId: o.orgId }] }).expect(201)).body;
    expect(invitation).toMatchObject({ sendCount: 1, delivery: 'sent' });
    const path = '/api/account/invitations/' + invitation.id;
    const resend = () => request(app).post(path + '/resend').set(at(o)).send({ reviewedSendCount: 1 });
    await request(app).post(path + '/resend').set(at(o)).expect(409);
    const pair = await Promise.all([resend(), resend()]);
    expect(pair.map(r => r.status).sort()).toEqual([200, 409]);
    await resend().expect(409);
    expect(sent.filter(r => r.to === email)).toHaveLength(2);
    expect((await request(app).get('/api/account/invitations').set(at(o)).expect(200)).body.invitations)
      .toMatchObject([{ id: invitation.id, delivery: 'sent', sendCount: 2 }]);
    const retry = (n: number) => outsideTenant('test invitation retry', async () => {
      const { deliver } = await import('../services/mailer.js');
      const mail = await platformPrisma.emailOutbox.findFirstOrThrow({ where: { accountId: o.accountId, relatedId: invitation.id + ':' + n } });
      await platformPrisma.emailOutbox.update({ where: { id: mail.id }, data: { status: 'FAILED', claimedAt: null } });
      expect((await deliver(mail.id))?.status).toBe('SUPPRESSED');
    });
    await retry(1);
    await preview(tokenFor(email)).expect(200);
    await request(app).post(path + '/revoke').set(at(o)).send({ reviewedSendCount: 2 }).expect(200);
    await retry(2);
    await accept(tokenFor(email)).expect(410);
  });

  it('hands over a stopped invitation without sending again and checks only its current email', async () => {
    const o = await owner('handover');
    const admin = mail('next');
    const grants = [{ orgId: o.orgId, branchIds: [o.branchId] }];
    await invite(o, { email: admin, grants, accountRole: 'ADMIN' }).expect(201);
    await accept(tokenFor(admin)).expect(200);
    const { token } = (await request(app).post('/api/auth/login').send({ email: admin, password: PASSWORD }).expect(200)).body;
    const next = { ...o, token, email: admin, userId: (jwt.decode(token) as { userId: string }).userId };
    const body = { email: mail('teammate'), grants };
    const { invitation } = (await invite(o, body).expect(201)).body;
    const work = '/api/orgs/' + o.orgId + '/setup-work';
    await request(app).post(work).set(at(o)).send({ step: 'invite', version: 0, action: 'assign', ownerId: next.userId }).expect(200);
    const assigned = (await request(app).get(work).set(at(next)).expect(200)).body;
    expect(assigned.steps).toContainEqual(expect.objectContaining({ step: 'invite', ownerId: next.userId }));
    const read = async (view: string, page = 1) => (await request(app).get('/api/account/invitations').set(at(next))
      .query({ view, pageSize: 1, page }).expect(200)).body;
    const update = (id: string, status: string, nextAttemptAt: Date | null = null) => outsideTenant('test invitation delivery', () =>
      platformPrisma.emailOutbox.updateMany({ where: { accountId: o.accountId, relatedId: id + ':1' }, data: { status, nextAttemptAt } }));
    await update(invitation.id, 'FAILED');
    expect(await read('summary')).toEqual({ pendingHere: true, pendingCount: 1, pendingDeliveryHere: { sent: 0, waiting: 0, stopped: 1, unknown: 0 } });
    expect((await invite(next, body).expect(201)).body).toMatchObject({ alreadyPending: true, invitation: { id: invitation.id, sendCount: 1 } });
    expect(sent.filter(m => m.to === body.email)).toHaveLength(1);
    const other = (await invite(o, { email: mail('queued'), grants }).expect(201)).body.invitation;
    await update(other.id, 'FAILED', new Date(Date.now() + 60000));
    expect((await read('summary')).pendingDeliveryHere).toEqual({ sent: 0, waiting: 1, stopped: 1, unknown: 0 });
    expect(await read('delivery')).toMatchObject({ total: 2, invitations: [{ id: invitation.id, delivery: 'stopped' }] });
    expect(await read('delivery', 2)).toMatchObject({ total: 2, invitations: [{ id: other.id, delivery: 'waiting' }] });
    await update(invitation.id, 'SENT');
    expect(await read('delivery')).toMatchObject({ total: 1, invitations: [{ id: other.id }] });
    await accept(tokenFor(body.email)).expect(200);
    expect((await read('summary')).pendingDeliveryHere).toEqual({ sent: 0, waiting: 1, stopped: 0, unknown: 0 });
    expect(sent.filter(m => m.to === body.email)).toHaveLength(1);
  });

  it('searches beyond 200 with literal email punctuation, account scope, stable pages and company setup totals', async () => {
    const o = await owner('history'), other = await owner('separate');
    const now = Date.now(), stamp = rnd();
    const make = (n: number, status: string, email: string, here = false) => ({
      accountId: o.accountId, email, status, invitedByUserId: o.userId, tokenHash: stamp + '-history-' + n,
      createdAt: new Date(now - (n > 1 ? 1000 : 86400000)),
      expiresAt: new Date(now + (n === 1 ? -60000 : 86400000)),
      grants: JSON.stringify([{ orgId: here ? o.orgId : 'another-company', branchIds: [], roleIds: [] }]),
    });
    const oldest = 'north_office+lead@example.test';
    await outsideTenant('invitation history fixture', () => platformPrisma.accountInvitation.createMany({ data: [
      make(0, 'PENDING', oldest, true),
      make(1, 'PENDING', 'lapsed@example.test'),
      ...Array.from({ length: 201 }, (_, i) => make(i + 2, 'ACCEPTED', 'joined' + i + '@example.test')),
      make(203, 'PENDING', 'northxoffice@example.test'),
      make(204, 'EXPIRED', 'manual@example.test'),
      make(205, 'REVOKED', 'former@example.test'),
    ] }));
    const read = (query: object, who = o) => request(app).get('/api/account/invitations').set(at(who)).query(query);
    const first = (await read({ pageSize: 100 }).expect(200)).body;
    expect(first).toMatchObject({ total: 206, page: 1, pageSize: 100, counts: { PENDING: 2, EXPIRED: 2, ACCEPTED: 201, REVOKED: 1 } });
    const second = (await read({ page: 2, pageSize: 100 }).expect(200)).body;
    const last = (await read({ page: 900, pageSize: 100 }).expect(200)).body;
    expect(last).toMatchObject({ page: 3, total: 206 });
    expect(last.invitations).toHaveLength(6);
    expect(new Set([first, second, last].flatMap(r => r.invitations.map((v: any) => v.id))).size).toBe(206);
    expect(first.invitations.some((v: any) => v.email === oldest)).toBe(false);
    const exact = (await read({ email: oldest.toUpperCase() }).expect(200)).body;
    expect(exact).toMatchObject({ total: 1, invitations: [{ email: oldest, status: 'PENDING' }] });
    expect((await read({ view: 'search', q: 'NORTH_' }).expect(200)).body.invitations)
      .toEqual([{ id: exact.invitations[0].id, email: oldest, status: 'PENDING' }]);
    expect((await read({ view: 'search', q: 'joined' }).expect(200)).body.invitations).toEqual([]);
    expect((await read({ view: 'search', q: 'north' }, other).expect(200)).body.invitations).toEqual([]);
    expect((await read({ email: oldest }, other).expect(200)).body.total).toBe(0);
    expect((await read({ view: 'open' }).expect(200)).body.total).toBe(4);
    expect((await read({ view: 'pending' }).expect(200)).body.total).toBe(2);
    expect((await read({ view: 'summary' }).expect(200)).body).toEqual({ pendingHere: true, pendingCount: 2, pendingDeliveryHere: { stopped: 0, waiting: 0, unknown: 1, sent: 0 } });
    const review = (await read({ view: 'delivery' }).expect(200)).body;
    expect(review).toMatchObject({ total: 1, invitations: [{ email: oldest, delivery: 'unknown' }] });
    expect((await read({ view: 'delivery' }, other).expect(200)).body.invitations).toEqual([]);
    const withdrawal = '/api/account/invitations/' + exact.invitations[0].id + '/revoke';
    const reviewIssue = { reviewedSendCount: exact.invitations[0].sendCount };
    await request(app).post(withdrawal).set(at(other)).send(reviewIssue).expect(404);
    await request(app).post(withdrawal).set(at(o)).send(reviewIssue).expect(200);
    expect((await read({ view: 'summary' }).expect(200)).body).toEqual({ pendingHere: false, pendingCount: 1 });
    expect((await read({ view: 'summary' }, other).expect(200)).body).toEqual({ pendingHere: false, pendingCount: 0 });
    for (const query of [{ pageSize: 201 }, { page: 0 }, { view: 'unknown' }, { view: 'search', q: 'a' }, { email: oldest, q: 'north' }]) {
      await read(query).expect(400);
    }
  }, 90000);

  it('records every step in the account’s audit', async () => {
    const o = await owner('audit');
    const email = mail('aud');
    const r = await invite(o, { email, grants: [{ orgId: o.orgId }] }).expect(201);
    const listed = (await request(app).get('/api/account/invitations').set(at(o)).expect(200)).body.invitations;
    expect(listed).toMatchObject([{ id: r.body.invitation.id, companies: [{ orgId: o.orgId, name: expect.stringContaining('INV audit') }] }]);
    await request(app).post(`/api/account/invitations/${r.body.invitation.id}/resend`).set(at(o)).send({ reviewedSendCount: 1 }).expect(200);
    await accept(tokenFor(email)).expect(200);
    const events = await outsideTenant('test', () => platformPrisma.accountAuditEvent.findMany({ where: { accountId: o.accountId }, orderBy: { createdAt: 'asc' } }));
    expect(events.map((e) => e.action)).toEqual(['INVITATION_SENT', 'INVITATION_RESENT', 'INVITATION_ACCEPTED']);
    expect(events.slice(0, 2)).toMatchObject(Array.from({ length: 2 }, () => ({ message: expect.stringContaining('INV audit') })));
  });
});
