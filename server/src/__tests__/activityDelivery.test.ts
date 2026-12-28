import request from 'supertest';
import { afterAll, afterEach, expect, it, vi } from 'vitest';
import { buildApp } from '../app.js';
import { platformPrisma as db } from '../utils/platformPrisma.js';
import { runInTenant } from '../utils/tenantScope.js';
import { clearAccessCache } from '../utils/accessCache.js';
import { opsKit, rnd, at } from './opsTestKit.js';
import { scheduleStatus, activitySlot, deliverActivity, runActivityDeliveries } from '../services/workspace/activityDelivery.js';

const app = buildApp().listen(0, '127.0.0.1');
const { company, staff } = opsKit(app);
afterAll(() => new Promise(done => app.close(done)));
afterEach(() => { vi.unstubAllEnvs(); clearAccessCache(); });
const kind = 'workspace.activity_report';

it('uses completed Indian calendar periods and the next 9 am, including leap years and Mondays', () => {
  const march = new Date('2024-03-01T03:30:00Z');
  expect(activitySlot('monthly', march)).toEqual({ from: '2024-02-01', to: '2024-02-29', nextAt: new Date('2024-04-01T03:30:00Z') });
  expect(activitySlot('daily', new Date(+march - 1))).toMatchObject({ from: '2024-02-28', to: '2024-02-28', nextAt: march });
  expect(activitySlot('weekly', new Date('2024-03-04T03:30:00Z'))).toMatchObject({ from: '2024-02-26', to: '2024-03-03' });
});

async function setup() {
  const owner = await company(), { accountId, orgId, branchId, userId } = owner;
  const base = '/api/orgs/' + orgId;
  const path = base + '/activity-deliveries';
  const roles = base + '/roles';
  const role = (await request(app).post(roles).set(at(owner)).send({ name: 'Reviewer ' + rnd(), roleType: 'CUSTOM', permissions: [] }).expect(201)).body.role;
  await request(app).put(roles + '/' + role.id + '/permissions').set(at(owner)).send({ permissions: ['SETTINGS::Audit trail::VIEW'] }).expect(200);
  const email = rnd() + '@example.com', password = 'Passw0rd!23';
  const { user } = (await request(app).post('/api/users').set(at(owner)).send({ email, fullName: 'Branch reader', password, orgIds: [orgId],
    branchIdsByOrg: { [orgId]: [branchId] } }).expect(201)).body;
  await request(app).post(base + '/users/' + user.id + '/roles').set(at(owner)).send({ roleId: role.id, branchId }).expect(201);
  const token = (await request(app).post('/api/auth/login').send({ email, password }).expect(200)).body.token;
  const reader = { ...owner, token, userId: user.id };
  const draft = { recipientId: user.id, branchId, cadence: 'monthly', filters: { app: 'company', entity: 'Role', action: '', columns: ['action', 'when'] } };
  const save = (data: object, who = owner) => request(app).post(path).set(at(who)).send(data);
  const list = (who = owner) => request(app).get(path).set(at(who)).query({ branchId });
  const read = async () => (await list().expect(200)).body.schedules[0];
  const inbox = () => runInTenant(orgId, () => db.notification.findMany({ where: { orgId, kind } }));
  return { owner, reader, path, save, list, draft, read, inbox, accountId, orgId, branchId, userId, role };
}

