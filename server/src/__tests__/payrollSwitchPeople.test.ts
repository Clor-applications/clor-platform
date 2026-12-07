import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';

/**
 * The People step of Move your payroll to CLOR (plan U3, R6, KTD3, KTD4, KTD6):
 * one file brings in people with PAN, UAN, ESI number and bank details,
 * writing People and the payroll profile, and the switch undo reverses both.
 */

/* Lets one test stand in for an account that pays for Payroll but not People or Attendance. */
const noPeopleApp = { on: false };
vi.mock('../services/subscriptions.js', async (orig) => {
  const real = await orig<any>();
  return { ...real, appStanding: async (a: string, app: string) => (noPeopleApp.on && (app === 'people' || app === 'attendance') ? { state: 'none' } : real.appStanding(a, app)) };
});

const { buildApp } = await import('../app.js');
const { payrollPrisma } = await import('../utils/payrollPrisma.js');
const { peoplePrisma } = await import('../utils/peoplePrisma.js');
const { switchReveal } = await import('../services/payroll/switchPeople.js');

const app = buildApp().listen(0, '127.0.0.1');
afterAll(async () => {
  await new Promise((done) => app.close(done));
  await payrollPrisma.$disconnect();
});

const rnd = () => Math.random().toString(36).slice(2, 8);
type Who = { token: string; orgId: string; branchId: string };
type Ctx = Who & { accountId: string; userId: string };
const at = (c: Who) => ({ Authorization: `Bearer ${c.token}`, 'x-org-id': c.orgId, 'x-branch-id': c.branchId });

async function company(label: string): Promise<Ctx> {
  const email = `sp.${label}.${Date.now()}.${rnd()}@example.com`;
  const signup = await request(app).post('/api/auth/signup').send({ email, password: 'Passw0rd!23', name: `${label} owner` }).expect(200);
  const setup = await request(app).post('/api/auth/setup-company').set('Authorization', `Bearer ${signup.body.token}`).send({ companyName: `SP ${label} ${Date.now()}-${rnd()}`, state: 'Karnataka' }).expect(200);
  const claims = jwt.decode(signup.body.token) as any;
  const c = { token: signup.body.token, orgId: setup.body.company.orgId, branchId: setup.body.branch.id, accountId: claims.accountId, userId: claims.userId };
  await request(app).put(`/api/orgs/${c.orgId}/features`).set(at(c)).send({ features: { payroll: true } }).expect(200);
  return c;
}

async function member(owner: Ctx, keys: string[]): Promise<Who> {
  const role = await request(app).post(`/api/orgs/${owner.orgId}/roles`).set(at(owner)).send({ name: `SP ${rnd()}`, roleType: 'CUSTOM', permissions: keys }).expect(201);
  const email = `sp.member.${Date.now()}.${rnd()}@example.com`;
  const user = await request(app).post('/api/users').set(at(owner)).send({ email, fullName: 'Clerk', password: 'Passw0rd!23', orgIds: [owner.orgId], branchIdsByOrg: { [owner.orgId]: [owner.branchId] } }).expect(201);
  await request(app).post(`/api/orgs/${owner.orgId}/users/${user.body.user.id}/roles`).set(at(owner)).send({ roleId: role.body.role.id, branchId: null }).expect(201);
  const login = await request(app).post('/api/auth/login').send({ emailOrUsername: email, password: 'Passw0rd!23' }).expect(200);
  return { token: login.body.token as string, orgId: owner.orgId, branchId: owner.branchId };
}

const people = (who: Who, rows: unknown[], dryRun = false) => request(app).post(`/api/orgs/${who.orgId}/payroll/switch/people`).set(at(who)).send({ rows, dryRun });
const undo = (who: Who, id: string) => request(app).post(`/api/orgs/${who.orgId}/payroll/switch/batches/${id}/undo`).set(at(who));
const state = (who: Who) => request(app).get(`/api/orgs/${who.orgId}/payroll/switch`).set(at(who));

const row = (code: string, over: Record<string, string> = {}) => ({
  name: `Person ${code}`,
  code,
  pan: 'ABCDE1234F',
  uan: '100200300400',
  esiNumber: '1234567890',
  bankAccountNumber: '123456789012',
  bankIfsc: 'HDFC0001234',
  bankAccountName: `Person ${code}`,
  ...over,
});

