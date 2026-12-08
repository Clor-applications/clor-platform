import { platformPrisma } from '../utils/platformPrisma.js';
import { peoplePrisma } from '../utils/peoplePrisma.js';
import { outsideTenant, runInTenant } from '../utils/tenantScope.js';
import { usersWithPermission } from './notifications.js';
import { EngagementError, firmName, link, listForFirm, tell } from './engagements.js';

/**
 * The firm board (docs/plans/2026-12-08-1640-feat-firm-board-plan.md): what a
 * CA firm has to do today across every client, from its engagements and the
 * statutory tasks of clients whose engagement covers People or Payroll.
 */

const DAY = 86_400_000;
const ENDING_DAYS = 14;
const TASK_DAYS = 7;
const CLIENT_DECIDES = 'SETTINGS::Users::EDIT';
const FIRM_ADMIN = 'SETTINGS::Users::VIEW';

type Doc = { name: string; uploaded: boolean };
export type Engagement = {
  id: string; orgId: string; status: string; apps: string[] | null; endsAt: Date | string | null; endedAt?: Date | string | null;
  client: { name: string | null }; people: { id: string; name: string | null }[]; documents: Doc[]; pendingChanges: unknown[];
};
export type Task = { orgId: string; code: string; title: string; period: string; dueDate: string };
export type Need = {
  key: string;
  kind: 'task-overdue' | 'task-due' | 'documents' | 'decision' | 'ending' | 'waiting';
  engagementId: string;
  client: string | null;
  title: string;
  due: string | null;
  rank: number;
};

const covers = (e: { apps: string[] | null }) => !e.apps || e.apps.includes('people') || e.apps.includes('payroll');
const dayOf = (d: string) => Date.parse(`${d.slice(0, 10)}T00:00:00+05:30`);
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

/** Most urgent first: overdue filings, then missing documents, waiting decisions, filings due soon, endings, requests. */
export function boardNeeds(engagements: Engagement[], tasks: Task[], now: number): Need[] {
  const out: Need[] = [];
  const byOrg = new Map(engagements.filter((e) => e.status === 'ACTIVE').map((e) => [e.orgId, e]));
  for (const t of tasks) {
    const e = byOrg.get(t.orgId);
    if (!e || !covers(e)) continue;
    const at = dayOf(t.dueDate);
    const overdue = at + DAY <= now; // the whole due day (IST) has passed
    if (!overdue && at - now > TASK_DAYS * DAY) continue;
    out.push({ key: `task-${t.orgId}-${t.code}-${t.period}`, kind: overdue ? 'task-overdue' : 'task-due', engagementId: e.id, client: e.client.name, title: t.title, due: t.dueDate, rank: overdue ? 0 : 3 });
  }
  for (const e of engagements) {
    if (e.status === 'ACTIVE') {
      const missing = e.documents.filter((d) => !d.uploaded);
      if (missing.length) out.push({ key: `docs-${e.id}`, kind: 'documents', engagementId: e.id, client: e.client.name, title: `${plural(missing.length, 'document')} not shared yet: ${missing.slice(0, 3).map((d) => d.name).join(', ')}`, due: null, rank: 1 });
      if (e.pendingChanges.length) out.push({ key: `change-${e.id}`, kind: 'decision', engagementId: e.id, client: e.client.name, title: 'A change waits on the client', due: null, rank: 2 });
      if (e.endsAt && Date.parse(String(e.endsAt)) - now <= ENDING_DAYS * DAY) out.push({ key: `ending-${e.id}`, kind: 'ending', engagementId: e.id, client: e.client.name, title: 'Engagement ends soon. Ask to renew if the work goes on.', due: new Date(e.endsAt as any).toISOString().slice(0, 10), rank: 4 });
    }
    if (e.status === 'REQUESTED') out.push({ key: `waiting-${e.id}`, kind: 'waiting', engagementId: e.id, client: e.client.name, title: 'Request waits on the client', due: null, rank: 5 });
  }
  return out.sort((a, b) => a.rank - b.rank || String(a.due || '9').localeCompare(String(b.due || '9')) || String(a.client).localeCompare(String(b.client)));
}

