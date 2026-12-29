import { afterAll, expect, it } from 'vitest';
import request from 'supertest';
const { buildApp } = await import('../app.js');
const { platformPrisma: db } = await import('../utils/platformPrisma.js');
const { opsKit, at, bearer } = await import('./opsTestKit.js');
const { runAgents } = await import('../services/aiWorkspace/agents.js');
const { recordFollowUps } = await import('../services/aiWorkspace/agentFollowUps.js');

const app = buildApp().listen(0, '127.0.0.1');
const { company, staff } = opsKit(app);
const path = '/api/ops/assistants/agents';
const dueAt = new Date(Date.now() + 3600000).toISOString();
const past = new Date(Date.now() - 60000);
afterAll(async () => {
  await db.opsAgentFollowUp.deleteMany();
  await db.platformSetting.deleteMany({ where: { key: { in: ['ops.ai.agents', 'ops.ai.agentReports', 'switch.opsCopilots',
    'ops.ai.assignments', 'ops.ai.responsibilities', 'ops.ai.assignmentRun'] } } });
  await new Promise(done => app.close(done));
});

it('persists scheduled checks, escalates once and closes only on a fresh zero at or after the deadline', async ({ onTestFinished }) => {
  const owner = await staff('SUPER_ADMIN');
  const other = await staff('SUPPORT');
  const customer = await company('followup');
  const toggle = (open: boolean) => request(app).put('/api/ops/switches/opsCopilots').set(owner.h).send({ open }).expect(200);
  await toggle(true);
  const list = async () => (await request(app).get(path).set(owner.h).expect(200)).body;
  const { switchRevision, revision } = await list();
  const url = path + '/support/follow-ups';
  const start = { action: 'start', queue: 'support', switchRevision, revision, assignmentRevision: null, dueAt };
  const send = (input: object) => request(app).post(url).set(owner.h).send(input);
  for (const h of [at(customer), other.h, bearer(owner)]) await request(app).post(url).set(h).send(start).expect(403);
  for (const bad of [{ dueAt: past.toISOString() }, { queue: 'send' }, { notes: 'PRIVATE' }]) await send({ ...start, ...bad }).expect(400);
  await send({ ...start, queue: 'finance' }).expect(403);
  await send({ ...start, switchRevision: past.toISOString() }).expect(409);
  const ticket = await db.supportTicket.create({ data: { accountId: customer.accountId, orgId: customer.orgId,
    openedByUserId: customer.userId, subject: 'PRIVATE_TICKET', priority: 'URGENT' } });
  onTestFinished(async () => { await db.supportTicket.delete({ where: { id: ticket.id } }); });
  const { id } = (await send(start).expect(200)).body;
  await send(start).expect(409);
  await runAgents('support');
  expect((await list()).followUps.active).toMatchObject([{ id, runs: 0, dueAt, lastCheckedAt: null }]);
  await runAgents();
  const first = (await list()).followUps.active[0];
  expect(first.firstCount).toBeGreaterThan(0);
  expect(first).toMatchObject({ id, runs: 1, lastCount: first.firstCount, escalatedAt: null });
  await db.opsAgentFollowUp.update({ where: { id }, data: { dueAt: past } });
  await runAgents();
  const flagged = (await list()).followUps.active[0];
  expect(flagged.escalatedAt).toBeTruthy();
  expect(flagged.due).toBe(true);
  expect((await request(app).get('/api/ops/assistants').set(owner.h).expect(200)).body.team.followUpsDue).toBe(1);
  await runAgents();
  expect((await list()).followUps.active[0]).toMatchObject({ escalatedAt: flagged.escalatedAt, runs: 3 });
  const record = (time: Date, count: number | null) => db.$transaction(tx =>
    recordFollowUps(tx, time, [{ id: 'support', rows: [{ check: 'support', count }] }]));
  await record(new Date(first.lastCheckedAt), 0);
  await record(new Date(), null);
  expect((await list()).followUps.active[0].runs).toBe(3);
  await toggle(false);
  await runAgents();
  expect((await list()).followUps).toBeUndefined();
  await send(start).expect(403);
  await toggle(true);
  await record(new Date(Date.now() + 1000), 0);
  const { active, recent } = (await list()).followUps;
  expect(active).toHaveLength(0);
  expect(recent[0]).toMatchObject({ id, firstCount: first.firstCount, lastCount: 0, runs: 4, outcome: 'clear' });
  expect(JSON.stringify(recent)).not.toContain('PRIVATE_TICKET');
  expect((await db.supportTicket.findUniqueOrThrow({ where: { id: ticket.id } })).status).toBe('OPEN');
}, 90000);

