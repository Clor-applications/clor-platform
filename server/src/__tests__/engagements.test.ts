import { describe, it, expect, afterAll } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';

/*
 * Client-approved engagements (plan docs/plans/2026-12-08-1500-feat-client-engagements-plan.md, U1 to U3).
 * A CA firm asks to work in a client company; the client's owner approves or
 * declines. Approval lets the named firm people in with the Accountant role
 * (never Owner), tied to the engagement; ending it or removing a person shuts
 * them out; their changes in the client carry the engagement id.
 */
const { buildApp } = await import('../app.js');
const { platformPrisma } = await import('../utils/platformPrisma.js');
const { outsideTenant } = await import('../utils/tenantScope.js');
const { runEngagementTick } = await import('../services/engagements.js');

const app = buildApp().listen(0, '127.0.0.1');
afterAll(() => new Promise((done) => app.close(done)));
const rnd = () => Math.random().toString(36).slice(2, 8);

type Ctx = { token: string; orgId: string; branchId: string; accountId: string; userId: string; email: string; name: string };
const at = (c: { token: string; orgId: string; branchId: string }) => ({ Authorization: `Bearer ${c.token}`, 'x-org-id': c.orgId, 'x-branch-id': c.branchId });
async function company(label: string): Promise<Ctx> {
  const email = `eng.${label}.${Date.now()}.${rnd()}@example.com`;
  const name = `ENG ${label} ${Date.now()}-${rnd()}`;
  const signup = await request(app).post('/api/auth/signup').send({ email, password: 'Passw0rd!23', name: `${label} owner` }).expect(200);
  const setup = await request(app).post('/api/auth/setup-company').set('Authorization', `Bearer ${signup.body.token}`).send({ companyName: name, state: 'Karnataka' }).expect(200);
  const claims = jwt.decode(signup.body.token) as any;
  const c = { token: signup.body.token, orgId: setup.body.company.orgId, branchId: setup.body.branch.id, accountId: claims.accountId, userId: claims.userId, email, name };
  await request(app).put(`/api/orgs/${c.orgId}/features`).set(at(c)).send({ features: { people: true, attendance: true, payroll: true } }).expect(200);
  return c;
}
const login = async (email: string) => (await request(app).post('/api/auth/login').send({ email, password: 'Passw0rd!23' }).expect(200)).body.token as string;
const books = (who: { token: string; orgId: string; branchId: string }) => request(app).get(`/api/orgs/${who.orgId}/ledger/accounts`).set(at(who));
const asFirm = async (client: Ctx, firm: Ctx) => ({ token: await login(firm.email), orgId: client.orgId, branchId: client.branchId });

const ask = (firm: Ctx, body: Record<string, unknown>) => request(app).post(`/api/orgs/${firm.orgId}/firm-engagements`).set(at(firm)).send(body);
const owner = (client: Ctx) => ({
  list: () => request(app).get(`/api/orgs/${client.orgId}/engagements`).set(at(client)),
  post: (path: string, b: unknown = {}) => request(app).post(`/api/orgs/${client.orgId}/engagements/${path}`).set(at(client)).send(b as any),
});
const rolesOf = (client: Ctx, userId: string) =>
  outsideTenant('test: roles of the firm person', async () => {
    const rows = await platformPrisma.userRoleAssignment.findMany({ where: { orgId: client.orgId, userId }, select: { roleId: true } });
    const roles = await platformPrisma.role.findMany({ where: { id: { in: rows.map((r) => r.roleId) } }, select: { name: true } });
    return roles.map((r) => r.name).sort();
  });

async function requestAndApprove(client: Ctx, firm: Ctx, extra: Record<string, unknown> = {}) {
  const r = await ask(firm, { ownerEmail: client.email, userIds: [firm.userId], apps: ['accounting'], documents: ['Bank statement'], ...extra }).expect(200);
  await owner(client).post(`${r.body.id}/approve`).expect(200);
  return r.body.id as string;
}

