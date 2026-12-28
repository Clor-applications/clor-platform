import { afterAll, afterEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createHmac } from 'node:crypto';

/**
 * Paying CLOR's invoices online, renewal invoices, and two-person approval of
 * big discounts:
 *  - an issued invoice is paid on the active gateway's page; the signed
 *    webhook, or the check when the customer comes back, marks it paid once
 *    and moves the subscription on;
 *  - the renewal job issues the next period's invoice once, at the list price
 *    after the offer ends, and emails the owner;
 *  - a deal over the discount limit waits until someone other than the person
 *    who asked approves it.
 */
const { buildApp } = await import('../app.js');
const { platformPrisma } = await import('../utils/platformPrisma.js');
const { __setGateway } = await import('../billing/gateway.js');
const { RazorpayGateway } = await import('../billing/razorpay.js');
const { createDraft, issueInvoice } = await import('../billing/invoices.js');
const { runRenewals } = await import('../billing/renewals.js');
const { returnUrlFor } = await import('../billing/payLinks.js');
const { paidUntil } = await import('../billing/events.js');
const { opsKit, lastAudit, at } = await import('./opsTestKit.js');

const app = buildApp().listen(0, '127.0.0.1');
afterAll(async () => {
  await new Promise((done) => app.close(done));
});
afterEach(() => __setGateway(null));
const { company, staff } = opsKit(app);
const tag = () => Math.random().toString(36).slice(2, 7).toUpperCase();
const SECRET = 'whsec_rzp_test';

/** Razorpay on recorded answers: links are made and read back from `links`. */
function fakeRazorpay(cancel: 'confirmed' | 'failed' | 'unchanged' = 'confirmed') {
  const calls: Array<{ method: string; url: string; body: any }> = [];
  const links = new Map<string, { status: string; amount_paid: number; currency?: string; payments: any[] }>();
  let n = 0;
  const gateway = new RazorpayGateway({ mode: 'TEST', keyId: 'rzp_test_AbCdEf123456', keySecret: 'secretSecret123', webhookSecret: SECRET }, async (url, init) => {
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ method: init.method, url, body });
    if (init.method === 'POST' && url.endsWith('/payment_links')) {
      const id = `plink_${++n}${tag()}`;
      links.set(id, { status: 'created', currency: 'INR', amount_paid: 0, payments: [] });
      return { status: 200, text: async () => JSON.stringify({ id, short_url: `https://rzp.io/i/${id}`, status: 'created' }) };
    }
    const cancelling = /payment_links\/([^/?]+)\/cancel$/.exec(url);
    if (init.method === 'POST' && cancelling && links.has(cancelling[1])) {
      if (cancel === 'confirmed') links.get(cancelling[1])!.status = 'cancelled';
      return { status: cancel === 'failed' ? 503 : 200, text: async () => '{}' };
    }
    const m = /payment_links\/([^/?]+)$/.exec(url);
    if (init.method === 'GET' && m && links.has(m[1])) return { status: 200, text: async () => JSON.stringify({ id: m[1], ...links.get(m[1]) }) };
    return { status: 404, text: async () => '{}' };
  });
  return { gateway, calls, links };
}

/** An account with a monthly subscription at ₹1,000 and one issued invoice for it. */
async function customerWithInvoice(total = 100000) {
  const cust = await company('payonline');
  await setSub(cust.accountId, { status: 'active', billingInterval: 'month', currentPeriodEnd: new Date(Date.now() + 5 * 86_400_000), planName: 'Test plan', periodAmount: total, listAmount: total });
  const d = await createDraft({ accountId: cust.accountId, lines: [{ description: 'CLOR Test plan, monthly', quantity: 1, unitAmount: total }], months: 1 }, null);
  const inv = await issueInvoice(d.id, null);
  return { cust, inv };
}

/** Signup gives every account a trial subscription; a test changes it. */
const setSub = (accountId: string, data: Record<string, unknown>) => platformPrisma.subscription.update({ where: { accountId }, data });

const signed = (body: unknown) => {
  const raw = JSON.stringify(body);
  return { raw, sig: createHmac('sha256', SECRET).update(raw).digest('hex') };
};
const paidWebhook = (linkId: string, invoiceId: string, amount: number, paymentId = `pay_${tag()}`) => ({
  event: 'payment_link.paid',
  payload: {
    payment_link: { entity: { id: linkId, status: 'paid', currency: 'INR', amount_paid: amount, notes: { invoiceId } } },
    payment: { entity: { id: paymentId, amount, notes: {} } },
  },
  created_at: Math.floor(Date.now() / 1000),
});

