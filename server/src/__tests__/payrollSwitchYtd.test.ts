import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';

/**
 * The year-to-date step of Move your payroll to CLOR (plan U5, R3, R5, R9,
 * R14): mapped rows of totals are previewed row by row, saved all or nothing,
 * can be undone, and must run through the month before a stored register's.
 * The existing CSV import keeps its body and its all-or-nothing answer.
 */

const { buildApp } = await import('../app.js');
const { payrollPrisma } = await import('../utils/payrollPrisma.js');
const { setSwitchFlags } = await import('../services/payroll/switchUndo.js');

const app = buildApp().listen(0, '127.0.0.1');
afterAll(async () => {
  await new Promise((done) => app.close(done));
  await payrollPrisma.$disconnect();
});

const rnd = () => Math.random().toString(36).slice(2, 8);
type Ctx = { token: string; orgId: string; branchId: string; accountId: string; userId: string };
const at = (c: Ctx) => ({ Authorization: `Bearer ${c.token}`, 'x-org-id': c.orgId, 'x-branch-id': c.branchId });

async function company(label: string): Promise<Ctx> {
  const email = `sy.${label}.${Date.now()}.${rnd()}@example.com`;
  const signup = await request(app).post('/api/auth/signup').send({ email, password: 'Passw0rd!23', name: `${label} owner` }).expect(200);
  const setup = await request(app).post('/api/auth/setup-company').set('Authorization', `Bearer ${signup.body.token}`).send({ companyName: `SY ${label} ${Date.now()}-${rnd()}`, state: 'Karnataka' }).expect(200);
  const claims = jwt.decode(signup.body.token) as any;
  const c = { token: signup.body.token, orgId: setup.body.company.orgId, branchId: setup.body.branch.id, accountId: claims.accountId, userId: claims.userId };
  await request(app).put(`/api/orgs/${c.orgId}/features`).set(at(c)).send({ features: { payroll: true } }).expect(200);
  return c;
}

const FY = '2026-27';
const addPeople = (c: Ctx, codes: string[]) =>
  request(app).post(`/api/orgs/${c.orgId}/payroll/switch/people`).set(at(c)).send({ rows: codes.map((code) => ({ name: `Person ${code}`, code, dateOfJoining: '2025-01-01' })) }).expect(200);
const ytd = (c: Ctx, body: object) => request(app).post(`/api/orgs/${c.orgId}/payroll/switch/ytd?fy=${FY}`).set(at(c)).send(body);
const undo = (c: Ctx, id: string) => request(app).post(`/api/orgs/${c.orgId}/payroll/switch/batches/${id}/undo`).set(at(c));
const rowsOf = (c: Ctx) => payrollPrisma.payrollOpeningYtd.findMany({ where: { orgId: c.orgId, financialYear: FY, deletedAt: null } });
const row = (code: string, grossPay: number, throughMonth = 'Sep 2026') => ({ code, grossPay, tds: Math.round(grossPay / 10), throughMonth });

