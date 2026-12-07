import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';

/**
 * The Salaries step of Move your payroll to CLOR (plan U4, R3, R7, R8, AE3,
 * KTD7, KTD8, KTD9): a payslip register becomes one structure with suggested
 * rules, an assignment per person and amounts set for those the rules do not
 * reproduce; the stored register keeps mapped pay columns only; undo removes it all.
 */

const { buildApp } = await import('../app.js');
const { payrollPrisma } = await import('../utils/payrollPrisma.js');
const { peoplePrisma } = await import('../utils/peoplePrisma.js');

const app = buildApp().listen(0, '127.0.0.1');
afterAll(async () => {
  await new Promise((done) => app.close(done));
  await payrollPrisma.$disconnect();
});

const rnd = () => Math.random().toString(36).slice(2, 8);
type Ctx = { token: string; orgId: string; branchId: string; accountId: string; userId: string };
const at = (c: Ctx) => ({ Authorization: `Bearer ${c.token}`, 'x-org-id': c.orgId, 'x-branch-id': c.branchId });

async function company(label: string): Promise<Ctx> {
  const email = `ss.${label}.${Date.now()}.${rnd()}@example.com`;
  const signup = await request(app).post('/api/auth/signup').send({ email, password: 'Passw0rd!23', name: `${label} owner` }).expect(200);
  const setup = await request(app).post('/api/auth/setup-company').set('Authorization', `Bearer ${signup.body.token}`).send({ companyName: `SS ${label} ${Date.now()}-${rnd()}`, state: 'Karnataka' }).expect(200);
  const claims = jwt.decode(signup.body.token) as any;
  const c = { token: signup.body.token, orgId: setup.body.company.orgId, branchId: setup.body.branch.id, accountId: claims.accountId, userId: claims.userId };
  await request(app).put(`/api/orgs/${c.orgId}/features`).set(at(c)).send({ features: { payroll: true } }).expect(200);
  for (const [i, [code, name, type]] of ([['BASIC', 'Basic', 'EARNING'], ['HRA', 'House rent allowance', 'EARNING'], ['SPECIAL', 'Special allowance', 'EARNING'], ['PT', 'Professional tax', 'DEDUCTION']] as const).entries()) {
    await payrollPrisma.salaryComponent.create({
      data: { accountId: c.accountId, orgId: c.orgId, code, name, type, calculationMethod: type === 'DEDUCTION' ? 'STATUTORY' : 'FIXED', displayOrder: i + 1, includeInGross: type === 'EARNING', includeInGratuityWage: code === 'BASIC', createdByUserId: c.userId } as any,
    });
  }
  return c;
}

const addPeople = (c: Ctx, codes: string[]) =>
  request(app).post(`/api/orgs/${c.orgId}/payroll/switch/people`).set(at(c)).send({ rows: codes.map((code) => ({ name: `Person ${code}`, code, dateOfJoining: '2025-01-01' })) }).expect(200);
const preview = (c: Ctx, body: object) => request(app).post(`/api/orgs/${c.orgId}/payroll/switch/salaries/preview`).set(at(c)).send(body);
const commit = (c: Ctx, body: object) => request(app).post(`/api/orgs/${c.orgId}/payroll/switch/salaries`).set(at(c)).send(body);
const undo = (c: Ctx, id: string) => request(app).post(`/api/orgs/${c.orgId}/payroll/switch/batches/${id}/undo`).set(at(c));
const state = (c: Ctx) => request(app).get(`/api/orgs/${c.orgId}/payroll/switch`).set(at(c));

/* Twenty people: basic 40% of gross for 18 and 35% for 2, HRA half of basic, special the rest. */
function register(prefix: string, n = 20) {
  return Array.from({ length: n }, (_, i) => {
    const gross = 30000 + i * 1000;
    const basic = Math.round((gross * (i < n - 2 ? 40 : 35)) / 100);
    const hra = Math.round(basic / 2);
    return { employeeCode: `${prefix}${i}`, lines: { BASIC: basic, HRA: hra, SPECIAL: gross - basic - hra, PT: 200 }, gross, net: gross - 200 };
  });
}
const MONTH = '2026-11';

