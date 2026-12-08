import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';

/**
 * The move-to-CLOR undo record (plan U2, KTD3, R5): every step that writes is
 * remembered as a batch and can be undone for 24 hours, until the first
 * regular payroll is approved, once, and never over somebody's later edit.
 * Proven through the year-to-date kind against PayrollOpeningYtd.
 */

const { buildApp } = await import('../app.js');
const { payrollPrisma } = await import('../utils/payrollPrisma.js');
const { platformPrisma } = await import('../utils/platformPrisma.js');
const { outsideTenant } = await import('../utils/tenantScope.js');
const { recordSwitchBatch } = await import('../services/payroll/switchUndo.js');

const app = buildApp().listen(0, '127.0.0.1');
afterAll(async () => {
  await new Promise((done) => app.close(done));
  await payrollPrisma.$disconnect();
});

const rnd = () => Math.random().toString(36).slice(2, 8);
type Ctx = { token: string; orgId: string; branchId: string; accountId: string; userId: string; email: string };
const at = (c: { token: string; orgId: string; branchId: string }) => ({ Authorization: `Bearer ${c.token}`, 'x-org-id': c.orgId, 'x-branch-id': c.branchId });

async function company(label: string): Promise<Ctx> {
  const email = `su.${label}.${Date.now()}.${rnd()}@example.com`;
  const signup = await request(app).post('/api/auth/signup').send({ email, password: 'Passw0rd!23', name: `${label} owner` }).expect(200);
  const setup = await request(app).post('/api/auth/setup-company').set('Authorization', `Bearer ${signup.body.token}`).send({ companyName: `SU ${label} ${Date.now()}-${rnd()}`, state: 'Karnataka' }).expect(200);
  const claims = jwt.decode(signup.body.token) as any;
  const c = { token: signup.body.token, orgId: setup.body.company.orgId, branchId: setup.body.branch.id, accountId: claims.accountId, userId: claims.userId, email };
  await request(app).put(`/api/orgs/${c.orgId}/features`).set(at(c)).send({ features: { payroll: true } }).expect(200);
  return c;
}

/** A person of the same company holding only the permissions given. */
async function member(owner: Ctx, keys: string[]) {
  const role = await request(app).post(`/api/orgs/${owner.orgId}/roles`).set(at(owner)).send({ name: `SU ${rnd()}`, roleType: 'CUSTOM', permissions: keys }).expect(201);
  const email = `su.member.${Date.now()}.${rnd()}@example.com`;
  const user = await request(app).post('/api/users').set(at(owner)).send({ email, fullName: 'Clerk', password: 'Passw0rd!23', orgIds: [owner.orgId], branchIdsByOrg: { [owner.orgId]: [owner.branchId] } }).expect(201);
  await request(app).post(`/api/orgs/${owner.orgId}/users/${user.body.user.id}/roles`).set(at(owner)).send({ roleId: role.body.role.id, branchId: null }).expect(201);
  const login = await request(app).post('/api/auth/login').send({ emailOrUsername: email, password: 'Passw0rd!23' }).expect(200);
  return { token: login.body.token as string, orgId: owner.orgId, branchId: owner.branchId };
}

/** The firm's accountant let into the client with the client's owner role and these apps. */
async function accountant(client: Ctx, apps: string[]) {
  const firm = await company('firm');
  await outsideTenant('test: the accountant confirmed their address', () => platformPrisma.user.update({ where: { id: firm.userId }, data: { emailVerifiedAt: new Date() } }));
  await request(app)
    .post('/api/users')
    .set(at(client))
    .send({ email: firm.email, fullName: 'Firm accountant', password: 'Irrelevant!23', orgIds: [client.orgId], branchIdsByOrg: { [client.orgId]: [client.branchId] }, outsideAccess: { apps } })
    .expect(201);
  const role = await outsideTenant('test', () => platformPrisma.role.findFirst({ where: { orgId: client.orgId }, select: { id: true } }));
  await request(app).post(`/api/orgs/${client.orgId}/users/${firm.userId}/roles`).set(at(client)).send({ roleId: role!.id }).expect(201);
  const token = (await request(app).post('/api/auth/login').send({ email: firm.email, password: 'Passw0rd!23' }).expect(200)).body.token as string;
  return { token, orgId: client.orgId, branchId: client.branchId, userId: firm.userId };
}

