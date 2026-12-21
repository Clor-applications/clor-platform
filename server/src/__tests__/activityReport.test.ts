import request from 'supertest';
import { afterAll, afterEach, expect, it, vi } from 'vitest';
import { buildApp } from '../app.js';
import { platformPrisma as db } from '../utils/platformPrisma.js';
import { clearAccessCache } from '../utils/accessCache.js';
import { opsKit, rnd, at } from './opsTestKit.js';

const app = buildApp().listen(0, '127.0.0.1');
const { company } = opsKit(app);
afterAll(() => new Promise(done => app.close(done)));
afterEach(() => { vi.unstubAllEnvs(); clearAccessCache(); });

async function setup() {
  const owner = await company();
  const { accountId, orgId, userId, branchId } = owner;
  const branch = await db.branch.create({ data: { accountId, orgId, branchCode: 'WEST', branchName: 'West', addressLine1: '1 Main Road',
    state: 'Karnataka', country: 'India', createdByUserId: userId } });
  await db.userBranchMembership.create({ data: { accountId, orgId, userId, branchId: branch.id } });
  const path = '/api/orgs/' + orgId;
  const read = (filters: object, access = at(owner), suffix = '') => request(app).get(path + '/audit' + suffix).set(access).query(filters);
  const source = { accountId, orgId, branchId: branch.id, entity: 'Role', action: 'ADD_ROLE', createdByUserId: userId };
  const dates = ['2025-01-31T18:29:59.999Z','2025-01-31T18:30:00Z','2025-02-28T18:29:59.999Z','2025-02-28T18:29:59.999Z','2025-02-28T18:30:00Z'];
  await db.auditLog.createMany({ data: [
    { ...source, branchId: '', entity: 'AttendanceRequest', action: 'APPROVE', entityId: 'portal-1', message: 'Portal change', createdAt: new Date(dates[1]) },
    ...dates.map((at, i) => ({ ...source, entityId: 'role-' + i, createdAt: new Date(at), message: 'West change ' + i })),
    { ...source, branchId, entity: 'User', action: 'ADD_USER', entityId: 'user-1', message: 'East change', createdAt: new Date(dates[1]) },
  ] });
  const filters = { report: 'summary', branchId: branch.id, from: '2025-02-01', to: '2025-02-28', limit: 2 };
  return { owner, branch, read, path, filters };
}

it('reconciles a branch month, action counts, filters and export with equal timestamps and no spillover', async () => {
  const { read, owner, filters } = await setup();
  const first = (await read(filters).expect(200)).body;
  expect(first).toMatchObject({ total: 3, canExport: true, branchIds: [filters.branchId], totals: [{ entity: 'Role', action: 'ADD_ROLE', count: 3 }] });
  expect(first.entries).toHaveLength(2);
  const older = { ...filters, asOf: first.asOf, cursor: first.nextCursor, report: 'export' };
  const second = (await read(older).expect(200)).body;
  expect(second.entries.map((e: any) => e.entityId)).toEqual(['role-1']);
  expect(new Set([...first.entries, ...second.entries].map(e => e.id)).size).toBe(3);
  await read({ ...older, branchId: owner.branchId }).expect(409);
  await read({ ...filters, branchId: 'wrong' }).expect(403);
  await read({ ...filters, to: '2025-01-31' }).expect(400);
  expect((await read({ ...filters, q: 'East' }).expect(200)).body.total).toBe(0);
  expect((await read({ branchId: filters.branchId }, undefined, '/facets').expect(200)).body.actions).toEqual(['ADD_ROLE']);
  vi.stubEnv('ACCESS_CACHE_TTL_MS', '60000');
  await read(filters).expect(200);
  await db.userBranchMembership.deleteMany({ where: { userId: owner.userId, branchId: filters.branchId } });
  await read(filters).expect(403);
  await read(older).expect(403);
  await read({ branchId: filters.branchId }, undefined, '/facets').expect(403);
  expect((await read({ ...filters, branchId: owner.branchId }).expect(200)).body.total).toBe(1);
});

it('separates membership, permission to view, and permission to download by branch', async () => {
  const { owner, read, filters, path } = await setup();
  const roles = path + '/roles';
  const role = (await request(app).post(roles).set(at(owner)).send({ name: 'Audit ' + rnd(), roleType: 'CUSTOM', permissions: [] }).expect(201)).body.role;
  await request(app).put(roles + '/' + role.id + '/permissions').set(at(owner)).send({ permissions: ['SETTINGS::Audit trail::VIEW'] }).expect(200);
  const email = rnd() + '@example.com', password = 'Passw0rd!23';
  const { user } = (await request(app).post('/api/users').set(at(owner)).send({ email, fullName: 'Report reader', password, orgIds: [owner.orgId],
    branchIdsByOrg: { [owner.orgId]: [owner.branchId, filters.branchId] } }).expect(201)).body;
  await request(app).post(path + '/users/' + user.id + '/roles').set(at(owner)).send({ roleId: role.id, branchId: owner.branchId }).expect(201);
  const token = (await request(app).post('/api/auth/login').send({ email, password }).expect(200)).body.token;
  const access = at({ ...owner, token });
  vi.stubEnv('ACCESS_CACHE_TTL_MS', '60000');
  const response = (await read({ report: 'summary', q: 'change', from: filters.from, to: filters.to }, access).expect(200)).body;
  expect(response).toMatchObject({ total: 1, canExport: false, branchIds: [owner.branchId] });
  expect(JSON.stringify(response)).not.toContain('West');
  expect(response.includesCompany).toBe(false);
  expect((await read({ entityId: 'portal-1' }, access).expect(200)).body.entries).toHaveLength(0);
  expect((await read({}, access, '/facets').expect(200)).body.actions).not.toContain('APPROVE');
  expect((await read({}, access, '/facets').expect(200)).body.actions).not.toContain('ADD_ROLE');
  await read(filters, access).expect(403);
  await read({ report: 'export', branchId: owner.branchId }, access).expect(403);
  await db.userRoleAssignment.deleteMany({ where: { userId: user.id, roleId: role.id } });
  await read({ report: 'summary' }, access).expect(403);
  await read({}, access, '/facets').expect(403);
});

it('shows unassigned employee app activity only with company permission and access to every branch', async () => {
  const { read, owner, filters } = await setup();
  const query = { entityId: 'portal-1' };
  const summary = (await read({ ...query, report: 'summary' }).expect(200)).body;
  expect(summary).toMatchObject({ includesCompany: true, total: 1, canExport: true });
  expect(summary.branchIds).not.toContain('');
  expect((await read({ ...query, report: 'export' }).expect(200)).body.entries).toEqual(summary.entries);
  expect((await read({}, undefined, '/facets').expect(200)).body.actions).toContain('APPROVE');
  expect((await read({ ...query, branchId: filters.branchId }).expect(200)).body.entries).toHaveLength(0);
  await db.userBranchMembership.deleteMany({ where: { userId: owner.userId, branchId: filters.branchId } });
  expect((await read(query).expect(200)).body.entries).toHaveLength(0);
  expect((await read({ ...query, report: 'summary' }).expect(200)).body).toMatchObject({ includesCompany: false, total: 0 });
  expect((await read({ ...query, report: 'export' }).expect(200)).body.entries).toHaveLength(0);
  expect((await read({}, undefined, '/facets').expect(200)).body.actions).not.toContain('APPROVE');
});
