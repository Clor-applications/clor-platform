import { afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { buildApp } from '../app.js';
import { prisma } from '../utils/prisma.js';

const app = buildApp().listen(0);
afterAll(() => new Promise<void>(resolve => app.close(() => resolve())));

describe('Books centres on the platform database boundary', () => {
  it('allocates a posted invoice and retains the existing centre reference contract', async () => {
    const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const signup = await request(app).post('/api/auth/signup').send({ email: `books-centres-${stamp}@example.com`, password: 'Passw0rd!23', name: 'Books tester' }).expect(200);
    const setup = await request(app).post('/api/auth/setup-company').set('Authorization', `Bearer ${signup.body.token}`).send({ companyName: `Books centres ${stamp}`, state: 'Karnataka' }).expect(200);
    const orgId = setup.body.company.orgId;
    const headers = { Authorization: `Bearer ${signup.body.token}`, 'x-org-id': orgId, 'x-branch-id': setup.body.branch.id };
    await request(app).put(`/api/orgs/${orgId}/features`).set(headers).send({ features: { costCenters: true } }).expect(200);
    const group = await request(app).post(`/api/orgs/${orgId}/dimensions/COST_CENTRE/groups`).set(headers).send({ name: 'Operations' }).expect(201);
    const centre = await request(app).post(`/api/orgs/${orgId}/dimensions/COST_CENTRE/centre-records`).set(headers).send({ name: 'Retail', type: 'BOTH', branchIds: null, groupId: group.body.group.id }).expect(201);
    const profit = centre.body.centres.find((row: any) => row.kind === 'PROFIT_CENTRE');
    const reference = await prisma.orgMaster.findFirst({ where: { orgId, id: profit.sharedKey, kind: 'COST_CENTER' } });
    expect(reference?.name).toBe('Retail');
    const created = await request(app).post(`/api/orgs/${orgId}/invoices`).set(headers).send({ number: `INV-${stamp}`, date: '2026-11-29', customerName: 'Customer', status: 'Unpaid', subtotal: 100, total: 100, items: [], dimensions: [{ kind: 'PROFIT_CENTRE', mode: 'percentage', allocations: [{ dimensionId: profit.id, percentage: 100 }], source: 'HEADER' }] }).expect(201);
    const entries = await prisma.journalLineAllocation.findMany({ where: { orgId, dimensionId: profit.id } });
    expect(entries.reduce((sum, row) => sum + Number(row.amount), 0)).toBe(100);
    const report = await request(app).get(`/api/orgs/${orgId}/dimensions/PROFIT_CENTRE/report`).set(headers).expect(200);
    expect(report.body.entries.some((row: any) => row.documentNo === created.body.invoice.number && row.dimensionId === profit.id)).toBe(true);
    const chain = await request(app).get(`/api/orgs/${orgId}/ledger/verify-chain`).set(headers).expect(200);
    expect(chain.body.ok).toBe(true);
    const entry = await prisma.journalEntry.findFirstOrThrow({ where: { orgId, sourceDocId: created.body.invoice.id, sourceDocType: 'INVOICE' } });
    await request(app).post(`/api/orgs/${orgId}/ledger/entries/${entry.id}/reverse`).set(headers).send({ reason: 'Integration test reversal' }).expect(201);
    const reversed = await request(app).get(`/api/orgs/${orgId}/dimensions/PROFIT_CENTRE/report`).set(headers).expect(200);
    expect(reversed.body.entries.filter((row: any) => row.dimensionId === profit.id).reduce((sum: number, row: any) => sum + Number(row.amount), 0)).toBe(0);
    const reversedChain = await request(app).get(`/api/orgs/${orgId}/ledger/verify-chain`).set(headers).expect(200);
    expect(reversedChain.body.ok).toBe(true);
    const outsider = await request(app).post('/api/auth/signup').send({ email: `other-books-${stamp}@example.com`, password: 'Passw0rd!23', name: 'Other company' }).expect(200);
    const otherSetup = await request(app).post('/api/auth/setup-company').set('Authorization', `Bearer ${outsider.body.token}`).send({ companyName: `Other Books ${stamp}`, state: 'Karnataka' }).expect(200);
    const otherOrg = otherSetup.body.company.orgId;
    const otherHeaders = { Authorization: `Bearer ${outsider.body.token}`, 'x-org-id': otherOrg, 'x-branch-id': otherSetup.body.branch.id };
    await request(app).put(`/api/orgs/${otherOrg}/features`).set(otherHeaders).send({ features: { costCenters: true } }).expect(200);
    const otherOptions = await request(app).get(`/api/orgs/${otherOrg}/dimensions/PROFIT_CENTRE/options`).set(otherHeaders).expect(200);
    expect(otherOptions.body.centres).toHaveLength(0);
    const before = await prisma.invoice.count({ where: { orgId: otherOrg } });
    await request(app).post(`/api/orgs/${otherOrg}/invoices`).set(otherHeaders).send({ number: `BAD-${stamp}`, date: '2026-11-29', customerName: 'Customer', status: 'Unpaid', subtotal: 100, total: 100, items: [], dimensions: [{ kind: 'PROFIT_CENTRE', mode: 'percentage', allocations: [{ dimensionId: profit.id, percentage: 100 }] }] }).expect(400);
    expect(await prisma.invoice.count({ where: { orgId: otherOrg } })).toBe(before);
  });
});
