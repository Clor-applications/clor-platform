import { datedSeries, booksFormat } from '../services/numbering.js';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { buildApp } from '../app.js';

/**
 * A document number belongs to the business, not to one of its branches.
 *
 * Uniqueness used to be scoped per branch, so a company with a Head Office and
 * a second branch could issue INV-1 twice — two different invoices wearing one
 * number. That is not a series anyone can file, quote in a GST return, or hand
 * an auditor, and the second one is indistinguishable from the first in every
 * report that groups by number.
 */
const app = buildApp().listen(0, '127.0.0.1');
afterAll(() => new Promise((done) => app.close(done)));

const rnd = () => Math.random().toString(36).slice(2, 8);

type Ctx = { token: string; orgId: string; branchId: string };
let owner: Ctx;
let secondBranchId = '';

const auth = (c: Ctx, branchId?: string) => ({
  Authorization: `Bearer ${c.token}`,
  'x-org-id': c.orgId,
  'x-branch-id': branchId || c.branchId,
});

async function makeOwner(): Promise<Ctx> {
  const email = `branchnum.${Date.now()}.${rnd()}@example.com`;
  const signup = await request(app)
    .post('/api/auth/signup')
    .send({ email, password: 'Passw0rd!23', name: 'Branch owner' })
    .expect(200);
  const setup = await request(app)
    .post('/api/auth/setup-company')
    .set('Authorization', `Bearer ${signup.body.token}`)
    .send({ companyName: `Branch Co ${Date.now()}-${rnd()}`, state: 'Karnataka' })
    .expect(200);
  return { token: signup.body.token, orgId: setup.body.company.orgId, branchId: setup.body.branch.id };
}

const makeInvoice = (branchId: string, number: string) =>
  request(app)
    .post(`/api/orgs/${owner.orgId}/invoices`)
    .set(auth(owner, branchId))
    .send({
      number,
      date: '2026-08-28',
      customerName: 'Acme Traders',
      subtotal: 1000,
      gstTotal: 0,
      total: 1000,
      items: [{ description: 'Consulting', quantity: 1, rate: 1000, gstRate: 0 }],
    });

beforeAll(async () => {
  owner = await makeOwner();
  const branch = await request(app)
    .post(`/api/orgs/${owner.orgId}/branches`)
    .set(auth(owner))
    .send({
      branchCode: `BR${rnd()}`,
      branchName: 'Second Branch',
      addressLine1: '2 Industrial Layout',
      state: 'Karnataka',
    })
    .expect(201);
  secondBranchId = String(branch.body.branch?.id || branch.body.id);
  expect(secondBranchId).toBeTruthy();

  // The creation transaction already adds the creator to this branch.
}, 60_000);

describe('document numbers are unique across branches', () => {
  it('refuses a number another branch already used', async () => {
    const number = `INV-SHARED-${rnd()}`;

    await makeInvoice(owner.branchId, number).expect(201);

    const clash = await makeInvoice(secondBranchId, number);
    expect(clash.status).toBe(409);
    // The message must name the real reason: it is not this branch's number
    // that clashes, which is exactly what the old wording claimed.
    expect(String(clash.body.error)).toMatch(/every branch/i);
  });

  it('still allows each branch its own distinct numbers', async () => {
    const tag = rnd();
    await makeInvoice(owner.branchId, `INV-HO-${tag}`).expect(201);
    await makeInvoice(secondBranchId, `INV-BR-${tag}`).expect(201);
  });
});

