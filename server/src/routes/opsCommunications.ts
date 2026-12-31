import type { Prisma } from '../generated/platform/index.js';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { requireOperator, requireOperatorRole } from '../middleware/operator.js';
import { requireOperatorStepUp } from '../services/stepUp.js';
import { platformPrisma as db } from '../utils/platformPrisma.js';
import { outsideTenant } from '../utils/tenantScope.js';
import { encryptSecret, decryptSecret } from '../services/mailer.js';
import { switchState } from '../services/platformSwitches.js';
import { DraftError } from '../services/aiWorkspace/support.js';
import { repliesEnabled, replyRoute, replyConfig, replyInput, sendReply } from '../services/aiWorkspace/whatsappReply.js';
import { previewTranscript, transcriptInput, transcriptionConfigured } from '../services/aiWorkspace/transcribe.js';
import { whatsappConfig, accessCall, attachCall, listCalls, maskContacts, onTicket, recording, requireChannel, retention } from '../services/aiWorkspace/communications.js';

export function whatsappChallenge(req: Request, res: Response) {
  const options = whatsappConfig();
  const challenge = req.query['hub.challenge'];
  res.set('Cache-Control', 'no-store');
  if (!options || req.query['hub.mode'] !== 'subscribe' || req.query['hub.verify_token'] !== options.token ||
    typeof challenge !== 'string' || !/^\d{1,64}$/.test(challenge)) return res.sendStatus(403);
  res.type('text/plain').send(challenge);
}

const envelope = z.object({
  object: z.literal('whatsapp_business_account'),
  entry: z.array(z.object({ changes: z.array(z.object({ field: z.string(), value: z.unknown() })) })),
});
const batch = z.object({
  metadata: z.object({ phone_number_id: z.string() }),
  messages: z.array(z.unknown()).optional(),
});
const message = z.object({
  id: z.string().min(1).max(512), type: z.literal('text'), from: z.string().regex(/^\d{6,15}$/),
  timestamp: z.string().regex(/^\d{10}$/), text: z.object({ body: z.string().trim().min(1).max(4096) }),
});

// Evidence of a signed text accepted on this configuration, not a link
// between a WhatsApp sender and a customer. No text or phone digits stored.
const receipt = 'ops.whatsapp.lastInbound';
function binding(options: NonNullable<ReturnType<typeof whatsappConfig>>, revision: Date | null) {
  return createHmac('sha256', options.secret).update('ops-inbox:' + options.phone + ':' + revision?.toISOString()).digest('hex');
}

export async function whatsappWebhook(req: Request, res: Response) {
  const options = whatsappConfig();
  const signature = req.get('x-hub-signature-256') || '';
  if (!options || !Buffer.isBuffer(req.body) || !/^sha256=[a-f0-9]{64}$/i.test(signature)) return res.sendStatus(403);
  const expected = createHmac('sha256', options.secret).update(req.body).digest();
  if (!timingSafeEqual(expected, Buffer.from(signature.slice(7), 'hex'))) return res.sendStatus(403);
  let raw: unknown;
  try { raw = JSON.parse(req.body.toString('utf8')); } catch { return res.sendStatus(400); }
  const payload = envelope.safeParse(raw);
  if (!payload.success) return res.sendStatus(400);
  const channel = await switchState('opsWhatsApp');
  if (!channel.open) return res.sendStatus(503);
  const allowReply = await repliesEnabled();
  const rows: Prisma.OpsWhatsAppMessageCreateManyInput[] = [];
  for (const entry of payload.data.entry) for (const change of entry.changes) {
    if (change.field !== 'messages') continue;
    const group = batch.safeParse(change.value);
    if (!group.success || group.data.metadata.phone_number_id !== options.phone) continue;
    for (const item of group.data.messages || []) {
      const parsed = message.safeParse(item);
      if (!parsed.success) continue;
      const m = parsed.data;
      const receivedAt = new Date(Number(m.timestamp) * 1000);
      const expiresAt = new Date(+receivedAt + retention);
      if (+expiresAt <= Date.now() || +receivedAt > Date.now() + 300000) continue;
      const providerKey = createHash('sha256').update(options.phone + ':' + m.id).digest('hex');
      rows.push({ providerKey, receivedAt, ...(allowReply && replyRoute(options.phone, m, receivedAt)), expiresAt, senderHint: m.from.slice(-4),
        textEnc: encryptSecret(JSON.stringify({ providerKey, body: maskContacts(m.text.body) })) });
    }
  }
  if (rows.length) await outsideTenant('ops: receive verified CLOR WhatsApp texts', () =>
    db.$transaction(async tx => {
      const inserted = await tx.opsWhatsAppMessage.createMany({ data: rows, skipDuplicates: true });
      if (!inserted.count) return;
      const value = binding(options, channel.updatedAt);
      await tx.platformSetting.upsert({ where: { key: receipt }, create: { key: receipt, value }, update: { value } });
    }));
  res.sendStatus(200);
}

export const opsCommunicationsRouter = Router();
opsCommunicationsRouter.use('/ops/communications', requireAuth, requireOperator, requireOperatorRole('SUPPORT'));

