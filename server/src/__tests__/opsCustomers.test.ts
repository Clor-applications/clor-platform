import { afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';

/**
 * One page per customer (operator console, roadmap item 13): who may do what
 * from it, that every change is on the record with its reason, and that a
 * suspended customer is shut out with a plain reason until resumed.
 */
const { buildApp } = await import('../app.js');
const { platformPrisma } = await import('../utils/platformPrisma.js');
const { setSubscription } = await import('../services/subscriptions.js');
const { at, opsKit, lastAudit } = await import('./opsTestKit.js');

const app = buildApp().listen(0, '127.0.0.1');
afterAll(async () => {
  await new Promise((done) => app.close(done));
});
const { company, staff } = opsKit(app);

describe('a customer’s page in the operator console', () => {
  it('lists customers by status and finds them by owner email; shows companies with branches', async () => {
    const reader = await staff('READ_ONLY');
    const c = await company('cust');
    await setSubscription(c.accountId, { apps: [{ appCode: 'accounting' }], status: 'trialing', trialDays: 14 });
    const list = (await request(app).get('/api/ops/accounts').query({ q: c.email, status: 'trialing' }).set(reader.h).expect(200)).body;
    expect(list.accounts).toHaveLength(1);
    expect(list.accounts[0]).toMatchObject({ id: c.accountId, plan: 'trialing', apps: ['accounting'], users: 1 });
    expect((await request(app).get('/api/ops/accounts').query({ q: c.email, status: 'cancelled' }).set(reader.h).expect(200)).body.accounts).toHaveLength(0);
    const one = (await request(app).get(`/api/ops/accounts/${c.accountId}`).set(reader.h).expect(200)).body;
    expect(one.companies[0].branches.length).toBeGreaterThan(0);
    expect(one.subscription).toMatchObject({ status: 'trialing', apps: ['accounting'] });
  }, 90_000);

  it('says how each customer is doing, with the reasons, and can list the worst first', async ({ onTestFinished }) => {
    const reader = await staff('READ_ONLY');
    const well = await company('well');
    const late = await company('late');
    for (const c of [well, late]) {
      await setSubscription(c.accountId, { apps: [{ appCode: 'accounting' }], status: 'active' });
      await platformPrisma.user.updateMany({ where: { accountId: c.accountId }, data: { lastLoginAt: new Date() } });
    }
    // Other Ops tests read the shared overdue and urgent queues. Only leave this customer's records in them during this test.
    onTestFinished(async () => {
      await platformPrisma.billingInvoice.deleteMany({ where: { accountId: late.accountId } });
      await platformPrisma.supportTicket.deleteMany({ where: { accountId: late.accountId } });
    });
    await platformPrisma.billingInvoice.create({ data: { accountId: late.accountId, status: 'ISSUED', number: `H/${Date.now()}`, total: 118000, dueDate: new Date('2020-01-05') } });
    await platformPrisma.supportTicket.create({ data: { accountId: late.accountId, openedByUserId: late.userId, subject: 'Cannot post', priority: 'URGENT' } });

    const one = (await request(app).get(`/api/ops/accounts/${late.accountId}`).set(reader.h).expect(200)).body;
    expect(one.health.level).toBe('risk');
    expect(one.health.reasons.find((r: any) => r.key === 'payment')).toMatchObject({ level: 'risk', text: '1 invoice is past the due date', action: expect.any(String) });
    expect(one.health.reasons.find((r: any) => r.key === 'support')).toMatchObject({ level: 'risk', text: '1 urgent ticket is open' });
    expect(one.health.reasons.find((r: any) => r.key === 'usage')).toMatchObject({ level: 'good', action: null });
    expect((await request(app).get(`/api/ops/accounts/${well.accountId}`).set(reader.h).expect(200)).body.health.level).toBe('good');

    const list = (await request(app).get('/api/ops/accounts').query({ sort: 'health', limit: 100 }).set(reader.h).expect(200)).body.accounts;
    const rank = (h: any) => (h ? { good: 0, watch: 1, risk: 2 }[h.level as 'good'] : -1);
    const ranks = list.map((a: any) => rank(a.health));
    expect(ranks).toEqual([...ranks].sort((a, b) => b - a));
    expect(list[0].health.level).toBe('risk');
    /* A suspended customer is not judged. */
    await request(app).post(`/api/ops/accounts/${well.accountId}/suspend`).set((await staff('BILLING')).h).send({ reason: 'Asked to pause' }).expect(200);
    expect((await request(app).get(`/api/ops/accounts/${well.accountId}`).set(reader.h).expect(200)).body.health).toBeNull();
  }, 120_000);

  it('lists trials by the day they end, soonest first, a page at a time, and counts the week’s over the whole list', async () => {
    const reader = await staff('READ_ONLY');
    const DAY = 86_400_000;
    const tag = `trial-${Date.now()}`;
    const days = [20, 2, 9, 5, -1];
    const made: string[] = [];
    for (const d of days) {
      const c = await company('trial');
      await setSubscription(c.accountId, { apps: [{ appCode: 'accounting' }], status: 'trialing', trialDays: 14 });
      await platformPrisma.subscription.update({ where: { accountId: c.accountId }, data: { trialEndsAt: new Date(Date.now() + d * DAY) } });
      await platformPrisma.accountTag.create({ data: { accountId: c.accountId, tag, addedByUserId: reader.userId } });
      made.push(c.accountId);
    }
    const [in20, in2, in9, in5, ended] = made;
    const get = async (query: Record<string, unknown>) => (await request(app).get('/api/ops/accounts').query({ tag, status: 'trialing', ...query }).set(reader.h).expect(200)).body;

    /* Unasked, the list is as it always was: newest account first, 25 to a page. */
    const plain = await get({});
    expect(plain).toMatchObject({ total: 5, page: 0, pageSize: 25, trialsEndingIn7d: 2 });
    expect(plain.accounts.map((a: any) => a.id)).toEqual([...made].reverse());

    const first = await get({ sort: 'trialEnd', limit: 2 });
    expect(first).toMatchObject({ total: 5, page: 0, pageSize: 2, trialsEndingIn7d: 2 });
    expect(first.accounts.map((a: any) => a.id)).toEqual([ended, in2]);
    expect((await get({ sort: 'trialEnd', limit: 2, page: 1 })).accounts.map((a: any) => a.id)).toEqual([in5, in9]);
    const last = await get({ sort: 'trialEnd', limit: 2, page: 2 });
    expect(last.accounts.map((a: any) => a.id)).toEqual([in20]);
    /* The week's count is of every trial, whichever page is shown. */
    expect(last.trialsEndingIn7d).toBe(2);

    /* Where Overview's "See all" lands: only the trials that end in the next seven days. */
    const week = await get({ sort: 'trialEnd', endingWithin: 7 });
    expect(week.total).toBe(2);
    expect(week.accounts.map((a: any) => a.id)).toEqual([in2, in5]);

    await request(app).get('/api/ops/accounts').query({ sort: 'name' }).set(reader.h).expect(400);
    await request(app).get('/api/ops/accounts').query({ limit: 1000 }).set(reader.h).expect(400);
  }, 120_000);

  it('does not immediately cancel or reopen a subscription changed since Billing reviewed it', async () => {
    const c = await company('period'), fin = await staff('BILLING');
    const path = '/api/ops/accounts/' + c.accountId;
    const read = async () => (await request(app).get(path).set(fin.h).expect(200)).body.subscription;
    const change = (action: string, reviewedAt: string) => request(app).post(path + '/' + action).set(fin.h)
      .send({ reason: 'Confirmed with the owner', reviewedAt });
    const prior = await read();
    expect(prior.updatedAt).toBeTruthy();
    await platformPrisma.subscription.update({ where: { accountId: c.accountId }, data: { cancelAtPeriodEnd: true } });
    await change('cancel', prior.updatedAt).expect(409);
    const stopping = await read();
    expect(stopping).toMatchObject({ status: 'trialing', cancelAtPeriodEnd: true });
    await change('cancel', stopping.updatedAt).expect(200);
    await change('reopen', stopping.updatedAt).expect(409);
    expect((await read()).status).toBe('cancelled');
    await change('reopen', (await read()).updatedAt).expect(200);
  });

  it('lets Finance change apps, cancel and reopen; not Support, Sales or Read-only; each with a reason on the record', async () => {
    const fin = await staff('BILLING');
    const sup = await staff('SUPPORT');
    const sales = await staff('SALES');
    const reader = await staff('READ_ONLY');
    const c = await company('cust');
    await setSubscription(c.accountId, { apps: [{ appCode: 'accounting', tier: 'FULL' }], status: 'active' });

    for (const who of [sup, sales]) {
      expect((await request(app).post(`/api/ops/accounts/${c.accountId}/apps`).set(who.h).send({ apps: ['accounting', 'people'], reason: 'Asked' }).expect(403)).body.code).toBe('OPERATOR_ROLE');
    }
    const ro = await request(app).post(`/api/ops/accounts/${c.accountId}/cancel`).set(reader.h).send({ reason: 'Nope' }).expect(403);
    expect(ro.body.error).toMatch(/read-only/);

    await request(app).post(`/api/ops/accounts/${c.accountId}/apps`).set(fin.h).send({ apps: ['accounting', 'people'] }).expect(400);
    /* An app added comes in free, so a second person approves it first (opsGrantApproval.test.ts). */
    const asked = (await request(app).post(`/api/ops/accounts/${c.accountId}/apps`).set(fin.h).send({ apps: ['accounting', 'people'], reason: 'Bought People on the phone' }).expect(202)).body;
    const fin2 = await staff('BILLING');
    const changed = (await request(app).post(`/api/ops/approvals/${asked.approval.id}/approve`).set(fin2.h).send({}).expect(200)).body;
    expect(changed.apps).toEqual(['accounting', 'people']);
    /* The kept app keeps its tier. */
    const items = await platformPrisma.subscriptionItem.findMany({ where: { subscription: { accountId: c.accountId } } });
    expect(items.find((i) => i.appCode === 'accounting')?.tier).toBe('FULL');
    expect((await lastAudit(fin2.userId, 'SUBSCRIPTION_APPS_CHANGED'))?.detail).toMatchObject({ from: ['accounting'], to: ['accounting', 'people'], reason: 'Bought People on the phone', approvedAfterRequest: asked.approval.id });
    /* Taking an app away gives nothing away: set at once. */
    expect((await request(app).post(`/api/ops/accounts/${c.accountId}/apps`).set(fin.h).send({ apps: ['accounting'], reason: 'Stopped People' }).expect(200)).body.apps).toEqual(['accounting']);

    await request(app).post(`/api/ops/accounts/${c.accountId}/cancel`).set(fin.h).send({ reason: 'Closing the business' }).expect(200);
    expect((await platformPrisma.subscription.findUnique({ where: { accountId: c.accountId } }))?.status).toBe('cancelled');
    await request(app).post(`/api/ops/accounts/${c.accountId}/cancel`).set(fin.h).send({ reason: 'Again' }).expect(409);
    expect((await request(app).post(`/api/ops/accounts/${c.accountId}/reopen`).set(fin.h).send({ reason: 'Changed their mind' }).expect(200)).body.status).toBe('trialing'); // back to where it was: /signup starts a trial

    /* Sales may extend a trial; Support may not. */
    await setSubscription(c.accountId, { apps: [{ appCode: 'accounting' }], status: 'trialing', trialDays: 3 });
    const { trialEndsAt, trialVersion } = (await request(app).get(`/api/ops/accounts/${c.accountId}`).set(sales.h).expect(200)).body.subscription;
    await request(app).post(`/api/ops/accounts/${c.accountId}/extend-trial`).set(sales.h).send({ reviewedEnd: trialEndsAt, trialVersion, days: 7, reason: 'Needs a week more' }).expect(200);
    await request(app).post(`/api/ops/accounts/${c.accountId}/extend-trial`).set(sup.h).send({ days: 7, reason: 'Needs a week more' }).expect(403);

    /* The customer sees, in their own security record, what CLOR did. */
    const seen = await platformPrisma.authEvent.findMany({ where: { accountId: c.accountId, eventType: { startsWith: 'OPERATOR_' } } });
    expect(seen.map((e) => e.eventType)).toEqual(expect.arrayContaining(['OPERATOR_SUBSCRIPTION_APPS_CHANGED', 'OPERATOR_SUBSCRIPTION_CANCELLED', 'OPERATOR_SUBSCRIPTION_REOPENED', 'OPERATOR_TRIAL_EXTENDED']));
    const activity = (await request(app).get(`/api/ops/accounts/${c.accountId}/activity`).set(reader.h).expect(200)).body.lines;
    expect(activity.filter((l: any) => l.kind === 'clor').map((l: any) => l.what)).toEqual(expect.arrayContaining(['Cancelled a subscription', 'Extended a trial']));
  }, 120_000);

  it('suspends a customer: their writes are refused with a plain reason, and resume lets them back', async () => {
    const fin = await staff('BILLING');
    const c = await company('cust');
    const write = () => request(app).post(`/api/orgs/${c.orgId}/branches`).set(at(c)).send({});
    expect((await write()).status).not.toBe(403);
    await request(app).post(`/api/ops/accounts/${c.accountId}/suspend`).set(fin.h).send({}).expect(400);
    await request(app).post(`/api/ops/accounts/${c.accountId}/suspend`).set(fin.h).send({ reason: 'Three months unpaid' }).expect(200);
    const shut = await write().expect(403);
    expect(shut.body.code).toBe('ACCOUNT_SUSPENDED');
    expect(shut.body.error).toMatch(/suspended by CLOR\. Contact support/);
    await request(app).post(`/api/ops/accounts/${c.accountId}/reinstate`).set(fin.h).send({ reason: 'Paid in full' }).expect(200);
    expect((await write()).status).not.toBe(403);
    expect((await lastAudit(fin.userId, 'ACCOUNT_SUSPENDED'))?.detail).toMatchObject({ reason: 'Three months unpaid' });
    expect((await lastAudit(fin.userId, 'ACCOUNT_REINSTATED'))?.detail).toMatchObject({ reason: 'Paid in full' });
  }, 90_000);

  it('lets Support send a reset link, sign a user out everywhere and resend an invitation; not Finance', async () => {
    const sup = await staff('SUPPORT');
    const fin = await staff('BILLING');
    const c = await company('cust');
    const users = (await request(app).get(`/api/ops/accounts/${c.accountId}/users`).set(sup.h).expect(200)).body;
    expect(users.users[0]).toMatchObject({ userId: c.userId, email: c.email, role: 'OWNER', status: 'active' });
    expect(users.users[0].signedInOn).toBeGreaterThan(0);

    await request(app).post(`/api/ops/accounts/${c.accountId}/users/${c.userId}/reset-link`).set(fin.h).send({ reason: 'Locked out' }).expect(403);
    const reset = (await request(app).post(`/api/ops/accounts/${c.accountId}/users/${c.userId}/reset-link`).set(sup.h).send({ reason: 'Locked out, asked on the phone' }).expect(200)).body;
    expect(reset.email).toBe(c.email);
    const mail = await platformPrisma.emailOutbox.findFirst({ where: { toEmail: c.email, templateKey: 'auth.password_reset' }, orderBy: { createdAt: 'desc' } });
    expect(mail).not.toBeNull();
    expect(await lastAudit(sup.userId, 'USER_RESET_LINK_SENT')).toMatchObject({ targetAccountId: c.accountId, targetUserId: c.userId });

    const out = (await request(app).post(`/api/ops/accounts/${c.accountId}/users/${c.userId}/sign-out`).set(sup.h).send({ reason: 'Lost phone' }).expect(200)).body;
    expect(out.sessionsEnded).toBeGreaterThan(0);
    expect(await platformPrisma.session.count({ where: { userId: c.userId, revokedAt: null } })).toBe(0);

    /* Not somebody from another account. */
    const other = await company('other');
    await request(app).post(`/api/ops/accounts/${c.accountId}/users/${other.userId}/sign-out`).set(sup.h).send({ reason: 'Wrong one' }).expect(404);

    const inv = await platformPrisma.accountInvitation.create({
      data: { accountId: c.accountId, email: `new.${Date.now()}@example.com`, grants: JSON.stringify([{ orgId: c.orgId, branchIds: [c.branchId], roleIds: [] }]), tokenHash: `h${Date.now()}${Math.random()}`, expiresAt: new Date(Date.now() - 1000), invitedByUserId: c.userId },
    });
    const again = (await request(app).post(`/api/ops/accounts/${c.accountId}/invitations/${inv.id}/resend`).set(sup.h).send({ reason: 'Never got it', reviewedSendCount: inv.sendCount }).expect(200)).body;
    expect(again.invitation.email).toBe(inv.email);
    expect((await platformPrisma.accountInvitation.findUnique({ where: { id: inv.id } }))?.sendCount).toBe(2);
    expect(await lastAudit(sup.userId, 'USER_INVITE_RESENT')).not.toBeNull();
  }, 90_000);

  it('shares a resend review between Support and the owner without granting resend rights to a reader', async () => {
    const c = await company('review'), sup = await staff('SUPPORT'), reader = await staff('READ_ONLY');
    const email = 'resend.' + Date.now() + '@example.com';
    const created = (await request(app).post('/api/account/invitations').set(at(c)).send({ email, grants: [{ orgId: c.orgId }] }).expect(201)).body.invitation;
    const base = '/api/ops/accounts/' + c.accountId;
    const path = base + '/invitations/' + created.id + '/resend';
    const body = { reviewedSendCount: created.sendCount, reason: 'Client requested a new link' };
    await request(app).post(path).set(reader.h).send(body).expect(403);
    await request(app).post(path).set(sup.h).send({ reason: body.reason }).expect(409);
    const pair = await Promise.all([
      request(app).post(path).set(sup.h).send(body),
      request(app).post('/api/account/invitations/' + created.id + '/resend').set(at(c)).send(body),
    ]);
    expect(pair.map(r => r.status).sort()).toEqual([200, 409]);
    const invites = (await request(app).get(base + '/users').set(sup.h).expect(200)).body.invitations;
    expect(invites).toMatchObject([{ id: created.id, sendCount: 2, delivery: 'sent' }]);
    expect(invites[0]).not.toHaveProperty('grants');
    expect(invites[0]).not.toHaveProperty('tokenHash');
    await request(app).post(path).set(sup.h).send(body).expect(409);
    expect(await platformPrisma.emailOutbox.count({ where: { accountId: c.accountId, toEmail: email, templateKey: 'account.invited' } })).toBe(2);
  }, 90000);

  it('keeps a replacement sent by Support when an owner confirms an old withdrawal', async () => {
    const c = await company('withdraw'), sup = await staff('SUPPORT');
    const email = 'withdraw.' + Date.now() + '@example.com';
    const { invitation } = (await request(app).post('/api/account/invitations').set(at(c))
      .send({ email, grants: [{ orgId: c.orgId }] }).expect(201)).body;
    const previous = { reviewedSendCount: invitation.sendCount };
    const support = '/api/ops/accounts/' + c.accountId;
    const revoke = (body: object) => request(app).post('/api/account/invitations/' + invitation.id + '/revoke').set(at(c)).send(body);
    const fresh = (await request(app).post(support + '/invitations/' + invitation.id + '/resend')
      .set(sup.h).send({ ...previous, reason: 'Requested by account owner' }).expect(200)).body.invitation;
    expect((await revoke(previous).expect(409)).body.code).toBe('INVITATION_CHANGED');
    expect((await request(app).get(support + '/users').set(sup.h).expect(200)).body.invitations)
      .toMatchObject([{ id: invitation.id, sendCount: 2 }]);
    const confirm = () => revoke({ reviewedSendCount: fresh.sendCount });
    const pair = await Promise.all([confirm(), confirm()]);
    expect(pair.map(r => r.status).sort()).toEqual([200, 409]);
    expect((await request(app).get(support + '/users').set(sup.h).expect(200)).body.invitations).toEqual([]);
    expect(await platformPrisma.accountAuditEvent.count({ where: {
      accountId: c.accountId, action: 'INVITATION_REVOKED', targetId: invitation.id,
    } })).toBe(1);
    expect(await platformPrisma.emailOutbox.count({ where: { accountId: c.accountId, toEmail: email, templateKey: 'account.invited' } })).toBe(2);
  }, 90000);

  it('shows the customer’s demo request on Requests and their payments, empty until there are some', async () => {
    const reader = await staff('READ_ONLY');
    const c = await company('cust');
    await platformPrisma.demoRequest.create({ data: { name: 'Asha', company: 'Rao Textiles', email: c.email.toLowerCase(), phone: '+919845012345', city: 'Mysuru', companySize: '1-10', users: 2, apps: ['people'] } });
    const r = (await request(app).get(`/api/ops/accounts/${c.accountId}/requests`).set(reader.h).expect(200)).body;
    expect(r.demoRequests).toHaveLength(1);
    expect(r.demoRequests[0]).toMatchObject({ company: 'Rao Textiles' });
    const p = (await request(app).get(`/api/ops/accounts/${c.accountId}/payments`).set(reader.h).expect(200)).body;
    expect(p).toEqual({ invoices: [], payments: [] });
  }, 90_000);
});

describe('what the console calls a customer', () => {
  it('uses the business: the account name, or the first company when the account carries only the owner’s name', async () => {
    const { customerTitle } = await import('../routes/ops.js');
    expect(customerTitle('Rao Textiles', 'Asha Rao', 'Rao Textiles Pvt Ltd')).toBe('Rao Textiles');
    expect(customerTitle('Asha Rao', 'Asha Rao', 'Rao Textiles')).toBe('Rao Textiles');
    expect(customerTitle('', 'Asha Rao', null)).toBe('Asha Rao');
    expect(customerTitle(null, null, null)).toBe('Unnamed customer');
  });
});
