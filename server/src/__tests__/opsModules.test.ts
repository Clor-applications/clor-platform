import { afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';

/**
 * Ops portal, first batch (docs/workspace/OPS_PORTAL_GAPS.md): notes and tags
 * on a customer, status page posts, saved replies, insights and the switches
 * that pause clor.in's forms.
 */
const { buildApp } = await import('../app.js');
const { platformPrisma } = await import('../utils/platformPrisma.js');
const { outsideTenant } = await import('../utils/tenantScope.js');
const { forgetPublicStatus } = await import('../routes/status.js');
const { fillReply } = await import('../routes/opsSavedReplies.js');
const { lastMonths, monthlyPaise } = await import('../routes/opsInsights.js');
const { at, bearer, lastAudit, opsKit, rnd } = await import('./opsTestKit.js');

const app = buildApp().listen(0, '127.0.0.1');
afterAll(() => new Promise((done) => app.close(done)));
const { company, staff } = opsKit(app);
const db = <T>(fn: () => Promise<T>) => outsideTenant('test: ops modules', fn);

describe('notes and tags on a customer', () => {
  it('staff write, pin and tag; only the writer or the owner changes a note; the customer never sees them', async () => {
    const sales = await staff('SALES');
    const support = await staff('SUPPORT');
    const viewer = await staff('READ_ONLY');
    const c = await company('notes');
    const base = `/api/ops/accounts/${c.accountId}`;

    const made = (await request(app).post(`${base}/notes`).set(sales.h).send({ body: 'Called the owner: e-invoice password was wrong.', pinned: true }).expect(201)).body.note;
    await request(app).post(`${base}/notes`).set(viewer.h).send({ body: 'Not allowed to write.' }).expect(403);
    await request(app).post(`${base}/notes`).set(support.h).send({ body: 'x' }).expect(400);
    await request(app).post(`${base}/notes`).set(support.h).send({ body: 'Asked about payroll on 13 Nov.' }).expect(201);

    const list = (await request(app).get(`${base}/notes`).set(viewer.h).expect(200)).body;
    expect(list.notes.map((n: any) => n.pinned)).toEqual([true, false]);
    expect(list.notes[0]).toMatchObject({ mine: false, mayChange: false });

    await request(app).patch(`${base}/notes/${made.id}`).set(support.h).send({ pinned: false }).expect(403);
    await request(app).patch(`${base}/notes/${made.id}`).set(sales.h).send({ pinned: false }).expect(200);
    expect(await lastAudit(sales.userId, 'CUSTOMER_NOTE_CHANGED')).toMatchObject({ targetAccountId: c.accountId });

    /* Tags: one spelling across customers, filterable on the list. */
    const tag = `Pilot ${rnd()}`;
    await request(app).post(`${base}/tags`).set(sales.h).send({ tag }).expect(201);
    const other = await company('notes2');
    expect((await request(app).post(`/api/ops/accounts/${other.accountId}/tags`).set(sales.h).send({ tag: tag.toUpperCase() }).expect(201)).body.tag).toBe(tag);
    await request(app).post(`${base}/tags`).set(sales.h).send({ tag: '<b>' }).expect(400);
    const filtered = (await request(app).get(`/api/ops/accounts?tag=${encodeURIComponent(tag)}`).set(viewer.h).expect(200)).body;
    expect(filtered.accounts.map((a: any) => a.id).sort()).toEqual([c.accountId, other.accountId].sort());
    expect(filtered.accounts[0].tags).toEqual([tag]);
    expect((await request(app).get('/api/ops/tags').set(viewer.h).expect(200)).body.tags).toContainEqual({ tag, customers: 2 });
    await request(app).delete(`${base}/tags/${encodeURIComponent(tag)}`).set(sales.h).expect(200);
    expect((await request(app).get(`${base}/notes`).set(viewer.h).expect(200)).body.tags).toEqual([]);

    /* The customer: no route reaches them, nothing in their security activity, and the tables refuse a company's request. */
    await request(app).get(`${base}/notes`).set(bearer(c)).expect(403);
    expect(await db(() => platformPrisma.authEvent.count({ where: { accountId: c.accountId, eventType: { startsWith: 'OPERATOR_CUSTOMER_' } } }))).toBe(0);
    const { runInTenant } = await import('../utils/tenantScope.js');
    expect(await runInTenant(c.orgId, () => platformPrisma.accountNote.count({ where: { accountId: c.accountId } })).catch(() => 0)).toBe(0);

    await request(app).delete(`${base}/notes/${made.id}`).set(sales.h).expect(200);
  }, 90_000);
});

describe('status page posts', () => {
  // Resolved incidents stay public for seven days. The status-page tests use
  // the same database, so remove only the incidents this suite created.
  const incidentIds: string[] = [];
  afterAll(async () => {
    if (incidentIds.length) await db(() => platformPrisma.statusIncident.deleteMany({ where: { id: { in: incidentIds } } }));
    forgetPublicStatus();
  });

  it('an incident marks its part on the public page until resolved; maintenance shows as coming', async () => {
    const sup = await staff('SUPPORT');
    const sales = await staff('SALES');
    const title = `E-invoices failing ${rnd()}`;
    await request(app).post('/api/ops/status-incidents').set(sales.h).send({ title, body: 'The government portal is not answering.', parts: ['accounting'] }).expect(403);
    const inc = (await request(app).post('/api/ops/status-incidents').set(sup.h).send({ title, body: 'The government portal is not answering.', parts: ['accounting'], impact: 'MAJOR' }).expect(201)).body.incident;
    incidentIds.push(inc.id);
    expect(inc).toMatchObject({ state: 'INVESTIGATING', kind: 'INCIDENT' });
    expect(await lastAudit(sup.userId, 'STATUS_INCIDENT_POSTED')).toBeTruthy();

    forgetPublicStatus();
    let pub = (await request(app).get('/api/public/status').expect(200)).body;
    expect(pub.parts.find((p: any) => p.key === 'accounting')).toMatchObject({ impact: 'MAJOR' });
    expect(pub.parts.find((p: any) => p.key === 'payroll').impact).toBeUndefined();
    expect(pub.ok).toBe(false);
    expect(pub.incidents.map((i: any) => i.title)).toContain(title);

    await request(app).post(`/api/ops/status-incidents/${inc.id}/updates`).set(sup.h).send({ state: 'SCHEDULED', body: 'Wrong state.' }).expect(400);
    await request(app).post(`/api/ops/status-incidents/${inc.id}/updates`).set(sup.h).send({ state: 'IDENTIFIED', body: 'The portal team is on it.' }).expect(200);
    const done = (await request(app).post(`/api/ops/status-incidents/${inc.id}/updates`).set(sup.h).send({ state: 'RESOLVED', body: 'E-invoices go through again.' }).expect(200)).body.incident;
    expect(done.resolvedAt).toBeTruthy();
    expect(done.updates).toHaveLength(3);
    await request(app).delete(`/api/ops/status-incidents/${inc.id}`).set(sup.h).expect(409);

    forgetPublicStatus();
    pub = (await request(app).get('/api/public/status').expect(200)).body;
    expect(pub.parts.find((p: any) => p.key === 'accounting').impact).toBeUndefined();
    expect(pub.incidents.find((i: any) => i.title === title).resolvedAt).toBeTruthy();

    /* Planned maintenance: needs an end; coming, not a problem now. */
    const start = new Date(Date.now() + 2 * 86_400_000).toISOString();
    await request(app).post('/api/ops/status-incidents').set(sup.h).send({ title: 'Payroll upgrade', kind: 'MAINTENANCE', body: 'Payroll is off for ten minutes.', parts: ['payroll'], startsAt: start }).expect(400);
    const m = (await request(app).post('/api/ops/status-incidents').set(sup.h).send({ title: `Payroll upgrade ${rnd()}`, kind: 'MAINTENANCE', body: 'Payroll is off for ten minutes.', parts: ['payroll'], startsAt: start, endsAt: new Date(Date.now() + 2 * 86_400_000 + 600_000).toISOString() }).expect(201)).body.incident;
    incidentIds.push(m.id);
    expect(m.state).toBe('SCHEDULED');
    forgetPublicStatus();
    pub = (await request(app).get('/api/public/status').expect(200)).body;
    expect(pub.incidents.find((i: any) => i.id === m.id).upcoming).toBe(true);
    expect(pub.parts.find((p: any) => p.key === 'payroll').impact).toBeUndefined();
    await request(app).delete(`/api/ops/status-incidents/${m.id}`).set(sup.h).expect(200);
  }, 90_000);

  it('carries who handles it and which customers it hits, inside Ops only, and shows on those customers', async () => {
    const sup = await staff('SUPPORT');
    const other = await staff('SUPPORT');
    const sales = await staff('SALES');
    const hit = await company('hit');
    const spared = await company('spared');
    const title = `Payslips not opening ${rnd()}`;
    const url = '/api/ops/status-incidents';

    await request(app).post(url).set(sup.h).send({ title, body: 'Payslips show a blank page.', accountIds: ['no-such-account'] }).expect(400);
    await request(app).post(url).set(sup.h).send({ title, body: 'Payslips show a blank page.', ownerUserId: hit.userId }).expect(400);
    const inc = (await request(app).post(url).set(sup.h).send({ title, body: 'Payslips show a blank page.', parts: ['payroll'], accountIds: [hit.accountId, hit.accountId] }).expect(201)).body.incident;
    incidentIds.push(inc.id);
    /* Whoever posts it handles it until it is handed over. */
    expect(inc.owner.userId).toBe(sup.userId);
    expect(inc.accounts.map((a: any) => a.id)).toEqual([hit.accountId]);

    const list = (await request(app).get(url).set(sales.h).expect(200)).body;
    expect(list.staff.map((x: any) => x.userId)).toEqual(expect.arrayContaining([sup.userId, other.userId]));
    expect(list.staff.map((x: any) => x.userId)).not.toContain(hit.userId);

    const onHit = (await request(app).get(`/api/ops/accounts/${hit.accountId}`).set(sales.h).expect(200)).body.incidents;
    expect(onHit).toEqual([expect.objectContaining({ id: inc.id, title, state: 'INVESTIGATING' })]);
    expect(onHit[0].owner).toBeTruthy();
    expect((await request(app).get(`/api/ops/accounts/${spared.accountId}`).set(sales.h).expect(200)).body.incidents).toEqual([]);

    /* The public page says nothing about customers or staff. */
    forgetPublicStatus();
    const shown = (await request(app).get('/api/public/status').expect(200)).body.incidents.find((i: any) => i.id === inc.id);
    expect(shown).toBeTruthy();
    expect(JSON.stringify(shown)).not.toContain(hit.accountId);
    expect(JSON.stringify(shown)).not.toContain(sup.userId);
    expect(Object.keys(shown)).not.toEqual(expect.arrayContaining(['owner']));
    expect(Object.keys(shown)).not.toEqual(expect.arrayContaining(['accounts']));

    /* Handing over and adding a customer: Support only, audited. */
    await request(app).patch(`${url}/${inc.id}`).set(sales.h).send({ ownerUserId: other.userId }).expect(403);
    await request(app).patch(`${url}/${inc.id}`).set(sup.h).send({ ownerUserId: hit.userId }).expect(400);
    const handed = (await request(app).patch(`${url}/${inc.id}`).set(sup.h).send({ ownerUserId: other.userId, accountIds: [hit.accountId, spared.accountId] }).expect(200)).body.incident;
    expect(handed.owner.userId).toBe(other.userId);
    expect(handed.accounts).toHaveLength(2);
    expect(await lastAudit(sup.userId, 'STATUS_INCIDENT_ASSIGNED')).toBeTruthy();
    const freed = (await request(app).patch(`${url}/${inc.id}`).set(sup.h).send({ ownerUserId: null }).expect(200)).body.incident;
    expect(freed.owner).toBeNull();
    expect(freed.accounts).toHaveLength(2);

    /* Resolved: off the customer's page, and no more changes. */
    await request(app).post(`${url}/${inc.id}/updates`).set(sup.h).send({ state: 'RESOLVED', body: 'Payslips open again.' }).expect(200);
    expect((await request(app).get(`/api/ops/accounts/${hit.accountId}`).set(sales.h).expect(200)).body.incidents).toEqual([]);
    await request(app).patch(`${url}/${inc.id}`).set(sup.h).send({ ownerUserId: sup.userId }).expect(409);
  }, 120_000);
});

describe('saved replies', () => {
  it('fills the name and ticket, puts the ticket app first, and counts use', async () => {
    expect(fillReply('Hi {name}, about {ticket}:', { name: 'Asha Rao', ticket: 'T-1001' })).toBe('Hi Asha, about T-1001:');
    expect(fillReply('Hi {name}', { name: '' })).toBe('Hi there');

    const sup = await staff('SUPPORT');
    const viewer = await staff('READ_ONLY');
    const title = `Reset password ${rnd()}`;
    const r = (await request(app).post('/api/ops/saved-replies').set(sup.h).send({ title, body: 'Hi {name}, use Forgot password on the sign-in page.', app: 'workspace' }).expect(201)).body.reply;
    await request(app).post('/api/ops/saved-replies').set(sup.h).send({ title, body: 'A second one with the same title.' }).expect(409);
    await request(app).post('/api/ops/saved-replies').set(viewer.h).send({ title: 'Nope nope', body: 'Not allowed to write this.' }).expect(403);

    const c = await company('replies');
    const ticket = (await request(app).post('/api/support/tickets').set(at(c)).send({ subject: 'Cannot sign in', body: 'I forgot my password.', app: 'workspace' }).expect(201)).body.ticket;
    const listed = (await request(app).get(`/api/ops/saved-replies?ticket=${ticket.id}`).set(sup.h).expect(200)).body.replies;
    expect(listed[0].filled).toMatch(/^Hi \w+, use Forgot password/);

    await request(app).post(`/api/ops/tickets/${ticket.id}/reply`).set(sup.h).send({ body: listed[0].filled, savedReplyId: r.id }).expect(200);
    expect(await db(() => platformPrisma.supportSavedReply.findUnique({ where: { id: r.id }, select: { usedCount: true } }))).toEqual({ usedCount: 1 });
    await request(app).delete(`/api/ops/saved-replies/${r.id}`).set(sup.h).expect(200);
  }, 90_000);
});

// Reports include other accounts from the same test run. Read every page of the
// selected version and reconcile the totals just as the download does.
async function insightDetail(viewer: Awaited<ReturnType<typeof staff>>, records: string) {
  const rows: { id: string; accountId: string; amount: number | null; needsPrice?: boolean }[] = [];
  let offset = 0;
  for (;;) {
    const { body } = await request(app).get('/api/ops/insights').set(viewer.h).query({ records, offset }).expect(200);
    expect(body).toMatchObject({ version: records, offset });
    expect(body.rows.length).toBeGreaterThan(0);
    rows.push(...body.rows);
    if (body.next === null) {
      expect(rows).toHaveLength(body.count);
      expect(new Set(rows.map(row => row.id)).size).toBe(body.count);
      expect(rows.filter(row => row.needsPrice)).toHaveLength(body.needsPrice);
      expect(rows.reduce((sum, row) => sum + (row.amount ?? 0), 0)).toBe(body.amount);
      return { rows, amount: body.amount };
    }
    expect(body.next).toBe(rows.length);
    expect(body.next).toBeLessThan(body.count);
    offset = body.next;
  }
}

describe('insights', () => {
  it('keeps an expired offer without a regular price out of confirmed revenue without reporting it as free', async ({ onTestFinished }) => {
    const viewer = await staff('READ_ONLY');
    const { accountId } = await company('check-price');
    // Trial subscriptions count towards the People report even though they add no revenue.
    // Put the account under review beyond the first 100 results, even in an empty database.
    const prefix = 'a-trial-' + rnd() + '-';
    const ids = Array.from({ length: 100 }, (_, i) => prefix + i);
    onTestFinished(() => db(async () => {
      await platformPrisma.subscription.deleteMany({ where: { id: { in: ids } } });
      await platformPrisma.account.deleteMany({ where: { id: { in: ids } } });
    }));
    await db(async () => {
      await platformPrisma.account.createMany({ data: ids.map(id => ({ id, name: id })) });
      await platformPrisma.subscription.createMany({ data: ids.map(id => ({ id, accountId: id, status: 'trialing' })) });
      await platformPrisma.subscriptionItem.createMany({ data: ids.map(subscriptionId => ({ subscriptionId, appCode: 'people' })) });
    });
    const path = '/api/ops/insights';
    const report = async () => (await request(app).get(path).set(viewer.h).expect(200)).body;
    const subscriptions = async () => (await request(app).get('/api/ops/subscriptions').set(viewer.h).expect(200)).body.summary;
    const rows = (records: string) => request(app).get(path).set(viewer.h).query({ records });
    await db(() => platformPrisma.subscription.deleteMany({ where: { accountId } }));
    const before = await report();
    const initial = await subscriptions();
    const expired = new Date(Date.now() - 86400000);
    await db(() => platformPrisma.subscription.create({ data: {
      accountId, status: 'active', planName: 'Growth', periodAmount: 90001, billingInterval: 'month',
      offerEndsAt: expired, listAmount: null, items: { create: [{ appCode: 'people' }] },
    } }));
    const report1 = await report();
    const active = await insightDetail(viewer, report1.checks['state.active']);
    expect(active.rows.find(r => r.accountId === accountId)).toMatchObject({ amount: null, needsPrice: true });
    const people = await insightDetail(viewer, report1.checks['app.people']);
    expect(people.rows.findIndex(r => r.accountId === accountId)).toBeGreaterThanOrEqual(100);
    expect(people.rows.find(r => r.accountId === accountId)).toMatchObject({ amount: null, needsPrice: true });
    expect(report1.mrr).toBe(before.mrr);
    expect(report1.paying).toBe(before.paying);
    expect(report1.needsPrice).toBe(before.needsPrice + 1);
    const prices = await insightDetail(viewer, report1.checks.prices);
    expect(prices.rows.find(r => r.accountId === accountId)).toMatchObject({ amount: null, status: 'active', plan: 'Growth', at: expired.toISOString() });
    expect((await subscriptions()).activeNeedsPrice).toBe(initial.activeNeedsPrice + 1);

    const update = (data: { status?: string; listAmount?: number | null; offerEndsAt?: Date }) =>
      db(() => platformPrisma.subscription.update({ where: { accountId }, data }));
    await update({ listAmount: 0 });
    await rows(report1.checks.prices).expect(409);
    await rows(report1.checks['app.people']).expect(409);
    const free = await report();
    expect(free.needsPrice).toBe(before.needsPrice);
    const confirmed = await insightDetail(viewer, free.checks['state.active']);
    expect(confirmed.rows.find(r => r.accountId === accountId)?.amount).toBe(0);
    const priced = await insightDetail(viewer, free.checks['app.people']);
    expect(priced.rows.find(r => r.accountId === accountId)?.amount).toBe(0);
    await update({ listAmount: 120001 });
    expect((await report()).mrr).toBe(before.mrr + 120001);
    await update({ listAmount: null, offerEndsAt: new Date(Date.now() + 86400000) });
    expect((await report()).mrr).toBe(before.mrr + 90001);
    await update({ offerEndsAt: expired, status: 'past_due' });
    const late = await report();
    expect(late.needsPrice).toBe(before.needsPrice + 1);
    expect((await subscriptions()).pastDueNeedsPrice).toBe(initial.pastDueNeedsPrice + 1);
    await update({ status: 'cancelled' });
    await rows(late.checks.prices).expect(409);
    expect((await report()).needsPrice).toBe(before.needsPrice);
  }, 90_000);

  it('counts recurring revenue from priced subscriptions, a yearly price spread over twelve', async () => {
    expect(lastMonths(new Date('2026-12-31T18:30:00Z'), 2)).toEqual(['2026-12', '2027-01']);
    expect(lastMonths(new Date('2026-11-14T00:00:00Z'), 3)).toEqual(['2026-09', '2026-10', '2026-11']);
    expect(monthlyPaise({ periodAmount: 120_000, billingInterval: 'year' })).toBe(10_000);
    expect(monthlyPaise({ periodAmount: 50_000, billingInterval: 'month' })).toBe(50_000);
    expect(monthlyPaise({ periodAmount: null, billingInterval: 'month' })).toBe(0);

    const viewer = await staff('READ_ONLY');
    const before = (await request(app).get('/api/ops/insights').set(viewer.h).expect(200)).body;
    const c = await company('insights');
    await db(async () => {
      await platformPrisma.subscription.deleteMany({ where: { accountId: c.accountId } });
      await platformPrisma.subscription.create({ data: { accountId: c.accountId, status: 'active', billingInterval: 'year', periodAmount: 1_200_000, planName: 'Growth', items: { create: [{ appCode: 'people' }, { appCode: 'payroll' }] } } as any });
    });
    const after = (await request(app).get('/api/ops/insights').set(viewer.h).expect(200)).body;
    expect(after.mrr - before.mrr).toBe(100_000);
    expect(after.paying - before.paying).toBe(1);
    expect(after.arr).toBe(after.mrr * 12);
    await db(() => platformPrisma.subscription.update({ where: { accountId: c.accountId },
      data: { listAmount: 1_200_012, offerEndsAt: new Date(Date.now() - 60_000) } }));
    const expired = (await request(app).get('/api/ops/insights').set(viewer.h).expect(200)).body;
    expect(expired.mrr - before.mrr).toBe(100_001);
    const appSum = (data: typeof expired) => data.byApp.reduce((sum: number, r: { mrr: number }) => sum + r.mrr, 0);
    expect(appSum(expired) - appSum(before)).toBe(100_001);
    await db(() => platformPrisma.subscription.update({ where: { accountId: c.accountId }, data: { status: 'past_due' } }));
    const overdue = (await request(app).get('/api/ops/insights').set(viewer.h).expect(200)).body;
    expect(overdue.mrr).toBe(before.mrr);
    expect(overdue.paying).toBe(before.paying);
    expect(after.months).toHaveLength(12);
    expect(after.months.at(-1).signups).toBeGreaterThan(0);
    await request(app).get('/api/ops/insights').set(bearer(c)).expect(403);
  }, 90_000);
});

describe('switches', () => {
  it('the owner pauses trials and demo requests; the forms answer with the message; opened again they work', async () => {
    const owner = await staff('SUPER_ADMIN');
    const sup = await staff('SUPPORT');
    await request(app).put('/api/ops/switches/signups').set(sup.h).send({ open: false }).expect(403);
    await request(app).put('/api/ops/switches/nothing').set(owner.h).send({ open: false }).expect(404);
    try {
      const sw = (await request(app).put('/api/ops/switches/signups').set(owner.h).send({ open: false, message: 'Back on Monday.' }).expect(200)).body.switches;
      expect(sw.find((s: any) => s.name === 'signups')).toMatchObject({ open: false, message: 'Back on Monday.' });
      expect(await lastAudit(owner.userId, 'SWITCH_PAUSED')).toBeTruthy();
      const refused = await request(app).post('/api/public/signup/start').send({ email: `p.${rnd()}@example.com` }).expect(503);
      expect(refused.body).toMatchObject({ code: 'PAUSED', error: 'Back on Monday.' });
      /* The app's own sign-up page too (audit, 17 Nov 2026). */
      const direct = await request(app).post('/api/auth/signup').send({ email: `p.${rnd()}@example.com`, password: 'Passw0rd!23x', name: 'Paused' }).expect(503);
      expect(direct.body.code).toBe('PAUSED');

      await request(app).put('/api/ops/switches/demoRequests').set(owner.h).send({ open: false }).expect(200);
      expect((await request(app).post('/api/public/demo-requests').send({}).expect(503)).body.error).toMatch(/not taking demo requests/);
    } finally {
      await request(app).put('/api/ops/switches/signups').set(owner.h).send({ open: true }).expect(200);
      await request(app).put('/api/ops/switches/demoRequests').set(owner.h).send({ open: true }).expect(200);
    }
    await request(app).post('/api/public/signup/start').send({ email: `p.${rnd()}@example.com` }).expect((r) => expect(r.status).not.toBe(503));
  }, 90_000);
});

describe('Insights records', () => {
  it('rechecks staff access and reconciles a monthly receipt across pages without future or void invoices', async () => {
    const viewer = await staff('READ_ONLY');
    const client = await company('records');
    const { accountId } = client;
    const path = '/api/ops/insights';
    const report = async () => (await request(app).get(path).set(viewer.h).expect(200)).body;
    const month = lastMonths().at(-2)!;
    const paidAt = new Date(month + '-01T00:00:00+05:30');
    const receipt = { accountId, status: 'PAID', paidAt, paidAmount: 117, total: 200 };
    const before = await report();
    await db(() => platformPrisma.billingInvoice.createMany({ data: [
      ...Array.from({ length: 103 }, () => receipt), { ...receipt, voidedAt: new Date() },
      { ...receipt, paidAt: new Date(Date.now() + 120000) },
    ] }));
    try {
      const summary = await report();
      expect(summary.months.at(-1).collected).toBe(before.months.at(-1).collected);
      expect(summary.months.at(-2).collected - before.months.at(-2).collected).toBe(103 * 117);
      const records = summary.checks['collected.' + month];
      const read = (offset: number) => request(app).get(path).query({ records, offset }).set(viewer.h);
      const first = (await read(0).expect(200)).body;
      expect(first.rows).toHaveLength(100);
      expect(first.amount).toBe(summary.months.at(-2).collected);
      const range = (await request(app).get(path).set(viewer.h).query({ records: summary.checks['collected.last3'] }).expect(200)).body;
      expect(range.amount).toBe(summary.months.slice(-3).reduce((sum: number, r: { collected: number }) => sum + r.collected, 0));
      const rows = [...first.rows];
      let next = first.next;
      while (next !== null) {
        const page = (await read(next).expect(200)).body;
        rows.push(...page.rows);
        next = page.next;
      }
      expect(new Set(rows.map(r => r.id)).size).toBe(first.count);
      expect(rows.filter(r => r.customer?.id === accountId)).toHaveLength(103);
      expect(rows.reduce((sum, r) => sum + r.amount, 0)).toBe(first.amount);
      await request(app).get(path).query({ records }).set(bearer(client)).expect(403);
      await request(app).get(path).query({ records: 'bad' }).set(viewer.h).expect(400);
      await db(() => platformPrisma.billingInvoice.update({ where: { id: rows.find(r => r.customer?.id === accountId).id }, data: { paidAmount: 118 } }));
      await read(100).expect(409);
      await db(() => platformPrisma.platformOperator.update({ where: { userId: viewer.userId }, data: { active: false } }));
      await read(0).expect(403);
    } finally {
      await db(() => platformPrisma.billingInvoice.deleteMany({ where: { accountId } }));
    }
  });

  it('includes an unassigned priced plan and matches the state, app and paying rows', async () => {
    const viewer = await staff('READ_ONLY');
    const { accountId } = await company('unassigned');
    const path = '/api/ops/insights';
    await db(async () => {
      await platformPrisma.subscription.deleteMany({ where: { accountId } });
      await platformPrisma.subscription.create({ data: { accountId, status: 'active', periodAmount: 12501, planName: 'Desk' } });
    });
    const summary = (await request(app).get(path).set(viewer.h).expect(200)).body;
    expect(summary.byApp.reduce((n: number, app: { mrr: number }) => n + app.mrr, 0)).toBe(summary.mrr);
    for (const key of ['state.active', 'app.unassigned', 'plan.Desk', 'paying']) {
      const detail = await insightDetail(viewer, summary.checks[key]);
      expect(detail.rows).toContainEqual(expect.objectContaining({ accountId, amount: 12501 }));
      if (key === 'paying') expect(detail.amount).toBe(summary.mrr);
    }
  });
});
