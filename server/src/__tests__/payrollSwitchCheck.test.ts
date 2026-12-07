import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';

/**
 * The first-run check of Move your payroll to CLOR (plan U6, R10–R12, AE1,
 * AE2, KTD5, KTD9): the register's month is worked out again as an unpaid
 * test run, compared line by line, and the company's first payroll is not
 * approved until each difference is fixed or accepted with a note.
 */

const { buildApp } = await import('../app.js');
const { payrollPrisma } = await import('../utils/payrollPrisma.js');
const { compareRegister } = await import('../services/payroll/switchCheck.js');

const app = buildApp().listen(0, '127.0.0.1');
afterAll(async () => {
  await new Promise((done) => app.close(done));
});

const rnd = () => Math.random().toString(36).slice(2, 8);
type Ctx = { token: string; orgId: string; branchId: string; accountId: string; userId: string };
const at = (c: Ctx) => ({ Authorization: `Bearer ${c.token}`, 'x-org-id': c.orgId, 'x-branch-id': c.branchId });
const pay = (c: Ctx, path: string, body?: unknown) => request(app).post(`/api/orgs/${c.orgId}/payroll${path}`).set(at(c)).send(body as any);
const get = (c: Ctx, path: string) => request(app).get(`/api/orgs/${c.orgId}/payroll${path}`).set(at(c));
const MONTH = '2026-11';

async function company(): Promise<Ctx> {
  const email = `sck.${Date.now()}.${rnd()}@example.com`;
  const signup = await request(app).post('/api/auth/signup').send({ email, password: 'Passw0rd!23', name: 'Owner' }).expect(200);
  const setup = await request(app).post('/api/auth/setup-company').set('Authorization', `Bearer ${signup.body.token}`).send({ companyName: `SCK Co ${rnd()}`, state: 'Karnataka' }).expect(200);
  const claims = jwt.decode(signup.body.token) as any;
  const c = { token: signup.body.token, orgId: setup.body.company.orgId, branchId: setup.body.branch.id, accountId: claims.accountId, userId: claims.userId };
  await request(app).put(`/api/orgs/${c.orgId}/features`).set(at(c)).send({ features: { payroll: true } }).expect(200);
  return c;
}

/** One person on basic = monthly CTC (₹30,000), periods for the register's month and the next. */
async function setUp(c: Ctx) {
  const basic = await pay(c, '/components', { name: 'Basic', code: 'BASIC', type: 'EARNING', calculationMethod: 'PERCENTAGE', percentage: 100, calculationBase: 'MONTHLY_CTC', displayOrder: 1 }).expect(201);
  const structure = await pay(c, '/structures', { name: `Staff ${rnd()}`, frequency: 'MONTHLY', effectiveFrom: '2026-01-01', status: 'ACTIVE', components: [{ componentId: basic.body.component.id, displayOrder: 1 }] }).expect(201);
  const code = `K${rnd().toUpperCase()}`;
  const person = await pay(c, '/employees', { name: 'Check Person', code, dateOfJoining: '2026-01-01', status: 'ACTIVE', payroll: { payrollStatus: 'IN_PAYROLL', taxRegime: 'NEW' } }).expect(201);
  const employeeId = person.body.employee.id as string;
  await pay(c, '/assignments', { employeeId, structureId: structure.body.structure.id, effectiveFrom: '2026-01-01', annualCtc: 360_000 }).expect(201);
  const dec = await pay(c, '/periods', { name: `Dec ${rnd()}`, startDate: '2026-12-01', endDate: '2026-12-31', paymentDate: '2026-12-31' }).expect(201);
  return { employeeId, code, decPeriodId: dec.body.period.id as string };
}

/** What the Salaries step stores: the register and the switch flags. */
async function storeRegister(c: Ctx, rows: any[]) {
  await payrollPrisma.switchRegister.upsert({ where: { orgId: c.orgId }, create: { accountId: c.accountId, orgId: c.orgId, month: MONTH, rows }, update: { rows, month: MONTH } });
  await payrollPrisma.payrollSetting.upsert({
    where: { orgId: c.orgId },
    create: { accountId: c.accountId, orgId: c.orgId, updatedByUserId: c.userId, switchState: { registerStored: true, registerMonth: MONTH } },
    update: { switchState: { registerStored: true, registerMonth: MONTH } },
  });
}

