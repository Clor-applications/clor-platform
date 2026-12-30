import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { buildApp } from '../app.js';
import { prisma } from '../utils/prisma.js';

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

type Ctx = { token: string; orgId: string; branchId: string; userId: string };
let owner: Ctx;

const auth = (c: Ctx) => ({
  Authorization: `Bearer ${c.token}`,
  'x-org-id': c.orgId,
  'x-branch-id': c.branchId,
});

const rnd = () => Math.random().toString(36).slice(2, 8);

async function makeOwner(): Promise<Ctx> {
  const email = `gov.${Date.now()}.${rnd()}@example.com`;
  const signup = await request(app)
    .post('/api/auth/signup')
    .send({ email, password: 'Passw0rd!23', name: 'Gov owner' })
    .expect(200);
  const setup = await request(app)
    .post('/api/auth/setup-company')
    .set('Authorization', `Bearer ${signup.body.token}`)
    .send({ companyName: `Gov Co ${Date.now()}`, state: 'Karnataka' })
    .expect(200);
  return {
    token: signup.body.token,
    orgId: setup.body.company.orgId,
    branchId: setup.body.branch.id,
    userId: signup.body.user.id,
  };
}

async function makeRole(
  name: string,
  permissions: string[],
  levels?: Record<string, number>,
  org: Ctx = owner
) {
  const role = await request(app)
    .post(`/api/orgs/${org.orgId}/roles`)
    .set(auth(org))
    .send({ name: `${name} ${rnd()}`, roleType: 'CUSTOM', permissions: [] })
    .expect(201);

  await request(app)
    .put(`/api/orgs/${org.orgId}/roles/${role.body.role.id}/permissions`)
    .set(auth(org))
    .send({ permissions, ...(levels ? { levels } : {}) })
    .expect(200);

  return role.body.role.id as string;
}

/** A user with no roles at all; roles or profiles are attached by each test. */
async function makeUser(org: Ctx = owner) {
  const email = `u.${Date.now()}.${rnd()}@example.com`;
  const created = await request(app)
    .post('/api/users')
    .set(auth(org))
    .send({
      email,
      fullName: 'Member',
      password: 'Passw0rd!23',
      orgIds: [org.orgId],
      branchIdsByOrg: { [org.orgId]: [org.branchId] },
    })
    .expect(201);

  const login = await request(app)
    .post('/api/auth/login')
    .send({ emailOrUsername: email, password: 'Passw0rd!23' });
  if (login.status !== 200) {
    // eslint-disable-next-line no-console
    console.log('LOGIN FAILED', login.status, JSON.stringify(login.body), 'created was', created.status);
  }
  expect(login.status).toBe(200);

  return { id: created.body.user.id as string, token: login.body.token as string, email };
}

const ctxFor = (token: string, org: Ctx = owner): Ctx => ({
  token,
  orgId: org.orgId,
  branchId: org.branchId,
  userId: '',
});

const invoiceBody = (over: Record<string, unknown> = {}) => ({
  number: `GOV-${rnd().toUpperCase()}`,
  date: '2026-08-17',
  customerName: 'Acme',
  status: 'Unpaid',
  subtotal: 1000,
  total: 1000,
  items: [],
  ...over,
});

