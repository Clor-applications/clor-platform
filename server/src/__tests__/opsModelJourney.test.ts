// Opt in through deploy/ops-inference/verify.sh --journey. This test uses the
// real API, private worker and installed model, with only synthetic records.
import { expect, it } from 'vitest';
import request from 'supertest';
import { buildApp } from '../app.js';
import { platformPrisma as db } from '../utils/platformPrisma.js';
import { addDays, istDate } from '../utils/istDate.js';
import { prepareTeam } from '../services/aiWorkspace/team.js';
import { opsKit, rnd } from './opsTestKit.js';

it.runIf(process.env.CLOR_OPS_MODEL_JOURNEY === '1')('prepares a real model reply and tracks a reviewed demo from a campaign', async () => {
  expect(process.env.OPS_AI_INFERENCE_IP).toBe('127.0.0.1');
  const app = buildApp().listen(0, '127.0.0.1');
  try {
    const { staff } = opsKit(app);
    const owner = await staff('SUPER_ADMIN');
    const sales = await staff('SALES');
    const api = request(app);
    const base = '/api/ops/assistants';
    const get = (path: string) => api.get(base + path).set(owner.h).expect(200);
    const toggle = (open: boolean) => api.put('/api/ops/switches/opsCopilots').set(owner.h).send({ open }).expect(200);
    const campaign = 'clor-books-' + rnd();
    const data = { name: 'Synthetic visitor', company: 'Private sample', email: 'pilot@example.com',
      apps: ['accounting'], source: 'linkedin', sourceDetail: { utm_campaign: campaign }, message: 'Can I book a demo?' };
    const lead = await db.demoRequest.create({ data });
    const held = await db.demoRequest.create({ data: { ...data, note: 'Do not contact' } });
    await toggle(true);
    await prepareTeam();
    const calendar = (await get('/marketing/calendar')).body;
    const week = calendar.weeks.find((w: { monday: string }) => w.monday === calendar.current);
    expect(week.opening).toMatchObject({ source: 'server-model', text: expect.stringMatching(/\?$/) });
    expect(week.items.every((i: { state: string }) => i.state === 'draft')).toBe(true);
    const dashboard = (await get('')).body;
    expect(dashboard.centralEnabled).toBe(true);
    expect(dashboard.team.work).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: lead.id, held: false }),
      expect.objectContaining({ id: held.id, held: true }),
    ]));
    const preview = (row: typeof lead) => api.post(base + '/preview').set(sales.h)
      .send({ kind: 'sales', id: row.id, updatedAt: row.updatedAt });
    await preview(held).expect(409);
    const draft = (await preview(lead).expect(200)).body;
    expect(draft.source).toBe('server-model');
    expect(draft.text).toMatch(/demo\?/i);
    expect(draft.text).not.toMatch(/Private sample|Synthetic visitor|@/);
    const review = (text: string) => api.post(base + '/' + draft.id + '/review').set(sales.h).send({ decision: 'COPY', text });
    await review(draft.text + ' changed').expect(409);
    await review(draft.text).expect(200);
    const tomorrow = addDays(istDate(new Date()), 1);
    const assistantRevision = (await get('/assignments')).body.switchRevision;
    const book = () => api.patch('/api/ops/demo-requests/' + lead.id).set(owner.h).send({
      reviewedAt: lead.updatedAt, assignedToUserId: sales.userId, assistantRevision,
      appointment: { at: tomorrow + 'T15:00:00+05:30', minutes: 30 },
    });
    await book().expect(200);
    await book().expect(409);
    expect((await get('/demo-agenda?day=tomorrow')).body.items).toContainEqual(expect.objectContaining({ id: lead.id }));
    expect((await get('/marketing?days=7')).body.rows).toContainEqual({
      source: 'linkedin', campaign, leads: 2, booked: 1, linked: 0,
    });
    await toggle(false);
    await prepareTeam();
  } finally {
    await new Promise<void>(resolve => app.close(() => resolve()));
  }
}, 90000);