describe('location series', () => {
  it('rejects duplicate formats across locations and series even with different padding or counters', async () => {
    const url = '/api/orgs/' + owner.orgId + '/location-series/bill';
    const save = (branch: string, id: string, prefix: string) => request(app).put(url).set(auth(owner, branch))
      .send({ id, name: id, prefix, digits: 5, nextNumber: 44 });
    await save(owner.branchId, 'default', 'UNIQUE-').expect(200);
    await save(owner.branchId, 'other', 'unique-').expect(409);
    await request(app).put(url).set(auth(owner, secondBranchId))
      .send({ id: 'default', prefix: 'UNIQUE-', digits: 2, nextNumber: 1 }).expect(409);
    await save(secondBranchId, 'default', 'SECOND-').expect(200);
    await save(secondBranchId, 'default', 'UNIQUE-').expect(409);
    const list = await request(app).get('/api/orgs/' + owner.orgId + '/location-series?type=BILL')
      .set(auth(owner, secondBranchId)).expect(200);
    expect(list.body.series.find((r: any) => r.branchId === secondBranchId).prefix).toBe('SECOND-');
  });

  it('prefers the selected location, skips used numbers and serializes simultaneous saves', async () => {
    const base = '/api/orgs/' + owner.orgId;
    const preview = (id: string) => request(app).get(base + '/number-series/next/INVOICE').set(auth(owner, id)).expect(200);
    const before = (await preview(owner.branchId)).body;
    const configure = await request(app).put(base + '/location-series/invoice').set(auth(owner, secondBranchId))
      .send({ id: 'default', prefix: 'TEST/', separator: '/', digits: 3, nextNumber: 7, includeBranchCode: true }).expect(200);
    const next = (await preview(secondBranchId)).body;
    expect(next.seriesId).toBe(configure.body.series.id);
    expect(next.number).toMatch(/^TEST\/BR[^/]+\/007$/);
    await makeInvoice(owner.branchId, next.number).expect(201);
    const create = () => request(app).post(base + '/invoices').set(auth(owner, secondBranchId))
      .send({ date: '2026-08-28', customerName: 'Acme Traders', subtotal: 100, total: 100,
        items: [{ description: 'Service', quantity: 1, rate: 100, gstRate: 0 }] }).expect(201);
    const saved = await Promise.all([create(), create()]);
    expect(saved.map(r => r.body.invoice.number.slice(-3)).sort()).toEqual(['008','009']);
    expect((await preview(secondBranchId)).body.number.endsWith('/010')).toBe(true);
    expect((await preview(owner.branchId)).body.number).toBe(before.number);
  }, 30000);

  it('generates month-first numbers for saved series', async () => {
    const base = '/api/orgs/' + owner.orgId + '/location-series';
    const today = new Date().toISOString();
    for (const [dateFormat, year] of [['mmyy', today.slice(2, 4)], ['mmyyyy', today.slice(0, 4)]]) {
      const result = await request(app).put(base + '/invoice').set(auth(owner))
        .send({ id: 'new', name: dateFormat, prefix: 'MONTH', dateFormat, separator: '-', nextNumber: 1 }).expect(200);
      const saved = await request(app).get(base + '?type=INVOICE').set(auth(owner)).expect(200);
      expect(saved.body.series.find((row: any) => row.id === result.body.series.id).number)
        .toBe(`MONTH-${today.slice(5, 7)}${year}-1`);
    }
  });

  it('supports 16 digits and rejects larger padding', async () => {
    const url = '/api/orgs/' + owner.orgId + '/location-series/invoice';
    const series = { id: 'new', name: 'Long counter', prefix: 'LONG-', nextNumber: 1 };
    await request(app).put(url).set(auth(owner)).send({ ...series, digits: 17 }).expect(400);
    const result = await request(app).put(url).set(auth(owner)).send({ ...series, digits: 16 }).expect(200);
    expect(result.body.series.padding).toBe(16);
    const saved = await request(app).get('/api/orgs/' + owner.orgId + '/location-series?type=INVOICE').set(auth(owner)).expect(200);
    expect(saved.body.series.find((row: any) => row.id === result.body.series.id).number).toContain('0000000000000001');
  });

  it('keeps a custom series private to its location and rejects a foreign series ID', async () => {
    const base = '/api/orgs/' + owner.orgId;
    const { body } = await request(app).put(base + '/location-series/invoice').set(auth(owner, secondBranchId))
      .send({ id: 'new', name: 'Local retail', prefix: 'LOCAL-', nextNumber: 45 }).expect(200);
    const seriesId = body.series.id;
    expect(body.series.branchId).toBe(secondBranchId);
    const result = await request(app).get(base + '/location-series?type=INVOICE').set(auth(owner)).expect(200);
    expect(result.body.series.every((s: any) => s.branchId === owner.branchId)).toBe(true);
    await request(app).post(base + '/invoices').set(auth(owner))
      .send({ seriesId, date: '2026-08-28', customerName: 'Acme Traders', subtotal: 100, total: 100,
        items: [{ description: 'Service', quantity: 1, rate: 100, gstRate: 0 }] }).expect(400);
    const local = await request(app).get(base + '/location-series?type=INVOICE').set(auth(owner, secondBranchId)).expect(200);
    expect(local.body.series.find((s: any) => s.id === seriesId).nextNumber).toBe(45);
  });

  it('stores branch formats with the branch and replays the same inventory claim safely', async () => {
    const base = '/api/orgs/' + owner.orgId;
    await request(app).put(base + '/location-series/inventoryJournal').set(auth(owner))
      .send({ id: 'default', prefix: 'MAKE-', digits: 3, nextNumber: 93 }).expect(200);
    const branch = await request(app).post(base + '/branches').set(auth(owner)).send({
      branchCode: 'NORTH', branchName: 'North', addressLine1: 'North', state: 'Karnataka',
    }).expect(201);
    const headers = auth(owner, branch.body.branch.id);
    const list = (await request(app).get(base + '/location-series').set(headers).expect(200)).body.series;
    expect(list.map((r: any) => r.number)).toEqual(expect.arrayContaining(['MAKE-NORTH-001', 'UNIQUE-NORTH-00001']));
    expect(branch.body.series).toHaveLength(17);
    expect(branch.body.series.every((s: any) => s.branchId === branch.body.branch.id && s.nextNumber === 1)).toBe(true);
    const claim = (id: string) => request(app).post(base + '/location-series/INVENTORY_JOURNAL/claim').set(headers)
      .send({ requestId: id, date: '2026-08-28', count: 1 }).expect(200);
    expect((await claim('first')).body.numbers).toEqual(['MAKE-NORTH-001']);
    expect((await claim('first')).body.numbers).toEqual(['MAKE-NORTH-001']);
    await request(app).patch(base + '/branches/' + branch.body.branch.id).set(headers)
      .send({ city: 'Mysore' }).expect(200);
    const simultaneous = await Promise.all([claim('second'), claim('second')]);
    for (const result of simultaneous) expect(result.body.numbers).toEqual(['MAKE-NORTH-002']);
  });
});

