import { afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { istDate } from '../utils/istDate.js';

/** The audit log (filters, CSV) and Home's numbers. */
const { buildApp } = await import('../app.js');
const { platformPrisma } = await import('../utils/platformPrisma.js');
const { opsKit, lastAudit } = await import('./opsTestKit.js');
const { setSubscription } = await import('../services/subscriptions.js');
const { auditDetails, auditSummary } = await import('../routes/ops.js');

const app = buildApp().listen(0, '127.0.0.1');
afterAll(async () => {
  await new Promise((done) => app.close(done));
});
const { company, staff } = opsKit(app);

describe('the audit log and home', () => {
  it('filters by operator, action, customer and date, and exports what is shown as CSV', async () => {
    const fin = await staff('BILLING');
    const reader = await staff('READ_ONLY');
    const c = await company('aud');
    await request(app).post(`/api/ops/accounts/${c.accountId}/suspend`).set(fin.h).send({ reason: 'Unpaid, "twice"' }).expect(200);
    await request(app).post(`/api/ops/accounts/${c.accountId}/reinstate`).set(fin.h).send({ reason: 'Paid' }).expect(200);

    const byOp = (await request(app).get('/api/ops/audit').query({ operatorId: fin.userId }).set(reader.h).expect(200)).body.events;
    expect(byOp.map((e: any) => e.action)).toEqual(['ACCOUNT_REINSTATED', 'ACCOUNT_SUSPENDED']);
    expect(byOp[1]).toMatchObject({ label: 'Suspended a customer', summary: 'Unpaid, "twice"', accountName: expect.any(String) });
    const byAction = (await request(app).get('/api/ops/audit').query({ operatorId: fin.userId, action: 'ACCOUNT_SUSPENDED', accountId: c.accountId }).set(reader.h).expect(200)).body.events;
    expect(byAction).toHaveLength(1);
    const today = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
    expect((await request(app).get('/api/ops/audit').query({ operatorId: fin.userId, from: today, to: today }).set(reader.h).expect(200)).body.events).toHaveLength(2);
    expect((await request(app).get('/api/ops/audit').query({ operatorId: fin.userId, to: '2020-01-01' }).set(reader.h).expect(200)).body.events).toHaveLength(0);
    await request(app).get('/api/ops/audit').query({ from: 'yesterday' }).set(reader.h).expect(400);

    for (const route of ['/api/ops/audit', '/api/ops/audit/export']) {
      await request(app).get(route).query({ from: '2026-02-30' }).set(reader.h).expect(400);
      await request(app).get(route).query({ from: today, to: '2020-01-01' }).set(reader.h).expect(400);
    }
    const filters = (await request(app).get('/api/ops/audit/filters').set(reader.h).expect(200)).body;
    expect(filters.operators.map((o: any) => o.id)).toContain(fin.userId);
    expect(filters.actions).toEqual(expect.arrayContaining([{ action: 'ACCOUNT_SUSPENDED', label: 'Suspended a customer' }]));

    const csv = await request(app).get('/api/ops/audit/export').query({ operatorId: fin.userId }).set(reader.h).expect(200);
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    const lines = csv.text.replace(/^﻿/, '').trim().split('\r\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toMatch(/^When \(UTC\),Staff member,/);
    expect(lines[2]).toContain('"Unpaid, ""twice"""');
    expect(await lastAudit(reader.userId, 'AUDIT_EXPORTED')).not.toBeNull();
  }, 90_000);

  it('counts today’s work for Home', async () => {
    const reader = await staff('READ_ONLY');
    const before = (await request(app).get('/api/ops/home').set(reader.h).expect(200)).body;
    await platformPrisma.emailOutbox.create({ data: { templateKey: 'auth.password_reset', toEmail: 'x@example.com', subject: 's', bodyText: 'b', status: 'FAILED' } });
    await platformPrisma.demoRequest.create({ data: { name: 'A', company: 'B', email: `d.${Date.now()}@example.com`, phone: '+919845012345', city: 'Pune', companySize: '1-10', users: 1, apps: [] } });
    const after = (await request(app).get('/api/ops/home').set(reader.h).expect(200)).body;
    expect(after.failedEmails).toBe(before.failedEmails + 1);
    expect(after.newDemos).toBe(before.newDemos + 1);
    expect(after.demosToday).toBe(before.demosToday + 1);
    expect(after).toHaveProperty('trialsEnding');
    expect(after).toHaveProperty('failedPayments');
  }, 60_000);

  it('lists quiet paying customers and trials nobody came back to, and yesterday in numbers', async () => {
    const reader = await staff('READ_ONLY');
    const DAY = 86_400_000;
    const quiet = await company('quiet');
    const busy = await company('busy');
    const stalled = await company('stalled');
    const before = (await request(app).get('/api/ops/home').set(reader.h).expect(200)).body;
    /* Two paying customers: one nobody has signed in to for a month, one used this morning. */
    for (const c of [quiet, busy]) {
      await setSubscription(c.accountId, { apps: [{ appCode: 'accounting' }], status: 'active' });
      await platformPrisma.subscription.update({ where: { accountId: c.accountId }, data: { status: 'active', billingInterval: 'year', periodAmount: 1200000 } });
    }
    await platformPrisma.user.updateMany({ where: { accountId: quiet.accountId }, data: { lastLoginAt: new Date(Date.now() - 30 * DAY) } });
    await platformPrisma.user.updateMany({ where: { accountId: busy.accountId }, data: { lastLoginAt: new Date() } });
    /* A trial opened ten days ago; its owner signed in that day and never again. */
    await setSubscription(stalled.accountId, { apps: [{ appCode: 'accounting' }], status: 'trialing', trialDays: 30 });
    const opened = new Date(Date.now() - 10 * DAY);
    const end = new Date(Date.now() + 20 * DAY);
    await platformPrisma.subscription.update({ where: { accountId: stalled.accountId }, data: { createdAt: opened, trialEndsAt: end } });
    const sales = await staff('SALES');
    await platformPrisma.renewalFollowUp.create({ data: {
      accountId: stalled.accountId, ownerId: sales.userId, cycle: 'trial:' + istDate(end), refusedAt: new Date(), note: 'Private contact note',
    } });
    await platformPrisma.user.updateMany({ where: { accountId: stalled.accountId }, data: { lastLoginAt: new Date(opened.getTime() + 3_600_000) } });
    /* A ticket nobody has touched for two days. */
    await platformPrisma.supportTicket.create({ data: { accountId: quiet.accountId, openedByUserId: quiet.userId, subject: 'Still waiting', updatedAt: new Date(Date.now() - 2 * DAY) } });

    const h = (await request(app).get('/api/ops/home').set(reader.h).expect(200)).body;
    expect(h.work.quiet.total).toBe(before.work.quiet.total + 1);
    const row = h.work.quiet.items.find((x: any) => x.accountId === quiet.accountId);
    /* A yearly plan shows what it comes to a month. */
    if (row) expect(row).toMatchObject({ monthly: 100000, customer: expect.stringMatching(/^Ops Co /) });
    expect(h.work.quiet.items.map((x: any) => x.accountId)).not.toContain(busy.accountId);
    expect(h.work.stalled.total).toBe(before.work.stalled.total + 1);
    expect(h.work.stalled.items.map((x: any) => x.accountId)).not.toContain(busy.accountId);
    const list = (status: string, q?: string) => request(app).get('/api/ops/accounts').set(reader.h).query({ status, q, limit: 1 });
    for (const status of ['quiet', 'stalled']) {
      const group = (await list(status).expect(200)).body;
      expect(group.total).toBe(h.work[status].total);
      expect(group.accounts).toHaveLength(1);
      expect((await list(status, busy.email).expect(200)).body.total).toBe(0);
    }
    expect((await list('quiet', quiet.email).expect(200)).body.accounts[0].id).toBe(quiet.accountId);
    const account = (await list('stalled', stalled.email).expect(200)).body.accounts[0];
    expect(account).toMatchObject({ id: stalled.accountId, trialDeclined: true });
    expect(account).not.toHaveProperty('trialQuote');
    expect(JSON.stringify(account)).not.toContain('Private contact note');
    await list('stalled', stalled.email).query({ trialQuote: 'none' }).expect(403);
    const filtered = await request(app).get('/api/ops/accounts').set(sales.h).query({ status: 'stalled', trialQuote: 'none', q: stalled.email }).expect(200);
    expect(filtered.body.accounts[0]).toMatchObject({ id: stalled.accountId, trialQuote: null });
    await platformPrisma.subscription.update({ where: { accountId: stalled.accountId }, data: { trialEndsAt: new Date(+end + DAY) } });
    expect((await list('stalled', stalled.email).expect(200)).body.accounts[0].trialDeclined).toBe(false);
    await platformPrisma.user.update({ where: { id: stalled.userId }, data: { lastLoginAt: new Date(+opened + DAY) } });
    expect((await list('stalled', stalled.email).expect(200)).body.total).toBe(0);
    expect(h.ticketsOverADay).toBe(before.ticketsOverADay + 1);
    expect(h.yesterday).toMatchObject({ signUps: expect.any(Number), demos: expect.any(Number), collected: expect.any(Number), invoicesPaid: expect.any(Number), lost: expect.any(Number) });
    for (const g of [h.work.quiet, h.work.stalled]) expect(g.items.length).toBeLessThanOrEqual(5);
  }, 120_000);

  it('lists the work itself for Home, most pressing first, to every staff role and to nobody else', async () => {
    const reader = await staff('READ_ONLY');
    const sales = await staff('SALES');
    const c = await company('work');
    const DAY = 86_400_000;
    const before = (await request(app).get('/api/ops/home').set(reader.h).expect(200)).body;
    await setSubscription(c.accountId, { apps: [{ appCode: 'accounting' }], status: 'trialing', trialDays: 14 });
    await platformPrisma.subscription.update({ where: { accountId: c.accountId }, data: { trialEndsAt: new Date(Date.now() + 3_600_000) } });
    const older = await platformPrisma.billingInvoice.create({ data: { accountId: c.accountId, status: 'ISSUED', number: `T/${Date.now()}/1`, total: 590000, payLinkId: 'private-checkout', dueDate: new Date('2020-01-05') } });
    await platformPrisma.billingInvoice.create({ data: { accountId: c.accountId, status: 'ISSUED', number: `T/${Date.now()}/2`, total: 118000, dueDate: new Date('2020-02-05') } });
    /* Not overdue: paid, or not due yet. */
    await platformPrisma.billingInvoice.create({ data: { accountId: c.accountId, status: 'PAID', total: 100, dueDate: new Date('2020-01-01') } });
    await platformPrisma.billingInvoice.create({ data: { accountId: c.accountId, status: 'ISSUED', total: 100, dueDate: new Date(Date.now() + 5 * DAY) } });
    const urgent = await platformPrisma.supportTicket.create({ data: { accountId: c.accountId, openedByUserId: c.userId, subject: 'Payroll will not run', priority: 'URGENT', assignedOperatorId: sales.userId, updatedAt: new Date('2020-01-01') } });
    const unassigned = await platformPrisma.supportTicket.create({ data: { accountId: c.accountId, openedByUserId: c.userId, subject: 'How do I add a branch', updatedAt: new Date('2019-01-01') } });
    /* Taken and not urgent, or waiting on the customer: nobody at CLOR needs to pick these up. */
    await platformPrisma.supportTicket.create({ data: { accountId: c.accountId, openedByUserId: c.userId, subject: 'Taken', assignedOperatorId: sales.userId } });
    await platformPrisma.supportTicket.create({ data: { accountId: c.accountId, openedByUserId: c.userId, subject: 'With the customer', status: 'WAITING', priority: 'URGENT' } });
    const asked = await platformPrisma.opsApproval.create({ data: { kind: 'DEAL', accountId: c.accountId, payload: {}, summary: 'Growth, yearly, 40% off', reason: 'Festival', requestedBy: sales.userId, expiresAt: new Date(Date.now() + 60_000) } });
    await platformPrisma.opsApproval.create({ data: { kind: 'DEAL', accountId: c.accountId, payload: {}, summary: 'Ran out', reason: 'Old', requestedBy: sales.userId, expiresAt: new Date(Date.now() - DAY) } });
    const failed = await platformPrisma.paymentEvent.create({ data: { gateway: 'test', eventId: `home-${Date.now()}`, type: 'payment.captured', accountId: c.accountId, payload: '{}', status: 'FAILED', detail: 'No subscription to pay for', amount: 118000 } });

    for (const who of [reader, sales]) {
      const h = (await request(app).get('/api/ops/home').set(who.h).expect(200)).body;
      if (who === reader) expect(h).not.toHaveProperty('demoPricingStatus');
      else expect(h.demoPricingStatus).toMatch(/^(NO_BOOK|NO_PLANS|READY)$/);
      /* The numbers the menu reads are still there. */
      expect(h).toMatchObject({ ticketsOpen: expect.any(Number), newDemos: expect.any(Number), alertsOpen: expect.any(Number) });
      expect(h.approvalsWaiting).toBe(before.approvalsWaiting + 1);
      expect(h.invoicesOverdue).toBe(before.invoicesOverdue + 2);
      expect(h.work.trials.total).toBe(h.trialsEnding);
      expect(h.work.trials.items[0]).toMatchObject({ accountId: c.accountId, customer: expect.stringMatching(/^Ops Co /) });
      expect(h.work.invoices.total).toBe(h.invoicesOverdue);
      expect(h.work.invoices.items.slice(0, 2).map((i: any) => i.id)).toEqual([older.id, expect.any(String)]);
      expect(h.work.invoices.items[0]).toMatchObject({ number: older.number, total: 590000, paymentStarted: true, accountId: c.accountId, customer: expect.stringMatching(/^Ops Co /) });
      expect(h.work.invoices.items[0]).not.toHaveProperty('payLinkId');
      expect(h.work.tickets.total).toBe(before.work.tickets.total + 2);
      /* Urgent before unassigned, though the unassigned one has waited longer. */
      expect(h.work.tickets.items[0]).toMatchObject({ id: urgent.id, code: `T-${urgent.number}`, subject: 'Payroll will not run', priority: 'URGENT', assigned: true });
      expect(h.work.tickets.items[1]).toMatchObject({ id: unassigned.id, assigned: false });
      expect(h.work.tickets.items.map((t: any) => t.subject)).not.toContain('Taken');
      expect(h.work.tickets.items.map((t: any) => t.subject)).not.toContain('With the customer');
      expect(h.work.approvals.total).toBe(h.approvalsWaiting);
      expect(h.work.approvals.items[0]).toMatchObject({ id: asked.id, kindWord: 'Subscription deal', summary: 'Growth, yearly, 40% off', accountId: c.accountId, askedBy: 'Owner' });
      expect(h.work.approvals.items.map((a: any) => a.summary)).not.toContain('Ran out');
      expect(h.work.payments.total).toBe(before.work.payments.total + 1);
      expect(h.work.payments.items[0]).toMatchObject({ id: failed.id, what: 'Payment received', amount: 118000, detail: 'No subscription to pay for', accountId: c.accountId });
      for (const g of Object.values(h.work) as any[]) expect(g.items.length).toBeLessThanOrEqual(5);
    }
    /* A customer is not staff: no numbers and no lists. */
    expect((await request(app).get('/api/ops/home').set({ Authorization: `Bearer ${c.token}` }).expect(403)).body.code).toBe('OPERATOR_ONLY');
  }, 120_000);

  it('matches the approval detail permissions on Home for the requester, reviewers and observers', async () => {
    const requester = await staff('BILLING');
    const customer = await company('waiting');
    const asked = await platformPrisma.opsApproval.create({ data: {
      kind: 'DEAL', accountId: customer.accountId, requestedBy: requester.userId, summary: 'Monthly price',
      reason: 'Test price', payload: {}, expiresAt: new Date(Date.now() + 30_000),
    } });
    for (const [operator, mine, canDecide] of [
      [requester, true, false], [await staff('BILLING'), false, true], [await staff('SUPER_ADMIN'), false, true],
      [await staff('SUPPORT'), false, false], [await staff('READ_ONLY'), false, false],
    ] as const) {
      const home = (await request(app).get('/api/ops/home').set(operator.h).expect(200)).body;
      const row = home.work.approvals.items.find((a: any) => a.id === asked.id);
      const detail = (await request(app).get('/api/ops/approvals').query({ id: asked.id }).set(operator.h).expect(200)).body.approvals[0];
      expect(detail).toMatchObject({ id: asked.id, mine, canDecide });
      expect(row).toMatchObject({ id: asked.id, mine, canDecide, expiresAt: detail.expiresAt });
      expect(row).not.toHaveProperty('requestedBy');
      expect(row).not.toHaveProperty('payload');
      const mark = { key: 'approvals:' + asked.id, kind: 'MINE' };
      const result = await request(app).post('/api/ops/home/marks').set(operator.h).send(mark).expect(canDecide ? 200 : 403);
      if (canDecide) await request(app).delete('/api/ops/home/marks').set(operator.h)
        .send({ ...mark, reviewedMark: result.body.marks.mine[mark.key].markId }).expect(200);
    }
    await platformPrisma.opsApproval.update({ where: { id: asked.id }, data: { expiresAt: new Date(Date.now() - 1) } });
    const reviewer = await staff('BILLING');
    await request(app).post('/api/ops/home/marks').set(reviewer.h)
      .send({ key: 'approvals:' + asked.id, kind: 'MINE' }).expect(409);
    expect((await platformPrisma.opsApproval.findUniqueOrThrow({ where: { id: asked.id } })).status).toBe('PENDING');
  });

  it('shows five of each kind and counts the rest', async () => {
    const reader = await staff('READ_ONLY');
    const c = await company('many');
    for (let i = 0; i < 7; i++) await platformPrisma.billingInvoice.create({ data: { accountId: c.accountId, status: 'ISSUED', total: 100 + i, dueDate: new Date(2019, 0, 1 + i) } });
    const h = (await request(app).get('/api/ops/home').set(reader.h).expect(200)).body;
    expect(h.work.invoices.items).toHaveLength(5);
    expect(h.work.invoices.total).toBeGreaterThanOrEqual(7);
    expect(h.work.invoices.items.map((i: any) => i.total)).toEqual([100, 101, 102, 103, 104]);
  }, 60_000);
});

describe('marks on the Home queue', () => {
  it('keeps one reviewer when two colleagues take a row together and rejects a stale handover', async () => {
    const a = await staff('SALES');
    const b = await staff('SUPPORT');
    const owner = await staff('SUPER_ADMIN');
    const key = `quiet:joint${Date.now()}`;
    const url = '/api/ops/home/marks';
    const take = (who: typeof a, reviewedMark?: string) => request(app).post(url).set(who.h).send({ key, kind: 'MINE', reviewedMark });
    const [first, second] = await Promise.all([take(a), take(b)]);
    expect([first.status, second.status].sort()).toEqual([200, 409]);
    const [won, other] = first.status === 200 ? [first, b] : [second, a];
    const initial = won.body.marks.mine[key].markId;
    expect(initial).toBeTruthy();
    expect(await platformPrisma.opsQueueMark.count({ where: { key, kind: 'MINE' } })).toBe(1);
    const next = (await take(other, initial).expect(200)).body.marks.mine[key].markId;
    expect(next).not.toBe(initial);
    await take(owner, initial).expect(409);
    await request(app).delete(url).set(owner.h).send({ key, kind: 'MINE', reviewedMark: initial }).expect(409);
    const held = await platformPrisma.opsQueueMark.findMany({ where: { key, kind: 'MINE' } });
    expect(held).toMatchObject([{ id: next, operatorUserId: other.userId }]);
    await request(app).delete(url).set(owner.h).send({ key, kind: 'MINE', reviewedMark: next }).expect(200);
    await take(a, next).expect(409);
    expect(await platformPrisma.opsQueueMark.count({ where: { key } })).toBe(0);
  });


  it('"Mine" shows who is on a row to everybody; "Not today" puts it away for that person alone, until tomorrow', async () => {
    const sales = await staff('SALES');
    const support = await staff('SUPPORT');
    const reader = await staff('READ_ONLY');
    const key = `quiet:acct${Date.now()}`;
    const url = '/api/ops/home/marks';
    const marksOf = async (who: { h: Record<string, string> }) => (await request(app).get('/api/ops/home').set(who.h).expect(200)).body.marks;

    await request(app).post(url).set(reader.h).send({ key, kind: 'MINE' }).expect(403);
    await request(app).post(url).set(reader.h).send({ key, kind: 'LATER' }).expect(403);
    await request(app).delete(url).set(reader.h).send({ key, kind: 'MINE' }).expect(403);
    await request(app).post(url).set(sales.h).send({ key: 'nothing:here', kind: 'MINE' }).expect(400);
    await request(app).post(url).set(sales.h).send({ key, kind: 'SOMETHING' }).expect(400);

    const taken = (await request(app).post(url).set(sales.h).send({ key, kind: 'MINE' }).expect(200)).body.marks;
    expect(taken.mine[key]).toMatchObject({ me: true });
    /* Everybody sees who has it, a read-only colleague included. */
    expect((await marksOf(support)).mine[key].me).toBe(false);
    expect((await marksOf(reader)).mine[key].name).toBeTruthy();
    /* Somebody else cannot let it go for them, but can take it over; then there is one holder, not two. */
    const reviewedMark = taken.mine[key].markId;
    await request(app).delete(url).set(support.h).send({ key, kind: 'MINE', reviewedMark }).expect(403);
    expect((await marksOf(sales)).mine[key].me).toBe(true);
    await request(app).post(url).set(support.h).send({ key, kind: 'MINE' }).expect(409);
    const changed = await request(app).post(url).set(support.h).send({ key, kind: 'MINE', reviewedMark }).expect(200);
    expect((await marksOf(sales)).mine[key].me).toBe(false);
    expect(await platformPrisma.opsQueueMark.count({ where: { key, kind: 'MINE' } })).toBe(1);
    await request(app).delete(url).set(support.h).send({ key, kind: 'MINE' }).expect(409);
    await request(app).delete(url).set(support.h).send({ key, kind: 'MINE', reviewedMark: changed.body.marks.mine[key].markId }).expect(200);
    expect((await marksOf(sales)).mine[key]).toBeUndefined();

    /* Not today: only the person who said it, and only until the next morning in India. */
    await request(app).post(url).set(sales.h).send({ key, kind: 'LATER' }).expect(200);
    expect((await marksOf(sales)).later).toContain(key);
    expect((await marksOf(support)).later).not.toContain(key);
    const row = await platformPrisma.opsQueueMark.findFirstOrThrow({ where: { key, kind: 'LATER' } });
    expect(row.until!.getTime()).toBeGreaterThan(Date.now());
    expect(row.until!.getTime()).toBeLessThanOrEqual(Date.now() + 86_400_000);
    /* Tomorrow it is back by itself; today it can be brought back by hand. */
    await platformPrisma.opsQueueMark.update({ where: { id: row.id }, data: { until: new Date(Date.now() - 1000) } });
    expect((await marksOf(sales)).later).not.toContain(key);
    await request(app).post(url).set(sales.h).send({ key, kind: 'LATER' }).expect(200);
    await request(app).delete(url).set(sales.h).send({ key, kind: 'LATER' }).expect(200);
    expect((await marksOf(sales)).later).not.toContain(key);
  }, 90_000);
});

describe('audit words', () => {
  it('shows only the reason as the why, and the rest as plain words', () => {
    const detail = { to: 'workspace.dev@clor.test', auto: false, kind: 'REMINDER', step: 'manual', number: 'CLOR/26-27/0042', invoiceId: 'inv_1', reason: 'Chased the unpaid invoice' };
    expect(auditSummary(detail)).toBe('Chased the unpaid invoice');
    expect(auditSummary({ note: 'Asked by phone' })).toBe('Asked by phone');
    expect(auditSummary({ to: 'a@b.in' })).toBe('');

    const words = auditDetails(detail);
    expect(words).toContain('To workspace.dev@clor.test');
    expect(words).toContain('Kind reminder');
    expect(words).toContain('Step manual');
    expect(words).not.toMatch(/invoiceId|auto:|kind:|reason:/);
    expect(auditDetails(null)).toBe('');
    expect(auditDetails({ scope: 'page', page: 0, rows: 50 }, 'SUBSCRIPTION_LIST_EXPORTED')).toBe('Page 1 only · Rows 50');
    expect(auditDetails({ scope: 'all', rows: 51 }, 'SUBSCRIPTION_LIST_EXPORTED')).toBe('All matching rows · Rows 51');
    expect(auditDetails({ page: 1 })).toBe('Page 1');
  });
});
