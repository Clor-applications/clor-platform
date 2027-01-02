import { platformPrisma } from '../utils/platformPrisma.js';
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import request from 'supertest';

/**
 * A counter sale, whole or not at all.
 *
 * The till used to raise an invoice marked Paid, write a receipt into browser
 * storage, and stop. The ledger got a debit to receivables and nothing that
 * cleared it, the money reached no cash or bank account, and `paidAmount` sat
 * at zero underneath a status that said Paid. A suite that only checked the
 * invoice existed would have passed against all of that, so these assert the
 * things that were actually wrong: where the money landed, what the invoice
 * settled to, and — for every way the sale can fail — that nothing at all
 * survives.
 */

/* Failure injection. Null means "behave normally", which is how it sits for
   every test but the rollback ones. */
const fail: { at: string | null } = { at: null };

vi.mock('../services/ledger.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/ledger.js')>();
  return {
    ...actual,
    postEntry: async (req: any, tx?: any) => {
      if (fail.at === 'sale-posting' && req.sourceDocType === 'INVOICE') throw new Error('injected: sale posting');
      if (fail.at === 'receipt-posting' && req.sourceDocType === 'RECEIPT') throw new Error('injected: receipt posting');
      return actual.postEntry(req, tx);
    },
  };
});

vi.mock('../services/numbering.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/numbering.js')>();
  return {
    ...actual,
    allocateNumber: async (tx: any, opts: any) => {
      if (fail.at === 'receipt-number' && opts.docType === 'RECEIPT') throw new Error('injected: receipt number');
      return actual.allocateNumber(tx, opts);
    },
  };
});

vi.mock('../services/settlement.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/settlement.js')>();
  return {
    ...actual,
    recalcSettlementForPayment: async (tx: any, opts: any) => {
      if (fail.at === 'settlement') throw new Error('injected: settlement');
      const real = await actual.recalcSettlementForPayment(tx, opts);
      // A settlement that came back wrong must not be committed on top of.
      if (fail.at === 'settlement-wrong') return real.map((r) => ({ ...r, paidAmount: 0, status: 'Unpaid' }));
      return real;
    },
  };
});

const { buildApp } = await import('../app.js');
const { prisma } = await import('../utils/prisma.js');

const app = buildApp().listen(0, '127.0.0.1');
afterAll(() => new Promise((done) => app.close(done)));

const rnd = () => Math.random().toString(36).slice(2, 8);
const uuid = () => `pos-${Date.now()}-${rnd()}-${rnd()}`;

type Ctx = { token: string; orgId: string; branchId: string; accountId: string; userId: string };
let owner: Ctx;
let cashAccountId = '';
let bankAccountId = '';
let cardBankAccountId = '';

const at = (c: Ctx, branchId = c.branchId) => ({
  Authorization: `Bearer ${c.token}`,
  'x-org-id': c.orgId,
  'x-branch-id': branchId,
});

async function makeOwner(prefix: string): Promise<Ctx> {
  const email = `${prefix}.${Date.now()}.${rnd()}@example.com`;
  const signup = await request(app)
    .post('/api/auth/signup')
    .send({ email, password: 'Passw0rd!23', name: 'Till owner' })
    .expect(200);
  const setup = await request(app)
    .post('/api/auth/setup-company')
    .set('Authorization', `Bearer ${signup.body.token}`)
    .send({ companyName: `Till Co ${Date.now()}-${rnd()}`, state: 'Karnataka' })
    .expect(200);
  const org = await platformPrisma.org.findUnique({ where: { id: setup.body.company.orgId }, select: { accountId: true } });
  const user = await platformPrisma.user.findFirst({ where: { email }, select: { id: true } });
  return {
    token: signup.body.token,
    orgId: setup.body.company.orgId,
    branchId: setup.body.branch.id,
    accountId: org!.accountId,
    userId: user!.id,
  };
}

const makeLedger = async (c: Ctx, name: string, controlKind: 'CASH' | 'BANK') => {
  const r = await request(app)
    .post(`/api/orgs/${c.orgId}/ledger/accounts`)
    .set(at(c))
    .send({ name, accountType: 'ASSET', controlKind })
    .expect(201);
  return String(r.body.account.id);
};

const mapTender = (c: Ctx, tender: string, ledgerAccountId: string, branchId?: string) =>
  request(app)
    .put(`/api/orgs/${c.orgId}/pos/tender-accounts`)
    .set(at(c, branchId))
    .send({ tender, ledgerAccountId });

/** A ₹1,180 cart: ₹1,000 taxable, ₹90 CGST, ₹90 SGST. */
const CART = {
  date: '2026-06-12',
  taxType: 'CGST_SGST',
  subtotal: 1000,
  cgstTotal: 90,
  sgstTotal: 90,
  igstTotal: 0,
  gstTotal: 180,
  total: 1180,
  items: [{ description: 'Filter coffee 250g', quantity: 1, rate: 1000, gstRate: 18, lineTotal: 1180 }],
};

const checkout = (c: Ctx, body: Record<string, unknown>, branchId?: string) =>
  request(app).post(`/api/orgs/${c.orgId}/pos/checkout`).set(at(c, branchId)).send(body);

const sell = (c: Ctx, over: Record<string, unknown> = {}, branchId?: string) =>
  checkout(c, { checkoutId: uuid(), tender: 'CASH', customerName: 'Walk-in Customer', ...CART, ...over }, branchId);

/** Everything a checkout could have written, counted. */
const counts = async (orgId: string) => ({
  invoices: await prisma.invoice.count({ where: { orgId } }),
  payments: await prisma.payment.count({ where: { orgId } }),
  allocations: await prisma.paymentAllocation.count({ where: { orgId } }),
  entries: await prisma.journalEntry.count({ where: { orgId } }),
  lines: await prisma.journalLine.count({ where: { orgId } }),
});

/** The end of the branch's hash chain — the thing a stray write would move. */
const chainTip = async (orgId: string, branchId: string) => {
  const last = await prisma.journalEntry.findFirst({
    where: { orgId, branchId },
    orderBy: { entryNo: 'desc' },
    select: { entryNo: true, hash: true },
  });
  return last ? `${last.entryNo}:${last.hash}` : 'empty';
};

