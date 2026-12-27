import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { buildApp } from '../app.js';

/**
 * A branch you create is a branch you can use.
 *
 * Creating one wrote the branch and nothing else, so the person who had just
 * added it got 403 "No access to branch" the moment they switched to it: the
 * warehouses under it would not list, and no document could be raised there.
 * The branch existed and its author was locked out of it.
 */

const app = buildApp().listen(0, '127.0.0.1');
afterAll(() => new Promise((done) => app.close(done)));

const rnd = () => Math.random().toString(36).slice(2, 8);

type Ctx = { token: string; orgId: string; branchId: string };
let owner: Ctx;

const auth = (c: Ctx, branchId = c.branchId) => ({
  Authorization: `Bearer ${c.token}`,
  'x-org-id': c.orgId,
  'x-branch-id': branchId,
});

beforeAll(async () => {
  const email = `ba.${Date.now()}.${rnd()}@example.com`;
  const signup = await request(app)
    .post('/api/auth/signup')
    .send({ email, password: 'Passw0rd!23', name: 'Branch owner' })
    .expect(200);
  const setup = await request(app)
    .post('/api/auth/setup-company')
    .set('Authorization', `Bearer ${signup.body.token}`)
    .send({ companyName: `Branch Co ${Date.now()}-${rnd()}`, state: 'Karnataka' })
    .expect(200);
  owner = { token: signup.body.token, orgId: setup.body.company.orgId, branchId: setup.body.branch.id };
}, 60_000);

describe('a newly created branch is usable by its creator', () => {
  it('never rewrites a branch on import and rejects a different company in the review', async () => {
    const path = `/api/orgs/${owner.orgId}/branches`;
    const row = { createOnly: true, branchName: 'Original', addressLine1: 'One Main Road', state: 'Karnataka' };
    await request(app).post(path).set(auth(owner)).send({ ...row, branchCode: 'IMPORT', reviewedBy: 'another-operator' }).expect(403);
    const create = (branchCode: string) => request(app).post(path).set(auth(owner)).send({ ...row, branchCode });
    const both = await Promise.all([create('IMPORT'), create('import')]);
    expect(both.map(r => r.status).sort()).toEqual([201, 409]);
    expect(both.find(r => r.status === 409)?.body.code).toBe('BRANCH_EXISTS');
    const review = (orgId: string) => request(app).post(path + '/import-review').set(auth(owner)).send({ orgId, purpose: 'results', count: 1 });
    expect((await review(owner.orgId).expect(200)).body.orgId).toBe(owner.orgId);
    expect((await review('wrong')).status).toBeGreaterThanOrEqual(400);
  });

  it('uses one code identity for manual entry, spreadsheet creation and retry', async () => {
    const path = `/api/orgs/${owner.orgId}/branches`;
    const create = (branchCode: string, createOnly = false) => request(app).post(path).set(auth(owner))
      .send({ branchCode, ...(createOnly ? { createOnly } : {}), branchName: 'North', addressLine1: 'Main Road', state: 'Karnataka' });
    const first = await create('  North-01  ').expect(201);
    expect(first.body.branch.branchCode).toBe('North-01');
    expect((await create('NORTH-01', true).expect(409)).body.code).toBe('BRANCH_EXISTS');
    await create('north-01').expect(409);
    await create('   ').expect(400);
    const simultaneous = await Promise.all([create('West-02'), create('WEST-02', true)]);
    expect(simultaneous.map(r => r.status).sort()).toEqual([201, 409]);
    expect(simultaneous.find(r => r.status === 409)?.body.code).toBe('BRANCH_EXISTS');
    // Codes are literal values even when they contain SQL pattern characters.
    await create('WEST_02', true).expect(201);
    await create('WEST%02', true).expect(201);
  });

  it('lets the creator work in the branch straight away', async () => {
    const code = `B${rnd().slice(0, 4)}`.toUpperCase();
    const created = await request(app)
      .post(`/api/orgs/${owner.orgId}/branches`)
      .set(auth(owner))
      .send({
        branchCode: code,
        branchName: 'Mumbai Branch',
        branchType: 'SERVICE',
        addressLine1: '44 Nariman Point',
        city: 'Mumbai',
        state: 'Maharashtra',
        country: 'India',
        gstRegistrationType: 'UNREGISTERED',
      })
      .expect(201);

    const newBranchId = created.body.branch.id as string;
    expect(created.body.branch.branchType).toBe('SERVICE');

    // The request that used to come back 403.
    await request(app)
      .get(`/api/orgs/${owner.orgId}/warehouses`)
      .set(auth(owner, newBranchId))
      .expect(200);
  });

  it('lets a warehouse be created in it, which is what a branch is for', async () => {
    const code = `W${rnd().slice(0, 4)}`.toUpperCase();
    const created = await request(app)
      .post(`/api/orgs/${owner.orgId}/branches`)
      .set(auth(owner))
      .send({
        branchCode: code,
        branchName: 'Delhi Branch',
        /* A service branch holds no stock (Books, 14 Nov 2026), so the branch
           that is "for" warehouses is a trading one, opened with its first. */
        branchType: 'TRADING',
        warehouse: { code: `M${rnd().slice(0, 6)}`.toUpperCase(), name: 'Delhi Main', addressLine1: '9 Connaught Place', state: 'Delhi', country: 'India' },
        addressLine1: '9 Connaught Place',
        city: 'New Delhi',
        state: 'Delhi',
        country: 'India',
        gstRegistrationType: 'UNREGISTERED',
      })
      .expect(201);

    const branchId = created.body.branch.id as string;
    const wh = await request(app)
      .post(`/api/orgs/${owner.orgId}/warehouses`)
      .set(auth(owner, branchId))
      .send({ branchId, code: `D${rnd().slice(0, 6)}`.toUpperCase(), name: 'Delhi Store', state: 'Delhi', country: 'India' })
      .expect(201);

    expect(wh.body.warehouse.branchId).toBe(branchId);

    const list = await request(app)
      .get(`/api/orgs/${owner.orgId}/warehouses`)
      .set(auth(owner, branchId))
      .expect(200);
    expect((list.body.warehouses || []).some((w: any) => w.id === wh.body.warehouse.id)).toBe(true);
  });

  it('requires user-entered warehouse details for trading branches and saves both together', async () => {
    const code = `T${rnd().slice(0, 4)}`.toUpperCase();
    const payload = { branchCode: code, branchName: 'Trading Branch', branchType: 'TRADING', addressLine1: '1 Market Road', state: 'Karnataka', country: 'India', gstRegistrationType: 'UNREGISTERED' };
    await request(app).post(`/api/orgs/${owner.orgId}/branches`).set(auth(owner)).send(payload).expect(400);
    const warehouseCode = `H${rnd().slice(0, 6)}`.toUpperCase();
    const created = await request(app).post(`/api/orgs/${owner.orgId}/branches`).set(auth(owner)).send({ ...payload, warehouse: { code: warehouseCode, name: 'Trading Store', addressLine1: '2 Market Road', state: 'Karnataka', country: 'India' } }).expect(201);
    const list = await request(app).get(`/api/orgs/${owner.orgId}/warehouses`).set(auth(owner, created.body.branch.id)).expect(200);
    expect(list.body.warehouses.some((warehouse: any) => warehouse.code === warehouseCode && warehouse.branchId === created.body.branch.id)).toBe(true);
  });
});
