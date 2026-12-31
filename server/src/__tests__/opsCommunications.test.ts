import { readFile } from 'node:fs/promises';
import { createHmac } from 'node:crypto';
import { afterAll, expect, it, vi } from 'vitest';
import request from 'supertest';
const { buildApp } = await import('../app.js');
const { platformPrisma: db } = await import('../utils/platformPrisma.js');
const { runInTenant } = await import('../utils/tenantScope.js');
const { retention, purgeCommunications } = await import('../services/aiWorkspace/communications.js');
const { bearer, opsKit, lastAudit } = await import('./opsTestKit.js');
const app = buildApp().listen(0, '127.0.0.1');
const { company, staff } = opsKit(app);
const base = '/api/ops/communications';
const hook = '/api/ops-whatsapp/webhook';
afterAll(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await db.platformSetting.deleteMany({ where: { key: { in: ['switch.opsCalls', 'switch.opsWhatsApp', 'switch.opsWhatsAppReplies', 'ops.whatsapp.lastInbound'] } } });
  await new Promise(done => app.close(done));
});

it('keeps recordings ticket scoped, consented, time limited and audited, including removal while paused', async () => {
  const owner = await staff('SUPER_ADMIN');
  const support = await staff('SUPPORT');
  const sales = await staff('SALES');
  const ticket = async () => {
    const c = await company('calls');
    return db.supportTicket.create({ data: { accountId: c.accountId, orgId: c.orgId, openedByUserId: c.userId, subject: 'Test' } });
  };
  const a = await ticket();
  const b = await ticket();
  const path = (id: string) => base + '/tickets/' + id + '/calls';
  const audio = Buffer.from('RIFF0000WAVEfmt ' + 'x'.repeat(120)).toString('base64');
  const input = { consent: true, reference: 'Consent test', audio, recordedAt: new Date().toISOString(), transcript: 'Contact test@example.org or 9999999999' };
  const attach = (body: object) => request(app).post(path(a.id)).set(support.h).send(body);
  const toggle = (open: boolean) => request(app).put('/api/ops/switches/opsCalls').set(owner.h).send({ open }).expect(200);
  const details = async () => (await request(app).get('/api/ops/tickets/' + a.id).set(support.h).expect(200)).body.ticket;
  expect((await details()).calls).toBeUndefined();
  await attach(input).expect(403);
  await toggle(true);
  expect((await details()).calls).toBe('enabled');
  await request(app).post(path(a.id)).set(bearer(support)).send(input).expect(403);
  await request(app).get(path(a.id)).set(sales.h).expect(403);
  await attach({ ...input, consent: false }).expect(400);
  await attach({ ...input, orgId: b.orgId }).expect(400);
  await attach({ ...input, audio: Buffer.from('plain text not valid audio').toString('base64') }).expect(400);
  await attach({ ...input, recordedAt: new Date(0).toISOString() }).expect(400);
  await attach(input).expect(200);
  await attach(input).expect(409);
  const list = await request(app).get(path(a.id)).set(support.h).expect(200);
  expect(list.text).not.toContain('audio');
  const id = list.body[0].id;
  const stored = await runInTenant(a.orgId!, () => db.opsCallReplay.findUniqueOrThrow({ where: { id } }));
  expect(stored.contentEnc).not.toContain(audio);
  expect(await runInTenant(b.orgId!, () => db.opsCallReplay.count({ where: { id } }))).toBe(0);
  const replay = (key: string) => request(app).post(path(key) + '/' + id + '/replay').set(support.h).send({});
  await replay(b.id).expect(404);
  const result = await replay(a.id).expect(200);
  expect(result.body).toMatchObject({ audio, mime: 'audio/wav', transcript: 'Contact [email] or [number]' });
  expect(result.headers['cache-control']).toContain('no-store');
  expect((await lastAudit(support.userId, 'CALL_REPLAY_ACCESSED'))?.targetAccountId).toBe(a.accountId);
  await toggle(false);
  expect((await details()).calls).toBe('paused');
  await replay(a.id).expect(403);
  await request(app).delete(path(b.id) + '/' + id).set(support.h).expect(404);
  await request(app).delete(path(a.id) + '/' + id).set(support.h).expect(200);
  await toggle(true);
  await replay(a.id).expect(404);
  await attach(input).expect(200);
  await purgeCommunications(new Date(Date.now() + retention + 1));
  expect((await request(app).get(path(a.id)).set(support.h)).body).toEqual([]);
}, 60000);