/** What one ledger account's balance moved by, in paise. */
const balancePaise = async (orgId: string, ledgerAccountId: string) => {
  const lines = await prisma.journalLine.findMany({
    where: { orgId, ledgerAccountId, entry: { status: 'POSTED' } },
    select: { debit: true, credit: true },
  });
  return lines.reduce(
    (s, l) => s + Math.round(Number(l.debit) * 100) - Math.round(Number(l.credit) * 100),
    0
  );
};

const controlAccountId = async (orgId: string, controlKind: string) => {
  const a = await prisma.ledgerAccount.findFirst({ where: { orgId, controlKind }, select: { id: true } });
  return a!.id;
};

const everyEntryBalances = async (orgId: string) => {
  const entries = await prisma.journalEntry.findMany({ where: { orgId }, include: { lines: true } });
  return entries.every((e) => {
    const d = e.lines.reduce((s, l) => s + Math.round(Number(l.debit) * 100), 0);
    const c = e.lines.reduce((s, l) => s + Math.round(Number(l.credit) * 100), 0);
    return d === c;
  });
};

beforeAll(async () => {
  owner = await makeOwner('poscheckout');
  cashAccountId = await makeLedger(owner, 'Counter Till', 'CASH');
  bankAccountId = await makeLedger(owner, 'HDFC Current A/c', 'BANK');
  cardBankAccountId = await makeLedger(owner, 'ICICI Card Settlement A/c', 'BANK');
  await mapTender(owner, 'CASH', cashAccountId).expect(200);
  await mapTender(owner, 'UPI', bankAccountId).expect(200);
  await mapTender(owner, 'CARD', cardBankAccountId).expect(200);
});

beforeEach(() => {
  fail.at = null;
});

describe('a ₹1,180 cash sale', () => {
  it('books the sale, takes the money, and settles the invoice', async () => {
    const arId = await controlAccountId(owner.orgId, 'AR');
    const salesId = await controlAccountId(owner.orgId, 'SALES');
    const cgstId = await controlAccountId(owner.orgId, 'CGST_OUT');
    const sgstId = await controlAccountId(owner.orgId, 'SGST_OUT');

    const before = {
      ar: await balancePaise(owner.orgId, arId),
      cash: await balancePaise(owner.orgId, cashAccountId),
      sales: await balancePaise(owner.orgId, salesId),
      cgst: await balancePaise(owner.orgId, cgstId),
      sgst: await balancePaise(owner.orgId, sgstId),
    };

    const res = await sell(owner).expect(201);

    // Receivables opened and closed by the same sale.
    expect((await balancePaise(owner.orgId, arId)) - before.ar).toBe(0);
    // The money is where the branch said it should land.
    expect((await balancePaise(owner.orgId, cashAccountId)) - before.cash).toBe(118000);
    // Revenue and tax are credits, so the signed delta is negative.
    expect((await balancePaise(owner.orgId, salesId)) - before.sales).toBe(-100000);
    expect((await balancePaise(owner.orgId, cgstId)) - before.cgst).toBe(-9000);
    expect((await balancePaise(owner.orgId, sgstId)) - before.sgst).toBe(-9000);

    expect(res.body.invoice).toMatchObject({ total: 1180, paidAmount: 1180, outstanding: 0, status: 'Paid' });
    expect(res.body.payment).toMatchObject({ amount: 1180, status: 'POSTED', ledgerAccountId: cashAccountId });
    expect(res.body.allocation.amount).toBe(1180);

    // And the same answer from the database, not only from the response.
    const invoice = await prisma.invoice.findUnique({ where: { id: res.body.invoice.id } });
    expect(Number(invoice!.paidAmount)).toBe(1180);
    expect(invoice!.status).toBe('Paid');
    expect(invoice!.sourceSystem).toBe('POS');

    const entries = await prisma.journalEntry.findMany({
      where: {
        orgId: owner.orgId,
        OR: [
          { sourceDocType: 'INVOICE', sourceDocId: res.body.invoice.id },
          { sourceDocType: 'RECEIPT', sourceDocId: res.body.payment.id },
        ],
      },
    });
    expect(entries).toHaveLength(2);
    expect(await everyEntryBalances(owner.orgId)).toBe(true);
  });

  it('posts the receipt against receivables, never a second time against sales', async () => {
    const res = await sell(owner).expect(201);
    const receipt = await prisma.journalEntry.findFirst({
      where: { orgId: owner.orgId, sourceDocType: 'RECEIPT', sourceDocId: res.body.payment.id },
      include: { lines: { include: { ledgerAccount: { select: { controlKind: true, id: true } } } } },
    });
    const kinds = receipt!.lines.map((l) => ({
      id: l.ledgerAccountId,
      kind: l.ledgerAccount?.controlKind,
      debit: Number(l.debit),
      credit: Number(l.credit),
    }));
    expect(kinds).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: cashAccountId, debit: 1180 }),
        expect.objectContaining({ kind: 'AR', credit: 1180 }),
      ])
    );
    expect(kinds.some((k) => k.kind === 'SALES')).toBe(false);
  });

  it('does not let the client declare itself paid', async () => {
    // The old till sent status: 'Paid' and the server wrote it down. Settlement
    // is what the allocations say, so this is simply not read.
    const res = await sell(owner, { status: 'Draft', paidAmount: 0 } as any).expect(201);
    expect(res.body.invoice.status).toBe('Paid');
    expect(res.body.invoice.paidAmount).toBe(1180);
  });
});

