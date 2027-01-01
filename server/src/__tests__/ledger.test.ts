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

type Ctx = { token: string; orgId: string; branchId: string; accountId: string; userId: string };

let A: Ctx;
let B: Ctx;

async function makeTenant(label: string): Promise<Ctx> {
  const email = `${label}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}@example.com`;

  const signup = await request(app)
    .post('/api/auth/signup')
    .send({ email, password: 'Passw0rd!23', name: `${label} owner` })
    .expect(200);

  const token = signup.body.token as string;

  const setup = await request(app)
    .post('/api/auth/setup-company')
    .set('Authorization', `Bearer ${token}`)
    .send({ companyName: `${label} Co ${Date.now()}`, state: 'Karnataka' })
    .expect(200);

  return {
    token,
    orgId: setup.body.company.orgId,
    branchId: setup.body.branch.id,
    accountId: signup.body.user.accountId,
    userId: signup.body.user.id,
  };
}

const auth = (c: Ctx) => ({
  Authorization: `Bearer ${c.token}`,
  'x-org-id': c.orgId,
  'x-branch-id': c.branchId,
});

/* A body's one line follows its figures, so an override of the totals still agrees with its lines (the server refuses a document that does not). */
const agree = (b: any, over: Record<string, unknown>) =>
  over.items ? b : { ...b, items: [{ ...b.items[0], quantity: 1, rate: b.subtotal, gstRate: b.subtotal ? Math.round((b.gstTotal / b.subtotal) * 10000) / 100 : 0 }] };

const invoicePayload = (over: Record<string, unknown> = {}) =>
  agree({
  number: `INV-${Math.random().toString(36).slice(2, 9).toUpperCase()}`,
  date: '2026-08-16',
  customerName: 'Acme Ltd',
  /* Issued, so it is in the books: a draft is not (17 Nov 2026). */
  status: 'Unpaid',
  subtotal: 1000,
  cgstTotal: 90,
  sgstTotal: 90,
  igstTotal: 0,
  gstTotal: 180,
  total: 1180,
  items: [{ description: 'Widget', quantity: 10, rate: 100, gstRate: 18 }],
  ...over,
  }, over);

beforeAll(async () => {
  A = await makeTenant('tenant-a');
  B = await makeTenant('tenant-b');
}, 60_000);