async function realRunInReview(c: Ctx, periodId: string) {
  const run = await pay(c, '/runs', { periodId }).expect(201);
  const id = run.body.run.id as string;
  await pay(c, `/runs/${id}/calculate`).expect(200);
  await pay(c, `/runs/${id}/submit-review`).expect(200);
  return id;
}

describe('compareRegister: likely reasons', () => {
  const slip = (lines: any[], gross: number, net: number) => ({ employeeId: 'e1', employeeCode: 'A1', name: 'Asha', gross, net, lines });
  it('a gap under ₹1 is rounding (AE2)', () => {
    const d = compareRegister([{ employeeId: 'e1', employeeCode: 'A1', lines: { BASIC: 10000.4 }, gross: 10000.4, net: 10000.4 }], [slip([{ code: 'BASIC', name: 'Basic', type: 'EARNING', amount: 10000, fullAmount: null }], 10000, 10000)]);
    expect(d.find((x) => x.component === 'BASIC')).toMatchObject({ reason: 'rounding', register: 10000.4, clor: 10000, difference: -0.4 });
  });
  it('a line whose full amount matches the register is a mid-month joiner', () => {
    const d = compareRegister([{ employeeId: 'e1', employeeCode: 'A1', lines: { BASIC: 30000 }, gross: 30000, net: 30000 }], [slip([{ code: 'BASIC', name: 'Basic', type: 'EARNING', amount: 15000, fullAmount: 30000 }], 15000, 15000)]);
    expect(d.find((x) => x.component === 'BASIC')!.reason).toBe('mid-month joiner');
    expect(d.find((x) => x.component === 'NET')!.reason).toBe('mid-month joiner');
  });
  it('a component on one side only is a missing component', () => {
    const d = compareRegister([{ employeeId: 'e1', employeeCode: 'A1', lines: { BASIC: 10000, CONVEYANCE: 1600 } }], [slip([{ code: 'BASIC', name: 'Basic', type: 'EARNING', amount: 10000, fullAmount: null }], 10000, 10000)]);
    expect(d).toEqual([expect.objectContaining({ component: 'CONVEYANCE', reason: 'missing component', register: 1600, clor: null })]);
  });
  it('anything else gives no reason; people on one side only are differences', () => {
    const d = compareRegister(
      [{ employeeId: 'e1', employeeCode: 'A1', lines: { BASIC: 10000 } }, { employeeCode: 'GONE', lines: { BASIC: 5000 }, net: 5000 }],
      [slip([{ code: 'BASIC', name: 'Basic', type: 'EARNING', amount: 9000, fullAmount: null }], 9000, 9000), { employeeId: 'e2', employeeCode: 'NEW', name: 'New', gross: 1, net: 1, lines: [] }]
    );
    expect(d.find((x) => x.component === 'BASIC')!.reason).toBeNull();
    expect(d.filter((x) => x.component === 'PERSON').map((x) => x.employeeCode).sort()).toEqual(['GONE', 'NEW']);
  });
});