it('checks eligible recipients, filters and versions, and posts one private link even with competing workers', async () => {
  const { owner, reader, path, save, list, draft, read, inbox, orgId, userId } = await setup();
  expect((await list().expect(200)).body.recipients).toHaveLength(2);
  expect((await list(reader).expect(200)).body.recipients).toEqual([{ id: reader.userId, name: 'Branch reader' }]);
  await save({ ...draft, recipientId: userId }, reader).expect(403);
  await save({ ...draft, recipientId: (await company()).userId }).expect(403);
  await save({ ...draft, filters: { ...draft.filters, q: 'Private query' } }).expect(400);
  await save({ ...draft, branchId: 'unknown' }).expect(403);
  const saves = await Promise.all([save(draft), save(draft)]);
  expect(saves.map(r => r.status).sort()).toEqual([200, 409]);
  const row = await read();
  const when = new Date(row.nextAt);
  expect(await deliverActivity(orgId, row.id, new Date(+when - 1))).toBe('idle');
  expect((await Promise.all([deliverActivity(orgId, row.id, when), deliverActivity(orgId, row.id, when)])).sort()).toEqual(['delivered', 'idle']);
  const notices = await inbox();
  expect(notices).toHaveLength(1);
  expect(notices[0].userId).toBe(reader.userId);
  const link = JSON.parse(notices[0].linkJson!);
  expect(link).toMatchObject({ app: 'admin', screen: 'audit' });
  expect(JSON.parse(link.params.activity)).toMatchObject({ org: orgId, branchId: draft.branchId, from: activitySlot('monthly', when).from });
  expect(notices[0].linkJson).not.toContain('Branch reader');
  const paused = (r: typeof row) => request(app).post(path + '/' + r.id + '/pause').set(at(reader)).send({ branchId: draft.branchId, updatedAt: r.updatedAt });
  await paused(row).expect(409);
  const fresh = await read();
  await paused(fresh).expect(200);
  await save({ ...draft, replace: { id: row.id, updatedAt: fresh.updatedAt } }, owner).expect(409);
  expect(await deliverActivity(orgId, row.id, new Date(fresh.nextAt))).toBe('idle');
});

it('withdraws a pending link after access changes even with a warm cache and skips muted reminders', async () => {
  const { owner, reader, save, draft, read, inbox, accountId, orgId, branchId } = await setup();
  vi.stubEnv('ACCESS_CACHE_TTL_MS', '60000');
  await save(draft).expect(200);
  const row = await read();
  await db.userBranchMembership.deleteMany({ where: { userId: reader.userId, branchId } });
  await runActivityDeliveries(new Date(row.nextAt));
  expect(await read()).toMatchObject({ outcome: 'access_changed', enabled: false });
  expect(await inbox()).toHaveLength(0);
  await runInTenant(orgId, () => db.notificationMute.create({ data: { accountId, orgId, userId: owner.userId, kind } }));
  await save({ ...draft, recipientId: owner.userId, cadence: 'daily' }).expect(200);
  const mine = await read();
  expect(await deliverActivity(orgId, mine.id, new Date(mine.nextAt))).toBe('skipped');
  expect(await inbox()).toHaveLength(0);
});

it('stops delivery if the scheduling administrator loses authority', async () => {
  const { owner, save, draft, read, inbox, orgId } = await setup();
  await save(draft).expect(200);
  const row = await read();
  await db.accountMembership.updateMany({ where: { accountId: owner.accountId, userId: owner.userId }, data: { status: 'SUSPENDED' } });
  expect(await deliverActivity(orgId, row.id, new Date(row.nextAt))).toBe('access_changed');
  expect(await inbox()).toHaveLength(0);
});

it('orders a pause against the pending check without posting after a successful pause', async () => {
  const { reader, path, save, draft, read, orgId, inbox } = await setup();
  await save(draft).expect(200);
  const row = await read();
  const [pause, outcome] = await Promise.all([
    request(app).post(path + '/' + row.id + '/pause').set(at(reader)).send({ branchId: draft.branchId, updatedAt: row.updatedAt }),
    deliverActivity(orgId, row.id, new Date(row.nextAt)),
  ]);
  const result = [pause.status, outcome, (await read()).enabled, (await inbox()).length];
  expect([[200, 'idle', false, 0], [409, 'delivered', true, 1]]).toContainEqual(result);
});

it('drops a reader from the picker and stops pending links after role permission removal', async () => {
  const { save, draft, read, list, orgId, role, inbox } = await setup();
  await save(draft).expect(200);
  const row = await read();
  await runInTenant(orgId, () => db.rolePermission.updateMany({ where: { orgId, roleId: role.id }, data: { allowed: false } }));
  expect((await list().expect(200)).body.recipients).toHaveLength(1);
  expect(await deliverActivity(orgId, row.id, new Date(row.nextAt))).toBe('access_changed');
  expect(await inbox()).toHaveLength(0);
});