describe('each tender lands in the account configured for it', () => {
  it('posts a named UPI option to its own ledger, preserves the name and replays only once', async () => {
    const url = '/api/orgs/' + owner.orgId + '/pos';
    const options = url + '/tender-accounts/options';
    const ledgerAccountId = await makeLedger(owner, 'UPI clearing', 'BANK');
    const saved = await request(app).put(options).set(at(owner))
      .send({ name: 'PhonePe', tender: 'UPI', ledgerAccountId }).expect(200);
    const id = saved.body.paymentOptions[0].id;
    const config = await request(app).get(url + '/settings').set(at(owner)).expect(200);
    expect(config.body.paymentOptions).toEqual([{ id, tender: 'UPI', name: 'PhonePe' }]);
    const input = { checkoutId: uuid(), tender: 'UPI', paymentOptionId: id };
    const before = await balancePaise(owner.orgId, bankAccountId);
    await sell(owner, { ...input, tender: 'CARD' }).expect(409);
    const first = await sell(owner, input).expect(201);
    expect(first.body.payment.ledgerAccountId).toBe(ledgerAccountId);
    expect(first.body.details.paymentOptionName).toBe('PhonePe');
    const invoice = await prisma.invoice.findUniqueOrThrow({ where: { id: first.body.invoice.id } });
    expect(JSON.parse(invoice.extrasJson!)).toMatchObject({ tender: 'UPI', paymentOptionName: 'PhonePe' });
    await request(app).delete(options + '/' + id).set(at(owner)).expect(200);
    await sell(owner, { ...input, checkoutId: uuid() }).expect(409);
    const retry = await sell(owner, input).expect(200);
    expect(retry.body.details.paymentOptionName).toBe('PhonePe');
    expect(await balancePaise(owner.orgId, ledgerAccountId)).toBe(118000);
    expect(await balancePaise(owner.orgId, bankAccountId)).toBe(before);
  });

  it('cash into the till, UPI and card into their banks', async () => {
    const before = {
      cash: await balancePaise(owner.orgId, cashAccountId),
      bank: await balancePaise(owner.orgId, bankAccountId),
      card: await balancePaise(owner.orgId, cardBankAccountId),
    };

    const c = await sell(owner, { tender: 'CASH' }).expect(201);
    const u = await sell(owner, { tender: 'UPI' }).expect(201);
    const k = await sell(owner, { tender: 'CARD' }).expect(201);

    expect(c.body.payment.ledgerAccountId).toBe(cashAccountId);
    expect(u.body.payment.ledgerAccountId).toBe(bankAccountId);
    expect(k.body.payment.ledgerAccountId).toBe(cardBankAccountId);

    // Three different accounts really moved, by exactly one sale each.
    expect((await balancePaise(owner.orgId, cashAccountId)) - before.cash).toBe(118000);
    expect((await balancePaise(owner.orgId, bankAccountId)) - before.bank).toBe(118000);
    expect((await balancePaise(owner.orgId, cardBankAccountId)) - before.card).toBe(118000);
  });

  it('accepts the spelling the screen uses', async () => {
    const res = await sell(owner, { tender: 'Card' }).expect(201);
    expect(res.body.payment.ledgerAccountId).toBe(cardBankAccountId);
  });
});

describe('an unconfigured tender', () => {
  let bare: Ctx;
  beforeAll(async () => {
    bare = await makeOwner('posbare');
  });

  it('refuses the sale and writes nothing at all', async () => {
    const before = await counts(bare.orgId);
    const res = await checkout(bare, { checkoutId: uuid(), tender: 'CASH', customerName: 'Walk-in', ...CART });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('POS_TENDER_UNCONFIGURED');
    expect(res.body.error).toMatch(/POS Payment Accounts/);
    expect(await counts(bare.orgId)).toEqual(before);
  });

  it('refuses when only the other tenders are configured', async () => {
    const cash = await makeLedger(bare, 'Bare Till', 'CASH');
    await mapTender(bare, 'CASH', cash).expect(200);
    const res = await checkout(bare, { checkoutId: uuid(), tender: 'UPI', customerName: 'Walk-in', ...CART });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('POS_TENDER_UNCONFIGURED');
  });

  it('refuses once a configured account is deactivated, rather than using it', async () => {
    const cash = await prisma.ledgerAccount.findFirst({ where: { orgId: bare.orgId, name: 'Bare Till' } });
    await prisma.ledgerAccount.update({ where: { id: cash!.id }, data: { isActive: false } });
    const before = await counts(bare.orgId);
    const res = await checkout(bare, { checkoutId: uuid(), tender: 'CASH', customerName: 'Walk-in', ...CART });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('POS_TENDER_UNCONFIGURED');
    expect(await counts(bare.orgId)).toEqual(before);
    await prisma.ledgerAccount.update({ where: { id: cash!.id }, data: { isActive: true } });
  });

  it('will not borrow another branch mapping', async () => {
    const second = await request(app)
      .post(`/api/orgs/${owner.orgId}/branches`)
      .set(at(owner))
      .send({
        branchCode: `C2-${rnd()}`,
        branchName: 'Other Counter',
        addressLine1: '1 Road',
        state: 'Karnataka',
        country: 'India',
        gstRegistrationType: 'UNREGISTERED',
      });
    const otherBranch = String(second.body?.branch?.id || second.body?.id);
    expect(otherBranch).toBeTruthy();

    const before = await counts(owner.orgId);
    const res = await checkout(
      owner,
      { checkoutId: uuid(), tender: 'CASH', customerName: 'Walk-in', ...CART },
      otherBranch
    );
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('POS_TENDER_UNCONFIGURED');
    expect(await counts(owner.orgId)).toEqual(before);
  });
});

describe('a checkout that fails part way', () => {
  const stages = ['sale-posting', 'receipt-number', 'receipt-posting', 'settlement', 'settlement-wrong'];

  for (const stage of stages) {
    it(`leaves nothing behind when it fails at ${stage}`, async () => {
      const before = await counts(owner.orgId);
      const tip = await chainTip(owner.orgId, owner.branchId);
      const key = uuid();

      fail.at = stage;
      const res = await checkout(owner, { checkoutId: key, tender: 'CASH', customerName: 'Walk-in', ...CART });
      fail.at = null;

      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(await counts(owner.orgId)).toEqual(before);
      expect(await chainTip(owner.orgId, owner.branchId)).toBe(tip);
      expect(await prisma.invoice.findFirst({ where: { orgId: owner.orgId, sourceKey: key } })).toBeNull();
      expect(await prisma.payment.findFirst({ where: { orgId: owner.orgId, sourceKey: key } })).toBeNull();
    });
  }

  it('lets the same key succeed afterwards, because the failure kept nothing', async () => {
    const key = uuid();
    fail.at = 'receipt-posting';
    await checkout(owner, { checkoutId: key, tender: 'CASH', customerName: 'Walk-in', ...CART }).expect(500);
    fail.at = null;

    const ok = await checkout(owner, { checkoutId: key, tender: 'CASH', customerName: 'Walk-in', ...CART }).expect(201);
    expect(ok.body.invoice.status).toBe('Paid');
  });
});

