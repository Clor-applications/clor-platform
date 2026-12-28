import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it, vi } from 'vitest';
import sharp from 'sharp';
import request from 'supertest';

/**
 * Customer tickets (Ops plan P1): a customer asks from the Workspace, CLOR
 * answers on the operator console. A member follows their own tickets, the
 * account's owner every ticket of the account; another account sees none.
 * Internal notes never reach the customer, nor their security log.
 */
const mails: Array<{ key: string; to: string; data: any }> = [];
vi.mock('../services/mailer.js', async (importOriginal) => {
  const real: any = await importOriginal();
  return {
    ...real,
    sendTemplate: async (opts: any) => {
      mails.push({ key: opts.templateKey, to: opts.to, data: opts.data });
      return { status: 'SENT' };
    },
  };
});

const { buildApp } = await import('../app.js');
const { peoplePrisma } = await import('../utils/peoplePrisma.js');
const { platformPrisma } = await import('../utils/platformPrisma.js');
const { outsideTenant } = await import('../utils/tenantScope.js');
const { at, opsKit, rnd } = await import('./opsTestKit.js');

const app = buildApp().listen(0, '127.0.0.1');
afterAll(() => new Promise((done) => app.close(done)));
const { company, staff } = opsKit(app);
const db = <T>(fn: () => Promise<T>) => outsideTenant('test: tickets', fn);
const PASSWORD = 'Passw0rd!23';

/** A plain member of the owner's account, signed in. */
async function member(o: Awaited<ReturnType<typeof company>>) {
  const email = `tk.member.${Date.now()}.${rnd()}@example.com`;
  await request(app).post('/api/account/invitations').set(at(o)).send({ email, accountRole: 'MEMBER', grants: [{ orgId: o.orgId }] }).expect(201);
  const inv = mails.filter((m) => m.key === 'account.invited' && m.to === email).pop();
  const token = new URL(String(inv?.data?.inviteUrl)).searchParams.get('token');
  await request(app).post('/api/invitations/accept').send({ token, fullName: 'Meera Pillai', password: PASSWORD }).expect(200);
  const login = await request(app).post('/api/auth/login').send({ email, password: PASSWORD }).expect(200);
  return { ...o, token: login.body.token, email };
}

const open = (c: any, body: Record<string, unknown> = {}) =>
  request(app).post('/api/support/tickets').set(at(c)).send({ subject: 'Payslips show the wrong month', body: 'Every payslip for October says September at the top.', category: 'PROBLEM', app: 'payroll', ...body });

