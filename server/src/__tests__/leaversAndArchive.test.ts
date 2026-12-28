import { afterAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';

/**
 * People who leave are marked as left, not deleted (services/leavers.ts);
 * companies that stop are archived, read-only and reversible
 * (services/companyArchive.ts).
 */
const { buildApp } = await import('../app.js');
const { platformPrisma } = await import('../utils/platformPrisma.js');
const { peoplePrisma } = await import('../utils/peoplePrisma.js');
const { runInTenant } = await import('../utils/tenantScope.js');
const { forgetArchived } = await import('../services/companyArchive.js');

const app = buildApp().listen(0, '127.0.0.1');
afterAll(async () => {
  await new Promise((done) => app.close(done));
});

const rnd = () => Math.random().toString(36).slice(2, 8);
type Ctx = { token: string; orgId: string; branchId: string; userId: string; accountId: string; email: string };
const at = (c: Ctx) => ({ Authorization: `Bearer ${c.token}`, 'x-org-id': c.orgId, 'x-branch-id': c.branchId });

async function owner(): Promise<Ctx> {
  const email = `leave.${Date.now()}.${rnd()}@example.com`;
  const s = await request(app).post('/api/auth/signup').send({ email, password: 'Passw0rd!23', name: 'Owner' }).expect(200);
  const c = await request(app).post('/api/auth/setup-company').set('Authorization', `Bearer ${s.body.token}`).send({ companyName: `Leave Co ${rnd()}`, state: 'Karnataka' }).expect(200);
  const claims = jwt.decode(s.body.token) as { userId: string; accountId: string };
  return { token: s.body.token, orgId: c.body.company.orgId, branchId: c.body.branch.id, userId: claims.userId, accountId: claims.accountId, email };
}

async function staff(o: Ctx, label: string) {
  const email = `${label}.${Date.now()}.${rnd()}@example.com`;
  const u = await request(app).post('/api/users').set(at(o)).send({ email, fullName: label, password: 'Passw0rd!23', orgIds: [o.orgId], branchIdsByOrg: { [o.orgId]: [o.branchId] } }).expect(201);
  const login = await request(app).post('/api/auth/login').send({ emailOrUsername: email, password: 'Passw0rd!23' }).expect(200);
  return { id: u.body.user.id as string, email, token: login.body.token as string };
}

const attendanceRights = ['ATTENDANCE::Attendance Records::VIEW', 'ATTENDANCE::Attendance Records::EDIT'];
const requestRights = ['PEOPLE::Requests::VIEW', 'PEOPLE::Requests::APPROVE'];
const deskRights = ['PEOPLE::HR Cases::VIEW', 'PEOPLE::HR Cases::EDIT'];

async function enableWork(o: Ctx) {
  await request(app).put(`/api/orgs/${o.orgId}/features`).set(at(o))
    .send({ features: { people: true, attendance: true, peopleEngage: true } }).expect(200);
}

async function roleFor(o: Ctx, userId: string, permissions: string[], ownDocumentsOnly = false) {
  const base = `/api/orgs/${o.orgId}`;
  const role = await request(app).post(base + '/roles').set(at(o))
    .send({ name: `Handover ${rnd()}`, roleType: 'CUSTOM', permissions: [], ownDocumentsOnly }).expect(201);
  const roleId = role.body.role.id;
  const change = (rights: string[]) => request(app).put(`${base}/roles/${roleId}/permissions`).set(at(o)).send({ permissions: rights }).expect(200);
  await change(permissions);
  await request(app).post(`${base}/users/${userId}/roles`).set(at(o)).send({ roleId, branchId: o.branchId }).expect(201);
  return change;
}

describe('marking somebody as left', () => {
  it('stops their sign-in at once, keeps the reason, frees the seat and can be undone', async () => {
    const o = await owner();
    const leaver = await staff(o, 'Leaver');
    await request(app).get('/api/auth/me').set('Authorization', `Bearer ${leaver.token}`).expect(200);

    const before = await request(app).get(`/api/orgs/${o.orgId}/users/${leaver.id}/leaving`).set(at(o)).expect(200);
    expect(before.headers['cache-control']).toContain('no-store');
    expect(before.body.reasons.map((r: any) => r.key)).toContain('RESIGNED');

    await request(app).post(`/api/orgs/${o.orgId}/users/${leaver.id}/leave`).set(at(o)).send({ review: before.body.review, reason: 'RESIGNED', lastWorkingDay: '2026-10-31' }).expect(200);
    await request(app).get('/api/auth/me').set('Authorization', `Bearer ${leaver.token}`).expect(401);
    await request(app).post('/api/auth/login').send({ emailOrUsername: leaver.email, password: 'Passw0rd!23' }).expect((r) => expect(r.status).toBeGreaterThanOrEqual(400));

    const list = await request(app).get(`/api/orgs/${o.orgId}/users`).set(at(o)).expect(200);
    const row = list.body.users.find((u: any) => u.id === leaver.id);
    expect(row.isActive).toBe(false);
    expect(row.left).toMatchObject({ reason: 'RESIGNED', lastWorkingDay: '2026-10-31' });

    const audit = await platformPrisma.auditLog.findFirst({ where: { entityId: leaver.id, action: 'LEFT' } });
    expect(audit?.message).toMatch(/Resigned/);

    await request(app).post(`/api/orgs/${o.orgId}/users/${leaver.id}/leave`).set(at(o)).send({ reason: 'RESIGNED', lastWorkingDay: '2026-10-31' }).expect(409);
    await request(app).post(`/api/orgs/${o.orgId}/users/${leaver.id}/reactivate`).set(at(o)).expect(200);
    await request(app).post('/api/auth/login').send({ emailOrUsername: leaver.email, password: 'Passw0rd!23' }).expect(200);
  }, 60_000);

  it('needs a reason and a date, and refuses yourself and the last administrator', async () => {
    const o = await owner();
    const s = await staff(o, 'Someone');
    await request(app).post(`/api/orgs/${o.orgId}/users/${s.id}/leave`).set(at(o)).send({ lastWorkingDay: '2026-10-31' }).expect(400);
    await request(app).post(`/api/orgs/${o.orgId}/users/${s.id}/leave`).set(at(o)).send({ reason: 'RESIGNED' }).expect(400);
    const self = await request(app).post(`/api/orgs/${o.orgId}/users/${o.userId}/leave`).set(at(o)).send({ reason: 'RESIGNED', lastWorkingDay: '2026-10-31' });
    expect([400, 409]).toContain(self.status);
  }, 60_000);

  it('keeps work in both companies untouched if the colleague cannot open the second company', async () => {
    const o = await owner();
    const leaver = await staff(o, 'Coordinator');
    const next = await staff(o, 'FirstCompanyOnly');
    const setup = await request(app).post('/api/auth/setup-company').set('Authorization', `Bearer ${o.token}`)
      .send({ companyName: `Second Co ${rnd()}`, state: 'Kerala' }).expect(200);
    const other = setup.body.company.orgId;
    await request(app).put(`/api/users/${leaver.id}/companies`).set(at(o)).send({ orgIds: [o.orgId, other] }).expect(200);
    for (const orgId of [o.orgId, other]) {
      await runInTenant(orgId, () => peoplePrisma.attendanceExceptionState.create({
        data: { accountId: o.accountId, orgId, key: `MISSING_OUT:${rnd()}`, kind: 'MISSING_OUT', assigneeUserId: leaver.id },
      }));
    }
    const path = `/api/orgs/${o.orgId}/users/${leaver.id}`;
    const pending = await request(app).get(path + '/leaving').set(at(o)).expect(200);
    expect(pending.body.pending).toMatchObject({ companies: 2, exceptions: 2 });
    const denied = await request(app).post(path + '/leave').set(at(o))
      .send({ review: pending.body.review, reason: 'RESIGNED', lastWorkingDay: '2026-10-31', handoverUserId: next.id }).expect(409);
    expect(denied.body.code).toBe('HANDOVER_COVERAGE');
    const after = await request(app).get(path + '/leaving').set(at(o)).expect(200);
    expect(after.body.pending.exceptions).toBe(2);
    await request(app).get('/api/auth/me').set('Authorization', `Bearer ${leaver.token}`).expect(200);
  }, 60_000);

  it('checks the receiving role again and lets an authorised colleague open and finish the transferred work', async () => {
    const o = await owner(), leaver = await staff(o, 'Departing'), next = await staff(o, 'Recipient');
    await enableWork(o);
    const asNext = at({ ...o, token: next.token, userId: next.id });
    const base = `/api/orgs/${o.orgId}`;
    const path = `${base}/users/${leaver.id}`;
    const change = await roleFor(o, next.id, [...deskRights, ...attendanceRights]);
    const scope = { accountId: o.accountId, orgId: o.orgId };
    const { desk, key } = await runInTenant(o.orgId, async () => {
      const employee = await peoplePrisma.employee.create({ data: { ...scope, name: 'Practice', dateOfJoining: '2026-01-01', createdByUserId: o.userId } });
      const desk = await peoplePrisma.deskRequest.create({ data: {
        ...scope, employeeId: employee.id, category: 'OTHER', subject: 'Private question', description: 'Private details',
        queue: 'HR', replyBy: new Date(), resolveBy: new Date(), assigneeUserId: leaver.id,
      } });
      const key = `NO_RECORD:${employee.id}:2026-10-06`;
      await peoplePrisma.attendanceExceptionState.create({ data: { ...scope, key, kind: 'NO_RECORD', assigneeUserId: leaver.id } });
      return { desk, key };
    });
    const preview = async () => (await request(app).get(path + '/leaving').set(at(o)).expect(200)).body;
    const original = await preview();
    expect(original.pending).toMatchObject({ deskRequests: 1, exceptions: 1 });
    const save = (handoverUserId: string) => request(app).post(path + '/leave').set(at(o))
      .send({ reason: 'RESIGNED', lastWorkingDay: '2026-10-31', handoverUserId, review: original.review });
    await change([deskRights[0], ...attendanceRights]);
    await request(app).post(`${base}/people/desk/${desk.id}/resolve`).set(asNext).send({ resolution: 'Not allowed' }).expect(403);
    const denied = await save(next.id).expect(409);
    expect(denied.body.code).toBe('HANDOVER_ACCESS');
    expect(JSON.stringify(denied.body)).not.toContain(desk.subject);
    await change([...deskRights, attendanceRights[0]]);
    expect((await save(next.id).expect(409)).body.code).toBe('HANDOVER_ACCESS');
    const lead = await staff(o, 'OtherTeam');
    await roleFor(o, lead.id, [...deskRights, ...attendanceRights], true);
    expect((await save(lead.id).expect(409)).body.code).toBe('HANDOVER_SCOPE');
    expect((await preview()).pending).toEqual(original.pending);
    await request(app).get('/api/auth/me').set('Authorization', `Bearer ${leaver.token}`).expect(200);
    await change([...deskRights, ...attendanceRights]);
    await save(next.id).expect(200);
    const mine = await request(app).get(base + '/people/desk?mine=1').set(asNext).expect(200);
    expect(mine.body.requests.map((r: { id: string }) => r.id)).toEqual([desk.id]);
    await request(app).post(`${base}/people/desk/${desk.id}/resolve`).set(asNext).send({ resolution: 'Checked and answered' }).expect(200);
    await request(app).post(base + '/attendance/exceptions/state').set(asNext).send({ key, status: 'IN_PROGRESS' }).expect(200);
    await request(app).get('/api/auth/me').set('Authorization', `Bearer ${leaver.token}`).expect(401);
  }, 60_000);

  it('keeps decisions away from their subject, other involved employees and an existing approver', async () => {
    const o = await owner(), leaver = await staff(o, 'Manager'), next = await staff(o, 'Decider');
    await enableWork(o);
    const change = await roleFor(o, next.id, requestRights);
    const path = `/api/orgs/${o.orgId}/users/${leaver.id}`;
    const scope = { accountId: o.accountId, orgId: o.orgId };
    const apply = async () => {
      const check = await request(app).get(path + '/leaving').set(at(o)).expect(200);
      return request(app).post(path + '/leave').set(at(o)).send({
        reason: 'RESIGNED', lastWorkingDay: '2026-10-31', handoverUserId: next.id, review: check.body.review,
      });
    };
    const { subject, pending } = await runInTenant(o.orgId, async () => {
      const subject = await peoplePrisma.employee.create({ data: { ...scope, userId: next.id, name: 'Practice', createdByUserId: o.userId } });
      const pending = await peoplePrisma.approvalRequest.create({ data: { ...scope, subjectEmployeeId: subject.id,
        requestType: 'EXPENSE_CLAIM', requesterUserId: o.userId, ruleId: 'test', ruleVersion: 1, title: 'Private expense', payload: {} } });
      await peoplePrisma.approvalStep.create({ data: { ...scope, requestId: pending.id, order: 1, mode: 'ALL',
        candidateUserIds: [leaver.id], approverUserId: leaver.id, dueAt: new Date() } });
      return { subject, pending };
    });
    const refused = async (code: string) => {
      const response = await apply();
      expect(response.status).toBe(409);
      expect(response.body.code).toBe(code);
      expect(JSON.stringify(response.body)).not.toContain(pending.title);
    };
    await refused('SELF_APPROVAL');
    await runInTenant(o.orgId, () => peoplePrisma.approvalRequest.update({ where: { id: pending.id },
      data: { subjectEmployeeId: null, payload: { partyEmployeeIds: [subject.id] } } }));
    await refused('SELF_APPROVAL');
    const peer = await runInTenant(o.orgId, async () => {
      await peoplePrisma.approvalRequest.update({ where: { id: pending.id }, data: { payload: {} } });
      return peoplePrisma.approvalStep.create({ data: { ...scope, requestId: pending.id, order: 1, mode: 'ALL', slot: 1,
        candidateUserIds: [next.id], approverUserId: next.id, dueAt: new Date() } });
    });
    await refused('HANDOVER_DECIDED');
    await runInTenant(o.orgId, () => peoplePrisma.approvalStep.update({ where: { id: peer.id }, data: { status: 'APPROVED', decidedByUserId: next.id } }));
    await refused('HANDOVER_DECIDED');
    await runInTenant(o.orgId, async () => {
      await peoplePrisma.approvalStep.update({ where: { id: peer.id }, data: { status: 'WITHDRAWN', decidedByUserId: null } });
      await peoplePrisma.approvalRequest.update({ where: { id: pending.id }, data: { sourceKind: 'LEAVE', requestType: 'LEAVE' } });
    });
    await refused('HANDOVER_ACCESS');
    await request(app).get('/api/auth/me').set('Authorization', `Bearer ${leaver.token}`).expect(200);
    await change(['ATTENDANCE::Leave Requests::VIEW', 'ATTENDANCE::Leave Requests::APPROVE']);
    expect((await apply()).status).toBe(200);
  }, 60_000);

  it('checks the second company before moving anything in the first, including when a branch grant was withdrawn', async () => {
    const o = await owner(), leaver = await staff(o, 'Both'), next = await staff(o, 'Backup');
    const setup = await request(app).post('/api/auth/setup-company').set('Authorization', `Bearer ${o.token}`)
      .send({ companyName: `New Co ${rnd()}`, state: 'Kerala' }).expect(200);
    const second = { ...o, orgId: setup.body.company.orgId, branchId: setup.body.branch.id };
    for (const person of [leaver, next]) {
      await request(app).put(`/api/users/${person.id}/companies`).set(at(o)).send({ orgIds: [o.orgId, second.orgId] }).expect(200);
    }
    const keys = new Map<string, string>();
    for (const ctx of [o, second]) {
      await enableWork(ctx);
      const { accountId, orgId, branchId } = ctx;
      await platformPrisma.userBranchMembership.upsert({ where: { accountId_orgId_branchId_userId: { accountId, orgId, branchId, userId: next.id } },
        create: { accountId, orgId, branchId, userId: next.id }, update: {} });
      await runInTenant(orgId, async () => {
        const employee = await peoplePrisma.employee.create({ data: { accountId, orgId, name: 'Practice', createdByUserId: o.userId } });
        const key = `NO_RECORD:${employee.id}:2026-10-06`;
        keys.set(orgId, key);
        await peoplePrisma.attendanceExceptionState.create({ data: { accountId, orgId, key, kind: 'NO_RECORD', assigneeUserId: leaver.id } });
      });
    }
    await roleFor(o, next.id, attendanceRights);
    const change = await roleFor(second, next.id, attendanceRights);
    const path = `/api/orgs/${o.orgId}/users/${leaver.id}`;
    const read = async () => (await request(app).get(path + '/leaving').set(at(o)).expect(200)).body;
    const before = await read();
    expect(before.pending).toMatchObject({ companies: 2, exceptions: 2 });
    await change([attendanceRights[0]]);
    const save = () => request(app).post(path + '/leave').set(at(o))
      .send({ review: before.review, reason: 'RESIGNED', lastWorkingDay: '2026-10-31', handoverUserId: next.id });
    expect((await save().expect(409)).body.code).toBe('HANDOVER_ACCESS');
    expect((await read()).pending).toEqual(before.pending);
    await change(attendanceRights);
    expect((await save().expect(200)).body.handover.exceptions).toBe(2);
    for (const ctx of [o, second]) {
      await request(app).post(`/api/orgs/${ctx.orgId}/attendance/exceptions/state`).set(at({ ...ctx, token: next.token, userId: next.id }))
        .send({ key: keys.get(ctx.orgId), status: 'IN_PROGRESS' }).expect(200);
    }
  }, 60_000);

  it('keeps the transfer and requires a fresh review if the sign-in transaction rolls back after People commits', async () => {
    const o = await owner(), leaver = await staff(o, 'Outbound'), next = await staff(o, 'Incoming');
    await enableWork(o);
    await roleFor(o, next.id, attendanceRights);
    const path = `/api/orgs/${o.orgId}/users/${leaver.id}`;
    const item = await runInTenant(o.orgId, () => peoplePrisma.attendanceExceptionState.create({
      data: { accountId: o.accountId, orgId: o.orgId, key: `MISSING_OUT:${rnd()}`, kind: 'MISSING_OUT', assigneeUserId: leaver.id },
    }));
    const assignment = () => runInTenant(o.orgId, () => peoplePrisma.attendanceExceptionState.findUniqueOrThrow({ where: { id: item.id } }));
    const entries = () => platformPrisma.auditLog.count({ where: { entityId: leaver.id, action: 'LEFT' } });
    const check = async () => (await request(app).get(path + '/leaving').set(at(o)).expect(200)).body;
    const save = (review: string, handoverUserId?: string) => request(app).post(path + '/leave').set(at(o))
      .send({ reason: 'RESIGNED', lastWorkingDay: '2026-10-31', handoverUserId, review });
    const before = await check();
    expect(before.pending.exceptions).toBe(1);
    // Both databases are real. Interrupt the outer transaction only after the inner one commits.
    const adapter = await import('../services/people/handoverAdapter.js');
    const original = adapter.peopleHandover;
    const fault = vi.spyOn(adapter, 'peopleHandover').mockImplementation(async (...args) => {
      const result = await original(...args);
      if (args[0].userId === leaver.id && args[1] === 'transfer') throw new Error('Interrupted before updating sign-in (test)');
      return result;
    });
    try {
      await save(before.review, next.id).expect(500);
    } finally {
      fault.mockRestore();
    }
    const moved = await assignment();
    expect(moved.assigneeUserId).toBe(next.id);
    expect(await entries()).toBe(0);
    await request(app).get('/api/auth/me').set('Authorization', `Bearer ${leaver.token}`).expect(200);
    expect((await save(before.review, next.id).expect(409)).body.code).toBe('HANDOVER_CHANGED');
    const current = await check();
    expect(current).toMatchObject({ departed: false, pending: { exceptions: 0 } });
    expect((await save(current.review).expect(200)).body.handover.exceptions).toBe(0);
    expect(await assignment()).toEqual(moved);
    expect(await entries()).toBe(1);
    await request(app).get('/api/auth/me').set('Authorization', `Bearer ${leaver.token}`).expect(401);
  }, 60_000);

  it('requires another review if one open item replaces another with the same count', async () => {
    const o = await owner(), leaver = await staff(o, 'First'), next = await staff(o, 'Second');
    await enableWork(o);
    await roleFor(o, next.id, attendanceRights);
    const path = `/api/orgs/${o.orgId}/users/${leaver.id}`;
    const create = () => runInTenant(o.orgId, () => peoplePrisma.attendanceExceptionState.create({
      data: { accountId: o.accountId, orgId: o.orgId, key: `MISSING_OUT:${rnd()}`, kind: 'MISSING_OUT', assigneeUserId: leaver.id },
    }));
    const first = await create();
    const check = async () => (await request(app).get(path + '/leaving').set(at(o)).expect(200)).body;
    const reviewed = await check();
    expect(reviewed.pending.exceptions).toBe(1);
    await runInTenant(o.orgId, () => peoplePrisma.attendanceExceptionState.update({ where: { id: first.id }, data: { status: 'RESOLVED' } }));
    const second = await create();
    const save = (review?: string) => request(app).post(path + '/leave').set(at(o))
      .send({ reason: 'RESIGNED', lastWorkingDay: '2026-10-31', handoverUserId: next.id, review });
    expect((await save(reviewed.review).expect(409)).body.code).toBe('HANDOVER_CHANGED');
    expect((await save().expect(409)).body.code).toBe('HANDOVER_CHANGED');
    await request(app).get('/api/auth/me').set('Authorization', `Bearer ${leaver.token}`).expect(200);
    const latest = await check();
    expect(latest.pending).toEqual(reviewed.pending);
    expect(latest.review).not.toEqual(reviewed.review);
    expect(JSON.stringify(latest)).not.toContain(second.id);
    expect(latest).toMatchObject({ departed: false, pending: { companies: 1, exceptions: 1 } });
    await save(latest.review).expect(200);
    const after = await check();
    expect(after).toMatchObject({ departed: true, pending: { exceptions: 0 } });
    expect(JSON.stringify(after)).not.toContain('2026-10-31');
    expect(await runInTenant(o.orgId, () => peoplePrisma.attendanceExceptionState.findUniqueOrThrow({ where: { id: second.id } }))).toMatchObject({ assigneeUserId: next.id });
    expect(await platformPrisma.auditLog.count({ where: { entityId: leaver.id, action: 'LEFT' } })).toBe(1);
  });

  it('rejects a stale company list even when no work is waiting and refuses an impossible date', async () => {
    const o = await owner(), leaver = await staff(o, 'Mover');
    const path = `/api/orgs/${o.orgId}/users/${leaver.id}`;
    const prior = (await request(app).get(path + '/leaving').set(at(o)).expect(200)).body;
    const body = { reason: 'RESIGNED', lastWorkingDay: '2026-02-30', review: prior.review };
    await request(app).post(path + '/leave').set(at(o)).send(body).expect(400);
    const setup = await request(app).post('/api/auth/setup-company').set('Authorization', `Bearer ${o.token}`)
      .send({ companyName: `New Co ${rnd()}`, state: 'Kerala' }).expect(200);
    await request(app).put(`/api/users/${leaver.id}/companies`).set(at(o)).send({ orgIds: [o.orgId, setup.body.company.orgId] }).expect(200);
    await request(app).post(path + '/leave').set(at(o)).send({ ...body, lastWorkingDay: '2026-02-28' }).expect(409);
    expect((await request(app).get(path + '/leaving').set(at(o)).expect(200)).body.pending.companies).toBe(2);
    await request(app).get('/api/auth/me').set('Authorization', `Bearer ${leaver.token}`).expect(200);
  });

  it('hands waiting work to the person named, and releases a shared address for a successor', async () => {
    const o = await owner();
    const leaver = await staff(o, 'Approver');
    const next = await staff(o, 'Successor');
    await enableWork(o);
    await roleFor(o, next.id, [...attendanceRights, ...requestRights]);
    const reqId = `req-${rnd()}`;
    await runInTenant(o.orgId, async () => {
      await peoplePrisma.attendanceExceptionState.create({ data: { accountId: o.accountId, orgId: o.orgId, key: `MISSING_OUT:${rnd()}`, kind: 'MISSING_OUT', assigneeUserId: leaver.id } });
      await peoplePrisma.approvalRequest.create({ data: { id: reqId, accountId: o.accountId, orgId: o.orgId, requestType: 'LEAVE', requesterUserId: o.userId, ruleId: 'r', ruleVersion: 1, title: 'Leave', payload: {} } });
      await peoplePrisma.approvalStep.create({ data: { accountId: o.accountId, orgId: o.orgId, requestId: reqId, order: 1, candidateUserIds: [leaver.id], approverUserId: leaver.id, dueAt: new Date(Date.now() + 86_400_000) } });
    });

    const pending = await request(app).get(`/api/orgs/${o.orgId}/users/${leaver.id}/leaving`).set(at(o)).expect(200);
    expect(pending.body.pending).toMatchObject({ approvals: 1, exceptions: 1 });

    const leave = (handoverUserId?: string) => request(app).post(`/api/orgs/${o.orgId}/users/${leaver.id}/leave`).set(at(o))
      .send({ review: pending.body.review, reason: 'TERMINATED', lastWorkingDay: '2026-10-26', handoverUserId });
    expect((await leave().expect(409)).body.code).toBe('HANDOVER_REQUIRED');
    await request(app).post(`/api/account/members/${next.id}/suspend`).set(at(o)).expect(200);
    expect((await leave(next.id).expect(400)).body.code).toBe('BAD_HANDOVER');
    await request(app).post(`/api/account/members/${next.id}/reinstate`).set(at(o)).expect(200);
    expect((await leave(o.userId).expect(409)).body.code).toBe('SELF_APPROVAL');
    await request(app).get('/api/auth/me').set('Authorization', `Bearer ${leaver.token}`).expect(200);
    expect((await request(app).get(`/api/orgs/${o.orgId}/users/${leaver.id}/leaving`).set(at(o)).expect(200)).body.pending).toMatchObject({ approvals: 1, exceptions: 1 });

    const out = await request(app).post(`/api/orgs/${o.orgId}/users/${leaver.id}/leave`).set(at(o)).send({ review: pending.body.review, reason: 'TERMINATED', lastWorkingDay: '2026-10-26', handoverUserId: next.id, releaseEmail: true }).expect(200);
    expect(out.body.handover).toMatchObject({ approvals: 1, exceptions: 1, companies: 1 });
    expect(out.body.releasedEmail).toBe(leaver.email.toLowerCase());

    await runInTenant(o.orgId, async () => {
      const step = await peoplePrisma.approvalStep.findFirst({ where: { requestId: reqId } });
      expect(step?.approverUserId).toBe(next.id);
      expect(step?.standInForUserId).toBe(leaver.id);
      expect(step?.candidateUserIds).toEqual([next.id]);
      const ex = await peoplePrisma.attendanceExceptionState.findFirst({ where: { orgId: o.orgId, assigneeUserId: next.id } });
      expect(ex).not.toBeNull();
    });

    /* The address is free: a new person can be added with it. */
    await request(app).post('/api/users').set(at(o)).send({ email: leaver.email, fullName: 'New hire', password: 'Passw0rd!23', orgIds: [o.orgId] }).expect(201);
    /* Reactivating the leaver keeps the new person's address and says so. */
    const back = await request(app).post(`/api/orgs/${o.orgId}/users/${leaver.id}/reactivate`).set(at(o)).expect(200);
    expect(back.body.emailRestored).toBe(false);
  }, 60_000);

  it('refuses a handover to someone outside the company', async () => {
    const o = await owner();
    const other = await owner();
    const leaver = await staff(o, 'Leaver2');
    await request(app).post(`/api/orgs/${o.orgId}/users/${leaver.id}/leave`).set(at(o)).send({ reason: 'RESIGNED', lastWorkingDay: '2026-10-31', handoverUserId: other.userId }).expect(400);
  }, 60_000);
});

describe('archiving a company', () => {
  it('makes it read-only, takes it off the plan count, and can be reactivated', async () => {
    const o = await owner();
    const second = await request(app).post('/api/auth/setup-company').set('Authorization', `Bearer ${o.token}`).send({ companyName: `Old Co ${rnd()}`, state: 'Kerala' }).expect(200);
    const old = { ...o, orgId: second.body.company.orgId, branchId: second.body.branch.id };
    await request(app).post(`/api/orgs/${old.orgId}/items`).set(at(old)).send({ name: 'Before archive' }).expect(201);

    await request(app).post(`/api/account/companies/${old.orgId}/archive`).set(at(o)).send({}).expect(400);
    await request(app).post(`/api/account/companies/${old.orgId}/archive`).set(at(o)).send({ reason: 'STOPPED_TRADING', note: 'Closed shop in Sept' }).expect(200);
    forgetArchived();

    await request(app).get(`/api/orgs/${old.orgId}/items`).set(at(old)).expect(200);
    const blocked = await request(app).post(`/api/orgs/${old.orgId}/items`).set(at(old)).send({ name: 'After archive' }).expect(403);
    expect(blocked.body.code).toBe('COMPANY_ARCHIVED');

    const overview = await request(app).get('/api/account/overview').set(at(o)).expect(200);
    const row = overview.body.companies.find((c: any) => c.orgId === old.orgId);
    expect(row.archived).toMatchObject({ reason: 'STOPPED_TRADING' });

    const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${o.token}`).expect(200);
    expect(me.body.orgs.find((m: any) => m.orgId === old.orgId).org.archivedAt).toBeTruthy();

    const events = await platformPrisma.accountAuditEvent.findMany({ where: { accountId: o.accountId, action: { in: ['COMPANY_ARCHIVED', 'COMPANY_REACTIVATED'] } } });
    expect(events.map((e) => e.action)).toContain('COMPANY_ARCHIVED');

    /* Reactivating works even from inside the archived company. */
    await request(app).post(`/api/account/companies/${old.orgId}/reactivate`).set(at(old)).expect(200);
    forgetArchived();
    await request(app).post(`/api/orgs/${old.orgId}/items`).set(at(old)).send({ name: 'After reactivate' }).expect(201);
  }, 60_000);

  it('will not archive the only active company, and another account cannot archive yours', async () => {
    const o = await owner();
    const r = await request(app).post(`/api/account/companies/${o.orgId}/archive`).set(at(o)).send({ reason: 'NOT_NEEDED' }).expect(409);
    expect(r.body.code).toBe('LAST_ACTIVE_COMPANY');
    const other = await owner();
    const x = await request(app).post(`/api/account/companies/${o.orgId}/archive`).set(at(other)).send({ reason: 'NOT_NEEDED' });
    expect([403, 404]).toContain(x.status);
  }, 60_000);
});
