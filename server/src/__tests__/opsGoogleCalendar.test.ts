import { generateKeyPairSync } from 'node:crypto';
import { afterAll, expect, it, vi } from 'vitest';
import request from 'supertest';
import { buildApp } from '../app.js';
import { platformPrisma as db } from '../utils/platformPrisma.js';
import { bearer, opsKit } from './opsTestKit.js';

const app = buildApp().listen(0, '127.0.0.1');
afterAll(() => new Promise(done => app.close(done)));
const { staff } = opsKit(app);

it('reviews the same private Google event before either direction, checks host conflicts and never sends contact data', async () => {
  const owner = await staff('SUPER_ADMIN');
  const sales = await staff('SALES');
  const toggle = (open: boolean) => request(app).put('/api/ops/switches/opsCopilots').set(owner.h).send({ open }).expect(200);
  const demoAt = new Date(Math.ceil(Date.now() / 60000) * 60000 + 86400000);
  const data = { name: 'PRIVATE', company: 'PRIVATE', apps: ['accounting'], email: 'private@example.org',
    demoAt, demoMinutes: 30, assignedToUserId: sales.userId, followUpAt: new Date(+demoAt + 86400000) };
  const row = await db.demoRequest.create({ data });
  const path = '/api/ops/demo-requests/' + row.id + '/google-calendar';
  const sync = (action = 'compare', review?: string, headers = owner.h) =>
    request(app).post(path).set(headers).send({ action, review, updatedAt: row.updatedAt });
  let event: Record<string, unknown> | undefined;
  const writes: { url: string; method: string; body: string; match: string | null }[] = [];
  const provider = vi.fn(async (url: string | URL, init: RequestInit) => {
    if (String(url) === 'https://oauth2.googleapis.com/token') return Response.json({ access_token: 'test-token' });
    if (init.method === 'GET') return event ? Response.json(event) : new Response('', { status: 404 });
    const body = String(init.body);
    writes.push({ url: String(url), method: String(init.method), body, match: new Headers(init.headers).get('If-Match') });
    event = { ...event, ...JSON.parse(body), status: 'confirmed', etag: '"one"' };
    return Response.json(event);
  });
  try {
    vi.stubEnv('OPS_GOOGLE_CALENDAR_ID', '');
    await toggle(true);
    await sync().expect(503);
    vi.stubEnv('OPS_GOOGLE_CALENDAR_ID', 'demos@group.calendar.google.com');
    vi.stubEnv('OPS_GOOGLE_SERVICE_EMAIL', 'clor@demo.iam.gserviceaccount.com');
    const key = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' });
    vi.stubEnv('OPS_GOOGLE_KEY_BASE64', Buffer.from(key).toString('base64'));
    vi.stubGlobal('fetch', provider);
    await toggle(false);
    await sync().expect(403);
    await toggle(true);
    await sync('compare', undefined, sales.h).expect(403);
    await sync('compare', undefined, bearer(owner)).expect(403);
    await sync('push').expect(400);
    expect(provider).not.toHaveBeenCalled();
    const probe = (headers = owner.h, body = {}) => request(app).post('/api/ops/assistants/calendar-check').set(headers).send(body);
    await probe(sales.h).expect(403);
    await probe(bearer(owner)).expect(403);
    await probe(owner.h, { calendarId: 'private' }).expect(400);
    expect(provider).not.toHaveBeenCalled();
    for (const accessRole of ['writer', 'reader', 'writerWithoutPrivateAccess']) {
      provider.mockResolvedValueOnce(Response.json({ access_token: 'dummy' }))
        .mockResolvedValueOnce(Response.json({ accessRole, items: [{ summary: 'PRIVATE' }] }));
      const reply = await probe().expect(200);
      expect(reply.body.canSync).toBe(accessRole === 'writer');
      expect(reply.text).not.toContain('PRIVATE');
      const [url, options] = provider.mock.calls.at(-1)!;
      expect(options.method).toBe('GET');
      expect(new URL(url).searchParams.get('fields')).toBe('accessRole');
    }
    const initial = (await sync().expect(200)).body;
    expect(initial.google).toBeNull();
    expect(writes).toHaveLength(0);
    await sync('push', initial.review).expect(200);
    expect(writes[0]).toMatchObject({ method: 'POST', match: null });
    expect(writes[0].url).toContain('sendUpdates=none');
    expect(writes[0].body).not.toMatch(/private@example|PRIVATE|attendees/);
    expect(writes[0].body).not.toContain(row.id);
    expect(event).toMatchObject({ visibility: 'private', start: { dateTime: demoAt.toISOString() } });
    await sync('push', initial.review).expect(409);
    expect((await sync().expect(200)).body.matches).toBe(true);
    event = { ...event, attendees: [{}] };
    await sync().expect(409);
    const next = new Date(+demoAt + 3600000);
    const moved = { start: { dateTime: next.toISOString() }, end: { dateTime: new Date(+next + 2700000).toISOString() } };
    event = { ...event, attendees: [], ...moved };
    const stale = (await sync().expect(200)).body;
    event.etag = '"two"';
    await sync('push', stale.review).expect(409);
    expect(writes).toHaveLength(1);
    await sync('push', (await sync().expect(200)).body.review).expect(200);
    expect(writes[1]).toMatchObject({ method: 'PATCH', match: '"two"' });
    event = { ...event, ...moved, etag: '"three"' };
    const review = (await sync().expect(200)).body.review;
    const busy = await db.demoRequest.create({ data: { ...data, demoAt: new Date(+next + 1800000) } });
    await sync('pull', review).expect(409, /already has another demo/);
    await db.demoRequest.delete({ where: { id: busy.id } });
    await sync('pull', review).expect(200);
    await sync('pull', review).expect(409);
    expect(await db.demoRequest.findUnique({ where: { id: row.id } })).toMatchObject({
      demoAt: next, demoMinutes: 45, assignedToUserId: sales.userId, followUpAt: data.followUpAt,
    });
    expect(writes).toHaveLength(2);
    expect(await db.operatorAuditEvent.count({ where: { operatorUserId: owner.userId, action: 'DEMO_GOOGLE_SYNC' } })).toBe(2);
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    await db.demoRequest.deleteMany({ where: { assignedToUserId: sales.userId } });
    await toggle(false);
  }
});