it('checks raw signatures and business number, deduplicates deliveries and erases handled text', async () => {
  const owner = await staff('SUPER_ADMIN');
  const support = await staff('SUPPORT');
  const billing = await staff('BILLING');
  const token = 'test-challenge-token-only';
  const secret = 'test-signing-secret-only';
  vi.stubEnv('OPS_WHATSAPP_APP_SECRET', secret);
  vi.stubEnv('OPS_WHATSAPP_VERIFY_TOKEN', '');
  await request(app).put('/api/ops/switches/opsWhatsApp').set(owner.h).send({ open: true }).expect(409);
  vi.stubEnv('OPS_WHATSAPP_VERIFY_TOKEN', token);
  vi.stubEnv('OPS_WHATSAPP_PHONE_ID', '10000');
  const query = { 'hub.mode': 'subscribe', 'hub.verify_token': token, 'hub.challenge': '4321' };
  await request(app).get(hook).query({ ...query, 'hub.verify_token': 'wrong' }).expect(403);
  await request(app).get(hook).query(query).expect(200, '4321');
  const event = (phone: string) => JSON.stringify({ object: 'whatsapp_business_account', entry: [{ changes: [{
    field: 'messages', value: { metadata: { phone_number_id: phone }, messages: [
      { id: 'wamid.test', from: '919999999888', type: 'text', timestamp: String(Math.floor(Date.now() / 1000)), text: { body: 'Help with test@example.org' } },
      { id: 'ignored', type: 'image' },
    ] },
  }] }] });
  const post = (body: string, sign = body) => request(app).post(hook).type('json')
    .set('x-hub-signature-256', 'sha256=' + createHmac('sha256', secret).update(sign).digest('hex')).send(body);
  const body = event('10000');
  await post(body, body + ' ').expect(403);
  await post(body).expect(503);
  await request(app).put('/api/ops/switches/opsWhatsApp').set(owner.h).send({ open: true }).expect(200);
  const status = () => request(app).get(base + '/status').set(support.h).expect(200);
  await request(app).get(base + '/status').set(billing.h).expect(403);
  await post(event('20000')).expect(200);
  expect((await status()).body.lastInboundAt).toBeNull();
  expect(await db.opsWhatsAppMessage.count()).toBe(0);
  await post(body).expect(200);
  const observation = await status();
  expect(observation.body.lastInboundAt).toBeTruthy();
  expect(observation.headers['cache-control']).toContain('no-store');
  expect(observation.text).not.toMatch(/Help|919999999888|example.org|test-signing|wamid/);
  await post(body).expect(200);
  expect((await status()).body.lastInboundAt).toBe(observation.body.lastInboundAt);
  vi.stubEnv('OPS_WHATSAPP_PHONE_ID', '20000');
  expect((await status()).body.lastInboundAt).toBeNull();
  vi.stubEnv('OPS_WHATSAPP_PHONE_ID', '10000');
  const inbox = base + '/whatsapp';
  await request(app).get(inbox).set(billing.h).expect(403);
  const list = await request(app).get(inbox).set(support.h).expect(200);
  expect(list.body).toHaveLength(1);
  expect(list.text).not.toMatch(/Help|919999999888|example.org/);
  const id = list.body[0].id;
  expect((await db.opsWhatsAppMessage.findUniqueOrThrow({ where: { id } })).replyRouteEnc).toBeNull();
  const action = (key: string) => request(app).post(inbox + '/' + id + '/' + key).set(support.h).send({});
  expect((await action('read').expect(200)).body.text).toBe('Help with [email]');
  await action('handle').expect(200);
  await action('read').expect(404);
  await post(body).expect(200);
  expect((await db.opsWhatsAppMessage.findUniqueOrThrow({ where: { id } })).textEnc).toBe('');
  expect((await request(app).get(inbox).set(support.h)).body).toEqual([]);
  expect((await status()).body.lastInboundAt).toBe(observation.body.lastInboundAt);
  await request(app).put('/api/ops/switches/opsWhatsApp').set(owner.h).send({ open: false }).expect(200);
  await request(app).put('/api/ops/switches/opsWhatsApp').set(owner.h).send({ open: true }).expect(200);
  expect((await status()).body.lastInboundAt).toBeNull();
  await purgeCommunications(new Date(Date.now() + retention + 1));
  expect(await db.platformSetting.findUnique({ where: { key: 'ops.whatsapp.lastInbound' } })).toBeNull();
  expect(await db.opsWhatsAppMessage.count()).toBe(0);
}, 60000);

