import { afterAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';

/*
 * Start a company from a setup (plan 2026-12-07-1835, U2 and U3): saved setups
 * are snapshots of setup areas, never records; applying one into a new company
 * gives the same names with new ids and remapped links; a failed area retries
 * without duplicates; and only the saver's account administrators reach them.
 */
const { buildApp } = await import('../app.js');
const { platformPrisma } = await import('../utils/platformPrisma.js');
const { peoplePrisma } = await import('../utils/peoplePrisma.js');
const { payrollPrisma } = await import('../utils/payrollPrisma.js');
const { outsideTenant } = await import('../utils/tenantScope.js');
const { createCompany } = await import('../services/accountProvisioning.js');
const { AREAS, RECORD_TABLES, RECORD_PATTERNS } = await import('../services/companySetup/registry.js');
const { payArea } = await import('../services/companySetup/areas/pay.js');
const { applyStart, createStart } = await import('../services/companySetup/apply.js');

const app = buildApp().listen(0, '127.0.0.1');
afterAll(() => new Promise((done) => app.close(done)));

const rnd = () => `${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
const bypass = <T>(fn: () => Promise<T>) => outsideTenant('test', fn);

async function owner(label: string) {
  const email = `setup.${label}.${rnd()}@example.com`;
  const signup = await request(app).post('/api/auth/signup').send({ email, password: 'Passw0rd!23', name: `${label} owner` }).expect(200);
  const setup = await request(app).post('/api/auth/setup-company').set(bearer(signup.body.token)).send({ companyName: `Setup ${label} ${rnd()}`, state: 'Karnataka' }).expect(200);
  const claims = jwt.decode(signup.body.token) as { userId: string; accountId: string };
  return { token: signup.body.token as string, orgId: setup.body.company.orgId as string, ...claims };
}

/* A source company with a role, lists, leave types that name an employee type, a holiday, and a structure with lines. */
async function seed(c: { accountId: string; orgId: string; userId: string }) {
  const base = { accountId: c.accountId, orgId: c.orgId, createdByUserId: c.userId };
  const perms = await bypass(() => platformPrisma.permission.findMany({ take: 3, orderBy: { id: 'asc' } }));
  await bypass(() =>
    platformPrisma.role.create({
      data: { ...base, branchId: null, name: 'Cashier', roleType: 'CUSTOM', permissions: { create: perms.map((p) => ({ accountId: c.accountId, orgId: c.orgId, permissionId: p.id })) } },
    }),
  );
  const parent = await peoplePrisma.department.create({ data: { ...base, name: 'Operations' } });
  await peoplePrisma.department.create({ data: { ...base, name: 'Stores', parentId: parent.id } });
  const permanent = await peoplePrisma.employeeType.create({ data: { ...base, name: 'Permanent staff' } });
  await peoplePrisma.grade.create({ data: { ...base, name: 'G1' } });
  await peoplePrisma.leaveType.create({ data: { ...base, name: 'Casual leave', code: 'CL', annualDays: 12, employeeTypeIds: [permanent.id], entitlements: [{ employeeTypeId: permanent.id, annualDays: 14 }] } });
  await peoplePrisma.holiday.create({ data: { accountId: c.accountId, orgId: c.orgId, createdByUserId: c.userId, date: '2027-01-26', name: 'Republic Day' } });
  const group = await payrollPrisma.payGroup.create({ data: { ...base, name: 'Monthly staff' } });
  const basic = await payrollPrisma.salaryComponent.create({ data: { ...base, name: 'Basic', code: 'BASIC', type: 'EARNING', calculationMethod: 'PERCENTAGE', percentage: '50' } });
  const hra = await payrollPrisma.salaryComponent.create({ data: { ...base, name: 'HRA', code: 'HRA', type: 'EARNING' } });
  const structure = await payrollPrisma.salaryStructure.create({ data: { ...base, name: 'Staff 2027', effectiveFrom: '2027-04-01', payGroupId: group.id } });
  await payrollPrisma.salaryStructureComponent.createMany({
    data: [
      { accountId: c.accountId, orgId: c.orgId, structureId: structure.id, componentId: basic.id, displayOrder: 1 },
      { accountId: c.accountId, orgId: c.orgId, structureId: structure.id, componentId: hra.id, isBalancing: true, displayOrder: 2 },
    ],
  });
  return { permanent, group, basic, hra, structure, perms };
}

const ALL = ['apps', 'roles', 'lists', 'holidays', 'leave', 'pay'];
const save = (c: { token: string }, body: Record<string, unknown>) => request(app).post('/api/accounts/setups').set(bearer(c.token)).send(body);

async function secondCompany(c: { accountId: string; userId: string }) {
  const { org } = await createCompany({ accountId: c.accountId, userId: c.userId, companyName: `Target ${rnd()}`, state: 'Karnataka' });
  return org.id;
}

describe('records stay out (KTD8)', () => {
  it('no area names a record table', () => {
    for (const area of AREAS) {
      expect(area.tables.length).toBeGreaterThan(0);
      for (const t of area.tables) {
        expect(RECORD_TABLES.has(t), `${area.key} reads ${t}`).toBe(false);
        for (const p of RECORD_PATTERNS) expect(p.test(t.split('.')[1]), `${area.key} reads ${t}`).toBe(false);
      }
    }
  });
});

describe('saved setups and the apply engine', () => {
  it('captures, applies into a fresh company with new ids and remapped links, and the setup holds no records', async () => {
    const a = await owner('copy');
    const src = await seed(a);
    await bypass(() => platformPrisma.companySetupWork.create({ data: {
      orgId: a.orgId, accountId: a.accountId, step: 'invite', ownerId: a.userId, updatedBy: a.userId,
      issue: 'permission', ticketId: 'private-support-reference',
    } }));
    const saved = (await save(a, { orgId: a.orgId, name: 'Retail standard', areas: ALL }).expect(201)).body.setup;
    expect(saved.areas).toEqual(ALL);
    const row = await bypass(() => platformPrisma.companySetup.findUniqueOrThrow({ where: { id: saved.id } }));
    expect(JSON.stringify(row.data)).not.toMatch(/"employeeId"|ptRegistrationsJson|expenseLedgerId/);

    expect(JSON.stringify(row.data)).not.toMatch(/private-support-reference|"ownerId"|"ticketId"/);
    const orgId = await secondCompany(a);
    const start = await createStart({ accountId: a.accountId, userId: a.userId, orgId, source: 'setup', setupId: saved.id, areas: ALL });
    const done = await applyStart(start.id);
    expect(done.status).toBe('done');
    expect(await bypass(() => platformPrisma.companySetupWork.count({ where: { orgId } }))).toBe(0);

    const role = await bypass(() => platformPrisma.role.findFirstOrThrow({ where: { orgId, name: 'Cashier' }, include: { permissions: true } }));
    expect(role.permissions.map((p) => p.permissionId).sort()).toEqual(src.perms.map((p) => p.id).sort());
    expect(await bypass(() => platformPrisma.role.count({ where: { orgId, name: 'Owner' } }))).toBe(1);

    const stores = await peoplePrisma.department.findFirstOrThrow({ where: { orgId, name: 'Stores' } });
    const ops = await peoplePrisma.department.findFirstOrThrow({ where: { orgId, name: 'Operations' } });
    expect(stores.parentId).toBe(ops.id);

    const type = await peoplePrisma.employeeType.findFirstOrThrow({ where: { orgId, name: 'Permanent staff' } });
    expect(type.id).not.toBe(src.permanent.id);
    const leave = await peoplePrisma.leaveType.findFirstOrThrow({ where: { orgId, name: 'Casual leave' } });
    expect(leave.employeeTypeIds).toEqual([type.id]);
    expect((leave.entitlements as any[])[0].employeeTypeId).toBe(type.id);
    expect(await peoplePrisma.holiday.count({ where: { orgId, name: 'Republic Day' } })).toBe(1);

    const structure = await payrollPrisma.salaryStructure.findFirstOrThrow({ where: { orgId, name: 'Staff 2027' }, include: { components: true } });
    expect(structure.id).not.toBe(src.structure.id);
    const group = await payrollPrisma.payGroup.findFirstOrThrow({ where: { orgId, name: 'Monthly staff' } });
    expect(structure.payGroupId).toBe(group.id);
    const comps = await payrollPrisma.salaryComponent.findMany({ where: { orgId } });
    expect(structure.components.map((l) => l.componentId).sort()).toEqual(comps.filter((x) => ['BASIC', 'HRA'].includes(x.code)).map((x) => x.id).sort());
    expect(String(comps.find((x) => x.code === 'BASIC')!.percentage)).toBe('50');

    expect(await peoplePrisma.employee.count({ where: { orgId } })).toBe(0);
  });

  it('retries a failed area without duplicating the areas already done', async () => {
    const a = await owner('retry');
    await seed(a);
    const saved = (await save(a, { orgId: a.orgId, name: 'Retry', areas: ALL }).expect(201)).body.setup;
    const orgId = await secondCompany(a);
    const start = await createStart({ accountId: a.accountId, userId: a.userId, orgId, source: 'setup', setupId: saved.id, areas: ALL });

    const spy = vi.spyOn(payArea, 'apply').mockImplementationOnce(async (tx: any, target) => {
      /* Half done, then it breaks: the transaction must take the half back. */
      await tx.payGroup.create({ data: { accountId: target.accountId, orgId: target.orgId, name: 'Monthly staff', createdByUserId: target.userId } });
      throw new Error('forced failure');
    });
    const first = await applyStart(start.id);
    expect(first.status).toBe('failed');
    expect((first.areaStatus as any).pay).toMatchObject({ status: 'failed', error: 'forced failure' });
    expect((first.areaStatus as any).leave.status).toBe('done');
    expect(await payrollPrisma.payGroup.count({ where: { orgId } })).toBe(0);
    spy.mockRestore();

    const second = await applyStart(start.id);
    expect(second.status).toBe('done');
    expect(await peoplePrisma.leaveType.count({ where: { orgId, name: 'Casual leave' } })).toBe(1);
    expect(await bypass(() => platformPrisma.role.count({ where: { orgId, name: 'Cashier' } }))).toBe(1);
    expect(await payrollPrisma.payGroup.count({ where: { orgId } })).toBe(1);
    expect(await payrollPrisma.salaryStructure.count({ where: { orgId } })).toBe(1);

    /* A third run finds every area done and changes nothing. */
    await applyStart(start.id);
    expect(await peoplePrisma.department.count({ where: { orgId } })).toBe(2);
  });

  it('keeps the setup as saved when the source changes later (R9)', async () => {
    const a = await owner('snapshot');
    await seed(a);
    const saved = (await save(a, { orgId: a.orgId, name: 'Snapshot', areas: ['leave'] }).expect(201)).body.setup;
    await peoplePrisma.leaveType.updateMany({ where: { orgId: a.orgId, name: 'Casual leave' }, data: { name: 'Casual leave (changed)', annualDays: 3 } });
    await peoplePrisma.leaveType.create({ data: { accountId: a.accountId, orgId: a.orgId, createdByUserId: a.userId, name: 'Added later' } });

    const orgId = await secondCompany(a);
    const start = await createStart({ accountId: a.accountId, userId: a.userId, orgId, source: 'setup', setupId: saved.id, areas: ['leave'] });
    await applyStart(start.id);
    const names = (await peoplePrisma.leaveType.findMany({ where: { orgId }, select: { name: true, annualDays: true } })).map((t) => `${t.name}:${t.annualDays}`);
    expect(names).toContain('Casual leave:12');
    expect(names.join()).not.toMatch(/changed|Added later/);
  });
});

describe('starting from the sample company', () => {
  it('captures the sample once per FILL_VERSION and applies it into a new company', async () => {
    /* The skeleton only: the full fill drives the whole API and belongs to the sample's own suite. */
    vi.stubEnv('EXPLORE_SAMPLE_FILL', 'off');
    try {
      const a = await owner('sample');
      const orgId = await secondCompany(a);
      const start = await createStart({ accountId: a.accountId, userId: a.userId, orgId, source: 'sample', areas: ALL });
      expect((await applyStart(start.id)).status).toBe('done');
      const again = await createStart({ accountId: a.accountId, userId: a.userId, orgId, source: 'sample', areas: ALL });
      expect((await applyStart(again.id)).status).toBe('done');
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe('who reaches saved setups', () => {
  it('lists, renames and deletes for the owner; another account sees none and gets 404', async () => {
    const a = await owner('auth');
    const b = await owner('other');
    const saved = (await save(a, { orgId: a.orgId, name: 'Mine', areas: ['roles'] }).expect(201)).body.setup;

    const listA = (await request(app).get('/api/accounts/setups').set(bearer(a.token)).expect(200)).body;
    expect(listA.setups.map((s: any) => s.id)).toEqual([saved.id]);
    expect(listA.areas.map((x: any) => x.key)).toEqual(ALL);
    expect((await request(app).get('/api/accounts/setups').set(bearer(b.token)).expect(200)).body.setups).toEqual([]);

    await request(app).patch(`/api/accounts/setups/${saved.id}`).set(bearer(b.token)).send({ name: 'Taken' }).expect(404);
    await request(app).delete(`/api/accounts/setups/${saved.id}`).set(bearer(b.token)).expect(404);
    /* B cannot capture from A's company either. */
    await save(b, { orgId: a.orgId, name: 'Stolen', areas: ['roles'] }).expect(404);

    await save(a, { orgId: a.orgId, name: 'Mine', areas: ['roles'] }).expect(409);
    expect((await request(app).patch(`/api/accounts/setups/${saved.id}`).set(bearer(a.token)).send({ name: 'Renamed' }).expect(200)).body.setup.name).toBe('Renamed');
    await request(app).delete(`/api/accounts/setups/${saved.id}`).set(bearer(a.token)).expect(204);
    expect((await request(app).get('/api/accounts/setups').set(bearer(a.token)).expect(200)).body.setups).toEqual([]);
  });

  it('refuses an account member who is not an owner or administrator', async () => {
    const a = await owner('member');
    await bypass(() => platformPrisma.accountMembership.update({ where: { accountId_userId: { accountId: a.accountId, userId: a.userId } }, data: { role: 'MEMBER' } }));
    try {
      expect((await save(a, { orgId: a.orgId, name: 'Nope', areas: ['roles'] }).expect(403)).body.code).toBe('ACCOUNT_ROLE_REQUIRED');
      await request(app).get('/api/accounts/setups').set(bearer(a.token)).expect(403);
    } finally {
      await bypass(() => platformPrisma.accountMembership.update({ where: { accountId_userId: { accountId: a.accountId, userId: a.userId } }, data: { role: 'OWNER' } }));
    }
  });

  it('lets an outside administrator save from a client company only while the access is live', async () => {
    const firm = await owner('firm');
    const client = await owner('client');
    await bypass(() => platformPrisma.userOrgMembership.create({ data: { accountId: client.accountId, orgId: client.orgId, userId: firm.userId } }));
    const access = await bypass(() =>
      platformPrisma.outsideAccess.create({ data: { accountId: client.accountId, orgId: client.orgId, userId: firm.userId, homeAccountId: firm.accountId, approvedByUserId: client.userId } }),
    );
    /* Live access, but not an administrator in the client company. */
    expect((await save(firm, { orgId: client.orgId, name: 'Client', areas: ['roles'] }).expect(403)).body.code).toBe('COMPANY_ADMIN_REQUIRED');

    const ownerRole = await bypass(() => platformPrisma.role.findFirstOrThrow({ where: { orgId: client.orgId, name: 'Owner' } }));
    await bypass(() => platformPrisma.userRoleAssignment.create({ data: { accountId: client.accountId, orgId: client.orgId, branchId: null, userId: firm.userId, roleId: ownerRole.id, createdByUserId: client.userId } }));
    const saved = (await save(firm, { orgId: client.orgId, name: 'Client', areas: ['roles'] }).expect(201)).body.setup;
    const row = await bypass(() => platformPrisma.companySetup.findUniqueOrThrow({ where: { id: saved.id } }));
    expect(row.accountId).toBe(firm.accountId);

    await bypass(() => platformPrisma.outsideAccess.update({ where: { id: access.id }, data: { status: 'SUSPENDED' } }));
    expect((await save(firm, { orgId: client.orgId, name: 'Client 2', areas: ['roles'] }).expect(403)).body.code).toBe('OUTSIDE_ACCESS_SUSPENDED');
  });
});