async function isFirmAdmin(firm: { accountId: string; orgId: string; userId: string }) {
  return (await usersWithPermission(firm.accountId, firm.orgId, FIRM_ADMIN)).includes(firm.userId);
}

/** Open statutory tasks of the given clients, read across companies; only the fields the board shows. */
async function openTasks(orgIds: string[]): Promise<Task[]> {
  if (!orgIds.length) return [];
  return outsideTenant('firm board: statutory tasks of clients the firm works for', () =>
    peoplePrisma.complianceTask.findMany({ where: { orgId: { in: orgIds }, status: 'OPEN' }, select: { orgId: true, code: true, title: true, period: true, dueDate: true }, orderBy: { dueDate: 'asc' } })
  );
}

export async function firmBoard(firm: { accountId: string; orgId: string; userId: string }, now = Date.now()) {
  let rows = (await listForFirm(firm.accountId)) as Engagement[];
  if (!(await isFirmAdmin(firm))) rows = rows.filter((e) => e.people.some((p) => p.id === firm.userId));
  const recent = rows.filter((e) => e.status === 'ACTIVE' || e.status === 'REQUESTED' || (e.endedAt && now - Date.parse(String(e.endedAt)) < 30 * DAY));
  const tasks = await openTasks(recent.filter((e) => e.status === 'ACTIVE' && covers(e)).map((e) => e.orgId));
  const needs = boardNeeds(recent, tasks, now);
  const nextDue = new Map<string, string>();
  for (const t of tasks) if (!nextDue.has(t.orgId)) nextDue.set(t.orgId, t.dueDate);
  const clients = recent.map((e) => ({
    engagementId: e.id,
    orgId: e.status === 'ACTIVE' ? e.orgId : null,
    client: e.client.name,
    status: e.status,
    people: e.people,
    apps: e.apps,
    documents: { shared: e.documents.filter((d) => d.uploaded).length, total: e.documents.length },
    nextDue: e.status === 'ACTIVE' ? nextDue.get(e.orgId) ?? null : null,
    endsAt: e.endsAt,
    needs: needs.filter((n) => n.engagementId === e.id).length,
  }));
  clients.sort((a, b) => b.needs - a.needs || String(a.nextDue || '9').localeCompare(String(b.nextDue || '9')) || String(a.client).localeCompare(String(b.client)));
  return { needs, clients };
}

/** The firm nudges the client about documents still missing; at most once a day per engagement. */
export async function remindClient(firm: { accountId: string; userId: string }, id: string, now = new Date()) {
  const e = await outsideTenant('firm board: the engagement to remind about', () => platformPrisma.engagement.findFirst({ where: { id, firmAccountId: firm.accountId }, include: { documents: { select: { name: true, fileId: true } }, members: true } }));
  if (!e) throw new EngagementError(404, 'Engagement not found.');
  if (e.status !== 'ACTIVE') throw new EngagementError(409, 'Only a running engagement can send a reminder.');
  const missing = e.documents.filter((d) => !d.fileId).map((d) => d.name);
  if (!missing.length) throw new EngagementError(409, 'Every requested document is shared.');
  if (e.remindedAt && now.getTime() - e.remindedAt.getTime() < DAY) throw new EngagementError(429, 'The client was reminded in the last day. Try again tomorrow.', 'REMINDED');
  await outsideTenant('firm board: note the reminder', () => platformPrisma.engagement.update({ where: { id }, data: { remindedAt: now } }));
  const name = await firmName(e.firmAccountId);
  const deciders = await runInTenant(e.orgId, () => usersWithPermission(e.accountId, e.orgId, CLIENT_DECIDES));
  await runInTenant(e.orgId, () => tell(e.accountId, e.orgId, deciders, { kind: 'engagement.document', title: `${name} is waiting for ${plural(missing.length, 'document')}`, body: `Still needed: ${missing.join(', ')}. Share them from Outside access.`, link: link(e.id) }));
  return { ok: true, remindedAt: now };
}