describe('a CA asks, the client approves', () => {
  it('nothing opens before approval; approval gives the Accountant role only', async () => {
    const [client, firm] = await Promise.all([company('client'), company('firm')]);
    const r = await ask(firm, { ownerEmail: client.email, userIds: [firm.userId], apps: ['accounting'], documents: ['Bank statement', 'Sales register'] }).expect(200);

    const listed = (await owner(client).list().expect(200)).body.engagements;
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ id: r.body.id, status: 'REQUESTED', apps: ['accounting'], firm: { name: firm.name }, people: [{ id: firm.userId }] });
    expect(listed[0].documents.map((d: any) => d.name).sort()).toEqual(['Bank statement', 'Sales register']);
    expect((await books(await asFirm(client, firm))).status).toBe(403);

    await owner(client).post(`${r.body.id}/approve`).expect(200);
    await books(await asFirm(client, firm)).expect(200);
    expect(await rolesOf(client, firm.userId)).toEqual(['Accountant']);
    const oa = await outsideTenant('test', () => platformPrisma.outsideAccess.findUnique({ where: { orgId_userId: { orgId: client.orgId, userId: firm.userId } } }));
    expect(oa).toMatchObject({ status: 'ACTIVE', apps: 'accounting', engagementId: r.body.id, homeAccountId: firm.accountId });

    const mine = (await request(app).get(`/api/orgs/${firm.orgId}/firm-engagements`).set(at(firm)).expect(200)).body.engagements;
    expect(mine[0]).toMatchObject({ status: 'ACTIVE', client: { name: client.name } });
  }, 120_000);

  it('a decline lets nobody in and cannot then be approved', async () => {
    const [client, firm] = await Promise.all([company('client'), company('firm')]);
    const r = await ask(firm, { ownerEmail: client.email, userIds: [firm.userId] }).expect(200);
    await owner(client).post(`${r.body.id}/decline`, { reason: 'Not now' }).expect(200);
    expect((await owner(client).post(`${r.body.id}/approve`)).status).toBe(409);
    expect((await books(await asFirm(client, firm))).status).toBe(403);
  }, 120_000);

  it('an email with no CLOR sign-in points the CA to client start', async () => {
    const firm = await company('firm');
    const r = await ask(firm, { ownerEmail: `nobody.${rnd()}@example.com`, userIds: [firm.userId] });
    expect(r.status).toBe(404);
    expect(r.body.code).toBe('NO_CLIENT_SIGN_IN');
  }, 60_000);

  it('only the firm\'s own people can be named', async () => {
    const [client, firm, stranger] = await Promise.all([company('client'), company('firm'), company('stranger')]);
    const r = await ask(firm, { ownerEmail: client.email, userIds: [stranger.userId] });
    expect(r.status).toBe(400);
  }, 90_000);

  it('a second request from the same firm becomes a change the owner decides', async () => {
    const [client, firm] = await Promise.all([company('client'), company('firm')]);
    const id = await requestAndApprove(client, firm);
    const again = await ask(firm, { ownerEmail: client.email, userIds: [firm.userId], apps: ['accounting', 'payroll'], documents: ['TDS challans'] }).expect(200);
    expect(again.body).toMatchObject({ id, changeId: expect.any(String) });
    let e = (await owner(client).list().expect(200)).body.engagements[0];
    expect(e.pendingChanges).toHaveLength(1);
    await owner(client).post(`${id}/changes/${again.body.changeId}/approve`).expect(200);
    e = (await owner(client).list().expect(200)).body.engagements[0];
    expect(e.apps).toEqual(['accounting', 'payroll']);
    expect(e.documents.map((d: any) => d.name).sort()).toEqual(['Bank statement', 'TDS challans']);
    const oa = await outsideTenant('test', () => platformPrisma.outsideAccess.findUnique({ where: { orgId_userId: { orgId: client.orgId, userId: firm.userId } } }));
    expect(oa?.apps).toBe('accounting,payroll');
  }, 120_000);
});

describe('the client stays in control', () => {
  it('ending the engagement shuts every firm person out', async () => {
    const [client, firm] = await Promise.all([company('client'), company('firm')]);
    const id = await requestAndApprove(client, firm);
    await books(await asFirm(client, firm)).expect(200);
    await owner(client).post(`${id}/end`, { reason: 'Work done' }).expect(200);
    expect((await books(await asFirm(client, firm))).status).toBe(403);
    expect((await owner(client).list().expect(200)).body.engagements[0].status).toBe('ENDED');
  }, 120_000);

  it('removing one person shuts only them out', async () => {
    const [client, firm] = await Promise.all([company('client'), company('firm')]);
    const id = await requestAndApprove(client, firm);
    await owner(client).post(`${id}/people/${firm.userId}/remove`).expect(200);
    expect((await books(await asFirm(client, firm))).status).toBe(403);
    expect((await owner(client).list().expect(200)).body.engagements[0]).toMatchObject({ status: 'ACTIVE', people: [] });
  }, 120_000);

  it('a firm person in the client company cannot act for a firm there', async () => {
    const [client, firm] = await Promise.all([company('client'), company('firm')]);
    await requestAndApprove(client, firm);
    const inside = await asFirm(client, firm);
    const r = await request(app).post(`/api/orgs/${client.orgId}/firm-engagements`).set(at(inside)).send({ ownerEmail: client.email, userIds: [firm.userId] });
    expect(r.status).toBe(403);
  }, 120_000);
});

