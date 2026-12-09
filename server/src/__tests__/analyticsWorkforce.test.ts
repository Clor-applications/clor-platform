import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';

/**
 * Analytics plugin, Workforce (docs/platform/PLUGINS-PLAN.md): headcount at
 * each month's end, joiners, leavers and attrition, by department, rebuilt
 * from People's records and when People reports a change.
 */
const { buildApp } = await import('../app.js');
const { platformPrisma } = await import('../utils/platformPrisma.js');
const { peoplePrisma } = await import('../utils/peoplePrisma.js');
const { outsideTenant } = await import('../utils/tenantScope.js');
const { todayIst } = await import('../utils/istDate.js');
const { setSubscription } = await import('../services/subscriptions.js');
const bus = await import('../services/events/bus.js');
const { monthsEnding, countMonths } = await import('../services/analytics/workforce.js');

const app = buildApp().listen(0, '127.0.0.1');
afterAll(async () => {
  await new Promise((done) => app.close(done));
});

const rnd = () => Math.random().toString(36).slice(2, 8);
type Ctx = { token: string; orgId: string; branchId: string; userId: string; accountId: string };
const at = (c: Ctx) => ({ Authorization: `Bearer ${c.token}`, 'x-org-id': c.orgId, 'x-branch-id': c.branchId });
const get = (c: Ctx, p: string) => request(app).get(`/api/orgs/${c.orgId}${p}`).set(at(c));