describe('paying an invoice online', () => {
  it('makes one link for the total, marks the invoice paid from the webhook once, and moves the subscription on', async () => {
    const { cust, inv } = await customerWithInvoice();
    const before = (await platformPrisma.subscription.findUnique({ where: { accountId: cust.accountId } }))!.currentPeriodEnd!;

    /* With manual payments only, nothing is offered online. */
    expect((await request(app).get('/api/billing/invoices').set(at(cust)).expect(200)).body.payOnline).toBe(false);
    expect((await request(app).post(`/api/billing/invoices/${inv.id}/pay`).set(at(cust)).send({}).expect(409)).body.error).toMatch(/not open yet/);

    const rzp = fakeRazorpay();
    __setGateway(rzp.gateway);
    expect((await request(app).get(`/api/billing/invoices/${inv.id}`).set(at(cust)).expect(200)).body.payOnline).toBe(true);
    const first = (await request(app).post(`/api/billing/invoices/${inv.id}/pay`).set(at(cust)).send({ returnTo: 'https://evil.example.com/steal' }).expect(200)).body;
    expect(first).toMatchObject({ gateway: 'razorpay', reused: false });
    const made = rzp.calls.find((c) => c.method === 'POST')!;
    expect(made.body).toMatchObject({ amount: inv.total, currency: 'INR', accept_partial: false, notes: { accountId: cust.accountId, invoiceId: inv.id } });
    expect(made.body.callback_url).not.toMatch(/evil/);
    /* Pressing it again uses the same page. */
    expect((await request(app).post(`/api/billing/invoices/${inv.id}/pay`).set(at(cust)).send({}).expect(200)).body).toMatchObject({ url: first.url, reused: true });
    expect(rzp.calls.filter((c) => c.method === 'POST')).toHaveLength(1);

    /* Another account cannot reach it. */
    const other = await company('payonline');
    await request(app).post(`/api/billing/invoices/${inv.id}/pay`).set(at(other)).send({}).expect(404);

    const linkId = (await platformPrisma.billingInvoice.findUnique({ where: { id: inv.id } }))!.payLinkId!;
    const { raw, sig } = signed(paidWebhook(linkId, inv.id, inv.total, 'pay_TEST123'));
    await request(app).post('/api/billing/webhook/razorpay').set('content-type', 'application/json').set('x-razorpay-signature', sig).set('x-razorpay-event-id', `evt_${tag()}`).send(raw).expect(200);
    const paid = await platformPrisma.billingInvoice.findUnique({ where: { id: inv.id } });
    expect(paid).toMatchObject({ status: 'PAID', paidAmount: inv.total, paymentReference: 'pay_TEST123' });
    const sub = await platformPrisma.subscription.findUnique({ where: { accountId: cust.accountId } });
    expect(sub?.status).toBe('active');
    expect(sub!.currentPeriodEnd!.getTime()).toBeGreaterThan(before.getTime() + 27 * 86_400_000);

    /* The same payment again (a resend under a new event id) changes nothing. */
    const again = await request(app).post('/api/billing/webhook/razorpay').set('content-type', 'application/json').set('x-razorpay-signature', sig).set('x-razorpay-event-id', `evt_${tag()}`).send(raw).expect(200);
    expect(again.body.duplicate).toBe(true);
    expect((await platformPrisma.subscription.findUnique({ where: { accountId: cust.accountId } }))!.currentPeriodEnd!.getTime()).toBe(sub!.currentPeriodEnd!.getTime());
    await request(app).post(`/api/billing/invoices/${inv.id}/pay`).set(at(cust)).send({}).expect(409);
  }, 120_000);

  it('keeps one receipt and clears the follow-up after a replay and a late failed attempt', async () => {
    const { collectFindings, syncAlerts } = await import('../services/ops/alerts.js');
    const { cust, inv } = await customerWithInvoice();
    __setGateway(fakeRazorpay().gateway);
    const path = '/api/billing/invoices/' + inv.id;
    await request(app).post(path + '/pay').set(at(cust)).send({}).expect(200);
    const { payLinkId } = await platformPrisma.billingInvoice.findUniqueOrThrow({ where: { id: inv.id } });
    const post = (data: unknown) => {
      const { raw, sig } = signed(data);
      return request(app).post('/api/billing/webhook/razorpay').set('content-type', 'application/json')
        .set('x-razorpay-signature', sig).set('x-razorpay-event-id', 'evt_' + tag()).send(raw).expect(200);
    };
    const failed = (id: string) => ({ event: 'payment.failed', created_at: Math.floor(Date.now() / 1000) - 120,
      payload: { payment: { entity: { id, amount: inv.total, notes: { accountId: cust.accountId, invoiceId: inv.id } } } } });
    const key = 'payment-failed:' + cust.accountId;
    await post(failed('pay_' + tag()));
    const initial = await collectFindings();
    expect(initial.find(f => f.key === key)?.link).toEqual({ page: 'payments', params: { status: 'failed-attempts', account: cust.accountId } });
    await syncAlerts(initial);
    const paid = paidWebhook(payLinkId!, inv.id, inv.total);
    await post(paid);
    const period = () => platformPrisma.subscription.findUniqueOrThrow({ where: { accountId: cust.accountId } });
    const end = (await period()).currentPeriodEnd;
    expect((await post(paid)).body.duplicate).toBe(true);
    const late = 'pay_' + tag();
    await post(failed(late));
    const after = await collectFindings();
    expect(after.some(f => f.key === key)).toBe(false);
    await syncAlerts(after);
    expect(await platformPrisma.opsAlert.count({ where: { key, resolvedAt: null } })).toBe(0);
    expect(await period()).toMatchObject({ status: 'active', currentPeriodEnd: end });
    const receipt = 'RCPT-' + inv.number;
    expect((await request(app).get(path).set(at(cust)).expect(200)).body).toMatchObject({
      receipt, status: 'PAID', paidAmount: inv.total, checkingPayment: false,
    });
    const viewer = await staff('READ_ONLY');
    const log = (await request(app).get('/api/ops/payments/events').set(viewer.h).expect(200)).body.events
      .filter((row: any) => row.accountId === cust.accountId);
    const history = (await request(app).get('/api/ops/accounts/' + cust.accountId + '/payments').set(viewer.h).expect(200)).body.payments;
    expect(history.filter((p: any) => p.applied).map((p: any) => p.result)).toEqual(['Invoice paid']);
    expect(history.filter((p: any) => !p.applied).map((p: any) => p.result)).toEqual(['Attempt only', 'Attempt only']);
    const timeline = (await request(app).get('/api/ops/accounts/' + cust.accountId + '/activity').set(viewer.h).expect(200)).body.lines;
    expect(timeline.filter((line: any) => line.kind === 'money' && line.tone === 'good')).toEqual([
      expect.objectContaining({ what: 'Invoice ' + inv.number + ' paid', amount: inv.total }),
    ]);
    const reference = timeline.find((line: any) => line.what === 'Payment reference for ' + inv.number);
    expect(reference).toMatchObject({ detail: paid.payload.payment.entity.id, link: { page: 'invoices', id: inv.id } });
    expect(reference.amount).toBeUndefined();
    expect(reference.tone).toBeUndefined();
    const failedLines = timeline.filter((line: any) => line.what === 'Online payment attempt failed');
    expect(failedLines).toHaveLength(2);
    expect(failedLines.every((line: any) => !line.tone && line.link.params.account === cust.accountId)).toBe(true);
    expect(timeline.some((line: any) => line.what === 'Payment received')).toBe(false);
    const scoped = (accountId: string) => request(app).get('/api/ops/payments/events').query({ status: 'failed-attempts', accountId }).set(viewer.h);
    const attempts = (await scoped(cust.accountId).expect(200)).body.events;
    expect((await scoped('another-account').expect(200)).body.events).toEqual([]);
    await scoped('bad account').expect(400);
    expect(attempts.map((row: any) => row.type)).toEqual(['payment.failed', 'payment.failed']);
    expect(log.filter((row: any) => row.invoice?.receipt === receipt)).toHaveLength(1);
    expect(log.find((row: any) => row.reference === late)).toMatchObject({
      invoice: { id: inv.id, status: 'PAID', receipt: null }, status: 'RECORDED', canRetry: false,
    });
    expect(await platformPrisma.emailOutbox.count({ where: { relatedId: inv.id, templateKey: 'billing.payment_failed' } })).toBe(0);
    await request(app).post(path + '/pay').set(at(cust)).send({}).expect(409);
  }, 120_000);

  it('holds an incomplete payment, stops collection and requires another billing operator to publish one receipt', async () => {
    const rzp = fakeRazorpay();
    __setGateway(rzp.gateway);
    const { cust, inv } = await customerWithInvoice();
    const path = '/api/billing/invoices/' + inv.id;
    const ownerBalance = async () => (await request(app).get('/api/account/overview').set(at(cust)).expect(200)).body.renewal.invoices;
    await request(app).post(path + '/pay').set(at(cust)).send({}).expect(200);
    expect(await ownerBalance()).toMatchObject({ unpaid: 1, due: inv.total, paymentStarted: 1 });
    const link = (await platformPrisma.billingInvoice.findUniqueOrThrow({ where: { id: inv.id } })).payLinkId!;
    const ref = 'pay_' + tag();
    const missing = paidWebhook(link, inv.id, inv.total, ref);
    Reflect.deleteProperty(missing.payload.payment_link.entity, 'amount_paid');
    Reflect.deleteProperty(missing.payload.payment.entity, 'amount');
    const { raw, sig } = signed(missing);
    const notify = () => request(app).post('/api/billing/webhook/razorpay').set('content-type', 'application/json').set('x-razorpay-signature', sig).send(raw).expect(200);
    await notify();
    expect((await notify()).body.duplicate).toBe(true);
    const held = (await request(app).get(path).set(at(cust)).expect(200)).body;
    expect(held).toMatchObject({ status: 'ISSUED', checkingPayment: true, receipt: null, payOnline: false, payTo: null });
    expect(held).not.toHaveProperty('paymentReviewId');
    await request(app).post(path + '/pay').set(at(cust)).send({}).expect(409);
    const { sendInvoiceEmail } = await import('../billing/invoiceEmail.js');
    const { markInvoicePaid, voidInvoice } = await import('../billing/invoices.js');
    await expect(sendInvoiceEmail(inv.id, { kind: 'REMINDER' })).rejects.toThrow(/review/);
    await expect(markInvoicePaid(inv.id, { paidOn: new Date(), reference: 'UTR' }, 'staff')).rejects.toThrow(/review/);
    await expect(voidInvoice(inv.id, 'Wrong', 'staff')).rejects.toThrow(/review/);
    const first = await staff('BILLING');
    const other = await staff('BILLING');
    const reader = await staff('READ_ONLY');
    const queue = async (op: typeof first) => (await request(app).get('/api/ops/payments/events?status=REVIEW').set(op.h).expect(200)).body.events.find((r: any) => r.reference === ref);
    const staffBalance = async (status = '') => (await request(app).get('/api/ops/invoices').query({ accountId: cust.accountId, status }).set(reader.h).expect(200)).body;
    const health = async () => (await request(app).get('/api/ops/accounts/' + cust.accountId).set(reader.h).expect(200)).body.health.reasons[0];
    expect(await ownerBalance()).toEqual({ unpaid: 0, overdue: 0, due: 0, underReview: 1 });
    const heldList = await staffBalance('REVIEW');
    expect(heldList.invoices.map((row: any) => row.id)).toEqual([inv.id]);
    expect(heldList.balance).toEqual({ count: 0, amount: 0, overdue: 0, underReview: 1, paymentStarted: 0 });
    expect((await staffBalance('UNPAID')).invoices).toHaveLength(0);
    expect(await health()).toMatchObject({ key: 'payment', level: 'watch', action: expect.stringContaining('Do not request payment') });
    const item = await queue(first);
    expect(item).toMatchObject({ invoice: { number: inv.number, held: true, receipt: null }, review: { canMatch: true, mine: false } });
    const act = (op: typeof first, action: string, version: number, more = {}) => request(app)
      .post('/api/ops/payments/events/' + item.id + '/review').set(op.h).send({ version, action, note: 'Checked payment in the provider dashboard', ...more });
    await act(reader, 'TAKE', 0).expect(403);
    await act(first, 'TAKE', 0).expect(200);
    await act(other, 'TAKE', 0).expect(409);
    await act(first, 'MATCH', 1, { reference: ref, amount: inv.total - 1, currency: 'INR' }).expect(409);
    await act(first, 'MATCH', 1, { reference: ref, amount: inv.total, currency: 'INR' }).expect(200);
    expect((await queue(reader)).review.note).toBeUndefined();
    await act(first, 'APPROVE', 2).expect(403);
    const approvals = await Promise.all([act(other, 'APPROVE', 2), act(other, 'APPROVE', 2)]);
    expect(approvals.map(r => r.status).sort()).toEqual([200,409]);
    expect((await notify()).body.duplicate).toBe(true);
    const settled = (await request(app).get(path).set(at(cust)).expect(200)).body;
    expect(settled).toMatchObject({ status: 'PAID', checkingPayment: false, receipt: 'RCPT-' + inv.number, paymentReference: ref });
    expect(await platformPrisma.paymentEvent.count({ where: { matchedInvoiceId: inv.id } })).toBe(1);
    expect(await queue(other)).toBeUndefined();
    expect(await ownerBalance()).toEqual({ unpaid: 0, overdue: 0, due: 0 });
    expect((await staffBalance('REVIEW')).balance).toMatchObject({ count: 0, underReview: 0, paymentStarted: 0 });
    expect((await health()).level).toBe('good');
  }, 120000);

  it('recovers an interrupted payment without a second collection and only releases an unsafe match after independent review', async () => {
    const { captureInvoicePayment, reviewPayment } = await import('../billing/paymentReview.js');
    const { retryEvent, retryable, applyGatewayEvent } = await import('../billing/events.js');
    const { linkPaidEvent } = await import('../billing/payLinks.js');
    const { cust, inv } = await customerWithInvoice();
    const invoice = await platformPrisma.billingInvoice.update({ where: { id: inv.id }, data: {
      payLinkId: 'plink_' + tag(), payLinkGateway: 'razorpay', payLinkAmount: inv.total,
    } });
    const ev = linkPaidEvent('razorpay', invoice, { paymentId: 'pay_' + tag(), currency: 'INR', amountPaid: inv.total - 1 });
    const { id } = await captureInvoicePayment(ev, {
      eventId: ev.eventId, gateway: ev.gateway, type: ev.type, payload: '{}',
      normalized: JSON.parse(JSON.stringify(ev)), amount: ev.amount, reference: ev.reference,
    });
    const held = () => platformPrisma.billingInvoice.findUniqueOrThrow({ where: { id: inv.id } });
    expect(await held()).toMatchObject({ status: 'ISSUED', paymentReviewId: id });
    expect((await applyGatewayEvent(ev)).duplicate).toBe(true);
    await expect(retryEvent(id)).rejects.toThrow(/nothing to apply/);
    const stale = await platformPrisma.paymentEvent.update({ where: { id }, data: { receivedAt: new Date(Date.now() - 121000) } });
    expect(retryable(stale)).toBe(true);
    expect((await retryEvent(id)).status).toBe('REVIEW');
    await reviewPayment(id, 'one', { version: 0, action: 'TAKE' });
    await expect(reviewPayment(id, 'one', { version: 1, action: 'MATCH', amount: inv.total, currency: 'INR', reference: ev.reference!, note: 'Wrong amount' })).rejects.toThrow(/exact/);
    await reviewPayment(id, 'one', { version: 1, action: 'RELEASE', note: 'Provider confirmed refund' });
    expect((await held()).paymentReviewId).toBe(id);
    await reviewPayment(id, 'two', { version: 2, action: 'APPROVE', note: 'Refund independently confirmed' });
    expect(await held()).toMatchObject({ status: 'ISSUED', paymentReviewId: null, payLinkId: null, paymentEventId: null });
    expect((await applyGatewayEvent(ev)).duplicate).toBe(true);
    const view = (await request(app).get('/api/billing/invoices/' + inv.id).set(at(cust)).expect(200)).body;
    expect(view).toMatchObject({ checkingPayment: false, receipt: null });
  });

  it('keeps one receipt after a late failure and queues currency, identity and reference conflicts', async () => {
    const { applyGatewayEvent } = await import('../billing/events.js');
    const { normalizeRazorpay } = await import('../billing/razorpay.js');
    const ref = 'pay_' + tag();
    const create = async () => {
      const { cust, inv } = await customerWithInvoice();
      const link = 'plink_' + tag();
      await platformPrisma.billingInvoice.update({ where: { id: inv.id }, data: { payLinkId: link, payLinkGateway: 'razorpay', payLinkAmount: inv.total } });
      const event = normalizeRazorpay(paidWebhook(link, inv.id, inv.total, ref));
      return { cust, inv, event };
    };
    const a = await create(), b = await create();
    const results = await Promise.all([applyGatewayEvent(a.event), applyGatewayEvent(b.event)]);
    expect(results.map(r => r.status).sort()).toEqual(['APPLIED','REVIEW']);
    const { cust, inv, event } = results[0].status === 'APPLIED' ? a : b;
    expect((await applyGatewayEvent(event)).duplicate).toBe(true);
    const failed = normalizeRazorpay({ event: 'subscription.pending', created_at: Math.floor(Date.now() / 1000) - 30,
      payload: { subscription: { entity: { id: 'sub_' + tag(), status: 'pending', notes: { accountId: cust.accountId } } } } });
    expect((await applyGatewayEvent(failed)).detail).toMatch(/newer event/);
    expect((await platformPrisma.subscription.findUniqueOrThrow({ where: { accountId: cust.accountId } })).status).toBe('active');
    const receipt = await request(app).get('/api/billing/invoices/' + inv.id).set(at(cust)).expect(200);
    expect(receipt.body.receipt).toBe('RCPT-' + inv.number);
    for (const mismatch of ['account', 'currency', 'amount']) {
      const c = await create();
      c.event.reference = 'pay_' + tag();
      if (mismatch === 'currency') c.event.invoice!.currency = 'USD';
      if (mismatch === 'account') c.event.accountId = cust.accountId;
      if (mismatch === 'amount') c.event.invoice!.amountPaid = c.inv.total + 1;
      const result = await applyGatewayEvent(c.event);
      expect(result.status).toBe('REVIEW');
      expect(await platformPrisma.billingInvoice.findUniqueOrThrow({ where: { id: c.inv.id } })).toMatchObject({ status: 'ISSUED', paymentReviewId: result.id });
    }
  }, 120000);

  it('marks it paid when the customer comes back before the webhook, and refuses a short payment', async () => {
    const rzp = fakeRazorpay();
    __setGateway(rzp.gateway);
    const { cust, inv } = await customerWithInvoice(50000);
    await request(app).post(`/api/billing/invoices/${inv.id}/pay`).set(at(cust)).send({ returnTo: 'http://localhost:5173/?x=1' }).expect(200);
    const linkId = (await platformPrisma.billingInvoice.findUnique({ where: { id: inv.id } }))!.payLinkId!;
    expect((await request(app).post(`/api/billing/invoices/${inv.id}/pay/check`).set(at(cust)).send({}).expect(200)).body).toMatchObject({ paid: false, status: 'ISSUED' });
    rzp.links.set(linkId, { status: 'paid', currency: 'INR', amount_paid: inv.total, payments: [{ payment_id: 'pay_BACK1', status: 'captured' }] });
    expect((await request(app).post(`/api/billing/invoices/${inv.id}/pay/check`).set(at(cust)).send({}).expect(200)).body).toMatchObject({ paid: true, status: 'PAID' });
    expect((await platformPrisma.billingInvoice.findUnique({ where: { id: inv.id } }))?.paymentReference).toBe('pay_BACK1');
    /* The webhook arriving later is the same event, kept once. */
    const { raw, sig } = signed(paidWebhook(linkId, inv.id, inv.total));
    expect((await request(app).post('/api/billing/webhook/razorpay').set('content-type', 'application/json').set('x-razorpay-signature', sig).send(raw).expect(200)).body.duplicate).toBe(true);

    const short = await customerWithInvoice(80000);
    await request(app).post(`/api/billing/invoices/${short.inv.id}/pay`).set(at(short.cust)).send({}).expect(200);
    const shortLink = (await platformPrisma.billingInvoice.findUnique({ where: { id: short.inv.id } }))!.payLinkId!;
    const s = signed(paidWebhook(shortLink, short.inv.id, 1000));
    await request(app).post('/api/billing/webhook/razorpay').set('content-type', 'application/json').set('x-razorpay-signature', s.sig).send(s.raw).expect(200);
    expect((await platformPrisma.billingInvoice.findUnique({ where: { id: short.inv.id } }))?.status).toBe('ISSUED');
    const ev = await platformPrisma.paymentEvent.findFirst({ where: { eventId: `payment_link.paid:${shortLink}` } });
    expect(ev?.detail).toMatch(/less than invoice/);
  }, 120_000);

  it('sends the customer back only to CLOR’s own pages', () => {
    expect(returnUrlFor('https://app.clor.in/#/billing?paid=1')).toBe('https://app.clor.in/#/billing?paid=1');
    expect(returnUrlFor('https://people.clor.in/x')).toBe('https://people.clor.in/x');
    expect(returnUrlFor('https://clor.in.evil.com/')).not.toMatch(/evil/);
    expect(returnUrlFor('https://someone.clor.in/')).not.toMatch(/someone/);
    expect(returnUrlFor('javascript:alert(1)')).not.toMatch(/javascript/);
  });
});

