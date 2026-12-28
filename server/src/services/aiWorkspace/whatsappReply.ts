import { createHash } from 'node:crypto';
import { z } from 'zod';
import { platformPrisma as db } from '../../utils/platformPrisma.js';
import { outsideTenant } from '../../utils/tenantScope.js';
import { encryptSecret, decryptSecret } from '../mailer.js';
import { switchState } from '../platformSwitches.js';
import { DraftError } from './support.js';
import { requireChannel, whatsappConfig } from './communications.js';

export function replyConfig() {
  const config = whatsappConfig();
  const token = process.env.OPS_WHATSAPP_ACCESS_TOKEN?.trim();
  const version = process.env.OPS_WHATSAPP_GRAPH_VERSION?.trim();
  return config && token && token.length >= 16 && token !== config.secret && token !== config.token &&
    version && /^v\d{1,3}\.\d{1,2}$/.test(version) ? { token, version, phone: config.phone } : null;
}

export async function repliesEnabled() {
  return Boolean(replyConfig() && (await switchState('opsWhatsAppReplies')).open);
}

export function replyRoute(phone: string, message: { id: string; from: string }, receivedAt: Date) {
  const replyUntil = new Date(receivedAt.getTime() + 86400000);
  if (+replyUntil <= Date.now() || +receivedAt > Date.now()) return {};
  return { replyUntil, replyRouteEnc: encryptSecret(JSON.stringify({ phone, messageId: message.id, recipient: message.from })) };
}

export const replyInput = z.object({
  text: z.string().trim().min(1).max(1000), confirmed: z.literal(true),
}).strict();

export async function sendReply(id: string, operator: string, text: string) {
  await requireChannel('opsWhatsApp');
  await requireChannel('opsWhatsAppReplies');
  const config = replyConfig();
  if (!config) throw new DraftError(409, 'WhatsApp replies are unavailable.');
  return outsideTenant('ops: send one reviewed reply to the original sender', async () => {
    // Claim the only attempt before contacting Meta. Never retry an ambiguous result.
    const route = await db.$transaction(async tx => {
      const where = { id, handledAt: null, replyStatus: null, replyUntil: { gt: new Date() }, expiresAt: { gt: new Date() } };
      const row = await tx.opsWhatsAppMessage.findFirst({ where, select: { providerKey: true, replyRouteEnc: true, replyUntil: true } });
      const unavailable = () => new DraftError(409, 'Reply unavailable. Refresh the inbox and check the message status.');
      if (!row?.replyRouteEnc || !row.replyUntil) throw unavailable();
      const dest = JSON.parse(decryptSecret(row.replyRouteEnc) || 'null');
      if (!dest || dest.phone !== config.phone || !/^\d{6,15}$/.test(dest.recipient) ||
          createHash('sha256').update(config.phone + ':' + dest.messageId).digest('hex') !== row.providerKey) throw unavailable();
      const claim = await tx.opsWhatsAppMessage.updateMany({ where: { ...where, replyUntil: { gt: new Date() } },
        data: { replyRouteEnc: null, replyUntil: null, replyStatus: 'UNCONFIRMED' } });
      if (!claim.count) throw unavailable();
      await tx.operatorAuditEvent.create({ data: { operatorUserId: operator, action: 'WHATSAPP_REPLY_CONFIRMED', detail: { id } } });
      return { recipient: dest.recipient as string, messageId: dest.messageId as string, until: row.replyUntil };
    });

    let status = 'UNCONFIRMED';
    if (!(await repliesEnabled()) || !(await switchState('opsWhatsApp')).open || +route.until <= Date.now()) {
      status = 'CANCELLED';
    } else {
      try {
        const response = await fetch('https://graph.facebook.com/' + config.version + '/' + config.phone + '/messages', {
          method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
          headers: { Authorization: 'Bearer ' + config.token, 'Content-Type': 'application/json' },
          body: JSON.stringify({ messaging_product: 'whatsapp', to: route.recipient,
            context: { message_id: route.messageId }, type: 'text', text: { preview_url: false, body: text } }),
        });
        if (response.ok) {
          const result = z.object({ messages: z.array(z.object({ id: z.string().startsWith('wamid.') })).min(1) }).safeParse(await response.json());
          if (result.success) status = 'ACCEPTED';
        } else if (response.status >= 400 && response.status < 500) status = 'REJECTED';
      } catch {
        // An interrupted request may have reached the provider. Keep the claim consumed.
      }
    }
    await db.$transaction([
      db.opsWhatsAppMessage.update({ where: { id }, data: { replyStatus: status } }),
      db.operatorAuditEvent.create({ data: { operatorUserId: operator, action: 'WHATSAPP_REPLY_' + status, detail: { id } } }),
    ]);
    return { replyStatus: status };
  });
}