it('uses the most recent completed period after downtime and never treats paused work as due', () => {
  const now = new Date('2028-03-01T04:00:00Z');
  const row = { cadence: 'monthly', enabled: true, nextAt: new Date('2028-03-01T03:30:00Z'), lastAt: null, outcome: null };
  expect(scheduleStatus(row, new Date(+now - 1))).toMatchObject({ due: true, delayed: false });
  expect(scheduleStatus(row, now)).toEqual({ due: true, delayed: true, period: { from: '2028-02-01', to: '2028-02-29' } });
  expect(scheduleStatus({ ...row, nextAt: new Date('2026-01-01') }, now)).toMatchObject({ period: { from: '2028-02-01', to: '2028-02-29' } });
  expect(scheduleStatus({ ...row, enabled: false }, now)).toEqual({ due: false, delayed: false, period: null });
});

it('keeps notification preferences private and rechecks a missed period without reposting it', async () => {
  const { reader, save, list, draft, read, accountId, orgId, inbox } = await setup();
  const reviewedNextAt = (await list().expect(200)).body.periods.monthly.nextAt;
  await save({ ...draft, reviewedNextAt: '2020-01-01T03:30:00Z' }).expect(409);
  expect((await list()).body.schedules).toEqual([]);
  await save({ ...draft, reviewedNextAt }).expect(200);
  const row = await read();
  const preferences = '/api/orgs/' + orgId + '/notifications/inbox/mutes';
  const toggle = (muted: boolean) => request(app).post(preferences).set(at(reader)).send({ kind, muted });
  await toggle(true).expect(200);
  expect((await list(reader)).body).toMatchObject({ orgId, branchId: draft.branchId, me: reader.userId, muted: true });
  expect((await list()).body.muted).toBe(false);
  expect(await deliverActivity(orgId, row.id, new Date(row.nextAt))).toBe('skipped');
  const { from, to } = activitySlot('monthly', new Date(row.nextAt));
  const skipped = (await list(reader)).body.schedules[0];
  expect(skipped).toMatchObject({ outcome: 'skipped', due: false, delayed: false, period: { from, to } });
  expect(skipped).not.toHaveProperty('muted');
  await toggle(false).expect(200);
  expect((await list(reader)).body.muted).toBe(false);
  expect(await inbox()).toHaveLength(0);
  expect(await deliverActivity(orgId, row.id, new Date(skipped.nextAt))).toBe('delivered');
  expect(await inbox()).toHaveLength(1);
  await db.userBranchMembership.deleteMany({ where: { accountId, orgId, branchId: draft.branchId, userId: reader.userId } });
  await list(reader).expect(403);
});

it('shows a private reminder only on the recipient’s matching schedule and leaves the report available', async () => {
  const { owner, reader, draft, save, list, read, inbox, orgId, branchId } = await setup();
  await save({ ...draft, cadence: 'daily' }).expect(200);
  const schedule = await read();
  await deliverActivity(orgId, schedule.id, new Date(schedule.nextAt));
  const [notice] = await inbox();
  const api = '/api/orgs/' + orgId + '/notifications/inbox';
  await request(app).post(api + '/snooze').set(at(owner)).send({ id: notice.id }).expect(404);
  const { snoozedUntil } = (await request(app).post(api + '/snooze').set(at(reader)).send({ id: notice.id }).expect(200)).body;
  const own = (await list(reader).expect(200)).body.schedules[0];
  expect(own).toMatchObject({ outcome: 'delivered', reminderAt: snoozedUntil });
  expect(own.period.from).toBe(own.period.to);
  expect((await read())).not.toHaveProperty('reminderAt');
  const bell = () => request(app).get(api).set(at(reader)).expect(200);
  expect((await bell()).body.notifications.some(n => n.id === notice.id)).toBe(false);
  const alter = (data: { snoozedUntil?: Date; linkJson?: string }) => runInTenant(orgId, () =>
    db.notification.update({ where: { id: notice.id }, data }));
  await alter({ snoozedUntil: new Date(Date.now() - 1000) });
  expect((await list(reader)).body.schedules[0]).not.toHaveProperty('reminderAt');
  expect((await bell()).body.notifications.some(n => n.id === notice.id)).toBe(true);
  await alter({ snoozedUntil: new Date(snoozedUntil), linkJson: '{}' });
  const invalid = (await list(reader)).body.schedules[0];
  expect(invalid.outcome).toBe('unverified');
  expect(invalid).not.toHaveProperty('reminderAt');
  await db.userBranchMembership.deleteMany({ where: { userId: reader.userId, branchId, orgId } });
  await list(reader).expect(403);
});

