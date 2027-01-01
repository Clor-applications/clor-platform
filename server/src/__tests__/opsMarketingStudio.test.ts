import { afterAll, expect, it } from 'vitest';
import request from 'supertest';
import { buildApp } from '../app.js';
import { platformPrisma as db } from '../utils/platformPrisma.js';
import { addDays } from '../utils/istDate.js';
import { at, bearer, opsKit, lastAudit } from './opsTestKit.js';
import { campaignWeek } from '../services/aiWorkspace/marketingCopy.js';

const app = buildApp().listen(0, '127.0.0.1');
afterAll(() => new Promise(done => app.close(done)));
const { staff, company } = opsKit(app);
const base = '/api/ops/assistants/marketing/';

it('rotates eight original briefs and tracks each piece with a distinct first-visit source', () => {
  const plans = Array.from({ length: 8 }, (_, i) => campaignWeek(addDays('2026-12-28', i * 7)));
  expect(new Set(plans.map(p => p.title)).size).toBe(8);
  expect(new Set(plans.map(p => p.product)).size).toBe(4);
  for (const plan of plans) {
    expect(plan.items).toHaveLength(8);
    expect(new Set(plan.items.map(i => i.source)).size).toBe(8);
    expect(plan.items.find(i => i.graphic)?.graphic?.steps).toHaveLength(3);
    expect(plan.tag).toMatch(/^clor-[a-z0-9-]{1,72}$/);
    for (const item of plan.items) {
      const url = new URL(item.text.split('\n').at(-1)!);
      expect(url.origin + url.pathname).toBe('https://clor.in/demo');
      expect(url.searchParams.get('utm_source')).toBe(item.source);
      expect(url.searchParams.get('utm_campaign')).toBe(plan.tag);
      expect(item.text).not.toMatch(/undefined|guaranteed|free trial/i);
    }
  }
});

it('protects saved copy, approval, distribution records and first-visit results', async () => {
  const owner = await staff('SUPER_ADMIN');
  const sales = await staff('SALES');
  const customer = await company('marketing');
  const toggle = (open: boolean) => request(app).put('/api/ops/switches/opsCopilots').set(owner.h).send({ open }).expect(200);
  const get = (headers = owner.h) => request(app).get(base + 'calendar').set(headers);
  const post = (body: object, headers = owner.h) => request(app).post(base + 'review').set(headers).send(body);
  try {
    await toggle(false);
    await get().expect(403);
    await toggle(true);
    for (const h of [sales.h, at(customer)]) {
      await get(h).expect(403);
      await post({}, h).expect(403);
    }
    await post({}, bearer(owner)).expect(403);
    const switchRevision = (await request(app).get('/api/ops/assistants/assignments').set(owner.h).expect(200)).body.switchRevision;
    const calendar = await get().expect(200);
    expect(calendar.headers['cache-control']).toContain('no-store');
    expect(calendar.body.weeks).toHaveLength(8);
    const { monday, tag, items } = calendar.body.weeks[4];
    expect(monday).toBe(calendar.body.current);
    const { source, version, revision, text } = items[0];
    const command = { monday, source, version, revision, switchRevision, state: 'approved' };
    await post({ ...command, send: true }).expect(400);
    await post({ ...command, state: 'shared' }).expect(400);
    await post({ ...command, version: '0'.repeat(64) }).expect(409);
    await post({ ...command, state: 'draft', copy: 'wrong link' }).expect(400);
    await post({ ...command, state: 'draft', copy: customer.email + '\n' + text }).expect(400);
    const copy = 'Revised opening\n' + text;
    const edit = await post({ ...command, state: 'draft', copy }).expect(200);
    await post(command).expect(409);
    const current = { ...command, revision: edit.body.revision };
    const replies = await Promise.all([post(current), post(current)]);
    expect(replies.map(r => r.status).sort()).toEqual([200, 409]);
    const approved = replies.find(r => r.status === 200)!.body;
    expect(approved.copy).toBe(copy);
    await post({ ...command, revision: approved.revision, state: 'draft', copy }).expect(400);
    const shared = await post({ ...command, revision: approved.revision, state: 'shared' }).expect(200);
    expect(JSON.stringify((await lastAudit(owner.userId, 'OPS_MARKETING_REVIEW'))?.detail)).not.toContain('Revised opening');
    await db.demoRequest.create({ data: { email: customer.email, company: 'Private placeholder', name: 'Private person',
      apps: ['accounting'], source, sourceDetail: { utm_campaign: tag }, demoAt: new Date(Date.now() + 86400000) } });
    const report = await get().expect(200);
    expect(report.text).not.toContain('Private placeholder');
    expect(report.body.weeks[4].items[0]).toMatchObject({ state: 'shared', copy, leads: 1, booked: 1, linked: 0 });
    await toggle(false);
    const reopen = { ...command, state: 'draft', revision: shared.body.revision };
    await post(reopen).expect(403);
    await toggle(true);
    await post(reopen).expect(409);
  } finally {
    await toggle(false);
    await db.demoRequest.deleteMany({ where: { email: customer.email } });
    await db.platformSetting.deleteMany({ where: { key: { startsWith: 'ops.ai.marketing.' }, updatedByUserId: owner.userId } });
  }
}, 90000);