describe('renewal invoices', () => {
  it('checks again at issue time if renewal stopped after an automatic draft was prepared', async () => {
    const c = await company('stopdraft');
    const { istDate } = await import('../utils/istDate.js');
    const end = new Date(Date.now() + 2 * 86_400_000);
    await setSub(c.accountId, { status: 'active', billingInterval: 'month', currentPeriodEnd: end, periodAmount: 50000 });
    const draft = await createDraft({ accountId: c.accountId, lines: [{ description: 'Monthly plan', quantity: 1, unitAmount: 50000 }], months: 1 }, null,
      { source: 'RENEWAL', renewalFor: istDate(end) });
    await setSub(c.accountId, { cancelAtPeriodEnd: true });
    await expect(issueInvoice(draft.id, null)).rejects.toMatchObject({ status: 409, code: 'RENEWAL_CHANGED' });
    await setSub(c.accountId, { cancelAtPeriodEnd: false, currentPeriodEnd: new Date(+end + 30 * 86_400_000) });
    await expect(issueInvoice(draft.id, null)).rejects.toMatchObject({ status: 409, code: 'RENEWAL_CHANGED' });
    expect(await platformPrisma.billingInvoice.findUnique({ where: { id: draft.id } })).toMatchObject({ status: 'DRAFT', number: null });
  });

  it('issues the next period once, at the list price after the offer ends, and emails the owner', async () => {
    const cust = await company('renew');
    const ends = new Date(Date.now() + 3 * 86_400_000);
    await setSub(cust.accountId, { status: 'active', billingInterval: 'month', currentPeriodEnd: ends, planName: 'Growth', planUnit: 'USER', quantity: 10, listAmount: 200000, periodAmount: 150000, offerCode: 'LAUNCH25', offerEndsAt: ends });
    const r = await runRenewals(new Date(), [cust.accountId]);
    expect(r).toMatchObject({ issued: 1, failed: [] });
    const invs = await platformPrisma.billingInvoice.findMany({ where: { accountId: cust.accountId } });
    expect(invs).toHaveLength(1);
    expect(invs[0]).toMatchObject({ status: 'ISSUED', source: 'RENEWAL', subtotal: 200000, months: 1 });
    expect(invs[0].number).toBeTruthy();
    expect((invs[0].lines as any[])[0].description).toBe('CLOR Growth, 10 users, monthly');
    expect(await platformPrisma.emailOutbox.count({ where: { toEmail: cust.email, templateKey: 'billing.renewal_invoice' } })).toBe(1);
    expect((await platformPrisma.operatorAuditEvent.findFirst({ where: { targetAccountId: cust.accountId, action: 'INVOICE_RENEWAL_ISSUED' } }))?.operatorUserId).toBe('system');

    /* A second run, or a second server, changes nothing. */
    expect(await runRenewals(new Date(), [cust.accountId])).toMatchObject({ issued: 0, skipped: 1 });
    expect(await platformPrisma.billingInvoice.count({ where: { accountId: cust.accountId } })).toBe(1);

    /* Cancelling at the period end, or a period far off, gets none. */
    const later = await company('renew');
    await setSub(later.accountId, { status: 'active', billingInterval: 'year', currentPeriodEnd: new Date(Date.now() + 40 * 86_400_000), planName: 'Growth', listAmount: 100000, periodAmount: 100000 });
    const leaving = await company('renew');
    await setSub(leaving.accountId, { status: 'active', billingInterval: 'month', cancelAtPeriodEnd: true, currentPeriodEnd: ends, planName: 'Growth', listAmount: 100000, periodAmount: 100000 });
    expect(await runRenewals(new Date(), [later.accountId, leaving.accountId])).toMatchObject({ issued: 0 });
  }, 120_000);

  it('lists what is coming up for staff, and issues the due ones on request', async () => {
    const fin = await staff('BILLING');
    const reader = await staff('READ_ONLY');
    const cust = await company('renew');
    await setSub(cust.accountId, { status: 'active', billingInterval: 'month', currentPeriodEnd: new Date(Date.now() + 2 * 86_400_000), planName: 'Starter', listAmount: 50000, periodAmount: 50000 });
    const list = (await request(app).get('/api/ops/invoicing/renewals').set(reader.h).expect(200)).body;
    expect(list.upcoming.find((u: any) => u.accountId === cust.accountId)).toMatchObject({ planName: 'Starter', dueNow: true, invoice: null });
    await request(app).post('/api/ops/invoicing/renewals/run').set(reader.h).send({}).expect(403);
  }, 120_000);
});

