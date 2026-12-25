import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';

/**
 * The sample company built whole, as production builds it: with payroll
 * asking for an authenticator code, which the test suite otherwise leaves off.
 * Built on live on 26 Dec 2026, its pay run stopped at the approval, because
 * the made-up approver has no authenticator.
 */
const { buildApp } = await import('../app.js');
const { payrollPrisma } = await import('../utils/payrollPrisma.js');
const { ensureSampleCompany } = await import('../services/sampleCompany.js');
const { createSession, signAccessToken } = await import('../services/auth.js');
const { outsideTenant } = await import('../utils/tenantScope.js');

const app = buildApp().listen(0, '127.0.0.1');
const lines: string[] = [];
let sample: Awaited<ReturnType<typeof ensureSampleCompany>>;
const before = process.env.PAYROLL_STEP_UP_DEFAULT;
let run: { id: string; status: string };

beforeAll(async () => {
  sample = await ensureSampleCompany({ fill: false });
  process.env.PAYROLL_STEP_UP_DEFAULT = 'on';
  await ensureSampleCompany({ fill: true, force: true, log: (line) => lines.push(line) });
  const runs = await outsideTenant('test: the sample pay run', () => payrollPrisma.payrollRun.findMany({ where: { orgId: sample.orgId }, select: { id: true, status: true } }));
  expect(runs).toHaveLength(1);
  run = runs[0];
}, 600_000);
afterAll(async () => {
  if (before === undefined) delete process.env.PAYROLL_STEP_UP_DEFAULT;
  else process.env.PAYROLL_STEP_UP_DEFAULT = before;
  await new Promise((done) => app.close(done));
});

describe('building the sample company', () => {
  it('finishes every step, last month’s payroll posted', () => {
    expect(lines.filter((l) => l.trim().startsWith('!'))).toEqual([]);
    expect(run.status).toBe('POSTED');
  });

  it('leaves the rule as it was: the same approver, signed in any other way, is asked for a code', async () => {
    const { session } = await outsideTenant('test: the approver signs in', () => createSession({ accountId: sample.accountId, userId: sample.approverUserId, userAgent: 'test', days: 1 }));
    const token = signAccessToken({ userId: sample.approverUserId, accountId: sample.accountId, sid: session.id });
    const r = await request(app)
      .post(`/api/orgs/${sample.orgId}/payroll/runs/${run.id}/approve`)
      .set({ Authorization: `Bearer ${token}`, 'x-org-id': sample.orgId, 'x-branch-id': sample.branchId })
      .send({});
    expect(r.status).toBe(403);
    expect(r.body.code).toBe('TWO_FACTOR_SETUP_REQUIRED');
  });
});