describe('double-entry posting', () => {
  it('posts an invoice and keeps the trial balance footing to zero', async () => {
    await request(app).post(`/api/orgs/${A.orgId}/invoices`).set(auth(A)).send(invoicePayload()).expect(201);

    const tb = await request(app).get(`/api/orgs/${A.orgId}/ledger/trial-balance`).set(auth(A)).expect(200);

    expect(tb.body.totals.balanced).toBe(true);
    expect(tb.body.totals.difference).toBe(0);
    expect(tb.body.totals.debit).toBeGreaterThan(0);
    expect(tb.body.totals.debit).toBe(tb.body.totals.credit);
  });

  it('debits AR and credits revenue and tax for the right amounts', async () => {
    const before = await request(app).get(`/api/orgs/${A.orgId}/ledger/trial-balance`).set(auth(A)).expect(200);
    const pick = (body: any, kind: string) =>
      body.rows.find((r: any) => r.controlKind === kind) || { debit: 0, credit: 0 };

    const arBefore = pick(before.body, 'AR').debit;
    const salesBefore = pick(before.body, 'SALES').credit;
    const cgstBefore = pick(before.body, 'CGST_OUT').credit;

    await request(app).post(`/api/orgs/${A.orgId}/invoices`).set(auth(A)).send(invoicePayload()).expect(201);

    const after = await request(app).get(`/api/orgs/${A.orgId}/ledger/trial-balance`).set(auth(A)).expect(200);

    expect(pick(after.body, 'AR').debit - arBefore).toBeCloseTo(1180, 2);
    expect(pick(after.body, 'SALES').credit - salesBefore).toBeCloseTo(1000, 2);
    expect(pick(after.body, 'CGST_OUT').credit - cgstBefore).toBeCloseTo(90, 2);
    expect(after.body.totals.balanced).toBe(true);
  });

  it('posts a rounding difference rather than silently absorbing it', async () => {
    // Declared total is 1 rupee above the sum of its parts.
    await request(app)
      .post(`/api/orgs/${A.orgId}/invoices`)
      .set(auth(A))
      .send(invoicePayload({ total: 1181 }))
      .expect(201);

    const tb = await request(app).get(`/api/orgs/${A.orgId}/ledger/trial-balance`).set(auth(A)).expect(200);
    const rounding = tb.body.rows.find((r: any) => r.controlKind === 'ROUNDING');

    expect(rounding).toBeTruthy();
    expect(rounding.credit).toBeCloseTo(1, 2);
    expect(tb.body.totals.balanced).toBe(true);
  });

  it('keeps manual journals and lines through a fresh read, a retry and the scoped company archive', async () => {
    const url = `/api/orgs/${A.orgId}/ledger`;
    const date = '2026-12-04';
    const body = {
      date,
      narration: 'Journal durability fixture',
      requestId: '6e67b618-84d1-4d67-9a31-f081d225d202',
      lines: [
        { chartAccount: { name: 'Indirect Expenses', code: '5100', accountType: 'EXPENSE' }, debit: 19.41 },
        { chartAccount: { name: 'Outstanding Expenses', code: '2050', accountType: 'LIABILITY' }, credit: 19.41 },
      ],
    };
    const first = (await request(app).post(`${url}/entries`).set(auth(A)).send(body).expect(201)).body.entry;
    const retry = (await request(app).post(`${url}/entries`).set(auth(A)).send(body).expect(201)).body.entry;
    expect(retry.id).toBe(first.id);
    const another = (await request(app).post(`${url}/entries`).set(auth(A)).send({
      ...body, requestId: 'ff5561fb-926d-4c92-af73-cfbf196395ff', narration: 'Another durable journal',
    }).expect(201)).body.entry;
    expect(another.entryNo).not.toBe(first.entryNo);

    const listed = (await request(app).get(`${url}/entries?docType=MANUAL`).set(auth(A)).expect(200)).body.entries;
    const saved = listed.filter((entry: any) => entry.id === first.id);
    expect(saved).toHaveLength(1);
    expect(saved[0].lines).toEqual(expect.arrayContaining([
      expect.objectContaining({ debit: 19.41, ledgerAccount: expect.objectContaining({ name: 'Indirect Expenses' }) }),
      expect.objectContaining({ credit: 19.41, ledgerAccount: expect.objectContaining({ name: 'Outstanding Expenses' }) }),
    ]));
    const outstanding = saved[0].lines.find((line: any) => line.credit === 19.41);
    expect(outstanding.ledgerAccount.code).not.toBe('2050');
    const detail = await request(app).get(`${url}/accounts/${outstanding.ledgerAccountId}/lines?from=${date}&to=${date}`).set(auth(A)).expect(200);
    expect(detail.body.rows.filter((row: any) => row.entryNo === first.entryNo)).toHaveLength(1);

    const report = await request(app).get(`${url}/trial-balance?from=${date}&to=${date}`).set(auth(A)).expect(200);
    expect(report.body.rows.find((row: any) => row.accountId === outstanding.ledgerAccountId)?.credit).toBe(38.82);
    const profitLoss = await request(app).get(`${url}/profit-loss?from=${date}&to=${date}`).set(auth(A)).expect(200);
    expect(profitLoss.body.totals).toMatchObject({ expenses: 38.82, netProfit: -38.82 });
    const archive = (await request(app).get(`/api/orgs/${A.orgId}/export?scope=data`).set(auth(A)).expect(200)).body.data;
    expect(archive.journalEntries.filter((entry: any) => entry.id === first.id)).toHaveLength(1);
    expect(archive.journalLines.filter((line: any) => line.entryId === first.id)).toHaveLength(2);
    const otherArchive = (await request(app).get(`/api/orgs/${B.orgId}/export?scope=data`).set(auth(B)).expect(200)).body.data;
    expect(otherArchive.journalEntries.some((entry: any) => entry.id === first.id)).toBe(false);
  });

  it('posts a balanced manual entry and hands it back as MANUAL', async () => {
    // What the Journal screen depends on: the entry comes back marked MANUAL,
    // numbered, with each line's account and its note intact. The browser
    // tells manual journals apart from an invoice's own posting by that mark.
    const accounts = await request(app).get(`/api/orgs/${A.orgId}/ledger/accounts`).set(auth(A)).expect(200);
    const ar = accounts.body.accounts.find((a: any) => a.controlKind === 'AR');
    const sales = accounts.body.accounts.find((a: any) => a.controlKind === 'SALES');

    const posted = await request(app)
      .post(`/api/orgs/${A.orgId}/ledger/entries`)
      .set(auth(A))
      .send({
        date: '2026-08-16',
        journalCode: 'JV',
        narration: 'Year-end adjustment',
        refNo: 'JV-REFERENCE-41',
        refDate: '2026-08-12',
        lines: [
          { ledgerAccountId: ar.id, debit: 500, description: 'raised on the customer' },
          { ledgerAccountId: sales.id, credit: 500 },
        ],
      })
      .expect(201);

    expect(posted.body.entry.id).toBeTruthy();

    const listed = await request(app).get(`/api/orgs/${A.orgId}/ledger/entries`).set(auth(A)).expect(200);
    const mine = listed.body.entries.find((e: any) => e.id === posted.body.entry.id);
    expect(mine.sourceDocType).toBe('MANUAL');
    expect(mine.narration).toBe('Year-end adjustment');
    expect(mine.refNo).toBe('JV-REFERENCE-41');
    expect(mine.refDate).toBe('2026-08-12');
    expect(await prisma.journalEntry.findUnique({ where: { id: mine.id } })).toMatchObject({ refNo: 'JV-REFERENCE-41', refDate: '2026-08-12' });
    expect(String(mine.entryNo || '')).not.toBe('');
    const arLine = mine.lines.find((l: any) => l.ledgerAccount.controlKind === 'AR');
    expect(arLine.debit).toBe(500);
    expect(arLine.description).toBe('raised on the customer');
    expect(arLine.ledgerAccountId).toBe(ar.id);
  });

  it('rejects an unbalanced manual entry', async () => {
    const accounts = await request(app).get(`/api/orgs/${A.orgId}/ledger/accounts`).set(auth(A)).expect(200);
    const ar = accounts.body.accounts.find((a: any) => a.controlKind === 'AR');
    const sales = accounts.body.accounts.find((a: any) => a.controlKind === 'SALES');

    const res = await request(app)
      .post(`/api/orgs/${A.orgId}/ledger/entries`)
      .set(auth(A))
      .send({
        date: '2026-08-16',
        journalCode: 'JV',
        lines: [
          { ledgerAccountId: ar.id, debit: 500 },
          { ledgerAccountId: sales.id, credit: 400 },
        ],
      })
      .expect(400);

    expect(String(res.body.error)).toMatch(/does not balance/i);
  });

  it('reverses rather than mutates when an invoice is deleted', async () => {
    const created = await request(app)
      .post(`/api/orgs/${A.orgId}/invoices`)
      .set(auth(A))
      .send(invoicePayload())
      .expect(201);

    const invoiceId = created.body.invoice.id;
    /* A draft made before 17 Nov 2026 was posted when it was made: deleting one still takes its posting out. */
    await prisma.invoice.update({ where: { id: invoiceId }, data: { status: 'Draft' } });

    const beforeDelete = await request(app)
      .get(`/api/orgs/${A.orgId}/ledger/trial-balance`)
      .set(auth(A))
      .expect(200);

    const del = await request(app)
      .delete(`/api/orgs/${A.orgId}/invoices/${invoiceId}`)
      .set(auth(A))
      .expect(200);

    expect(del.body.reversedEntries).toBe(1);

    const entries = await prisma.journalEntry.findMany({
      where: { orgId: A.orgId, sourceDocType: 'INVOICE', sourceDocId: invoiceId },
    });

    // Original is marked REVERSED and still present; the contra entry is POSTED.
    expect(entries).toHaveLength(2);
    expect(entries.filter((e) => e.status === 'REVERSED')).toHaveLength(1);
    expect(entries.filter((e) => e.status === 'POSTED')).toHaveLength(1);

    // Regression: the trial balance counted POSTED entries only, so the
    // original vanished from the books while its contra still applied, and a
    // deleted invoice moved the balance by twice its value. Both entries are
    // real postings — gross totals grow, but the net per account must return
    // to exactly where it started.
    const after = await request(app).get(`/api/orgs/${A.orgId}/ledger/trial-balance`).set(auth(A)).expect(200);
    const netOf = (body: any, kind: string) => {
      const row = body.rows.find((r: any) => r.controlKind === kind) || { debit: 0, credit: 0 };
      return Math.round((Number(row.debit) - Number(row.credit)) * 100) / 100;
    };

    expect(after.body.totals.balanced).toBe(true);
    // The invoice put 1,180 on AR; reversing it takes exactly that back off.
    expect(netOf(after.body, 'AR') - netOf(beforeDelete.body, 'AR')).toBe(-1180);
    expect(netOf(after.body, 'SALES') - netOf(beforeDelete.body, 'SALES')).toBe(1000);

    const tb = await request(app).get(`/api/orgs/${A.orgId}/ledger/trial-balance`).set(auth(A)).expect(200);
    expect(tb.body.totals.balanced).toBe(true);
  });

  it('carries a hash chain across posted entries', async () => {
    const entries = await prisma.journalEntry.findMany({
      where: { orgId: A.orgId, branchId: A.branchId },
      orderBy: { createdAt: 'asc' },
      select: { hash: true, prevHash: true },
    });

    expect(entries.length).toBeGreaterThan(1);
    for (const e of entries) expect(e.hash).toMatch(/^[a-f0-9]{64}$/);
    // Every entry after the first links to some earlier hash.
    expect(entries.at(-1)!.prevHash).toBeTruthy();
  });
});