it('binds one reviewed reply to the original sender and never retries a lost acknowledgement', async () => {
  const owner = await staff('SUPER_ADMIN');
  const support = await staff('SUPPORT');
  const billing = await staff('BILLING');
  const secret = 'sample-signing-secret';
  vi.stubEnv('OPS_WHATSAPP_APP_SECRET', secret);
  vi.stubEnv('OPS_WHATSAPP_PHONE_ID', '10001');
  vi.stubEnv('OPS_WHATSAPP_VERIFY_TOKEN', 'sample-verify-token');
  vi.stubEnv('OPS_WHATSAPP_GRAPH_VERSION', 'v23.0');
  vi.stubEnv('OPS_WHATSAPP_ACCESS_TOKEN', '');
  const send = vi.fn().mockResolvedValueOnce(Response.json({ messages: [{ id: 'wamid.accepted' }] }))
    .mockRejectedValueOnce(new Error('network failure')).mockResolvedValueOnce(new Response('', { status: 400 }));
  vi.stubGlobal('fetch', send);
  const toggle = (open: boolean) => request(app).put('/api/ops/switches/opsWhatsAppReplies').set(owner.h).send({ open });
  await request(app).put('/api/ops/switches/opsWhatsApp').set(owner.h).send({ open: true }).expect(200);
  await toggle(true).expect(409);
  vi.stubEnv('OPS_WHATSAPP_ACCESS_TOKEN', 'fake-access-token-test');
  await toggle(true).expect(200);
  const inbox = base + '/whatsapp';
  const from = '919876543210';
  const receive = async (key: string, age = 0) => {
    const event = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages',
      value: { metadata: { phone_number_id: '10001' }, messages: [{ id: key, from, type: 'text',
        timestamp: String(Math.floor(Date.now() / 1000) - age), text: { body: 'Setup help' } }] } }] }] });
    await request(app).post(hook).type('json').set('x-hub-signature-256', 'sha256=' + createHmac('sha256', secret).update(event).digest('hex')).send(event).expect(200);
    return db.opsWhatsAppMessage.findFirstOrThrow({ where: { senderHint: '3210', handledAt: null, replyStatus: null } });
  };
  const body = { text: 'Which setup step?', confirmed: true };
  const post = (id: string, data: object = body) => request(app).post(inbox + '/' + id + '/reply').set(support.h).send(data);
  const row = await receive('wamid.first');
  expect(row.replyRouteEnc).toBeTruthy();
  expect(row.replyRouteEnc).not.toContain(from);
  const read = await request(app).post(inbox + '/' + row.id + '/read').set(support.h).send({}).expect(200);
  expect(read.text).not.toContain(from);
  expect(read.body.replyUntil).toBeTruthy();
  await request(app).post(inbox + '/' + row.id + '/reply').set(billing.h).send(body).expect(403);
  await request(app).post(inbox + '/' + row.id + '/reply').set(bearer(support)).send(body).expect(403);
  await post(row.id, { ...body, to: '9000000000' }).expect(400);
  await post(row.id, { ...body, confirmed: false }).expect(400);
  await toggle(false).expect(200);
  await post(row.id).expect(403);
  await toggle(true).expect(200);
  vi.stubEnv('OPS_WHATSAPP_PHONE_ID', '10002');
  await post(row.id).expect(409);
  vi.stubEnv('OPS_WHATSAPP_PHONE_ID', '10001');
  expect(send).not.toHaveBeenCalled();
  const results = await Promise.all([post(row.id), post(row.id)]);
  expect(results.map(r => r.status).sort()).toEqual([200, 409]);
  expect(results.find(r => r.status === 200)?.body.replyStatus).toBe('ACCEPTED');
  expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0][0]).toBe('https://graph.facebook.com/v23.0/10001/messages');
  expect(JSON.parse(send.mock.calls[0][1].body)).toMatchObject({ to: from, context: { message_id: 'wamid.first' }, text: { body: body.text } });
  expect((await db.opsWhatsAppMessage.findUniqueOrThrow({ where: { id: row.id } })).replyRouteEnc).toBeNull();
  const audit = await lastAudit(support.userId, 'WHATSAPP_REPLY_ACCEPTED');
  expect(audit?.detail).toEqual({ id: row.id });
  const lost = await receive('wamid.second');
  expect((await post(lost.id).expect(200)).body.replyStatus).toBe('UNCONFIRMED');
  await post(lost.id).expect(409);
  const rejected = await receive('wamid.third');
  expect((await post(rejected.id).expect(200)).body.replyStatus).toBe('REJECTED');
  const late = await receive('wamid.old', 86401);
  expect(late.replyRouteEnc).toBeNull();
  await post(late.id).expect(409);
  expect(send).toHaveBeenCalledTimes(3);
  vi.unstubAllGlobals();
}, 60000);