describe('changes by firm people are tied to the engagement', () => {
  it('their audit lines carry the engagement id; the owner\'s do not', async () => {
    const [client, firm] = await Promise.all([company('client'), company('firm')]);
    const id = await requestAndApprove(client, firm, { apps: null });
    /* Widen the person here only to reach a route that writes a change; the tie is what is under test. */
    const admin = await outsideTenant('test', () => platformPrisma.role.findFirst({ where: { orgId: client.orgId, name: { not: 'Accountant' } }, orderBy: { createdAt: 'asc' }, select: { id: true } }));
    await request(app).post(`/api/orgs/${client.orgId}/users/${firm.userId}/roles`).set(at(client)).send({ roleId: admin!.id }).expect(201);
    const inside = await asFirm(client, firm);
    await request(app).post(`/api/orgs/${client.orgId}/attendance/leave/types`).set(at(inside)).send({ name: 'Casual', annualDays: 12 }).expect((r) => expect(r.status).toBeLessThan(300));
    await request(app).post(`/api/orgs/${client.orgId}/attendance/leave/types`).set(at(client)).send({ name: 'Sick', annualDays: 6 }).expect((r) => expect(r.status).toBeLessThan(300));
    /* The change log is written just after the response. */
    await new Promise((r) => setTimeout(r, 300));
    const lines = await outsideTenant('test', () => platformPrisma.auditLog.findMany({ where: { orgId: client.orgId, createdByUserId: { in: [firm.userId, client.userId] } }, select: { createdByUserId: true, engagementId: true, entity: true } }));
    expect(lines.filter((l) => l.createdByUserId === firm.userId).every((l) => l.engagementId === id)).toBe(true);
    expect(lines.some((l) => l.createdByUserId === firm.userId)).toBe(true);
    expect(lines.filter((l) => l.createdByUserId === client.userId).every((l) => l.engagementId === null)).toBe(true);
  }, 120_000);
});

const mailsTo = (email: string) => outsideTenant('test: mail sent', () => platformPrisma.emailOutbox.findMany({ where: { toEmail: email, templateKey: 'engagement.notice' }, select: { subject: true, bodyText: true } }));
const engagementRow = (id: string) => outsideTenant('test', () => platformPrisma.engagement.findUniqueOrThrow({ where: { id } }));

describe('the end date', () => {
  it('reminds both sides once a week before, then ends it with a summary', async () => {
    const [client, firm] = await Promise.all([company('client'), company('firm')]);
    const end = new Date(Date.now() + 10 * 86_400_000);
    const id = await requestAndApprove(client, firm, { apps: null, endsAt: end.toISOString() });
    expect((await mailsTo(client.email)).some((m) => /asks to work in your company/.test(m.subject))).toBe(true);
    expect((await mailsTo(firm.email)).some((m) => /approved your engagement/.test(m.subject))).toBe(true);

    /* Nine days out: nothing yet. Five days out: one reminder each, not twice. */
    await runEngagementTick(new Date(end.getTime() - 9 * 86_400_000));
    expect((await engagementRow(id)).reminderSentAt).toBeNull();
    const fiveOut = new Date(end.getTime() - 5 * 86_400_000);
    await runEngagementTick(fiveOut);
    await runEngagementTick(fiveOut);
    expect((await mailsTo(client.email)).filter((m) => /ends on/.test(m.subject))).toHaveLength(1);
    expect((await mailsTo(firm.email)).filter((m) => /ends on/.test(m.subject))).toHaveLength(1);

    /* A change by the firm, so the summary has something to count. */
    const admin = await outsideTenant('test', () => platformPrisma.role.findFirst({ where: { orgId: client.orgId, name: { not: 'Accountant' } }, orderBy: { createdAt: 'asc' }, select: { id: true } }));
    await request(app).post(`/api/orgs/${client.orgId}/users/${firm.userId}/roles`).set(at(client)).send({ roleId: admin!.id }).expect(201);
    await request(app).post(`/api/orgs/${client.orgId}/attendance/leave/types`).set(at(await asFirm(client, firm))).send({ name: 'Casual', annualDays: 12 }).expect((r) => expect(r.status).toBeLessThan(300));
    await new Promise((r) => setTimeout(r, 300));

    /* Past the end: access stops, the summary is written and sent. */
    const r = await runEngagementTick(new Date(end.getTime() + 60_000));
    expect(r.ended).toBeGreaterThanOrEqual(1);
    const row = await engagementRow(id);
    expect(row.status).toBe('ENDED');
    expect((row.summary as any).apps.attendance.added).toBeGreaterThanOrEqual(1);
    expect((row.summary as any).quiet).toContain('payroll');
    expect((await books(await asFirm(client, firm))).status).toBe(403);
    const ended = (await mailsTo(client.email)).find((m) => /has ended/.test(m.subject));
    expect(ended?.bodyText).toMatch(/Attendance: \d+ added/);
  }, 150_000);

  it('a running engagement renews by a change; an ended one by a fresh request', async () => {
    const [client, firm] = await Promise.all([company('client'), company('firm')]);
    const end = new Date(Date.now() + 5 * 86_400_000);
    const id = await requestAndApprove(client, firm, { endsAt: end.toISOString() });
    const later = new Date(end.getTime() + 30 * 86_400_000).toISOString();
    const renew = await request(app).post(`/api/orgs/${firm.orgId}/firm-engagements/${id}/renew`).set(at(firm)).send({ endsAt: later }).expect(200);
    await owner(client).post(`${id}/changes/${renew.body.changeId}/approve`).expect(200);
    expect((await engagementRow(id)).endsAt?.toISOString()).toBe(later);

    await owner(client).post(`${id}/end`).expect(200);
    const again = await request(app).post(`/api/orgs/${firm.orgId}/firm-engagements/${id}/renew`).set(at(firm)).send({ endsAt: later }).expect(200);
    expect(again.body.id).not.toBe(id);
    const fresh = await engagementRow(again.body.id);
    expect(fresh).toMatchObject({ status: 'REQUESTED', renewalOfId: id, apps: 'accounting' });
    await owner(client).post(`${again.body.id}/approve`).expect(200);
    await books(await asFirm(client, firm)).expect(200);
  }, 150_000);
});