describe('two-person approval of big discounts', () => {
  it('waits for someone else to approve a deal over the limit, then sets it in their name', async () => {
    const asker = await staff('BILLING');
    const approver = await staff('BILLING');
    const support = await staff('SUPPORT');
    const owner = await staff('SUPER_ADMIN');
    const cust = await company('approve');
    const plan = (await request(app).post('/api/ops/custom-plans').set(asker.h).send({ accountId: cust.accountId, name: 'Big deal plan', apps: ['accounting'], unit: 'USER', includedUnits: 5, monthlyPrice: 100000, monthlyExtra: 10000, yearlyPrice: null, yearlyExtra: 0, gstApplies: false }).expect(201)).body.plan;
    const code = `HALF${tag()}`;
    await request(app).post('/api/ops/offers').set(asker.h).send({ code, name: 'Forty off', kind: 'PERCENT', value: 40 }).expect(201);
    const ask = { source: 'custom', ref: plan.id, period: 'MONTHLY', quantity: 5, offerCode: code };

    expect((await request(app).post(`/api/ops/accounts/${cust.accountId}/deal/quote`).set(asker.h).send(ask).expect(200)).body).toMatchObject({ needsApproval: true, limit: 20 });
    const asked = await request(app).post(`/api/ops/accounts/${cust.accountId}/deal`).set(asker.h).send({ ...ask, reason: 'Matching a rival quote' }).expect(202);
    expect(asked.body).toMatchObject({ needsApproval: true, approval: { status: 'PENDING' } });
    const id = asked.body.approval.id;
    expect((await platformPrisma.subscription.findUnique({ where: { accountId: cust.accountId } }))?.planName ?? null).toBeNull();
    expect((await lastAudit(asker.userId, 'APPROVAL_ASKED'))?.detail).toMatchObject({ approvalId: id, discount: '40%' });
    const notice = await platformPrisma.emailOutbox.findMany({ where: { toEmail: approver.email, templateKey: 'ops.approval_asked', relatedId: id }, select: { bodyText: true } });
    expect(notice).toEqual([{ bodyText: expect.stringContaining('/#/approvals/' + id) }]);
    expect(await platformPrisma.emailOutbox.count({ where: { toEmail: asker.email, templateKey: 'ops.approval_asked', relatedId: id } })).toBe(0);

    const mine = (await request(app).get('/api/ops/approvals').set(asker.h).expect(200)).body.approvals.find((a: any) => a.id === id);
    expect(mine).toMatchObject({ mine: true, canDecide: false, canWithdraw: true, discountPercent: 40 });
    expect((await request(app).post(`/api/ops/approvals/${id}/approve`).set(asker.h).send({}).expect(403)).body.code).toBe('SAME_PERSON');
    expect((await request(app).post(`/api/ops/approvals/${id}/approve`).set(support.h).send({}).expect(403)).body.code).toBe('OPERATOR_ROLE');
    expect((await request(app).get('/api/ops/approvals').set(approver.h).expect(200)).body.approvals.find((a: any) => a.id === id)).toMatchObject({ canDecide: true, canWithdraw: false });

    const ok = await request(app).post(`/api/ops/approvals/${id}/approve`).set(approver.h).send({ note: 'Fine for a year' }).expect(200);
    expect(ok.body.status).toBe('APPROVED');
    expect(await platformPrisma.subscription.findUnique({ where: { accountId: cust.accountId } })).toMatchObject({ planName: 'Big deal plan', listAmount: 100000, periodAmount: 60000, offerCode: code });
    expect((await lastAudit(approver.userId, 'SUBSCRIPTION_DEAL_SET'))?.detail).toMatchObject({ approvedAfterRequest: id, reason: 'Matching a rival quote' });
    expect((await lastAudit(approver.userId, 'APPROVAL_GRANTED'))?.detail).toMatchObject({ approvalId: id, note: 'Fine for a year' });
    await request(app).post(`/api/ops/approvals/${id}/approve`).set(owner.h).send({}).expect(409);

    /* Turned down needs a reason; withdrawn by the person who asked; expired cannot be approved. */
    /* Holding the offer is no way round the limit: more users at 40% off is asked again. */
    const held = (await request(app).post(`/api/ops/accounts/${cust.accountId}/deal`).set(asker.h).send({ ...ask, quantity: 6, reason: 'One more user' }).expect(202)).body.approval.id;
    /* One waiting request per customer. */
    expect((await request(app).post(`/api/ops/accounts/${cust.accountId}/deal`).set(asker.h).send({ ...ask, quantity: 7, reason: 'Two more users' }).expect(409)).body.error).toMatch(/already waiting/);
    /* Prices that moved since it was asked are not approved blind. */
    await platformPrisma.opsApproval.update({ where: { id: held }, data: { discountPercent: 30 } });
    expect((await request(app).post(`/api/ops/approvals/${held}/approve`).set(approver.h).send({}).expect(409)).body.code).toBe('PRICE_CHANGED');
    expect((await platformPrisma.subscription.findUnique({ where: { accountId: cust.accountId } }))?.quantity).toBe(5);
    expect((await platformPrisma.opsApproval.findUnique({ where: { id: held } }))?.status).toBe('FAILED');
    const other = await company('approve');
    const planB = (await request(app).post('/api/ops/custom-plans').set(asker.h).send({ accountId: null, name: 'Open big plan', apps: ['accounting'], unit: 'USER', includedUnits: 5, monthlyPrice: 100000, monthlyExtra: 10000, yearlyPrice: null, yearlyExtra: 0, gstApplies: false }).expect(201)).body.plan;
    const askB = { source: 'custom', ref: planB.id, period: 'MONTHLY', quantity: 5, offerCode: code, reason: 'Rival quote again' };
    const r1 = (await request(app).post(`/api/ops/accounts/${other.accountId}/deal`).set(asker.h).send(askB).expect(202)).body.approval.id;
    await request(app).post(`/api/ops/accounts/${other.accountId}/deal`).set(asker.h).send(askB).expect(409);
    await request(app).post(`/api/ops/approvals/${r1}/reject`).set(approver.h).send({}).expect(400);
    await request(app).post(`/api/ops/approvals/${r1}/reject`).set(approver.h).send({ note: 'Too deep for this size' }).expect(200);
    const r2 = (await request(app).post(`/api/ops/accounts/${other.accountId}/deal`).set(asker.h).send(askB).expect(202)).body.approval.id;
    await request(app).post(`/api/ops/approvals/${r2}/withdraw`).set(approver.h).send({}).expect(403);
    await request(app).post(`/api/ops/approvals/${r2}/withdraw`).set(asker.h).send({}).expect(200);
    const r3 = (await request(app).post(`/api/ops/accounts/${other.accountId}/deal`).set(asker.h).send(askB).expect(202)).body.approval.id;
    await platformPrisma.opsApproval.update({ where: { id: r3 }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await request(app).post(`/api/ops/approvals/${r3}/approve`).set(approver.h).send({}).expect(409)).body.error).toMatch(/expired/);
    expect((await platformPrisma.subscription.findUnique({ where: { accountId: other.accountId } }))?.planName ?? null).toBeNull();

    /* Only the owner moves the limit, with a reason. */
    await request(app).put('/api/ops/approvals/settings').set(approver.h).send({ discountPercent: 50, reason: 'Testing' }).expect(403);
    await request(app).put('/api/ops/approvals/settings').set(owner.h).send({ discountPercent: 50 }).expect(400);
    try {
      expect((await request(app).put('/api/ops/approvals/settings').set(owner.h).send({ discountPercent: 50, reason: 'Festival season' }).expect(200)).body.discountPercent).toBe(50);
      expect((await request(app).post(`/api/ops/accounts/${other.accountId}/deal`).set(asker.h).send(askB).expect(200)).body.deal.periodAmount).toBe(60000);
    } finally {
      await request(app).put('/api/ops/approvals/settings').set(owner.h).send({ discountPercent: 20, reason: 'Back to normal' }).expect(200);
    }
  }, 240_000);
});

