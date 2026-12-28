import { platformPrisma, type PlatformDb } from '../../utils/platformPrisma.js';

// One linked demo per account. A requested callback and a trial follow-up
// are separate promises. Share only the dates and refusal, never the notes.
// Match the India calendar cycle used by renewalCandidates and extensions.
type Contact = { accountId: string; declined: boolean; next: string | null; demo: string | null };

export async function trialContacts(ids: (string | null)[], db: PlatformDb = platformPrisma) {
  const accounts = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  const checks = new Map<string, Omit<Contact, 'accountId'>>();
  if (!accounts.length) return checks;
  const rows = await db.$queryRaw<Contact[]>`
    SELECT s."accountId", f."refusedAt" IS NOT NULL AS declined,
      CASE WHEN f."refusedAt" IS NULL THEN to_char(f."nextAt" + interval '330 minutes', 'YYYY-MM-DD') END AS next,
      to_char(d."followUpAt" + interval '330 minutes', 'YYYY-MM-DD') AS demo
    FROM "Subscription" s
    LEFT JOIN "DemoRequest" d ON d."accountId" = s."accountId" AND d.status = 'ACCOUNT_CREATED'
    LEFT JOIN "RenewalFollowUp" f ON f."accountId" = s."accountId"
      AND f.cycle = 'trial:' || coalesce(to_char(s."trialEndsAt" + interval '330 minutes', 'YYYY-MM-DD'), 'undated')
    WHERE s."accountId" = ANY(${accounts}::text[]) AND s.status = 'trialing'`;
  for (const { accountId, ...check } of rows) checks.set(accountId, check);
  return checks;
}