it('reserves a journal number at submission, retains it on approval, and cancels rejected journals', async () => {
  const org = await makeOwner();
  await request(app).put(`/api/orgs/${org.orgId}/features`).set(auth(org)).send({ features: { approvals: true } }).expect(200);
  const role = await makeRole('Journal approver', ['ACCOUNTING::Ledger::VIEW'], undefined, org);
  const approver = await makeUser(org);
  await request(app).post(`/api/orgs/${org.orgId}/users/${approver.id}/roles`).set(auth(org)).send({ roleId: role, branchId: null }).expect(201);
  await request(app).post(`/api/orgs/${org.orgId}/approval-rules`).set(auth(org)).send({ docType: 'JOURNAL', name: 'Journal review', approverRoleId: role }).expect(201);
  const setup = await request(app).post(`/api/orgs/${org.orgId}/ledger/setup`).set(auth(org)).expect(200);
  const body = { date: '2026-11-29', journalCode: 'JV', narration: 'Journal approval integration', lines: [
    { ledgerAccountId: setup.body.accounts[0].id, debit: 250 }, { ledgerAccountId: setup.body.accounts[1].id, credit: 250 },
  ] };
  for (const approve of [true, false]) {
    const submitted = await request(app).post(`/api/orgs/${org.orgId}/ledger/entries`).set(auth(org)).send(body).expect(202);
    expect(submitted.body.number).toBeTruthy();
    const inbox = await request(app).get(`/api/orgs/${org.orgId}/approvals?scope=requested`).set(auth(org)).expect(200);
    const pending = inbox.body.requests.find((row: any) => row.docId === submitted.body.docId);
    expect(pending.document.number).toBe(submitted.body.number);
    expect(pending.document.lines[0].accountName).toBe(setup.body.accounts[0].name);
    expect(pending.requestedByName).toBe('Gov owner');
    await request(app).post(`/api/orgs/${org.orgId}/approvals/${pending.id}/decide`).set(auth(ctxFor(approver.token, org))).send({ approve, comment: approve ? 'Checked' : 'Incorrect entry' }).expect(200);
    const posted = await prisma.journalEntry.findMany({ where: { orgId: org.orgId, sourceDocType: 'MANUAL', sourceDocId: submitted.body.docId } });
    expect(posted).toHaveLength(approve ? 1 : 0);
    if (approve) {
      expect(posted[0].entryNo).toBe(submitted.body.number);
      const listed = await request(app).get(`/api/orgs/${org.orgId}/ledger/entries?docType=MANUAL`).set(auth(org)).expect(200);
      expect(listed.body.entries.some((entry: any) => entry.id === posted[0].id)).toBe(true);
      const invalid = await request(app).post(`/api/orgs/${org.orgId}/ledger/entries`).set(auth(org)).send({ ...body, replacesEntryId: posted[0].id, lines: body.lines.map(line => ({ ...line, dimensions: [{ kind: 'COST_CENTRE', mode: 'percentage', allocations: [{ dimensionId: 'missing-centre', percentage: 100 }] }] })) }).expect(202);
      const invalidInbox = await request(app).get(`/api/orgs/${org.orgId}/approvals?scope=requested`).set(auth(org)).expect(200);
      const invalidRequest = invalidInbox.body.requests.find((row: any) => row.docId === invalid.body.docId);
      await request(app).post(`/api/orgs/${org.orgId}/approvals/${invalidRequest.id}/decide`).set(auth(ctxFor(approver.token, org))).send({ approve: true, comment: 'Check posting rollback' }).expect(400);
      expect((await prisma.journalEntry.findUnique({ where: { id: posted[0].id } }))?.status).toBe('POSTED');
      await request(app).post(`/api/orgs/${org.orgId}/approvals/${invalidRequest.id}/decide`).set(auth(ctxFor(approver.token, org))).send({ approve: false, comment: 'Invalid allocation' }).expect(200);
      const amendment = await request(app).post(`/api/orgs/${org.orgId}/ledger/entries`).set(auth(org)).send({ ...body, replacesEntryId: posted[0].id, lines: body.lines.map(line => ({ ...line, debit: line.debit ? 300 : 0, credit: line.credit ? 300 : 0 })) }).expect(202);
      expect((await prisma.journalEntry.findUnique({ where: { id: posted[0].id } }))?.status).toBe('POSTED');
      const reviews = await request(app).get(`/api/orgs/${org.orgId}/approvals?scope=requested`).set(auth(org)).expect(200);
      const review = reviews.body.requests.find((row: any) => row.docId === amendment.body.docId);
      await request(app).post(`/api/orgs/${org.orgId}/approvals/${review.id}/decide`).set(auth(ctxFor(approver.token, org))).send({ approve: true, comment: 'Amendment checked' }).expect(200);
      expect((await prisma.journalEntry.findUnique({ where: { id: posted[0].id } }))?.status).toBe('REVERSED');
      const replacement = await prisma.journalEntry.findFirstOrThrow({ where: { orgId: org.orgId, sourceDocType: 'MANUAL', sourceDocId: amendment.body.docId } });
      expect(replacement.entryNo).toBe(amendment.body.number);
    }
    const document = await prisma.pendingApprovalDoc.findUnique({ where: { id: submitted.body.docId } });
    expect(document?.status).toBe(approve ? 'POSTED' : 'CANCELLED');
  }
}, 60_000);

beforeAll(async () => {
  owner = await makeOwner();
}, 60_000);

describe('role profiles', () => {
  it('grants every role in the profile through one assignment', async () => {
    const salesRole = await makeRole('Sales', ['SALES::Invoices::VIEW', 'SALES::Invoices::CREATE']);
    const reportRole = await makeRole('Reporting', ['REPORTS::Trial Balance::VIEW']);

    const profile = await request(app)
      .post(`/api/orgs/${owner.orgId}/role-profiles`)
      .set(auth(owner))
      .send({ name: `Front office ${rnd()}`, description: 'Sales plus reporting', roleIds: [salesRole, reportRole] })
      .expect(201);

    const user = await makeUser();
    await request(app)
      .post(`/api/orgs/${owner.orgId}/users/${user.id}/role-profiles`)
      .set(auth(owner))
      .send({ profileIds: [profile.body.profile.id] })
      .expect(200);

    const me = await request(app)
      .get(`/api/orgs/${owner.orgId}/permissions/me`)
      .set(auth(ctxFor(user.token)))
      .expect(200);

    // Permissions from both roles arrive through the single profile.
    expect(me.body.permissions).toEqual(
      expect.arrayContaining(['SALES::Invoices::VIEW', 'SALES::Invoices::CREATE', 'REPORTS::Trial Balance::VIEW'])
    );
    expect(me.body.profiles).toHaveLength(1);

    // And the permission actually works on a live route.
    await request(app).get(`/api/orgs/${owner.orgId}/invoices`).set(auth(ctxFor(user.token))).expect(200);
  });

  it('revokes access when the profile is unassigned', async () => {
    const role = await makeRole('Temp', ['SALES::Invoices::VIEW']);
    const profile = await request(app)
      .post(`/api/orgs/${owner.orgId}/role-profiles`)
      .set(auth(owner))
      .send({ name: `Temp profile ${rnd()}`, roleIds: [role] })
      .expect(201);

    const user = await makeUser();
    const assignUrl = `/api/orgs/${owner.orgId}/users/${user.id}/role-profiles`;

    await request(app).post(assignUrl).set(auth(owner)).send({ profileIds: [profile.body.profile.id] }).expect(200);
    await request(app).get(`/api/orgs/${owner.orgId}/invoices`).set(auth(ctxFor(user.token))).expect(200);

    await request(app).post(assignUrl).set(auth(owner)).send({ profileIds: [] }).expect(200);
    await request(app).get(`/api/orgs/${owner.orgId}/invoices`).set(auth(ctxFor(user.token))).expect(403);
  });

  it('refuses roles belonging to another organisation', async () => {
    const other = await makeOwner();
    const foreignRole = await request(app)
      .post(`/api/orgs/${other.orgId}/roles`)
      .set(auth(other))
      .send({ name: `Foreign ${rnd()}`, roleType: 'CUSTOM', permissions: [] })
      .expect(201);

    await request(app)
      .post(`/api/orgs/${owner.orgId}/role-profiles`)
      .set(auth(owner))
      .send({ name: `Bad ${rnd()}`, roleIds: [foreignRole.body.role.id] })
      .expect(400);
  });
});