describe('customer tickets', () => {
  it('only attaches the reviewed company reader totals, returns the same case on retry and restricts access', async () => {
    const c = await company('gate'), other = await company('other'), colleague = await member(c);
    const sup = await staff('SUPPORT'), sales = await staff('SALES'), read = await staff('READ_ONLY');
    const where = { orgId: c.orgId, accountId: c.accountId };
    const device = await peoplePrisma.attendanceDevice.create({ data: {
      ...where, name: 'Chennai gate', serialNumber: 'SECRET-' + rnd(), createdByUserId: c.userId, lastSeenAt: new Date(),
      lastError: 'Forbidden 403 private:123', lastPayload: 'employee 912',
    } });
    const add = (accepted: number) => peoplePrisma.ingestRun.create({ data: {
      ...where, deviceId: device.id, channel: 'AGENT', traceId: 'internal', received: accepted + 3, accepted, rejected: 1, duplicates: 2,
      errorsJson: 'employee 912', sourceCount: accepted + 5, setAside: 2,
    } });
    await add(6);
    const preview = async () => {
      const list = (await request(app).get('/api/orgs/' + c.orgId + '/workspace/integrations').set(at(c)).expect(200)).body;
      return list.integrations.find((i: any) => i.key === 'readers').parts[0].help;
    };
    const first = await preview();
    expect(first.report).toMatchObject({ name: 'Chennai gate', company: expect.stringMatching(/Ops Co/), branch: expect.any(String),
      note: 'Access refused', batch: { accepted: 6, received: 9, duplicates: 2, rejected: 1, sourceCount: 11, setAside: 2 } });
    expect(JSON.stringify(first)).not.toMatch(/SECRET|private|employee|internal/);
    const input = { orgId: c.orgId, deviceId: device.id, share: true, version: first.version, engineeringConsent: false,
      body: 'Please check the missing punches.', submissionId: randomUUID() };
    const send = (fields = {}, who = c) => request(app).post('/api/support/reader-ticket').set(at(who)).send({ ...input, ...fields });
    await send({ share: false }).expect(400);
    await send({ report: first.report }).expect(400);
    await send({}, other).expect(403);
    await send({ orgId: other.orgId }, other).expect(409);
    await send({}, colleague).expect(403);
    await add(9);
    await send().expect(409);
    const current = await preview();
    input.version = current.version;
    const results = await Promise.all([send(), send()]);
    expect(results.map(r => r.status).sort()).toEqual([200, 201]);
    const { ticket } = results[0].body;
    expect(results[1].body.ticket).toEqual(ticket);
    await add(12);
    expect((await send().expect(200)).body).toMatchObject({ replayed: true, ticket });
    await send({ engineeringConsent: true }).expect(409);
    expect((await send({ submissionId: randomUUID() }).expect(409)).body).toMatchObject({ code: 'READER_TICKET_EXISTS', ticket });
    const path = '/api/support/tickets/' + ticket.id;
    await request(app).get(path).set(at(other)).expect(404);
    await request(app).get(path).set(at(colleague)).expect(404);
    const customer = (await request(app).get(path).set(at(c)).expect(200)).body.ticket;
    expect(customer.messages).toHaveLength(1);
    expect(customer.readerReport).toEqual(current.report);
    const second = await request(app).post('/api/auth/setup-company').set('Authorization', 'Bearer ' + c.token)
      .send({ companyName: 'Second company ' + rnd(), state: 'Karnataka' }).expect(200);
    const sibling = at({ ...c, orgId: second.body.company.orgId, branchId: second.body.branch.id });
    expect(second.body.company.orgId).not.toBe(c.orgId);
    const siblingRead = async () => (await request(app).get(path).set(sibling).expect(200)).body.ticket;
    const hidden = await siblingRead();
    expect(hidden.canConfirm).toBe(false);
    expect(hidden).not.toHaveProperty('readerReport');
    expect(JSON.stringify(hidden)).not.toContain('Chennai gate');
    await request(app).post(path + '/solved').set(sibling).send({ reviewedAt: hidden.updatedAt }).expect(403);
    expect((await siblingRead()).status).toBe('OPEN');
    const comment = await request(app).post(path + '/reply').set(sibling)
      .send({ body: 'Please ask our reporting office to check.', reviewedAt: hidden.updatedAt }).expect(200);
    expect(comment.body.ticket.canConfirm).toBe(false);
    expect(comment.body.ticket).not.toHaveProperty('readerReport');
    const original = (await request(app).get(path).set(at(c)).expect(200)).body.ticket;
    expect(original.readerReport).toEqual(current.report);
    expect(customer.engineeringConsentAt).toBeNull();
    const list = (await request(app).post('/api/support/tickets/search').set(at(c)).send({}).expect(200)).body;
    expect(JSON.stringify(list)).not.toContain('Chennai gate');
    const staffPath = '/api/ops/tickets/' + ticket.id;
    const detail = (await request(app).get(staffPath).set(sup.h).expect(200)).body.ticket;
    expect(detail.readerReport).toEqual(current.report);
    expect(JSON.stringify(detail)).not.toContain(device.id);
    expect(JSON.stringify(detail)).not.toContain(current.version);
    for (const role of [read, sales]) expect((await request(app).get(staffPath).set(role.h).expect(200)).body.ticket).not.toHaveProperty('readerReport');
    await request(app).post(staffPath + '/engineering').set(sup.h).send({ symptom: 'SYNC', reviewedAt: detail.updatedAt }).expect(403);
    const status = (value: string) => request(app).patch(staffPath).set(sup.h).send({ status: value });
    await status('CLOSED').expect(409);
    await status('SOLVED').expect(409);
    await request(app).post(staffPath + '/reply').set(sup.h).send({ body: 'Issue resolved.', solve: true }).expect(409);
    const reply = await request(app).post(path + '/reply').set(at(c)).send({ body: 'The office has checked power.', reviewedAt: original.updatedAt }).expect(200);
    expect(reply.body.ticket.readerReport).toEqual(current.report);
    const ask = (reviewedAt: string) => request(app).post(staffPath + '/reply').set(sup.h)
      .send({ body: 'Check the original register.', requestCheck: true, reviewedAt });
    const pending = (await ask(reply.body.ticket.updatedAt).expect(200)).body.ticket;
    expect(pending.readerReport).toEqual(current.report);
    const pendingElsewhere = await siblingRead();
    await request(app).post(path + '/check').set(sibling).send({ result: 'PASSED', reviewedAt: pendingElsewhere.updatedAt }).expect(403);
    await request(app).post(path + '/check').set(sibling).send({ result: 'FAILED', reviewedAt: pendingElsewhere.updatedAt }).expect(403);
    expect((await siblingRead()).checkState).toBe('PENDING');
    const check = (result: string, reviewedAt: string) => request(app).post(path + '/check').set(at(c)).send({ result, reviewedAt });
    const failed = (await check('FAILED', pending.updatedAt).expect(200)).body.ticket;
    expect(failed).toMatchObject({ status: 'OPEN', readerReport: current.report });
    await status('CLOSED').expect(409);
    const retry = (await ask(failed.updatedAt).expect(200)).body.ticket;
    const passed = (await check('PASSED', retry.updatedAt).expect(200)).body.ticket;
    expect(passed).toMatchObject({ id: ticket.id, status: 'SOLVED', readerReport: current.report });
    await status('CLOSED').expect(200);
  });

  it('saves each customer send once, even after a later reply or a change of access', async () => {
    const owner = await company('receipt'), other = await company('other'), colleague = await member(owner);
    const submissionId = randomUUID();
    await open(owner, { submissionId: 'invalid' }).expect(400);
    const attempts = await Promise.all([open(owner, { submissionId }), open(owner, { submissionId })]);
    expect(attempts.map(a => a.status).sort()).toEqual([200, 201]);
    const ticket = attempts[0].body.ticket;
    expect(attempts[1].body.ticket.id).toBe(ticket.id);
    expect(ticket.messages).toHaveLength(1);
    expect(JSON.stringify(ticket)).not.toMatch(/submissionHash|submissionId/);
    await open(owner, { submissionId, urgent: true }).expect(409);
    await open(owner, { submissionId, subject: 'Different ticket' }).expect(409);
    const unrelated = (await open(other, { submissionId }).expect(201)).body.ticket;
    expect(unrelated.id).not.toBe(ticket.id);
    const reply = (user: typeof owner, id: string, data: object) =>
      request(app).post('/api/support/tickets/' + id + '/reply').set(at(user)).send(data);
    const data = { submissionId: randomUUID(), body: 'Still not working', reviewedAt: ticket.updatedAt };
    const both = await Promise.all([reply(owner, ticket.id, data).expect(200), reply(owner, ticket.id, data).expect(200)]);
    expect(both.filter(r => r.body.replayed)).toHaveLength(1);
    expect(both[0].body.ticket.messages).toHaveLength(2);
    await reply(owner, ticket.id, { ...data, body: 'Changed message' }).expect(409);
    await reply(owner, ticket.id, { ...data, submissionId: randomUUID() }).expect(409);
    await reply(colleague, ticket.id, data).expect(404);
    await reply(other, ticket.id, data).expect(404);
    await db(() => platformPrisma.supportTicket.update({ where: { id: ticket.id }, data: { status: 'CLOSED' } }));
    expect((await reply(owner, ticket.id, data).expect(200)).body.ticket.status).toBe('CLOSED');
    expect((await open(owner, { submissionId }).expect(200)).body.ticket).toMatchObject({ id: ticket.id, status: 'CLOSED' });
    expect(await db(() => platformPrisma.supportTicket.count({ where: { accountId: owner.accountId } }))).toBe(1);
    const privateCase = (await open(colleague).expect(201)).body.ticket;
    const answer = { submissionId: randomUUID(), body: 'An owner replied.' };
    await reply(owner, privateCase.id, answer).expect(200);
    await db(() => platformPrisma.accountMembership.update({ where: { accountId_userId: { accountId: owner.accountId, userId: owner.userId } }, data: { role: 'MEMBER' } }));
    await reply(owner, privateCase.id, answer).expect(404);
  }, 90000);

  it('replays notes and replies without a second email, template use, status change or staff audit entry', async () => {
    const owner = await company('message'), support = await staff('SUPPORT'), reader = await staff('READ_ONLY');
    const t = (await open(owner).expect(201)).body.ticket;
    const op = support.userId;
    const saved = await db(() => platformPrisma.supportSavedReply.create({ data: {
      title: rnd(), body: 'Please check the date.', createdByUserId: op, updatedByUserId: op,
    } }));
    const send = (data: object, who = support) => request(app).post('/api/ops/tickets/' + t.id + '/reply').set(who.h).send(data);
    const note = { body: 'Private staff instructions', internal: true, submissionId: randomUUID(), reviewedAt: t.updatedAt };
    await send(note).expect(200);
    expect((await send(note).expect(200)).body.replayed).toBe(true);
    await send({ ...note, internal: false }).expect(409);
    const reply = { body: saved.body, savedReplyId: saved.id, submissionId: randomUUID(), requestCheck: true, reviewedAt: t.updatedAt };
    const sent = await Promise.all([send(reply).expect(200), send(reply).expect(200)]);
    expect(sent.filter(r => r.body.replayed)).toHaveLength(1);
    expect(sent.find(r => r.body.replayed)!.body.told).toBeNull();
    expect(sent[0].body.ticket.messages).toHaveLength(3);
    await send(reply, reader).expect(403);
    await send({ ...reply, requestCheck: false }).expect(409);
    await request(app).post('/api/support/tickets/' + t.id + '/reply').set(at(owner)).send({ body: 'Still investigating.' }).expect(200);
    const latest = (await send(reply).expect(200)).body.ticket;
    expect(latest.status).toBe('OPEN');
    expect(latest.messages).toHaveLength(4);
    expect(JSON.stringify(latest)).not.toMatch(/submissionHash|submissionId/);
    expect(mails.filter(m => m.key === 'support.ticket_reply' && m.data.ticket === t.code)).toHaveLength(1);
    expect((await db(() => platformPrisma.supportSavedReply.findUniqueOrThrow({ where: { id: saved.id } }))).usedCount).toBe(1);
    expect(await db(() => platformPrisma.operatorAuditEvent.count({ where: {
      operatorUserId: op, action: { in: ['TICKET_NOTE', 'TICKET_REPLIED'] }, targetAccountId: owner.accountId,
    } }))).toBe(2);
    const visible = (await request(app).get('/api/support/tickets/' + t.id).set(at(owner)).expect(200)).body.ticket;
    expect(JSON.stringify(visible)).not.toContain(note.body);
  }, 90000);

  it('finds old replies, scopes every count and separates exact ticket codes from other subjects', async () => {
    const owner = await company('tkhistory'), other = await company('tkseparate'), colleague = await member(owner);
    const reader = await staff('READ_ONLY');
    const { accountId, userId } = owner;
    const oldest = (await open(colleague, { subject: 'Check 75%_rate for June' }).expect(201)).body.ticket;
    const number = Number(oldest.code.slice(2));
    const updatedAt = new Date();
    await db(() => platformPrisma.supportTicket.update({ where: { id: oldest.id },
      data: { status: 'WAITING', followUpAction: 'Internal note', updatedAt: new Date(+updatedAt - 86400000) } }));
    await db(() => platformPrisma.supportTicket.createMany({ data: Array.from({ length: 101 }, (_, i) => ({
      accountId, openedByUserId: userId, subject: i ? 'Reference ' + oldest.code + ' for June' : 'Check 750 rate for June',
      status: i ? 'CLOSED' : 'SOLVED', updatedAt,
    })) }));
    const path = '/api/support/tickets/search';
    const search = (who: typeof owner, data: object) => request(app).post(path).set(at(who)).send(data);
    for (const bad of [{ pageSize: 1000 }, { page: -1 }, { page: 0.5 }, { q: 'a'.repeat(161) }, { view: 'private' }, { accountId }, { openedByUserId: userId }]) {
      await search(other, bad).expect(400);
    }
    const first = await search(owner, {}).expect(200);
    expect(first.headers['cache-control']).toContain('no-store');
    expect(first.body).toMatchObject({ wholeAccount: true, page: 0, total: 102, pageSize: 25,
      counts: { OPEN: 0, WAITING: 1, SOLVED: 1, CLOSED: 100 } });
    const ids = first.body.tickets.map(t => t.id);
    for (let page = 1; page <= 4; page++) {
      const result = (await search(owner, { page }).expect(200)).body;
      ids.push(...result.tickets.map(t => t.id));
    }
    expect(ids).toHaveLength(102);
    expect(new Set(ids).size).toBe(102);
    expect(ids.at(-1)).toBe(oldest.id);
    expect((await search(owner, { page: 5 }).expect(200)).body).toMatchObject({ total: 102, tickets: [] });
    expect((await search(owner, { view: 'done' }).expect(200)).body.total).toBe(101);
    expect((await search(owner, { pageSize: 100, page: 1 }).expect(200)).body.tickets).toHaveLength(2);
    for (const filters of [{ view: 'waiting' }, { q: '75%_' }, { q: 't ' + number }, { q: oldest.code }, { view: 'open', q: 'JUNE' }]) {
      const result = (await search(owner, filters).expect(200)).body;
      expect(result).toMatchObject({ total: 1, tickets: [{ id: oldest.id, code: oldest.code, status: 'WAITING' }] });
      expect(Object.keys(result.tickets[0]).sort()).toEqual(['app', 'checkState', 'code', 'id', 'openedBy', 'status', 'subject', 'updatedAt']);
    }
    expect((await search(colleague, {}).expect(200)).body).toMatchObject({ wholeAccount: false, total: 1, counts: { CLOSED: 0 } });
    const noMatch = { total: 0, tickets: [], counts: { WAITING: 0, OPEN: 0, CLOSED: 0, SOLVED: 0 } };
    expect((await search(other, { q: oldest.code }).expect(200)).body).toMatchObject(noMatch);
    await db(() => platformPrisma.accountMembership.update({ where: { accountId_userId: { accountId, userId } }, data: { role: 'MEMBER' } }));
    expect((await search(owner, { q: oldest.code }).expect(200)).body).toMatchObject({ ...noMatch, wholeAccount: false });
    await db(() => platformPrisma.supportTicket.update({ where: { id: oldest.id }, data: { status: 'CLOSED' } }));
    const ops = (status: string) => request(app).get('/api/ops/tickets').query({ q: oldest.code, status, page: 0 }).set(reader.h).expect(200);
    expect((await ops('active')).body.total).toBe(0);
    expect((await ops('all')).body).toMatchObject({ total: 1, tickets: [{ code: oldest.code, id: oldest.id }] });
    const lookup = (q: string) => request(app).get('/api/ops/search').query({ q });
    await lookup(oldest.code).set(at(other)).expect(403);
    expect((await lookup(oldest.code).set(reader.h).expect(200)).body.ticket).toEqual({ code: oldest.code, id: oldest.id, status: 'CLOSED' });
    expect((await lookup('T-99999999999999').set(reader.h).expect(200)).body.ticket).toBeNull();
  }, 90000);

  it('finds a renamed payment case beyond the list and keeps concurrent submissions on one ticket', async () => {
    const { createDraft, issueInvoice } = await import('../billing/invoices.js');
    const owner = await company('tkpay');
    const other = await company('tkother');
    const plain = await member(owner);
    const support = await staff('SUPPORT');
    const { accountId, userId } = owner;
    const draft = await createDraft({ accountId, lines: [{ description: 'CLOR Books', quantity: 1, unitAmount: 100000 }] }, null);
    const path = '/api/support/payment-ticket/' + draft.id;
    const fields = { billingInvoiceId: draft.id, category: 'BILLING', app: null, body: 'Please confirm my payment.' };
    await request(app).get(path).set(at(owner)).expect(404);
    await open(owner, fields).expect(404);
    const inv = await issueInvoice(draft.id, null);
    await request(app).get(path).set(at(other)).expect(404);
    await open(other, fields).expect(404);
    await request(app).get(path).set(at(plain)).expect(403);
    await open(plain, fields).expect(403);
    await open(owner, { ...fields, category: 'OTHER' }).expect(400);
    const initial = await request(app).get(path).set(at(owner)).expect(200);
    expect(initial.headers['cache-control']).toContain('no-store');
    expect(initial.body).toEqual({ id: draft.id, number: inv.number, ticket: null });

    const results = await Promise.all(['Did my payment arrive?', 'My bank shows a debit'].map(subject => open(owner, { ...fields, subject })));
    expect(results.map(r => r.status).sort()).toEqual([201, 409]);
    const { id, code } = results.find(r => r.status === 201)!.body.ticket;
    const summary = { id, code, status: 'OPEN' };
    expect(results.find(r => r.status === 409)!.body).toMatchObject({ code: 'PAYMENT_TICKET_EXISTS', ticket: summary });
    const saved = await db(() => platformPrisma.supportTicket.findMany({ where: { accountId, billingInvoiceId: draft.id }, include: { messages: true } }));
    expect(saved).toHaveLength(1);
    expect(saved[0].messages).toHaveLength(1);
    expect((await request(app).get('/api/ops/tickets/' + id).set(support.h).expect(200)).body.ticket.billingInvoiceNumber).toBe(inv.number);
    await db(() => platformPrisma.supportTicket.createMany({ data: Array.from({ length: 101 }, (_, i) => ({
      accountId, openedByUserId: userId, subject: 'Another question ' + i, status: 'CLOSED', createdAt: new Date(Date.now() - 86400000),
    })) }));
    const list = (await request(app).get('/api/support/tickets').set(at(owner)).expect(200)).body.tickets;
    expect(list).toHaveLength(100);
    expect(list.map((t: any) => t.id)).not.toContain(id);
    expect((await request(app).get(path).set(at(owner)).expect(200)).body.ticket).toEqual(summary);
    await db(() => platformPrisma.supportTicket.update({ where: { id }, data: { status: 'SOLVED' } }));
    await open(owner, fields).expect(409);
    await db(() => platformPrisma.supportTicket.update({ where: { id }, data: { status: 'CLOSED' } }));
    const next = (await open(owner, fields).expect(201)).body.ticket;
    const colleague = await db(() => platformPrisma.user.findUniqueOrThrow({ where: { email: plain.email } }));
    await db(() => platformPrisma.supportTicket.update({ where: { id: next.id }, data: { openedByUserId: colleague.id } }));
    expect((await request(app).get(path).set(at(owner)).expect(200)).body.ticket.id).toBe(next.id);
    await db(() => platformPrisma.accountMembership.update({ where: { accountId_userId: { accountId, userId } }, data: { role: 'BILLING_ADMIN' } }));
    expect((await request(app).get(path).set(at(owner)).expect(200)).body.ticket).toBeNull();
    await request(app).get('/api/support/tickets/' + next.id).set(at(owner)).expect(404);
    const privateTicket = (await open(owner, fields).expect(201)).body.ticket;
    expect((await open(owner, fields).expect(409)).body.ticket.id).toBe(privateTicket.id);
    await db(() => platformPrisma.accountMembership.update({ where: { accountId_userId: { accountId, userId } }, data: { role: 'MEMBER' } }));
    await open(owner, fields).expect(403);
    await request(app).get(path).set(at(owner)).expect(403);
  }, 90_000);

  it('a member opens one; they and the owner see it, another account does not; CLOR staff hear of it', async ({ onTestFinished }) => {
    const o = await company('tko');
    const m = await member(o);
    const sup = await staff('SUPPORT');
    mails.length = 0;
    const r = (await open(m, { requestId: 'req_7Hk2mQ9xLp3vT8wZ', urgent: true }).expect(201)).body.ticket;
    // Keep this urgent ticket out of other tests' shared Ops home queue.
    onTestFinished(async () => {
      await db(() => platformPrisma.supportTicket.delete({ where: { id: r.id } }));
    });
    expect(r.code).toMatch(/^T-\d+$/); /* From 1001 in a migrated database; the test schema is pushed. */
    expect(r).toMatchObject({ status: 'OPEN', app: 'payroll', requestId: 'req_7Hk2mQ9xLp3vT8wZ', openedBy: 'Meera Pillai' });
    await new Promise((x) => setTimeout(x, 300));
    expect(mails.some((x) => x.key === 'support.ticket_opened' && x.to === sup.email)).toBe(true);

    expect((await request(app).get('/api/support/tickets').set(at(m)).expect(200)).body.tickets.map((t: any) => t.id)).toEqual([r.id]);
    const ownerView = (await request(app).get('/api/support/tickets').set(at(o)).expect(200)).body;
    expect(ownerView.wholeAccount).toBe(true);
    expect(ownerView.tickets.map((t: any) => t.id)).toContain(r.id);

    const other = await company('tkx');
    expect((await request(app).get('/api/support/tickets').set(at(other)).expect(200)).body.tickets).toEqual([]);
    await request(app).get(`/api/support/tickets/${r.id}`).set(at(other)).expect(404);

    /* The owner's own ticket is not the member's to read. */
    const mine = (await open(o, { subject: 'Owner question', app: null }).expect(201)).body.ticket;
    await request(app).get(`/api/support/tickets/${mine.id}`).set(at(m)).expect(404);
    for (const [action, choice] of [['engineering-consent', { allow: true }], ['check', { result: 'PASSED' }]] as const) {
      const path = `/api/support/tickets/${mine.id}/${action}`;
      const body = { ...choice, reviewedAt: mine.updatedAt };
      await request(app).post(path).send(body).expect(401);
      await request(app).post(path).set(at(m)).send(body).expect(404);
      await request(app).post(path).set(at(other)).send(body).expect(404);
    }
  }, 90_000);

  it('saves only a shared, re-encoded image and restricts each view and removal to the ticket', async () => {
    const owner = await company('screen');
    const opener = await member(owner);
    const peer = await member(owner);
    const other = await company('other');
    const sup = await staff('SUPPORT');
    const viewer = await staff('READ_ONLY');
    const jpeg = await sharp({ create: { width: 64, height: 32, channels: 3, background: '#1a4' } }).withMetadata().jpeg().toBuffer();
    const photo = Buffer.concat([jpeg, Buffer.from('private trailing content')]).toString('base64');
    const submission = { submissionId: randomUUID(), screenshot: { allow: true, photo } };
    const ticket = (await open(opener, submission).expect(201)).body.ticket;
    expect(ticket).toMatchObject({ hasScreenshot: true, engineeringConsentAt: null });
    const clientPath = '/api/support/tickets/' + ticket.id + '/screenshot';
    const staffPath = '/api/ops/tickets/' + ticket.id + '/screenshot';
    await request(app).get(clientPath).expect(401);
    for (const user of [other, peer]) {
      await request(app).get(clientPath).set(at(user)).expect(404);
      await request(app).delete(clientPath).set(at(user)).expect(404);
    }
    await request(app).get(staffPath).set(viewer.h).expect(403);
    await request(app).get(staffPath).set(at(owner)).expect(403);
    const grant = (await request(app).post('/api/ops/accounts/' + owner.accountId + '/support-grants').set(sup.h)
      .send({ orgId: owner.orgId, reason: 'Customer needs help opening a report' }).expect(201)).body.grant;
    await request(app).post('/api/orgs/' + owner.orgId + '/support-grants/' + grant.id + '/approve').set(at(owner)).send({}).expect(200);
    const visitor = { ...owner, token: sup.token };
    await request(app).get(clientPath).set(at(visitor)).expect(403);
    await request(app).delete(clientPath).set(at(visitor)).expect(403);
    await open(visitor, { screenshot: { allow: true, photo } }).expect(403);
    const viewed = await request(app).get(staffPath).set(sup.h).expect(200);
    expect(viewed.headers['cache-control']).toContain('no-store');
    const bytes = Buffer.from(viewed.body.photo, 'base64');
    expect(bytes.includes('private trailing content')).toBe(false);
    expect((await sharp(bytes).metadata()).exif).toBeUndefined();
    for (const user of [opener, owner]) {
      const view = await request(app).get(clientPath).set(at(user)).expect(200);
      expect(view.headers['cache-control']).toContain('no-store');
      expect(view.body.photo).toBe(viewed.body.photo);
    }
    const audit = await db(() => platformPrisma.operatorAuditEvent.findFirstOrThrow({
      where: { operatorUserId: sup.userId, action: 'TICKET_SCREENSHOT_VIEWED' },
    }));
    expect(audit.detail).toEqual({ ticketId: ticket.id });
    const clientList = await request(app).get('/api/support/tickets').set(at(owner)).expect(200);
    const staffView = await request(app).get('/api/ops/tickets/' + ticket.id).set(sup.h).expect(200);
    expect(staffView.body.ticket.hasScreenshot).toBe(true);
    const copies = JSON.stringify([mails, clientList.body, staffView.body, ticket]);
    expect(copies).not.toContain(photo);
    expect(copies).not.toContain(viewed.body.photo);
    await request(app).delete(clientPath).set(at(opener)).expect(200);
    const retry = (await open(opener, submission).expect(200)).body;
    expect(retry).toMatchObject({ replayed: true, ticket: { id: ticket.id, hasScreenshot: false } });
    await request(app).get(staffPath).set(sup.h).expect(404);
    await request(app).get(clientPath).set(at(owner)).expect(404);
    const saved = (await request(app).get('/api/support/tickets/' + ticket.id).set(at(owner)).expect(200)).body.ticket;
    expect(saved.hasScreenshot).toBe(false);
    expect(saved.messages).toEqual(ticket.messages);
  }, 90_000);

  it('rejects missing permission, unsafe formats, damaged images and excessive dimensions without creating a ticket', async () => {
    const owner = await company('invalidshot');
    const large = await sharp({ create: { width: 2049, height: 10, channels: 3, background: 'white' } }).jpeg().toBuffer();
    for (const screenshot of [
      { photo: 'AAAA' }, { photo: 'AAAA', allow: false }, { photo: 'A'.repeat(819204), allow: true },
      ...['/9j/AA==', 'notbase64', Buffer.from('<svg/>').toString('base64'), large.toString('base64')].map(photo => ({ photo, allow: true })),
    ]) await open(owner, { screenshot }).expect(400);
    expect((await request(app).get('/api/support/tickets').set(at(owner)).expect(200)).body.tickets).toEqual([]);
  });

  it('checks what is typed: a short subject, an error code that is not one', async () => {
    const o = await company('tkv');
    expect((await open(o, { subject: 'Hi' }).expect(400)).body.error).toMatch(/few words/);
    expect((await open(o, { requestId: 'hello world!' }).expect(400)).body.error).toMatch(/error code/);
    await open(o, { requestId: '' }).expect(201);
  });

  it('CLOR answers: the customer is told by email, sees "CLOR support", never the internal note; a reply opens it again', async () => {
    const o = await company('tkr');
    const sup = await staff('SUPPORT');
    const t = (await open(o).expect(201)).body.ticket;

    await request(app).post(`/api/ops/tickets/${t.id}/reply`).set(sup.h).send({ body: 'Looks like the payslip template, checking.', internal: true }).expect(200);
    mails.length = 0;
    const replied = (await request(app).post(`/api/ops/tickets/${t.id}/reply`).set(sup.h).send({ body: 'Fixed. Please download the payslips again.', solve: true }).expect(200)).body;
    expect(replied.ticket).toMatchObject({ status: 'SOLVED', assignedTo: { id: sup.userId } });
    expect(replied.ticket.messages.map((x: any) => x.internal)).toEqual([false, true, false]);
    expect(mails.find((x) => x.key === 'support.ticket_reply')).toMatchObject({ to: o.email, data: { reply: 'Fixed. Please download the payslips again.' } });

    const seen = (await request(app).get(`/api/support/tickets/${t.id}`).set(at(o)).expect(200)).body.ticket;
    expect(seen.status).toBe('SOLVED');
    expect(seen.messages).toHaveLength(2);
    expect(seen.messages[1]).toMatchObject({ fromStaff: true, author: 'CLOR support' });
    expect(JSON.stringify(seen)).not.toMatch(/checking|payslip template|assignedTo/);

    const again = (await request(app).post(`/api/support/tickets/${t.id}/reply`).set(at(o)).send({ body: 'Still September on two of them.' }).expect(200)).body.ticket;
    expect(again.status).toBe('OPEN');

    /* None of it is in the customer's security activity. */
    const events = await db(() => platformPrisma.authEvent.findMany({ where: { accountId: o.accountId, eventType: { startsWith: 'OPERATOR_TICKET' } } }));
    expect(events).toHaveLength(0);
  }, 60_000);

  it('only Support changes tickets, with a fresh code; read-only staff can read', async () => {
    const o = await company('tkp');
    const t = (await open(o).expect(201)).body.ticket;
    const ro = await staff('READ_ONLY');
    const sup = await staff('SUPPORT');
    const list = (await request(app).get('/api/ops/tickets').set(ro.h).expect(200)).body;
    expect(list.tickets.map((x: any) => x.id)).toContain(t.id);
    expect(list.counts.open).toBeGreaterThan(0);
    await request(app).post(`/api/ops/tickets/${t.id}/reply`).set(ro.h).send({ body: 'x' }).expect(403);
    await request(app).patch(`/api/ops/tickets/${t.id}`).set(ro.h).send({ priority: 'HIGH' }).expect(403);
    /* No step-up token: refused. */
    const bare = { Authorization: sup.h.Authorization };
    expect((await request(app).patch(`/api/ops/tickets/${t.id}`).set(bare).send({ priority: 'HIGH' }).expect(403)).body.code).toBe('STEP_UP_REQUIRED');

    const changed = (await request(app).patch(`/api/ops/tickets/${t.id}`).set(sup.h).send({ priority: 'HIGH', assignedOperatorId: sup.userId }).expect(200)).body.ticket;
    expect(changed).toMatchObject({ priority: 'HIGH', assignedTo: { id: sup.userId } });
    await request(app).patch(`/api/ops/tickets/${t.id}`).set(sup.h).send({ assignedOperatorId: o.userId }).expect(400);
    const queue = (query: object) => request(app).get('/api/ops/tickets').query({ q: t.code, page: 0, ...query }).set(sup.h).expect(200);
    expect((await queue({ attention: '1' })).body.total).toBe(0);
    expect((await queue({ mine: '1' })).body.total).toBe(1);
    expect((await queue({ mine: '1', page: 1 })).body.tickets).toHaveLength(0);
    const found = (await request(app).get('/api/ops/tickets').query({ q: t.code }).set(ro.h).expect(200)).body.tickets;
    expect(found.map((x: any) => x.id)).toEqual([t.id]);

    /* Closed is final for the customer. */
    await request(app).patch(`/api/ops/tickets/${t.id}`).set(sup.h).send({ status: 'CLOSED' }).expect(200);
    expect((await request(app).post(`/api/support/tickets/${t.id}/reply`).set(at(o)).send({ body: 'one more thing' }).expect(409)).body.error).toMatch(/closed/);
  }, 60_000);

  it('the customer can say it is solved', async () => {
    const o = await company('tks');
    const t = (await open(o).expect(201)).body.ticket;
    expect((await request(app).post(`/api/support/tickets/${t.id}/solved`).set(at(o)).expect(200)).body.ticket.status).toBe('SOLVED');
  });
});

