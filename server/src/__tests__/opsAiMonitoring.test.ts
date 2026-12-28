import { afterAll, afterEach, expect, it, vi } from 'vitest';
import request from 'supertest';
const { buildApp } = await import('../app.js');
const { platformPrisma: db } = await import('../utils/platformPrisma.js');
const { outsideTenant } = await import('../utils/tenantScope.js');
const { checkUsage, usageReport, lastCheck } = await import('../services/aiWorkspace/monitor.js');
const { reportedTokens } = await import('../services/aiWorkspace/meter.js');
const { suggest } = await import('../services/aiWorkspace/localModel.js');
const { opsKit, bearer, lastAudit } = await import('./opsTestKit.js');
const app = buildApp().listen(0, '127.0.0.1');
const { staff } = opsKit(app);
const base = '/api/ops/assistants/';
const asOps = <T>(fn: () => Promise<T>) => outsideTenant('test: AI usage', fn);
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await asOps(async () => {
    await db.platformSetting.deleteMany({ where: { key: { in: ['ops.ai.costs', 'ops.ai.check', 'switch.opsCopilots'] } } });
    await db.opsAiUsage.deleteMany();
  });
});
afterAll(() => new Promise(done => app.close(done)));

it('distinguishes unknown token counts from measured consumption', () => {
  expect(reportedTokens({ prompt_tokens: 8, completion_tokens: 2 })).toBe(10);
  expect(reportedTokens({ total_tokens: 23 })).toBe(23);
  for (const usage of [undefined, {}, { prompt_tokens: 20 }, { total_tokens: -1 }, { total_tokens: 0 }, { total_tokens: '12' }]) {
    expect(reportedTokens(usage)).toBeNull();
  }
});

it('restricts reports and rate edits, meters shared calls once and never reprices old usage', async () => {
  const owner = await staff('SUPER_ADMIN');
  const sales = await staff('SALES');
  const settings = { revision: null, ratePaise: 500, budgetPaise: 100 };
  const put = (input: object) => request(app).put(base + 'costs').set(owner.h).send(input);
  await request(app).get(base + 'usage').set(sales.h).expect(403);
  await request(app).get(base + 'health').set(sales.h).expect(403);
  await request(app).get(base + 'usage?days=2').set(owner.h).expect(400);
  await request(app).put(base + 'costs').set(sales.h).send(settings).expect(403);
  await request(app).put(base + 'costs').set(bearer(owner)).send(settings).expect(403);
  await put({ ...settings, ratePaise: -1 }).expect(400);
  await put({ ...settings, budgetPaise: 0 }).expect(400);
  await put(settings).expect(200);
  await put(settings).expect(409);
  expect((await lastAudit(owner.userId, 'OPS_AI_COSTS_CHANGED'))?.detail).toEqual({ rateConfigured: true, budgetConfigured: true });

  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ usage: { total_tokens: 121 }, choices: [{ finish_reason: 'stop', message: { content: 'What time works for a short demo?' } }] }))
    .mockResolvedValueOnce(Response.json({ usage: { total_tokens: 80 }, choices: [{ finish_reason: 'stop', message: { content: 'Invoice is ₹555' } }] }))
    .mockRejectedValueOnce(new Error('private failure'));
  vi.stubGlobal('fetch', fetch);
  vi.stubEnv('OPS_AI_LOCAL_MODEL', 'test-metered');
  const [a,b] = await Promise.all([suggest('intro'), suggest('intro')]);
  expect([a.source, b.source]).toEqual(['local-model','local-model']);
  await suggest('intro');
  await suggest('payment');
  await suggest('leads');
  await suggest('leads');
  vi.stubEnv('OPS_AI_LOCAL_MODEL', '');
  await suggest('follow');
  expect(fetch).toHaveBeenCalledTimes(3);
  const report = await request(app).get(base + 'usage?days=7').set(owner.h).expect(200);
  expect(report.headers['cache-control']).toContain('no-store');
  expect(report.body.daily).toHaveLength(7);
  expect(report.text).not.toMatch(/private failure|works for|₹555|operatorUserId|@example|runId/);
  await put({ ...settings, revision: report.body.settings.revision, ratePaise: 900 }).expect(200);
  const fresh = await request(app).get(base + 'usage').set(owner.h).expect(200);
  const rows = fresh.body.daily.flatMap((d: { model: unknown[] }) => d.model);
  expect(rows).toEqual(expect.arrayContaining([
    expect.objectContaining({ agent: 'sales', attempts: 1, accepted: 1, tokens: 121, milliPaise: 60500 }),
    expect.objectContaining({ agent: 'finance', rejected: 1, milliPaise: 40000 }),
    expect.objectContaining({ agent: 'founder', failed: 1, missingCost: 1, missingTokens: 1 }),
  ]));
}, 60000);