const FY = '2026-27';
/** A recorded year-to-date import: one row created, one row changed from 1000 to 5000. */
async function ytdBatch(c: Ctx, opts: { ageHours?: number } = {}) {
  const base = { accountId: c.accountId, orgId: c.orgId, financialYear: FY, createdByUserId: c.userId, updatedByUserId: c.userId };
  const existing = await payrollPrisma.payrollOpeningYtd.create({ data: { ...base, employeeId: `emp-${rnd()}`, grossPay: 1000, tds: 100 } });
  const before = { grossPay: '1000', tds: '100' };
  const changed = await payrollPrisma.payrollOpeningYtd.update({ where: { id: existing.id }, data: { grossPay: 5000, tds: 500 } });
  const created = await payrollPrisma.payrollOpeningYtd.create({ data: { ...base, employeeId: `emp-${rnd()}`, grossPay: 2000 } });
  const fakeReq: any = { tenant: { accountId: c.accountId, orgId: c.orgId, branchId: c.branchId }, auth: { userId: c.userId } };
  const batch = await recordSwitchBatch(fakeReq, {
    kind: 'ytd',
    createdIds: [{ id: created.id, updatedAt: created.updatedAt.toISOString() }],
    updated: [{ table: 'PayrollOpeningYtd', id: changed.id, before, updatedAt: changed.updatedAt.toISOString() }],
  });
  if (opts.ageHours) {
    await payrollPrisma.payrollImportBatch.update({ where: { id: batch.id }, data: { createdAt: new Date(Date.now() - opts.ageHours * 3_600_000) } });
  }
  return { batch, createdId: created.id, changedId: changed.id };
}

const undo = (who: { token: string; orgId: string; branchId: string }, id: string) => request(app).post(`/api/orgs/${who.orgId}/payroll/switch/batches/${id}/undo`).set(at(who));
const state = (who: { token: string; orgId: string; branchId: string }) => request(app).get(`/api/orgs/${who.orgId}/payroll/switch`).set(at(who));

let owner: Ctx;
beforeAll(async () => {
  owner = await company('owner');
});

