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

it('restricts creation, scopes reports, respects pauses and protects concurrent owner edits', async ({ onTestFinished }) => {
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
    onTestFinished(async () => { await db.supportTicket.delete({ where: { id: ticket.id } }); });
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

it('adds confirmed checks only to the current active roster and preserves delegation and agent settings', async () => {
  const owner = await staff('SUPER_ADMIN');
  const customer = await company('checks');
  const support = await staff('SUPPORT');
  const toggle = (open: boolean) => request(app).put('/api/ops/switches/opsCopilots').set(owner.h).send({ open }).expect(200);
  const policy = '/api/ops/assistants/assignments';
  const list = async () => (await request(app).get(path).set(owner.h).expect(200)).body;
  try {
    await toggle(true);
    const { switchRevision } = (await request(app).get(policy).set(owner.h).expect(200)).body;
    const saved = (await request(app).post(path).set(owner.h).send({ revision: null, agent }).expect(200)).body;
    const url = path + '/' + saved.id + '/checks';
    const input = { revision: saved.revision, switchRevision, assignmentRevision: null, checks: ['trial', 'reviews'] };
    const assign = (patch: object) => request(app).post(url).set(owner.h).send({ ...input, ...patch });
    for (const headers of [at(customer), support.h, bearer(owner)]) {
      await request(app).post(url).set(headers).send(input).expect(403);
    }
    for (const patch of [{ checks: [] }, { checks: ['sales', 'sales'] }, { checks: ['send'] }, { schedule: 'manual' }, { prompt: 'private' }]) {
      await assign(patch).expect(400);
    }
    await assign({}).expect(403);
    const grants = { onboarding: false, trial: true, renewal: false };
    const delegated = (await request(app).post(policy).set(owner.h).send({ action: 'delegate', revision: null, grants }).expect(200)).body;
    const assignmentRevision = delegated.revision;
    await assign({}).expect(409);
    await assign({ assignmentRevision, switchRevision: new Date(0).toISOString() }).expect(409);
    await assign({ assignmentRevision, checks: ['support'] }).expect(409);
    await assign({ assignmentRevision, checks: ['renewal'] }).expect(403);
    const { revision } = (await assign({ assignmentRevision }).expect(200)).body;
    await assign({ assignmentRevision, checks: ['finance'] }).expect(409);
    const roster = await list();
    expect(roster.agents.find((a: any) => a.id === saved.id)).toEqual({ ...agent, id: saved.id, checks: ['support', 'trial', 'reviews'] });
    expect((await request(app).get(policy).set(owner.h)).body).toMatchObject({ revision: assignmentRevision, grants });
    const events = await db.operatorAuditEvent.findMany({ where: { operatorUserId: owner.userId, action: 'OPS_AGENT_UPDATED' } });
    expect(events).toHaveLength(1);
    expect(events[0].detail).toEqual({ agentId: saved.id, checks: ['support', 'trial', 'reviews'], schedule: agent.schedule, threshold: agent.threshold });
    const paused = (await request(app).post(path).set(owner.h).send({ id: saved.id, revision, agent: { ...agent, schedule: 'paused' } }).expect(200)).body;
    await assign({ assignmentRevision, revision: paused.revision }).expect(403);
    await toggle(false);
    await request(app).post(path + '/support/checks').set(owner.h).send({ ...input, assignmentRevision, revision: paused.revision }).expect(403);
  } finally {
    await db.platformSetting.deleteMany({ where: { key: { in: ['ops.ai.agents', 'ops.ai.assignments', 'ops.ai.responsibilities',
      'ops.ai.assignmentRun', 'switch.opsCopilots'] } } });
  }
}, 90000);