describe('field-level permissions', () => {
  it('drops restricted fields for a level 0 user and keeps them for level 1', async () => {
    const lowRole = await makeRole('Clerk', ['SALES::Invoices::VIEW', 'SALES::Invoices::CREATE']);
    const highRole = await makeRole(
      'Supervisor',
      ['SALES::Invoices::VIEW', 'SALES::Invoices::CREATE'],
      { 'SALES::Invoices::CREATE': 1 }
    );

    const clerk = await makeUser();
    await request(app)
      .post(`/api/orgs/${owner.orgId}/users/${clerk.id}/roles`)
      .set(auth(owner))
      .send({ roleId: lowRole, branchId: null })
      .expect(201);

    const supervisor = await makeUser();
    await request(app)
      .post(`/api/orgs/${owner.orgId}/users/${supervisor.id}/roles`)
      .set(auth(owner))
      .send({ roleId: highRole, branchId: null })
      .expect(201);

    // paidAmount sits at level 1 in the catalog.
    const asClerk = await request(app)
      .post(`/api/orgs/${owner.orgId}/invoices`)
      .set(auth(ctxFor(clerk.token)))
      .send(invoiceBody({ paidAmount: 1000 }))
      .expect(201);

    expect(asClerk.body.strippedFields).toContain('paidAmount');
    expect(asClerk.body.invoice.paidAmount).toBe(0);

    const asSupervisor = await request(app)
      .post(`/api/orgs/${owner.orgId}/invoices`)
      .set(auth(ctxFor(supervisor.token)))
      .send(invoiceBody({ paidAmount: 1000 }))
      .expect(201);

    expect(asSupervisor.body.strippedFields).toEqual([]);
    expect(asSupervisor.body.invoice.paidAmount).toBe(1000);
  });

  it('reports held levels to the client', async () => {
    const role = await makeRole('Levelled', ['SALES::Invoices::EDIT'], { 'SALES::Invoices::EDIT': 2 });
    const user = await makeUser();
    await request(app)
      .post(`/api/orgs/${owner.orgId}/users/${user.id}/roles`)
      .set(auth(owner))
      .send({ roleId: role, branchId: null })
      .expect(201);

    const me = await request(app)
      .get(`/api/orgs/${owner.orgId}/permissions/me`)
      .set(auth(ctxFor(user.token)))
      .expect(200);

    expect(me.body.levels['SALES::Invoices::EDIT']).toBe(2);
  });
});