describe('the same checkout, twice', () => {
  it('sells once and hands the second call the sale that exists', async () => {
    const key = uuid();
    const body = { checkoutId: key, tender: 'CASH', customerName: 'Walk-in', ...CART };
    const before = await counts(owner.orgId);

    const first = await checkout(owner, body).expect(201);
    const second = await checkout(owner, body).expect(200);

    expect(second.body.replayed).toBe(true);
    expect(second.body.invoice.id).toBe(first.body.invoice.id);
    expect(second.body.payment.id).toBe(first.body.payment.id);
    expect(second.body.allocation.id).toBe(first.body.allocation.id);

    const after = await counts(owner.orgId);
    expect(after.invoices - before.invoices).toBe(1);
    expect(after.payments - before.payments).toBe(1);
    expect(after.allocations - before.allocations).toBe(1);
    expect(after.entries - before.entries).toBe(2);

    const invoice = await prisma.invoice.findUnique({ where: { id: first.body.invoice.id } });
    expect(Number(invoice!.paidAmount)).toBe(1180);
  });

  it('sells once when both calls arrive at the same moment', async () => {
    const key = uuid();
    const body = { checkoutId: key, tender: 'UPI', customerName: 'Walk-in', ...CART };
    const before = await counts(owner.orgId);

    const [a, b] = await Promise.all([checkout(owner, body), checkout(owner, body)]);

    // Whichever order they landed in, one economic checkout exists and both
    // callers were told about the same one.
    expect([a.body?.error, b.body?.error]).toEqual([undefined, undefined]);
    expect([a.status, b.status].every((s) => s === 200 || s === 201)).toBe(true);
    expect(a.body.invoice.id).toBe(b.body.invoice.id);

    const after = await counts(owner.orgId);
    expect(after.invoices - before.invoices).toBe(1);
    expect(after.payments - before.payments).toBe(1);
    expect(after.allocations - before.allocations).toBe(1);
    expect(after.entries - before.entries).toBe(2);
  });

  it('treats two identical carts with different keys as two sales', async () => {
    const before = await counts(owner.orgId);
    const one = await sell(owner).expect(201);
    const two = await sell(owner).expect(201);

    expect(one.body.invoice.id).not.toBe(two.body.invoice.id);
    expect(one.body.invoice.number).not.toBe(two.body.invoice.number);
    const after = await counts(owner.orgId);
    expect(after.invoices - before.invoices).toBe(2);
    expect(after.payments - before.payments).toBe(2);
    expect(after.entries - before.entries).toBe(4);
  });
});

describe('a settled POS sale', () => {
  it('cannot be cancelled through the ordinary status route', async () => {
    const res = await sell(owner).expect(201);
    const before = await counts(owner.orgId);

    const cancel = await request(app)
      .patch(`/api/orgs/${owner.orgId}/invoices/${res.body.invoice.id}/status`)
      .set(at(owner))
      .send({ status: 'Cancelled' });

    expect(cancel.status).toBe(409);
    expect(cancel.body.code).toBe('POS_REFUND_REQUIRED');

    // Refused means refused: no half-reversal, no orphaned receipt.
    expect(await counts(owner.orgId)).toEqual(before);
    const invoice = await prisma.invoice.findUnique({ where: { id: res.body.invoice.id } });
    expect(invoice!.status).toBe('Paid');
    expect(Number(invoice!.paidAmount)).toBe(1180);
  });

  it('leaves an ordinary unpaid invoice cancellable as before', async () => {
    const inv = await request(app)
      .post(`/api/orgs/${owner.orgId}/invoices`)
      .set(at(owner))
      .send({
        number: `REG-${rnd()}`,
        date: '2026-06-12',
        customerName: 'Credit Customer',
        subtotal: 1000,
        cgstTotal: 90,
        sgstTotal: 90,
        gstTotal: 180,
        total: 1180,
        status: 'Unpaid',
        items: [{ description: 'Widget', quantity: 1, rate: 1000, gstRate: 18 }],
      })
      .expect(201);

    const cancel = await request(app)
      .patch(`/api/orgs/${owner.orgId}/invoices/${inv.body.invoice.id}/status`)
      .set(at(owner))
      .send({ status: 'Cancelled' })
      .expect(200);
    expect(cancel.body.invoice.status).toBe('Cancelled');
    expect(cancel.body.reversedEntries).toBe(1);
  });
});

describe('ordinary accounting is untouched', () => {
  it('still creates an invoice, receipts it, and settles it the normal way', async () => {
    const inv = await request(app)
      .post(`/api/orgs/${owner.orgId}/invoices`)
      .set(at(owner))
      .send({
        number: `REG-${rnd()}`,
        date: '2026-06-12',
        customerName: 'Regular Customer',
        subtotal: 1000,
        cgstTotal: 90,
        sgstTotal: 90,
        gstTotal: 180,
        total: 1180,
        status: 'Unpaid',
        items: [{ description: 'Widget', quantity: 1, rate: 1000, gstRate: 18 }],
      })
      .expect(201);

    const pay = await request(app)
      .post(`/api/orgs/${owner.orgId}/payments`)
      .set(at(owner))
      .send({
        direction: 'RECEIPT',
        date: '2026-06-12',
        partyType: 'CUSTOMER',
        partyName: 'Regular Customer',
        ledgerAccountId: bankAccountId,
        amount: 1180,
        allocations: [{ docType: 'INVOICE', docId: inv.body.invoice.id, amount: 1180 }],
      })
      .expect(201);

    expect(pay.body.settlements[0]).toMatchObject({ paidAmount: 1180, outstanding: 0, status: 'Paid' });
    // And it carries no POS identity, so nothing above applies to it.
    const row = await prisma.payment.findUnique({ where: { id: pay.body.payment.id } });
    expect(row!.sourceSystem).toBeNull();
  });

  it('leaves every entry in the organisation balanced', async () => {
    expect(await everyEntryBalances(owner.orgId)).toBe(true);
  });
});

