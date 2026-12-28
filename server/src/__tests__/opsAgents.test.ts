import { afterAll, expect, it } from 'vitest';
import request from 'supertest';
const { buildApp } = await import('../app.js');
const { platformPrisma: db } = await import('../utils/platformPrisma.js');
const { opsKit, at, bearer } = await import('./opsTestKit.js');
const { prepareTeam } = await import('../services/aiWorkspace/team.js');
const app = buildApp().listen(0, '127.0.0.1');
afterAll(() => new Promise(done => app.close(done)));
const { company, staff } = opsKit(app);
const path = '/api/ops/assistants/agents';
const agent = { name: 'Care lead', description: 'Review the urgent support queue.', instructions: 'Check the oldest first. NOTE_PRIVATE',
  checks: ['support'], threshold: 2, schedule: 'every15m', starter: 'Show urgent tickets' };

it('restricts creation, scopes reports, respects pauses and protects concurrent owner edits', async () => {
  const owner = await staff('SUPER_ADMIN');
  const support = await staff('SUPPORT');
  const customer = await company('customer');
  const list = () => request(app).get(path).set(owner.h).expect(200);
  const save = (body: object) => request(app).post(path).set(owner.h).send(body);
  const toggle = (open: boolean) => request(app).put('/api/ops/switches/opsCopilots').set(owner.h).send({ open }).expect(200);
  const first = { revision: null, agent };
  try {
    for (const headers of [at(customer), support.h]) {
      await request(app).get(path).set(headers).expect(403);
      await request(app).get(path + '/sales/report').set(headers).expect(403);
      await request(app).post(path).set(headers).send(first).expect(403);
    }
    await request(app).post(path).set(bearer(owner)).send(first).expect(403);
    expect((await list()).body.agents.map((a: any) => a.id)).toEqual(['sales', 'support', 'finance', 'operations']);
    for (const invalid of [{ name: 'Sales' }, { checks: [] }, { checks: ['send'] }, { checks: ['sales', 'sales'] },
      { threshold: 0 }, { schedule: 'now' }, { autoSend: true }]) {
      await save({ ...first, agent: { ...agent, ...invalid } }).expect(400);
    }
    const created = await Promise.all([save(first), save(first)]);
    expect(created.map(r => r.status).sort()).toEqual([200, 409]);
    const { id, revision } = created.find(r => r.status === 200)!.body;
    const report = () => request(app).get(path + '/' + id + '/report').set(owner.h);
    await report().expect(403);
    await toggle(true);
    const ticket = await db.supportTicket.create({ data: { accountId: customer.accountId, orgId: customer.orgId,
      openedByUserId: customer.userId, subject: 'PRIVATE_TICKET', priority: 'URGENT' } });
    const result = await report().expect(200);
    expect(result.body.results).toEqual([{ id, rows: [{ check: 'support', count: expect.any(Number) }] }]);
    expect(result.body.results[0].rows[0].count).toBeGreaterThan(0);
    expect(result.text).not.toContain(ticket.id);
    expect(result.text).not.toMatch(/PRIVATE_TICKET|NOTE_PRIVATE/);
    await prepareTeam();
    const team = (await list()).body;
    expect(team.latest.results.find((r: any) => r.id === id)).toEqual(result.body.results[0]);
    expect(team.agents.find((a: any) => a.id === id)).toMatchObject(agent);
    await save({ id, revision, agent: { ...agent, schedule: 'paused' } }).expect(200);
    await save({ id, revision, agent }).expect(409);
    expect((await list()).body.latest).toBeNull();
    await report().expect(403);
    await prepareTeam();
    expect((await list()).body.latest.results.some((r: any) => r.id === id)).toBe(false);
    await toggle(false);
    expect((await list()).body.latest).toBeNull();
    const events = await db.operatorAuditEvent.findMany({ where: { operatorUserId: owner.userId, action: { startsWith: 'OPS_AGENT_' } } });
    expect(events).toHaveLength(2);
    expect(JSON.stringify(events)).not.toContain('NOTE_PRIVATE');
  } finally {
    await db.platformSetting.deleteMany({ where: { key: { in: ['ops.ai.agents', 'ops.ai.agentReports', 'ops.ai.team', 'switch.opsCopilots'] } } });
  }
}, 90000);

it('keeps trial totals aligned with Delegate work and retires old reports', async () => {
  const owner = await staff('SUPER_ADMIN');
  const trial = await company('agent-check');
  const accountId = trial.accountId;
  const list = async () => (await request(app).get(path).set(owner.h).expect(200)).body;
  const report = async () => (await request(app).get(path + '/sales/report').set(owner.h).expect(200)).body;
  const check = async () => (await report()).results[0].rows.find((r: { check: string }) => r.check === 'trial');
  const grants = { onboarding: false, trial: true, renewal: false };
  const assign = async (revision: string | null, enabled = true) => (await request(app)
    .post('/api/ops/assistants/assignments').set(owner.h)
    .send({ action: 'delegate', grants: { ...grants, trial: enabled }, revision }).expect(200)).body;
  const setting = (key: string, value: import('../generated/platform/index.js').Prisma.InputJsonValue) => db.platformSetting.update({ where: { key }, data: { value } });
  const past = new Date(Date.now() - 31 * 60000).toISOString();
  try {
    await request(app).put('/api/ops/switches/opsCopilots').set(owner.h).send({ open: true }).expect(200);
    await db.subscription.update({ where: { accountId }, data: { status: 'trialing',
      createdAt: new Date(Date.now() - 10 * 86400000), trialEndsAt: new Date(Date.now() + 3 * 86400000) } });
    const emails = await db.emailOutbox.count({ where: { accountId } });
    expect(await check()).toMatchObject({ count: null });
    const assigned = await assign(null);
    const before = assigned.open.filter((t: { agent: string }) => t.agent === 'trial').length;
    expect(before).toBeGreaterThan(0);
    expect(await check()).toMatchObject({ count: before });
    await db.billingReminderPreference.upsert({ where: { accountId }, create: { accountId, trials: false, updatedBy: owner.userId }, update: { trials: false } });
    // Even before reconciliation, an opted-out customer cannot count as work.
    expect(await check()).toMatchObject({ count: before - 1 });
    await prepareTeam();
    const latest = (await list()).latest;
    expect(latest).toBeTruthy();
    await setting('ops.ai.agentReports', { ...latest, at: past });
    expect((await list()).latest).toBeNull();
    await setting('ops.ai.agentReports', latest);
    await assign(assigned.revision, false);
    expect((await list()).latest).toBeNull();
    expect(await check()).toMatchObject({ count: null });
    const state = await request(app).get('/api/ops/assistants/assignments').set(owner.h).expect(200);
    await assign(state.body.revision);
    await setting('ops.ai.assignmentRun', past);
    expect(await check()).toMatchObject({ count: null, delayed: true });
    expect(JSON.stringify(await report())).not.toContain(accountId);
    expect(await db.emailOutbox.count({ where: { accountId } })).toBe(emails);
  } finally {
    await db.platformSetting.deleteMany({ where: { key: { in: ['ops.ai.agents', 'ops.ai.agentReports', 'ops.ai.team',
      'switch.opsCopilots', 'ops.ai.assignments', 'ops.ai.assignmentRun', 'ops.ai.responsibilities'] } } });
  }
}, 90000);
