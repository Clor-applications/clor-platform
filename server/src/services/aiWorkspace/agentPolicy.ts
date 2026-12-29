import { z } from 'zod';
import type { PlatformDb } from '../../utils/platformPrisma.js';

export const grantsKey = 'ops.ai.assignments';
export const grants = z.object({ onboarding: z.boolean(), trial: z.boolean(), renewal: z.boolean() }).strict();

// Take this lock before reading grants so owner edits and pauses serialize
// with any command that depends on the current delegation.
export async function lockAssistants(tx: PlatformDb) {
  const [active] = await tx.$queryRaw<{ updatedAt: Date }[]>`
    SELECT "updatedAt" FROM "PlatformSetting" WHERE key='switch.opsCopilots'
    AND "value"->'open'='true'::jsonb FOR UPDATE`;
  return active;
}
