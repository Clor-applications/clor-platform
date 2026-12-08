import { afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';

/*
 * R2 / KTD6 (plan 2026-12-07-1835, U1): a self-serve sign-up sets up its first company, and its
 * trial's clock starts, only once the owner has proved the email address. Every request here that
 * should meet the real unproved state carries x-test-keep-unproved, which the test layer
 * (setupAgent.ts) reads and strips; the server never sees it.
 */
const { buildApp } = await import('../app.js');
const { platformPrisma } = await import('../utils/platformPrisma.js');
const { outsideTenant } = await import('../utils/tenantScope.js');
const { trialOffer } = await import('../services/trialPlan.js');

const app = buildApp().listen(0, '127.0.0.1');
afterAll(() => new Promise((done) => app.close(done)));

const KEEP = { 'x-test-keep-unproved': '1' };
const rnd = () => `${Date.now()}.${Math.random().toString(36).slice(2, 7)}`;
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
const DAY = 86_400_000;

async function signUp() {
  const email = `proof.${rnd()}@example.com`;
  const res = await request(app).post('/api/auth/signup').send({ email, password: 'Passw0rd!23', name: 'Proof owner' }).expect(200);
  const claims = jwt.decode(res.body.token) as { userId: string; accountId: string };
  return { email, token: res.body.token as string, verifyToken: res.body.devVerifyToken as string, ...claims };
}
const setUp = (token: string, name = `Proof Co ${rnd()}`) =>
  request(app).post('/api/auth/setup-company').set(bearer(token)).set(KEEP).send({ companyName: name, state: 'Karnataka' });
const trialEnd = (accountId: string) =>
  outsideTenant('test: read the trial', () => platformPrisma.subscription.findFirst({ where: { accountId }, select: { trialEndsAt: true } }));
const orgCount = (accountId: string) => outsideTenant('test: count companies', () => platformPrisma.org.count({ where: { accountId } }));

describe('the first company waits for email proof', () => {
  it('refuses an unproved owner with EMAIL_NOT_PROVED and makes no company', async () => {
    const me = await signUp();
    const res = await setUp(me.token).expect(403);
    expect(res.body).toMatchObject({ code: 'EMAIL_NOT_PROVED', email: me.email });
    expect(await orgCount(me.accountId)).toBe(0);
  });

  it('lets the owner set up once the link is opened, and the trial runs from the proof', async () => {
    const me = await signUp();
    /* Push the sign-up's trial end back, as if the person had signed up days ago. */
    await outsideTenant('test: an older sign-up', () =>
      platformPrisma.subscription.updateMany({ where: { accountId: me.accountId }, data: { trialEndsAt: new Date(Date.now() - 3 * DAY) } }),
    );
    const before = Date.now();
    await request(app).post('/api/auth/verify-email').send({ token: me.verifyToken }).expect(200);
    const { trialDays } = await trialOffer();
    const end = (await trialEnd(me.accountId))!.trialEndsAt!.getTime();
    expect(end).toBeGreaterThanOrEqual(before + trialDays * DAY - 1000);
    expect(end).toBeLessThanOrEqual(Date.now() + trialDays * DAY + 1000);

    await setUp(me.token).expect(200);
    expect(await orgCount(me.accountId)).toBe(1);
  });

  it('does not move the trial on a later proof once a company exists', async () => {
    const me = await signUp();
    await request(app).post('/api/auth/verify-email').send({ token: me.verifyToken }).expect(200);
    await setUp(me.token).expect(200);
    const fixed = new Date(Date.now() + 5 * DAY);
    await outsideTenant('test: pin the trial', () =>
      platformPrisma.subscription.updateMany({ where: { accountId: me.accountId }, data: { trialEndsAt: fixed } }),
    );
    const resent = await request(app).post('/api/auth/resend-verification').set(bearer(me.token));
    if (resent.body?.devVerifyToken) {
      await request(app).post('/api/auth/verify-email').send({ token: resent.body.devVerifyToken });
    }
    expect((await trialEnd(me.accountId))!.trialEndsAt!.getTime()).toBe(fixed.getTime());
  });

  it('leaves a second company for the account alone, even if the address is unproved again', async () => {
    const me = await signUp();
    await request(app).post('/api/auth/verify-email').send({ token: me.verifyToken }).expect(200);
    await setUp(me.token).expect(200);
    await outsideTenant('test: the address is no longer proved', () =>
      platformPrisma.user.update({ where: { id: me.userId }, data: { emailVerifiedAt: null } }),
    );
    await setUp(me.token).expect(200);
    expect(await orgCount(me.accountId)).toBe(2);
  });

  it('still makes the company on the clor.in sign-up, which proves the address by its link', async () => {
    const email = `proof.site.${rnd()}@example.com`;
    const started = await request(app).post('/api/public/signup/start').send({ email, app: 'books' }).expect(201);
    const done = await request(app)
      .post('/api/public/signup/confirm')
      .set(KEEP)
      .send({ token: String(started.body.devStartToken), ownerName: 'Asha Rao', companyName: `Rao Textiles ${rnd()}`, apps: ['books'], state: 'Karnataka', password: 'Passw0rd!23' });
    expect(done.status).toBeLessThan(300);
    const user = await outsideTenant('test: read the owner', () =>
      platformPrisma.user.findFirst({ where: { email }, select: { accountId: true, emailVerifiedAt: true } }),
    );
    expect(user?.emailVerifiedAt).toBeTruthy();
    expect(await orgCount(user!.accountId)).toBe(1);
  });
});