describe('location POS settings', () => {
  it('links a saved mobile, checks required fields, and awards points once per sale', async () => {
    const c = await makeOwner('posrewards');
    await mapTender(c, 'CASH', await makeLedger(c, 'Shop till', 'CASH')).expect(200);
    const url = '/api/orgs/' + c.orgId + '/pos';
    const party = await prisma.party.create({ data: {
      accountId: c.accountId, orgId: c.orgId, createdByUserId: c.userId, partyType: 'CUSTOMER',
      name: 'Coffee buyer', phone: '+91 98765 43210', gstin: '29ABCDE1234F1Z5',
    } });
    const seriesId = (await request(app).get(url + '/series').set(at(c)).expect(200)).body.series[0].id;
    const settings = { requireMobile: true, requireName: true, rewards: true, spend: 100, points: 2,
      fields: [{ id: 'field_table', label: 'Table', type: 'number', required: true }],
      seriesId };
    await request(app).put(url + '/settings').set(at(c)).send(settings).expect(200);
    const config = await request(app).get(url + '/settings').set(at(c)).expect(200);
    expect(config.body.settings).toMatchObject(settings);
    const photo = { key: 'code:COFFEE', src: 'data:image/jpeg;base64,/9j/2Q==' };
    await request(app).put(url + '/photo').set(at(c)).send(photo).expect(200);
    expect((await request(app).get(url + '/settings').set(at(c))).body.photos[photo.key]).toBe(photo.src);
    const other = await request(app).get('/api/orgs/' + owner.orgId + '/pos/settings').set(at(owner)).expect(200);
    expect(other.body.photos).toEqual({});
    expect(other.body.settings.rewards).toBe(false);
    await request(app).put(url + '/photo').set(at(c)).send({ ...photo, src: null }).expect(200);
    expect((await request(app).get(url + '/settings').set(at(c))).body.photos).toEqual({});
    const foreign = await request(app).post('/api/orgs/' + owner.orgId + '/pos/customer-lookup')
      .set(at(owner)).send({ id: party.id }).expect(200);
    expect(foreign.body.customers).toEqual([]);
    await request(app).put(url + '/settings').set(at(c)).send({ terminals: [{ code: 'BACK', name: 'Back' }] }).expect(400);
    const lookup = () => request(app).post(url + '/customer-lookup').set(at(c)).send({ mobile: '9876543210' }).expect(200);
    const order = { checkoutId: uuid(), customerMobile: '9876543210', customerId: party.id,
      fields: { field_table: '12' } };
    await sell(c, { ...order, customerId: undefined }).expect(400);
    const byId = await request(app).post(url + '/customer-lookup').set(at(c)).send({ id: party.id }).expect(200);
    expect(byId.body.customers[0].mobile).toBe('9876543210');
    for (const mobile of ['987654321', '09876543210', '+91 98765 43210', '98765x43210']) {
      await request(app).post(url + '/customer-lookup').set(at(c)).send({ mobile }).expect(400);
      await sell(c, { ...order, customerMobile: mobile }).expect(400);
    }
    await sell(c, { ...order, customerMobile: '9123456789' }).expect(400);
    await sell(c, { ...order, customerMobile: '' }).expect(400);
    await sell(c, { ...order, fields: {} }).expect(400);
    await sell(c, { ...order, terminalCode: 'unknown' }).expect(400);
    fail.at = 'receipt-posting';
    try { await sell(c, order).expect(500); } finally { fail.at = null; }
    expect((await lookup()).body.customers[0].rewardBalance).toBe(0);
    const first = await sell(c, order).expect(201);
    expect(first.body.details).toMatchObject({ rewardPoints: 22,
      posFields: [{ label: 'Table', value: '12' }] });
    const again = await sell(c, order).expect(200);
    expect(again.body.details).toEqual(first.body.details);
    expect((await lookup()).body.customers[0]).toMatchObject({ backendPartyId: party.id, rewardBalance: 22 });
    await sell(owner, order).expect(400);
  });

  it('finds legacy contact numbers beyond the first page without exposing other customers', async () => {
    const c = await makeOwner('poscontacts');
    const scope = { accountId: c.accountId, orgId: c.orgId };
    const data = { ...scope, createdByUserId: c.userId, partyType: 'CUSTOMER' };
    await prisma.party.createMany({ data: Array.from({ length: 55 }, (_, i) => ({
      ...data, name: 'Customer ' + i, phone: '1234567890',
    })) });
    const match = await prisma.party.create({ data: {
      ...data, name: 'Zed', contacts: { create: [{ ...scope, name: 'Contact', mobile: '0 98765-43210' }] },
    } });
    const lookup = (mobile: string) => request(app).post('/api/orgs/' + c.orgId + '/pos/customer-lookup')
      .set(at(c)).send({ mobile }).expect(200);
    expect((await lookup('9876543210')).body.customers).toMatchObject([{ backendPartyId: match.id }]);
    expect((await lookup('1234567890')).body.customers).toHaveLength(50);
    expect((await lookup('1234567891')).body.customers).toHaveLength(0);
  });
});