describe('switch undo', () => {
  it('undone within 24 hours restores earlier values and removes created rows', async () => {
    const { batch, createdId, changedId } = await ytdBatch(owner);
    const s = await state(owner).expect(200);
    expect(s.body.steps.map((x: any) => x.key)).toEqual(['people', 'salaries', 'ytd', 'check']);
    expect(s.body.steps.find((x: any) => x.key === 'ytd')).toMatchObject({ status: 'done', lastBatch: { id: batch.id, canUndo: true } });

    const res = await undo(owner, batch.id).expect(200);
    expect(res.body).toMatchObject({ restored: 1, removed: 1, skipped: [] });
    const changed = await payrollPrisma.payrollOpeningYtd.findUnique({ where: { id: changedId } });
    expect(Number(changed!.grossPay)).toBe(1000);
    expect(Number(changed!.tds)).toBe(100);
    const created = await payrollPrisma.payrollOpeningYtd.findUnique({ where: { id: createdId } });
    expect(created!.deletedAt).not.toBeNull();
    const after = await state(owner).expect(200);
    expect(after.body.steps.find((x: any) => x.key === 'ytd')).toMatchObject({ status: 'undone', lastBatch: { id: batch.id, canUndo: false } });
  });

  it('refuses undo after 24 hours with the reason (AE7)', async () => {
    const { batch } = await ytdBatch(owner, { ageHours: 30 });
    const res = await undo(owner, batch.id).expect(409);
    expect(res.body.code).toBe('UNDO_WINDOW_CLOSED');
    expect(res.body.error).toMatch(/24 hours/);
  });

  it('refuses undo once the first regular payroll is approved (AE7)', async () => {
    const c = await company('approved');
    const { batch } = await ytdBatch(c);
    /* An approved off-cycle run does not close the window; a regular one does. */
    await payrollPrisma.payrollRun.create({ data: { accountId: c.accountId, orgId: c.orgId, number: `R-${rnd()}`, periodId: `p-${rnd()}`, payrollDate: '2026-09-30', createdByUserId: c.userId, status: 'APPROVED', kind: 'OFF_CYCLE' } });
    expect((await state(c).expect(200)).body.batches[0].canUndo).toBe(true);
    await payrollPrisma.payrollRun.create({ data: { accountId: c.accountId, orgId: c.orgId, number: `R-${rnd()}`, periodId: `p-${rnd()}`, payrollDate: '2026-09-30', createdByUserId: c.userId, status: 'PAID', kind: 'REGULAR' } });
    const res = await undo(c, batch.id).expect(409);
    expect(res.body.code).toBe('UNDO_AFTER_APPROVED_RUN');
    expect(res.body.error).toMatch(/approved/i);
  });

  it('two undo requests at once undo the batch only once', async () => {
    const { batch } = await ytdBatch(owner);
    const [a, b] = await Promise.all([undo(owner, batch.id), undo(owner, batch.id)]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const loser = a.status === 409 ? a : b;
    expect(loser.body.code).toBe('ALREADY_UNDONE');
  });

  it('leaves a row edited since the import alone and lists it', async () => {
    const { batch, changedId, createdId } = await ytdBatch(owner);
    await new Promise((r) => setTimeout(r, 5));
    await payrollPrisma.payrollOpeningYtd.update({ where: { id: changedId }, data: { grossPay: 7777 } });
    const res = await undo(owner, batch.id).expect(200);
    expect(res.body.restored).toBe(0);
    expect(res.body.removed).toBe(1);
    expect(res.body.skipped).toEqual([{ table: 'PayrollOpeningYtd', id: changedId, reason: expect.stringMatching(/changed/i) }]);
    expect(Number((await payrollPrisma.payrollOpeningYtd.findUnique({ where: { id: changedId } }))!.grossPay)).toBe(7777);
    expect((await payrollPrisma.payrollOpeningYtd.findUnique({ where: { id: createdId } }))!.deletedAt).not.toBeNull();
  });

  it('records who ran and who undid it, with their access, in the batch and the audit log', async () => {
    const c = await company('audit');
    const ca = await accountant(c, ['payroll']);
    const { batch } = await ytdBatch(c);
    expect(batch).toMatchObject({ actorUserId: c.userId, actorAccess: 'member', actorGrantId: null });
    await undo(ca, batch.id).expect(200);
    const row = await payrollPrisma.payrollImportBatch.findUnique({ where: { id: batch.id } });
    expect(row).toMatchObject({ undoneByUserId: ca.userId, undoneByAccess: 'outside' });
    expect(row!.undoneByGrantId).toEqual(expect.any(String));
    const logs = await outsideTenant('test: audit', () => platformPrisma.auditLog.findMany({ where: { orgId: c.orgId, entity: 'PAYROLL_SWITCH_BATCH', entityId: batch.id }, orderBy: { createdAt: 'asc' } }));
    expect(logs.map((l) => l.action)).toEqual(['CREATE', 'UNDO']);
    expect(logs[0].createdByUserId).toBe(c.userId);
    expect(JSON.parse(logs[0].metadata!)).toMatchObject({ access: 'member', kind: 'ytd' });
    expect(logs[1].createdByUserId).toBe(ca.userId);
    expect(JSON.parse(logs[1].metadata!)).toMatchObject({ access: 'outside', grantId: row!.undoneByGrantId });
  });

  it('a CA whose grant lacks payroll cannot open the path (AE4)', async () => {
    const c = await company('nopay');
    const ca = await accountant(c, ['accounting']);
    const res = await state(ca);
    expect(res.status).toBe(403);
    expect(res.body.error).toEqual(expect.any(String));
  });

  it('a person without payroll settings rights is refused with a reason, not given an empty page', async () => {
    const viewer = await member(owner, ['PAYROLL::Payroll Settings::VIEW']);
    expect((await state(viewer)).status).toBe(200);
    const { batch } = await ytdBatch(owner);
    const r = await undo(viewer, batch.id);
    expect(r.status).toBe(403);
    expect(r.body.error).toEqual(expect.any(String));
    const nobody = await member(owner, ['PAYROLL::Payroll Runs::VIEW']);
    const s = await state(nobody);
    expect(s.status).toBe(403);
    expect(s.body.error).toEqual(expect.any(String));
  });

  it('never undoes another company’s batch', async () => {
    const other = await company('other');
    const { batch } = await ytdBatch(owner);
    await undo(other, batch.id).expect(404);
  });
});
