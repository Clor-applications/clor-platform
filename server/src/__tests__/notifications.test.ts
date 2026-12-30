import { describe, it, expect, afterAll } from 'vitest';
import request from 'supertest';

/**
 * The bell every app shares: who is told (by permission, directly or
 * through a role profile, administrators always), the inbox and read state
 * per person, and the producers — a reader alert, a person the directory
 * added, someone joining or leaving, a document about to expire.
 */

const { buildApp } = await import('../app.js');
const { platformPrisma } = await import('../utils/platformPrisma.js');
const { peoplePrisma } = await import('../utils/peoplePrisma.js');
const { usersWithPermission, notifyPermission, notifyPermissionOnce, pruneNotifications } = await import('../services/notifications.js');
const { runReaderChecks } = await import('../services/attendance/readerHealth.js');
const { runDocumentReminders } = await import('../services/people/documentReminders.js');
const { runBooksDigest, booksDigestFor } = await import('../services/booksDigest.js');

const app = buildApp().listen(0, '127.0.0.1');
afterAll(async () => {
  await new Promise((done) => app.close(done));
  await platformPrisma.$disconnect();
  await peoplePrisma.$disconnect();
});

const rnd = () => Math.random().toString(36).slice(2, 8);
type Ctx = { token: string; orgId: string; branchId: string; userId: string; accountId: string };
const at = (c: Ctx) => ({ Authorization: `Bearer ${c.token}`, 'x-org-id': c.orgId, 'x-branch-id': c.branchId });
async function makeOwner(): Promise<Ctx> {
  const email = `bell.${Date.now()}.${rnd()}@example.com`;
  const signup = await request(app).post('/api/auth/signup').send({ email, password: 'Passw0rd!23', name: 'Owner' }).expect(200);
  const setup = await request(app).post('/api/auth/setup-company').set('Authorization', `Bearer ${signup.body.token}`).send({ companyName: `Bell Co ${Date.now()}-${rnd()}`, state: 'Karnataka' }).expect(200);
  const ctx = { token: signup.body.token, orgId: setup.body.company.orgId, branchId: setup.body.branch.id, userId: '', accountId: '' };
  await request(app).put(`/api/orgs/${ctx.orgId}/features`).set(at(ctx)).send({ features: { people: true, attendance: true, payroll: true } }).expect(200);
  const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${ctx.token}`).expect(200);
  ctx.userId = me.body.user.id;
  ctx.accountId = me.body.user.accountId;
  return ctx;
}
const inbox = (c: Ctx) => request(app).get(`/api/orgs/${c.orgId}/notifications/inbox`).set(at(c));

describe('who is told', () => {
  it('finds the people holding a permission, and administrators always', async () => {
    const c = await makeOwner();
    expect(await usersWithPermission(c.accountId, c.orgId, 'PEOPLE::Employees::EDIT')).toEqual([c.userId]);
    expect(await usersWithPermission(c.accountId, c.orgId, 'NOPE::Nothing::VIEW')).toEqual([c.userId]);
    /* A viewer added with only VIEW on employees is not told about edits. */
    const role = await request(app).post(`/api/orgs/${c.orgId}/roles`).set(at(c)).send({ name: 'Viewer', roleType: 'CUSTOM', permissions: ['PEOPLE::Employees::VIEW'] }).expect(201);
    const u = await request(app).post('/api/users').set(at(c)).send({ email: `v.${rnd()}@example.com`, fullName: 'View Only', password: 'Viewer!2026pass', orgIds: [c.orgId], branchIdsByOrg: { [c.orgId]: [c.branchId] } }).expect(201);
    const viewerId = u.body.user?.id || u.body.id;
    await request(app).post(`/api/orgs/${c.orgId}/users/${viewerId}/roles`).set(at(c)).send({ roleId: role.body.role?.id || role.body.id }).expect(201);
    expect((await usersWithPermission(c.accountId, c.orgId, 'PEOPLE::Employees::EDIT')).sort()).toEqual([c.userId]);
    expect((await usersWithPermission(c.accountId, c.orgId, 'PEOPLE::Employees::VIEW')).sort()).toEqual([c.userId, viewerId].sort());
  });
});

describe('the inbox', () => {
  it('lists a person’s own notifications, counts unread, marks read, and keeps companies apart', async () => {
    const a = await makeOwner();
    const b = await makeOwner();
    expect((await inbox(a).expect(200)).body).toEqual({ unread: 0, notifications: [] });
    expect(await notifyPermission(a.accountId, a.orgId, 'SETTINGS::Users::EDIT', { kind: 'test.hello', title: 'Hello', body: 'World', link: { app: 'accounting', screen: 'settingsUsers' } })).toBe(1);
    /* Not twice for the same open thing; again once it is read. */
    expect(await notifyPermissionOnce(a.accountId, a.orgId, 'SETTINGS::Users::EDIT', { kind: 'reader.alert', title: 'Gate down', dedupeKey: 'offline:dev1' })).toBe(1);
    expect(await notifyPermissionOnce(a.accountId, a.orgId, 'SETTINGS::Users::EDIT', { kind: 'reader.alert', title: 'Gate still down', dedupeKey: 'offline:dev1' })).toBe(0);
    const list = await inbox(a).expect(200);
    expect(list.body.unread).toBe(2);
    expect(list.body.notifications.map((n: any) => n.title)).toEqual(['Gate down', 'Hello']);
    expect(list.body.notifications[1].link).toEqual({ app: 'accounting', screen: 'settingsUsers' });
    expect((await inbox(b).expect(200)).body.unread).toBe(0);
    /* The one who did it is not told. */
    expect(await notifyPermission(a.accountId, a.orgId, 'SETTINGS::Users::EDIT', { kind: 'test.self', title: 'Mine' }, { except: a.userId })).toBe(0);
    const id = list.body.notifications[1].id;
    expect((await request(app).post(`/api/orgs/${a.orgId}/notifications/inbox/read`).set(at(a)).send({ ids: [id] }).expect(200)).body).toEqual({ marked: 1, unread: 1 });
    expect(await notifyPermissionOnce(a.accountId, a.orgId, 'SETTINGS::Users::EDIT', { kind: 'reader.alert', title: 'Gate down again', dedupeKey: 'offline:dev1' })).toBe(0);
    expect((await request(app).post(`/api/orgs/${a.orgId}/notifications/inbox/read`).set(at(a)).send({ all: true }).expect(200)).body).toEqual({ marked: 1, unread: 0 });
    expect(await notifyPermissionOnce(a.accountId, a.orgId, 'SETTINGS::Users::EDIT', { kind: 'reader.alert', title: 'Gate down again', dedupeKey: 'offline:dev1' })).toBe(1);
    /* B cannot read A's inbox through A's organisation id. */
    await request(app).get(`/api/orgs/${a.orgId}/notifications/inbox`).set(at(b)).expect(403);
  });

  /* Production, 9 Nov 2026: a daily digest stacked once a day for two weeks and the bell said 18. Stacked rows read as one; the badge counts distinct unread notices. */
  it('reads a daily notice stacked over many days as one, and counts distinct unread notices', async () => {
    const a = await makeOwner();
    for (let d = 1; d <= 5; d += 1) {
      await platformPrisma.notification.create({ data: { accountId: a.accountId, orgId: a.orgId, userId: a.userId, kind: 'people.task', title: '3 joining and leaving tasks due or late', linkJson: JSON.stringify({ app: 'people', screen: 'checklists' }), dedupeKey: `lifecycle-digest:${a.userId}:2026-10-0${d}` } });
    }
    await platformPrisma.notification.create({ data: { accountId: a.accountId, orgId: a.orgId, userId: a.userId, kind: 'people.obligation', title: 'Due soon: PF return', body: 'Due 15 Nov 2026.' } });
    const list = (await inbox(a).expect(200)).body;
    expect(list.unread).toBe(2);
    expect(list.notifications.map((n: any) => n.title)).toEqual(['Due soon: PF return', '3 joining and leaving tasks due or late']);
    const admin = (await request(app).get(`/api/orgs/${a.orgId}/workspace/inbox`).set(at(a)).expect(200)).body;
    expect(admin.unread).toBe(list.unread);
    expect(admin.updates.map((n: any) => n.id)).toEqual(list.notifications.map((n: any) => n.id));
    expect((await request(app).post(`/api/orgs/${a.orgId}/notifications/inbox/read`).set(at(a)).send({ ids: [list.notifications[1].id] }).expect(200)).body.unread).toBe(1);
    expect((await request(app).post(`/api/orgs/${a.orgId}/notifications/inbox/read`).set(at(a)).send({ all: true }).expect(200)).body.unread).toBe(0);
  });
});

describe('a person’s own choices', () => {
  it('muting a kind stops it reaching them, for that company only; old rows are pruned', async () => {
    const c = await makeOwner();
    const mutes = (b: unknown) => request(app).post(`/api/orgs/${c.orgId}/notifications/inbox/mutes`).set(at(c)).send(b as any);
    expect((await mutes({ kind: 'reader.alert', muted: true }).expect(200)).body.mutes).toEqual(['reader.alert']);
    await mutes({ kind: 'Bad Kind!', muted: true }).expect(400);
    expect(await notifyPermission(c.accountId, c.orgId, 'SETTINGS::Users::EDIT', { kind: 'reader.alert', title: 'Muted one' })).toBe(0);
    expect(await notifyPermission(c.accountId, c.orgId, 'SETTINGS::Users::EDIT', { kind: 'scim.user', title: 'Still here' })).toBe(1);
    expect((await request(app).get(`/api/orgs/${c.orgId}/notifications/inbox/mutes`).set(at(c)).expect(200)).body.mutes).toEqual(['reader.alert']);
    expect((await mutes({ kind: 'reader.alert', muted: false }).expect(200)).body.mutes).toEqual([]);
    expect(await notifyPermission(c.accountId, c.orgId, 'SETTINGS::Users::EDIT', { kind: 'reader.alert', title: 'Back' })).toBe(1);
    /* Pruning: read rows older than 90 days and unread older than 180 go; the rest stay. */
    const rows = await platformPrisma.notification.findMany({ where: { orgId: c.orgId } });
    const day = 86_400_000;
    await platformPrisma.notification.update({ where: { id: rows[0].id }, data: { readAt: new Date(), createdAt: new Date(Date.now() - 91 * day) } });
    await platformPrisma.notification.update({ where: { id: rows[1].id }, data: { createdAt: new Date(Date.now() - 120 * day) } });
    expect(await pruneNotifications()).toBeGreaterThanOrEqual(1);
    const left = await platformPrisma.notification.findMany({ where: { orgId: c.orgId } });
    expect(left.map((r) => r.id)).not.toContain(rows[0].id);
    expect(left.map((r) => r.id)).toContain(rows[1].id);
  });
});

describe('what produces them', () => {
  it('a quiet reader, a person added by the directory, someone joining and leaving, a document about to expire', async () => {
    const c = await makeOwner();
    /* Reader gone quiet. */
    const reader = (await request(app).post(`/api/orgs/${c.orgId}/attendance/devices`).set(at(c)).send({ serialNumber: `BELL${rnd().toUpperCase()}`, name: 'Bell gate', direction: 'both' }).expect(201)).body.device;
    await peoplePrisma.attendanceDevice.update({ where: { id: reader.id }, data: { lastSeenAt: new Date(Date.now() - 2 * 3_600_000) } });
    await runReaderChecks();
    await runReaderChecks();
    let items = (await inbox(c).expect(200)).body.notifications;
    expect(items.filter((n: any) => n.kind === 'reader.alert')).toHaveLength(1);
    expect(items[0].link).toMatchObject({ app: 'attendance', screen: 'readerHealth' });

    /* The directory adds a person. */
    const scim = (await request(app).post(`/api/orgs/${c.orgId}/security/scim`).set(at(c)).expect(201)).body.token;
    await request(app).post('/scim/v2/Users').set('Authorization', `Bearer ${scim}`).send({ userName: `dir.${rnd()}@example.com`, name: { givenName: 'Dir', familyName: 'Person' } }).expect(201);
    items = (await inbox(c).expect(200)).body.notifications;
    expect(items.find((n: any) => n.kind === 'scim.user')?.title).toMatch(/Dir Person .* was added by directory sync/);

    /* Joined and left: told the people who manage employees other than the one who did it — here the owner did it, so nobody; the mail still records the event for extra recipients. */
    const emp = (await request(app).post(`/api/orgs/${c.orgId}/people/employees`).set(at(c)).send({ name: 'New Joiner', code: 'NJ1', dateOfJoining: '2026-10-01' }).expect(201)).body.employee;
    await new Promise((r) => setTimeout(r, 200));
    expect((await inbox(c).expect(200)).body.notifications.find((n: any) => n.kind === 'people.joined')).toBeUndefined();
    /* A document expiring within 30 days: announced once, to HR, with an e-mail. */
    const soon = new Date(Date.now() + 10 * 86_400_000 + 330 * 60_000).toISOString().slice(0, 10);
    const doc = await peoplePrisma.employeeDocument.create({ data: { accountId: c.accountId, orgId: c.orgId, employeeId: emp.id, kind: 'OTHER', title: 'Work visa', mime: 'application/pdf', size: 1, data: Buffer.from('x'), expiresOn: soon, uploadedByUserId: c.userId } });
    expect(await runDocumentReminders()).toBeGreaterThanOrEqual(1);
    expect(await runDocumentReminders()).toBe(0);
    const n = (await inbox(c).expect(200)).body.notifications.find((x: any) => x.kind === 'people.document_expiring');
    expect(n?.title).toMatch(/New Joiner’s Work visa expires in (9|10) days/);
    expect(n?.link).toEqual({ app: 'people', screen: 'employees', params: { id: emp.id } });
    expect((await peoplePrisma.employeeDocument.findUnique({ where: { id: doc.id } }))?.expiryNotifiedAt).toBeTruthy();
    expect(await platformPrisma.emailOutbox.count({ where: { orgId: c.orgId, templateKey: 'people.document_expiring' } })).toBe(1);
  });
});

describe('the books, in the shared bell', () => {
  it('overdue invoices and payables due this week become one reminder each, once while unread', async () => {
    const c = await makeOwner();
    const inv = (await request(app).post(`/api/orgs/${c.orgId}/invoices`).set(at(c)).send({ date: '2026-09-01', dueDate: '2026-09-15', customerName: 'Late Payer', subtotal: 1000, gstTotal: 0, total: 1000, items: [{ description: 'Work', quantity: 1, rate: 1000, gstRate: 0 }] }).expect(201)).body.invoice;
    const { prisma } = await import('../utils/prisma.js');
    await prisma.invoice.update({ where: { id: inv.id }, data: { status: 'Unpaid', dueDate: '2026-09-15' } });
    const d = await booksDigestFor(c.orgId, new Date('2026-10-18T04:00:00Z'));
    expect(d.overdue).toEqual({ count: 1, amount: 1000 });
    await runBooksDigest(new Date('2026-10-18T04:00:00Z'));
    await runBooksDigest(new Date('2026-10-19T04:00:00Z'));
    const rows = (await inbox(c).expect(200)).body.notifications.filter((n: any) => n.kind === 'books.overdue');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ title: '1 invoice overdue', body: '₹1,000.00 past due date', link: { app: 'accounting', screen: 'invoices' } });
  });
});


describe('Books automation settings', () => {
  it('keeps existing defaults, honours company-specific switches and records deliveries without posting or approving', async () => {
    const c = await makeOwner();
    const other = await makeOwner();
    const path = (x: Ctx) => `/api/orgs/${x.orgId}/automations?module=accounting`;
    const read = (x: Ctx) => request(app).get(path(x)).set(at(x));
    const save = (automations: object) => request(app).put(path(c)).set(at(c)).send({ automations });
    const rules = (await read(c).expect(200)).body.automations;
    expect(Object.fromEntries(rules.map((r: any) => [r.key, r.on]))).toEqual({
      'accounting.overdue': true, 'accounting.payables': true, 'accounting.approvals': false, 'accounting.drafts': false,
    });
    await save({ 'accounting.drafts': { on: true, n: 31 } }).expect(400);
    await save({ 'workspace.closureSoon': { on: true } }).expect(400);
    await save({ 'accounting.overdue': { on: false }, 'accounting.payables': { on: false },
      'accounting.drafts': { on: true, n: 2 }, 'accounting.approvals': { on: true, n: 3 } }).expect(200);
    expect((await read(other).expect(200)).body.automations).toMatchObject(rules.map((r: any) => ({ key: r.key, on: r.on })));
    const { prisma } = await import('../utils/prisma.js');
    const { accountId, orgId, branchId, userId } = c;
    const doc = { accountId, orgId, branchId, createdByUserId: userId, itemsJson: '[]', total: 500, date: '2026-09-01', dueDate: '2026-09-15' };
    await prisma.invoice.create({ data: { ...doc, number: 'QA-1', customerName: 'QA', status: 'Unpaid' } });
    const draft = await prisma.invoice.create({ data: { ...doc, number: 'QA-2', customerName: 'QA', status: 'Draft' } });
    await prisma.bill.create({ data: { ...doc, number: 'QA-3', partyName: 'QA', status: 'Unpaid', dueDate: '2026-10-20' } });
    const rule = await prisma.approvalRule.create({ data: { accountId, orgId, docType: 'INVOICE', name: 'Review', approverRoleId: 'review', createdByUserId: userId } });
    const pending = await prisma.approvalRequest.create({ data: { accountId, orgId, branchId, docType: 'INVOICE', docId: draft.id, ruleId: rule.id, requestedByUserId: userId, createdAt: new Date('2026-10-15T04:00:00Z') } });
    const alerts = async () => (await inbox(c).expect(200)).body.notifications.map((n: any) => n.kind).filter((k: string) => k.startsWith('books.')).sort();
    await runBooksDigest(new Date('2026-10-18T03:59:59Z'));
    expect(await alerts()).toEqual(['books.drafts']);
    await runBooksDigest(new Date('2026-10-18T04:00:00Z'));
    await runBooksDigest(new Date('2026-10-19T04:00:00Z'));
    expect(await alerts()).toEqual(['books.approvals', 'books.drafts']);
    expect((await read(c).expect(200)).body.automations.find((r: any) => r.key === 'accounting.approvals').lastRun).toMatchObject({ count: 1, on: '2026-10-18' });
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: draft.id } })).status).toBe('Draft');
    expect((await prisma.approvalRequest.findUniqueOrThrow({ where: { id: pending.id } })).status).toBe('PENDING');
    await save({ 'accounting.overdue': { on: true }, 'accounting.payables': { on: true } }).expect(200);
    await runBooksDigest(new Date('2026-10-19T05:00:00Z'));
    expect(await alerts()).toEqual(['books.approvals', 'books.drafts', 'books.overdue', 'books.payables']);
  });

  it('denies settings and history to a non-admin even if they can read invoices', async () => {
    const c = await makeOwner();
    const email = `books-viewer-${rnd()}@example.com`;
    const password = 'Qa-Viewer-27!';
    const roles = (await request(app).get(`/api/orgs/${c.orgId}/roles`).set(at(c)).expect(200)).body;
    const roleId = (roles.roles || roles).find((r: any) => r.name === 'Accountant').id;
    const viewer = await request(app).post('/api/users').set(at(c)).send({ email, password, fullName: 'Accounts QA', orgIds: [c.orgId], branchIdsByOrg: { [c.orgId]: [c.branchId] } }).expect(201);
    await request(app).post(`/api/orgs/${c.orgId}/users/${viewer.body.user.id}/roles`).set(at(c)).send({ roleId }).expect(201);
    const token = (await request(app).post('/api/auth/login').send({ email, password }).expect(200)).body.token;
    const headers = at({ ...c, token });
    const base = `/api/orgs/${c.orgId}/automations`;
    await request(app).get(base + '?module=accounting').set(headers).expect(403);
    await request(app).put(base + '?module=accounting').set(headers).send({ automations: { 'accounting.drafts': { on: true } } }).expect(403);
    await request(app).get(base + '/accounting.drafts/history').set(headers).expect(403);
  });
});
