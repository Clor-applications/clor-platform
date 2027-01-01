import { afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';

/*
 * Platform audit, 11 Nov 2026 (P0 2): /signup gave every app free and open-ended,
 * so anyone could skip the clor.in trial by opening it. It now starts the same
 * dated trial: status trialing, ending after the published trial length.
 */
const { buildApp } = await import('../app.js');
const { platformPrisma } = await import('../utils/platformPrisma.js');
const { outsideTenant } = await import('../utils/tenantScope.js');
const { trialOffer } = await import('../services/trialPlan.js');

const app = buildApp().listen(0, '127.0.0.1');
afterAll(() => new Promise((done) => app.close(done)));

describe('POST /api/auth/signup', () => {
  it('starts a trial with an end date, not a free open-ended plan', async () => {
    const email = `trial.${Date.now()}.${Math.random().toString(36).slice(2, 7)}@example.com`;
    const res = await request(app).post('/api/auth/signup').send({ email, password: 'Passw0rd!23', name: 'Trial owner' }).expect(200);
    const accountId = (jwt.decode(res.body.token) as { accountId: string }).accountId;
    const sub = await outsideTenant('test: read the new subscription', () =>
      platformPrisma.subscription.findFirst({ where: { accountId }, select: { status: true, trialEndsAt: true } }),
    );
    expect(sub?.status).toBe('trialing');
    const days = (sub!.trialEndsAt!.getTime() - Date.now()) / 86_400_000;
    const { trialDays } = await trialOffer();
    expect(days).toBeGreaterThan(trialDays - 1);
    expect(days).toBeLessThanOrEqual(trialDays);
  });

  it('provisions all chosen apps and records the new owner sign-in through refresh', async () => {
    const email = `trial.apps.${Date.now()}@example.com`;
    const browser = request.agent(app);
    const signup = await browser.post('/api/auth/signup').send({ email, password: 'Passw0rd!23', name: 'Trial owner' }).expect(200);
    const signedIn = { Authorization: `Bearer ${signup.body.token}` };
    const setup = await browser.post('/api/auth/setup-company').set(signedIn).send({
      companyName: 'All product trial',
      state: 'Karnataka',
      apps: ['accounting', 'payroll', 'attendance', 'people'],
    }).expect(200);
    const company = { 'x-org-id': setup.body.company.orgId, 'x-branch-id': setup.body.branch.id };

    const features = await browser.get(`/api/orgs/${setup.body.company.orgId}/features`).set({ ...signedIn, ...company }).expect(200);
    expect(features.body.features).toMatchObject({ payroll: true, attendance: true, people: true });
    const overview = await browser.get('/api/account/overview').set({ ...signedIn, ...company }).expect(200);
    expect(overview.body.companies[0].apps.sort()).toEqual(['accounting', 'attendance', 'payroll', 'people']);

    const list = () => browser.get('/api/account/members/directory').set(company);
    const initial = await list().set(signedIn).expect(200);
    const owner = initial.body.members.find((member: { userId: string }) => member.userId === signup.body.user.id);
    expect(owner).toMatchObject({ accountRole: 'OWNER', lastSignInAt: expect.any(String) });
    const cookie = (signup.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('neev_rt='))!.split(';')[0];
    const refresh = await browser.post('/api/auth/refresh').set('Cookie', cookie).expect(200);
    const later = await list().set('Authorization', `Bearer ${refresh.body.token}`).expect(200);
    expect(later.body.members).toEqual(expect.arrayContaining([expect.objectContaining({ userId: owner.userId, lastSignInAt: owner.lastSignInAt })]));
  });
});

describe('Attendance routing on session restore', () => {
  it('only hints at People for the requested membership with the feature enabled', async () => {
    async function start(name: string, apps: string[]) {
      const email = name + '.' + Date.now() + '@example.com';
      const signup = await request(app).post('/api/auth/signup').send({ email, password: 'Passw0rd!23', name }).expect(200);
      const headers = { Authorization: 'Bearer ' + signup.body.token };
      const setup = await request(app).post('/api/auth/setup-company').set(headers)
        .send({ companyName: name + ' trial', state: 'Karnataka', apps }).expect(200);
      const me = (query = '') => request(app).get('/api/auth/me' + query).set(headers).expect(200);
      const plain = (await me()).body;
      expect(plain).not.toHaveProperty('attendancePeopleOrgId');
      return { me, id: setup.body.company.orgId, code: plain.orgs[0].org.code };
    }
    const both = await start('Combined', ['attendance', 'people']);
    const solo = await start('Attendance', ['attendance']);
    expect((await both.me('?attendance=1')).body.attendancePeopleOrgId).toBe(both.id);
    expect((await both.me('?attendance=1&company=' + both.code)).body.attendancePeopleOrgId).toBe(both.id);
    expect((await both.me('?attendance=1&company=' + solo.code)).body).not.toHaveProperty('attendancePeopleOrgId');
    expect((await solo.me('?attendance=1&company=' + both.code)).body).not.toHaveProperty('attendancePeopleOrgId');
    expect((await solo.me('?attendance=1')).body).not.toHaveProperty('attendancePeopleOrgId');
  });
});
