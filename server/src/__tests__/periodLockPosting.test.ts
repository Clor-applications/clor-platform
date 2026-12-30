import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { defaultPeriodLockPolicy } from '../services/periodLock.js';

const app = buildApp().listen(0);
afterAll(() => new Promise(done => app.close(done)));
let headers: Record<string, string>;
let base: string;
const cutoff = '2026-11-30';
const invoice = {
  customerName: 'Example', subtotal: 100, gstTotal: 0, total: 100,
  items: [{ description: 'Service', quantity: 1, rate: 100, gstRate: 0 }],
};

beforeAll(async () => {
  const signup = await request(app).post('/api/auth/signup').send({
    email: `period-${Date.now()}@example.com`, password: 'Passw0rd!23', name: 'Test owner',
  }).expect(200);
  const setup = await request(app).post('/api/auth/setup-company')
    .set('Authorization', 'Bearer ' + signup.body.token)
    .send({ companyName: 'Period checks', state: 'Karnataka' }).expect(200);
  headers = { Authorization: 'Bearer ' + signup.body.token, 'x-org-id': setup.body.company.orgId, 'x-branch-id': setup.body.branch.id };
  base = '/api/orgs/' + setup.body.company.orgId;
  await request(app).put(base + '/features').set(headers).send({
    features: { periodLock: true, expenses: true, estimates: true, creditNotes: true, debitNotes: true, purchaseOrders: true, salesOrders: true, deliveryChallans: true },
  }).expect(200);
  const policy = defaultPeriodLockPolicy();
  policy.enabled = true;
  for (const rule of Object.values(policy.modules)) {
    rule.enabled = true;
    rule.manualThrough = cutoff;
  }
  await request(app).put(base + '/ledger/period-lock-policy').set(headers).send(policy).expect(200);
}, 30000);

describe('posting with saved module locks', () => {
  it('provides saved cutoffs for entry forms within the active organization only', async () => {
    const res = await request(app).get(base + '/ledger/period-lock-policy/mine').set(headers).expect(200);
    expect(res.body.policy.modules.sales.manualThrough).toBe(cutoff);
    await request(app).get('/api/orgs/other/ledger/period-lock-policy/mine').set(headers).expect(403);
  });
  const purchase = { partyName: 'Example', subtotal: 100, total: 100, items: invoice.items };
  it.each([
    ['invoices', invoice],
    ['bills', purchase],
    ['expenses', purchase],
    ['estimates', purchase],
    ['purchase-orders', purchase],
    ['sales-orders', purchase],
    ['delivery-challans', purchase],
    ['credit-notes', purchase],
    ['debit-notes', purchase],
    ['payments', { direction: 'PAYMENT', ledgerAccountId: 'cash', amount: 100 }],
    ['payments', { direction: 'RECEIPT', ledgerAccountId: 'cash', amount: 100 }],
    ['location-series/INVENTORY_JOURNAL/claim', { requestId: 'blocked-inventory', count: 1 }],
    ['ledger/entries', { lines: [{ debit: 100 }, { credit: 100 }] }],
  ] as const)('rejects %s on the last locked day', async (path, payload) => {
    const response = await request(app).post(base + '/' + path).set(headers).send({ ...payload, date: cutoff });
    expect(response.status, JSON.stringify(response.body)).toBe(409);
    expect(response.body.error).toContain(cutoff);
  });
  it('rejects an earlier invoice without consuming its number and permits the next day', async () => {
    const post = (date: string) => request(app).post(base + '/invoices').set(headers)
      .send({ ...invoice, number: 'LOCK-101', date });
    await post('2026-11-15').expect(409);
    await post('2026-12-01').expect(201);
  });
});
