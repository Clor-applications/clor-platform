import { platformPrisma, type PlatformDb } from '../utils/platformPrisma.js';
import { outsideTenant } from '../utils/tenantScope.js';

type Issue = { id: string; sendCount: number };
export const invitationIssue = (row: Issue) => row.id + ':' + row.sendCount;

// A provider handoff is not proof that a person received the message.
export function invitationDelivery(row?: { status: string; nextAttemptAt: Date | null }): 'stopped' | 'waiting' | 'unknown' | 'sent' {
  if (!row) return 'unknown';
  if (row.status === 'SENT') return 'sent';
  if (row.status === 'QUEUED' || (row.status === 'FAILED' && row.nextAttemptAt)) return 'waiting';
  return 'stopped';
}

export async function withInvitationDelivery<T extends Issue>(accountId: string, rows: T[], db: PlatformDb = platformPrisma) {
  if (!rows.length) return [];
  const messages = await db.emailOutbox.findMany({
    where: { accountId, templateKey: 'account.invited', relatedType: 'AccountInvitation', relatedId: { in: rows.map(invitationIssue) } },
    select: { relatedId: true, status: true, nextAttemptAt: true },
  });
  const latest = new Map(messages.map(m => [m.relatedId, m]));
  return rows.map(row => ({ ...row, delivery: invitationDelivery(latest.get(invitationIssue(row))) }));
}

// Automatic and manual mail retries must never send a superseded invitation.
export async function beforeInvitation(mail: {
  accountId: string | null; templateKey: string; relatedId: string | null; relatedType: string | null;
  toEmail: string; createdAt: Date;
}) {
  if (mail.templateKey === 'company_start.invite' && mail.relatedType === 'CompanyStart') {
    const stopped = 'The client link changed or expired. Check Company setups.';
    const { accountId, relatedId } = mail;
    if (!accountId || !relatedId) return stopped;
    return outsideTenant('mail: check the firm and the current client link', async () => {
      const current = await platformPrisma.companyStart.findFirst({
        where: { accountId, id: relatedId.split(':')[0], source: 'setup', clientEmail: mail.toEmail,
          status: 'waiting', expiresAt: { gt: new Date() }, tokenHash: { not: null } },
        select: { id: true, sendCount: true, lastSentAt: true, createdByUserId: true, setupId: true },
      });
      if (!current) return stopped;
      const { unavailableClientStarts } = await import('./companySetup/clientEligibility.js');
      if ((await unavailableClientStarts(accountId, [current])).size) return stopped;
      // Old mail contained only the start ID. Only the first issue is unambiguous.
      if (relatedId === current.id && current.sendCount === 1 && current.lastSentAt && current.lastSentAt <= mail.createdAt) return null;
      return relatedId === invitationIssue(current) ? null : stopped;
    });
  }
  if (mail.templateKey !== 'account.invited' || mail.relatedType !== 'AccountInvitation') return null;
  const stopped = 'The invitation was replaced, withdrawn, used or expired. Check Invitations.';
  const { accountId } = mail;
  if (!accountId) return stopped;
  return outsideTenant('mail: check current invitation for this account', async () => {
    const current = await platformPrisma.accountInvitation.findFirst({
      where: { accountId, email: mail.toEmail, status: 'PENDING', expiresAt: { gt: new Date() } },
      select: { id: true, sendCount: true, lastSentAt: true }, orderBy: { createdAt: 'desc' },
    });
    if (!current) return stopped;
    // Older messages lack an issue reference. A newer link invalidates them.
    if (mail.relatedId ? invitationIssue(current) !== mail.relatedId : current.lastSentAt > mail.createdAt) return stopped;
    return null;
  });
}
