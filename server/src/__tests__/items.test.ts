import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { prisma } from '../utils/prisma.js';
import { buildApp } from '../app.js';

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
const app = buildApp().listen(0, '127.0.0.1');
afterAll(() => new Promise((done) => app.close(done)));
const rnd = () => Math.random().toString(36).slice(2, 8);
type Ctx = { token: string; orgId: string; branchId: string };
let owner: Ctx;

const auth = (c: Ctx) => ({
  Authorization: `Bearer ${c.token}`,
  'x-org-id': c.orgId,
  'x-branch-id': c.branchId,
});

async function makeOwner(): Promise<Ctx> {
  const email = `item.${Date.now()}.${rnd()}@example.com`;
  const signup = await request(app)
    .post('/api/auth/signup')
    .send({ email, password: 'Passw0rd!23', name: 'Item owner' })
    .expect(200);
  const setup = await request(app)
    .post('/api/auth/setup-company')
    .set('Authorization', `Bearer ${signup.body.token}`)
    .send({ companyName: `Item Co ${Date.now()}-${rnd()}`, state: 'Karnataka' })
    .expect(200);
  return { token: signup.body.token, orgId: setup.body.company.orgId, branchId: setup.body.branch.id };
}

beforeAll(async () => {
  owner = await makeOwner();
}, 60_000);

