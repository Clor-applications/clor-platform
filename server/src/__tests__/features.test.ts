import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { buildApp } from '../app.js';
import { prisma } from '../utils/prisma.js';

/**
 * One listening server for the whole file, not one per request.
 *
 * supertest given an Express app binds a fresh ephemeral-port listener for
 * every single request; a run makes thousands of listen/close cycles, and
 * the suite's residual flake was a raw Node-level 400 "Bad Request" that
 * never reached Express (absent from both morgan and the anomaly log) —
 * socket churn, not application behaviour. Given an already-listening
 * server, supertest reuses it.
 */
const app = buildApp().listen(0);
afterAll(() => new Promise((done) => app.close(done)));
const rnd = () => Math.random().toString(36).slice(2, 8);

type Ctx = { token: string; orgId: string; branchId: string };
let owner: Ctx;

const auth = (c: Ctx) => ({
  Authorization: `Bearer ${c.token}`,
  'x-org-id': c.orgId,
  'x-branch-id': c.branchId,
});

beforeAll(async () => {
  const email = `feat.${Date.now()}.${rnd()}@example.com`;
  const signup = await request(app)
    .post('/api/auth/signup')
    .send({ email, password: 'Passw0rd!23', name: 'Feature owner' })
    .expect(200);
  const setup = await request(app)
    .post('/api/auth/setup-company')
    .set('Authorization', `Bearer ${signup.body.token}`)
    .send({ companyName: `Feature Co ${Date.now()}`, state: 'Karnataka' })
    .expect(200);
  owner = { token: signup.body.token, orgId: setup.body.company.orgId, branchId: setup.body.branch.id };
}, 60_000);

