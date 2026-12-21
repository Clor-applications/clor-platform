import { afterAll, expect, it } from 'vitest';
import request from 'supertest';
import { buildApp } from '../app.js';
import { at, opsKit, rnd } from './opsTestKit.js';
import { platformPrisma as db } from '../utils/platformPrisma.js';
import { outsideTenant } from '../utils/tenantScope.js';

const app = buildApp().listen(0, '127.0.0.1');
afterAll(() => new Promise(done => app.close(done)));
const { company } = opsKit(app);
async function setup() {
  const [client, firm] = await Promise.all([company('client'), company('firm')]);
  const headers = at(client);
  const org = '/api/orgs/' + client.orgId;
  const user = org + '/users/' + firm.userId;
  const roles = (await request(app).get(org + '/roles').set(headers).expect(200)).body.roles;
  const admin = roles.find((r: { roleType: string }) => r.roleType === 'ADMIN').id;
  await outsideTenant('test', () => db.user.update({ where: { id: firm.userId }, data: { emailVerifiedAt: new Date() } }));
  const grant = (await request(app).post(org + '/outside-access').set(headers).send({
    email: firm.email, branchId: client.branchId, apps: ['accounting'], expiresAt: new Date(Date.now() + 86400000).toISOString(),
  }).expect(201)).body.id;
  const permissions = (roleId: string, keys: string[]) => request(app).put(org + '/roles/' + roleId + '/permissions').set(headers).send({ permissions: keys }).expect(200);
  const custom = async (keys: string[]) => {
    const role = (await request(app).post(org + '/roles').set(headers).send({ name: 'Reviewer ' + rnd(), roleType: 'CUSTOM', permissions: [] }).expect(201)).body.role;
    await permissions(role.id, keys);
    return role;
  };
  const preview = (roleId: string) => request(app).get(user + '/role-review').query({ roleId }).set(headers);
  const save = (roleId: string | null, expected: string) => request(app).put(user + '/role').set(headers).send({ roleId, expected });
  return { client, firm, org, user, grant, admin, headers, permissions, custom, preview, save };
}

const view = 'SALES::Invoices::VIEW';
const create = 'SALES::Invoices::CREATE';
it('compares branch rights, keeps inherited rights and rejects another company and read-only viewers', async () => {
  const { client, firm, user, headers, custom, preview, save } = await setup();
  const branch = await custom([view]);
  const next = await custom([view, create]);
  await request(app).post(user + '/roles').set(headers).send({ roleId: branch.id, branchId: client.branchId }).expect(201);
  const review = await preview(next.id).expect(200);
  expect(review.headers['cache-control']).toContain('no-store');
  expect(review.body).toMatchObject({ name: 'Owner', from: [], to: next.name, branchRoles: [branch.name], limit: { apps: ['accounting'], stopped: false } });
  expect(review.body.company.gain).toHaveLength(2);
  expect(review.body.groups[0].changes.gain).toEqual([expect.stringMatching(/Create .*invoice/i)]);
  await save(next.id, review.body.version).expect(200);
  const same = (await preview(next.id).expect(200)).body;
  expect(same.unchanged).toBe(true);
  const remove = (await preview('').expect(200)).body;
  expect(remove.groups[0].changes.lose).toEqual([expect.stringMatching(/Create .*invoice/i)]);
  await save(null, remove.version).expect(200);
  const acc = { ...headers, Authorization: 'Bearer ' + firm.token };
  const actual = await request(app).get('/api/orgs/' + client.orgId + '/permissions/me').set(acc).expect(200);
  expect(actual.body.permissions).toContain(view);
  expect(actual.body.permissions).not.toContain(create);
  await request(app).get(user + '/role-review').query({ roleId: next.id }).set(acc).expect(403);
  await request(app).get(user + '/role-review').query({ roleId: next.id }).set(at(firm)).expect(403);
}, 90000);

it('binds the review to the selected role, its permissions and the outside grant, with one winner for concurrent saves', async () => {
  const { org, grant, custom, permissions, preview, save, headers } = await setup();
  const a = await custom([view]);
  const b = await custom([create]);
  const first = (await preview(a.id).expect(200)).body;
  await save(b.id, first.version).expect(409);
  await permissions(a.id, [view, create]);
  expect((await save(a.id, first.version).expect(409)).body.code).toBe('ACCESS_CHANGED');
  const beforePause = (await preview(a.id).expect(200)).body;
  await request(app).post(org + '/outside-access/' + grant + '/suspend').send({}).set(headers).expect(200);
  await save(a.id, beforePause.version).expect(409);
  const second = (await preview(a.id).expect(200)).body;
  expect(second.limit.stopped).toBe(true);
  const third = (await preview(b.id).expect(200)).body;
  const saves = await Promise.all([save(a.id, second.version), save(b.id, third.version)]);
  expect(saves.map(s => s.status).sort()).toEqual([200, 409]);
  expect((await preview('').expect(200)).body.from).toHaveLength(1);
}, 90000);

it('explains app limits, protects the last administrator and requires fresh authentication for a promotion', async () => {
  const { client, user, headers, org, admin, preview, save } = await setup();
  const review = (await preview(admin).expect(200)).body;
  expect(review.company.adminAfter).toBe(true);
  expect(review.excluded.length).toBeGreaterThan(0);
  const owner = org + '/users/' + client.userId;
  const remove = (await request(app).get(owner + '/role-review').query({ roleId: '' }).set(headers).expect(200)).body;
  await request(app).put(owner + '/role').set(headers).send({ roleId: null, expected: remove.version }).expect(409);
  await outsideTenant('test', () => db.user.update({ where: { id: client.userId }, data: { totpEnabledAt: new Date() } }));
  expect((await save(admin, review.version).expect(403)).body.code).toBe('STEP_UP_REQUIRED');
  await request(app).put(user + '/role').set(headers).send({ roleId: admin }).expect(403);
  expect((await preview('').expect(200)).body.from).toEqual([]);
}, 90000);

it('lists every replaced company role and preserves permissions from a retained profile', async () => {
  const { client, firm, user, headers, preview, save, custom } = await setup();
  const first = await custom([view]);
  const second = await custom([create]);
  const { accountId, orgId } = client;
  const scope = { accountId, orgId, userId: firm.userId, createdByUserId: client.userId };
  await outsideTenant('test: existing assignments from more than one source', async () => {
    const profile = await db.roleProfile.create({ data: { accountId, orgId, createdByUserId: client.userId, name: 'Billing team' } });
    await db.roleProfileRole.create({ data: { accountId, orgId, profileId: profile.id, roleId: first.id } });
    await db.userRoleProfile.create({ data: { ...scope, profileId: profile.id } });
    for (const roleId of [first.id, second.id]) await db.userRoleAssignment.create({ data: { ...scope, roleId } });
  });
  const removal = (await preview('').expect(200)).body;
  expect(removal.from.sort()).toEqual([first.name, second.name].sort());
  expect(removal.profiles).toEqual(['Billing team']);
  expect(removal.company.lose).toEqual([expect.stringMatching(/Create .*invoice/i)]);
  await save(null, removal.version).expect(200);
  const updated = (await request(app).get(user + '/access').set(headers).expect(200)).body;
  expect(updated.profiles).toHaveLength(1);
  expect(updated.permissions).toEqual([view]);
  expect((await preview('').expect(200)).body.unchanged).toBe(true);
}, 90000);