describe('items', () => {
  it('pages the filtered item list without repeating earlier items', async () => {
    const prefix = 'Paging ' + rnd();
    const path = `/api/orgs/${owner.orgId}/items`;
    for (const suffix of ['C', 'A', 'B']) {
      await request(app).post(path).set(auth(owner)).send({ name: prefix + suffix, unit: 'Nos', gstRate: 0 }).expect(201);
    }
    const page = (offset: number) => request(app).get(path).set(auth(owner))
      .query({ search: prefix, limit: 2, offset }).expect(200);
    const names = (res: any) => res.body.items.map((item: { name: string }) => item.name);
    expect(names(await page(0))).toEqual([prefix + 'A', prefix + 'B']);
    expect(names(await page(2))).toEqual([prefix + 'C']);
    expect(names(await page(4))).toEqual([]);
  });

  it('creates, lists and searches', async () => {
    const unique = rnd().toUpperCase();
    await request(app)
      .post(`/api/orgs/${owner.orgId}/items`)
      .set(auth(owner))
      .send({ name: `Widget ${unique}`, unit: 'Pcs', hsnSac: '8471', gstRate: 18, salePrice: 250 })
      .expect(201);

    const list = await request(app).get(`/api/orgs/${owner.orgId}/items`).set(auth(owner)).expect(200);
    const found = list.body.items.find((i: any) => i.name === `Widget ${unique}`);
    expect(found.gstRate).toBe(18);
    expect(found.salePrice).toBe(250);

    const search = await request(app)
      .get(`/api/orgs/${owner.orgId}/items?search=${unique}`)
      .set(auth(owner))
      .expect(200);
    expect(search.body.items).toHaveLength(1);
  });

  it('round-trips item category and opening stock when an unrelated edit is saved', async () => {
    const items = `/api/orgs/${owner.orgId}/items`;
    const { body: { warehouses } } = await request(app)
      .get(`/api/orgs/${owner.orgId}/warehouses`).set(auth(owner)).expect(200);
    const opening = {
      openingQty: 10,
      openingWarehouseId: warehouses.find((warehouse: any) => warehouse.branchId === owner.branchId).id,
      openingBranchId: owner.branchId,
      openingRate: 12.5,
      openingDate: '2026-12-04',
    };
    const { body: { item } } = await request(app).post(items).set(auth(owner))
      .send({ name: 'Packaging item', category: 'Packaging', ...opening }).expect(201);
    expect(item).toMatchObject({ category: 'Packaging', ...opening });

    await request(app).patch(`${items}/${item.id}`).set(auth(owner))
      .send({ reorderLevel: 4, category: 'Retail packaging' }).expect(200);
    const { body: { items: reloaded } } = await request(app).get(items).set(auth(owner)).expect(200);
    expect(reloaded.filter((row: any) => row.category === 'Retail packaging')).toEqual([
      expect.objectContaining({ id: item.id, reorderLevel: 4, ...opening }),
    ]);

    await request(app).patch(`${items}/${item.id}`).set(auth(owner)).send({ category: '' }).expect(200);
    const { body: { items: cleared } } = await request(app).get(items).set(auth(owner)).expect(200);
    expect(cleared.find((row: any) => row.id === item.id)).toMatchObject({ category: '', ...opening });
  });

  it('locks structural fields after item usage while allowing price edits', async () => {
    const root = `/api/orgs/${owner.orgId}/items`;
    const created = await request(app).post(root).set(auth(owner)).send({ name: `Tracked ${rnd()}` }).expect(201);
    const id = created.body.item.id;
    const url = `${root}/${id}`;
    await request(app).patch(url).set(auth(owner)).send({ unit: 'Box' }).expect(200);
    const item = await prisma.itemMaster.findUniqueOrThrow({ where: { id } });
    await prisma.batch.create({ data: {
      accountId: item.accountId, orgId: item.orgId, branchId: owner.branchId, warehouseId: 'test-warehouse',
      itemId: id, batchNo: rnd(), createdByUserId: item.createdByUserId,
    } });
    expect((await request(app).get(`${url}/usage`).set(auth(owner)).expect(200)).body.used).toBe(true);
    for (const change of [{ unit: 'Each' }, { itemType: 'SERVICE' }, { openingQty: 5 }, { trackBy: 'BATCH' }]) {
      await request(app).patch(url).set(auth(owner)).send(change).expect(409);
    }
    await request(app).patch(url).set(auth(owner)).send({ salePrice: 40, unit: 'Box' }).expect(200);
    expect((await request(app).delete(url).set(auth(owner)).expect(200)).body.deactivated).toBe(true);
  });

  it('records only changed prices and scopes the history to the item organisation', async () => {
    const root = `/api/orgs/${owner.orgId}/items`;
    const created = await request(app).post(root).set(auth(owner))
      .send({ name: `Priced ${rnd()}`, salePrice: 50, purchasePrice: 20 }).expect(201);
    const url = `${root}/${created.body.item.id}`;
    await request(app).patch(url).set(auth(owner)).send({ salePrice: 65, purchasePrice: 20, priceSource: 'Edit Item', priceRemarks: 'Supplier revision' }).expect(200);
    await request(app).patch(url).set(auth(owner)).send({ description: 'No price change' }).expect(200);
    const history = await request(app).get(`${url}/price-history`).set(auth(owner)).expect(200);
    expect(history.body.entries).toEqual([expect.objectContaining({
      field: 'salePrice', previous: 50, next: 65, by: 'Item owner', source: 'Edit Item', remarks: 'Supplier revision', at: expect.any(String),
    })]);
    const activity = await request(app).get(`${url}/activity`).set(auth(owner)).expect(200);
    expect(activity.body.entries.map((entry: { action: string }) => entry.action)).toEqual(['UPDATE', 'UPDATE', 'CREATE']);
    expect(activity.body.entries[1]).toMatchObject({ by: { name: 'Item owner' }, metadata: {
      changes: { salePrice: { from: '50', to: '65' } },
    } });
    const other = await makeOwner();
    await request(app).get(`/api/orgs/${other.orgId}/items/${created.body.item.id}/price-history`)
      .set(auth(other)).expect(404);
  });

  it('refuses batch tracking on a service item', async () => {
    const res = await request(app)
      .post(`/api/orgs/${owner.orgId}/items`)
      .set(auth(owner))
      .send({ name: `Consulting ${rnd()}`, itemType: 'SERVICE', trackBy: 'BATCH' })
      .expect(400);
    expect(String(res.body.error)).toMatch(/only goods can be tracked by batch/i);
  });

  it('treats name and unit together as the identity', async () => {
    const name = `Rope ${rnd()}`;
    await request(app).post(`/api/orgs/${owner.orgId}/items`).set(auth(owner)).send({ name, unit: 'Metre' }).expect(201);
    // Same name, different unit is a different item.
    await request(app).post(`/api/orgs/${owner.orgId}/items`).set(auth(owner)).send({ name, unit: 'Roll' }).expect(201);
    // Same name and unit is not.
    await request(app).post(`/api/orgs/${owner.orgId}/items`).set(auth(owner)).send({ name, unit: 'Roll' }).expect(409);
  });

  it('does not leak items across organisations', async () => {
    const other = await makeOwner();
    await request(app)
      .post(`/api/orgs/${other.orgId}/items`)
      .set(auth(other))
      .send({ name: `Secret ${rnd()}` })
      .expect(201);

    const mine = await request(app).get(`/api/orgs/${owner.orgId}/items`).set(auth(owner)).expect(200);
    expect(mine.body.items.some((i: any) => /^Secret/.test(i.name))).toBe(false);
  });
});

