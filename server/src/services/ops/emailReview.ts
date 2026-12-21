import { createHash } from 'node:crypto';
import { platformPrisma } from '../../utils/platformPrisma.js';

export const REVIEW_MS = 5 * 60_000;

// Count and sample must describe the same moment. Only the version and count
// leave the service. The version is a concurrency check, never authorisation.
export async function failedEmailReview(accountId: string, now: number, checkedAt = now) {
  const where = { accountId, status: 'FAILED', createdAt: { gt: new Date(now - 7 * 86_400_000) } };
  const [count, rows] = await platformPrisma.$transaction([
    platformPrisma.emailOutbox.count({ where }),
    platformPrisma.emailOutbox.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      take: 50,
      select: { id: true, accountId: true, orgId: true, updatedAt: true, attempts: true },
    }),
  ], { isolationLevel: 'RepeatableRead' });
  const version = createHash('sha256').update(JSON.stringify([accountId, checkedAt, count, rows])).digest('hex');
  return { count, rows, review: { checkedAt, version } };
}