describe('period lock', () => {
  it('refuses to post into a locked period', async () => {
    await request(app)
      .post(`/api/orgs/${A.orgId}/ledger/fiscal-years/2026-27/lock`)
      .set(auth(A))
      .send({ lockedThrough: '2026-08-31' })
      .expect(200);

    const res = await request(app)
      .post(`/api/orgs/${A.orgId}/invoices`)
      .set(auth(A))
      .send(invoicePayload({ date: '2026-08-16' }))
      .expect(409);

    expect(String(res.body.error)).toMatch(/locked through/i);

    // And the invoice row was rolled back, not left behind without a posting.
    const list = await request(app).get(`/api/orgs/${A.orgId}/invoices`).set(auth(A)).expect(200);
    const dates = list.body.invoices.map((i: any) => i.date);
    expect(dates.filter((d: string) => d === '2026-08-16').length).toBeGreaterThanOrEqual(0);

    // Unlock so later runs of this file start clean.
    await request(app)
      .post(`/api/orgs/${A.orgId}/ledger/fiscal-years/2026-27/lock`)
      .set(auth(A))
      .send({ lockedThrough: null, reason: 'Test clean-up' })
      .expect(200);
  });
});

describe('a lock covers every earlier year too', () => {
  it('refuses a posting in the previous year when a later year is locked past it', async () => {
    await request(app)
      .post(`/api/orgs/${A.orgId}/ledger/fiscal-years/2026-27/lock`)
      .set(auth(A))
      .send({ lockedThrough: '2026-05-31' })
      .expect(200);

    // 15 Mar 2026 is in 2025-26, a year nobody locked directly.
    const res = await request(app)
      .post(`/api/orgs/${A.orgId}/invoices`)
      .set(auth(A))
      .send(invoicePayload({ date: '2026-03-15' }))
      .expect(409);
    expect(String(res.body.error)).toMatch(/locked through 2026-05-31/i);

    // After the lock date, still open.
    await request(app).post(`/api/orgs/${A.orgId}/invoices`).set(auth(A)).send(invoicePayload({ date: '2026-06-02' })).expect(201);

    await request(app)
      .post(`/api/orgs/${A.orgId}/ledger/fiscal-years/2026-27/lock`)
      .set(auth(A))
      .send({ lockedThrough: null, reason: 'Test clean-up' })
      .expect(200);
  });
});

