import { afterAll, expect, it } from 'vitest';
import request from 'supertest';
import { buildApp } from '../app.js';

const app = buildApp().listen(0, '127.0.0.1');
afterAll(() => new Promise((done) => app.close(done)));
const suffix = () => Math.random().toString(36).slice(2, 9);

it('assigns a branch role and warehouse together without granting other modules', async () => {
  const email = `scope-owner-${suffix()}@example.com`;
  const signup = await request(app).post('/api/auth/signup').send({ email, password: 'Passw0rd!23', name: 'Scope owner' }).expect(200);
  const setup = await request(app).post('/api/auth/setup-company').set('Authorization', `Bearer ${signup.body.token}`).send({ companyName: `Scope ${suffix()}`, state: 'Karnataka' }).expect(200);
  const orgId = setup.body.company.orgId;
  const branchId = setup.body.branch.id;
  const headers = { Authorization: `Bearer ${signup.body.token}`, 'x-org-id': orgId, 'x-branch-id': branchId };
  const roleRes = await request(app).get(`/api/orgs/${orgId}/roles`).set(headers).expect(200);
  const sales = roleRes.body.roles.find((role: any) => role.name === 'Sales User');
  const warehouseRes = await request(app).post(`/api/orgs/${orgId}/warehouses`).set(headers).send({ branchId, code: `W${suffix()}`, name: 'Assigned store', state: 'Karnataka' }).expect(201);
  const warehouseId = warehouseRes.body.warehouse.id;
  const colleagueEmail = `scope-user-${suffix()}@example.com`;
  const created = await request(app).post('/api/users').set(headers).send({ email: colleagueEmail, fullName: 'Sales clerk', password: 'Passw0rd!23', orgIds: [orgId], branchIdsByOrg: { [orgId]: [branchId] } }).expect(201);
  const userId = created.body.user.id;
  await request(app).put(`/api/orgs/${orgId}/users/${userId}/access`).set(headers).send({ branches: [{ branchId, roleId: sales.id }], warehouseIds: [warehouseId] }).expect(200);
  const access = await request(app).get(`/api/orgs/${orgId}/users/${userId}/access`).set(headers).expect(200);
  expect(access.body.branchIds).toEqual([branchId]);
  expect(access.body.warehouseIds).toEqual([warehouseId]);
  // The same list also names each role for the access panel; the editor reads where it applies and which role it is.
  expect(access.body.roles.map((row: any) => ({ branchId: row.branchId, roleId: row.roleId }))).toEqual([{ branchId, roleId: sales.id }]);

  const login = await request(app).post('/api/auth/login').send({ emailOrUsername: colleagueEmail, password: 'Passw0rd!23' }).expect(200);
  const clerk = { Authorization: `Bearer ${login.body.token}`, 'x-org-id': orgId, 'x-branch-id': branchId, 'x-warehouse-id': warehouseId };
  const permissions = await request(app).get(`/api/orgs/${orgId}/permissions/me`).set(clerk).expect(200);
  expect(permissions.body.permissions).toContain('SALES::Invoices::CREATE');
  expect(permissions.body.permissions).not.toContain('PURCHASE::Bills::CREATE');
  const east = (await request(app).post(`/api/orgs/${orgId}/branches`).set(headers).send({
    branchName: 'East office', branchCode: 'EAST', branchType: 'SERVICE', city: 'Pune', state: 'Maharashtra',
    country: 'India', addressLine1: '12 Main Street', gstRegistrationType: 'UNREGISTERED',
  }).expect(201)).body.branch.id;
  const exporter = (await request(app).post(`/api/orgs/${orgId}/roles`).set(headers).send({ name: 'Branch analyst', roleType: 'CUSTOM', permissions: [] }).expect(201)).body.role;
  await request(app).put(`/api/orgs/${orgId}/roles/${exporter.id}/permissions`).set(headers).send({ permissions: ['SETTINGS::Company data::EXPORT'] }).expect(200);
  const path = `/api/orgs/${orgId}/users/${userId}/access`;
  const change = { branches: [{ branchId: east, roleId: exporter.id }], expected: access.body.version };
  expect(access.body.version).toMatch(/^[0-9a-f]{64}$/);
  await request(app).put(path).set(headers).send(change).expect(200);
  const stale = await request(app).put(path).set(headers).send({ ...change, branches: [{ branchId, roleId: sales.id }] }).expect(409);
  expect(stale.body.code).toBe('ACCESS_CHANGED');
  const updated = (await request(app).get(path).set(headers).expect(200)).body;
  expect(updated).toMatchObject({ branchIds: [east], warehouseIds: [], warehouseRoles: [] });
  expect(updated.version).not.toBe(access.body.version);
  const staleBranches = await request(app).post(`/api/orgs/${orgId}/users/${userId}/branches`).set(headers)
    .send({ branchIds: [branchId], expectedBranchIds: [branchId] }).expect(409);
  expect(staleBranches.body.code).toBe('ACCESS_CHANGED');
  // Keep the same signed-in session, including an old bookmarked branch and warehouse.
  for (const route of ['branches', 'branches?download=1', 'warehouses', 'permissions/me', 'export?scope=configuration']) {
    await request(app).get(`/api/orgs/${orgId}/${route}`).set(clerk).expect(403);
  }
  const moved = { ...clerk, 'x-branch-id': east };
  const directory = await request(app).get(`/api/orgs/${orgId}/branches?download=1`).set(headers).expect(200);
  expect(directory.body.download.orgId).toBe(orgId);
  expect(directory.headers['cache-control']).toContain('no-store');
  const members = await request(app).get('/api/account/people?download=1').set(headers).expect(200);
  expect(members.body.download.orgId).toBe(orgId);
  await request(app).get('/api/account/people?download=1').set(clerk).expect(403);
  const options = (await request(app).get(`/api/orgs/${orgId}/branches`).set(moved).expect(200)).body.branches;
  expect(options.map((r: any) => r.id)).toEqual([east]);
  expect((await request(app).get(`/api/orgs/${orgId}/warehouses`).set(moved).expect(200)).body.warehouses).toEqual([]);
  const now = await request(app).get(`/api/orgs/${orgId}/permissions/me`).set(moved).expect(200);
  expect(now.body.permissions).not.toContain('SALES::Invoices::CREATE');
  const download = await request(app).get(`/api/orgs/${orgId}/export?scope=configuration`).set(moved).expect(403);
  expect(download.body.code).toBe('COMPANY_EXPORT_SCOPE');
  expect((await request(app).get(`/api/orgs/${orgId}/branches`).set(headers).expect(200)).body.branches).toHaveLength(2);

});