describe('switch: year-to-date step', () => {
  let c: Ctx;
  let p: string;
  beforeAll(async () => {
    c = await company('own');
    p = `Y${rnd()}-`;
    await addPeople(c, [`${p}1`, `${p}2`, `${p}3`]);
  }, 120_000);

  it('a dry run lists every row with its result and writes nothing', async () => {
    const res = await ytd(c, { dryRun: true, rows: [row(`${p}1`, 300000), row(`${p}2`, 100), { code: 'NOPE', grossPay: 1 }, { ...row(`${p}3`, 1000), tds: 5000 }] }).expect(200);
    expect(res.body.results).toHaveLength(4);
    expect(res.body.results[0]).toMatchObject({ row: 1, ok: true, name: `Person ${p}1`, action: 'add' });
    expect(res.body.results[2]).toMatchObject({ row: 3, ok: false, error: 'Nobody in payroll has the code NOPE.' });
    expect(res.body.results[3].ok).toBe(false);
    expect(res.body.results[3].error).toMatch(/Income tax deducted/);
    expect(await rowsOf(c)).toHaveLength(0);
    expect(await payrollPrisma.payrollImportBatch.count({ where: { orgId: c.orgId, kind: 'ytd' } })).toBe(0);
  });

  it('one bad row saves nothing on commit', async () => {
    const res = await ytd(c, { rows: [row(`${p}1`, 300000), { code: 'NOPE', grossPay: 1, throughMonth: 'Sep 2026' }] }).expect(400);
    expect(res.body.code).toBe('IMPORT_ROWS');
    expect(res.body.results).toHaveLength(2);
    expect(await rowsOf(c)).toHaveLength(0);
  });

  it('without a stored register, the month the totals run to is required', async () => {
    const res = await ytd(c, { dryRun: true, rows: [{ code: `${p}1`, grossPay: 1000 }] }).expect(200);
    expect(res.body.results[0]).toMatchObject({ ok: false });
    expect(res.body.results[0].error).toMatch(/month these totals run to/);
  });

  it('commit records an undoable batch; undo restores earlier figures and removes new ones', async () => {
    /* Person 2 already has figures from before the path. */
    await request(app).put(`/api/orgs/${c.orgId}/payroll/opening-ytd/${(await empId(c, `${p}2`))}?fy=${FY}`).set(at(c)).send({ grossPay: 5000, tds: 500, throughMonth: 'Aug 2026' }).expect(200);
    const res = await ytd(c, { rows: [row(`${p}1`, 300000), row(`${p}2`, 90000)] }).expect(200);
    expect(res.body).toMatchObject({ saved: 2 });
    expect(res.body.results.map((r: any) => r.action)).toEqual(['add', 'change']);
    const s = await request(app).get(`/api/orgs/${c.orgId}/payroll/switch`).set(at(c)).expect(200);
    expect(s.body.steps.find((x: any) => x.key === 'ytd')).toMatchObject({ status: 'done', lastBatch: { id: res.body.batchId, canUndo: true } });

    const u = await undo(c, res.body.batchId).expect(200);
    expect(u.body).toMatchObject({ restored: 1, removed: 1, skipped: [] });
    const left = await rowsOf(c);
    expect(left).toHaveLength(1);
    expect(Number(left[0].grossPay)).toBe(5000);
    expect(left[0].throughMonth).toBe('2026-08');
  });

  it('with a register stored for Nov 2026, totals through Nov are refused and through Oct accepted', async () => {
    await setSwitchFlags(c.accountId, c.orgId, c.userId, { registerStored: true, registerMonth: '2026-11' });
    const res = await ytd(c, { dryRun: true, rows: [row(`${p}1`, 1000, 'Nov 2026'), row(`${p}3`, 1000, 'Oct 2026')] }).expect(200);
    expect(res.body.results[0].ok).toBe(false);
    expect(res.body.results[0].error).toMatch(/register brought in is for Nov 2026/);
    expect(res.body.results[1].ok).toBe(true);
  });
});

describe('opening-ytd CSV import (unchanged body)', () => {
  it('still takes { csv } and saves all rows, or none with the problems listed', async () => {
    const c = await company('csv');
    const p = `C${rnd()}-`;
    await addPeople(c, [`${p}1`, `${p}2`]);
    const bad = await request(app).post(`/api/orgs/${c.orgId}/payroll/opening-ytd/import?fy=${FY}`).set(at(c)).send({ csv: `code,gross,tds\n${p}1,1000,10\nNOPE,1,0\n` }).expect(400);
    expect(bad.body).toMatchObject({ code: 'IMPORT_ROWS', problems: [{ line: 3, message: 'Nobody in payroll has the code NOPE.' }] });
    expect(await rowsOf(c)).toHaveLength(0);
    const ok = await request(app).post(`/api/orgs/${c.orgId}/payroll/opening-ytd/import?fy=${FY}`).set(at(c)).send({ csv: `code,gross,tds\n${p}1,1000,10\n${p}2,2000,20\n` }).expect(200);
    expect(ok.body).toEqual({ saved: 2 });
    expect(await rowsOf(c)).toHaveLength(2);
  }, 60_000);
});

async function empId(c: Ctx, code: string) {
  const { peoplePrisma } = await import('../utils/peoplePrisma.js');
  const e = await peoplePrisma.employee.findFirst({ where: { orgId: c.orgId, code }, select: { id: true } });
  return e!.id;
}