it('guards deadline edits, stops, agent changes and withdrawn delegation', async () => {
  const owner = await staff('SUPER_ADMIN');
  await request(app).put('/api/ops/switches/opsCopilots').set(owner.h).send({ open: true }).expect(200);
  const list = async () => (await request(app).get(path).set(owner.h).expect(200)).body;
  const { switchRevision, revision, agents } = await list();
  const versions = { switchRevision, revision, assignmentRevision: null };
  const post = (agent: string, input: object) => request(app).post(path + '/' + agent + '/follow-ups').set(owner.h).send({ ...versions, ...input });
  const start = { action: 'start', queue: 'reviews', dueAt };
  const { id } = (await post('finance', start).expect(200)).body;
  const stop = { action: 'stop', id, version: 1 };
  await post('support', stop).expect(409);
  const later = new Date(Date.now() + 7200000).toISOString();
  await post('finance', { ...stop, action: 'reschedule', dueAt: later }).expect(200);
  await post('finance', stop).expect(409);
  expect((await list()).followUps.active.find((a: any) => a.id === id)).toMatchObject({ dueAt: later, version: 2 });
  await post('finance', { ...stop, version: 2 }).expect(200);
  await post('finance', { ...stop, version: 2 }).expect(409);
  const trial = { ...start, queue: 'trial' };
  await post('sales', trial).expect(403);
  const delegate = (enabled: boolean, rev: string | null) => request(app).post('/api/ops/assistants/assignments').set(owner.h)
    .send({ action: 'delegate', revision: rev, grants: { trial: enabled, renewal: false, onboarding: false } }).expect(200);
  const assignmentRevision = (await delegate(true, null)).body.revision;
  await post('sales', trial).expect(409);
  const tracked = (await post('sales', { ...trial, assignmentRevision }).expect(200)).body;
  const row = await db.opsAgentFollowUp.findUniqueOrThrow({ where: { id: tracked.id } });
  const before = new Date(+row.createdAt + 1000);
  const after = new Date(+row.createdAt + 3000);
  await db.opsAgentFollowUp.update({ where: { id: tracked.id }, data: { dueAt: new Date(+row.createdAt + 2000) } });
  const observe = (time: Date, count: number) => db.$transaction(async tx => {
    await tx.platformSetting.update({ where: { key: 'ops.ai.assignmentRun' }, data: { value: time.toISOString() } });
    await recordFollowUps(tx, after, [{ id: 'sales', rows: [{ check: 'trial', count }] }]);
  });
  await observe(before, 0);
  await observe(before, 0);
  expect((await list()).followUps.active[0]).toMatchObject({ id: tracked.id, runs: 1, escalatedAt: null });
  await observe(after, 1);
  expect((await list()).followUps.active[0].escalatedAt).toBeTruthy();
  const revoked = (await delegate(false, assignmentRevision)).body.revision;
  const finance = { ...start, assignmentRevision: revoked };
  await post('finance', finance).expect(200);
  const { id: agentId, ...original } = agents.find((a: any) => a.id === 'finance');
  const save = (agent: object, rev: string | null) => request(app).post(path).set(owner.h).send({ id: agentId, revision: rev, agent }).expect(200);
  const paused = (await save({ ...original, schedule: 'paused' }, revision)).body.revision;
  await post('finance', { ...finance, revision: paused, queue: 'finance' }).expect(403);
  await runAgents();
  expect((await list()).followUps.active[0].runs).toBe(0);
  await save({ ...original, checks: ['finance'] }, paused);
  const tasks = (await list()).followUps;
  expect(tasks.active).toHaveLength(0);
  expect(tasks.recent).toEqual(expect.arrayContaining([
    expect.objectContaining({ queue: 'trial', outcome: 'removed' }), expect.objectContaining({ queue: 'reviews', outcome: 'removed' }),
    expect.objectContaining({ id, outcome: 'stopped' }),
  ]));
  const events = await db.operatorAuditEvent.findMany({ where: { operatorUserId: owner.userId, action: { startsWith: 'OPS_AGENT_FOLLOW_UP_' } } });
  expect(events).toHaveLength(5);
}, 90000);