it('adds a warehouse role only in its assigned warehouse', async () => {
  const email = `warehouse-owner-${suffix()}@example.com`;
  const signup = await request(app).post('/api/auth/signup').send({ email, password: 'Passw0rd!23', name: 'Warehouse owner' }).expect(200);
  const setup = await request(app).post('/api/auth/setup-company').set('Authorization', `Bearer ${signup.body.token}`).send({ companyName: `Warehouse ${suffix()}`, state: 'Karnataka' }).expect(200);
  const orgId = setup.body.company.orgId;
  const branchId = setup.body.branch.id;
  const headers = { Authorization: `Bearer ${signup.body.token}`, 'x-org-id': orgId, 'x-branch-id': branchId };
  const roles = (await request(app).get(`/api/orgs/${orgId}/roles`).set(headers).expect(200)).body.roles;
  const viewer = roles.find((role: any) => role.name === 'Viewer');
  const sales = roles.find((role: any) => role.name === 'Sales User');
  const first = (await request(app).post(`/api/orgs/${orgId}/warehouses`).set(headers).send({ branchId, code: `W${suffix()}`, name: 'Sales store', state: 'Karnataka' }).expect(201)).body.warehouse.id;
  const second = (await request(app).post(`/api/orgs/${orgId}/warehouses`).set(headers).send({ branchId, code: `W${suffix()}`, name: 'Other store', state: 'Karnataka' }).expect(201)).body.warehouse.id;
  const colleagueEmail = `warehouse-user-${suffix()}@example.com`;
  const userId = (await request(app).post('/api/users').set(headers).send({ email: colleagueEmail, fullName: 'Warehouse clerk', password: 'Passw0rd!23', orgIds: [orgId], branchIdsByOrg: { [orgId]: [branchId] } }).expect(201)).body.user.id;
  await request(app).put(`/api/orgs/${orgId}/users/${userId}/access`).set(headers).send({ branches: [{ branchId, roleId: viewer.id }], warehouseIds: [first, second], warehouseRoles: [{ warehouseId: first, roleId: sales.id }] }).expect(200);
  const login = await request(app).post('/api/auth/login').send({ emailOrUsername: colleagueEmail, password: 'Passw0rd!23' }).expect(200);
  const clerk = { Authorization: `Bearer ${login.body.token}`, 'x-org-id': orgId, 'x-branch-id': branchId };
  const baseline = await request(app).get(`/api/orgs/${orgId}/permissions/me`).set(clerk).expect(200);
  const atFirst = await request(app).get(`/api/orgs/${orgId}/permissions/me`).set({ ...clerk, 'x-warehouse-id': first }).expect(200);
  const atSecond = await request(app).get(`/api/orgs/${orgId}/permissions/me`).set({ ...clerk, 'x-warehouse-id': second }).expect(200);
  expect(baseline.body.permissions).not.toContain('SALES::Invoices::CREATE');
  expect(atFirst.body.permissions).toContain('SALES::Invoices::CREATE');
  expect(atSecond.body.permissions).not.toContain('SALES::Invoices::CREATE');
});
