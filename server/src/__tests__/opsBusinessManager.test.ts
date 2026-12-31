import { afterAll, expect, it } from 'vitest';
import request from 'supertest';
import { buildApp } from '../app.js';
import { platformPrisma as db } from '../utils/platformPrisma.js';
import { addDays, istDate } from '../utils/istDate.js';
import { at, bearer, opsKit, rnd } from './opsTestKit.js';

const app = buildApp().listen(0, '127.0.0.1');
afterAll(() => new Promise(done => app.close(done)));
const { staff, company } = opsKit(app);
const base = '/api/ops/assistants/';
const tomorrow = addDays(istDate(new Date()), 1);

it('keeps marketing aggregate-only and demo booking owner-reviewed, scoped and versioned', async () => {
  const owner = await staff('SUPER_ADMIN');
  const sales = await staff('SALES');
  const customer = await company('manager');
  const toggle = (open: boolean) => request(app).put('/api/ops/switches/opsCopilots').set(owner.h).send({ open }).expect(200);
  const get = (url: string) => request(app).get(base + url).set(owner.h);
  const revision = async () => (await get('assignments').expect(200)).body.switchRevision;
  const tag = 'clor-books-' + rnd();
  const source = 'linkedin';
  const record = { name: 'PRIVATE', company: 'Pilot client', email: customer.email, apps: ['accounting'], source,
    message: 'PRIVATE_DETAILS', sourceDetail: { utm_campaign: tag, landing: 'PRIVATE_URL' } };
  const lead = await db.demoRequest.create({ data: record });
  const blocked = await db.demoRequest.create({ data: { ...record, note: 'Do not contact' } });
  const other = await db.demoRequest.create({ data: { ...record, assignedToUserId: sales.userId } });
  await db.demoRequest.createMany({ data: [
    { ...record, accountId: customer.accountId, status: 'ACCOUNT_CREATED' },
    { ...record, createdAt: new Date(Date.now() - 12 * 86400000) },
  ] });
  const booking = { assignedToUserId: sales.userId, appointment: { at: tomorrow + 'T15:00:00+05:30', minutes: 30 } };
  const save = (row: typeof lead, assistantRevision: string, headers = owner.h, extra = {}) =>
    request(app).patch('/api/ops/demo-requests/' + row.id).set(headers)
      .send({ ...booking, assistantRevision, reviewedAt: row.updatedAt, ...extra });
  const history = (row: { id: string; updatedAt: Date }, kind = 'sales', headers = owner.h) =>
    request(app).post(base + 'customer-history').set(headers).send({ kind, id: row.id, updatedAt: row.updatedAt });
  try {
    await toggle(false);
    await history(lead).expect(403);
    for (const path of ['marketing?days=7', 'demo-agenda?day=tomorrow']) {
      await get(path).expect(403);
      for (const headers of [sales.h, at(customer)]) await request(app).get(base + path).set(headers).expect(403);
    }
    await toggle(true);
    await get('marketing?days=9').expect(400);
    await get('demo-agenda?day=unknown').expect(400);
    await history(lead, 'sales', sales.h).expect(403);
    await history(lead, 'sales', at(customer)).expect(403);
    await history(other).expect(409);
    // Earlier enquiries can fill the first page, including in a shared test database.
    await db.demoRequest.createMany({ data: Array.from({ length: 6 }, () => ({
      name: 'Earlier', company: 'Other enquiry', email: customer.email, apps: ['accounting'],
      assignedToUserId: owner.userId, followUpAt: new Date(Date.now() - 86400000),
    })) });
    let queue = await get('enquiries?kind=sales').expect(200);
    expect(queue.body.more).toBe(true);
    for (let page = 1; queue.body.more && !queue.body.items.some((item: { id: string }) => item.id === blocked.id); page++) {
      queue = await get('enquiries?kind=sales&page=' + page).expect(200);
      expect(queue.body.page).toBe(page);
    }
    expect(queue.body.items).toContainEqual(expect.objectContaining({ id: blocked.id, held: true }));
    expect(queue.text).not.toMatch(/Do not contact|PRIVATE/);
    await history({ ...lead, updatedAt: new Date(0) }).expect(409);
    expect((await history(blocked).expect(200)).body).toMatchObject({ held: true, next: null });
    await db.operatorAuditEvent.create({ data: { operatorUserId: owner.userId, action: 'DEMO_CALLBACK_RECORDED',
      detail: { demoRequestId: lead.id, note: 'PRIVATE' } } });
    const recent = await history(lead).expect(200);
    expect(recent.body.events).toMatchObject([{ label: 'Call outcome recorded' }]);
    expect(recent.text).not.toMatch(/PRIVATE|@|Pilot client/);
    const ticket = { accountId: customer.accountId, orgId: customer.orgId, subject: 'PRIVATE', openedByUserId: customer.userId };
    const message = { authorUserId: customer.userId, body: 'PRIVATE' };
    const active = await db.supportTicket.create({ data: { ...ticket, messages: { create: [
      message, { ...message, internal: true, fromStaff: true },
    ] } } });
    const sibling = await db.supportTicket.create({ data: { ...ticket, status: 'SOLVED', app: 'people' } });
    await db.supportTicket.createMany({ data: [{ ...ticket, orgId: null }, { ...ticket, assignedOperatorId: sales.userId }] });
    const timeline = await history(active, 'support').expect(200);
    expect(timeline.headers['cache-control']).toContain('no-store');
    expect(timeline.body.events).toMatchObject([{ label: 'Customer message' }]);
    expect(timeline.body.related).toMatchObject([{ id: sibling.id, product: 'CLOR People' }]);
    expect(timeline.text).not.toMatch(/PRIVATE|@/);
    await history(sibling, 'support').expect(409);
    const old = await revision();
    await toggle(false);
    await save(lead, old).expect(409);
    await toggle(true);
    const current = await revision();
    await save(lead, old).expect(409);
    await save(lead, current, sales.h).expect(403);
    await save(lead, current, bearer(owner)).expect(403);
    await save(lead, current, owner.h, { status: 'CONTACTED' }).expect(400);
    await save(other, current).expect(409);
    await save(blocked, current).expect(409);
    const followUpAt = new Date(addDays(tomorrow, 1) + 'T00:00:00+05:30').toISOString();
    await save(lead, current, owner.h, { followUpAt: null }).expect(400);
    await save(lead, current, owner.h, { followUpAt: booking.appointment.at }).expect(400);
    const result = (await save(lead, current, owner.h, { followUpAt }).expect(200)).body.request;
    expect(result.followUpAt).toBe(followUpAt);
    await history(lead).expect(409);
    expect(result.demoAt).toBe(new Date(booking.appointment.at).toISOString());
    await save(lead, current).expect(409);
    const agenda = await get('demo-agenda?day=tomorrow').expect(200);
    expect(agenda.body.items).toContainEqual(expect.objectContaining({ id: lead.id, products: 'CLOR Books' }));
    expect(agenda.text).not.toMatch(/PRIVATE|@/);
    const report = await get('marketing?days=7').expect(200);
    expect(report.headers['cache-control']).toContain('no-store');
    expect(report.body.rows).toContainEqual({ source, campaign: tag, leads: 4, booked: 1, linked: 1 });
    expect(report.text).not.toMatch(/PRIVATE|@|Pilot client/);
    expect((await get('marketing?days=30').expect(200)).body.rows).toContainEqual(expect.objectContaining({ campaign: tag, leads: 5 }));
    const audit = await db.operatorAuditEvent.findFirst({ where: { operatorUserId: owner.userId, action: 'DEMO_APPOINTMENT' } });
    expect(audit?.detail).toMatchObject({ source: 'ai-manager', demoRequestId: lead.id });
  } finally {
    await toggle(false);
    await db.supportTicket.deleteMany({ where: { accountId: customer.accountId } });
    await db.demoRequest.deleteMany({ where: { email: customer.email } });
  }
}, 60000);
