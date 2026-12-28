import { afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Operator console, Ops P0: the search box on every page (GSTIN and phone
 * too), System health, one customer's connections, the request-ID lookup,
 * and the support actions added with them — unlock a locked-out user, take
 * a lost authenticator off (owner-level staff only), send failed mail again.
 */
const { buildApp } = await import('../app.js');
const { platformPrisma } = await import('../utils/platformPrisma.js');
const { outsideTenant } = await import('../utils/tenantScope.js');
const { workerLines } = await import('../services/ops/systemHealth.js');
const { at, opsKit, lastAudit } = await import('./opsTestKit.js');

const app = buildApp().listen(0, '127.0.0.1');
afterAll(async () => {
  await new Promise((done) => app.close(done));
});
const { company, staff } = opsKit(app);
const db = <T>(fn: () => Promise<T>) => outsideTenant('test: ops health', fn);

describe('operator workflows', () => {
  it('saves one reusable diagnostic summary for operator readers', async () => {
    const support = await staff('SUPPORT');
    const viewer = await staff('READ_ONLY');
    const customer = await company('checks');
    const dir = await mkdtemp(join(tmpdir(), 'clor-ops-checks-'));
    process.env.OPS_PLATFORM_CHECKS_DIR = dir;
    const path = '/api/ops/platform-checks';
    try {
      await request(app).get(path).set(at(customer)).expect(403);
      await request(app).post(path).set(viewer.h).expect(403);
      const run = (await request(app).post(path).set(support.h).expect(201)).body.runs[0];
      expect(run.stores).toEqual({ accounting: true, payroll: true, people: true, platform: true });
      expect(run).toHaveProperty('id');
      expect(Object.keys(run).sort()).toEqual(['at', 'id', 'signals', 'stores', 'workers']);
      expect((await request(app).get(path).set(viewer.h).expect(200)).body.runs).toEqual([run]);
      expect((await request(app).post(path).set(support.h).expect(200)).body).toMatchObject({ reused: true, runs: [run] });
    } finally {
      delete process.env.OPS_PLATFORM_CHECKS_DIR;
      await rm(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it('records a staff-opened ticket once and shows it only within the selected customer account', async () => {
    const support = await staff('SUPPORT');
    const customer = await company('ticket-customer');
    const other = await company('ticket-other');
    const body = { id: randomUUID(), accountId: customer.accountId, subject: 'Follow up on customer support', body: 'We are reviewing the reported issue.', priority: 'HIGH' };
    const route = '/api/ops/tickets';
    await request(app).post(route).set(at(customer)).send(body).expect(403);
    const first = (await request(app).post(route).set(support.h).send(body).expect(201)).body.ticket;
    expect(first).toMatchObject({ id: body.id, priority: 'HIGH', subject: body.subject });
    await request(app).post(route).set(support.h).send(body).expect(200);
    await request(app).post(route).set(support.h).send({ ...body, accountId: other.accountId }).expect(409);
    const seen = await request(app).get('/api/support/tickets/' + first.id).set(at(customer)).expect(200);
    expect(seen.body.ticket.messages).toEqual([expect.objectContaining({ author: 'CLOR support', fromStaff: true, body: body.body })]);
    await request(app).get('/api/support/tickets/' + first.id).set(at(other)).expect(404);
  }, 60_000);
});

describe('the search box', () => {
  it('finds a customer by GSTIN, by phone and by a person’s email; read-only staff can search', async () => {
    const ro = await staff('READ_ONLY');
    const c = await company('srch');
    const gstin = `29AAB${Math.random().toString().slice(2, 6)}C1Z${Math.floor(Math.random() * 9)}`;
    const phone = `98${Math.random().toString().slice(2, 10)}`;
    await db(() => platformPrisma.branch.update({ where: { id: c.branchId }, data: { gstin, phone: `+91 ${phone.slice(0, 5)} ${phone.slice(5)}` } }));

    const byGstin = (await request(app).get('/api/ops/search').query({ q: gstin.toLowerCase() }).set(ro.h).expect(200)).body;
    expect(byGstin.customers.map((x: any) => x.id)).toContain(c.accountId);
    const byPhone = (await request(app).get('/api/ops/search').query({ q: `0${phone.slice(0, 3)}-${phone.slice(3)}` }).set(ro.h).expect(200)).body;
    expect(byPhone.customers.map((x: any) => x.id)).toContain(c.accountId);
    const byEmail = (await request(app).get('/api/ops/search').query({ q: c.email }).set(ro.h).expect(200)).body;
    expect(byEmail.people[0]).toMatchObject({ id: c.userId, accountId: c.accountId });
    /* The Customers list search finds the GSTIN too. */
    const list = (await request(app).get('/api/ops/accounts').query({ q: gstin }).set(ro.h).expect(200)).body;
    expect(list.accounts.map((a: any) => a.id)).toEqual([c.accountId]);
    /* Too short is just empty, not an error. */
    expect((await request(app).get('/api/ops/search').query({ q: 'a' }).set(ro.h).expect(200)).body.customers).toEqual([]);
  }, 60_000);

  it('is for CLOR staff only', async () => {
    const c = await company('cust');
    expect((await request(app).get('/api/ops/search').query({ q: 'abc' }).set(at(c)).expect(403)).body.code).toBe('OPERATOR_ONLY');
    await request(app).get('/api/ops/health').set(at(c)).expect(403);
  });
});

describe('system health', () => {
  it('keeps clustered starts from shortening an hourly schedule and still flags missed runs', async () => {
    const { registerJob, noteWorker, runRegisteredJobs, clearRegisteredJobs } = await import('../services/jobRegistry.js');
    const now = Date.now();
    const min = 60_000;
    const line = (worker: string, ages: number[], outcome = 'OK') => workerLines(ages.map(age => ({
      worker, startedAt: new Date(now - age * min), finishedAt: null, outcome, error: null,
    })), now)[0];
    try {
      registerJob('direct', () => {}, 60 * min);
      expect(line('direct', [50, 54, 110, 114, 170, 174, 230, 234])).toMatchObject({ state: 'ok', usualGapMinutes: 60 });
      expect(line('direct', [121])).toMatchObject({ state: 'late' });
      registerJob('startExample', () => {
        noteWorker('hourly', 54 * min);
        noteWorker('daily', 24 * 60 * min);
      }, 60 * min);
      await runRegisteredJobs({ only: ['startExample'] });
      expect(line('hourly', [50, 55, 110, 115])).toMatchObject({ state: 'ok', usualGapMinutes: 60 });
      expect(line('hourly', [121, 126, 181, 186]).state).toBe('late');
      expect(line('hourly', [5, 10], 'FAILED').state).toBe('failing');
      expect(line('hourly', [121, 126], 'RUNNING').state).toBe('failing');
      expect(line('daily', [150, 155])).toMatchObject({ state: 'ok', usualGapMinutes: 1440 });
      expect(line('hourly', [150, 330])).toMatchObject({ state: 'ok', usualGapMinutes: 180 });
    } finally {
      clearRegisteredJobs();
    }
  });

  it('marks a worker late when it has gone quiet for twice its usual gap, failing when its last run failed', () => {
    const now = Date.parse('2026-11-11T12:00:00Z');
    const min = 60_000;
    const run = (worker: string, agoMin: number, outcome = 'OK', error: string | null = null) => ({ worker, startedAt: new Date(now - agoMin * min), finishedAt: new Date(now - agoMin * min + 1000), outcome, error });
    const lines = workerLines(
      [
        run('mail', 5), run('mail', 15), run('mail', 25),
        run('nightly', 50 * 60), run('nightly', 74 * 60), run('nightly', 98 * 60),
        run('readers', 10, 'FAILED', 'connection refused'), run('readers', 20),
        run('once', 3000),
      ],
      now,
    );
    const by = Object.fromEntries(lines.map((l) => [l.worker, l]));
    expect(by.mail).toMatchObject({ state: 'ok', usualGapMinutes: 10 });
    expect(by.nightly).toMatchObject({ state: 'late', usualGapMinutes: 24 * 60 });
    expect(by.readers).toMatchObject({ state: 'failing', failedToday: 1, lastError: 'connection refused' });
    expect(by.once).toMatchObject({ state: 'ok', usualGapMinutes: null });
    expect(lines[0].worker).toBe('readers');
  });

  it('shows workers and the last day’s failures, and a customer’s connections', async () => {
    const ro = await staff('READ_ONLY');
    const c = await company('conn');
    await db(() => platformPrisma.emailOutbox.create({ data: { accountId: c.accountId, orgId: c.orgId, toEmail: c.email, templateKey: 'auth.password_reset', subject: 'x', bodyText: 'x', status: 'FAILED', attempts: 1, lastError: 'smtp down' } as any }));
    const h = (await request(app).get('/api/ops/health').set(ro.h).expect(200)).body;
    expect(['ok', 'attention', 'down']).toContain(h.overall);
    expect(h.signals.find((s: any) => s.key === 'emails-failed').count).toBeGreaterThan(0);
    expect(Array.isArray(h.workers)).toBe(true);
    const conn = (await request(app).get(`/api/ops/accounts/${c.accountId}/connections`).set(ro.h).expect(200)).body;
    expect(conn).toMatchObject({ items: [], emailsFailedThisWeek: 1, openReaderAlerts: 0 });
    await request(app).get('/api/ops/accounts/nope/connections').set(ro.h).expect(404);
  }, 60_000);

  it('opens the exact day of failed app updates, grouped by customer without exposing messages or paused accounts', async ({ onTestFinished }) => {
    const { peoplePrisma } = await import('../utils/peoplePrisma.js');
    const ro = await staff('READ_ONLY');
    const c = await company('hooks');
    const paused = await company('paused');
    const path = '/api/ops/connections/broken?view=webhooks-failed';
    await request(app).get(path).set(at(c)).expect(403);
    await db(() => platformPrisma.account.update({ where: { id: paused.accountId }, data: { suspendedAt: new Date() } }));
    const before = (await request(app).get('/api/ops/health').set(ro.h)).body.signals.find((s: any) => s.key === 'webhooks-failed').count;
    onTestFinished(async () => { await db(() => peoplePrisma.webhookDelivery.deleteMany({ where: { accountId: { in: [c.accountId, paused.accountId] } } })); });
    const atTime = (hours: number) => new Date(Date.now() - hours * 3600000);
    const oldest = atTime(22);
    const data = { orgId: c.orgId, accountId: c.accountId, webhookId: 'private-hook', event: 'private-event', body: 'private-body', lastError: 'private-error', status: 'FAILED' };
    await db(() => peoplePrisma.webhookDelivery.createMany({ data: [
      { ...data, createdAt: oldest }, { ...data, status: 'DEAD' }, { ...data, status: 'OK' },
      { ...data, status: 'PENDING' }, { ...data, createdAt: atTime(25) }, { ...data, createdAt: atTime(-1) },
      { ...data, orgId: paused.orgId, accountId: paused.accountId },
    ] }));
    const signal = (await request(app).get('/api/ops/health').set(ro.h).expect(200)).body.signals.find((s: any) => s.key === 'webhooks-failed');
    expect(signal).toMatchObject({ count: before + 3, screen: 'connections' });
    const body = (await request(app).get(path).set(ro.h).expect(200)).body;
    expect(body).toMatchObject({ view: 'webhooks-failed', total: signal.count, truncated: false });
    expect(body.items.find((r: any) => r.accountId === c.accountId)).toMatchObject({ failed: 2, oldestAt: oldest.toISOString() });
    expect(body.unavailable).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(body)).not.toContain(paused.accountId);
    expect(JSON.stringify(body)).not.toContain('private-');
  }, 60_000);

  it('treats a stale zero as unknown even when a connector keeps calling in', async () => {
    const { peoplePrisma } = await import('../utils/peoplePrisma.js');
    const ro = await staff('READ_ONLY');
    const c = await company('report');
    const past = new Date(Date.now() - 31 * 60000);
    const create = (name: string, pendingLines: number | null, queueReportedAt: Date | null, isActive = true) =>
      db(() => peoplePrisma.siteAgent.create({ data: {
        name, accountId: c.accountId, orgId: c.orgId, createdByUserId: c.userId, isActive,
        tokenHash: randomUUID(), tokenPrefix: 'test', lastSeenAt: new Date(), createdAt: past,
        pendingLines, queueReportedAt, lastSummary: 'sensitive data',
      } }));
    const old = await create('Old', 0, past);
    const absent = await create('Absent', null, null);
    await create('Current', 0, new Date());
    await create('Disabled', 5, past, false);
    const broken = async () => (await request(app).get('/api/ops/connections/broken').set(ro.h).expect(200))
      .body.items.filter((i: any) => i.accountId === c.accountId);
    const issues = await broken();
    expect(issues.map((i: any) => i.name).sort()).toEqual(['Absent', 'Old']);
    expect(issues.every((i: any) => i.state === 'unknown' && i.queue.pending === null)).toBe(true);
    expect(JSON.stringify(issues)).not.toContain('sensitive data');
    const list = (await request(app).get('/api/ops/accounts/' + c.accountId + '/connections').set(ro.h).expect(200)).body.items;
    expect(list.find((i: any) => i.id === old.id)).toMatchObject({ state: 'unknown', queue: { pending: null, staleCount: 0 } });
    expect(list.find((i: any) => i.id === absent.id)).toMatchObject({ state: 'unknown', queue: { pending: null, staleCount: null } });
    await db(() => peoplePrisma.siteAgent.updateMany({ where: { accountId: c.accountId, isActive: true }, data: { pendingLines: 0, queueReportedAt: new Date() } }));
    expect(await broken()).toEqual([]);
  }, 60_000);

  it('keeps open attendance warnings visible independently of reader contact, without disclosing raw alerts', async () => {
    const { peoplePrisma } = await import('../utils/peoplePrisma.js');
    const ro = await staff('READ_ONLY');
    const c = await company('collection');
    const other = await company('closedsite');
    const openedAt = new Date('2026-12-24T19:00:00Z');
    const warning = { accountId: c.accountId, orgId: c.orgId, openedAt, key: 'no-punches', kind: 'no-punches',
      severity: 'critical', title: 'private-marker today', details: 'private-marker employee', lastError: 'private-marker token' };
    await db(async () => {
      await platformPrisma.account.update({ where: { id: other.accountId }, data: { suspendedAt: new Date() } });
      const gate = await peoplePrisma.attendanceDevice.create({ data: { accountId: c.accountId, orgId: c.orgId, createdByUserId: c.userId,
        serialNumber: randomUUID(), name: 'Gate', lastSeenAt: new Date() } });
      await peoplePrisma.readerAlert.createMany({ data: [
        warning, { ...warning, key: 'old', resolvedAt: new Date() },
        { ...warning, accountId: other.accountId, orgId: other.orgId },
        { ...warning, key: 'unknown', kind: 'private-marker', orgId: other.orgId, deviceId: gate.id },
        { ...warning, key: 'clock', kind: 'clock', deviceId: gate.id },
      ] });
    });
    const broken = async () => (await request(app).get('/api/ops/connections/broken').set(ro.h).expect(200)).body;
    const list = await broken();
    expect(list.items.some((i: any) => i.accountId === c.accountId)).toBe(false);
    const alerts = list.attendanceAlerts;
    const mine = alerts.items.filter((i: any) => i.accountId === c.accountId);
    expect(mine).toHaveLength(3);
    expect(mine).toContainEqual(expect.objectContaining({ kind: 'clock', reader: 'Gate' }));
    expect(mine).toContainEqual(expect.objectContaining({ company: expect.any(String), customer: expect.any(String), kind: 'no-punches', openedAt: openedAt.toISOString() }));
    expect(mine).toContainEqual(expect.objectContaining({ company: null, customer: null, kind: 'reader', reader: null }));
    expect(alerts.items.some((i: any) => i.accountId === other.accountId)).toBe(false);
    expect(JSON.stringify(alerts)).not.toContain('private-marker');
    const health = (await request(app).get('/api/ops/health').set(ro.h).expect(200)).body;
    expect(health.signals.find((s: any) => s.key === 'reader-alerts')).toMatchObject({ count: alerts.total, screen: 'connections' });
    const account = (await request(app).get('/api/ops/accounts/' + c.accountId + '/connections').set(ro.h).expect(200)).body;
    expect(account.items[0].state).toBe('ok');
    expect(account.openReaderAlerts).toBe(3);
    expect(account.attendanceAlerts.items).toEqual(mine);
    await request(app).get('/api/ops/accounts/' + c.accountId + '/connections').set(at(c)).expect(403);
    await db(() => peoplePrisma.readerAlert.updateMany({ where: { accountId: c.accountId }, data: { resolvedAt: new Date() } }));
    expect((await broken()).attendanceAlerts.items.some((i: any) => i.accountId === c.accountId)).toBe(false);
  }, 90_000);

  it('lists every customer’s connection that is not working, longest broken first, and leaves out what is switched off', async () => {
    const { peoplePrisma } = await import('../utils/peoplePrisma.js');
    const ro = await staff('READ_ONLY');
    const c = await company('broken');
    const off = await company('brokenoff');
    const DAY = 86_400_000;
    const tag = `BRK-${Date.now()}`;
    const reader = (over: Record<string, unknown>) => ({ accountId: c.accountId, orgId: c.orgId, createdByUserId: c.userId, serialNumber: `${tag}-${Math.random().toString(36).slice(2, 8)}`, name: 'Reader', ...over });
    const [silent, failing] = await db(async () => [
      await peoplePrisma.attendanceDevice.create({ data: reader({ name: `${tag} gate`, lastSeenAt: new Date(Date.now() - 3 * DAY) }) }),
      await peoplePrisma.attendanceDevice.create({ data: reader({ name: `${tag} dock`, lastSeenAt: new Date(Date.now() - 3_600_000), lastError: 'Wrong password' }) }),
      /* Quiet for an hour (a shop shut for lunch), switched off by the customer, and a suspended customer's: none is a fault to chase. */
      await peoplePrisma.attendanceDevice.create({ data: reader({ name: `${tag} lunch`, lastSeenAt: new Date(Date.now() - 3_600_000) }) }),
      await peoplePrisma.attendanceDevice.create({ data: reader({ name: `${tag} spare`, isActive: false, lastSeenAt: new Date(Date.now() - 9 * DAY) }) }),
      await peoplePrisma.attendanceDevice.create({ data: reader({ accountId: off.accountId, orgId: off.orgId, createdByUserId: off.userId, name: `${tag} closed`, lastSeenAt: new Date(Date.now() - 9 * DAY) }) }),
      await peoplePrisma.hrConnection.create({ data: { accountId: c.accountId, orgId: c.orgId, createdByUserId: c.userId, adapter: 'keka', name: `${tag} HR`, enabled: true, lastRunAt: new Date(Date.now() - 2 * DAY), lastError: 'Token expired' } }),
      await peoplePrisma.hrConnection.create({ data: { accountId: c.accountId, orgId: c.orgId, createdByUserId: c.userId, adapter: 'keka', name: `${tag} HR off`, enabled: false, lastError: 'Old error' } }),
    ]);
    await db(() => platformPrisma.account.update({ where: { id: off.accountId }, data: { suspendedAt: new Date() } }));

    const d = (await request(app).get('/api/ops/connections/broken').set(ro.h).expect(200)).body;
    const mine = d.items.filter((i: any) => i.name.startsWith(tag));
    expect(mine.map((i: any) => [i.name, i.state])).toEqual([[`${tag} gate`, 'offline'], [`${tag} HR (keka)`, 'error'], [`${tag} dock`, 'error']]);
    expect(mine[0]).toMatchObject({ kind: 'Attendance reader', accountId: c.accountId, id: silent.id, error: null });
    expect(mine[2]).toMatchObject({ id: failing.id, error: 'Access refused' });
    expect(mine.every((i: any) => i.customer)).toBe(true);
    expect(d.kinds['Attendance reader']).toBeGreaterThanOrEqual(2);
    expect(d.customers).toBeGreaterThanOrEqual(1);
    /* Background jobs now says where its counts can be opened. */
    const h = (await request(app).get('/api/ops/health').set(ro.h).expect(200)).body;
    expect(h.signals.find((s: any) => s.key === 'hr-errors').screen).toBe('connections');
    const offline = (await request(app).get('/api/ops/connections/broken?view=readers-offline').set(ro.h).expect(200)).body;
    expect(offline.total).toBe(h.signals.find((s: any) => s.key === 'readers-offline').count);
    expect(offline.items.filter((r: any) => r.name.startsWith(tag)).map((r: any) => r.name).sort()).toEqual([`${tag} dock`, `${tag} gate`, `${tag} lunch`]);
    /* Staff only. */
    await request(app).get('/api/ops/connections/broken').set(at(c)).expect(403);
  }, 90_000);

  it('turns a request ID into a Cloud Logging link, and refuses what is not one', async () => {
    const ro = await staff('READ_ONLY');
    const id = '6f1c2a9e-3b4d-4e5f-8a7b-1c2d3e4f5a6b';
    const r = (await request(app).get('/api/ops/request-lookup').query({ id }).set(ro.h).expect(200)).body;
    expect(r.logsUrl).toContain('console.cloud.google.com/logs/query');
    expect(decodeURIComponent(r.logsUrl)).toContain(`jsonPayload.requestId="${id}"`);
    /* On AWS (LOGS_AWS_GROUP set) the link opens the API's CloudWatch log group, filtered to the ID. */
    process.env.LOGS_AWS_GROUP = 'clor/api';
    try {
      const a = (await request(app).get('/api/ops/request-lookup').query({ id }).set(ro.h).expect(200)).body;
      expect(a.logsUrl).toContain('ap-south-1.console.aws.amazon.com/cloudwatch/home?region=ap-south-1#logsV2:log-groups/log-group/clor$252Fapi/log-events');
      expect(a.logsUrl).toContain(`$3FfilterPattern$3D$2522${id}$2522`);
    } finally {
      delete process.env.LOGS_AWS_GROUP;
    }
    await request(app).get('/api/ops/request-lookup').query({ id: 'x"; drop' }).set(ro.h).expect(400);
    expect((await request(app).get('/api/ops/search').query({ q: id }).set(ro.h).expect(200)).body.requestId).toBe(id);
  });
});

describe('support actions', () => {
  it('lets Support unlock a locked-out user, with a reason on the record; not when they are not locked', async () => {
    const sup = await staff('SUPPORT');
    const fin = await staff('BILLING');
    const c = await company('lock');
    const url = `/api/ops/accounts/${c.accountId}/users/${c.userId}/unlock`;
    await request(app).post(url).set(sup.h).send({ reason: 'Not locked yet' }).expect(409);
    await db(() => platformPrisma.user.update({ where: { id: c.userId }, data: { failedLoginCount: 0, lockedUntil: new Date(Date.now() + 15 * 60_000) } }));
    const users = (await request(app).get(`/api/ops/accounts/${c.accountId}/users`).set(sup.h).expect(200)).body.users;
    expect(users[0].lockedUntil).not.toBeNull();
    await request(app).post(url).set(fin.h).send({ reason: 'Asked' }).expect(403);
    await request(app).post(url).set(sup.h).send({}).expect(400);
    await request(app).post(url).set(sup.h).send({ reason: 'Owner rang, checked the email' }).expect(200);
    expect(await db(() => platformPrisma.user.findUnique({ where: { id: c.userId }, select: { lockedUntil: true, failedLoginCount: true } }))).toEqual({ lockedUntil: null, failedLoginCount: 0 });
    expect((await lastAudit(sup.userId, 'USER_UNLOCKED'))?.detail).toMatchObject({ wasLocked: true, reason: 'Owner rang, checked the email' });
  }, 60_000);

  it('lets only owner-level staff take a lost authenticator off; the person is signed out and told', async () => {
    const sup = await staff('SUPPORT');
    const boss = await staff('SUPER_ADMIN');
    const c = await company('totp');
    const url = `/api/ops/accounts/${c.accountId}/users/${c.userId}/reset-authenticator`;
    const why = { reason: 'Lost phone; called from the number on file' };
    await request(app).post(url).set(boss.h).send(why).expect(409);
    await db(() => platformPrisma.user.update({ where: { id: c.userId }, data: { totpSecretEnc: 'x', totpEnabledAt: new Date() } }));
    await request(app).post(url).set(sup.h).send(why).expect(403);
    await request(app).post(url).set(boss.h).send({ reason: 'lost' }).expect(400);
    const r = (await request(app).post(url).set(boss.h).send(why).expect(200)).body;
    expect(r.sessionsEnded).toBeGreaterThan(0);
    const u = await db(() => platformPrisma.user.findUnique({ where: { id: c.userId }, select: { totpSecretEnc: true, totpEnabledAt: true } }));
    expect(u).toEqual({ totpSecretEnc: null, totpEnabledAt: null });
    expect(await db(() => platformPrisma.emailOutbox.findFirst({ where: { toEmail: c.email, templateKey: 'auth.authenticator_removed' } }))).not.toBeNull();
    expect((await lastAudit(boss.userId, 'USER_AUTHENTICATOR_RESET'))?.detail).toMatchObject({ reason: why.reason });
    /* Not CLOR staff from here. */
    await request(app).post(`/api/ops/accounts/${sup.accountId}/users/${sup.userId}/reset-authenticator`).set(boss.h).send(why).expect(409);
  }, 60_000);

  it('rejects stale and replaced batches even if the total stays the same', async () => {
    const sup = await staff('SUPPORT');
    const ro = await staff('READ_ONLY');
    const c = await company('review');
    const base = `/api/ops/accounts/${c.accountId}`;
    const failed = () => db(() => platformPrisma.emailOutbox.create({ data: {
      accountId: c.accountId, orgId: c.orgId, toEmail: c.email, templateKey: 'auth.password_reset',
      subject: 'Test message', bodyText: 'Test text', status: 'FAILED', attempts: 1,
    } }));
    const first = await failed();
    const read = async () => (await request(app).get(base + '/connections').set(sup.h).expect(200)).body;
    const { emailReview: review } = await read();
    expect(Object.keys(review).sort()).toEqual(['checkedAt', 'version']);
    const reason = 'Customer asked us to retry';
    const retry = (body: object) => request(app).post(base + '/emails/retry').set(sup.h).send({ reason, ...body });
    await request(app).post(base + '/emails/retry').set(ro.h).send({ reason, review }).expect(403);
    await retry({}).expect(409);
    const { failedEmailReview, REVIEW_MS } = await import('../services/ops/emailReview.js');
    const expired = await db(() => failedEmailReview(c.accountId, Date.now(), Date.now() - REVIEW_MS));
    await retry({ review: expired.review }).expect(409);
    await db(() => platformPrisma.emailOutbox.update({ where: { id: first.id }, data: { status: 'SENT' } }));
    const replacement = await failed();
    expect((await read()).emailsFailedThisWeek).toBe(1);
    const refused = await retry({ review }).expect(409);
    expect(refused.body.code).toBe('EMAIL_REVIEW_CHANGED');
    expect(await db(() => platformPrisma.emailOutbox.findUnique({ where: { id: replacement.id } }))).toMatchObject({ status: 'FAILED', attempts: 1, claimedAt: null });
  }, 60_000);

  it('sends a customer’s failed emails again, counting what went', async () => {
    const sup = await staff('SUPPORT');
    const c = await company('mail');
    await db(() => platformPrisma.emailOutbox.create({ data: { accountId: c.accountId, orgId: c.orgId, toEmail: c.email, templateKey: 'auth.password_reset', subject: 'x', bodyText: 'x', status: 'FAILED', attempts: 1, lastError: 'smtp down' } as any }));
    const base = `/api/ops/accounts/${c.accountId}`;
    const review = (await request(app).get(base + '/connections').set(sup.h).expect(200)).body.emailReview;
    const why = { reason: 'Their mail server was down', review };
    const r = (await request(app).post(base + '/emails/retry').set(sup.h).send(why).expect(200)).body;
    expect(r).toMatchObject({ skipped: 0, unknown: 0 });
    await request(app).post(base + '/emails/retry').set(sup.h).send(why).expect(409);
    expect(r.tried).toBe(1);
    expect(r.sent + r.stillFailing).toBe(1);
    expect((await lastAudit(sup.userId, 'EMAILS_RETRIED'))?.detail).toMatchObject({ tried: 1 });
  }, 60_000);
});