describe('feature toggles', () => {
  it('serves catalog defaults for a new org', async () => {
    const res = await request(app)
      .get(`/api/orgs/${owner.orgId}/features/catalog`)
      .set(auth(owner))
      .expect(200);

    const byKey = Object.fromEntries(res.body.features.map((f: any) => [f.key, f]));
    expect(byKey.inventory.enabled).toBe(true);
    // Off by default: these are opt-in capabilities.
    expect(byKey.multiCurrency.enabled).toBe(false);
    expect(byKey.batchSerial.enabled).toBe(false);
    expect(byKey.approvals.enabled).toBe(false);
    expect(byKey.centres.enabled).toBe(false);
    expect(byKey.costCenters.enabled).toBe(false);
    expect(byKey.profitCenters.enabled).toBe(false);
    // The ledger cannot be switched off.
    expect(byKey.ledger.locked).toBe(true);
    expect(byKey.ledger.enabled).toBe(true);
  });

  it('uses one Features switch for both cost and profit centre settings', async () => {
    const path = `/api/orgs/${owner.orgId}`;
    const on = await request(app).put(`${path}/features`).set(auth(owner)).send({ features: { centres: true } }).expect(200);
    expect(on.body.features.centres).toBe(true);
    expect(on.body.features.costCenters).toBe(true);
    expect(on.body.features.profitCenters).toBe(true);
    const cost = await request(app).get(`${path}/dimensions/COST_CENTRE`).set(auth(owner)).expect(200);
    const profit = await request(app).get(`${path}/dimensions/PROFIT_CENTRE`).set(auth(owner)).expect(200);
    expect(cost.body.settings.enabled).toBe(true);
    expect(profit.body.settings.enabled).toBe(true);
    await request(app).put(`${path}/dimensions/COST_CENTRE/settings`).set(auth(owner)).send({ enabled: false, mandatory: false, headerAllocation: true, lineAllocation: true, multipleAllocations: false, automaticRules: false }).expect(409);
    const off = await request(app).put(`${path}/features`).set(auth(owner)).send({ features: { centres: false } }).expect(200);
    expect(off.body.features.centres).toBe(false);
    expect(off.body.features.costCenters).toBe(false);
    expect(off.body.features.profitCenters).toBe(false);
  });

  it('imports centres into a group atomically within the selected company', async () => {
    const path = `/api/orgs/${owner.orgId}/dimensions/COST_CENTRE`;
    await request(app).put(`/api/orgs/${owner.orgId}/features`).set(auth(owner)).send({ features: { centres: true } }).expect(200);
    const suffix = rnd().toUpperCase();
    const group = await request(app).post(`${path}/groups`).set(auth(owner)).send({ name: `Operations ${suffix}`, parentGroupId: null }).expect(201);
    const imported = await request(app).post(`${path}/import`).set(auth(owner)).send({ rows: [
      { name: 'Office rent', groupName: group.body.group.name },
      { name: 'Administration', groupName: group.body.group.name },
    ] }).expect(201);
    expect(imported.body.centres.every((row: any) => row.groupId === group.body.group.id)).toBe(true);
    await request(app).post(`${path}/import`).set(auth(owner)).send({ rows: [
      { name: 'Would be valid', groupName: group.body.group.name },
      { name: 'Invalid branch', groupName: group.body.group.name, branchCode: 'OTHER-COMPANY' },
    ] }).expect(400);
    const after = await request(app).get(path).set(auth(owner)).expect(200);
    expect(after.body.centres.some((row: any) => row.name === 'Would be valid')).toBe(false);
  });

  it('creates one grouped centre for both types with selected branches and edits both records', async () => {
    const org = await prisma.org.findUniqueOrThrow({ where: { id: owner.orgId } });
    const second = await prisma.branch.create({ data: {
      accountId: org.accountId, orgId: owner.orgId, branchCode: `CB${rnd()}`,
      branchName: 'Second branch', addressLine1: 'Test address', state: 'Karnataka', country: 'India', createdByUserId: org.createdByUserId,
    } });
    const path = `/api/orgs/${owner.orgId}/dimensions/COST_CENTRE`;
    const groupCreated = await request(app).post(`${path}/groups`).set(auth(owner)).send({ name: `Operations ${rnd()}`, description: 'Shared group' }).expect(201);
    const childGroup = await request(app).post(`${path}/groups`).set(auth(owner)).send({ name: `Team ${rnd()}`, parentGroupId: groupCreated.body.group.id }).expect(201);
    await request(app).patch(`${path}/groups/${groupCreated.body.group.id}`).set(auth(owner)).send({ name: groupCreated.body.group.name, parentGroupId: childGroup.body.group.id }).expect(400);
    const created = await request(app).post(`${path}/centre-records`).set(auth(owner)).send({
      name: 'Shared operations', description: 'Both allocations', type: 'BOTH',
      branchIds: [owner.branchId, second.id], groupId: groupCreated.body.group.id,
    }).expect(201);
    expect(created.body.centres).toHaveLength(2);
    expect(created.body.centres.every((row: any) => !Object.hasOwn(row, 'code'))).toBe(true);
    expect(Object.hasOwn(groupCreated.body.group, 'code')).toBe(false);
    expect(created.body.centres.map((row: any) => row.kind).sort()).toEqual(['COST_CENTRE', 'PROFIT_CENTRE']);
    expect(new Set(created.body.centres.map((row: any) => row.sharedKey)).size).toBe(1);
    expect(created.body.centres.every((row: any) => JSON.parse(row.branchIdsJson).length === 2)).toBe(true);
    const groups = await request(app).get(`${path}/groups`).set(auth(owner)).expect(200);
    const group = groups.body.groups.find((row: any) => row.id === created.body.centres[0].groupId);
    expect(group.name).toMatch(/^Operations /);
    await request(app).delete(`${path}/groups/${group.id}`).set(auth(owner)).expect(409);
    const edited = await request(app).patch(`${path}/centre-records/${created.body.centres[0].id}`).set(auth(owner)).send({
      name: 'Shared operations updated', description: '', type: 'BOTH', branchIds: null, groupId: group.id,
    }).expect(200);
    expect(edited.body.centres.every((row: any) => row.name === 'Shared operations updated' && row.branchIdsJson === null)).toBe(true);
    await request(app).delete(`${path}/centre-records/${created.body.centres[0].id}`).set(auth(owner)).expect(200);
    const inactive = await prisma.accountingDimension.findMany({ where: { sharedKey: created.body.centres[0].sharedKey } });
    expect(inactive.every((row) => !row.isActive)).toBe(true);
    await request(app).patch(`${path}/centre-records/${created.body.centres[0].id}/activate`).set(auth(owner)).expect(200);
    const active = await prisma.accountingDimension.findMany({ where: { sharedKey: created.body.centres[0].sharedKey } });
    expect(active.every((row) => row.isActive)).toBe(true);
    await request(app).post(`${path}/centre-records`).set(auth(owner)).send({
      name: 'Invalid branch', type: 'COST_CENTRE', branchIds: [second.id, 'foreign'], groupId: group.id,
    }).expect(400);
  });

  it('does not carry centre switches or masters into another company', async () => {
    const signup = await request(app).post('/api/auth/signup').send({ email: `other-centre.${Date.now()}.${rnd()}@example.com`, password: 'Passw0rd!23', name: 'Other owner' }).expect(200);
    const setup = await request(app).post('/api/auth/setup-company').set('Authorization', `Bearer ${signup.body.token}`).send({ companyName: `Other centre co ${rnd()}`, state: 'Karnataka' }).expect(200);
    const other = { token: signup.body.token, orgId: setup.body.company.orgId, branchId: setup.body.branch.id };
    const flags = await request(app).get(`/api/orgs/${other.orgId}/features`).set(auth(other)).expect(200);
    expect(flags.body.features.centres).toBe(false);
    expect(flags.body.features.costCenters).toBe(false);
    expect(flags.body.features.profitCenters).toBe(false);
    const centres = await request(app).get(`/api/orgs/${other.orgId}/dimensions/COST_CENTRE`).set(auth(other)).expect(200);
    expect(centres.body.centres).toEqual([]);
  });

  it('persists a change and reports it to every member', async () => {
    await request(app)
      .put(`/api/orgs/${owner.orgId}/features`)
      .set(auth(owner))
      .send({ features: { warehouses: false, approvals: true } })
      .expect(200);

    const res = await request(app).get(`/api/orgs/${owner.orgId}/features`).set(auth(owner)).expect(200);
    expect(res.body.features.warehouses).toBe(false);
    expect(res.body.features.approvals).toBe(true);
  });

  it('forces dependent features off when the parent is off', async () => {
    const res = await request(app)
      .put(`/api/orgs/${owner.orgId}/features`)
      .set(auth(owner))
      .send({ features: { inventory: false, warehouses: true, stockTransfers: true, batchSerial: true } })
      .expect(200);

    // Stored as true, but inventory is off, so the effective value is false.
    expect(res.body.features.inventory).toBe(false);
    expect(res.body.features.warehouses).toBe(false);
    expect(res.body.features.stockTransfers).toBe(false);
    expect(res.body.features.batchSerial).toBe(false);

    // Turning the parent back on restores the children's own settings.
    const back = await request(app)
      .put(`/api/orgs/${owner.orgId}/features`)
      .set(auth(owner))
      .send({ features: { inventory: true } })
      .expect(200);
    expect(back.body.features.stockTransfers).toBe(true);
    expect(back.body.features.batchSerial).toBe(true);
  });

  it('rejects an unknown feature key', async () => {
    const res = await request(app)
      .put(`/api/orgs/${owner.orgId}/features`)
      .set(auth(owner))
      .send({ features: { teleporter: true } })
      .expect(400);
    expect(String(res.body.error)).toMatch(/unknown feature/i);
  });

  it('needs company-settings permission to change features', async () => {
    const role = await request(app)
      .post(`/api/orgs/${owner.orgId}/roles`)
      .set(auth(owner))
      .send({ name: `NoSettings ${rnd()}`, roleType: 'CUSTOM', permissions: [] })
      .expect(201);
    await request(app)
      .put(`/api/orgs/${owner.orgId}/roles/${role.body.role.id}/permissions`)
      .set(auth(owner))
      .send({ permissions: ['SALES::Invoices::VIEW'] })
      .expect(200);

    const email = `nf.${Date.now()}.${rnd()}@example.com`;
    const user = await request(app)
      .post('/api/users')
      .set(auth(owner))
      .send({
        email,
        fullName: 'No settings',
        password: 'Passw0rd!23',
        orgIds: [owner.orgId],
        branchIdsByOrg: { [owner.orgId]: [owner.branchId] },
      })
      .expect(201);
    await request(app)
      .post(`/api/orgs/${owner.orgId}/users/${user.body.user.id}/roles`)
      .set(auth(owner))
      .send({ roleId: role.body.role.id, branchId: null })
      .expect(201);

    const login = await request(app)
      .post('/api/auth/login')
      .send({ emailOrUsername: email, password: 'Passw0rd!23' })
      .expect(200);
    const member = { token: login.body.token, orgId: owner.orgId, branchId: owner.branchId };

    // Readable by any member so the UI can render...
    await request(app).get(`/api/orgs/${owner.orgId}/features`).set(auth(member)).expect(200);
    // ...but not changeable.
    await request(app)
      .put(`/api/orgs/${owner.orgId}/features`)
      .set(auth(member))
      .send({ features: { inventory: false } })
      .expect(403);
  });
});