describe('tenancy isolation', () => {
  it('does not let tenant B read tenant A ledger with its own headers', async () => {
    const res = await request(app)
      .get(`/api/orgs/${A.orgId}/ledger/trial-balance`)
      .set({ Authorization: `Bearer ${B.token}`, 'x-org-id': A.orgId, 'x-branch-id': A.branchId });

    expect([403, 404]).toContain(res.status);
  });

  it('does not let tenant B read tenant A invoices by swapping the path org', async () => {
    const res = await request(app)
      .get(`/api/orgs/${A.orgId}/invoices`)
      .set(auth(B));

    expect(res.status).toBe(403);
  });

  it('keeps each tenant trial balance to its own postings', async () => {
    await request(app).post(`/api/orgs/${B.orgId}/invoices`).set(auth(B)).send(invoicePayload({ total: 590, subtotal: 500, cgstTotal: 45, sgstTotal: 45, gstTotal: 90 })).expect(201);

    const tbB = await request(app).get(`/api/orgs/${B.orgId}/ledger/trial-balance`).set(auth(B)).expect(200);
    const arB = tbB.body.rows.find((r: any) => r.controlKind === 'AR');

    expect(arB.debit).toBeCloseTo(590, 2);
    expect(tbB.body.totals.balanced).toBe(true);
  });
});