it('distinguishes consecutive daily links in both inboxes even if a reminder returns alongside a new report', async () => {
  const { reader, draft, save, read, inbox, orgId } = await setup();
  await save({ ...draft, cadence: 'daily' }).expect(200);
  const schedule = await read();
  const when = new Date('2024-03-01T03:30:00Z');
  await runInTenant(orgId, () => db.activityDelivery.update({ where: { id: schedule.id }, data: { nextAt: when } }));
  expect(await deliverActivity(orgId, schedule.id, when)).toBe('delivered');
  const [earlier] = await inbox();
  await runInTenant(orgId, () => db.notification.update({ where: { id: earlier.id }, data: {
    title: 'Review company activity', body: 'Open the report for the previous day.', snoozedUntil: new Date(0), createdAt: new Date(),
  } }));
  expect(await deliverActivity(orgId, schedule.id, new Date(+when + 86400000))).toBe('delivered');
  const api = '/api/orgs/' + orgId;
  const reports = async () => (await request(app).get(api + '/notifications/inbox').set(at(reader)).expect(200)).body.notifications.filter(n => n.kind === kind);
  const rows = await reports();
  expect(rows.map(n => n.title).sort()).toEqual(['Review company activity · 1 Mar 2024', 'Review company activity · 29 Feb 2024']);
  const updates = (await request(app).get(api + '/workspace/inbox').set(at(reader)).expect(200)).body.updates;
  for (const item of rows) {
    expect(item.body).not.toMatch(/previous day|yesterday|Branch reader/);
    expect(updates.find(u => u.id === item.id)).toMatchObject({ title: item.title, open: item.link });
    expect(JSON.parse(item.link.params.activity).from).toBe(item.id === earlier.id ? '2024-02-29' : '2024-03-01');
  }
  await runInTenant(orgId, () => db.notification.update({ where: { id: earlier.id }, data: { linkJson: 'bad link' } }));
  const damaged = (await reports()).find(n => n.id === earlier.id);
  expect(damaged.link).toBeNull();
  expect(damaged.body).toContain('Scheduled activity links');
  expect(await inbox()).toHaveLength(2);
});

it('shows staff an overdue count without exposing recipients, branches or filters', async () => {
  const { owner, save, draft, list, orgId } = await setup();
  const viewer = await staff('READ_ONLY');
  const health = async () => (await request(app).get('/api/ops/health').set(viewer.h).expect(200)).body;
  const signal = (response: any) => response.signals.find((s: any) => s.key === 'activity-delayed');
  const before = signal(await health()).count;
  await save(draft).expect(200);
  await save({ ...draft, cadence: 'daily' }).expect(200);
  await save({ ...draft, cadence: 'weekly' }).expect(200);
  const update = (cadence: string, minutes: number, enabled: boolean) => runInTenant(orgId, () =>
    db.activityDelivery.updateMany({ where: { orgId, cadence }, data: { nextAt: new Date(Date.now() - minutes * 60000), enabled } }));
  await update('monthly', 42, true);
  await update('weekly', 7, true);
  await update('daily', 80, false);
  const report = await health();
  expect(report.overall).not.toBe('ok');
  expect(signal(report)).toEqual({ key: 'activity-delayed', label: expect.any(String), count: before + 1, screen: null });
  const items = (await list()).body.schedules;
  expect(items.filter((s: any) => s.delayed).map((s: any) => s.cadence)).toEqual(['monthly']);
  await request(app).get('/api/ops/health').set(at(owner)).expect(403);
  await update('monthly', 42, false);
  expect(signal(await health()).count).toBe(before);
});