describe('switch: first-run check and approval guard', () => {
  let c: Ctx;
  let s: Awaited<ReturnType<typeof setUp>>;
  let testRunId = '';
  let realId = '';
  beforeAll(async () => {
    c = await company();
    s = await setUp(c);
  }, 120_000);

  it('with a stored register but no check yet, approving a real run is refused', async () => {
    await storeRegister(c, [{ employeeId: s.employeeId, employeeCode: s.code, lines: { BASIC: 30000 }, gross: 30000, net: 30012 }]);
    realId = await realRunInReview(c, s.decPeriodId);
    const r = await pay(c, `/runs/${realId}/approve`).expect(409);
    expect(r.body.code).toBe('SWITCH_CHECK_NEEDED');
    expect(r.body.error).toMatch(/Move your payroll to CLOR/);
  }, 60_000);

  it('AE1: a ₹12 net pay gap is listed and blocks approval until accepted with a note', async () => {
    const r = await pay(c, '/switch/check/run').expect(200);
    testRunId = r.body.run.id;
    expect(r.body).toMatchObject({ current: true, total: 1, open: 1 });
    expect(r.body.differences[0]).toMatchObject({ component: 'NET', register: 30012, clor: 30000, difference: -12, reason: null, accepted: null });
    /* The test run is not a payroll. */
    const list = await get(c, '/runs').expect(200);
    expect(list.body.runs.map((x: any) => x.id)).not.toContain(testRunId);

    expect((await pay(c, `/runs/${realId}/approve`).expect(409)).body.code).toBe('SWITCH_CHECK_OPEN');
    const key = encodeURIComponent(r.body.differences[0].key);
    expect((await pay(c, `/switch/check/differences/${key}/accept`, { note: '  ' }).expect(400)).body.code).toBe('NOTE_NEEDED');
    const ok = await pay(c, `/switch/check/differences/${key}/accept`, { note: 'Old system added a ₹12 canteen refund by hand.' }).expect(200);
    expect(ok.body.open).toBe(0);
    expect(ok.body.differences[0].accepted).toMatchObject({ note: 'Old system added a ₹12 canteen refund by hand.' });
  }, 60_000);

  it('recalculating makes earlier acceptances stale, and the check runs again', async () => {
    const before = await get(c, '/switch/check').expect(200);
    expect(before.body.current).toBe(true);
    /* Calculated again by itself: the stored check no longer matches. */
    await payrollPrisma.payrollRun.update({ where: { id: testRunId }, data: { calculatedAt: new Date() } });
    const stale = await get(c, '/switch/check').expect(200);
    expect(stale.body).toMatchObject({ current: false, stale: true });
    expect((await pay(c, `/runs/${realId}/approve`).expect(409)).body.code).toBe('SWITCH_CHECK_NEEDED');
    const again = await pay(c, '/switch/check/run').expect(200);
    expect(again.body).toMatchObject({ current: true, open: 1 });
    expect(again.body.differences[0].accepted).toBeNull();
    /* Fixed: the register now agrees, and the check comes back clean. */
    await payrollPrisma.switchRegister.update({ where: { orgId: c.orgId }, data: { rows: [{ employeeId: s.employeeId, employeeCode: s.code, lines: { BASIC: 30000 }, gross: 30000, net: 30000 }] } });
    const clean = await pay(c, '/switch/check/run').expect(200);
    expect(clean.body).toMatchObject({ current: true, total: 0, open: 0 });
  }, 60_000);

  it('the test run can never be sent on, approved, locked, paid or posted', async () => {
    for (const [status, path] of [['CALCULATED', 'submit-review'], ['REVIEW', 'approve'], ['APPROVED', 'lock']] as const) {
      await payrollPrisma.payrollRun.update({ where: { id: testRunId }, data: { status } });
      expect((await pay(c, `/runs/${testRunId}/${path}`).expect(409)).body.code).toBe('SWITCH_TEST_RUN');
    }
    const { createPayment } = await import('../services/payroll/payment.js');
    const { postPayrollRun } = await import('../services/payroll/posting.js');
    await expect(createPayment({ accountId: c.accountId, orgId: c.orgId, runId: testRunId, userId: c.userId } as any)).rejects.toMatchObject({ code: 'SWITCH_TEST_RUN' });
    await expect(postPayrollRun({ accountId: c.accountId, orgId: c.orgId, runId: testRunId, userId: c.userId } as any)).rejects.toMatchObject({ code: 'SWITCH_TEST_RUN' });
    await payrollPrisma.payrollRun.update({ where: { id: testRunId }, data: { status: 'CALCULATED' } });
  });

  it('a clean check lets the first real run be approved; the register is then deleted and notes stay readable', async () => {
    /* An acceptance from earlier on record, to read back after approval. */
    const r = await payrollPrisma.payrollRun.findUniqueOrThrow({ where: { id: testRunId } });
    const check = r.switchCheck as any;
    expect((await pay(c, `/runs/${realId}/approve`).expect(200)).body.run.status).toBe('APPROVED');
    expect(await payrollPrisma.switchRegister.count({ where: { orgId: c.orgId } })).toBe(0);
    const st = await get(c, '/switch').expect(200);
    expect(st.body.registerStored).toBe(false);
    const after = await payrollPrisma.payrollRun.findUniqueOrThrow({ where: { id: testRunId } });
    expect(after.switchCheck).toEqual(check);
    expect((await get(c, '/switch/check').expect(200)).body.run.id).toBe(testRunId);
  }, 60_000);
});