describe('switch: salaries step', () => {
  let c: Ctx;
  let p: string;
  beforeAll(async () => {
    c = await company('own');
    p = `S${rnd()}-`;
    await addPeople(c, Array.from({ length: 20 }, (_, i) => `${p}${i}`));
  }, 120_000);

  it('suggests a 40% basic rule that fits 18 of 20, names the 2 who differ, and saves nothing', async () => {
    const res = await preview(c, { registerRows: register(p), month: MONTH }).expect(200);
    const basic = res.body.suggestions.find((s: any) => s.componentCode === 'BASIC');
    expect(basic).toMatchObject({ rule: { percentage: 40, base: 'MONTHLY_CTC' }, fits: 18, of: 20 });
    expect(basic.differ.map((d: any) => d.code).sort()).toEqual([`${p}18`, `${p}19`]);
    expect(res.body.suggestions.find((s: any) => s.componentCode === 'HRA').rule).toMatchObject({ percentage: 50, base: 'BASIC' });
    /* Deductions are not part of the structure. */
    expect(res.body.suggestions.find((s: any) => s.componentCode === 'PT')).toBeUndefined();
    expect(await payrollPrisma.salaryStructure.count({ where: { orgId: c.orgId } })).toBe(0);
    expect(await payrollPrisma.switchRegister.count({ where: { orgId: c.orgId } })).toBe(0);
  });

  it('confirmed rules, previewed, reproduce every person\'s register amounts', async () => {
    const res = await preview(c, { registerRows: register(p), month: MONTH, rules: [{ componentCode: 'BASIC', accepted: true }, { componentCode: 'HRA', accepted: true }] }).expect(200);
    const ok = res.body.results.filter((r: any) => r.ok);
    expect(ok).toHaveLength(20);
    for (const r of ok) expect(r.matches).toBe(true);
    const odd = ok.find((r: any) => r.employeeCode === `${p}19`);
    expect(odd.ownAmounts).toEqual(expect.arrayContaining(['BASIC', 'SPECIAL']));
    expect(ok.find((r: any) => r.employeeCode === `${p}0`).ownAmounts).toEqual(['SPECIAL']);
  });

  it('a register row for an unknown employee code fails that row with a reason', async () => {
    const rows = [...register(p, 3), { employeeCode: 'NOBODY-1', lines: { BASIC: 1000 }, gross: 2500 }];
    const res = await preview(c, { registerRows: rows, month: MONTH }).expect(200);
    expect(res.body.failed).toBe(1);
    expect(res.body.results.find((r: any) => r.employeeCode === 'NOBODY-1')).toMatchObject({ ok: false, error: expect.stringMatching(/No employee with code NOBODY-1/) });
  });

  it('a salary under the minimum wage is flagged in the preview', async () => {
    const low = await peoplePrisma.employee.findFirst({ where: { orgId: c.orgId, code: `${p}0` } });
    await payrollPrisma.employeePayrollProfile.upsert({
      where: { orgId_employeeId: { orgId: c.orgId, employeeId: low!.id } } as any,
      create: { accountId: c.accountId, orgId: c.orgId, employeeId: low!.id, professionalTaxState: 'Karnataka', createdByUserId: c.userId } as any,
      update: { professionalTaxState: 'Karnataka' },
    });
    await payrollPrisma.payrollMinimumWage.create({ data: { accountId: c.accountId, orgId: c.orgId, state: 'KARNATAKA', skill: 'UNSKILLED', effectiveFrom: '2026-04-01', monthlyRate: 25000, createdByUserId: c.userId } });
    const res = await preview(c, { registerRows: register(p, 2), month: MONTH }).expect(200);
    expect(res.body.belowMinimumWage).toBeGreaterThanOrEqual(1);
    expect(res.body.results.find((r: any) => r.employeeCode === `${p}0`).minimumWage).toMatchObject({ minimum: 25000, message: expect.stringMatching(/Below minimum wage/) });
    await payrollPrisma.payrollMinimumWage.deleteMany({ where: { orgId: c.orgId } });
  });

  it('saves the structure, assignments and amounts; stores only mapped pay columns', async () => {
    const rows = register(p).map((r) => ({ ...r, pan: 'ABCDE1234F', bankAccountNumber: '123456789012', Department: 'Sales' }));
    const res = await commit(c, { registerRows: rows, month: MONTH, rules: [{ componentCode: 'BASIC', accepted: true }, { componentCode: 'HRA', accepted: true }] }).expect(200);
    expect(res.body).toMatchObject({ ok: 20, failed: 0, batchId: expect.any(String) });

    const structure = await payrollPrisma.salaryStructure.findFirst({ where: { orgId: c.orgId }, include: { components: true } });
    expect(structure).toMatchObject({ name: 'Moved from previous payroll', effectiveFrom: '2026-11-01', status: 'ACTIVE' });
    const assignments = await payrollPrisma.salaryAssignment.findMany({ where: { orgId: c.orgId, structureId: structure!.id } });
    expect(assignments).toHaveLength(20);
    const odd = await peoplePrisma.employee.findFirst({ where: { orgId: c.orgId, code: `${p}19` } });
    const oddA = assignments.find((a) => a.employeeId === odd!.id)!;
    expect(Number(oddA.monthlyCtc)).toBe(49000);
    const set = await payrollPrisma.salaryAssignmentAmount.findMany({ where: { orgId: c.orgId, assignmentId: oddA.id } });
    expect(Object.fromEntries(set.map((s) => [s.componentCode, Number(s.monthlyAmount)]))).toMatchObject({ BASIC: Math.round(49000 * 0.35) });

    const reg = await payrollPrisma.switchRegister.findFirst({ where: { orgId: c.orgId } });
    expect(reg?.month).toBe(MONTH);
    const text = JSON.stringify(reg?.rows);
    expect(text).not.toContain('ABCDE1234F');
    expect(text).not.toContain('123456789012');
    expect(text).not.toContain('Sales');
    expect((reg!.rows as any[])[0]).toEqual({ employeeId: expect.any(String), employeeCode: `${p}0`, lines: { BASIC: 12000, HRA: 6000, SPECIAL: 12000, PT: 200 }, gross: 30000, net: 29800 });
    const st = await state(c).expect(200);
    expect(st.body).toMatchObject({ registerStored: true, registerMonth: MONTH });
    expect(st.body.steps.find((s: any) => s.key === 'salaries').status).toBe('done');

    /* A second build of the same month is refused until the first is undone. */
    await commit(c, { registerRows: register(p), month: MONTH, rules: [] }).expect(409);

    /* Undo removes everything this step made. */
    const u = await undo(c, res.body.batchId).expect(200);
    expect(u.body.skipped).toEqual([]);
    expect(await payrollPrisma.salaryStructure.count({ where: { orgId: c.orgId } })).toBe(0);
    expect(await payrollPrisma.salaryAssignment.count({ where: { orgId: c.orgId } })).toBe(0);
    expect(await payrollPrisma.salaryAssignmentAmount.count({ where: { orgId: c.orgId } })).toBe(0);
    expect(await payrollPrisma.switchRegister.count({ where: { orgId: c.orgId } })).toBe(0);
    expect((await state(c).expect(200)).body.registerStored).toBe(false);
  });

  it('undo keeps the set amounts of an assignment edited since, as it keeps the assignment', async () => {
    const res = await commit(c, { registerRows: register(p), month: MONTH, rules: [{ componentCode: 'BASIC', accepted: true }, { componentCode: 'HRA', accepted: true }] }).expect(200);
    const odd = await peoplePrisma.employee.findFirst({ where: { orgId: c.orgId, code: `${p}19` } });
    const kept = await payrollPrisma.salaryAssignment.findFirstOrThrow({ where: { orgId: c.orgId, employeeId: odd!.id } });
    const amounts = await payrollPrisma.salaryAssignmentAmount.count({ where: { orgId: c.orgId, assignmentId: kept.id } });
    expect(amounts).toBeGreaterThan(0);
    /* Somebody edits that salary after the import. */
    await payrollPrisma.salaryAssignment.update({ where: { id: kept.id }, data: { updatedAt: new Date(Date.now() + 1000) } });
    const u = await undo(c, res.body.batchId).expect(200);
    expect(u.body.skipped.map((x: any) => x.id)).toContain(kept.id);
    expect(await payrollPrisma.salaryAssignmentAmount.count({ where: { orgId: c.orgId, assignmentId: kept.id } })).toBe(amounts);
    expect(await payrollPrisma.salaryAssignmentAmount.count({ where: { orgId: c.orgId, assignmentId: { not: kept.id } } })).toBe(0);
    /* Cleared for the steps after. */
    await payrollPrisma.salaryAssignmentAmount.deleteMany({ where: { orgId: c.orgId } });
    await payrollPrisma.salaryAssignment.deleteMany({ where: { orgId: c.orgId } });
    await payrollPrisma.salaryStructure.deleteMany({ where: { orgId: c.orgId } });
  });

  it('a dry run saves nothing', async () => {
    const res = await commit(c, { registerRows: register(p), month: MONTH, rules: [], dryRun: true }).expect(200);
    expect(res.body).toMatchObject({ dryRun: true, batchId: null, ok: 20 });
    expect(await payrollPrisma.salaryStructure.count({ where: { orgId: c.orgId } })).toBe(0);
  });

  it('lists the company\'s components for pairing register columns', async () => {
    const res = await request(app).get(`/api/orgs/${c.orgId}/payroll/switch/salaries/components`).set(at(c)).expect(200);
    expect(res.body.components.map((x: any) => x.code)).toEqual(['BASIC', 'HRA', 'SPECIAL', 'PT']);
  });

  it('refuses a column paired with a component the company does not have', async () => {
    const res = await preview(c, { registerRows: [{ employeeCode: `${p}0`, lines: { NOPE: 5 }, gross: 5 }], month: MONTH }).expect(400);
    expect(res.body.code).toBe('UNKNOWN_COMPONENT');
  });
});