it('schedules two private links and keeps the other delivery running after one person loses branch access', async () => {
  const { owner, reader, save, list, draft, inbox, branchId, orgId } = await setup();
  const { periods } = (await list().expect(200)).body;
  const recipients = [{ recipientId: owner.userId }, { recipientId: reader.userId }];
  const group = { branchId, cadence: 'monthly', filters: draft.filters, reviewedNextAt: periods.monthly.nextAt, recipients };
  await save(group, reader).expect(403);
  await save({ ...group, recipients: Array.from({ length: 26 }, (_, i) => ({ recipientId: 'user-' + i })) }).expect(400);
  await save({ ...group, recipients: [recipients[0], recipients[0]] }).expect(400);
  await save({ ...group, recipients: [recipients[0], { recipientId: (await company()).userId }] }).expect(403);
  await save({ ...group, reviewedNextAt: '2000-01-01T03:30:00.000Z' }).expect(409);
  expect((await list()).body.schedules).toHaveLength(0);
  const results = await Promise.all([save(group), save({ ...group, recipients: [...recipients].reverse() })]);
  expect(results.map(r => r.status).sort()).toEqual([200, 409]);
  expect(results.find(r => r.status === 200)?.body).toMatchObject({ scheduled: true, count: 2, nextAt: group.reviewedNextAt });
  const rows = (await list().expect(200)).body.schedules;
  expect(rows).toHaveLength(2);
  expect((await list(reader).expect(200)).body.schedules).toMatchObject([{ recipientId: reader.userId }]);
  const when = new Date(group.reviewedNextAt);
  await runActivityDeliveries(when);
  const delivered = await inbox();
  expect(delivered.map(n => n.userId).sort()).toEqual([owner.userId, reader.userId].sort());
  expect(delivered.every(n => !n.linkJson?.includes(reader.userId) && !n.linkJson?.includes(owner.userId))).toBe(true);
  const previous = JSON.parse(JSON.parse(delivered[0].linkJson!).params.activity);
  const query = { report: 'summary', branchId, from: previous.from, to: previous.to };
  const audit = () => request(app).get('/api/orgs/' + orgId + '/audit').set(at(reader)).query(query);
  await audit().expect(200);
  await db.userBranchMembership.deleteMany({ where: { userId: reader.userId, branchId } });
  await audit().expect(403);
  const next = activitySlot('monthly', when).nextAt;
  await runActivityDeliveries(next);
  await runActivityDeliveries(next);
  const notices = await inbox();
  expect(notices.filter(n => n.userId === reader.userId)).toHaveLength(1);
  expect(notices.filter(n => n.userId === owner.userId)).toHaveLength(2);
  expect((await list()).body.schedules).toEqual(expect.arrayContaining([
    expect.objectContaining({ recipientId: reader.userId, enabled: false, outcome: 'access_changed' }),
    expect.objectContaining({ recipientId: owner.userId, enabled: true, outcome: 'delivered' }),
  ]));
});

it('rolls back the entire group when a saved schedule has changed since review', async () => {
  const { owner, reader, save, list, draft, branchId } = await setup();
  await save(draft).expect(200);
  const { schedules: [row], periods } = (await list().expect(200)).body;
  const group = { branchId, cadence: draft.cadence, filters: { ...draft.filters, entity: 'User' },
    reviewedNextAt: periods.monthly.nextAt, recipients: [{ recipientId: owner.userId },
      { recipientId: reader.userId, replace: { id: row.id, updatedAt: '2000-01-01T00:00:00.000Z' } }] };
  await save(group).expect(409);
  expect((await list()).body.schedules).toEqual([row]);
  group.recipients[1].replace!.updatedAt = row.updatedAt;
  await save(group).expect(200);
  const saved = (await list()).body.schedules;
  expect(saved).toHaveLength(2);
  expect(saved.map((s: typeof row) => s.filters.entity)).toEqual(['User', 'User']);
});