it('creates one walk-in customer and links both sides of checkout to the chosen location ledger', async () => {
  const c = await makeOwner('postill');
  const { accountId, orgId, branchId, userId: createdByUserId } = c;
  await mapTender(c, 'CASH', await makeLedger(c, 'Till', 'CASH')).expect(200);
  const url = '/api/orgs/' + orgId + '/pos/settings';
  const save = (walkInCustomerId?: string) => request(app).put(url).set(at(c)).send({ walkInCustomerId, rewards: true });
  const anonymous = { customerName: '', checkoutId: uuid() };
  const first = (await sell(c, anonymous).expect(201)).body;
  const autoId = first.invoice.customerId;
  expect(first.invoice.automaticCustomer).toMatchObject({ id: autoId, name: 'Walk-in Customer' });
  expect((await sell(c, { customerName: '' }).expect(201)).body.invoice.customerId).toBe(autoId);
  expect(await prisma.party.count({ where: { orgId, sourceSystem: 'POS_WALK_IN' } })).toBe(1);

  const data = { accountId, orgId, createdByUserId, partyType: 'CUSTOMER' };
  const chosen = await prisma.party.create({ data: { ...data, branchId, name: 'Retail counter' } });
  const vendor = await prisma.party.create({ data: { ...data, name: 'Supplier', partyType: 'VENDOR' } });
  const shopper = await prisma.party.create({ data: { ...data, name: 'Buyer', phone: '9876543210' } });
  const other = await platformPrisma.branch.create({ data: { accountId, orgId, createdByUserId, branchCode: 'NEW',
    branchName: 'Other', addressLine1: 'Street', state: 'Karnataka', country: 'India' } });
  const foreign = await prisma.party.create({ data: { ...data, name: 'Elsewhere', branchId: other.id } });
  await save(vendor.id).expect(400);
  await save(foreign.id).expect(400);
  await request(app).put('/api/orgs/' + owner.orgId + '/pos/settings').set(at(owner)).send({ walkInCustomerId: chosen.id }).expect(400);
  await save(chosen.id).expect(200);
  expect((await request(app).get(url).set(at(c))).body.settings.walkInCustomerId).toBe(chosen.id);
  const second = (await sell(c, { customerName: '' }).expect(201)).body;
  expect(second.invoice.customerName).toBe(chosen.name);
  expect(second.details.rewardPoints).toBe(0);
  const identified = (await sell(c, { customerId: shopper.id, customerMobile: shopper.phone }).expect(201)).body;
  expect(identified.details.rewardPoints).toBeGreaterThan(0);
  for (const [sale, id] of [[first, autoId], [second, chosen.id], [identified, shopper.id]]) {
    expect(sale.invoice.customerId).toBe(id);
    const payment = await prisma.payment.findUniqueOrThrow({ where: { id: sale.payment.id } });
    expect(payment).toMatchObject({ partyId: id, partyType: 'CUSTOMER' });
    // Revenue also carries the party for reporting. The customer statement
    // is the receivables pair only, with a debit on the invoice and credit on the receipt.
    const lines = await prisma.journalLine.findMany({ where: {
      entryId: { in: Object.values(sale.journalEntryIds) as string[] }, ledgerAccount: { controlKind: 'AR' },
    } });
    expect(lines).toHaveLength(2);
    expect(lines.find(l => l.entryId === sale.journalEntryIds.sale)?.partyId).toBe(id);
    expect(lines.find(l => l.entryId === sale.journalEntryIds.receipt)?.partyId).toBe(id);
    expect(Number(lines.find(l => l.entryId === sale.journalEntryIds.sale)?.debit)).toBe(1180);
    expect(Number(lines.find(l => l.entryId === sale.journalEntryIds.receipt)?.credit)).toBe(1180);
  }
  const before = await counts(orgId);
  expect((await sell(c, anonymous).expect(200)).body.invoice.customerId).toBe(autoId);
  await prisma.party.update({ where: { id: chosen.id }, data: { isActive: false } });
  await sell(c, { customerName: '' }).expect(409);
  await save(chosen.id).expect(400);
  expect(await counts(orgId)).toEqual(before);
  await save().expect(200);
  expect((await sell(c, { customerName: '' }).expect(201)).body.invoice.customerId).toBe(autoId);
});

it('rolls back the entire checkout under either period lock and only permits a replay of an existing payment', async () => {
  const { defaultPeriodLockPolicy } = await import('../services/periodLock.js');
  const c = await makeOwner('pos-period');
  await mapTender(c, 'CASH', await makeLedger(c, 'Till', 'CASH')).expect(200);
  const base = '/api/orgs/' + c.orgId;
  await request(app).put(base + '/features').set(at(c)).send({ features: { periodLock: true } }).expect(200);
  const preview = async () => (await request(app).get(base + '/pos/next-invoice').set(at(c)).query({ date: CART.date }).expect(200)).body.number;
  const number = await preview();
  const before = await counts(c.orgId);
  const checkoutId = uuid();
  await sell(c, { checkoutId, replayOnly: true }).expect(409);
  await sell(c, { checkoutId, total: 1180.01 }).expect(400);
  await sell(c, { checkoutId, items: [{ ...CART.items[0], taxableAmount: 1000, gstAmount: 179.99 }] }).expect(400);
  for (const module of ['sales', 'cashBank'] as const) {
    const policy = defaultPeriodLockPolicy();
    policy.enabled = true;
    policy.modules[module].enabled = true;
    policy.modules[module].manualThrough = CART.date;
    await request(app).put(base + '/ledger/period-lock-policy').set(at(c)).send(policy).expect(200);
    await sell(c, { checkoutId }).expect(409);
    expect(await counts(c.orgId)).toEqual(before);
    expect(await preview()).toBe(number);
    expect(await prisma.party.count({ where: { orgId: c.orgId, sourceSystem: 'POS_WALK_IN' } })).toBe(0);
  }
  const sale = await sell(c, { checkoutId, date: '2026-06-13' }).expect(201);
  expect(sale.body.invoice.number).toBe(number);
  const after = await counts(c.orgId);
  const retry = await sell(c, { checkoutId, date: '2026-06-13', replayOnly: true }).expect(200);
  expect(retry.body.payment.id).toBe(sale.body.payment.id);
  expect(await counts(c.orgId)).toEqual(after);
});