describe('Cashfree payment links', () => {
  it('requires the right page, a recognised state and a confirmed zero before resuming', async () => {
    const { CashfreeGateway } = await import('../billing/cashfree.js');
    const reply = { link_id: 'page', link_status: 'ACTIVE', link_currency: 'INR', link_amount_paid: '0.00' };
    const cf = new CashfreeGateway({ mode: 'TEST', appId: 'TEST123', secretKey: 'cfsk_test' }, async () => ({
      status: 200, text: async () => JSON.stringify(reply),
    }));
    await expect(cf.paymentLinkStatus('other')).rejects.toThrow(/verified/);
    expect((await cf.paymentLinkStatus('page')).unpaidPage).toBe('open');
    reply.link_status = 'EXPIRED';
    expect((await cf.paymentLinkStatus('page')).unpaidPage).toBe('closed');
    reply.link_status = 'PARTIALLY_PAID';
    expect((await cf.paymentLinkStatus('page')).unpaidPage).toBeUndefined();
    reply.link_status = 'ACTIVE';
    reply.link_amount_paid = '0.01';
    expect((await cf.paymentLinkStatus('page')).unpaidPage).toBeUndefined();
  });

  it('needs the payer’s mobile number, sends the amount in rupees, and reads a paid link event', async () => {
    const { CashfreeGateway, normalizeCashfree } = await import('../billing/cashfree.js');
    const sent: any[] = [];
    const cf = new CashfreeGateway({ mode: 'TEST', appId: 'TEST123', secretKey: 'cfsk_test' }, async (url, init) => {
      sent.push({ url, body: init.body ? JSON.parse(init.body) : null });
      return { status: 200, text: async () => JSON.stringify({ link_id: JSON.parse(init.body!).link_id, link_url: 'https://payments-test.cashfree.com/links/abc' }) };
    });
    const input = { invoiceId: 'inv1', accountId: 'acc1', number: 'CLOR/26-27/0007', amount: 118050, description: 'CLOR invoice CLOR/26-27/0007', customer: { name: 'Meridian', email: 'a@b.in', phone: null }, returnUrl: 'https://app.clor.in/', expiresAt: new Date(Date.now() + 86_400_000) };
    await expect(cf.createPaymentLink(input)).rejects.toThrow(/mobile number/);
    const link = await cf.createPaymentLink({ ...input, customer: { ...input.customer, phone: '+91 98450 12345' } });
    expect(link.url).toMatch(/cashfree/);
    expect(sent[0].url).toBe('https://sandbox.cashfree.com/pg/links');
    expect(sent[0].body).toMatchObject({ link_amount: 1180.5, link_currency: 'INR', link_partial_payments: false, customer_details: { customer_phone: '9845012345' }, link_notes: { invoiceId: 'inv1', accountId: 'acc1' } });

    const ev = normalizeCashfree({ type: 'PAYMENT_LINK_EVENT', data: { link_id: link.id, link_status: 'PAID', link_amount_paid: '1180.50', link_notes: { accountId: 'acc1', invoiceId: 'inv1' }, order: { order_id: 'CF_ORDER_1' } } });
    expect(ev).toMatchObject({ eventId: `PAYMENT_LINK_EVENT:${link.id}:PAID`, accountId: 'acc1', amount: 118050, reference: 'CF_ORDER_1', invoice: { invoiceId: 'inv1', linkId: link.id, amountPaid: 118050 } });
    expect(normalizeCashfree({ type: 'PAYMENT_LINK_EVENT', data: { link_id: 'x', link_status: 'PARTIALLY_PAID' } }).invoice).toBeUndefined();
  });
});

