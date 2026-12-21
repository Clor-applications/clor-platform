import type { Request } from 'express';
import { z } from 'zod';
import { recordAccountEvent } from './accountMembership.js';

// Rows stay in the operator's tab. Log only the scope and count. Each file
// requires a new permission check. No server-side file or share link exists.
export const importReview = z.object({
  orgId: z.string().min(1),
  purpose: z.enum(['preview', 'corrections', 'results']),
  count: z.number().int().min(1).max(500),
});
export async function authoriseImportReview(req: Request, kind: 'branches' | 'invitations', review: z.infer<typeof importReview>) {
  const { accountId, orgId } = req.tenant!;
  const actorUserId = req.auth!.userId;
  const expiresAt = new Date(Date.now() + 60_000).toISOString();
  if (review.purpose !== 'preview') {
    await recordAccountEvent({
      accountId, actorUserId, action: 'IMPORT_DOWNLOAD_REQUESTED', targetType: 'Org', targetId: orgId,
      message: `Requested ${kind} import ${review.purpose} for ${review.count} rows`,
      metadata: { kind, count: review.count, purpose: review.purpose, expiresAt },
    });
  }
  return { actorUserId, orgId, expiresAt };
}

export async function directoryDownload(req: Request, scope: 'branches' | 'company members' | 'account members') {
  const { accountId, orgId } = req.tenant!;
  const expiresAt = new Date(Date.now() + 60_000).toISOString();
  await recordAccountEvent({
    accountId, actorUserId: req.auth!.userId, action: 'DIRECTORY_DOWNLOAD_REQUESTED',
    targetType: 'Org', targetId: orgId, message: `Requested a filtered list of ${scope}`, metadata: { scope, expiresAt },
  });
  return { orgId, expiresAt };
}
