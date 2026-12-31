import { createHash } from 'node:crypto';
import { z } from 'zod';
import { platformPrisma as db } from '../../utils/platformPrisma.js';
import { outsideTenant, runInTenant } from '../../utils/tenantScope.js';
import { decryptSecret, encryptSecret } from '../mailer.js';
import { switchState } from '../platformSwitches.js';
import { registerJob } from '../jobRegistry.js';
import { exclusive, leaseFor } from '../jobLease.js';
import { DraftError } from './support.js';

export function whatsappConfig() {
  const secret = process.env.OPS_WHATSAPP_APP_SECRET?.trim();
  const token = process.env.OPS_WHATSAPP_VERIFY_TOKEN?.trim();
  const phone = process.env.OPS_WHATSAPP_PHONE_ID?.trim();
  return secret && secret.length >= 16 && token && token.length >= 16 && secret !== token && phone && /^\d+$/.test(phone)
    ? { secret, token, phone } : null;
}

export const retention = 30 * 86400000;
export async function requireChannel(name: 'opsCalls' | 'opsWhatsApp' | 'opsWhatsAppReplies') {
  const state = await switchState(name);
  if (!state.open) throw new DraftError(403, state.message);
}

export function maskContacts(text: string) {
  return text.replace(/[^\s@]+@[^\s@]+/g, '[email]').replace(/\+?\d(?:[ .()-]*\d){5,}/g, '[number]');
}

export const recording = z.object({
  consent: z.literal(true), reference: z.string().trim().min(3).max(120),
  recordedAt: z.string().datetime(), audio: z.string().min(32).max(5592408).regex(/^[a-zA-Z0-9+/]+={0,2}$/),
  transcript: z.string().trim().max(12000).optional(),
}).strict();

function audioType(bytes: Buffer) {
  const header = bytes.subarray(0, 12).toString('latin1');
  if (header.startsWith('RIFF') && header.endsWith('WAVE')) return 'audio/wav';
  if (header.startsWith('ID3') || (bytes[0] === 255 && (bytes[1] & 0xe0) === 0xe0)) return 'audio/mpeg';
  if (header.startsWith('OggS')) return 'audio/ogg';
  throw new DraftError(400, 'Use a WAV, MP3 or Ogg audio recording.');
}

export type Ticket = { ticketId: string; orgId: string; accountId: string };
export async function onTicket<T>(ticketId: string, work: (scope: Ticket) => Promise<T>) {
  const t = await outsideTenant('ops: resolve the support ticket for replay', () => db.supportTicket.findUnique({
    where: { id: ticketId }, select: { orgId: true, accountId: true },
  }));
  if (!t?.orgId) throw new DraftError(404, 'A company ticket is required.');
  return runInTenant(t.orgId, () => work({ ticketId, accountId: t.accountId, orgId: t.orgId! }));
}

const visible = { id: true, recordedAt: true, expiresAt: true, attestedAt: true };
export async function listCalls(scope: Ticket) {
  // Metadata stays available for deletion after consent withdrawal, even while paused.
  return db.opsCallReplay.findMany({ where: { ...scope, expiresAt: { gt: new Date() } },
    select: visible, orderBy: { recordedAt: 'desc' } });
}

export function decodeRecording(audio: string) {
  const bytes = Buffer.from(audio, 'base64');
  if (bytes.length > 4 * 1024 * 1024 || bytes.toString('base64') !== audio) throw new DraftError(400, 'Check the recording. Maximum size is 4 MB.');
  return { bytes, mime: audioType(bytes) };
}

export async function attachCall(scope: Ticket, operator: string, input: z.infer<typeof recording>) {
  await requireChannel('opsCalls');
  const recordedAt = new Date(input.recordedAt);
  const expiresAt = new Date(+recordedAt + retention);
  if (+recordedAt > Date.now() || +expiresAt <= Date.now()) throw new DraftError(400, 'Choose a recording from the last 30 days.');
  const { bytes, mime } = decodeRecording(input.audio);
  const fingerprint = createHash('sha256').update(scope.ticketId).update(bytes).digest('hex');
  const contentEnc = encryptSecret(JSON.stringify({ ...scope, fingerprint, mime, audio: input.audio,
    reference: input.reference, transcript: maskContacts(input.transcript || '') }));
  return db.$transaction(async tx => {
    const result = await tx.opsCallReplay.createMany({ skipDuplicates: true, data: [{
      ...scope, uploadedBy: operator, recordedAt, expiresAt, contentEnc, fingerprint,
    }] });
    if (!result.count) throw new DraftError(409, 'This recording is already on the ticket.');
    await tx.operatorAuditEvent.create({ data: { operatorUserId: operator, action: 'CALL_CONSENT_ATTESTED',
      targetAccountId: scope.accountId, detail: { ticketId: scope.ticketId, recordedAt: input.recordedAt } } });
    return { saved: true };
  });
}

export async function accessCall(scope: Ticket, operator: string, id: string, remove: boolean) {
  // Consent withdrawal must still work when replay is paused.
  if (!remove) await requireChannel('opsCalls');
  return db.$transaction(async tx => {
    const where = { id, ...scope };
    const missing = () => new DraftError(404, 'Recording unavailable.');
    if (remove) {
      if (!(await tx.opsCallReplay.deleteMany({ where })).count) throw missing();
    }
    const audit = () => tx.operatorAuditEvent.create({ data: { operatorUserId: operator,
      action: remove ? 'CALL_RECORDING_REMOVED' : 'CALL_REPLAY_ACCESSED',
      targetAccountId: scope.accountId, detail: { ticketId: scope.ticketId, recordingId: id } } });
    if (remove) { await audit(); return { removed: true }; }
    const row = await tx.opsCallReplay.findFirst({ where: { ...where, expiresAt: { gt: new Date() } },
      select: { contentEnc: true, fingerprint: true } });
    if (!row) throw missing();
    const data = JSON.parse(decryptSecret(row.contentEnc) || 'null');
    if (!data || data.fingerprint !== row.fingerprint || data.ticketId !== scope.ticketId ||
        data.orgId !== scope.orgId || data.accountId !== scope.accountId) throw missing();
    await audit();
    return { audio: data.audio, mime: data.mime, transcript: data.transcript, reference: data.reference };
  });
}

export function purgeCommunications(now = new Date()) {
  return outsideTenant('ops: expire support recordings and inbound messages', () => db.$transaction([
    db.opsCallReplay.deleteMany({ where: { expiresAt: { lte: now } } }),
    db.opsWhatsAppMessage.updateMany({ where: { replyUntil: { lte: now } }, data: { replyRouteEnc: null, replyUntil: null } }),
    db.opsWhatsAppMessage.deleteMany({ where: { expiresAt: { lte: now } } }),
    db.platformSetting.deleteMany({ where: { key: 'ops.whatsapp.lastInbound', updatedAt: { lte: new Date(+now - retention) } } }),
  ]));
}

export function startCommunicationExpiry() {
  if (process.env.NODE_ENV === 'test' || process.env.VITEST) return;
  const interval = 3600000;
  const tick = () => exclusive('ops.communications.expiry', leaseFor(interval), () => purgeCommunications(), { idempotent: true })
    .catch(() => console.error('[ops.communications] Retention cleanup failed.'));
  registerJob('ops.communications.expiry', tick, interval);
  setInterval(tick, interval).unref();
}
