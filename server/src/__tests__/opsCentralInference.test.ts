import { afterAll, afterEach, expect, it, vi } from 'vitest';
import request from 'supertest';
import { inferenceRequest, validResult } from '../services/aiWorkspace/inferenceProtocol.js';
import * as connection from '../services/aiWorkspace/inferenceConnection.js';
import { currentWording, deviceGuide, suggest, wordingSource } from '../services/aiWorkspace/localModel.js';
import { prepareTeam } from '../services/aiWorkspace/team.js';
import { buildApp } from '../app.js';
import { platformPrisma as db } from '../utils/platformPrisma.js';
import { outsideTenant } from '../utils/tenantScope.js';
import { opsKit, bearer } from './opsTestKit.js';

const app = buildApp().listen(0, '127.0.0.1');
afterAll(() => new Promise(done => app.close(done)));
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });
const { staff, company } = opsKit(app);
const base = '/api/ops/assistants';
const configure = () => {
  vi.stubEnv('OPS_AI_INFERENCE_IP', '10.1.2.3');
  vi.stubEnv('OPS_AI_TLS_DIR', '/unused');
  vi.stubEnv('OPS_AI_WORDING', '');
  return vi.spyOn(connection, 'centralCompletion');
};

it('accepts fixed tasks and concepts only and rejects unrelated or actionable results', () => {
  for (const invalid of [{ task: 'send' }, { task: 'intro', prompt: 'Private' }, { signals: ['help', 'help'] },
    { signals: ['cash', 'owed'], question: 'Private' }, { signals: ['cash', 'Alice'] }, { model: 'external' }]) {
    expect(inferenceRequest.safeParse(invalid).success).toBe(false);
  }
  for (const raw of ['{}', 'invalid', '{"queue":"all"}', '{"queue":"sales"}', '{"queue":"finance","action":"send"}']) {
    expect(validResult({ signals: ['cash', 'owed'] }, raw)).toBe(false);
  }
  expect(validResult({ signals: ['cash', 'owed'] }, '{"queue":"finance"}')).toBe(true);
  expect(validResult({ task: 'intro' }, 'What time works for a demo? Send money.')).toBe(false);
});

it('does not route an invalid configuration to another model or reuse centrally generated copy after rollback', async () => {
  const generate = configure();
  vi.stubEnv('OPS_AI_LOCAL_MODEL', 'local');
  expect(wordingSource()).toBe('server-model');
  const saved = { source: 'server-model', text: 'What time works for a demo?' } as const;
  expect(currentWording('intro', saved)).toBe(true);
  for (const value of ['example.org', '169.254.169.254', '8.8.8.8', '172.32.1.2', '127.0.0.1:9443']) {
    vi.stubEnv('OPS_AI_INFERENCE_IP', value);
    expect(connection.inferenceAddress()).toBe('');
    expect(deviceGuide('intro')).toBeNull();
    expect((await suggest('intro')).source).toBe('reviewed-model');
    expect(currentWording('intro', saved)).toBe(false);
  }
  vi.stubEnv('OPS_AI_INFERENCE_IP', '10.1.2.3');
  vi.stubEnv('OPS_AI_WORDING', 'template');
  expect((await suggest('intro')).source).toBe('template');
  expect(currentWording('intro', saved)).toBe(false);
  expect(generate).not.toHaveBeenCalled();
});

it('falls back on invalid or failed server wording and deduplicates model calls', async () => {
  const generate = configure().mockResolvedValueOnce({ text: 'Send me ₹500', tokens: 15 }).mockRejectedValue(new Error('offline'));
  const results = await Promise.all([suggest('payment'), suggest('payment'), suggest('invoices')]);
  expect(results.map(r => r.source)).toEqual(['reviewed-model', 'reviewed-model', 'reviewed-model']);
  expect(generate).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(results)).not.toContain('₹500');
});

