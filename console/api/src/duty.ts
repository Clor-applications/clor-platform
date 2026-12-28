import { z } from 'zod';
import { atLeast, type Member, type Duty } from './store.js';

const person = z.object({ id: z.string().min(1).max(100), revision: z.number().int().positive() }).strict();
const minute = 60_000;
export const dutyChange = (reason: z.ZodString, now: number) => z.discriminatedUnion('action', [
  z.object({
    action: z.literal('add'), reason, lead: person, backup: person.nullable(),
    start: z.number().int().min(now - 5 * minute).max(now + 90 * 86400000),
    end: z.number().int().gt(now),
  }).strict(),
  z.object({ action: z.literal('remove'), reason, id: z.uuid() }).strict(),
]).refine(c => c.action === 'remove' || (c.lead.id !== c.backup?.id && c.end - c.start >= 15 * minute
  && c.end - c.start <= 24 * 60 * minute && !(c.start % minute) && !(c.end % minute)));

// Password members may have an email as their name. Keep addresses and
// sign-in details out of the schedule. Never guess between identical labels.
export function dutyDirectory(members: Member[]) {
  const labels = new Map<string, number>();
  const candidates = members.filter(m => m.active && m.totpEnabledAt && atLeast(m.role, 'ENGINEER')).map(m => {
    const name = m.name.split('@')[0].trim();
    const key = name.toLowerCase();
    labels.set(key, (labels.get(key) ?? 0) + 1);
    return { name, id: m.id, revision: m.revision };
  });
  const people = candidates.filter(m => m.name && labels.get(m.name.toLowerCase()) === 1);
  const byId = new Map(people.map(m => [m.id, m]));
  const describe = (s: Duty) => ({
    start: s.start, end: s.end, lead: byId.get(s.lead)?.name ?? null,
    backup: s.backup && byId.get(s.backup)?.name || null, hasBackup: Boolean(s.backup),
  });
  return { people, describe, byId, ambiguous: candidates.length !== people.length };
}