async function owner(): Promise<Ctx> {
  const email = `ana.${Date.now()}.${rnd()}@example.com`;
  const signup = await request(app).post('/api/auth/signup').send({ email, password: 'Passw0rd!23', name: 'Asha Owner' }).expect(200);
  const setup = await request(app).post('/api/auth/setup-company').set('Authorization', `Bearer ${signup.body.token}`).send({ companyName: `Ana Co ${rnd()}`, state: 'Karnataka' }).expect(200);
  const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${signup.body.token}`).expect(200);
  const orgId = setup.body.company.orgId;
  return { token: signup.body.token, orgId, branchId: setup.body.branch.id, userId: me.body.user.id, accountId: me.body.orgs.find((o: any) => o.orgId === orgId).accountId };
}
const subscribe = (c: Ctx, codes: string[]) => setSubscription(c.accountId, { apps: codes.map((appCode) => ({ appCode })), status: 'active' });

const M = monthsEnding(todayIst(), 12);
const day = (i: number, d: string) => `${M[i]}-${d}`;

async function person(c: Ctx, name: string, data: { department?: string | null; dateOfJoining?: string; dateOfLeaving?: string; status?: string }) {
  return peoplePrisma.employee.create({
    data: { accountId: c.accountId, orgId: c.orgId, name, code: `E${rnd()}`, status: data.status || 'ACTIVE', createdByUserId: c.userId, department: data.department ?? null, dateOfJoining: data.dateOfJoining, dateOfLeaving: data.dateOfLeaving },
  });
}

let boss: Ctx;
beforeAll(async () => {
  boss = await owner();
  await subscribe(boss, ['people', 'analytics']);
  await request(app).put(`/api/orgs/${boss.orgId}/features`).set(at(boss)).send({ features: { people: true } }).expect(200);
  await person(boss, 'Anil', { department: 'Sales', dateOfJoining: '2022-01-10' });
  await person(boss, 'Bina', { department: 'Sales', dateOfJoining: day(8, '15') });
  await person(boss, 'Chetan', { department: 'Ops', dateOfJoining: '2021-06-01', dateOfLeaving: day(9, '10'), status: 'LEFT' });
  /* Left and came back: two stints. */
  const d = await person(boss, 'Divya', { department: 'Ops', dateOfJoining: day(7, '01') });
  await peoplePrisma.employmentEpisode.createMany({
    data: [
      { accountId: boss.accountId, orgId: boss.orgId, employeeId: d.id, seq: 1, startDate: '2020-02-01', endDate: day(5, '20'), endType: 'RESIGNED' },
      { accountId: boss.accountId, orgId: boss.orgId, employeeId: d.id, seq: 2, startDate: day(7, '01') },
    ],
  });
  await person(boss, 'Esha', { dateOfJoining: day(10, '03') });
});

describe('Workforce', () => {
  it('counts headcount, joiners, leavers and attrition over the window, rejoin included', async () => {
    const r = await get(boss, '/analytics/workforce?months=12').expect(200);
    expect(r.body.window).toBe(12);
    expect(r.body.months.map((m: any) => m.month)).toEqual(M);
    expect(r.body.months.map((m: any) => m.headcount)).toEqual([3, 3, 3, 3, 3, 2, 2, 3, 4, 3, 4, 4]);
    expect(r.body.months[5]).toMatchObject({ leavers: 1, joiners: 0 });
    expect(r.body.months[7]).toMatchObject({ joiners: 1 });
    expect(r.body.totals).toEqual({ headcount: 4, joiners: 3, leavers: 2, averageHeadcount: 3.1, attritionPct: 64.9 });
    expect(r.body.departments).toEqual([
      { department: 'Sales', headcount: 2, joiners: 1, leavers: 0 },
      { department: 'No department', headcount: 1, joiners: 1, leavers: 0 },
      { department: 'Ops', headcount: 1, joiners: 1, leavers: 2 },
    ]);
    const stored = await outsideTenant('test', () => platformPrisma.anaPeopleMonth.count({ where: { orgId: boss.orgId } }));
    expect(stored).toBe(24);
  });

  it('keeps to 6, 12 or 24 months', async () => {
    expect((await get(boss, '/analytics/workforce?months=6').expect(200)).body.months).toHaveLength(6);
    expect((await get(boss, '/analytics/workforce?months=24').expect(200)).body.months).toHaveLength(24);
    expect((await get(boss, '/analytics/workforce?months=99').expect(200)).body.months).toHaveLength(12);
  });

  it('exports the months as CSV', async () => {
    const r = await get(boss, '/analytics/workforce.csv?months=6').expect(200);
    expect(r.headers['content-type']).toMatch(/text\/csv/);
    const lines = r.text.trim().split('\n');
    expect(lines[0]).toBe('month,headcount,joiners,leavers');
    expect(lines).toHaveLength(7);
    expect(lines.at(-1)).toBe(`${M[11]},4,0,0`);
  });

  it('rebuilds when People reports a joiner', async () => {
    const f = await person(boss, 'Farhan', { department: 'Ops', dateOfJoining: day(11, '01') });
    const key = `test:${rnd()}`;
    await bus.forwardEvent(key, { accountId: boss.accountId, orgId: boss.orgId }, 'people.employee.created.v1', { id: f.id }, f.id, new Date());
    for (let i = 0; i < 20; i += 1) {
      await bus.deliverEvents(new Date(), 500);
      const ev = await outsideTenant('test', () => platformPrisma.platformOutboxEvent.findUniqueOrThrow({ where: { sourceKey: key } }));
      if (ev.status !== 'PENDING') break;
    }
    const row = await outsideTenant('test', () => platformPrisma.anaPeopleMonth.findUniqueOrThrow({ where: { orgId_month: { orgId: boss.orgId, month: M[11] } } }));
    expect(row).toMatchObject({ headcount: 5, joiners: 1 });
  });

  it('refuses a company without Analytics (402)', async () => {
    const other = await owner();
    await subscribe(other, ['people']);
    await get(other, '/analytics/workforce').expect(402);
    await get(other, '/analytics/workforce.csv').expect(402);
  });
});

describe('countMonths', () => {
  it('counts a last day at month end in that month and the stint gone the next', () => {
    const rows = countMonths([{ start: '2026-01-01', end: '2026-02-28', department: 'Ops' }], ['2026-02', '2026-03']);
    expect(rows.map((r) => [r.headcount, r.leavers])).toEqual([[1, 1], [0, 0]]);
  });
});