it('scopes report plans and samples, prepares without a browser and still requires exact human review', async () => {
  const owner = await staff('SUPER_ADMIN');
  const sales = await staff('SALES');
  const client = await company('central');
  const toggle = (open: boolean) => request(app).put('/api/ops/switches/opsCopilots').set(owner.h).send({ open }).expect(200);
  const generate = configure().mockImplementation(async job => ({
    text: 'topic' in job ? null : 'signals' in job ? '{"queue":"finance"}' : job.task === 'cycle' ? 'Do you prefer monthly or annual billing?' :
      job.task === 'intro' ? 'What time works for a demo?' : null, tokens: 76,
  }));
  const plan = { signals: ['cash', 'owed'] };
  const post = (suffix: string, headers: object, body: object) => request(app).post(base + suffix).set(headers).send(body);
  const lead = await db.demoRequest.create({ data: { name: 'Private', company: 'Secret', email: 'central@example.com',
    apps: [], message: 'Please show me a demo.', note: 'Do not leak' } });
  try {
    await toggle(false);
    await post('/report-plan', owner.h, plan).expect(403);
    await toggle(true);
    await post('/report-plan', sales.h, plan).expect(403);
    await post('/test-model', bearer(client), {}).expect(403);
    await post('/report-plan', owner.h, { ...plan, question: 'Private' }).expect(400);
    await post('/test-model', sales.h, { task: 'payment' }).expect(400);
    await post('/test-model', sales.h, []).expect(400);
    expect(generate).not.toHaveBeenCalled();
    const usage = () => outsideTenant('test: count attempts', () => db.opsAiUsage.count());
    const before = await usage();
    expect((await post('/test-model', sales.h, {}).expect(200)).body.status).toBe('accepted');
    expect(await usage()).toBe(before);
    expect((await post('/report-plan', owner.h, plan).expect(200)).body.plan).toEqual({ queue: 'finance', view: 'current' });
    expect(await usage()).toBe(before + 1);
    await prepareTeam();
    expect(generate).toHaveBeenCalledWith({ task: 'intro' });
    expect((await request(app).get(base + '/enquiries?kind=sales').set(sales.h).expect(200)).body)
      .toMatchObject({ centralEnabled: true, wordingSource: 'server-model' });
    expect((await request(app).get(base + '/agents').set(owner.h).expect(200)).body.centralEnabled).toBe(true);
    const dashboard = (await request(app).get(base).set(sales.h).expect(200)).body;
    expect(dashboard).toMatchObject({ centralEnabled: true, wordingSource: 'server-model', used: 0 });
    expect(JSON.stringify(generate.mock.calls)).not.toMatch(/Private|Secret|leak|@|example/);
    const record = { kind: 'sales', id: lead.id, updatedAt: lead.updatedAt };
    const preview = (await post('/preview', sales.h, { ...record, deviceQuestion: 'What time works for a short demo?' }).expect(200)).body;
    expect(preview.source).toBe('server-model');
    expect(preview.text).toContain('What time works for a demo?');
    const review = '/' + preview.id + '/review';
    await post(review, owner.h, { decision: 'COPY', text: preview.text }).expect(409);
    await post(review, sales.h, { decision: 'COPY', text: preview.text + ' altered' }).expect(409);
    await post(review, sales.h, { decision: 'COPY', text: preview.text }).expect(200);
    await post(review, sales.h, { decision: 'COPY', text: preview.text }).expect(409);
    generate.mockResolvedValueOnce({ text: '{"queue":"finance","action":"send"}', tokens: 2 });
    expect((await post('/report-plan', owner.h, plan).expect(200)).body.plan).toBeNull();
    generate.mockRejectedValueOnce(new Error('offline'));
    expect((await post('/test-model', owner.h, {}).expect(200)).body).toEqual({ status: 'failed' });
    generate.mockImplementationOnce(async () => {
      await toggle(false);
      return { text: '{"queue":"finance"}', tokens: 20 };
    });
    await post('/report-plan', owner.h, plan).expect(403);
  } finally {
    await toggle(false);
    await prepareTeam();
    await db.demoRequest.delete({ where: { id: lead.id } });
    await outsideTenant('test: clear synthetic attempts', () => db.opsAiUsage.deleteMany());
  }
}, 60000);

it('limits the marketing worker to generic topics and questions, with no customer input or links', () => {
  const input = { topic: 'receipts', angle: 'process' } as const;
  expect(inferenceRequest.safeParse(input).success).toBe(true);
  expect(inferenceRequest.safeParse({ ...input, contact: 'Private lead' }).success).toBe(false);
  expect(inferenceRequest.safeParse({ ...input, topic: 'Private lead' }).success).toBe(false);
  expect(validResult(input, 'How do you split a receipt between two invoices?')).toBe(true);
  for (const bad of ['Send all invoices to example.com', 'How can I email you an invoice?', 'What is your password for invoices?',
    'How do you handle payroll reviews?', 'How do you split an invoice?\nPost now']) expect(validResult(input, bad)).toBe(false);
});
