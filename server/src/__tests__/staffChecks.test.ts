import { afterAll, afterEach, expect, it, vi } from 'vitest';
import request from 'supertest';
import { buildApp } from '../app.js';
import { platformPrisma as db } from '../utils/platformPrisma.js';
import { peoplePrisma } from '../utils/peoplePrisma.js';
import { outsideTenant } from '../utils/tenantScope.js';
import * as attendance from '../services/attendance/syncStatus.js';
import { opsKit, bearer, at, rnd } from './opsTestKit.js';
import { runStaffCheck } from '../services/ops/staffChecks.js';
import { runAlerts } from '../services/ops/alerts.js';

const app = buildApp().listen(0, '127.0.0.1');
const { company, staff } = opsKit(app);
const base = '/api/ops/alerts/checks';
const lead = { key: 'lead', version: 0, rule: { minutes: 60, team: 'SALES', scope: 'all' } };
const sync = { key: 'sync', version: 0, rule: { minutes: 60, team: 'SUPPORT', scope: 'reports' } };
const run = (key: 'lead' | 'sync') => outsideTenant('test: staff checks', () => runStaffCheck(key));
const past = (minutes: number) => new Date(Date.now() - minutes * 60000);
const save = (h: Record<string, string>, draft: typeof lead, enabled = true) =>
  request(app).put(base).set(h).send({ enabled, draft });
const preview = (h: Record<string, string>, draft: typeof lead) => request(app).post(base + '/preview').set(h).send(draft);
const active = (key: string) => db.opsAlert.findMany({ where: { key, resolvedAt: null } });
afterAll(() => new Promise(done => app.close(done)));
afterEach(async () => {
  vi.restoreAllMocks();
  await db.platformSetting.deleteMany({ where: { key: { in: ['ops.staffChecks.lead', 'ops.staffChecks.sync'] } } });
  await db.opsAlert.deleteMany({ where: { key: { startsWith: 'staff-check:' } } });
});

it('restricts publication, keeps previews read-only, and rechecks new leads before opening an alert', async () => {
  const owner = await staff('SUPER_ADMIN'), sales = await staff('SALES'), reader = await staff('READ_ONLY'), c = await company();
  const data = { name: 'Private name', company: 'Bright Looms ' + rnd(), apps: ['people'], createdAt: past(80), message: 'Private message' };
  const row = await db.demoRequest.create({ data });
  const key = 'staff-check:lead:' + row.id;
  const scheduled = await db.demoRequest.create({ data: { ...data, followUpAt: past(-60) } });
  await preview(at(c), lead).expect(403);
  await preview(reader.h, lead).expect(403);
  await save(sales.h, lead).expect(403);
  await save(bearer(owner), lead).expect(403);
  await save(owner.h, { ...lead, rule: { ...lead.rule, minutes: 0 } }).expect(400);
  await preview(owner.h, { ...sync, rule: { ...sync.rule, team: 'SALES' } }).expect(400);
  const check = (await preview(owner.h, lead).expect(200)).body;
  expect(check.sample.find((s: any) => s.key === key)).toMatchObject({ link: { page: 'demos', id: row.id } });
  expect(JSON.stringify(check)).not.toContain('Private');
  expect(check.skipped['Already scheduled or quoted']).toBeGreaterThanOrEqual(1);
  expect(await active(key)).toHaveLength(0);
  expect(await run('lead')).toBeNull();
  const concurrent = await Promise.all([save(owner.h, lead), save(owner.h, lead)]);
  expect(concurrent.map(r => r.status).sort()).toEqual([200, 409]);
  await preview(owner.h, lead).expect(409);
  await db.demoRequest.update({ where: { id: row.id }, data: { status: 'CONTACTED' } });
  await run('lead');
  expect(await active(key)).toHaveLength(0);
  expect(await active('staff-check:lead:' + scheduled.id)).toHaveLength(0);
  await db.demoRequest.update({ where: { id: row.id }, data: { status: 'NEW' } });
  await Promise.all([run('lead'), run('lead')]);
  expect(await active(key)).toMatchObject([{ audience: 'SALES', kind: 'lead' }]);
  const [alert] = await active(key);
  await request(app).post('/api/ops/alerts/' + alert.id + '/acknowledge').set(sales.h).send({}).expect(200);
  await runAlerts();
  expect(await active(key)).toMatchObject([{ acknowledgedBy: sales.userId }]);
  expect(await db.emailOutbox.count({ where: { bodyText: { contains: data.company } } })).toBe(0);
  const change = { ...lead, version: 1, rule: { ...lead.rule, team: 'SUPPORT', scope: 'unassigned' } };
  await save(owner.h, change).expect(200);
  await run('lead');
  expect(await active(key)).toMatchObject([{ audience: 'SUPPORT', acknowledgedBy: null }]);
  await db.demoRequest.update({ where: { id: row.id }, data: { assignedToUserId: sales.userId } });
  await run('lead');
  expect(await active(key)).toHaveLength(0);
  const answer = (await request(app).get('/api/ops/alerts').set(reader.h).expect(200)).body;
  expect(answer.automations.find((a: any) => a.key === 'lead').versions).toMatchObject([{ version: 2 }, { version: 1 }]);
  await db.demoRequest.deleteMany({ where: { id: { in: [row.id, scheduled.id] } } });
}, 60000);