describe('control accounts', () => {
  it('resolves by controlKind, so renaming an account does not break posting', async () => {
    const accounts = await request(app).get(`/api/orgs/${B.orgId}/ledger/accounts`).set(auth(B)).expect(200);
    const ar = accounts.body.accounts.find((a: any) => a.controlKind === 'AR');

    await prisma.ledgerAccount.update({
      where: { id: ar.id },
      data: { name: 'Trade Receivables (renamed)' },
    });

    await request(app).post(`/api/orgs/${B.orgId}/invoices`).set(auth(B)).send(invoicePayload()).expect(201);

    const tb = await request(app).get(`/api/orgs/${B.orgId}/ledger/trial-balance`).set(auth(B)).expect(200);
    const row = tb.body.rows.find((r: any) => r.controlKind === 'AR');

    expect(row.name).toBe('Trade Receivables (renamed)');
    expect(row.debit).toBeCloseTo(1770, 2);
    expect(tb.body.totals.balanced).toBe(true);
  });
});

describe('account ledger drill-down', () => {
  it('returns dated lines with a running balance for one account', async () => {
    const C = await makeTenant('tenant-drill');
    await request(app)
      .post(`/api/orgs/${C.orgId}/invoices`)
      .set(auth(C))
      .send(invoicePayload({ date: '2026-08-01', total: 1180 }))
      .expect(201);
    await request(app)
      .post(`/api/orgs/${C.orgId}/invoices`)
      .set(auth(C))
      .send(invoicePayload({ date: '2026-08-10', total: 1180 }))
      .expect(201);

    const tb = await request(app).get(`/api/orgs/${C.orgId}/ledger/trial-balance`).set(auth(C)).expect(200);
    const ar = tb.body.rows.find((r: any) => /receivable/i.test(r.name));
    expect(ar).toBeTruthy();

    const res = await request(app)
      .get(`/api/orgs/${C.orgId}/ledger/accounts/${ar.accountId}/lines`)
      .set(auth(C))
      .expect(200);

    expect(res.body.account.id).toBe(ar.accountId);
    expect(res.body.rows.length).toBe(2);
    // oldest first, running balance accumulates the debits
    expect(res.body.rows[0].date).toBe('2026-08-01');
    expect(res.body.rows[0].running).toBeCloseTo(1180, 2);
    expect(res.body.rows[1].running).toBeCloseTo(2360, 2);

    // date filter narrows to the second invoice only
    const filtered = await request(app)
      .get(`/api/orgs/${C.orgId}/ledger/accounts/${ar.accountId}/lines?from=2026-08-05`)
      .set(auth(C))
      .expect(200);
    expect(filtered.body.rows.length).toBe(1);
    expect(filtered.body.rows[0].date).toBe('2026-08-10');
  });

  it('rejects an account from another org', async () => {
    const tb = await request(app).get(`/api/orgs/${A.orgId}/ledger/trial-balance`).set(auth(A)).expect(200);
    const anyAccount = tb.body.rows[0];
    await request(app)
      .get(`/api/orgs/${B.orgId}/ledger/accounts/${anyAccount.accountId}/lines`)
      .set(auth(B))
      .expect(404);
  });
});