describe('approval thresholds', () => {
  // Each test gets its own org: approval rules are org-wide and the first
  // matching rule wins, so rules created by an earlier test would otherwise
  // capture this one's documents.
  const invoiceIssueLevel = { 'SALES::Invoices::CREATE': 1 };

  it('holds a large invoice out of the ledger until it is approved', async () => {
    const org = await makeOwner();
    const approverRole = await makeRole('Approver', ['SALES::Invoices::VIEW', 'SALES::Invoices::CREATE'], undefined, org);
    const raiserRole = await makeRole('Raiser', ['SALES::Invoices::VIEW', 'SALES::Invoices::CREATE'], invoiceIssueLevel, org);

    await request(app)
      .post(`/api/orgs/${org.orgId}/approval-rules`)
      .set(auth(org))
      .send({ docType: 'INVOICE', name: 'Over 50k', minAmount: 50000, approverRoleId: approverRole, blocksPosting: true })
      .expect(201);

    const raiser = await makeUser(org);
    await request(app).post(`/api/orgs/${org.orgId}/users/${raiser.id}/roles`).set(auth(org)).send({ roleId: raiserRole, branchId: null }).expect(201);
    const approver = await makeUser(org);
    await request(app).post(`/api/orgs/${org.orgId}/users/${approver.id}/roles`).set(auth(org)).send({ roleId: approverRole, branchId: null }).expect(201);

    // Under the threshold: posts immediately.
    const small = await request(app)
      .post(`/api/orgs/${org.orgId}/invoices`)
      .set(auth(ctxFor(raiser.token, org)))
      .send(invoiceBody({ subtotal: 1000, total: 1000 }))
      .expect(201);
    expect(small.body.approval).toBeUndefined();

    // Over the threshold: held.
    const big = await request(app)
      .post(`/api/orgs/${org.orgId}/invoices`)
      .set(auth(ctxFor(raiser.token, org)))
      .send(invoiceBody({ subtotal: 80000, total: 80000 }))
      .expect(201);

    expect(big.body.approval.required).toBe(true);
    expect(big.body.invoice.status).toBe('Pending Approval');

    const before = await prisma.journalEntry.findMany({
      where: { orgId: org.orgId, sourceDocType: 'INVOICE', sourceDocId: big.body.invoice.id },
    });
    expect(before).toHaveLength(0);

    const filtered = (token: string, type = 'INVOICE') => request(app)
      .get('/api/orgs/' + org.orgId + '/approvals?scope=mine&status=PENDING&docType=' + type)
      .set(auth(ctxFor(token, org))).expect(200);
    const queue = (await filtered(approver.token)).body.requests;
    expect(queue).toHaveLength(1);
    expect(queue[0].document).toMatchObject({ id: big.body.invoice.id, items: big.body.invoice.items, total: 80000 });
    expect((await filtered(approver.token, 'BILL')).body.requests).toHaveLength(0);
    expect((await filtered(raiser.token)).body.requests).toHaveLength(0);

    const pending = await request(app).get(`/api/orgs/${org.orgId}/approvals?scope=requested`).set(auth(ctxFor(raiser.token, org))).expect(200);
    const reqId = pending.body.requests.find((r: any) => r.docId === big.body.invoice.id).id;

    // The raiser cannot approve their own document.
    await request(app)
      .post(`/api/orgs/${org.orgId}/approvals/${reqId}/decide`)
      .set(auth(ctxFor(raiser.token, org)))
      .send({ approve: true })
      .expect(403);

    const decided = await request(app)
      .post(`/api/orgs/${org.orgId}/approvals/${reqId}/decide`)
      .set(auth(ctxFor(approver.token, org)))
      .send({ approve: true, comment: 'Checked' })
      .expect(200);
    expect(decided.body.posted).toBe(true);
    expect((await filtered(approver.token)).body.requests).toHaveLength(0);

    const after = await prisma.journalEntry.findMany({
      where: { orgId: org.orgId, sourceDocType: 'INVOICE', sourceDocId: big.body.invoice.id, status: 'POSTED' },
    });
    expect(after).toHaveLength(1);

    const tb = await request(app).get(`/api/orgs/${org.orgId}/ledger/trial-balance`).set(auth(org)).expect(200);
    expect(tb.body.totals.balanced).toBe(true);
  });

  /*
   * A-12: two approvers deciding at the same moment both passed the "still
   * pending" check and both posted the invoice to the journal. Now one
   * decision wins, the other is told it was already decided, and the
   * invoice is in the books once.
   */
  it('posts an invoice once when two approvers approve it at the same moment', async () => {
    const org = await makeOwner();
    const approverRole = await makeRole('Approver2', ['SALES::Invoices::VIEW', 'SALES::Invoices::CREATE'], undefined, org);
    const raiserRole = await makeRole('Raiser2', ['SALES::Invoices::VIEW', 'SALES::Invoices::CREATE'], invoiceIssueLevel, org);
    await request(app)
      .post(`/api/orgs/${org.orgId}/approval-rules`)
      .set(auth(org))
      .send({ docType: 'INVOICE', name: 'Over 50k', minAmount: 50000, approverRoleId: approverRole, blocksPosting: true })
      .expect(201);
    const raiser = await makeUser(org);
    await request(app).post(`/api/orgs/${org.orgId}/users/${raiser.id}/roles`).set(auth(org)).send({ roleId: raiserRole, branchId: null }).expect(201);
    const a = await makeUser(org);
    const b = await makeUser(org);
    for (const u of [a, b]) await request(app).post(`/api/orgs/${org.orgId}/users/${u.id}/roles`).set(auth(org)).send({ roleId: approverRole, branchId: null }).expect(201);

    const big = await request(app).post(`/api/orgs/${org.orgId}/invoices`).set(auth(ctxFor(raiser.token, org))).send(invoiceBody({ subtotal: 80000, total: 80000 })).expect(201);
    const pending = await request(app).get(`/api/orgs/${org.orgId}/approvals`).set(auth(org)).expect(200);
    const reqId = pending.body.requests.find((r: any) => r.docId === big.body.invoice.id).id;

    const results = await Promise.all(
      [a, b].map((u) => request(app).post(`/api/orgs/${org.orgId}/approvals/${reqId}/decide`).set(auth(ctxFor(u.token, org))).send({ approve: true }))
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const posted = await prisma.journalEntry.findMany({ where: { orgId: org.orgId, sourceDocType: 'INVOICE', sourceDocId: big.body.invoice.id, status: 'POSTED' } });
    expect(posted).toHaveLength(1);
  });

  it('keeps a held quotation out of the register until an assigned reviewer releases it', async () => {
    const org = await makeOwner();
    const base = '/api/orgs/' + org.orgId;
    const roleId = await makeRole('Quotation reviewer', ['SALES::Invoices::VIEW'], undefined, org);
    const reviewer = await makeUser(org);
    const headers = auth(ctxFor(reviewer.token, org));
    await request(app).post(base + '/users/' + reviewer.id + '/roles').set(auth(org)).send({ roleId, branchId: null }).expect(201);
    await request(app).post(base + '/approval-rules').set(auth(org))
      .send({ docType: 'QUOTE', name: 'Check quotation', minAmount: 1, approverRoleId: roleId }).expect(201);
    const created = await request(app).post(base + '/estimates').set(auth(org))
      .send({ date: '2026-08-18', partyName: 'Customer', subtotal: 900, total: 900 }).expect(201);
    const { id, number } = created.body.document;
    expect(created.body.document.status).toBe('Pending Approval');
    const list = async () => (await request(app).get(base + '/estimates').set(auth(org)).expect(200)).body.documents;
    expect(await list()).toHaveLength(0);
    await request(app).patch(base + '/estimates/' + id).set(auth(org)).send({ status: 'Converted' }).expect(409);
    await request(app).delete(base + '/estimates/' + id).set(auth(org)).expect(409);
    const queue = await request(app).get(base + '/approvals?docType=QUOTE&scope=mine').set(headers).expect(200);
    const row = queue.body.requests[0];
    expect(row.document).toMatchObject({ id, number, total: 900 });
    await request(app).post(base + '/approvals/' + row.id + '/decide').set(headers).send({ approve: true }).expect(200);
    expect(await list()).toMatchObject([{ id, number, status: 'Draft' }]);
  });

  it.each(['PAYMENT', 'RECEIPT'])('reviews a held %s and posts it just once across a retry', async (direction) => {
    const org = await makeOwner();
    const base = '/api/orgs/' + org.orgId;
    const role = await makeRole('Payment approver', ['SALES::Invoices::VIEW'], undefined, org);
    const reviewer = await makeUser(org);
    const headers = auth(ctxFor(reviewer.token, org));
    await request(app).post(base + '/users/' + reviewer.id + '/roles').set(auth(org)).send({ roleId: role, branchId: null }).expect(201);
    await request(app).post(base + '/approval-rules').set(auth(org))
      .send({ docType: direction, name: 'Review', minAmount: 1, approverRoleId: role }).expect(201);
    const cash = await request(app).post(base + '/ledger/accounts').set(auth(org))
      .send({ name: 'Shop cash', accountType: 'ASSET', controlKind: 'CASH' }).expect(201);
    const held = await request(app).post(base + '/payments').set(auth(org)).send({
      direction, date: '2026-08-17', partyType: direction === 'PAYMENT' ? 'VENDOR' : 'CUSTOMER', partyName: 'Supplier',
      ledgerAccountId: cash.body.account.id, amount: 1200,
    }).expect(202);
    const queue = await request(app).get(base + '/approvals?docType=' + direction + '&scope=mine').set(headers).expect(200);
    const row = queue.body.requests[0];
    expect(row.document).toMatchObject({ partyName: 'Supplier', amount: 1200 });
    const where = { orgId: org.orgId, sourceDocType: direction, sourceDocId: held.body.docId };
    expect(await prisma.journalEntry.count({ where })).toBe(0);
    const url = base + '/approvals/' + row.id;
    await request(app).post(url + '/decide').set(headers).send({ approve: true }).expect(200);
    await request(app).post(url + '/retry-post').set(headers).send({}).expect(200);
    expect(await prisma.payment.count({ where: { orgId: org.orgId, id: held.body.docId } })).toBe(1);
    expect(await prisma.journalEntry.count({ where })).toBe(1);
  });

  it('blocks submission when no active approver can take the first level', async () => {
    const org = await makeOwner();
    const role = await makeRole('Unassigned approver', ['SALES::Invoices::VIEW'], undefined, org);
    await request(app).post(`/api/orgs/${org.orgId}/approval-rules`).set(auth(org))
      .send({ docType: 'INVOICE', name: 'Needs owner', minAmount: 1, approverRoleId: role }).expect(201);
    const response = await request(app).post(`/api/orgs/${org.orgId}/invoices`).set(auth(org))
      .send(invoiceBody({ subtotal: 100, total: 100 })).expect(409);
    expect(String(response.body.error)).toMatch(/no active approver/i);
    expect(await prisma.invoice.count({ where: { orgId: org.orgId } })).toBe(0);
  });

  it('applies approval settings only within the selected company', async () => {
    const first = await makeOwner();
    const second = await makeOwner();
    await request(app).put(`/api/orgs/${first.orgId}/approval-settings`).set(auth(first))
      .send({ allowSelfApproval: true, requireApprovalRemarks: true }).expect(200);
    const firstPolicy = await request(app).get(`/api/orgs/${first.orgId}/approval-settings`).set(auth(first)).expect(200);
    const secondPolicy = await request(app).get(`/api/orgs/${second.orgId}/approval-settings`).set(auth(second)).expect(200);
    expect(firstPolicy.body.policy).toEqual({ allowSelfApproval: true, requireApprovalRemarks: true });
    expect(secondPolicy.body.policy).toEqual({ allowSelfApproval: false, requireApprovalRemarks: false });
  });

  it('holds a document even when its creator also holds the approver role', async () => {
    const org = await makeOwner();
    const role = await makeRole('SelfApprover', ['SALES::Invoices::VIEW', 'SALES::Invoices::CREATE'], invoiceIssueLevel, org);
    await request(app)
      .post(`/api/orgs/${org.orgId}/approval-rules`)
      .set(auth(org))
      .send({ docType: 'INVOICE', name: 'Self', minAmount: 10, approverRoleId: role })
      .expect(201);

    const user = await makeUser(org);
    await request(app).post(`/api/orgs/${org.orgId}/users/${user.id}/roles`).set(auth(org)).send({ roleId: role, branchId: null }).expect(201);
    const otherApprover = await makeUser(org);
    await request(app).post(`/api/orgs/${org.orgId}/users/${otherApprover.id}/roles`).set(auth(org)).send({ roleId: role, branchId: null }).expect(201);

    const res = await request(app)
      .post(`/api/orgs/${org.orgId}/invoices`)
      .set(auth(ctxFor(user.token, org)))
      .send(invoiceBody({ subtotal: 90000, total: 90000 }))
      .expect(201);

    expect(res.body.approval.required).toBe(true);
    expect(res.body.invoice.status).toBe('Pending Approval');
    const ownRequests = await request(app).get(`/api/orgs/${org.orgId}/approvals?scope=requested`).set(auth(ctxFor(user.token, org))).expect(200);
    const approvalId = ownRequests.body.requests.find((r: any) => r.docId === res.body.invoice.id).id;
    await request(app).post(`/api/orgs/${org.orgId}/approvals/${approvalId}/decide`)
      .set(auth(ctxFor(user.token, org))).send({ approve: true }).expect(403);
  });

  it('allows the company owner to review their own existing requests only while self-approval is enabled', async () => {
    const org = await makeOwner();
    const base = '/api/orgs/' + org.orgId;
    const accountant = await makeRole('Invoice reviewer', ['SALES::Invoices::VIEW'], undefined, org);
    const sales = await makeRole('Sales creator', ['SALES::Invoices::VIEW', 'SALES::Invoices::CREATE'], invoiceIssueLevel, org);
    const reviewer = await makeUser(org);
    const creator = await makeUser(org);
    for (const [id, roleId] of [[reviewer.id, accountant], [creator.id, sales]]) {
      await request(app).post(base + '/users/' + id + '/roles').set(auth(org)).send({ roleId, branchId: null }).expect(201);
    }
    await request(app).post(base + '/approval-rules').set(auth(org))
      .send({ docType: 'INVOICE', name: 'Sales', minAmount: 1, approverRoleId: accountant }).expect(201);
    const queue = async (scope: string, ctx = org) => (await request(app)
      .get(base + '/approvals?status=PENDING&docType=INVOICE&scope=' + scope).set(auth(ctx)).expect(200)).body.requests;
    const create = (ctx: Ctx) => request(app).post(base + '/invoices').set(auth(ctx))
      .send(invoiceBody({ subtotal: 500, total: 500 })).expect(201);
    const setPolicy = (enabled: boolean) => request(app).put(base + '/approval-settings').set(auth(org))
      .send({ allowSelfApproval: enabled, requireApprovalRemarks: true }).expect(200);
    const submit = (id: string, ctx = org, comment = 'Reviewed') => request(app)
      .post(base + '/approvals/' + id + '/decide').set(auth(ctx)).send({ approve: true, comment });
    const invoice = await create(org);
    const [own] = await queue('requested');
    expect(own.canReview).toBe(false);
    await submit(own.id).expect(403);
    await setPolicy(true);
    expect(await queue('mine')).toMatchObject([{ id: own.id, canReview: true, requireApprovalRemarks: true }]);
    expect((await queue('requested'))[0].canReview).toBe(true);
    await submit(own.id, org, '').expect(400);
    const other = ctxFor(creator.token, org);
    await create(other);
    const [theirs] = await queue('requested', other);
    expect(theirs.canReview).toBe(false);
    await submit(theirs.id, other).expect(403);
    await submit(theirs.id).expect(403);
    await setPolicy(false);
    expect(await queue('mine')).toHaveLength(0);
    await submit(own.id).expect(403);
    await setPolicy(true);
    await submit(own.id).expect(200);
    await submit(own.id).expect(409);
    expect(await prisma.journalEntry.count({ where: { orgId: org.orgId, sourceDocId: invoice.body.invoice.id } })).toBe(1);
    expect(await queue('mine')).toHaveLength(0);
  });

  it('moves through two approval levels and posts only after the final decision', async () => {
    const org = await makeOwner();
    const firstRole = await makeRole('First approver', ['SALES::Invoices::VIEW'], undefined, org);
    const secondRole = await makeRole('Final approver', ['SALES::Invoices::VIEW'], undefined, org);
    const first = await makeUser(org);
    const second = await makeUser(org);
    await request(app).post(`/api/orgs/${org.orgId}/users/${first.id}/roles`).set(auth(org)).send({ roleId: firstRole, branchId: null }).expect(201);
    await request(app).post(`/api/orgs/${org.orgId}/users/${second.id}/roles`).set(auth(org)).send({ roleId: secondRole, branchId: null }).expect(201);
    for (const [name, sequence, approverRoleId] of [['Manager', 1, firstRole], ['Director', 2, secondRole]] as const) {
      await request(app).post(`/api/orgs/${org.orgId}/approval-rules`).set(auth(org))
        .send({ docType: 'INVOICE', name, minAmount: 1000, sequence, approverRoleId }).expect(201);
    }
    const invoice = await request(app).post(`/api/orgs/${org.orgId}/invoices`).set(auth(org))
      .send(invoiceBody({ subtotal: 8000, total: 8000 })).expect(201);
    const levelOne = await request(app).get(`/api/orgs/${org.orgId}/approvals`).set(auth(ctxFor(first.token, org))).expect(200);
    expect(levelOne.body.requests).toHaveLength(1);
    const initialId = levelOne.body.requests[0].id;
    const firstDecision = await request(app).post(`/api/orgs/${org.orgId}/approvals/${initialId}/decide`)
      .set(auth(ctxFor(first.token, org))).send({ approve: true }).expect(200);
    expect(firstDecision.body.posted).toBe(false);
    expect(firstDecision.body.nextLevel.sequence).toBe(2);
    expect(await prisma.journalEntry.count({ where: { orgId: org.orgId, sourceDocId: invoice.body.invoice.id } })).toBe(0);
    const levelTwo = await request(app).get(`/api/orgs/${org.orgId}/approvals`).set(auth(ctxFor(second.token, org))).expect(200);
    expect(levelTwo.body.requests).toHaveLength(1);
    const finalDecision = await request(app).post(`/api/orgs/${org.orgId}/approvals/${levelTwo.body.requests[0].id}/decide`)
      .set(auth(ctxFor(second.token, org))).send({ approve: true }).expect(200);
    expect(finalDecision.body.posted).toBe(true);
    expect(finalDecision.body.nextLevel).toBeNull();
    expect(await prisma.journalEntry.count({ where: { orgId: org.orgId, sourceDocId: invoice.body.invoice.id, status: 'POSTED' } })).toBe(1);
  });

  it('holds a purchase bill until approval and then posts its journal', async () => {
    const org = await makeOwner();
    const role = await makeRole('Bill approver', ['PURCHASE::Bills::VIEW'], undefined, org);
    const approver = await makeUser(org);
    await request(app).post(`/api/orgs/${org.orgId}/users/${approver.id}/roles`).set(auth(org))
      .send({ roleId: role, branchId: null }).expect(201);
    await request(app).post(`/api/orgs/${org.orgId}/approval-rules`).set(auth(org))
      .send({ docType: 'BILL', name: 'Bill review', minAmount: 100, approverRoleId: role }).expect(201);
    const created = await request(app).post(`/api/orgs/${org.orgId}/bills`).set(auth(org))
      .send({ date: '2026-04-10', partyName: 'Supplier Co', subtotal: 1000, total: 1000, items: [] }).expect(201);
    expect(created.body.document.status).toBe('Pending Approval');
    expect(await prisma.journalEntry.count({ where: { orgId: org.orgId, sourceDocId: created.body.document.id } })).toBe(0);
    const pending = await request(app).get(`/api/orgs/${org.orgId}/approvals`).set(auth(ctxFor(approver.token, org))).expect(200);
    const result = await request(app).post(`/api/orgs/${org.orgId}/approvals/${pending.body.requests[0].id}/decide`)
      .set(auth(ctxFor(approver.token, org))).send({ approve: true }).expect(200);
    expect(result.body.posted).toBe(true);
    expect(await prisma.journalEntry.count({ where: { orgId: org.orgId, sourceDocId: created.body.document.id, status: 'POSTED' } })).toBe(1);
  });

  it('rejects a document and leaves it out of the ledger', async () => {
    const org = await makeOwner();
    const approverRole = await makeRole('Rejecter', ['SALES::Invoices::VIEW', 'SALES::Invoices::CREATE'], undefined, org);
    const raiserRole = await makeRole('Raiser2', ['SALES::Invoices::VIEW', 'SALES::Invoices::CREATE'], invoiceIssueLevel, org);
    await request(app)
      .post(`/api/orgs/${org.orgId}/approval-rules`)
      .set(auth(org))
      .send({ docType: 'INVOICE', name: 'Reject', minAmount: 5000, approverRoleId: approverRole })
      .expect(201);

    const raiser = await makeUser(org);
    await request(app).post(`/api/orgs/${org.orgId}/users/${raiser.id}/roles`).set(auth(org)).send({ roleId: raiserRole, branchId: null }).expect(201);
    const approver = await makeUser(org);
    await request(app).post(`/api/orgs/${org.orgId}/users/${approver.id}/roles`).set(auth(org)).send({ roleId: approverRole, branchId: null }).expect(201);

    const inv = await request(app)
      .post(`/api/orgs/${org.orgId}/invoices`)
      .set(auth(ctxFor(raiser.token, org)))
      .send(invoiceBody({ subtotal: 9000, total: 9000 }))
      .expect(201);

    const pending = await request(app).get(`/api/orgs/${org.orgId}/approvals`).set(auth(ctxFor(approver.token, org))).expect(200);
    const reqId = pending.body.requests.find((r: any) => r.docId === inv.body.invoice.id).id;

    await request(app).post(`/api/orgs/${org.orgId}/approvals/${reqId}/decide`)
      .set(auth(ctxFor(approver.token, org))).send({ approve: false }).expect(400);

    const decided = await request(app)
      .post(`/api/orgs/${org.orgId}/approvals/${reqId}/decide`)
      .set(auth(ctxFor(approver.token, org)))
      .send({ approve: false, comment: 'Not budgeted' })
      .expect(200);

    expect(decided.body.posted).toBe(false);
    const entries = await prisma.journalEntry.findMany({
      where: { orgId: org.orgId, sourceDocType: 'INVOICE', sourceDocId: inv.body.invoice.id },
    });
    expect(entries).toHaveLength(0);
  });
});

describe('user permissions (document restrictions)', () => {
  /* A restriction names a real record of the company (GAP-010). */
  const party = async (kind: 'customers' | 'vendors', name: string) => {
    const r = await request(app).post(`/api/orgs/${owner.orgId}/${kind}`).set(auth(owner)).send({ name: `${name} ${rnd()}` }).expect(201);
    return String(r.body.customer?.id || r.body.vendor?.id || r.body.party?.id || r.body.id);
  };
  const costCentre = async () => String((await request(app).post(`/api/orgs/${owner.orgId}/masters`).set(auth(owner)).send({ kind: 'COST_CENTER', name: `CC ${rnd()}` }).expect(201)).body.master.id);

  it('limits a user to their assigned customers', async () => {
    const CUST_A = await party('customers', 'Acme');
    const CUST_B = await party('customers', 'Beta');
    const role = await makeRole('Restricted', ['SALES::Invoices::VIEW', 'SALES::Invoices::CREATE']);
    const user = await makeUser();
    await request(app)
      .post(`/api/orgs/${owner.orgId}/users/${user.id}/roles`)
      .set(auth(owner))
      .send({ roleId: role, branchId: null })
      .expect(201);

    // No restrictions yet: any customer is allowed.
    await request(app)
      .post(`/api/orgs/${owner.orgId}/invoices`)
      .set(auth(ctxFor(user.token)))
      .send(invoiceBody({ customerId: CUST_A }))
      .expect(201);

    await request(app)
      .post(`/api/orgs/${owner.orgId}/users/${user.id}/permissions`)
      .set(auth(owner))
      .send({ entityType: 'CUSTOMER', entityId: CUST_A, label: 'Acme' })
      .expect(201);

    // Now only CUST-A is permitted.
    await request(app)
      .post(`/api/orgs/${owner.orgId}/invoices`)
      .set(auth(ctxFor(user.token)))
      .send(invoiceBody({ customerId: CUST_A }))
      .expect(201);

    const denied = await request(app)
      .post(`/api/orgs/${owner.orgId}/invoices`)
      .set(auth(ctxFor(user.token)))
      .send(invoiceBody({ customerId: CUST_B }))
      .expect(403);
    expect(String(denied.body.error)).toMatch(/not permitted/i);
  });

  it('surfaces restrictions to the client and removes them cleanly', async () => {
    const role = await makeRole('Restricted2', ['SALES::Invoices::VIEW']);
    const user = await makeUser();
    await request(app).post(`/api/orgs/${owner.orgId}/users/${user.id}/roles`).set(auth(owner)).send({ roleId: role, branchId: null }).expect(201);

    const CC = await costCentre();
    const created = await request(app)
      .post(`/api/orgs/${owner.orgId}/users/${user.id}/permissions`)
      .set(auth(owner))
      .send({ entityType: 'COST_CENTRE', entityId: CC })
      .expect(201);

    const me = await request(app).get(`/api/orgs/${owner.orgId}/permissions/me`).set(auth(ctxFor(user.token))).expect(200);
    expect(me.body.restrictions.COST_CENTRE).toEqual([CC]);

    await request(app)
      .delete(`/api/orgs/${owner.orgId}/users/${user.id}/permissions/${created.body.permission.id}`)
      .set(auth(owner))
      .expect(200);

    const after = await request(app).get(`/api/orgs/${owner.orgId}/permissions/me`).set(auth(ctxFor(user.token))).expect(200);
    expect(after.body.restrictions.COST_CENTRE).toBeUndefined();
  });

  it('rejects a duplicate restriction', async () => {
    const user = await makeUser();
    const url = `/api/orgs/${owner.orgId}/users/${user.id}/permissions`;
    const V1 = await party('vendors', 'Vend');
    await request(app).post(url).set(auth(owner)).send({ entityType: 'VENDOR', entityId: V1 }).expect(201);
    await request(app).post(url).set(auth(owner)).send({ entityType: 'VENDOR', entityId: V1 }).expect(409);
  });
});


describe('journal reference approval persistence', () => {
  it('keeps references from submission through approval and journal reload', async () => {
    const org = await makeOwner();
    const role = await makeRole('Journal reference approver', ['ACCOUNTING::Ledger::VIEW'], undefined, org);
    const approver = await makeUser(org);
    await request(app).post(`/api/orgs/${org.orgId}/users/${approver.id}/roles`).set(auth(org)).send({ roleId: role, branchId: null }).expect(201);
    await request(app).post(`/api/orgs/${org.orgId}/approval-rules`).set(auth(org))
      .send({ docType: 'JOURNAL', name: 'Journal references', minAmount: 1, approverRoleId: role }).expect(201);
    const accounts = await request(app).get(`/api/orgs/${org.orgId}/ledger/accounts`).set(auth(org)).expect(200);
    const ar = accounts.body.accounts.find((row: any) => row.controlKind === 'AR');
    const sales = accounts.body.accounts.find((row: any) => row.controlKind === 'SALES');
    const created = await request(app).post(`/api/orgs/${org.orgId}/ledger/entries`).set(auth(org)).send({
      date: '2026-08-16', journalCode: 'JV', refNo: 'APPROVAL-REF-42', refDate: '2026-08-10',
      lines: [{ ledgerAccountId: ar.id, debit: 50 }, { ledgerAccountId: sales.id, credit: 50 }],
    }).expect(202);
    const assigned = await request(app).get(`/api/orgs/${org.orgId}/approvals?scope=mine`).set(auth(ctxFor(approver.token, org))).expect(200);
    const pending = assigned.body.requests.find((row: any) => row.docId === created.body.docId);
    expect(pending.document).toMatchObject({ refNo: 'APPROVAL-REF-42', refDate: '2026-08-10' });
    await request(app).post(`/api/orgs/${org.orgId}/approvals/${pending.id}/decide`).set(auth(ctxFor(approver.token, org))).send({ approve: true }).expect(200);
    const posted = await prisma.journalEntry.findFirst({ where: { orgId: org.orgId, sourceDocId: created.body.docId } });
    expect(posted).toMatchObject({ refNo: 'APPROVAL-REF-42', refDate: '2026-08-10', entryNo: created.body.number });
  });
});