describe('documents the client shares', () => {
  const PDF = Buffer.from('%PDF-1.4\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n');
  const asData = (mime: string, b: Buffer) => `data:${mime};base64,${b.toString('base64')}`;

  it('the client shares a file; the firm downloads it while the work runs, not after', async () => {
    const [client, firm] = await Promise.all([company('client'), company('firm')]);
    const id = await requestAndApprove(client, firm);
    const doc = (await owner(client).list().expect(200)).body.engagements[0].documents[0];

    /* Bytes that are not what they claim are refused. */
    const fake = await owner(client).post(`${id}/documents/${doc.id}`, { file: asData('application/pdf', Buffer.from('<html>no</html>')), fileName: 'x.pdf' });
    expect(fake.status).toBe(400);

    await owner(client).post(`${id}/documents/${doc.id}`, { file: asData('application/pdf', PDF), fileName: 'Bank April.pdf' }).expect(200);
    const listed = (await owner(client).list().expect(200)).body.engagements[0].documents[0];
    expect(listed).toMatchObject({ uploaded: true, fileName: 'Bank April.pdf', size: PDF.length });

    const got = await request(app).get(`/api/orgs/${firm.orgId}/firm-engagements/${id}/documents/${doc.id}`).set(at(firm)).buffer(true).parse((res, cb) => {
      const parts: Buffer[] = [];
      res.on('data', (c: Buffer) => parts.push(c));
      res.on('end', () => cb(null, Buffer.concat(parts)));
    }).expect(200);
    expect(got.headers['content-type']).toMatch(/application\/pdf/);
    expect(got.headers['content-disposition']).toMatch(/attachment/);
    expect(Buffer.compare(got.body as Buffer, PDF)).toBe(0);

    /* A stranger firm cannot reach it. */
    const other = await company('other');
    expect((await request(app).get(`/api/orgs/${other.orgId}/firm-engagements/${id}/documents/${doc.id}`).set(at(other))).status).toBe(404);

    await owner(client).post(`${id}/end`).expect(200);
    expect((await request(app).get(`/api/orgs/${firm.orgId}/firm-engagements/${id}/documents/${doc.id}`).set(at(firm))).status).toBe(403);
    await request(app).get(`/api/orgs/${client.orgId}/engagements/${id}/documents/${doc.id}`).set(at(client)).expect(200);
    expect((await owner(client).post(`${id}/documents/${doc.id}`, { file: asData('application/pdf', PDF), fileName: 'late.pdf' })).status).toBe(409);
  }, 150_000);
});