it('matches decisions to original drafts across IST midnight without exposing audit identifiers', async () => {
  const before = new Date('2025-01-01T18:29:59Z');
  const after = new Date('2025-01-01T18:30:00Z');
  const operatorUserId = 'test-monitor-owner';
  await asOps(async () => {
    await db.operatorAuditEvent.createMany({ data: [
      { operatorUserId, at: before, action: 'SUPPORT_DRAFT_CREATED', detail: { runId: 'private-run' } },
      { operatorUserId, at: after, action: 'SUPPORT_DRAFT_USED', detail: { runId: 'private-run' } },
      { operatorUserId, at: after, action: 'OPS_ASSISTANT_PREVIEW', id: 'private-draft', detail: { kind: 'sales' } },
      { operatorUserId, at: after, action: 'OPS_ASSISTANT_DISCARDED', detail: { kind: 'sales', previewId: 'private-draft' } },
      { operatorUserId, at: after, action: 'OPS_ASSISTANT_PREVIEW', detail: { kind: 'finance' } },
    ] });
    // The runner drops its scratch database. Audit entries stay append-only.
    const report = await usageReport(7, after);
    expect(report.daily[5]).toMatchObject({ date: '2025-01-01', drafts: [{ agent: 'support', created: 1, chosen: 1, discarded: 0 }] });
    expect(report.daily[6]).toMatchObject({ date: '2025-01-02', drafts: [
      { agent: 'finance', created: 1, chosen: 0, discarded: 0 },
      { agent: 'sales', created: 1, chosen: 0, discarded: 1 },
    ] });
    expect(JSON.stringify(report)).not.toMatch(/private-|test-monitor-owner/);
  });
});

it('automatically refreshes owner-only warnings, clears them after recovery and prunes old measurements', async () => {
  const now = new Date('2025-01-10T09:30:00+05:30');
  vi.stubEnv('OPS_AI_LOCAL_MODEL', 'monitor-fixture');
  await asOps(async () => {
    await db.platformSetting.createMany({ data: [
      { key: 'ops.ai.costs', value: { budgetPaise: 100, ratePaise: 500 } },
      { key: 'switch.opsCopilots', value: { open: true }, updatedAt: new Date(+now - 7200000) },
    ] });
    const row = { at: now, agent: 'sales', outcome: 'failed', durationMs: 10 };
    await db.opsAiUsage.createMany({ data: [row, row, row, { ...row, at: new Date(0) },
      { ...row, outcome: 'accepted', tokens: 200, ratePaise: 500 }] });
    const first = await checkUsage(now);
    expect(first.issues).toEqual(['budget', 'incomplete', 'fallback', 'brief']);
    expect(await checkUsage(now)).toEqual(first);
    expect(await db.opsAiUsage.count()).toBe(4);
    expect((await lastCheck(new Date(+now + 3600000)))?.stale).toBe(true);
    const tomorrow = new Date('2025-01-11T00:00:00+05:30');
    expect((await checkUsage(tomorrow)).issues).toEqual([]);
    expect((await lastCheck(tomorrow))?.stale).toBe(false);
  });
});