it.each([['2026-03-31', '2526'], ['2026-04-01', '2627']])('uses compact FY on %s', (date, fy) => {
  const formatJson = JSON.stringify(booksFormat.parse({ dateFormat: 'fycompact', separator: '-' }));
  expect(datedSeries({ formatJson, prefix: 'IN', suffix: '', resetPolicy: 'NEVER' }, date).prefix).toBe(`IN-${fy}-`);
});

it('checks the counter against the configured width', () => {
  expect(booksFormat.safeParse({ digits: 7, nextNumber: 9999999 }).success).toBe(true);
  expect(booksFormat.safeParse({ digits: 7, nextNumber: 10000000 }).success).toBe(false);
  expect(booksFormat.safeParse({ digits: 0, nextNumber: 10000000 }).success).toBe(true);
});

it('resolves a reordered FY and places the location after the counter', () => {
  const componentOrder = ['date','prefix','document','number','branch','location','suffix'];
  const format = booksFormat.parse({ componentOrder, dateFormat: 'fycompact', includeBranchCode: true });
  const formatJson = JSON.stringify({ ...format, branchCode: 'YK' });
  const row = datedSeries({ prefix: 'IN', suffix: 'A', formatJson, resetPolicy: 'NEVER' }, '2026-05-01');
  expect(row.prefix).toBe('2627-IN-');
  expect(row.suffix).toBe('-YK-A');
  expect(booksFormat.safeParse({ componentOrder: componentOrder.map(k => k === 'number' ? 'date' : k) }).success).toBe(false);
});