describe('what a payment pays for', () => {
  const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
  const now = d('2026-11-10');
  it('pays to the end of the invoice period, never twice for a period already shown, and keeps month ends', () => {
    /* A deal's first invoice: the subscription already runs to 10 Dec, so paying it adds nothing. */
    expect(paidUntil(d('2026-12-10'), 1, '2026-11-10', now).toISOString()).toBe(d('2026-12-10').toISOString());
    /* A renewal for the next period pays to its end. */
    expect(paidUntil(d('2026-12-10'), 1, '2026-12-10', now).toISOString()).toBe(d('2027-01-10').toISOString());
    /* No period on the invoice: counted from the paid end, month ends clamped. */
    expect(paidUntil(d('2027-01-31'), 1, null, now).toISOString()).toBe(d('2027-02-28').toISOString());
    /* A period long gone, or a lapsed subscription: counted from today. */
    expect(paidUntil(d('2026-01-01'), 1, '2026-01-01', now).toISOString()).toBe(d('2026-12-10').toISOString());
    expect(paidUntil(null, 12, null, now).toISOString()).toBe(d('2027-11-10').toISOString());
  });

  it('does not start a cancelled subscription again, and says when an invoice is paid twice', async () => {
    const rzp = fakeRazorpay();
    __setGateway(rzp.gateway);
    const { cust, inv } = await customerWithInvoice(40000);
    await request(app).post(`/api/billing/invoices/${inv.id}/pay`).set(at(cust)).send({}).expect(200);
    const linkId = (await platformPrisma.billingInvoice.findUnique({ where: { id: inv.id } }))!.payLinkId!;
    await setSub(cust.accountId, { status: 'cancelled' });
    const { raw, sig } = signed(paidWebhook(linkId, inv.id, inv.total));
    await request(app).post('/api/billing/webhook/razorpay').set('content-type', 'application/json').set('x-razorpay-signature', sig).send(raw).expect(200);
    expect((await platformPrisma.billingInvoice.findUnique({ where: { id: inv.id } }))?.status).toBe('PAID');
    expect((await platformPrisma.subscription.findUnique({ where: { accountId: cust.accountId } }))?.status).toBe('cancelled');
    expect((await platformPrisma.paymentEvent.findFirst({ where: { eventId: `payment_link.paid:${linkId}` } }))?.detail).toMatch(/not started again/);

    /* An unrecognised link cannot establish a second payment or justify a refund. */
    const unknownLink = 'plink_OTHER' + tag();
    const twice = signed(paidWebhook(unknownLink, inv.id, inv.total));
    await request(app).post('/api/billing/webhook/razorpay').set('content-type', 'application/json').set('x-razorpay-signature', twice.sig).send(twice.raw).expect(200);
    const ev = await platformPrisma.paymentEvent.findFirst({ where: { eventId: 'payment_link.paid:' + unknownLink } });
    expect(ev).toMatchObject({ status: 'REVIEW', matchedInvoiceId: null, accountId: null });
    expect(ev?.detail).toMatch(/No single invoice/);
  }, 120_000);

  it.each(['failed', 'unchanged'] as const)('does not replace a page after a %s cancellation', async result => {
    const rzp = fakeRazorpay(result);
    __setGateway(rzp.gateway);
    const { cust, inv } = await customerWithInvoice();
    const path = '/api/billing/invoices/' + inv.id;
    await request(app).post(path + '/pay').set(at(cust)).send({}).expect(200);
    const before = await platformPrisma.billingInvoice.update({ where: { id: inv.id }, data: { payLinkAt: new Date(0) } });
    await request(app).post(path + '/pay').set(at(cust)).send({}).expect(409);
    expect(rzp.links.size).toBe(1);
    expect((await platformPrisma.billingInvoice.findUniqueOrThrow({ where: { id: inv.id } })).payLinkId).toBe(before.payLinkId);
  });

  it('requires account billing access even for a company administrator', async () => {
    const rzp = fakeRazorpay();
    __setGateway(rzp.gateway);
    const { cust, inv } = await customerWithInvoice();
    const accountId_userId = { accountId: cust.accountId, userId: cust.userId };
    await platformPrisma.accountMembership.update({ where: { accountId_userId }, data: { role: 'MEMBER' } });
    const path = '/api/billing/invoices/' + inv.id;
    await request(app).get(path).set(at(cust)).expect(403);
    await request(app).post(path + '/pay/check').set(at(cust)).send({}).expect(403);
    await request(app).post(path + '/pay').set(at(cust)).send({}).expect(403);
    expect(rzp.calls).toHaveLength(0);
  });

  it('checks fresh pages too and stops on unknown, partial, conflicting or missing results', async () => {
    const rzp = fakeRazorpay();
    __setGateway(rzp.gateway);
    const { cust, inv } = await customerWithInvoice();
    const path = '/api/billing/invoices/' + inv.id;
    const pay = () => request(app).post(path + '/pay').set(at(cust)).send({});
    const check = () => request(app).post(path + '/pay/check').set(at(cust)).send({});
    await pay().expect(200);
    const [link, value] = [...rzp.links][0];
    const detail = (await request(app).get(path).set(at(cust)).expect(200)).body;
    expect(detail.paymentStarted).toBe(true);
    expect(detail).not.toHaveProperty('payLinkId');
    expect((await check().expect(200)).body.canResume).toBe(true);
    for (const patch of [{ status: 'unknown' }, { amount_paid: 1 }, { currency: 'USD' }, { payments: [{ status: 'captured' }] }]) {
      rzp.links.set(link, { ...value, ...patch });
      expect((await check().expect(200)).body.canResume).toBe(false);
      await pay().expect(409);
    }
    rzp.links.delete(link);
    await check().expect(502);
    await pay().expect(502);
    rzp.links.set(link, { ...value, status: 'paid', amount_paid: inv.total, payments: [{ status: 'captured', payment_id: 'pay_' + tag() }] });
    await pay().expect(409);
    expect((await check().expect(200)).body).toMatchObject({ paid: true, canResume: false });
    expect((await request(app).get(path).set(at(cust)).expect(200)).body.paymentStarted).toBe(false);
    expect(rzp.calls.filter(c => c.method === 'POST')).toHaveLength(1);
  });

  it('cancels the earlier link before making a new one', async () => {
    const rzp = fakeRazorpay();
    __setGateway(rzp.gateway);
    const { cust, inv } = await customerWithInvoice(30000);
    await request(app).post(`/api/billing/invoices/${inv.id}/pay`).set(at(cust)).send({}).expect(200);
    const old = (await platformPrisma.billingInvoice.findUnique({ where: { id: inv.id } }))!.payLinkId!;
    await platformPrisma.billingInvoice.update({ where: { id: inv.id }, data: { payLinkAt: new Date(Date.now() - 20 * 86_400_000) } });
    await request(app).post(`/api/billing/invoices/${inv.id}/pay`).set(at(cust)).send({}).expect(200);
    expect(rzp.calls.some((c) => c.method === 'POST' && c.url.endsWith(`/payment_links/${old}/cancel`))).toBe(true);
    expect((await platformPrisma.billingInvoice.findUnique({ where: { id: inv.id } }))!.payLinkId).not.toBe(old);
  }, 120_000);
});
