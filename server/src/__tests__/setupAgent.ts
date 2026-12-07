import http from 'node:http';
import https from 'node:https';

/**
 * Disable HTTP keep-alive for the whole suite.
 *
 * Node 19+ turns keep-alive on for the global agent. supertest starts a fresh
 * server on an ephemeral port for every request, and when the OS reuses one of
 * those ports within the agent's 5-second keep-alive window, superagent hands
 * the new request a cached socket belonging to the previous, now-closed server.
 * The result is an intermittent "socket hang up" or "Parse Error: Expected
 * HTTP/" that has nothing to do with the test that hits it.
 *
 * With keep-alive off every request opens a fresh socket, which is the right
 * trade for a test suite: correctness over connection reuse.
 */
http.globalAgent = new http.Agent({ keepAlive: false });
https.globalAgent = new https.Agent({ keepAlive: false });

/*
 * TEST_TODAY runs the suite as if it were another moment, to prove no test is
 * tied to the day it was written (main went red on 1 Nov 2026 for exactly
 * that): TEST_TODAY=2026-12-31T23:30:00+05:30 npx vitest run ...
 * The clock is moved, not stopped: it keeps running from that moment, and a
 * test's own vi.useFakeTimers() still works on top of it. PostgreSQL's own
 * now() is not moved, so a column it defaults stays on the real clock.
 */
if (process.env.TEST_TODAY) shiftClock(process.env.TEST_TODAY);

function shiftClock(when: string) {
  const RealDate = Date;
  const at = new RealDate(when).getTime();
  if (Number.isNaN(at)) throw new Error(`TEST_TODAY is not a date: ${when}`);
  const offset = at - RealDate.now();
  class ShiftedDate extends RealDate {
    constructor(...args: any[]) {
      if (args.length) super(...(args as []));
      else super(RealDate.now() + offset);
    }
    static now() { return RealDate.now() + offset; }
    static [Symbol.hasInstance](x: unknown) { return x instanceof RealDate; }
  }
  globalThis.Date = ShiftedDate as DateConstructor;
}

/*
 * R2 / KTD6: an account's first company waits for the owner's email proof (routes/auth.ts
 * /setup-company). Hundreds of files sign up and set up a company at once, so the test layer, not
 * the route, stands in for the owner clicking the link: just before a supertest request to
 * /api/auth/setup-company leaves, a signed-in user whose address is unproved is marked proved, and
 * once the answer is back the mark is taken off again. The verification token is never touched, so
 * files that prove the address later through /verify-email (email, workspaceSecurityPolicy,
 * workspaceSecurityReview) see exactly the unproved state they did before.
 * A test of the unproved state itself sets the header x-test-keep-unproved: 1 on that request;
 * the header is removed here and never reaches the server.
 */
import supertest from 'supertest';
import jwt from 'jsonwebtoken';

const KEEP_UNPROVED = 'x-test-keep-unproved';
const TestProto = (supertest as unknown as { Test: { prototype: any } }).Test.prototype;
const realEnd = TestProto.end;
TestProto.end = function end(this: any, callback?: (err: unknown, res: unknown) => void) {
  const isSetup = String(this.method).toUpperCase() === 'POST' && /\/api\/auth\/setup-company(\?|$)/.test(String(this.url));
  const keep = this.get?.(KEEP_UNPROVED) === '1';
  if (keep) this.unset(KEEP_UNPROVED);
  const auth = this.get?.('Authorization');
  if (!isSetup || keep || !auth) return realEnd.call(this, callback);
  const claims = jwt.decode(String(auth).replace(/^Bearer\s+/i, '')) as { userId?: string } | null;
  if (!claims?.userId) return realEnd.call(this, callback);
  const userId = claims.userId;
  (async () => {
    const { platformPrisma } = await import('../utils/platformPrisma.js');
    const { outsideTenant } = await import('../utils/tenantScope.js');
    const marked = await outsideTenant('test: the owner proved the address before the first company', async () => {
      const r = await platformPrisma.user.updateMany({ where: { id: userId, emailVerifiedAt: null }, data: { emailVerifiedAt: new Date() } });
      return r.count > 0;
    });
    realEnd.call(this, async (err: unknown, res: unknown) => {
      if (marked) {
        await outsideTenant('test: the proof mark is taken off again', () =>
          platformPrisma.user.update({ where: { id: userId }, data: { emailVerifiedAt: null } }),
        ).catch(() => undefined);
      }
      callback?.(err, res);
    });
  })().catch((err) => callback?.(err, undefined));
  return this;
};