describe('switch: notes stay readable after approval', () => {
  it('an accepted difference and its note are still there once the first real run is approved', async () => {
    const c = await company();
    const s = await setUp(c);
    await storeRegister(c, [{ employeeId: s.employeeId, employeeCode: s.code, lines: { BASIC: 30000.5 }, gross: 30000, net: 30000 }]);
    const r = await pay(c, '/switch/check/run').expect(200);
    expect(r.body.differences[0]).toMatchObject({ component: 'BASIC', reason: 'rounding' });
    await pay(c, `/switch/check/differences/${encodeURIComponent(r.body.differences[0].key)}/accept`, { note: 'Paise rounding in the old system.' }).expect(200);
    const realId = await realRunInReview(c, s.decPeriodId);
    await pay(c, `/runs/${realId}/approve`).expect(200);
    const after = await get(c, '/switch/check').expect(200);
    expect(after.body.differences[0].accepted.note).toBe('Paise rounding in the old system.');
  }, 120_000);
});

describe('companies that never stored a register', () => {
  it('approve runs exactly as today', async () => {
    const c = await company();
    const s = await setUp(c);
    const realId = await realRunInReview(c, s.decPeriodId);
    expect((await pay(c, `/runs/${realId}/approve`).expect(200)).body.run.status).toBe('APPROVED');
    expect((await get(c, '/switch/check').expect(200)).body).toMatchObject({ run: null, total: 0 });
  }, 120_000);
});

describe('switch: the test run leaves loans and adjustments as they were', () => {
  it('a loan instalment and an approved adjustment for the register month are untouched by the check; a real run then takes them', async () => {
    const c = await company();
    const s = await setUp(c);
    const nov = await pay(c, '/periods', { name: `Nov ${rnd()}`, startDate: '2026-11-01', endDate: '2026-11-30', paymentDate: '2026-11-30' }).expect(201);
    const novId = nov.body.period.id as string;
    const recovery = await pay(c, '/components', { name: 'Loan Recovery', code: 'LOANREC', type: 'DEDUCTION', calculationMethod: 'FIXED', isVariable: true, displayOrder: 80 }).expect(201);
    const bonus = await pay(c, '/components', { name: 'Bonus', code: 'BONUS', type: 'EARNING', calculationMethod: 'FIXED', isVariable: true, displayOrder: 90 }).expect(201);
    const loan = await pay(c, '/loans', { employeeId: s.employeeId, principal: 2000, interestRate: 0, startDate: '2026-11-01', recoveryStartPeriodId: novId, installmentCount: 2, recoveryComponentId: recovery.body.component.id }).expect(201);
    await pay(c, `/loans/${loan.body.loan.id}/approve`).expect(200);
    const adj = await pay(c, '/adjustments', { employeeId: s.employeeId, componentId: bonus.body.component.id, periodId: novId, amount: 1500, reason: 'Diwali' }).expect(201);
    await pay(c, `/adjustments/${adj.body.adjustment.id}/approve`).expect(200);
    await storeRegister(c, [{ employeeId: s.employeeId, employeeCode: s.code, lines: { BASIC: 30000 }, gross: 30000, net: 30000 }]);

    const snap = async () => ({
      inst: (await payrollPrisma.payrollLoanInstallment.findMany({ where: { orgId: c.orgId }, orderBy: { sequence: 'asc' } })).map((i) => ({ id: i.id, status: i.status, slipId: i.slipId, due: Number(i.dueAmount), period: i.periodId })),
      loan: (await payrollPrisma.payrollLoan.findMany({ where: { orgId: c.orgId } })).map((l) => ({ out: Number(l.outstandingBalance), status: l.status })),
      adj: (await payrollPrisma.payrollAdjustment.findMany({ where: { orgId: c.orgId }, orderBy: { createdAt: 'asc' } })).map((a) => ({ id: a.id, status: a.status, consumedByRunId: a.consumedByRunId, amount: Number(a.amount) })),
    });
    const before = await snap();
    expect(before.inst.some((i) => i.period === novId && i.status === 'PENDING')).toBe(true);
    const first = await pay(c, '/switch/check/run').expect(200);
    /* The test run did see them: the bonus and the instalment are on its payslip. */
    const lines = await payrollPrisma.salarySlipLine.findMany({ where: { slip: { runId: first.body.run.id } } });
    expect(lines.map((l) => l.componentCode)).toEqual(expect.arrayContaining(['BONUS', 'LOANREC']));
    await pay(c, '/switch/check/run').expect(200);
    expect(await snap()).toEqual(before);

    /* A real run for that month, after the test run is cancelled, takes both as usual. */
    await pay(c, `/runs/${first.body.run.id}/cancel`).expect(200);
    expect(await snap()).toEqual(before);
    const real = await pay(c, '/runs', { periodId: novId }).expect(201);
    await pay(c, `/runs/${real.body.run.id}/calculate`).expect(200);
    const after = await snap();
    expect(after.adj.find((a) => a.id === adj.body.adjustment.id)).toMatchObject({ status: 'CONSUMED', consumedByRunId: real.body.run.id });
    expect(after.inst.find((i) => i.period === novId)!.status).toBe('RECOVERED');

    /* With a real regular run in the month, the check refuses rather than run it as a test. */
    expect((await pay(c, '/switch/check/run').expect(409)).body.code).toBe('MONTH_HAS_RUN');
  }, 180_000);
});