describe('old outside access moves into engagements (U8)', () => {
  const addFromUsersScreen = async (client: Ctx, firm: Ctx) => {
    await outsideTenant('test: the accountant confirmed their address', () => platformPrisma.user.update({ where: { id: firm.userId }, data: { emailVerifiedAt: new Date() } }));
    return request(app)
      .post('/api/users')
      .set(at(client))
      .send({ email: firm.email, fullName: 'Firm accountant', password: 'Irrelevant!23', orgIds: [client.orgId], branchIdsByOrg: { [client.orgId]: [client.branchId] }, outsideAccess: { apps: ['accounting'] } });
  };

  it('adding an outside accountant from the users screen starts an approved engagement', async () => {
    const [client, firm] = await Promise.all([company('client'), company('firm')]);
    expect((await addFromUsersScreen(client, firm)).status).toBeLessThan(300);
    const listed = (await owner(client).list().expect(200)).body.engagements;
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ status: 'ACTIVE', apps: ['accounting'], people: [{ id: firm.userId }] });
    const oa = await outsideTenant('test', () => platformPrisma.outsideAccess.findUnique({ where: { orgId_userId: { orgId: client.orgId, userId: firm.userId } } }));
    expect(oa?.engagementId).toBe(listed[0].id);
  }, 120_000);

  it('the carry-over migration gathers a pre-engagement grant into one engagement, and is safe to run twice', async () => {
    const [client, firm] = await Promise.all([company('client'), company('firm')]);
    expect((await addFromUsersScreen(client, firm)).status).toBeLessThan(300);
    // As a grant from before engagements existed would look.
    await outsideTenant('test: an older grant', async () => {
      await platformPrisma.outsideAccess.update({ where: { orgId_userId: { orgId: client.orgId, userId: firm.userId } }, data: { engagementId: null } });
      await platformPrisma.engagement.deleteMany({ where: { orgId: client.orgId } });
    });
    const { readFileSync } = await import('node:fs');
    const sql = readFileSync(new URL('../../prisma/platform/migrations/20270104090400_engagements_carry_over/migration.sql', import.meta.url), 'utf8');
    const statements = sql.split(/;\s*\n/).map((s) => s.replace(/^\s*--.*$/gm, '').trim()).filter((s) => s && !s.startsWith('SET '));
    for (let i = 0; i < 2; i++) {
      await outsideTenant('test: run the carry-over', () =>
        platformPrisma.$transaction(async (tx) => {
          await tx.$executeRawUnsafe(`SET LOCAL clor.bypass = 'on'`);
          for (const s of statements) await tx.$executeRawUnsafe(s);
        })
      );
    }
    const rows = await outsideTenant('test', () => platformPrisma.engagement.findMany({ where: { orgId: client.orgId }, include: { members: true } }));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'ACTIVE', firmAccountId: firm.accountId, apps: 'accounting', note: 'Carried over from outside access' });
    expect(rows[0].members.map((m) => m.userId)).toEqual([firm.userId]);
    const oa = await outsideTenant('test', () => platformPrisma.outsideAccess.findUnique({ where: { orgId_userId: { orgId: client.orgId, userId: firm.userId } } }));
    expect(oa?.engagementId).toBe(rows[0].id);
  }, 120_000);
});

describe('firm board', () => {
  it('lists what the firm must do, only for its own clients, and reminds the client once a day', async () => {
    const [client, firm] = await Promise.all([company('client'), company('firm')]);
    const id = await requestAndApprove(client, firm);
    const board = (await request(app).get(`/api/orgs/${firm.orgId}/firm-board`).set(at(firm)).expect(200)).body;
    expect(board.clients).toHaveLength(1);
    expect(board.clients[0]).toMatchObject({ engagementId: id, orgId: client.orgId, client: client.name, documents: { shared: 0, total: 1 } });
    expect(board.needs.map((n: any) => n.kind)).toContain('documents');

    // The client's own company cannot read a firm board for the firm.
    expect((await request(app).get(`/api/orgs/${client.orgId}/firm-board`).set(at(client)).expect(200)).body.clients).toEqual([]);
    // An outsider working in the client cannot speak for a firm there.
    expect((await request(app).get(`/api/orgs/${client.orgId}/firm-board`).set(at(await asFirm(client, firm)))).status).toBe(403);

    await request(app).post(`/api/orgs/${firm.orgId}/firm-engagements/${id}/remind`).set(at(firm)).expect(200);
    expect((await request(app).post(`/api/orgs/${firm.orgId}/firm-engagements/${id}/remind`).set(at(firm))).status).toBe(429);
    const notes = await outsideTenant('test', () => platformPrisma.notification.findMany({ where: { orgId: client.orgId, kind: 'engagement.document' } }));
    expect(notes.length).toBeGreaterThan(0);
  }, 120_000);
});
