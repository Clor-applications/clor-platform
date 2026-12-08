import { afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';

/*
 * Start a client from a setup (plan 2026-12-07-1835, U6, AE2, R7, R8): the CA firm names the client's
 * company and email; nothing exists until the client proves the email from the link; then the client
 * owns a new account and company with the setup applied, and the CA works in it through outside access.
 */
const { buildApp } = await import('../app.js');
const { platformPrisma } = await import('../utils/platformPrisma.js');
const { peoplePrisma } = await import('../utils/peoplePrisma.js');
const { outsideTenant } = await import('../utils/tenantScope.js');

const app = buildApp().listen(0, '127.0.0.1');
afterAll(() => new Promise((done) => app.close(done)));

const SLOW = 240_000;
const rnd = () => `${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
const bypass = <T>(fn: () => Promise<T>) => outsideTenant('test', fn);

async function owner(label: string) {
  const email = `cs.${label}.${rnd()}@example.com`;
  const signup = await request(app).post('/api/auth/signup').send({ email, password: 'Passw0rd!23', name: `${label} owner` }).expect(200);
  const setup = await request(app).post('/api/auth/setup-company').set(bearer(signup.body.token)).send({ companyName: `Firm ${label} ${rnd()}`, state: 'Karnataka' }).expect(200);
  const claims = jwt.decode(signup.body.token) as { userId: string; accountId: string };
  return { email, token: signup.body.token as string, orgId: setup.body.company.orgId as string, ...claims };
}

/** A CA with a saved setup holding a department and a leave type. */
async function caWithSetup(label: string) {
  const ca = await owner(label);
  const base = { accountId: ca.accountId, orgId: ca.orgId, createdByUserId: ca.userId };
  await peoplePrisma.department.create({ data: { ...base, name: 'Accounts desk' } });
  await peoplePrisma.leaveType.create({ data: { ...base, name: 'Casual leave', code: 'CL', annualDays: 12 } });
  const setup = (await request(app).post('/api/accounts/setups').set(bearer(ca.token)).send({ orgId: ca.orgId, name: `Retail ${rnd()}`, areas: ['lists', 'leave'] }).expect(201)).body.setup;
  return { ca, setup };
}

const start = (token: string, setupId: string, body: Record<string, unknown>) => request(app).post(`/api/accounts/setups/${setupId}/start`).set(bearer(token)).send(body);

describe('start a client from a setup', () => {
  it('waits for the client: a waiting row, an email, and no company (R8)', async () => {
    const { ca, setup } = await caWithSetup('wait');
    const clientEmail = `client.wait.${rnd()}@example.com`;
    const res = await start(ca.token, setup.id, { companyName: 'Bharat Stores', clientEmail }).expect(201);
    expect(res.body.start).toMatchObject({ status: 'waiting', clientEmail, companyName: 'Bharat Stores', orgId: null });
    const row = await bypass(() => platformPrisma.companyStart.findUniqueOrThrow({ where: { id: res.body.start.id } }));
    expect(row).toMatchObject({ source: 'setup', setupId: setup.id, createdByUserId: ca.userId, status: 'waiting' });
    expect(row.tokenHash).toBeTruthy();
    expect(row.tokenHash).not.toBe(res.body.devToken);
    const mail = await bypass(() => platformPrisma.emailOutbox.findFirst({ where: { toEmail: clientEmail, templateKey: 'company_start.invite' } }));
    expect(mail?.bodyText).toContain('set up Bharat Stores for you on');
    expect(mail?.bodyText).toContain('Prove this email to take it over.');
    expect(await bypass(() => platformPrisma.org.count({ where: { name: 'Bharat Stores', createdBy: { email: clientEmail } } }))).toBe(0);
    expect(await bypass(() => platformPrisma.user.count({ where: { email: clientEmail } }))).toBe(0);
    const list = await request(app).get('/api/accounts/client-starts').set(bearer(ca.token)).expect(200);
    expect(list.body.starts.map((s: any) => s.id)).toContain(res.body.start.id);
  }, SLOW);

  it('AE2: the client proves the email, owns the company with the setup applied, and the CA gets outside access', async () => {
    const { ca, setup } = await caWithSetup('ae2');
    const clientEmail = `client.ae2.${rnd()}@example.com`;
    const res = await start(ca.token, setup.id, { companyName: `Client AE2 ${rnd()}`, clientEmail }).expect(201);
    const token = res.body.devToken as string;

    const preview = await request(app).post('/api/company-starts/preview').send({ token }).expect(200);
    expect(preview.body).toMatchObject({ email: clientEmail, hasLogin: false, startedBy: 'ae2 owner' });

    const accepted = await request(app).post('/api/company-starts/accept').send({ token, fullName: 'Client Person', password: 'Sunrise#Ledger42' }).expect(200);
    const orgId = accepted.body.orgId as string;
    const client = await bypass(() => platformPrisma.user.findFirstOrThrow({ where: { email: clientEmail } }));
    expect(client.emailVerifiedAt).toBeTruthy();
    expect(client.accountId).not.toBe(ca.accountId);
    const org = await bypass(() => platformPrisma.org.findUniqueOrThrow({ where: { id: orgId } }));
    expect(org.accountId).toBe(client.accountId);
    const ownerRow = await bypass(() => platformPrisma.accountMembership.findFirst({ where: { accountId: client.accountId, userId: client.id } }));
    expect(ownerRow?.role).toBe('OWNER');
    const sub = await bypass(() => platformPrisma.subscription.findFirst({ where: { accountId: client.accountId } }));
    expect(sub?.status).toBe('trialing');

    expect(await peoplePrisma.department.count({ where: { orgId, name: 'Accounts desk' } })).toBe(1);
    expect(await peoplePrisma.leaveType.count({ where: { orgId, name: 'Casual leave' } })).toBe(1);

    const access = await bypass(() => platformPrisma.outsideAccess.findFirst({ where: { orgId, userId: ca.userId } }));
    expect(access).toMatchObject({ status: 'ACTIVE', homeAccountId: ca.accountId, accountId: client.accountId, apps: null });
    expect(await bypass(() => platformPrisma.userOrgMembership.count({ where: { orgId, userId: ca.userId } }))).toBe(1);
    /* The CA holds the Accountant role only; Owner stays with the client. */
    const caRoles = await bypass(() =>
      platformPrisma.userRoleAssignment.findMany({ where: { orgId, userId: ca.userId }, select: { role: { select: { name: true } } } }),
    );
    expect(caRoles.map((r) => r.role.name)).toEqual(['Accountant']);

    const row = await bypass(() => platformPrisma.companyStart.findUniqueOrThrow({ where: { id: res.body.start.id } }));
    expect(row).toMatchObject({ status: 'done', orgId, tokenHash: null });

    /* The link works once. */
    await request(app).post('/api/company-starts/accept').send({ token, fullName: 'Again', password: 'Sunrise#Ledger42' }).expect(404);
  }, SLOW);

  it('refuses a wrong or expired link', async () => {
    const { ca, setup } = await caWithSetup('bad');
    await request(app).post('/api/company-starts/preview').send({ token: 'not-a-token' }).expect(404);
    const res = await start(ca.token, setup.id, { companyName: 'Late Traders', clientEmail: `client.late.${rnd()}@example.com` }).expect(201);
    await bypass(() => platformPrisma.companyStart.update({ where: { id: res.body.start.id }, data: { expiresAt: new Date(Date.now() - 1000) } }));
    await request(app).post('/api/company-starts/preview').send({ token: res.body.devToken }).expect(410);
    await request(app).post('/api/company-starts/accept').send({ token: res.body.devToken, fullName: 'Late', password: 'Sunrise#Ledger42' }).expect(410);
  }, SLOW);

  it('cancel ends the link; resend replaces it', async () => {
    const { ca, setup } = await caWithSetup('cancel');
    const res = await start(ca.token, setup.id, { companyName: 'Gone Traders', clientEmail: `client.gone.${rnd()}@example.com` }).expect(201);
    const again = await request(app).post(`/api/accounts/client-starts/${res.body.start.id}/resend`).set(bearer(ca.token)).expect(200);
    await request(app).post('/api/company-starts/preview').send({ token: res.body.devToken }).expect(404);
    await request(app).post('/api/company-starts/preview').send({ token: again.body.devToken }).expect(200);
    await request(app).post(`/api/accounts/client-starts/${res.body.start.id}/cancel`).set(bearer(ca.token)).expect(200);
    await request(app).post('/api/company-starts/preview').send({ token: again.body.devToken }).expect(404);
    const list = await request(app).get('/api/accounts/client-starts').set(bearer(ca.token)).expect(200);
    expect(list.body.starts.map((s: any) => s.id)).not.toContain(res.body.start.id);
  }, SLOW);

  it('only the account’s owner or administrator starts a client, and only from their own setups', async () => {
    const { ca, setup } = await caWithSetup('who');
    const member = await bypass(() =>
      platformPrisma.user.create({ data: { accountId: ca.accountId, email: `cs.member.${rnd()}@example.com`, fullName: 'Member', passwordHash: 'x', isActive: true } })
    );
    await bypass(() => platformPrisma.accountMembership.create({ data: { accountId: ca.accountId, userId: member.id, role: 'MEMBER' } }));
    const memberToken = jwt.sign({ userId: member.id, accountId: ca.accountId }, process.env.JWT_SECRET || 'dev-secret');
    await start(memberToken, setup.id, { companyName: 'Nope', clientEmail: `client.no.${rnd()}@example.com` }).expect((r) => expect([401, 403]).toContain(r.status));

    const other = await owner('other');
    await start(other.token, setup.id, { companyName: 'Nope', clientEmail: `client.no.${rnd()}@example.com` }).expect(404);
  }, SLOW);
});
