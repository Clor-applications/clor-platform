import { afterAll, beforeAll, expect, it } from 'vitest';
import request from 'supertest';
import { buildApp } from '../app.js';
import { prisma } from '../utils/prisma.js';

const app = buildApp().listen(0, '127.0.0.1');
afterAll(() => new Promise<void>((done) => app.close(() => done())));

let token = '';
let orgId = '';
let branchId = '';
const headers = () => ({ Authorization: `Bearer ${token}`, 'x-org-id': orgId, 'x-branch-id': branchId });
const suffix = () => Math.random().toString(36).slice(2, 9);

beforeAll(async () => {
  const signup = await request(app).post('/api/auth/signup').send({ email: `backfill.${Date.now()}.${suffix()}@example.com`, password: 'Passw0rd!23', name: 'Backfill owner' }).expect(200);
  token = signup.body.token;
  const setup = await request(app).post('/api/auth/setup-company').set('Authorization', `Bearer ${token}`).send({ companyName: `Backfill ${suffix()}`, state: 'Karnataka' }).expect(200);
  orgId = setup.body.company.orgId;
  branchId = setup.body.branch.id;
}, 60_000);

it('requires confirmation and numbers old customers by creation date in one company', async () => {
  const newer = await request(app).post(`/api/orgs/${orgId}/customers`).set(headers()).send({ name: `Newer ${suffix()}` }).expect(201);
  const older = await request(app).post(`/api/orgs/${orgId}/customers`).set(headers()).send({ name: `Older ${suffix()}` }).expect(201);
  const vendor = await request(app).post(`/api/orgs/${orgId}/vendors`).set(headers()).send({ name: `Vendor ${suffix()}` }).expect(201);
  const codedVendor = await request(app).post(`/api/orgs/${orgId}/vendors`).set(headers()).send({ name: `Coded vendor ${suffix()}` }).expect(201);
  await prisma.party.update({ where: { id: codedVendor.body.party.id }, data: { code: 'LEGACY-V-7' } });
  expect(newer.body.party.code).toBeNull();
  expect(older.body.party.code).toBeNull();
  await prisma.party.update({ where: { id: older.body.party.id }, data: { createdAt: new Date('2025-01-01T00:00:00Z') } });
  await prisma.party.update({ where: { id: newer.body.party.id }, data: { createdAt: new Date('2025-02-01T00:00:00Z') } });

  const url = `/api/orgs/${orgId}/features`;
  await request(app).put(url).set(headers()).send({ features: { customerCodes: true } }).expect(409);
  const enabled = await request(app).put(url).set(headers()).send({ features: { customerCodes: true }, confirmCodeBackfill: true }).expect(200);
  expect(enabled.body.backfilled.map((row: { id: string }) => row.id)).toEqual([older.body.party.id, newer.body.party.id]);
  const [oldRow, newRow, vendorRow] = await Promise.all([older.body.party.id, newer.body.party.id, vendor.body.party.id].map((id) => prisma.party.findUniqueOrThrow({ where: { id } })));
  expect(oldRow.code).toBe('CUST-00001');
  expect(newRow.code).toBe('CUST-00002');
  expect(vendorRow.code).toBeNull();
  const next = await request(app).post(`/api/orgs/${orgId}/customers`).set(headers()).send({ name: `Next ${suffix()}` }).expect(201);
  expect(next.body.party.code).toBe('CUST-00003');

  const enabledVendors = await request(app).put(url).set(headers()).send({ features: { vendorCodes: true }, confirmCodeBackfill: true }).expect(200);
  expect(enabledVendors.body.backfilled.map((row: { id: string }) => row.id)).toEqual([vendor.body.party.id]);
  expect((await prisma.party.findUniqueOrThrow({ where: { id: vendor.body.party.id } })).code).toBe('VEND-00001');
  expect((await prisma.party.findUniqueOrThrow({ where: { id: codedVendor.body.party.id } })).code).toBe('LEGACY-V-7');
});

it('uses only three components for new party codes and preserves previously assigned codes', async () => {
  const base = '/api/orgs/' + orgId;
  const path = base + '/party-code-settings';
  const format = {
    mode: 'automatic', prefix: 'CN', digits: 4, nextNumber: 31, separator: '-', suffix: 'A',
    componentOrder: ['suffix', 'sequence', 'prefix'],
  };
  await request(app).patch(path).set(headers()).send({ kind: 'customer', format }).expect(200);
  const saved = await request(app).get(path).set(headers()).expect(200);
  expect(saved.body.partyCodeSettings.customer).toEqual(format);
  const customer = await request(app).post(base + '/customers').set(headers()).send({ name: 'New ' + suffix() }).expect(201);
  expect(customer.body.party.code).toBe('A-0031-CN');
  await request(app).patch(path).set(headers()).send({ kind: 'customer', format: { ...format, prefix: 'NEW' } }).expect(200);
  const original = await prisma.party.findUniqueOrThrow({ where: { id: customer.body.party.id } });
  expect(original.code).toBe('A-0031-CN');
});

it('allocates ledger codes independently, handles retries and enforces the chosen mode', async () => {
  const base = '/api/orgs/' + orgId;
  const settings = base + '/party-code-settings';
  const format = {
    mode: 'automatic', prefix: 'GL', suffix: 'X', digits: 3, nextNumber: 7, separator: '/',
    componentOrder: ['suffix', 'prefix', 'sequence'],
  };
  const save = (mode: string) => request(app).patch(settings).set(headers()).send({ kind: 'ledger', format: { ...format, mode } });
  const create = (sourceKey: string, code?: string) => request(app).post(base + '/ledger/accounts').set(headers())
    .send({ sourceKey, useLedgerSeries: true, accountType: 'EXPENSE', name: 'Fees ' + sourceKey, code });
  const next = async () => (await request(app).get(base + '/ledger/code-format').set(headers()).expect(200)).body.format.nextNumber;
  const before = (await request(app).get(settings).set(headers()).expect(200)).body;
  await save('automatic').expect(200);
  expect(await next()).toBe(7);
  await create('manual-blocked', 'M-5').expect(400);
  const first = (await create('first').expect(201)).body.account;
  expect(first.code).toBe('X/GL/007');
  expect((await create('first').expect(201)).body.account.id).toBe(first.id);
  expect(await next()).toBe(8);
  await save('manual').expect(200);
  await create('missing').expect(400);
  await create('duplicate', first.code).expect(409);
  expect((await create('manual', 'fees-1').expect(201)).body.account.code).toBe('FEES-1');
  await save('override').expect(200);
  expect((await create('custom', 'FEES-2').expect(201)).body.account.code).toBe('FEES-2');
  expect((await create('second').expect(201)).body.account.code).toBe('X/GL/008');
  const skipped = await request(app).post(base + '/ledger/accounts').set(headers()).send({
    sourceKey: 'with-local-code', useLedgerSeries: true, accountType: 'EXPENSE',
    name: 'Local chart test', unavailableCodes: ['x/gl/009'],
  }).expect(201);
  expect(skipped.body.account.code).toBe('X/GL/010');
  const after = (await request(app).get(settings).set(headers()).expect(200)).body;
  expect(after.partyCodeSettings.customer).toEqual(before.partyCodeSettings.customer);
  expect(after.counters.filter((row: { kind: string }) => row.kind !== 'LEDGER')).toEqual(before.counters);
}, 30000);
