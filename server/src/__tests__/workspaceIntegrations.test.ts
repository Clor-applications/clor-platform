import { afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';

/**
 * Workspace Integrations (services/workspace/integrations.ts): what connects a
 * company to the outside, whether it works, and where it is managed. Only
 * lines for things that exist; health as the jobs already judge it.
 */
const { buildApp } = await import('../app.js');
const { platformPrisma } = await import('../utils/platformPrisma.js');
const { peoplePrisma } = await import('../utils/peoplePrisma.js');
const { runInTenant } = await import('../utils/tenantScope.js');

const app = buildApp().listen(0, '127.0.0.1');
afterAll(async () => {
  await new Promise((done) => app.close(done));
});

const rnd = () => Math.random().toString(36).slice(2, 8);
type Ctx = { token: string; orgId: string; branchId: string; userId: string; accountId: string };
const at = (c: Ctx) => ({ Authorization: `Bearer ${c.token}`, 'x-org-id': c.orgId, 'x-branch-id': c.branchId });

async function makeOwner(): Promise<Ctx> {
  const email = `int.${Date.now()}.${rnd()}@example.com`;
  const signup = await request(app).post('/api/auth/signup').send({ email, password: 'Passw0rd!23', name: 'Owner' }).expect(200);
  const setup = await request(app).post('/api/auth/setup-company').set('Authorization', `Bearer ${signup.body.token}`).send({ companyName: `Int Co ${rnd()}`, state: 'Karnataka' }).expect(200);
  const user = await platformPrisma.user.findFirstOrThrow({ where: { email }, select: { id: true, accountId: true } });
  return { token: signup.body.token, orgId: setup.body.company.orgId, branchId: setup.body.branch.id, userId: user.id, accountId: user.accountId };
}

const list = (c: Ctx) => request(app).get(`/api/orgs/${c.orgId}/workspace/integrations`).set(at(c));
const of = (body: { integrations: { key: string }[] }, key: string) => body.integrations.find((i) => i.key === key) as any;
const integ = (c: Ctx, path: string, body: object) => request(app).post(`/api/orgs/${c.orgId}/attendance/integrations/${path}`).set(at(c)).send(body);

describe('Workspace integrations', () => {
  it('keeps a company collection warning separate from reader contact and connector alerts', async () => {
    const c = await makeOwner(), other = await makeOwner();
    const where = { accountId: c.accountId, orgId: c.orgId };
    const now = new Date();
    await peoplePrisma.attendanceDevice.create({ data: {
      ...where, serialNumber: 'SN' + rnd(), name: 'Gate', vendor: 'ADMS', createdByUserId: c.userId, lastSeenAt: now,
    } });
    await integ(c, 'agents', { name: 'Office' }).expect(201);
    const agent = await peoplePrisma.siteAgent.findFirstOrThrow({ where });
    await peoplePrisma.siteAgent.update({ where: { id: agent.id }, data: { lastSeenAt: now, queueReportedAt: now, pendingLines: 0 } });
    const alert = { ...where, severity: 'critical', details: 'Private diagnostic', openedAt: new Date('2026-10-31T19:00:00Z') };
    await peoplePrisma.readerAlert.createMany({ data: [
      { ...alert, key: 'no-punches', kind: 'no-punches', title: 'No attendance recorded today' },
      { ...alert, key: 'connector:' + agent.id, kind: 'connector', title: 'Connector alert' },
    ] });
    const data = (await list(c).expect(200)).body;
    expect(of(data, 'readers')).toMatchObject({ status: 'attention', parts: [{ name: 'Gate', status: 'ok' }],
      summary: expect.stringContaining('1 Nov 2026'), manageNote: expect.stringContaining('attendance register') });
    expect(of(data, 'connectors')).toMatchObject({ status: 'attention', parts: [{ name: 'Office', status: 'attention' }] });
    expect(JSON.stringify(data)).not.toMatch(/Private diagnostic|recorded today/);
    expect(of((await list(other).expect(200)).body, 'readers')).toBeUndefined();
    await peoplePrisma.readerAlert.updateMany({ where, data: { resolvedAt: now } });
    const cleared = (await list(c).expect(200)).body;
    expect(of(cleared, 'readers')).toMatchObject({ status: 'ok', summary: '1 reader' });
    expect(of(cleared, 'readers')).not.toHaveProperty('manageNote');
    expect(of(cleared, 'connectors').status).toBe('ok');
  });

  it('shows only what exists, says what needs a look first, and where each is managed', async () => {
    const c = await makeOwner();
    const none = (await list(c).expect(200)).body;
    expect(none.integrations.filter((i: { key: string }) => i.key !== 'email')).toEqual([]);

    await integ(c, 'agents', { name: 'Head office server' }).expect(201);
    await integ(c, 'webhooks', { name: 'Payroll partner', url: 'https://example.com/hooks/clor', events: ['punch'] }).expect(201);
    await integ(c, 'keys', { name: 'Canteen system', scopes: ['attendance:read'], allowedIps: '' }).expect(201);

    const body = (await list(c).expect(200)).body;
    /* A connector that has never called in needs a look, and comes first. */
    expect(body.integrations[0].key).toBe('connectors');
    expect(of(body, 'connectors')).toMatchObject({ status: 'attention', manage: { app: 'people', screen: 'integrations' }, parts: [{ name: 'Head office server', status: 'attention', note: 'Not connected yet' }] });
    expect(of(body, 'webhooks')).toMatchObject({ status: 'ok', parts: [{ name: 'Payroll partner', status: 'ok' }] });
    expect(of(body, 'apiKeys')).toMatchObject({ status: 'ok', manage: { app: 'admin', screen: 'credentials' }, parts: [{ name: 'Canteen system', status: 'ok' }] });

    /* Failed webhook deliveries this week turn the webhook to needs a look. */
    const hook = await peoplePrisma.webhook.findFirstOrThrow({ where: { orgId: c.orgId } });
    const event = { accountId: c.accountId, orgId: c.orgId, webhookId: hook.id, event: 'punch', body: 'private-event' };
    const pending = await runInTenant(c.orgId, () => peoplePrisma.webhookDelivery.create({ data: { ...event, status: 'PENDING' } }));
    await runInTenant(c.orgId, () => peoplePrisma.webhookDelivery.create({ data: { ...event, status: 'OK', deliveredAt: new Date() } }));
    const waiting = of((await list(c).expect(200)).body, 'webhooks');
    expect(waiting).toMatchObject({ status: 'attention', summary: '1 webhook, 1 update waiting', parts: [{ delivery: { pending: 1 }, status: 'attention' }] });
    expect(JSON.stringify(waiting)).not.toContain('private-event');
    await runInTenant(c.orgId, () => peoplePrisma.webhookDelivery.update({ where: { id: pending.id }, data: { status: 'OK', deliveredAt: new Date() } }));
    expect(of((await list(c).expect(200)).body, 'webhooks').status).toBe('ok');
    await runInTenant(c.orgId, () => peoplePrisma.webhookDelivery.create({ data: { accountId: c.accountId, orgId: c.orgId, webhookId: hook.id, event: 'punch', body: '{}', status: 'FAILED' } }));
    const after = (await list(c).expect(200)).body;
    expect(of(after, 'webhooks').status).toBe('attention');
    expect(of(after, 'webhooks').parts[0].note).toBe('1 delivery failed this week');
  });

  it('is for whoever may see the company profile, and never another company', async () => {
    const c = await makeOwner();
    await integ(c, 'agents', { name: 'Plant gate PC' }).expect(201);
    const other = await makeOwner();
    const theirs = (await list(other).expect(200)).body;
    expect(theirs.integrations.some((i: { key: string }) => i.key === 'connectors')).toBe(false);
    expect((await request(app).get(`/api/orgs/${c.orgId}/workspace/integrations`).set(at(other))).status).toBeGreaterThanOrEqual(400);
  });
});
