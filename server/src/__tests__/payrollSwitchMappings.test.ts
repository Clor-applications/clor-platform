import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';

/**
 * Saved column mappings for the move-to-CLOR path: one company's mappings,
 * named, shared by everyone in that company and nobody outside it.
 */

const { buildApp } = await import('../app.js');
const { payrollPrisma } = await import('../utils/payrollPrisma.js');

const app = buildApp().listen(0, '127.0.0.1');
afterAll(async () => {
  await new Promise((done) => app.close(done));
  await payrollPrisma.$disconnect();
});

const rnd = () => Math.random().toString(36).slice(2, 8);
type Ctx = { token: string; orgId: string; branchId: string };
const at = (c: Ctx) => ({ Authorization: `Bearer ${c.token}`, 'x-org-id': c.orgId, 'x-branch-id': c.branchId });

async function makeOwner(): Promise<Ctx> {
  const email = `switch.${Date.now()}.${rnd()}@example.com`;
  const signup = await request(app).post('/api/auth/signup').send({ email, password: 'Passw0rd!23', name: 'Payroll owner' }).expect(200);
  const setup = await request(app)
    .post('/api/auth/setup-company')
    .set('Authorization', `Bearer ${signup.body.token}`)
    .send({ companyName: `Switch Co ${Date.now()}-${rnd()}`, state: 'Karnataka' })
    .expect(200);
  const ctx = { token: signup.body.token, orgId: setup.body.company.orgId, branchId: setup.body.branch.id };
  await request(app).put(`/api/orgs/${ctx.orgId}/features`).set(at(ctx)).send({ features: { payroll: true } }).expect(200);
  return ctx;
}

/** A second person in the same company holding only the payroll settings permissions given. */
async function makeMember(owner: Ctx, keys: string[]): Promise<Ctx> {
  const role = await request(app)
    .post(`/api/orgs/${owner.orgId}/roles`)
    .set(at(owner))
    .send({ name: `Switch ${rnd()}`, roleType: 'CUSTOM', permissions: keys })
    .expect(201);
  const email = `switch.member.${Date.now()}.${rnd()}@example.com`;
  const user = await request(app)
    .post('/api/users')
    .set(at(owner))
    .send({ email, fullName: 'CA', password: 'Passw0rd!23', orgIds: [owner.orgId], branchIdsByOrg: { [owner.orgId]: [owner.branchId] } })
    .expect(201);
  await request(app).post(`/api/orgs/${owner.orgId}/users/${user.body.user.id}/roles`).set(at(owner)).send({ roleId: role.body.role.id, branchId: null }).expect(201);
  const login = await request(app).post('/api/auth/login').send({ emailOrUsername: email, password: 'Passw0rd!23' }).expect(200);
  return { token: login.body.token, orgId: owner.orgId, branchId: owner.branchId };
}

const url = (c: Ctx) => `/api/orgs/${c.orgId}/payroll/switch/mappings`;
const list = (c: Ctx, kind: string) => request(app).get(url(c)).query({ kind }).set(at(c));
const save = (c: Ctx, body: Record<string, unknown>) => request(app).post(url(c)).set(at(c)).send(body);

const REGISTER = { 'Emp Code': 'employeeCode', 'Basic Pay': 'BASIC', 'H.R.A.': 'HRA', 'Net Pay': 'netPay' };

let owner: Ctx;
let other: Ctx;
beforeAll(async () => {
  owner = await makeOwner();
  other = await makeOwner();
});

describe('saved switch mappings', () => {
  it('saves a mapping by name and gives every pairing back', async () => {
    const res = await save(owner, { name: 'greytHR register', kind: 'register', mapping: REGISTER }).expect(201);
    expect(res.body.mapping).toMatchObject({ name: 'greytHR register', kind: 'register', mapping: REGISTER });
    const got = await list(owner, 'register').expect(200);
    expect(got.body.mappings.map((m: any) => m.name)).toEqual(['greytHR register']);
    expect(got.body.mappings[0].mapping).toEqual(REGISTER);
  });

  it('lists a mapping saved by one user for another user of the same company (AE5)', async () => {
    const ca = await makeMember(owner, ['PAYROLL::Payroll Settings::VIEW']);
    const got = await list(ca, 'register').expect(200);
    expect(got.body.mappings.map((m: any) => m.name)).toContain('greytHR register');
    /* Viewing is not saving. */
    await save(ca, { name: 'CA copy', kind: 'register', mapping: REGISTER }).expect(403);
  });

  it('never lists a mapping from another company', async () => {
    const got = await list(other, 'register').expect(200);
    expect(got.body.mappings).toEqual([]);
  });

  it('keeps kinds apart', async () => {
    const got = await list(owner, 'people').expect(200);
    expect(got.body.mappings).toEqual([]);
  });

  it('refuses a second mapping with the same name and kind', async () => {
    const res = await save(owner, { name: 'greytHR register', kind: 'register', mapping: { A: 'BASIC' } }).expect(409);
    expect(res.body.error).toMatch(/already/i);
    /* The same name under another kind is a different mapping. */
    await save(owner, { name: 'greytHR register', kind: 'ytd', mapping: { A: 'grossEarnings' } }).expect(201);
    /* Another company may use the same name. */
    await save(other, { name: 'greytHR register', kind: 'register', mapping: REGISTER }).expect(201);
  });

  it('refuses a bad body', async () => {
    await save(owner, { name: ' ', kind: 'register', mapping: REGISTER }).expect(400);
    await save(owner, { name: 'X', kind: 'payslips', mapping: REGISTER }).expect(400);
    await save(owner, { name: 'X', kind: 'register', mapping: { A: 5 } }).expect(400);
    await list(owner, 'payslips').expect(400);
  });

  it('deletes a mapping only in its own company', async () => {
    const created = await save(owner, { name: `Keka ${rnd()}`, kind: 'people', mapping: { 'Full Name': 'name' } }).expect(201);
    const id = created.body.mapping.id;
    await request(app).delete(`${url(other)}/${id}`).set(at(other)).expect(404);
    await request(app).delete(`${url(owner)}/${id}`).set(at(owner)).expect(200);
    const got = await list(owner, 'people').expect(200);
    expect(got.body.mappings.find((m: any) => m.id === id)).toBeUndefined();
  });
});
