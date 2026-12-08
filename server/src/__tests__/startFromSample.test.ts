import { afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';

/*
 * U4 (plan 2026-12-07-1835, AE1, AE3): a visitor from Explore signs up, proves the email and
 * sets up a company with `fromSample` and the areas ticked. The sample's setup is copied, its
 * records are not, an area that is not offered is refused, and an unproved owner gets nothing.
 */
const { buildApp } = await import('../app.js');
const { platformPrisma } = await import('../utils/platformPrisma.js');
const { peoplePrisma } = await import('../utils/peoplePrisma.js');
const { outsideTenant } = await import('../utils/tenantScope.js');

const app = buildApp().listen(0, '127.0.0.1');
afterAll(() => new Promise((done) => app.close(done)));

const KEEP = { 'x-test-keep-unproved': '1' };
const rnd = () => `${Date.now()}.${Math.random().toString(36).slice(2, 7)}`;
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
const bypass = <T>(fn: () => Promise<T>) => outsideTenant('test', fn);

async function signUp() {
  const email = `sample.${rnd()}@example.com`;
  const res = await request(app).post('/api/auth/signup').send({ email, password: 'Passw0rd!23', name: 'Sample owner' }).expect(200);
  const claims = jwt.decode(res.body.token) as { userId: string; accountId: string };
  return { email, token: res.body.token as string, verifyToken: res.body.devVerifyToken as string, ...claims };
}

describe('start a company from the sample (U4)', () => {
  it('lists the offered areas with plain words for the picker', async () => {
    const me = await signUp();
    const res = await request(app).get('/api/company-setup/areas').set(bearer(me.token)).expect(200);
    const keys = res.body.areas.map((a: { key: string }) => a.key);
    expect(keys).toEqual(expect.arrayContaining(['roles', 'leave', 'holidays']));
    for (const a of res.body.areas) {
      expect(a.label).toBeTruthy();
      expect(a.description).toBeTruthy();
      expect(typeof a.sampleDefaultOff).toBe('boolean');
    }
  });

  it('copies the ticked areas, no records, and says so on the company (AE1, R10)', async () => {
    const me = await signUp();
    await request(app).post('/api/auth/verify-email').send({ token: me.verifyToken }).expect(200);
    const res = await request(app)
      .post('/api/auth/setup-company')
      .set(bearer(me.token))
      .send({ companyName: `From sample ${rnd()}`, state: 'Karnataka', fromSample: true, areas: ['leave', 'holidays', 'lists'] })
      .expect(200);
    const orgId = res.body.company.orgId as string;
    expect(res.body.start.status).toBe('done');
    expect(res.body.start.areas).toEqual(['lists', 'holidays', 'leave']);

    expect(await bypass(() => peoplePrisma.leaveType.count({ where: { orgId } }))).toBeGreaterThan(0);
    expect(await bypass(() => peoplePrisma.employee.count({ where: { orgId } }))).toBe(0);

    const line = await request(app).get(`/api/orgs/${orgId}/start`).set(bearer(me.token)).expect(200);
    expect(line.body.start.source).toBe('sample');
    expect(line.body.start.copied.map((c: { key: string }) => c.key)).toEqual(['lists', 'holidays', 'leave']);
  }, 300_000);

  it('refuses an area that is not offered, and makes no company', async () => {
    const me = await signUp();
    await request(app).post('/api/auth/verify-email').send({ token: me.verifyToken }).expect(200);
    const res = await request(app)
      .post('/api/auth/setup-company')
      .set(bearer(me.token))
      .send({ companyName: `Bad area ${rnd()}`, state: 'Karnataka', fromSample: true, areas: ['leave', 'invoices'] })
      .expect(400);
    expect(res.body.code).toBe('UNKNOWN_AREA');
    expect(await bypass(() => platformPrisma.org.count({ where: { accountId: me.accountId } }))).toBe(0);
  });

  it('refuses an unproved owner and copies nothing (AE3)', async () => {
    const me = await signUp();
    const res = await request(app)
      .post('/api/auth/setup-company')
      .set(bearer(me.token))
      .set(KEEP)
      .send({ companyName: `Unproved ${rnd()}`, state: 'Karnataka', fromSample: true, areas: ['leave'] })
      .expect(403);
    expect(res.body.code).toBe('EMAIL_NOT_PROVED');
    expect(await bypass(() => platformPrisma.companyStart.count({ where: { accountId: me.accountId } }))).toBe(0);
  });

  it('answers a company start only to someone in that company', async () => {
    const a = await signUp();
    await request(app).post('/api/auth/verify-email').send({ token: a.verifyToken }).expect(200);
    const made = await request(app).post('/api/auth/setup-company').set(bearer(a.token)).send({ companyName: `Plain ${rnd()}`, state: 'Karnataka' }).expect(200);
    const orgId = made.body.company.orgId;
    expect((await request(app).get(`/api/orgs/${orgId}/start`).set(bearer(a.token)).expect(200)).body.start).toBeNull();
    const b = await signUp();
    await request(app).get(`/api/orgs/${orgId}/start`).set(bearer(b.token)).expect(404);
  });
});
