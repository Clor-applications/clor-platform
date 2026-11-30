import { afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { buildApp } from '../app.js';
import { prisma } from '../utils/prisma.js';
import { postEntry } from '../services/ledger.js';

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
    const role = await request(app).post(`/api/orgs/${orgId}/roles`).set(headers).send({ name: 'Centre editor', roleType: 'CUSTOM', permissions: [] }).expect(201);
    await request(app).put(`/api/orgs/${orgId}/roles/${role.body.role.id}/permissions`).set(headers).send({ permissions: ['MASTERS::Cost Centers::VIEW', 'MASTERS::Cost Centers::CREATE'] }).expect(200);
    const editorEmail = `centre-editor-${stamp}@example.com`;
    const editor = await request(app).post('/api/users').set(headers).send({ email: editorEmail, fullName: 'Centre editor', password: 'Passw0rd!23', orgIds: [orgId], branchIdsByOrg: { [orgId]: [setup.body.branch.id] } }).expect(201);
    await request(app).post(`/api/orgs/${orgId}/users/${editor.body.user.id}/roles`).set(headers).send({ roleId: role.body.role.id, branchId: null }).expect(201);
    const login = await request(app).post('/api/auth/login').send({ email: editorEmail, password: 'Passw0rd!23' }).expect(200);
    const editorHeaders = { ...headers, Authorization: `Bearer ${login.body.token}` };
    await request(app).get(`/api/orgs/${orgId}/dimensions/PROFIT_CENTRE`).set(editorHeaders).expect(200);
    await request(app).post(`/api/orgs/${orgId}/dimensions/COST_CENTRE/centre-records`).set(editorHeaders).send({ name: 'Common centre', type: 'BOTH', branchIds: null, groupId: group.body.group.id }).expect(201);
    await request(app).put(`/api/orgs/${orgId}/dimensions/COST_CENTRE/settings`).set(editorHeaders).send({}).expect(403);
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
    const chart = await request(app).post(`/api/orgs/${orgId}/ledger/setup`).set(headers).expect(200);
    const income = chart.body.accounts.find((row: any) => row.accountType === 'INCOME');
    const asset = chart.body.accounts.find((row: any) => row.accountType === 'ASSET');
    const manual = await request(app).post(`/api/orgs/${orgId}/ledger/entries`).set(headers).send({ date: '2026-11-29', journalCode: 'JV', lines: [
      { ledgerAccountId: asset.id, debit: 100 },
      { ledgerAccountId: income.id, credit: 100, dimensions: [{ kind: 'PROFIT_CENTRE', mode: 'percentage', allocations: [{ dimensionId: profit.id, percentage: 100 }] }] },
    ] }).expect(201);
    const journalList = await request(app).get(`/api/orgs/${orgId}/ledger/entries?docType=MANUAL`).set(headers).expect(200);
    const hydrated = journalList.body.entries.find((row: any) => row.id === manual.body.entry.id);
    expect(hydrated.lines.find((line: any) => line.ledgerAccountId === income.id).dimensions).toEqual([{ kind: 'PROFIT_CENTRE', mode: 'percentage', allocations: [{ dimensionId: profit.id, percentage: 100 }] }]);
    const expense = chart.body.accounts.find((row: any) => row.accountType === 'EXPENSE');
    // Cross the report's database batch boundary; neither totals nor exports
    // may silently stop at the first 1,000 P&L lines.
    const bulk = await postEntry({ accountId: entry.accountId, orgId, branchId: setup.body.branch.id, userId: signup.body.user.id,
      date: '2026-11-29', journalCode: 'JV', sourceDocType: 'MANUAL',
      lines: [...Array.from({ length: 1001 }, () => ({ ledgerAccountId: expense.id, debit: 1 })), { ledgerAccountId: asset.id, credit: 1001 }],
    });
    const bulkReport = await request(app).get(`/api/orgs/${orgId}/dimensions/COST_CENTRE/report`).set(headers).expect(200);
    const bulkRows = bulkReport.body.entries.filter((row: any) => row.documentNo === bulk.entryNo);
    expect(bulkRows).toHaveLength(1001);
    expect(bulkRows.reduce((total: number, row: any) => total + row.amount, 0)).toBe(1001);
    const preferences = await prisma.dimensionSetting.create({ data: { accountId: entry.accountId, orgId, kind: 'COST_CENTRE', enabled: true, mandatory: true } });
    try {
      for (const sourceDocType of ['PAYROLL_RUN', 'PAYROLL_PAYMENT']) {
        const rollback = new Error('Rollback the isolated Payroll contract probe');
        await expect(prisma.$transaction(async tx => {
          const posted = await postEntry({ accountId: entry.accountId, orgId, branchId: setup.body.branch.id, userId: signup.body.user.id, date: '2026-11-29', journalCode: 'JV', sourceDocType,
            lines: [{ ledgerAccountId: expense.id, debit: 20 }, { ledgerAccountId: asset.id, credit: 20 }],
          }, tx);
          expect(await tx.journalLineAllocation.count({ where: { journalLine: { entryId: posted.id } } })).toBe(0);
          throw rollback;
        })).rejects.toBe(rollback);
      }
    } finally { await prisma.dimensionSetting.delete({ where: { id: preferences.id } }); }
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