const empByCode = (orgId: string, code: string) => peoplePrisma.employee.findFirst({ where: { orgId, code } });
const profileOf = (orgId: string, employeeId: string) => payrollPrisma.employeePayrollProfile.findFirst({ where: { orgId, employeeId } });

const PAY_KEYS = ['PAYROLL::Payroll Settings::VIEW', 'PAYROLL::Payroll Settings::EDIT', 'PAYROLL::Employee Payroll Profile::CREATE', 'PAYROLL::Employee Payroll Profile::EDIT'];
const PEOPLE_KEYS = ['PEOPLE::Employees::VIEW', 'PEOPLE::Employees::CREATE', 'PEOPLE::Employees::EDIT'];

let owner: Ctx;
beforeAll(async () => {
  owner = await company('owner');
}, 60_000);

describe('switch: people step', () => {
  it('a row with valid PAN, UAN, ESI number and IFSC creates the employee and fills the profile, bank saved directly', async () => {
    const code = `A-${rnd()}`;
    const res = await people(owner, [row(code)]).expect(200);
    expect(res.body).toMatchObject({ dryRun: false, imported: 1, failed: 0, batchId: expect.any(String) });
    expect(res.body.results[0]).toMatchObject({ row: 1, ok: true, action: 'CREATE', bank: 'direct' });
    const e = await empByCode(owner.orgId, code);
    expect(e).toBeTruthy();
    const p = await profileOf(owner.orgId, e!.id);
    expect(p).toMatchObject({ pan: 'ABCDE1234F', uan: '100200300400', esiNumber: '1234567890', bankAccountNumber: '123456789012', bankIfsc: 'HDFC0001234' });
    expect(await payrollPrisma.bankDetailChange.count({ where: { orgId: owner.orgId, employeeId: e!.id, status: 'PENDING' } })).toBe(0);
    const b = await payrollPrisma.payrollImportBatch.findUnique({ where: { id: res.body.batchId } });
    expect(b).toMatchObject({ kind: 'people', linkedPeopleBatchId: expect.any(String) });
  });

  it('a bad PAN or IFSC fails that row with a plain reason and writes nothing for it', async () => {
    const bad = `B-${rnd()}`;
    const good = `G-${rnd()}`;
    const preview = await people(owner, [row(bad, { pan: 'ABC123', bankIfsc: 'XX' }), row(good)], true).expect(200);
    expect(preview.body.results[0]).toMatchObject({ ok: false });
    expect(preview.body.results[0].error).toMatch(/PAN looks like ABCDE1234F/);
    expect(preview.body.results[0].error).toMatch(/IFSC looks like/);
    expect(preview.body.results[1]).toMatchObject({ ok: true });
    await people(owner, [row(bad, { pan: 'ABC123' }), row(good)]).expect(200);
    expect(await empByCode(owner.orgId, bad)).toBeNull();
    expect(await empByCode(owner.orgId, good)).toBeTruthy();
  });

  it('refuses a bank account number that is not 9 to 18 digits', async () => {
    const res = await people(owner, [row(`N-${rnd()}`, { bankAccountNumber: '12AB' })], true).expect(200);
    expect(res.body.results[0].ok).toBe(false);
    expect(res.body.results[0].error).toMatch(/9 to 18 digits/);
  });

  it('a dry run writes nothing in either database', async () => {
    const code = `D-${rnd()}`;
    const batchesBefore = await payrollPrisma.payrollImportBatch.count({ where: { orgId: owner.orgId } });
    const peopleBefore = await peoplePrisma.importBatch.count({ where: { orgId: owner.orgId } });
    const profilesBefore = await payrollPrisma.employeePayrollProfile.count({ where: { orgId: owner.orgId } });
    const res = await people(owner, [row(code)], true).expect(200);
    expect(res.body).toMatchObject({ dryRun: true, imported: 1, batchId: null });
    expect(await empByCode(owner.orgId, code)).toBeNull();
    expect(await payrollPrisma.payrollImportBatch.count({ where: { orgId: owner.orgId } })).toBe(batchesBefore);
    expect(await peoplePrisma.importBatch.count({ where: { orgId: owner.orgId } })).toBe(peopleBefore);
    expect(await payrollPrisma.employeePayrollProfile.count({ where: { orgId: owner.orgId } })).toBe(profilesBefore);
  });

  it('a changed bank account on an existing profile becomes a pending bank change, said in the preview', async () => {
    const code = `C-${rnd()}`;
    await people(owner, [row(code)]).expect(200);
    const e = await empByCode(owner.orgId, code);
    const changed = row(code, { bankAccountNumber: '999988887777' });
    const preview = await people(owner, [changed], true).expect(200);
    expect(preview.body.results[0]).toMatchObject({ ok: true, action: 'UPDATE', bank: 'pending' });
    expect(preview.body.results[0].note).toMatch(/approv/i);
    const res = await people(owner, [changed]).expect(200);
    expect(res.body.results[0]).toMatchObject({ bank: 'pending' });
    const p = await profileOf(owner.orgId, e!.id);
    expect(p!.bankAccountNumber).toBe('123456789012');
    expect(await payrollPrisma.bankDetailChange.count({ where: { orgId: owner.orgId, employeeId: e!.id, status: 'PENDING', newAccountNumber: '999988887777' } })).toBe(1);
  });

  it('undo removes created employees, restores earlier profile fields, cancels its pending bank changes and writes no bank field on existing profiles', async () => {
    const c = await company('undo');
    const keep = `K-${rnd()}`;
    await people(c, [row(keep)]).expect(200);
    const kept = await empByCode(c.orgId, keep);
    const fresh = `F-${rnd()}`;
    const res = await people(c, [row(keep, { pan: 'ZZZZZ9999Z', uan: '999999999999', bankAccountNumber: '555566667777' }), row(fresh)]).expect(200);
    expect(res.body.failed).toBe(0);
    const freshEmp = await empByCode(c.orgId, fresh);
    expect((await profileOf(c.orgId, kept!.id))!.pan).toBe('ZZZZZ9999Z');

    const u = await undo(c, res.body.batchId).expect(200);
    expect(u.body.skipped).toEqual([]);
    const p = await profileOf(c.orgId, kept!.id);
    expect(p).toMatchObject({ pan: 'ABCDE1234F', uan: '100200300400', bankAccountNumber: '123456789012' });
    expect(await payrollPrisma.bankDetailChange.count({ where: { orgId: c.orgId, employeeId: kept!.id, status: 'PENDING' } })).toBe(0);
    expect(await payrollPrisma.bankDetailChange.count({ where: { orgId: c.orgId, employeeId: kept!.id, status: 'CANCELLED', newAccountNumber: '555566667777' } })).toBe(1);
    expect(await profileOf(c.orgId, freshEmp!.id)).toBeNull();
    const gone = await peoplePrisma.employee.findFirst({ where: { id: freshEmp!.id, deletedAt: null } as any }).catch(() => null);
    expect(gone).toBeNull();
    expect(await empByCode(c.orgId, keep)).toBeTruthy();
  });

  it('keeps no PAN in the undo record after the window closes', async () => {
    const c = await company('purge');
    const code = `P-${rnd()}`;
    await people(c, [row(code)]).expect(200);
    const res = await people(c, [row(code, { pan: 'QQQQQ1111Q' })]).expect(200);
    const b = await payrollPrisma.payrollImportBatch.findUnique({ where: { id: res.body.batchId } });
    expect(JSON.stringify(b!.updated)).toContain('ABCDE1234F');
    expect(JSON.stringify(b!.updated)).not.toContain('123456789012');
    await payrollPrisma.payrollImportBatch.update({ where: { id: b!.id }, data: { createdAt: new Date(Date.now() - 25 * 3_600_000) } });
    await state(c).expect(200);
    const after = await payrollPrisma.payrollImportBatch.findUnique({ where: { id: b!.id } });
    expect(JSON.stringify(after!.updated)).not.toContain('ABCDE1234F');
  });

  it('undoing a linked batch through the People import undo route is refused', async () => {
    const c = await company('linked');
    await request(app).put(`/api/orgs/${c.orgId}/features`).set(at(c)).send({ features: { payroll: true, people: true } }).expect(200);
    const res = await people(c, [row(`L-${rnd()}`)]).expect(200);
    const b = await payrollPrisma.payrollImportBatch.findUnique({ where: { id: res.body.batchId } });
    const r = await request(app).post(`/api/orgs/${c.orgId}/people/employees/import/${b!.linkedPeopleBatchId}/undo`).set(at(c));
    expect(r.status).toBe(409);
    expect(r.body.code).toBe('UNDO_THROUGH_SWITCH');
    expect(r.body.error).toMatch(/Move your payroll to CLOR/);
  });

  it('masks PAN and bank numbers for a caller who may not see them in full', async () => {
    const clerk = await member(owner, [...PAY_KEYS, ...PEOPLE_KEYS]);
    const res = await people(clerk, [row(`M-${rnd()}`)], true).expect(200);
    expect(res.body.results[0].pan).toBe('******234F');
    expect(res.body.results[0].bankAccountNumber).toBe('********9012');
    const full = await people(owner, [row(`M-${rnd()}`)], true).expect(200);
    expect(full.body.results[0].pan).toBe('ABCDE1234F');
  });

  it('a support grant session never gets full values', async () => {
    /* The switch routes open to support grants in U7; until then the rule is proven on the service. */
    const req: any = { tenant: { accountId: owner.accountId, orgId: owner.orgId, branchId: owner.branchId, supportGrant: { id: 'g1', scope: 'READ_WRITE' } }, auth: { userId: owner.userId } };
    expect(await switchReveal(req)).toBe(false);
    const own: any = { tenant: { accountId: owner.accountId, orgId: owner.orgId, branchId: owner.branchId }, auth: { userId: owner.userId } };
    expect(await switchReveal(own)).toBe(true);
  });

  it('a failure after the People write names the people missing profile fields, and a retry fills them', async () => {
    const c = await company('retry');
    const code = `R-${rnd()}`;
    const spy = vi.spyOn(payrollPrisma.employeePayrollProfile, 'create').mockRejectedValueOnce(new Error('payroll database down'));
    const res = await people(c, [row(code)]).expect(200);
    spy.mockRestore();
    expect(res.body.incomplete).toEqual([{ row: 1, name: `Person ${code}`, code }]);
    const e = await empByCode(c.orgId, code);
    expect(e).toBeTruthy();
    expect(await profileOf(c.orgId, e!.id)).toBeNull();
    const s = (await state(c).expect(200)).body.steps.find((x: any) => x.key === 'people');
    expect(s).toMatchObject({ status: 'incomplete', missing: [{ name: `Person ${code}`, code }] });

    const again = await people(c, [row(code)]).expect(200);
    expect(again.body.incomplete).toEqual([]);
    expect((await profileOf(c.orgId, e!.id))!.pan).toBe('ABCDE1234F');
    expect((await state(c).expect(200)).body.steps.find((x: any) => x.key === 'people').status).toBe('done');
  });

  it('needs the People import grants as well as Payroll ones', async () => {
    const payOnly = await member(owner, PAY_KEYS);
    const r = await people(payOnly, [row(`PO-${rnd()}`)], true);
    expect(r.status).toBe(403);
    const createOnly = await member(owner, [...PAY_KEYS, 'PEOPLE::Employees::VIEW', 'PEOPLE::Employees::CREATE']);
    expect((await people(createOnly, [row(`PC-${rnd()}`)], true)).status).toBe(403);
    await people(await member(owner, [...PAY_KEYS, ...PEOPLE_KEYS]), [row(`PE-${rnd()}`)], true).expect(200);
  });

  it('on an account without People, asks for the Payroll employee grants instead', async () => {
    noPeopleApp.on = true;
    try {
      const c = await company('payonly');
      const clerk = await member(c, PAY_KEYS);
      const ok = await people(clerk, [{ ...row(`PY-${rnd()}`), department: `Dept ${rnd()}` }], true).expect(200);
      expect(ok.body.results[0].ok).toBe(true);
      const viewer = await member(c, ['PAYROLL::Payroll Settings::VIEW', 'PAYROLL::Payroll Settings::EDIT', 'PAYROLL::Employee Payroll Profile::CREATE']);
      expect((await people(viewer, [row(`PV-${rnd()}`)], true)).status).toBe(403);
    } finally {
      noPeopleApp.on = false;
    }
  });

  it('makes new departments only for a caller who may add to the company lists', async () => {
    const clerk = await member(owner, [...PAY_KEYS, ...PEOPLE_KEYS]);
    const res = await people(clerk, [{ ...row(`DL-${rnd()}`), department: `Dept ${rnd()}` }], true).expect(200);
    expect(res.body.results[0].ok).toBe(false);
    expect(res.body.results[0].error).toMatch(/not in the company's lists/);
    const full = await people(owner, [{ ...row(`DL-${rnd()}`), department: `Dept ${rnd()}` }], true).expect(200);
    expect(full.body.results[0].ok).toBe(true);
  });

  it("refuses a row that is the caller's own payroll record, in the preview too, while somebody else could enter it", async () => {
    const c = await company('own');
    const code = `O-${rnd()}`;
    await people(c, [row(code)]).expect(200);
    const e = await empByCode(c.orgId, code);
    await peoplePrisma.employee.update({ where: { id: e!.id }, data: { userId: c.userId } });
    /* Alone in the company: nobody else could, so it goes through. */
    const alone = await people(c, [row(code, { pan: 'LLLLL1111L' })], true).expect(200);
    expect(alone.body.results[0].ok).toBe(true);
    await member(c, [...PAY_KEYS, ...PEOPLE_KEYS]);
    const preview = await people(c, [row(code, { pan: 'MMMMM2222M' })], true).expect(200);
    expect(preview.body.results[0]).toMatchObject({ ok: false, row: 1 });
    expect(preview.body.results[0].error).toMatch(/your own/);
    const res = await people(c, [row(code, { pan: 'MMMMM2222M', bankAccountNumber: '444455556666' }), row(`O2-${rnd()}`)]).expect(200);
    expect(res.body.results[0].ok).toBe(false);
    expect(res.body.results[1]).toMatchObject({ ok: true, row: 2 });
    const p = await profileOf(c.orgId, e!.id);
    expect(p).toMatchObject({ pan: 'ABCDE1234F', bankAccountNumber: '123456789012' });
    expect(await payrollPrisma.bankDetailChange.count({ where: { orgId: c.orgId, employeeId: e!.id, status: 'PENDING' } })).toBe(0);
  });

  it('undoing a people step needs the People import-undo grant', async () => {
    const c = await company('undogrant');
    const res = await people(c, [row(`UG-${rnd()}`)]).expect(200);
    const clerk = await member(c, [...PAY_KEYS, ...PEOPLE_KEYS]);
    const r = await undo(clerk, res.body.batchId);
    expect(r.status).toBe(403);
    await undo(await member(c, [...PAY_KEYS, ...PEOPLE_KEYS, 'PEOPLE::Employees::DELETE']), res.body.batchId).expect(200);
  });

  it('empties earlier PAN snapshots once the first regular payroll is approved, and on the daily sweep', async () => {
    const { afterFirstApproval } = await import('../services/payroll/switchCheck.js');
    const { purgeExpiredRecords } = await import('../services/retention.js');
    const c = await company('approvepurge');
    const code = `AP-${rnd()}`;
    await people(c, [row(code)]).expect(200);
    const res = await people(c, [row(code, { pan: 'QQQQQ1111Q' })]).expect(200);
    expect(JSON.stringify((await payrollPrisma.payrollImportBatch.findUnique({ where: { id: res.body.batchId } }))!.updated)).toContain('ABCDE1234F');
    await afterFirstApproval({ accountId: c.accountId, orgId: c.orgId, kind: 'REGULAR', switchTest: false }, c.userId);
    expect(JSON.stringify((await payrollPrisma.payrollImportBatch.findUnique({ where: { id: res.body.batchId } }))!.updated)).not.toContain('ABCDE1234F');

    const d = await company('sweep');
    const dc = `SW-${rnd()}`;
    await people(d, [row(dc)]).expect(200);
    const r2 = await people(d, [row(dc, { pan: 'RRRRR2222R' })]).expect(200);
    await payrollPrisma.payrollImportBatch.update({ where: { id: r2.body.batchId }, data: { createdAt: new Date(Date.now() - 25 * 3_600_000) } });
    expect((await purgeExpiredRecords()).switchSnapshots).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify((await payrollPrisma.payrollImportBatch.findUnique({ where: { id: r2.body.batchId } }))!.updated)).not.toContain('ABCDE1234F');
  });
});