it('uses one location POS series for both preview and checkout, including retries', async () => {
  const c = await makeOwner('posseries');
  await mapTender(c, 'CASH', await makeLedger(c, 'Till', 'CASH')).expect(200);
  const { accountId, orgId, branchId, userId: createdByUserId } = c;
  const url = '/api/orgs/' + orgId + '/pos';
  const choices = () => request(app).get(url + '/series').set(at(c)).expect(200);
  const primary = (await choices()).body.series[0].id;
  const other = await platformPrisma.branch.create({ data: { accountId, orgId, createdByUserId, branchCode: 'OTH',
    branchName: 'Other', addressLine1: 'Street', state: 'Karnataka', country: 'India' } });
  const create = (name: string, extra = {}) => prisma.numberSeries.create({ data: {
    accountId, orgId, branchId, createdByUserId, name, prefix: name + '-', docType: 'POS', resetPolicy: 'NEVER', ...extra,
  } });
  const second = await create('Express');
  const excluded = [
    await create('Wrong location', { branchId: other.id }), await create('Regular invoice', { docType: 'INVOICE' }),
    await create('Inactive', { isActive: false }), await create('Manual', { formatJson: '{"mode":"manual"}' }),
    await create('Disabled', { formatJson: '{"enabled":false}' }),
  ];
  expect((await choices()).body.series.map((s: { id: string }) => s.id)).toEqual([primary, second.id]);
  const save = (seriesId?: string) => request(app).put(url + '/settings').set(at(c)).send({ seriesId });
  const preview = () => request(app).get(url + '/next-invoice').set(at(c)).query({ date: CART.date });
  const front = (await preview().expect(200)).body;
  expect(front.seriesId).toBe(primary);
  for (const row of excluded) await save(row.id).expect(400);
  await save(second.id).expect(200);
  const stored = await request(app).get(url + '/settings').set(at(c)).expect(200);
  expect(stored.body.settings.seriesId).toBe(second.id);
  expect(stored.body.settings).not.toHaveProperty('terminals');
  expect((await preview().expect(200)).body.number).toBe('Express-0001');
  await sell(c, { seriesId: primary }).expect(400);
  await sell(c, { number: 'INJECTED' }).expect(400);
  const order = { checkoutId: uuid() };
  const sale = (await sell(c, order).expect(201)).body.invoice;
  expect(sale.number).toBe('Express-0001');
  expect((await sell(c, order).expect(200)).body.invoice.id).toBe(sale.id);
  expect((await preview().expect(200)).body.number).toBe('Express-0002');
  await prisma.numberSeries.update({ where: { id: second.id }, data: { isActive: false } });
  const before = await counts(orgId);
  await preview().expect(409);
  await sell(c).expect(409);
  expect(await counts(orgId)).toEqual(before);
  await save(primary).expect(200);
  expect((await preview().expect(200)).body.seriesId).toBe(primary);
  expect((await sell(c).expect(201)).body.invoice.number).toBe(front.number);
}, 30000);

it('scopes POS warehouses, stock lines and retries to the selected location', async () => {
  const c = await makeOwner('posstock');
  await mapTender(c, 'CASH', await makeLedger(c, 'Stock till', 'CASH')).expect(200);
  const { accountId, orgId, branchId, userId: createdByUserId } = c;
  const data = { accountId, orgId, createdByUserId };
  const other = await platformPrisma.branch.create({ data: { ...data, branchCode: 'DIFF', branchName: 'Elsewhere',
    addressLine1: 'Street', state: 'Karnataka', country: 'India' } });
  const makeWarehouse = (code: string, location = branchId, isActive = true) =>
    prisma.warehouse.create({ data: { ...data, branchId: location, name: code, code, isActive } });
  const a = await makeWarehouse('POS-A');
  const b = await makeWarehouse('POS-B');
  const closed = await makeWarehouse('POS-C', branchId, false);
  const foreign = await makeWarehouse('POS-D', other.id);
  const config = await request(app).get('/api/orgs/' + orgId + '/pos/settings').set(at(c)).expect(200);
  const ids = config.body.warehouses.map((w: { id: string }) => w.id);
  expect(ids).toEqual(expect.arrayContaining([a.id, b.id]));
  expect(ids).not.toContain(foreign.id);
  expect(ids).not.toContain(closed.id);
  const product = await prisma.itemMaster.create({ data: { ...data, name: 'Coffee', itemType: 'STOCK', openingQty: 2, openingWarehouseId: b.id } });
  const items = [{ ...CART.items[0], itemId: '11', backendItemId: product.id, trackInventory: true }];
  const before = await counts(orgId);
  await sell(c, { items }).expect(400);
  await sell(c, { items, warehouseId: closed.id }).expect(403);
  await sell(c, { items, warehouseId: foreign.id }).expect(403);
  await sell(c, { items, warehouseId: a.id }).set('x-warehouse-id', b.id).expect(400);
  expect(await counts(orgId)).toEqual(before);
  const path = '/api/orgs/' + orgId + '/pos/settings';
  const assign = (warehouseId?: string) => request(app).put(path).set(at(c)).send({ warehouseId });
  expect(config.body.defaultWarehouseId).toBe('');
  await assign().expect(400);
  await assign(foreign.id).expect(403);
  await assign(closed.id).expect(403);
  await assign(b.id).expect(200);
  const saved = await request(app).get(path).set(at(c)).expect(200);
  expect(saved.body.settings.warehouseId).toBe(b.id);
  await sell(c, { items, warehouseId: a.id }).expect(409);
  expect(await counts(orgId)).toEqual(before);
  const body = { items, warehouseId: b.id, checkoutId: uuid() };
  const sale = await sell(c, body).set('x-warehouse-id', b.id).expect(201);
  const invoice = await prisma.invoice.findUniqueOrThrow({ where: { id: sale.body.invoice.id } });
  expect(invoice).toMatchObject({ branchId, warehouseId: b.id });
  expect(JSON.parse(invoice.itemsJson!)).toMatchObject([{ ...items[0], itemId: product.id }]);
  const after = await counts(orgId);
  expect(after.invoices).toBe(before.invoices + 1);
  await sell(c, body).expect(200);
  await sell(c, { ...body, warehouseId: a.id }).expect(409);
  expect(await counts(orgId)).toEqual(after);
  await sell(c, { items, terminalCode: 'BACK' }).expect(400);
  expect(await counts(orgId)).toEqual(after);
  const derived = await sell(c, { items }).expect(201);
  expect(derived.body.invoice.warehouseId).toBe(b.id);
  const empty = await sell(c, { items }).expect(409);
  expect(empty.body.code).toBe('POS_OUT_OF_STOCK');
  await prisma.warehouse.update({ where: { id: b.id }, data: { isActive: false } });
  await sell(c, { items }).expect(400);
  await sell(c, { items, warehouseId: b.id }).expect(403);
  await assign(a.id).expect(200);
  await sell(c, body).expect(200); // replay preserves the original stock source
  const service = await prisma.itemMaster.create({ data: { ...data, name: 'Repairs', itemType: 'SERVICE' } });
  await sell(c, { items: [{ ...CART.items[0], itemId: '12', backendItemId: service.id }] }).expect(201);
});