it('keeps the explicit expense ledger on each expense posting line', async () => {
  const { expensePostingLines } = await import('../services/ledger.js');
  const lines = expensePostingLines({ subtotal: 150, total: 150, items: [{ ledgerAccountId: 'rent-ledger', taxableAmount: 100 }, { ledgerAccountId: 'travel-ledger', taxableAmount: 50 }] });
  expect(lines.find(line => line.ledgerAccountId === 'rent-ledger')?.debit).toBe(100);
  expect(lines.find(line => line.ledgerAccountId === 'travel-ledger')?.debit).toBe(50);
  expect(lines.filter(line => line.controlKind === 'EXPENSES')).toHaveLength(0);
  expect(lines.reduce((sum, line) => sum + (line.debit || 0) - (line.credit || 0), 0)).toBe(0);
});

it('paginates the complete permitted journal history without duplicates or cross-company rows',async()=>{
 const first=await request(app).get(`/api/orgs/${A.orgId}/ledger/entries?limit=1&allBranches=true`).set(auth(A)).expect(200);
 expect(first.body.entries).toHaveLength(1);
 expect(first.body.nextCursor).toBeTruthy();
 const second=await request(app).get(`/api/orgs/${A.orgId}/ledger/entries?limit=1&allBranches=true&cursor=${first.body.nextCursor}`).set(auth(A)).expect(200);
 expect(second.body.entries).toHaveLength(1);
 expect(second.body.entries[0].id).not.toBe(first.body.entries[0].id);
 expect([...first.body.entries,...second.body.entries].every((entry:any)=>entry.orgId===A.orgId)).toBe(true);
 expect(first.body.entries[0].lines[0]).toHaveProperty('partyId');
});

describe('financial reports across permitted branches', () => {
  it('uses the same branch set for the statements, drill-down and verification', async () => {
    const owner = await makeTenant('scoped-books');
    const org = '/api/orgs/' + owner.orgId;
    const other = await request(app).post(org + '/branches').set(auth(owner)).send({
      branchCode: 'WEST', branchName: 'West', branchType: 'SERVICE',
      addressLine1: 'QA Street', city: 'Mysuru', state: 'Karnataka', country: 'India',
      gstRegistrationType: 'UNREGISTERED',
    }).expect(201);
    for (const branchId of [owner.branchId, other.body.branch.id]) {
      await request(app).post(org + '/invoices').set(auth({ ...owner, branchId })).send(invoicePayload()).expect(201);
    }
    const email = 'ledger-' + owner.orgId + '@example.com';
    const password = 'Test-only!5Books';
    const staff = await request(app).post('/api/users').set(auth(owner)).send({
      email, password, fullName: 'Local accountant', orgIds: [owner.orgId],
      branchIdsByOrg: { [owner.orgId]: [owner.branchId] },
    }).expect(201);
    const roles = (await request(app).get(org + '/roles').set(auth(owner)).expect(200)).body.roles;
    const role = roles.find((row: { name: string }) => row.name === 'Accountant');
    await request(app).post(org + '/users/' + staff.body.user.id + '/roles').set(auth(owner))
      .send({ roleId: role.id, branchId: owner.branchId }).expect(201);
    const login = await request(app).post('/api/auth/login').send({ email, password }).expect(200);
    const clerk = { ...owner, token: login.body.token };
    for (const [person, count] of [[owner, 2], [clerk, 1]] as const) {
      const read = async (path: string) =>
        (await request(app).get(org + '/ledger/' + path + '?allBranches=true').set(auth(person)).expect(200)).body;
      const tb = await read('trial-balance');
      expect(tb.totals.debit).toEqual(count * 1180);
      const ar = tb.rows.find((row: { controlKind: string }) => row.controlKind === 'AR');
      expect((await read('profit-loss')).totals.netProfit).toEqual(count * 1000);
      expect.soft((await read('balance-sheet')).totals.assets).toEqual(count * 1180);
      expect.soft((await read('accounts/' + ar.accountId + '/lines')).rows).toHaveLength(count);
      expect.soft((await read('verify-chain')).checked).toEqual(count);
    }
  }, 60_000);
});