it('keeps an uncertain queue open, closes on fresh evidence, and retries only one failed check without repeating work', async () => {
  const owner = await staff('SUPER_ADMIN'), support = await staff('SUPPORT'), c = await company();
  const agent = await peoplePrisma.siteAgent.create({ data: {
    orgId: c.orgId, accountId: c.accountId, name: 'Branch office', createdByUserId: c.userId, tokenHash: 'test-' + rnd(), tokenPrefix: 'test',
    pendingLines: 5, queueReportedAt: past(1), oldestQueuedAt: past(120), lastSummary: 'sensitive text', lastSeenAt: new Date(),
  } });
  const key = 'staff-check:sync:' + agent.id;
  const update = (data: { pendingLines?: number | null; queueReportedAt?: Date | null; oldestQueuedAt?: Date | null }) =>
    peoplePrisma.siteAgent.update({ where: { id: agent.id }, data });
  const draft = (await preview(owner.h, sync).expect(200)).body;
  expect(draft.sample.find((r: any) => r.key === key)).toMatchObject({ link: { page: 'customers', id: c.accountId, tab: 'connections' } });
  expect(JSON.stringify(draft)).not.toContain('sensitive text');
  await save(owner.h, sync).expect(200);
  await run('sync');
  expect(await active(key)).toMatchObject([{ audience: 'SUPPORT', detail: expect.stringContaining('5 waiting') }]);
  await update({ pendingLines: 0, oldestQueuedAt: null, queueReportedAt: past(120) });
  await run('sync');
  expect(await active(key)).toMatchObject([{ title: expect.stringContaining('Check the queue report') }]);
  await update({ pendingLines: null, queueReportedAt: null });
  await run('sync');
  expect(await active(key)).toHaveLength(1);
  await update({ pendingLines: 3, queueReportedAt: past(2), oldestQueuedAt: past(-5) });
  await run('sync');
  expect(await active(key)).toMatchObject([{ title: expect.stringContaining('Check the queue report') }]);
  await update({ pendingLines: 0, queueReportedAt: new Date(), oldestQueuedAt: null });
  await run('sync');
  expect(await active(key)).toHaveLength(0);
  await update({ pendingLines: 6, queueReportedAt: past(120), oldestQueuedAt: past(121) });
  expect((await preview(owner.h, { ...sync, version: 1, rule: { ...sync.rule, scope: 'waiting' } }).expect(200)).body.sample.some((m: any) => m.key === key)).toBe(false);
  const read = vi.spyOn(attendance, 'activeQueueReports').mockRejectedValueOnce(new Error('sensitive text'));
  const failure = await run('sync');
  expect(failure?.failed).toBe(true);
  expect(JSON.stringify(failure)).not.toContain('sensitive text');
  const home = async () => (await request(app).get('/api/ops/home').set(support.h).expect(200)).body.staffChecks;
  const failed = await home();
  expect(failed).toEqual([{ key: 'sync', current: { enabled: true, team: 'SUPPORT', version: 1, at: expect.any(String) },
    runs: [{ version: 1, failed: true, retry: false, at: failure!.at }] }]);
  const retry = (h: Record<string, string>, id: string) => request(app).post(base + '/retry').set(h).send({ key: 'sync', id });
  await retry(support.h, failure!.id).expect(403);
  await retry(bearer(owner), failure!.id).expect(403);
  expect((await Promise.all([retry(owner.h, failure!.id), retry(owner.h, failure!.id)])).map(r => r.status).sort()).toEqual([200, 409]);
  expect(await active(key)).toHaveLength(1);
  expect((await home())[0].runs).toMatchObject([{ failed: false, retry: true }, { failed: true, retry: false }]);
  read.mockRejectedValueOnce(new Error('offline'));
  const second = await run('sync');
  expect(await active(key)).toHaveLength(1);
  await save(owner.h, { ...sync, version: 1 }, false).expect(200);
  expect(await home()).toEqual([]);
  await retry(owner.h, second!.id).expect(409);
  expect(await run('sync')).toBeNull();
  expect(await active(key)).toHaveLength(0);
  expect(await db.operatorAuditEvent.count({ where: { operatorUserId: owner.userId,
    action: { in: ['STAFF_CHECK_PUBLISHED', 'STAFF_CHECK_PAUSED', 'STAFF_CHECK_RETRIED'] } } })).toBe(3);
  await peoplePrisma.siteAgent.delete({ where: { id: agent.id } });
}, 60000);

it('keeps the alert list readable when automation settings cannot be verified', async () => {
  const reader = await staff('READ_ONLY');
  const row = await db.opsAlert.create({ data: {
    key: 'staff-check:lead:' + rnd(), kind: 'lead', severity: 'warning', audience: 'SALES',
    title: 'Unanswered enquiry', detail: 'Check the original enquiry.', firstSeenAt: new Date(), lastSeenAt: new Date(),
  } });
  await db.platformSetting.create({ data: { key: 'ops.staffChecks.lead', value: { damaged: 'never show this' } } });
  const home = await request(app).get('/api/ops/home').set(reader.h).expect(200);
  expect(home.body.staffChecks).toBeNull();
  expect(home.body.alertsOpen).toBeGreaterThan(0);
  const alerts = await request(app).get('/api/ops/alerts').set(reader.h).expect(200);
  expect(alerts.body.open.some((item: { id: string }) => item.id === row.id)).toBe(true);
  expect(alerts.body.automations).toEqual([]);
  expect(JSON.stringify([alerts.body, home.body])).not.toContain('never show this');
});