describe('Support handover and recovery', () => {
  it('requires permission, shares only a short-lived report and keeps the customer conversation private', async () => {
    const { generateKeyPairSync } = await import('node:crypto');
    const jwt = (await import('jsonwebtoken')).default;
    const keys = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const a = await company('report'), b = await company('other'), op = await staff('SUPPORT'), viewer = await staff('READ_ONLY');
    const photo = (await sharp({ create: { width: 28, height: 18, channels: 3, background: 'white' } }).jpeg().toBuffer()).toString('base64');
    const from = (await open(a, { requestId: 'sample-error-100', engineeringConsent: true, screenshot: { allow: true, photo } }).expect(201)).body.ticket;
    expect(from.hasScreenshot).toBe(true);
    const other = (await open(b).expect(201)).body.ticket;
    const prepare = (t: any, h = op.h) => request(app).post('/api/ops/tickets/' + t.id + '/engineering').set(h)
      .send({ symptom: 'RESULT', reviewedAt: t.updatedAt });
    await prepare(other).expect(403);
    await prepare(from, viewer.h).expect(403);
    await prepare(from, { Authorization: op.h.Authorization } as typeof op.h).expect(403);
    await request(app).get('/api/support/tickets/' + from.id).set(at(b)).expect(404);
    await request(app).get('/api/support/tickets/' + other.id).set(at(a)).expect(404);
    try {
      vi.stubEnv('CONSOLE_GRANT_PRIVATE_KEY', '');
      await prepare(from).expect(503);
      vi.stubEnv('CONSOLE_GRANT_PRIVATE_KEY', keys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString());
      const { handover, expiresAt } = (await prepare(from).expect(200)).body;
      const report = jwt.verify(handover, keys.publicKey, { algorithms: ['ES256'], audience: 'clor-console-support', issuer: 'clor-api' }) as any;
      expect(Date.parse(expiresAt)).toBe(report.exp * 1000);
      expect(report).toEqual({ code: from.code, app: 'payroll', symptom: 'RESULT', requestId: from.requestId,
        reportedAt: Date.parse(from.createdAt), iat: expect.any(Number), exp: report.iat + 600, iss: 'clor-api', aud: 'clor-console-support' });
      expect(() => jwt.verify(handover, keys.publicKey, { audience: 'clor-console' })).toThrow();
      await prepare(from).expect(409);
      const seen = (await request(app).get('/api/support/tickets/' + from.id).set(at(a)).expect(200)).body.ticket;
      expect(seen).not.toHaveProperty('handoverAt');
      expect(seen).not.toHaveProperty('handover');
      const choice = (reviewedAt: string, allow: boolean, user = a) => request(app).post('/api/support/tickets/' + from.id + '/engineering-consent')
        .set(at(user)).send({ allow, reviewedAt });
      await choice(seen.updatedAt, false, b).expect(404);
      await choice(from.updatedAt, false).expect(409);
      const stopped = (await choice(seen.updatedAt, false).expect(200)).body.ticket;
      expect(stopped.engineeringConsentAt).toBeNull();
      await prepare(stopped).expect(403);
      const allowed = (await choice(stopped.updatedAt, true).expect(200)).body.ticket;
      await prepare(allowed).expect(200);
    } finally { vi.unstubAllEnvs(); }
  });

  it('recovers the original check once after a lost response and never applies it to a later attempt', async () => {
    const c = await company('result'), other = await company('other'), op = await staff('SUPPORT');
    const t = (await open(c).expect(201)).body.ticket;
    const path = '/api/support/tickets/' + t.id;
    const ops = '/api/ops/tickets/' + t.id;
    const ask = async (reviewedAt: string) => (await request(app).post(ops + '/reply').set(op.h)
      .send({ requestCheck: true, reviewedAt, body: 'Check the month shown on the existing payslip.' }).expect(200)).body.ticket;
    const attempt = await ask(t.updatedAt);
    const original = { result: 'FAILED', reviewedAt: attempt.updatedAt, note: 'Month still missing', submissionId: randomUUID() };
    const send = (patch = {}, user = c) => request(app).post(path + '/check').set(at(user)).send({ ...original, ...patch });
    const results = await Promise.all([send().expect(200), send().expect(200)]);
    expect(results.filter(r => r.body.replayed)).toHaveLength(1);
    const failed = results[0].body.ticket;
    expect(failed.checkState).toBe('FAILED');
    await send({ note: 'Different text' }).expect(409);
    await send({ result: 'PASSED' }).expect(409);
    await send({}, other).expect(404);
    const next = await ask(failed.updatedAt);
    const latest = (await send().expect(200)).body;
    expect(latest).toMatchObject({ replayed: true, ticket: { updatedAt: next.updatedAt, checkState: 'PENDING' } });
    expect(latest.ticket.messages.filter(m => m.body.includes(original.note))).toHaveLength(1);
    expect(JSON.stringify(latest)).not.toMatch(/submissionHash|submissionId/);
    const passed = { submissionId: randomUUID(), reviewedAt: next.updatedAt, note: '', result: 'PASSED' };
    await send(passed).expect(200);
    await request(app).patch(ops).set(op.h).send({ status: 'OPEN' }).expect(200);
    const recovered = (await send(passed).expect(200)).body;
    expect(recovered).toMatchObject({ replayed: true, ticket: { status: 'OPEN', checkState: null, checkedAt: null, checkRequestedAt: null } });
    expect(recovered.ticket.messages.filter(m => m.body.includes('works now'))).toHaveLength(1);
  });

  it('shows current failed checks and questions in the right queues, clearing confirmation when staff reopen', async () => {
    const c = await company('followup'), op = await staff('SUPPORT'), viewer = await staff('READ_ONLY');
    const t = (await open(c).expect(201)).body.ticket;
    const client = '/api/support/tickets/' + t.id;
    const ops = '/api/ops/tickets/' + t.id;
    const list = async (status: string) => (await request(app).get('/api/ops/tickets').set(viewer.h)
      .query({ status, accountId: c.accountId, page: 0, q: t.code }).expect(200)).body;
    const queue = async () => (await request(app).get('/api/ops/my-work').set(op.h)
      .query({ accountId: c.accountId, view: 'mine' }).expect(200)).body.items;
    const history = async () => (await request(app).post('/api/support/tickets/search').set(at(c)).send({ q: t.code }).expect(200)).body.tickets;
    const reply = async (requestCheck: boolean, reviewedAt: string) => (await request(app).post(ops + '/reply').set(op.h)
      .send({ body: 'Please look again at the original task.', requestCheck, reviewedAt }).expect(200)).body.ticket;
    await reply(true, t.updatedAt);
    const pending = (await request(app).post(client + '/reply').set(at(c)).send({ body: 'Where should I look?' }).expect(200)).body.ticket;
    expect((await list('pending-checks')).tickets).toMatchObject([{ id: t.id, status: 'OPEN', checkState: 'PENDING' }]);
    expect((await list('failed-checks')).total).toBe(0);
    expect(await queue()).toMatchObject([{ checkState: 'PENDING', waiting: false }]);
    expect(await history()).toMatchObject([{ checkState: 'PENDING' }]);
    const failed = (await request(app).post(client + '/check').set(at(c)).send({ result: 'FAILED', reviewedAt: pending.updatedAt }).expect(200)).body.ticket;
    expect((await list('failed-checks')).tickets).toMatchObject([{ id: t.id }]);
    expect((await list('pending-checks')).total).toBe(0);
    expect(await queue()).toMatchObject([{ checkState: 'FAILED', waiting: false }]);
    expect(await history()).toMatchObject([{ checkState: 'FAILED' }]);
    const passed = (await request(app).post(client + '/check').set(at(c)).send({ result: 'PASSED', reviewedAt: failed.updatedAt }).expect(200)).body.ticket;
    expect((await list('failed-checks')).total).toBe(0);
    expect(await queue()).toEqual([]);
    expect(await reply(false, passed.updatedAt)).toMatchObject({ status: 'WAITING', checkState: null, checkRequestedAt: null, checkedAt: null });
  });

  it('keeps a failed check active until the customer verifies recovery, with one outcome per attempt', async () => {
    const c = await company('retest'), other = await company('elsewhere'), op = await staff('SUPPORT');
    const t = (await open(c).expect(201)).body.ticket;
    const ops = '/api/ops/tickets/' + t.id;
    const client = '/api/support/tickets/' + t.id;
    const ask = (reviewedAt: string) => request(app).post(ops + '/reply').set(op.h)
      .send({ body: 'View the original payslip and check the month.', requestCheck: true, reviewedAt });
    const check = (reviewedAt: string, result: string, user = c) => request(app).post(client + '/check').set(at(user)).send({ reviewedAt, result });
    const first = (await ask(t.updatedAt).expect(200)).body.ticket;
    expect(first).toMatchObject({ checkState: 'PENDING', status: 'WAITING' });
    await ask(t.updatedAt).expect(409);
    await check(first.updatedAt, 'PASSED', other).expect(404);
    await request(app).post(client + '/solved').set(at(c)).send({}).expect(409);
    const failed = (await check(first.updatedAt, 'FAILED').expect(200)).body.ticket;
    expect(failed).toMatchObject({ checkState: 'FAILED', status: 'OPEN' });
    expect(failed.messages.at(-1).body).toContain('still fails');
    await check(first.updatedAt, 'PASSED').expect(409);
    for (const status of ['SOLVED', 'CLOSED', 'WAITING']) await request(app).patch(ops).set(op.h).send({ status }).expect(409);
    await request(app).post(ops + '/reply').set(op.h).send({ body: 'Closing', solve: true }).expect(409);
    await request(app).post(ops + '/reply').set(op.h).send({ body: 'Private investigation', internal: true }).expect(200);
    const queue = async () => (await request(app).get('/api/ops/my-work').query({ accountId: c.accountId, view: 'mine' }).set(op.h).expect(200)).body;
    expect((await queue()).total).toBe(1);
    const second = (await ask(failed.updatedAt).expect(200)).body.ticket;
    const outcomes = await Promise.all([check(second.updatedAt, 'PASSED'), check(second.updatedAt, 'PASSED')]);
    expect(outcomes.map(r => r.status).sort()).toEqual([200, 409]);
    const confirmed = outcomes.find(r => r.status === 200)!.body.ticket;
    expect(confirmed).toMatchObject({ code: t.code, status: 'SOLVED', checkState: 'PASSED' });
    expect(JSON.stringify(confirmed)).not.toContain('Private investigation');
    expect(confirmed.messages.filter((m: any) => m.body.includes('works now'))).toHaveLength(1);
    expect((await queue()).total).toBe(0);
    await request(app).post(client + '/reply').set(at(c)).send({ body: 'A different issue with the same report' }).expect(200);
    await request(app).patch(ops).set(op.h).send({ status: 'CLOSED', reviewedAt: confirmed.updatedAt }).expect(409);
    expect((await queue()).total).toBe(1);
  });
});