describe('switch: the check belongs to one register', () => {
  it('a register stored again after the check makes approval wait for a new check', async () => {
    const c = await company();
    const s = await setUp(c);
    const rows = [{ employeeId: s.employeeId, employeeCode: s.code, lines: { BASIC: 30000 }, gross: 30000, net: 30000 }];
    await storeRegister(c, rows);
    expect((await pay(c, '/switch/check/run').expect(200)).body).toMatchObject({ current: true, open: 0 });
    const realId = await realRunInReview(c, s.decPeriodId);
    /* Salaries undone (the register goes) and built again (a new register). */
    await payrollPrisma.switchRegister.deleteMany({ where: { orgId: c.orgId } });
    await payrollPrisma.switchRegister.create({ data: { accountId: c.accountId, orgId: c.orgId, month: MONTH, rows } });
    expect((await get(c, '/switch/check').expect(200)).body).toMatchObject({ current: false, stale: true });
    expect((await pay(c, `/runs/${realId}/approve`).expect(409)).body.code).toBe('SWITCH_CHECK_NEEDED');
    await pay(c, '/switch/check/run').expect(200);
    expect((await pay(c, `/runs/${realId}/approve`).expect(200)).body.run.status).toBe('APPROVED');
  }, 120_000);

  it('only the regular payroll waits for the check: an extra pay run or full and final does not', async () => {
    const c = await company();
    await storeRegister(c, []);
    const { switchApprovalRefusal } = await import('../services/payroll/switchCheck.js');
    expect(await switchApprovalRefusal(c.orgId, 'OFF_CYCLE')).toBeNull();
    expect(await switchApprovalRefusal(c.orgId, 'REGULAR')).toMatchObject({ code: 'SWITCH_CHECK_NEEDED' });
  }, 60_000);
});

describe('switch: one test for an approved regular payroll', () => {
  it('the test run never counts as the approved payroll that closes undo', async () => {
    const c = await company();
    const s = await setUp(c);
    await storeRegister(c, [{ employeeId: s.employeeId, employeeCode: s.code, lines: { BASIC: 30000 }, gross: 30000, net: 30000 }]);
    const r = await pay(c, '/switch/check/run').expect(200);
    await payrollPrisma.payrollRun.update({ where: { id: r.body.run.id }, data: { status: 'APPROVED' } });
    const { approvedRegularRunExists } = await import('../services/payroll/switchUndo.js');
    expect(await approvedRegularRunExists(c.orgId)).toBe(false);
  }, 60_000);
});
