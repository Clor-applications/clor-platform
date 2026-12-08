import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';

/**
 * Compliance plugin, period locks (docs/platform/PLUGINS-PLAN.md): with
 * Compliance on, a locked payroll period or a closed attendance month reopens
 * only on a request that says why and that a second person approves. Without
 * it, nothing changes.
 */
const { buildApp } = await import('../app.js');
const { platformPrisma } = await import('../utils/platformPrisma.js');
const { payrollPrisma } = await import('../utils/payrollPrisma.js');
const { peoplePrisma, peopleWrite } = await import('../utils/peoplePrisma.js');
const { outsideTenant } = await import('../utils/tenantScope.js');
const { setSubscription } = await import('../services/subscriptions.js');

const app = buildApp().listen(0, '127.0.0.1');
afterAll(async () => {
  await new Promise((done) => app.close(done));
});

const rnd = () => Math.random().toString(36).slice(2, 8);
type Ctx = { token: string; orgId: string; branchId: string; userId: string; accountId: string };
const at = (c: Ctx) => ({ Authorization: `Bearer ${c.token}`, 'x-org-id': c.orgId, 'x-branch-id': c.branchId });
const get = (c: Ctx, p: string) => request(app).get(`/api/orgs/${c.orgId}${p}`).set(at(c));
const post = (c: Ctx, p: string, b: unknown = {}) => request(app).post(`/api/orgs/${c.orgId}${p}`).set(at(c)).send(b as object);