it('uses the only active warehouse and retains its assignment when another warehouse opens', async () => {
  const c = await makeOwner('posone');
  const { orgId, branchId, accountId, userId: createdByUserId } = c;
  const path = '/api/orgs/' + orgId + '/pos/settings';
  const data = { orgId, branchId, accountId, createdByUserId };
  const first = await prisma.warehouse.findFirst({ where: { orgId, branchId, isActive: true } }) ||
    await prisma.warehouse.create({ data: { ...data, code: 'W1', name: 'First store' } });
  const get = () => request(app).get(path).set(at(c)).expect(200);
  expect((await get()).body.defaultWarehouseId).toBe(first.id);
  await request(app).put(path).set(at(c)).send({}).expect(200);
  await prisma.warehouse.create({ data: { ...data, code: 'W2', name: 'Second store' } });
  const config = (await get()).body;
  expect(config.defaultWarehouseId).toBe('');
  expect(config.settings.warehouseId).toBe(first.id);
});

it('hides unmapped and disabled methods, keeps mappings, and refuses stale tills', async () => {
  const c = await makeOwner('switches');
  const url = '/api/orgs/' + c.orgId + '/pos';
  const settings = async () => (await request(app).get(url + '/settings').set(at(c)).expect(200)).body;
  const toggle = (enabled: boolean, id?: string) => request(app).patch(url + '/tender-accounts').set(at(c))
    .send({ tender: 'UPI', enabled, id });
  expect((await settings()).configuredTenders).toEqual([]);
  await toggle(true).expect(404);
  const bank = await makeLedger(c, 'Online receipts', 'BANK');
  await mapTender(c, 'UPI', bank).expect(200);
  expect((await settings()).configuredTenders).toEqual(['UPI']);
  const custom = await request(app).put(url + '/tender-accounts/options').set(at(c))
    .send({ tender: 'UPI', name: 'Pay Counter', ledgerAccountId: bank }).expect(200);
  const id = custom.body.paymentOptions[0].id;
  const off = await toggle(false).expect(200);
  expect(off.body.tenders.UPI).toMatchObject({ enabled: false, ledgerAccountId: bank });
  expect(await settings()).toMatchObject({ configuredTenders: [], paymentOptions: [{ id }] });
  await sell(c, { tender: 'UPI' }).expect(409);
  await toggle(false, id).expect(200);
  expect((await settings()).paymentOptions).toEqual([]);
  await sell(c, { tender: 'UPI', paymentOptionId: id }).expect(409);
  expect(await balancePaise(c.orgId, bank)).toBe(0);
  await toggle(true, id).expect(200);
  const paid = await sell(c, { tender: 'UPI', paymentOptionId: id }).expect(201);
  expect(paid.body.payment.ledgerAccountId).toBe(bank);
  await toggle(true).expect(200);
  expect((await settings()).configuredTenders).toEqual(['UPI']);
  await prisma.ledgerAccount.update({ where: { id: bank }, data: { controlKind: null } });
  expect(await settings()).toMatchObject({ configuredTenders: [], paymentOptions: [] });
  await sell(c, { tender: 'UPI' }).expect(409);
  await toggle(true, id).expect(400);
});

it('reads the primary legacy assignment per location and saves only location fields', async () => {
  const c = await makeOwner('poslegacy');
  const { orgId, accountId, branchId, userId: createdByUserId } = c;
  const path = '/api/orgs/' + orgId + '/pos';
  const seriesId = (await request(app).get(path + '/series').set(at(c)).expect(200)).body.series[0].id;
  const warehouse = await prisma.warehouse.create({ data: {
    accountId, orgId, branchId, createdByUserId, code: 'LEGACY', name: 'Legacy store',
  } });
  const fallback = { code: 'A', warehouseId: warehouse.id, seriesId };
  const legacy = await prisma.orgMaster.create({ data: {
    accountId, orgId, createdByUserId, kind: 'POS_SETTINGS', name: branchId,
    dataJson: JSON.stringify({ rewards: true, terminals: [fallback, { code: 'B' }] }),
  } });
  const read = async () => (await request(app).get(path + '/settings').set(at(c)).expect(200)).body.settings;
  expect(await read()).toMatchObject({ rewards: true, warehouseId: warehouse.id, seriesId });
  await prisma.orgMaster.update({ where: { id: legacy.id }, data: {
    dataJson: JSON.stringify({ rewards: true, terminals: [{ code: 'B' }, { ...fallback, code: 'POS-01' }] }),
  } });
  const settings = await read();
  expect(settings).not.toHaveProperty('terminals');
  expect(settings).toMatchObject({ rewards: true, warehouseId: warehouse.id, seriesId });
  await request(app).put(path + '/settings').set(at(c)).send(settings).expect(200);
  const saved = await prisma.orgMaster.findUniqueOrThrow({ where: { id: legacy.id } });
  expect(JSON.parse(saved.dataJson)).toEqual(settings);
});