it('requires scoped consent before local transcription and stores nothing until attachment', async () => {
  const support = await staff('SUPPORT');
  const owner = await staff('SUPER_ADMIN');
  const c = await company('speech');
  const t = await db.supportTicket.create({ data: { accountId: c.accountId, orgId: c.orgId, openedByUserId: c.userId, subject: 'Speech' } });
  const path = base + '/tickets/' + t.id + '/calls';
  const post = (data: object) => request(app).post(path + '/transcribe').set(support.h).send(data);
  const sample = process.env.OPS_TEST_SPEECH;
  const audio = sample ? (await readFile(sample)).toString('base64') : Buffer.from('RIFF0000WAVE' + 'x'.repeat(100)).toString('base64');
  const input = { audio, consent: true, reference: 'Consent verified', transcriptionConsent: true };
  const toggle = (open: boolean) => request(app).put('/api/ops/switches/opsCalls').set(owner.h).send({ open }).expect(200);
  await toggle(false);
  await post(input).expect(403);
  await toggle(true);
  await post({ ...input, transcriptionConsent: false }).expect(400);
  await post({ ...input, ticketId: 'changed' }).expect(400);
  if (sample) {
    const preview = await post(input).expect(200);
    expect(preview.body.transcript).toMatch(/support call/i);
    expect((await lastAudit(support.userId, 'CALL_TRANSCRIPTION_CONSENT_ATTESTED'))?.detail).toEqual({ ticketId: t.id });
  }
  vi.stubEnv('OPS_WHISPER_PATH', '');
  await post(input).expect(409);
  expect((await request(app).get(path).set(support.h).expect(200)).body).toEqual([]);
}, 60000);