async function owner(): Promise<Ctx> {
  const email = `cmp.${Date.now()}.${rnd()}@example.com`;
  const signup = await request(app).post('/api/auth/signup').send({ email, password: 'Passw0rd!23', name: 'Asha Owner' }).expect(200);
  const setup = await request(app).post('/api/auth/setup-company').set('Authorization', `Bearer ${signup.body.token}`).send({ companyName: `Cmp Co ${rnd()}`, state: 'Karnataka' }).expect(200);
  const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${signup.body.token}`).expect(200);
  const orgId = setup.body.company.orgId;
  const ctx: Ctx = { token: signup.body.token, orgId, branchId: setup.body.branch.id, userId: me.body.user.id, accountId: me.body.orgs.find((o: any) => o.orgId === orgId).accountId };
  return ctx;
}
async function colleague(boss: Ctx, name: string, permissions: string[]): Promise<Ctx> {
  const role = await post(boss, '/roles', { name: `Role ${rnd()}`, roleType: 'CUSTOM', permissions: [] }).expect(201);
  await request(app).put(`/api/orgs/${boss.orgId}/roles/${role.body.role.id}/permissions`).set(at(boss)).send({ permissions }).expect(200);
  const email = `${name.toLowerCase()}.${Date.now()}.${rnd()}@example.com`;
  const user = await request(app).post('/api/users').set(at(boss)).send({ email, fullName: name, password: 'Passw0rd!23', orgIds: [boss.orgId], branchIdsByOrg: { [boss.orgId]: [boss.branchId] } }).expect(201);
  await post(boss, `/users/${user.body.user.id}/roles`, { roleId: role.body.role.id, branchId: null }).expect(201);
  const login = await request(app).post('/api/auth/login').send({ email, password: 'Passw0rd!23' }).expect(200);
  return { token: login.body.token, orgId: boss.orgId, branchId: boss.branchId, userId: user.body.user.id, accountId: boss.accountId };
}
const subscribe = (c: Ctx, codes: string[]) => setSubscription(c.accountId, { apps: codes.map((appCode) => ({ appCode })), status: 'active' });

async function lockedPeriod(c: Ctx, name = `Apr ${rnd()}`) {
  return payrollPrisma.payrollPeriod.create({ data: { accountId: c.accountId, orgId: c.orgId, name, startDate: '2026-04-01', endDate: '2026-04-30', isLocked: true, status: 'CLOSED', createdByUserId: c.userId } });
}
async function closedMonth(c: Ctx, month = '2026-03') {
  await peopleWrite(c.orgId, () => peoplePrisma.attendanceMonthLock.create({ data: { accountId: c.accountId, orgId: c.orgId, month, lockedByUserId: c.userId } }));
  return month;
}

const PAYROLL_DECIDER = ['PAYROLL::Payroll Settings::VIEW', 'PAYROLL::Payroll Settings::EDIT', 'PAYROLL::Payroll Runs::VIEW', 'PAYROLL::Payroll Runs::APPROVE'];
const PAYROLL_ASKER = ['PAYROLL::Payroll Settings::VIEW', 'PAYROLL::Payroll Settings::EDIT'];

let boss: Ctx;
let ravi: Ctx;
let meena: Ctx;
beforeAll(async () => {
  boss = await owner();
  await subscribe(boss, ['payroll', 'people', 'attendance', 'compliance']);
  await request(app).put(`/api/orgs/${boss.orgId}/features`).set(at(boss)).send({ features: { payroll: true, people: true, attendance: true } }).expect(200);
  ravi = await colleague(boss, 'Ravi', PAYROLL_ASKER);
  meena = await colleague(boss, 'Meena', PAYROLL_DECIDER);
});

describe('with Compliance on', () => {
  it('refuses a direct reopen of a payroll period or attendance month', async () => {
    const p = await lockedPeriod(boss);
    const r = await post(boss, `/payroll/periods/${p.id}/lock`, { locked: false }).expect(409);
    expect(r.body.code).toBe('REOPEN_NEEDS_APPROVAL');
    const m = await closedMonth(boss, '2026-02');
    const a = await post(boss, `/attendance/months/${m}/reopen`, { reason: 'A wrong punch to fix' }).expect(409);
    expect(a.body.code).toBe('REOPEN_NEEDS_APPROVAL');
    expect((await payrollPrisma.payrollPeriod.findUniqueOrThrow({ where: { id: p.id } })).isLocked).toBe(true);
  });

  it('reopens a payroll period when a second person approves, and keeps the record', async () => {
    const p = await lockedPeriod(boss);
    const short = await post(ravi, '/compliance/reopen-requests', { kind: 'PAYROLL_PERIOD', subjectId: p.id, reason: 'fix' }).expect(400);
    expect(short.body.code).toBe('INVALID');
    const ask = await post(ravi, '/compliance/reopen-requests', { kind: 'PAYROLL_PERIOD', subjectId: p.id, reason: 'Arrears for two people were missed' }).expect(201);
    const id = ask.body.request.id;
    await post(boss, '/compliance/reopen-requests', { kind: 'PAYROLL_PERIOD', subjectId: p.id, reason: 'Asking a second time for this period' }).expect(409);

    /* Ravi may ask but not decide; nobody decides their own request. */
    await post(ravi, `/compliance/reopen-requests/${id}/approve`).expect(403);
    await post(meena, `/compliance/reopen-requests/${id}/approve`, { note: 'Checked the arrears list' }).expect(200);
    expect((await payrollPrisma.payrollPeriod.findUniqueOrThrow({ where: { id: p.id } })).isLocked).toBe(false);
    await post(boss, `/compliance/reopen-requests/${id}/approve`).expect(409);

    const reg = await get(meena, '/compliance/locks').expect(200);
    const row = reg.body.requests.find((x: any) => x.id === id);
    expect(row).toMatchObject({ status: 'APPROVED', reason: 'Arrears for two people were missed', requestedBy: { name: 'Ravi' }, decidedBy: { name: 'Meena' }, decisionNote: 'Checked the arrears list' });
    expect(reg.body.can.PAYROLL_PERIOD).toEqual({ view: true, ask: true, decide: true });
    const audit = await outsideTenant('test', () => platformPrisma.auditLog.findMany({ where: { orgId: boss.orgId, entityId: p.id, action: 'UNLOCK' } }));
    expect(audit).toHaveLength(1);
    expect(JSON.parse(audit[0].metadata || '{}')).toMatchObject({ reopenRequestId: id, requestedByUserId: ravi.userId, approvedByUserId: meena.userId });
  });

  it('does not let the asker approve their own request', async () => {
    const p = await lockedPeriod(boss);
    const ask = await post(meena, '/compliance/reopen-requests', { kind: 'PAYROLL_PERIOD', subjectId: p.id, reason: 'A bonus line was wrong' }).expect(201);
    const r = await post(meena, `/compliance/reopen-requests/${ask.body.request.id}/approve`).expect(403);
    expect(r.body.code).toBe('SAME_PERSON');
  });

  it('a refusal needs a note and leaves the period closed; the asker can withdraw instead', async () => {
    const p = await lockedPeriod(boss);
    const ask = await post(ravi, '/compliance/reopen-requests', { kind: 'PAYROLL_PERIOD', subjectId: p.id, reason: 'Wrong bank account on a slip' }).expect(201);
    await post(meena, `/compliance/reopen-requests/${ask.body.request.id}/refuse`, {}).expect(400);
    await post(meena, `/compliance/reopen-requests/${ask.body.request.id}/refuse`, { note: 'Fix it next month as an adjustment' }).expect(200);
    expect((await payrollPrisma.payrollPeriod.findUniqueOrThrow({ where: { id: p.id } })).isLocked).toBe(true);

    const again = await post(ravi, '/compliance/reopen-requests', { kind: 'PAYROLL_PERIOD', subjectId: p.id, reason: 'Asking again with the bank letter' }).expect(201);
    await post(meena, `/compliance/reopen-requests/${again.body.request.id}/withdraw`).expect(403);
    await post(ravi, `/compliance/reopen-requests/${again.body.request.id}/withdraw`).expect(200);
  });

  it('reopens an attendance month on approval', async () => {
    const m = await closedMonth(boss, '2026-01');
    const asker = await colleague(boss, 'Kiran', ['ATTENDANCE::Attendance Records::VIEW', 'ATTENDANCE::Attendance Records::EDIT']);
    const ask = await post(asker, '/compliance/reopen-requests', { kind: 'ATTENDANCE_MONTH', subjectId: m, reason: 'A reader was offline for three days' }).expect(201);
    await post(boss, `/compliance/reopen-requests/${ask.body.request.id}/approve`).expect(200);
    expect(await peoplePrisma.attendanceMonthLock.count({ where: { orgId: boss.orgId, month: m } })).toBe(0);
  });

  it('refuses asking about a period that is not closed', async () => {
    const r = await post(boss, '/compliance/reopen-requests', { kind: 'ATTENDANCE_MONTH', subjectId: '2025-06', reason: 'Nothing is closed in this month' }).expect(409);
    expect(r.body.code).toBe('NOT_CLOSED');
  });
});

describe('without Compliance', () => {
  it('answers 402 and leaves the direct reopen as it was', async () => {
    const c = await owner();
    await subscribe(c, ['payroll', 'people', 'attendance']);
    await request(app).put(`/api/orgs/${c.orgId}/features`).set(at(c)).send({ features: { payroll: true, people: true, attendance: true } }).expect(200);
    const r = await get(c, '/compliance/locks').expect(402);
    expect(r.body.code).toBe('APP_NOT_SUBSCRIBED');
    const p = await lockedPeriod(c);
    await post(c, `/payroll/periods/${p.id}/lock`, { locked: false }).expect(200);
    expect((await payrollPrisma.payrollPeriod.findUniqueOrThrow({ where: { id: p.id } })).isLocked).toBe(false);
  });
});