describe('number series', () => {
  it('persists a custom voucher format for the selected company and document type', async () => {
    const path = `/api/orgs/${owner.orgId}/voucher-formats`;
    const other = await makeOwner();
    const format = { id: 'secondary-invoice', name: 'QA Invoice Series', prefix: 'QA-S2-', nextNumber: 70, digits: 4,
      dateFormat: 'none', separator: '-', resetFrequency: 'never', isActive: true };
    await request(app).put(`${path}/invoice`).set(auth(owner)).send(format).expect(200);
    expect((await request(app).get(path).set(auth(owner)).expect(200)).body.formats).toEqual([
      expect.objectContaining({ voucherKey: 'invoice', series: format }),
    ]);
    expect((await request(app).get(`/api/orgs/${other.orgId}/voucher-formats`).set(auth(other)).expect(200)).body.formats).toEqual([]);
    await request(app).put(`${path}/invoice`).set(auth(owner)).send({ ...format, isActive: false }).expect(200);
    expect((await request(app).get(path).set(auth(owner)).expect(200)).body.formats).toEqual([
      expect.objectContaining({ voucherKey: 'invoice', series: { ...format, isActive: false } }),
    ]);
  });

  it('previews the next number without consuming it', async () => {
    const org = await makeOwner();
    const a = await request(app).get(`/api/orgs/${org.orgId}/number-series/next/INVOICE`).set(auth(org)).expect(200);
    const b = await request(app).get(`/api/orgs/${org.orgId}/number-series/next/INVOICE`).set(auth(org)).expect(200);
    expect(a.body.number).toBe(b.body.number);
    // Fiscal year is part of the number, so it never repeats across years.
    expect(a.body.number).toMatch(/^INV-\d{4}-\d{5}$/);
  });

  it('allocates sequentially when the client sends no number', async () => {
    const org = await makeOwner();

    const first = await request(app)
      .post(`/api/orgs/${org.orgId}/invoices`)
      .set(auth(org))
      .send({ date: '2026-08-17', customerName: 'A', subtotal: 100, total: 100, items: [] })
      .expect(201);

    const second = await request(app)
      .post(`/api/orgs/${org.orgId}/invoices`)
      .set(auth(org))
      .send({ date: '2026-08-17', customerName: 'B', subtotal: 100, total: 100, items: [] })
      .expect(201);

    expect(first.body.invoice.number).toBe('INV-2627-00001');
    expect(second.body.invoice.number).toBe('INV-2627-00002');
  });

  it('never issues the same number twice under concurrency', async () => {
    const org = await makeOwner();

    // Ten invoices raised at once, as two browsers would.
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        request(app)
          .post(`/api/orgs/${org.orgId}/invoices`)
          .set(auth(org))
          .send({ date: '2026-08-17', customerName: `C${i}`, subtotal: 10, total: 10, items: [] })
      )
    );

    const created = results.filter((r) => r.status === 201).map((r) => r.body.invoice.number);
    expect(created.length).toBeGreaterThan(0);
    expect(new Set(created).size).toBe(created.length);
  });

  it('still accepts a number the client supplies', async () => {
    const org = await makeOwner();
    const res = await request(app)
      .post(`/api/orgs/${org.orgId}/invoices`)
      .set(auth(org))
      .send({ number: 'MANUAL-7', date: '2026-08-17', customerName: 'D', subtotal: 10, total: 10, items: [] })
      .expect(201);
    expect(res.body.invoice.number).toBe('MANUAL-7');
  });

  it('restarts numbering in a new fiscal year', async () => {
    const org = await makeOwner();
    await request(app)
      .post(`/api/orgs/${org.orgId}/invoices`)
      .set(auth(org))
      .send({ date: '2026-08-17', customerName: 'FY1', subtotal: 10, total: 10, items: [] })
      .expect(201);

    // 1 April starts the next Indian fiscal year.
    const nextYear = await request(app)
      .post(`/api/orgs/${org.orgId}/invoices`)
      .set(auth(org))
      .send({ date: '2027-04-02', customerName: 'FY2', subtotal: 10, total: 10, items: [] })
      .expect(201);

    // Counter restarts, but the year in the number keeps it unique.
    expect(nextYear.body.invoice.number).toBe('INV-2728-00001');
  });
});