function handle(load: (req: Request, operator: string) => Promise<unknown>) {
  return async (req: Request, res: Response) => {
    res.set('Cache-Control', 'private, no-store');
    try { res.json(await load(req, req.auth!.userId)); }
    catch (e) {
      if (e instanceof DraftError) return res.status(e.status).json({ error: e.message });
      throw e;
    }
  };
}

opsCommunicationsRouter.get('/ops/communications/status', handle(async () => {
  const options = whatsappConfig();
  const [channel, replies, calls] = await Promise.all([
    switchState('opsWhatsApp'), switchState('opsWhatsAppReplies'), switchState('opsCalls'),
  ]);
  const last = channel.open && options ? await outsideTenant('ops: check recent WhatsApp intake', () =>
    db.platformSetting.findUnique({ where: { key: receipt }, select: { updatedAt: true, value: true } })) : null;
  const lastInboundAt = last && options && last.value === binding(options, channel.updatedAt) &&
    +last.updatedAt > Date.now() - retention ? last.updatedAt : null;
  return { repliesConfigured: Boolean(replyConfig()), replies: replies.open, transcription: transcriptionConfigured(),
    configured: Boolean(options), calls: calls.open, whatsapp: channel.open, lastInboundAt };
}));

opsCommunicationsRouter.get('/ops/communications/tickets/:ticketId/calls', handle(async req =>
  onTicket(String(req.params.ticketId), listCalls)));
opsCommunicationsRouter.post('/ops/communications/tickets/:ticketId/calls', requireOperatorStepUp, handle(async (req, operator) => {
  const input = recording.safeParse(req.body);
  if (!input.success) throw new DraftError(400, 'Provide a valid audio file, recording date and consent reference.');
  return onTicket(String(req.params.ticketId), scope => attachCall(scope, operator, input.data));
}));
opsCommunicationsRouter.post('/ops/communications/tickets/:ticketId/calls/transcribe', requireOperatorStepUp, handle(async (req, operator) => {
  const input = transcriptInput.safeParse(req.body);
  if (!input.success) throw new DraftError(400, 'Check the audio, consent reference and transcription permission.');
  return onTicket(String(req.params.ticketId), scope => previewTranscript(scope, operator, input.data));
}));
opsCommunicationsRouter.post('/ops/communications/tickets/:ticketId/calls/:id/replay', requireOperatorStepUp, handle(async (req, operator) =>
  onTicket(String(req.params.ticketId), scope => accessCall(scope, operator, String(req.params.id), false))));
opsCommunicationsRouter.delete('/ops/communications/tickets/:ticketId/calls/:id', requireOperatorStepUp, handle(async (req, operator) =>
  onTicket(String(req.params.ticketId), scope => accessCall(scope, operator, String(req.params.id), true))));

opsCommunicationsRouter.get('/ops/communications/whatsapp', handle(async () => {
  await requireChannel('opsWhatsApp');
  return outsideTenant('ops: list CLOR WhatsApp inbox metadata', () => db.opsWhatsAppMessage.findMany({
    where: { expiresAt: { gt: new Date() }, handledAt: null }, orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }], take: 30,
    select: { id: true, senderHint: true, receivedAt: true },
  }));
}));
opsCommunicationsRouter.post('/ops/communications/whatsapp/:id/:action', requireOperatorStepUp, handle(async (req, operator) => {
  await requireChannel('opsWhatsApp');
  const id = String(req.params.id);
  const action = String(req.params.action);
  if (action === 'reply') {
    const input = replyInput.safeParse(req.body);
    if (!input.success) throw new DraftError(400, 'Review and confirm the text of the reply.');
    return sendReply(id, operator, input.data.text);
  }
  const allowReply = action === 'read' && await repliesEnabled();
  if (!['read', 'handle'].includes(action)) throw new DraftError(400, 'Unknown inbox action.');
  return outsideTenant('ops: audit access to a CLOR WhatsApp text', () => db.$transaction(async tx => {
    const where = { id, handledAt: null, expiresAt: { gt: new Date() } };
    const row = await tx.opsWhatsAppMessage.findFirst({ where, select: { providerKey: true, textEnc: true, replyStatus: true, replyUntil: true } });
    if (!row) throw new DraftError(404, 'Message unavailable.');
    const data = JSON.parse(decryptSecret(row.textEnc) || 'null');
    if (!data || data.providerKey !== row.providerKey) throw new DraftError(409, 'Cannot read this message.');
    if (action === 'handle') {
      const result = await tx.opsWhatsAppMessage.updateMany({ where, data: { handledAt: new Date(), handledBy: operator, textEnc: '', replyRouteEnc: null, replyUntil: null } });
      if (!result.count) throw new DraftError(409, 'Already handled.');
    }
    await tx.operatorAuditEvent.create({ data: { operatorUserId: operator, action: action === 'read' ? 'WHATSAPP_READ' : 'WHATSAPP_HANDLED', detail: { id } } });
    return action === 'read' ? { text: data.body, replyStatus: row.replyStatus,
      replyUntil: allowReply && row.replyUntil && +row.replyUntil > Date.now() ? row.replyUntil : null } : { handled: true };
  }));
}));