it('distinguishes similar names and the You label only in the administrator directory', async () => {
  const { owner, reader, orgId, branchId, role, list } = await setup();
  const email = rnd() + '@example.com';
  const { user } = (await request(app).post('/api/users').set(at(owner)).send({
    email, fullName: 'Branch   READER', password: 'Passw0rd!23', orgIds: [orgId], branchIdsByOrg: { [orgId]: [branchId] },
  }).expect(201)).body;
  await request(app).post('/api/orgs/' + orgId + '/users/' + user.id + '/roles').set(at(owner)).send({ roleId: role.id, branchId }).expect(201);
  const directory = async () => (await list().expect(200)).body.recipients;
  expect(await directory()).toContainEqual({ id: user.id, name: 'Branch   READER (' + email + ')' });
  expect((await list(reader).expect(200)).body.recipients).toEqual([{ id: reader.userId, name: 'Branch reader' }]);
  await db.user.update({ where: { id: user.id }, data: { fullName: 'Ｙou' } });
  expect(await directory()).toContainEqual({ id: user.id, name: 'Ｙou (' + email + ')' });
  expect(await directory()).toContainEqual({ id: reader.userId, name: 'Branch reader' });
});

it('keeps older links intact without carrying their result onto replacement filters', async () => {
  const { reader, save, list, draft, read, inbox, orgId, branchId } = await setup();
  await save(draft).expect(200);
  const row = await read();
  const now = new Date();
  const { nextAt } = activitySlot('monthly', now);
  await runInTenant(orgId, () => db.activityDelivery.update({ where: { id: row.id }, data: { nextAt: now } }));
  expect(await deliverActivity(orgId, row.id, now)).toBe('delivered');
  const previous = await read();
  expect(previous).toMatchObject({ outcome: 'delivered', period: { from: activitySlot('monthly', now).from } });
  const replacement = { ...draft, filters: { ...draft.filters, entity: 'User', columns: ['action'] },
    reviewedNextAt: nextAt.toISOString(), replace: { id: row.id, updatedAt: previous.updatedAt } };
  await save(replacement).expect(200);
  await save(replacement).expect(409);
  for (const current of [await read(), (await list(reader)).body.schedules[0]]) {
    expect(current).toMatchObject({ id: row.id, enabled: true, filters: replacement.filters, lastAt: null, outcome: null, period: null });
  }
  const activity = (notice: { linkJson: string | null }) => JSON.parse(JSON.parse(notice.linkJson!).params.activity);
  const original = await inbox();
  expect(original).toHaveLength(1);
  expect(activity(original[0])).toMatchObject({ ...draft.filters, branchId });
  expect(await deliverActivity(orgId, row.id, nextAt)).toBe('delivered');
  expect(await deliverActivity(orgId, row.id, nextAt)).toBe('idle');
  const all = await inbox();
  expect(all).toHaveLength(2);
  expect(activity(all.find(n => n.id !== original[0].id)!)).toMatchObject({ ...replacement.filters, branchId, from: activitySlot('monthly', nextAt).from });
  expect((await list(reader)).body.schedules[0]).toMatchObject({ outcome: 'delivered', period: { from: activitySlot('monthly', nextAt).from } });
});

it('does not present a link posted before a legacy filter change as a current delivery', async () => {
  const { reader, save, list, draft, read, inbox, orgId } = await setup();
  await save(draft).expect(200);
  const row = await read();
  expect(await deliverActivity(orgId, row.id, new Date(row.nextAt))).toBe('delivered');
  expect((await read()).outcome).toBe('delivered');
  await runInTenant(orgId, () => db.activityDelivery.update({ where: { id: row.id },
    data: { filters: { ...draft.filters, columns: ['action', 'by'] } } }));
  expect(await read()).toMatchObject({ outcome: 'unverified', period: null });
  expect((await list(reader)).body.schedules[0]).toMatchObject({ outcome: 'unverified', period: null });
  expect(await inbox()).toHaveLength(1);
});
