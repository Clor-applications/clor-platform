import { createHash } from 'node:crypto';
import type { Request } from 'express';

import { peoplePrisma } from '../../utils/peoplePrisma.js';
import { platformPrisma } from '../../utils/platformPrisma.js';
import { isFeatureEnabled } from '../features.js';
import { isAppEntitled } from '../subscriptions.js';
import { collectionWarning, connectionProblem, connectorQueue, needsReview, queueFields, readerFields, readerStatuses, type ReaderStatus } from '../attendance/syncStatus.js';
import { fileImportStatus } from '../attendance/drivers.js';
import { countWords as plural } from '../../utils/istDate.js';

/**
 * Workspace Integrations (Workspace plan 11 Nov 2026, P2): everything that
 * connects this company to something outside CLOR, on one page, with whether
 * it is working and where it is managed.
 *
 * Read only, and only from rows that exist: a company with no readers has no
 * readers line, never a "0 readers, all fine". Each line points at the screen
 * that owns it (People or Attendance for readers, connectors and webhooks;
 * Workspace for single sign-on, provisioning and keys); nothing is changed
 * here. Health is judged the way the jobs already judge it: open reader
 * alerts (services/attendance/readerHealth.ts), failed webhook deliveries,
 * the outbox's failures, a key's own expiry.
 */
export type IntegrationStatus = 'ok' | 'attention' | 'off' | 'import';
// The preview and ticket share this allowlist. Never copy driver output, identifiers,
// employee records, addresses or arbitrary alert text into a diagnostic report.
function readerHelp(req: Request, deviceId: string, company: string, branch: string, name: string, note: string | null,
  contact: Date | null, reader: ReaderStatus) {
  const { accountId, orgId, branchId } = req.tenant!;
  const b = reader.batch;
  const report = {
    company, branch, name, note, contact: iso(contact), fetched: iso(reader.fetchedAt), added: iso(reader.lastAddedAt),
    batch: b ? { at: b.at.toISOString(), replayed: b.replayed, received: b.received, accepted: b.accepted, duplicates: b.duplicates, rejected: b.rejected,
      sourceCount: b.sourceCount, setAside: b.setAside } : null,
    previous: reader.previousRejection ? { at: reader.previousRejection.at.toISOString(), rejected: reader.previousRejection.rejected } : null,
  };
  const version = createHash('sha256').update(JSON.stringify([accountId, orgId, branchId, req.auth!.userId, deviceId, report])).digest('hex');
  return { deviceId, version, report };
}
export type ReaderHelp = ReturnType<typeof readerHelp>;
export type IntegrationPart = {
  help?: ReaderHelp;
  reader?: ReaderStatus;
  queue?: ReturnType<typeof connectorQueue>;
  delivery?: { pending: number; oldestAt: Date | null; succeededAt: Date | null };
  name: string; status: IntegrationStatus; note: string | null; lastSeenAt: string | null };
export type Integration = {
  key: string;
  label: string;
  /** One line on what it is for, in plain words. */
  about: string;
  status: IntegrationStatus;
  /** One line on how it is doing: "3 readers, 1 not heard from since 2 Nov". */
  summary: string;
  lastActivityAt: string | null;
  parts: IntegrationPart[];
  manage: { app: string; screen: string } | null;
  /** Where it is managed when that is not a screen this person can be sent to. */
  manageNote?: string;
};

const DAY = 86_400_000;
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const latest = (ds: (Date | null | undefined)[]) => {
  const t = ds.filter(Boolean).map((d) => (d as Date).getTime());
  return t.length ? new Date(Math.max(...t)) : null;
};
const worst = (parts: { status: IntegrationStatus }[]): IntegrationStatus => (parts.some((p) => p.status === 'attention') ? 'attention' : parts.some((p) => p.status === 'ok') ? 'ok' : parts.some((p) => p.status === 'import') ? 'import' : 'off');

export async function workspaceIntegrations(req: Request, now = new Date()): Promise<{ integrations: Integration[] }> {
  const { accountId, orgId } = req.tenant!;
  const where = { accountId, orgId };
  const since = new Date(now.getTime() - 7 * DAY);
  const [people, attendance] = await Promise.all([isAppEntitled(accountId, 'people'), isAppEntitled(accountId, 'attendance')]);
  const timeOn = (people || attendance) && ((await isFeatureEnabled(accountId, orgId, 'people')) || (await isFeatureEnabled(accountId, orgId, 'attendance')));
  /* Readers, connectors and webhooks are set up in People when the company has it, else in Attendance. */
  const timeApp = people ? 'people' : 'attendance';

  const [devices, alerts, agents, hooks, failedDeliveries, waitingDeliveries, delivered, providers, scim, keys, mail, mailSent, mailFailed, jobs, jobsFailed, waitingJobs, lastJob] = await Promise.all([
    timeOn ? peoplePrisma.attendanceDevice.findMany({ where: { ...where, isActive: true }, select: { id: true, name: true, vendor: true, lastSeenAt: true, ...readerFields, lastError: true }, orderBy: { name: 'asc' } }) : [],
    timeOn ? peoplePrisma.readerAlert.findMany({ where: { ...where, resolvedAt: null }, select: { kind: true, deviceId: true, key: true, openedAt: true } }) : [],
    timeOn ? peoplePrisma.siteAgent.findMany({ where: { ...where, isActive: true }, select: { id: true, name: true, ...queueFields, version: true, lastSeenAt: true, lastError: true }, orderBy: { name: 'asc' } }) : [],
    timeOn ? peoplePrisma.webhook.findMany({ where: { ...where, isActive: true }, select: { id: true, name: true, lastStatus: true, lastError: true, lastDeliveredAt: true }, orderBy: { name: 'asc' } }) : [],
    timeOn ? peoplePrisma.webhookDelivery.groupBy({ by: ['webhookId'], where: { ...where, status: { in: ['FAILED', 'DEAD'] }, createdAt: { gte: since } }, _count: { _all: true } }) : [],
    timeOn ? peoplePrisma.webhookDelivery.groupBy({ by: ['webhookId'], where: { ...where, status: 'PENDING' }, _min: { createdAt: true }, _count: { _all: true } }) : [],
    timeOn ? peoplePrisma.webhookDelivery.groupBy({ by: ['webhookId'], where: { ...where, status: 'OK' }, _max: { deliveredAt: true } }) : [],
    platformPrisma.authProvider.findMany({ where: { ...where, enabled: true }, select: { name: true, kind: true, lastError: true, lastUsedAt: true } }),
    platformPrisma.scimToken.findMany({ where: { ...where, revokedAt: null }, select: { tokenPrefix: true, lastUsedAt: true, lastError: true } }),
    platformPrisma.credential.findMany({ where: { ...where, kind: 'API_KEY', status: { not: 'REVOKED' } }, select: { label: true, ownerId: true, tokenPrefix: true, status: true, expiresAt: true, needsReviewReason: true, lastUsedAt: true } }),
    platformPrisma.emailSetting.findFirst({ where, select: { provider: true, fromEmail: true, verifiedAt: true, lastError: true } }),
    platformPrisma.emailOutbox.count({ where: { accountId, status: 'SENT', sentAt: { gte: since } } }),
    platformPrisma.emailOutbox.count({ where: { accountId, status: 'FAILED', updatedAt: { gte: since } } }),
    timeOn ? peoplePrisma.agentJob.count({ where: { ...where, createdAt: { gte: since } } }) : 0,
    timeOn ? peoplePrisma.agentJob.count({ where: { ...where, status: 'FAILED', createdAt: { gte: since } } }) : 0,
    timeOn ? peoplePrisma.agentJob.aggregate({ where: { ...where, status: { in: ['PENDING', 'SENT'] } }, _count: { _all: true }, _min: { createdAt: true } }) : null,
    timeOn ? peoplePrisma.agentJob.aggregate({ where: { ...where, status: 'DONE' }, _max: { doneAt: true } }) : null,
  ]);

  const out: Integration[] = [];

  if (devices.length) {
    // A company can have reachable readers and no punches. Keep that warning off individual devices.
    const collection = alerts.find(a => a.kind === 'no-punches');
    const canAsk = !req.tenant!.supportGrant && req.tenant!.allowedBranchIds.includes(req.tenant!.branchId);
    const [receipts, company, branch] = await Promise.all([
      readerStatuses(devices, now),
      canAsk ? platformPrisma.org.findFirst({ where: { id: orgId, accountId }, select: { name: true } }) : null,
      canAsk ? platformPrisma.branch.findFirst({ where: { ...where, id: req.tenant!.branchId, isActive: true }, select: { branchName: true } }) : null,
    ]);
    const alertsFor = (id: string) => alerts.filter((a) => a.deviceId === id);
    const parts: IntegrationPart[] = devices.map((d) => {
      const open = alertsFor(d.id);
      const reader = receipts.get(d.id)!;
      const file = d.vendor === 'FILE';
      const contact = latest([d.lastSeenAt, d.lastFetchedAt]);
      const quiet = !file && (!contact || contact.getTime() < now.getTime() - DAY);
      const note = connectionProblem(d.lastError) || (quiet ? contact ? 'No contact for over a day' : 'No contact yet'
        : needsReview(reader.batch) ? 'Check the latest punch totals' : open.length ? 'Open reader alert' : file ? fileImportStatus(d.lastSeenAt, true) : null);
      const help = company && branch && !file ? readerHelp(req, d.id, company.name, branch.branchName, d.name, note, contact, reader) : undefined;
      return { name: d.name, help, status: open.length || d.lastError || quiet || needsReview(reader.batch) ? 'attention' : file ? 'import' : 'ok', note, lastSeenAt: iso(contact), reader };
    });
    const bad = parts.filter((p) => p.status === 'attention').length;
    const files = devices.filter((d) => d.vendor === 'FILE').length;
    out.push({
      key: 'readers', label: 'Attendance readers', about: 'Fingerprint and face machines that send punches to CLOR.',
      status: collection ? 'attention' : worst(parts),
      summary: [
        plural(devices.length, files ? 'source' : 'reader'),
        files && plural(files, 'file import'),
        bad && `${bad} need${bad === 1 ? 's' : ''} a look`,
        collection && collectionWarning(collection.openedAt),
      ].filter(Boolean).join(', '),
      ...(collection && { manageNote: 'A reader can be online while punches are missing. Compare its log with the attendance register before marking anyone absent. Contact Support if they differ.' }),
      lastActivityAt: iso(latest(devices.map((d) => latest([d.lastSeenAt, d.lastFetchedAt])))), parts, manage: { app: timeApp, screen: 'readers' },
    });
  }

  if (agents.length) {
    const quietSince = new Date(now.getTime() - DAY);
    const parts: IntegrationPart[] = agents.map((a) => {
      const quiet = !a.lastSeenAt || a.lastSeenAt < quietSince;
      const queue = connectorQueue(a, +now);
      const open = alerts.some(alert => alert.kind.startsWith('connector') && alert.key === `${alert.kind}:${a.id}`);
      const note = connectionProblem(a.lastError) || (!a.lastSeenAt ? 'Not connected yet' : quiet ? 'Not heard from in over a day'
        : open ? 'Open connector alert' : a.version ? `Version ${a.version}` : null);
      return { name: a.name, queue, status: open || quiet || a.lastError || queue.pending !== 0 ? 'attention' : 'ok', note, lastSeenAt: iso(a.lastSeenAt) };
    });
    out.push({
      key: 'connectors', label: 'On-site connectors', about: 'The small program on your office computer that links readers and Tally to CLOR.',
      status: worst(parts), summary: plural(agents.length, 'connector'), lastActivityAt: iso(latest(agents.map((a) => a.lastSeenAt))), parts, manage: { app: timeApp, screen: 'integrations' },
    });
  }

  const pending = waitingJobs?._count._all ?? 0;
  if (jobs || jobsFailed || pending) {
    out.push({
      key: 'tally', label: 'Tally postings', about: 'Entries the connector posts into Tally on your computer.',
      status: jobsFailed || pending ? 'attention' : 'ok', summary: `${plural(jobs, 'posting')} this week${jobsFailed ? `, ${jobsFailed} failed` : ''}`,
      lastActivityAt: iso(lastJob?._max.doneAt), parts: [{
        name: 'CLOR to Tally', status: jobsFailed || pending ? 'attention' : 'ok', lastSeenAt: null,
        note: 'Check the voucher in Tally before posting again. A missing reply can mean it was already recorded.',
        delivery: { pending, oldestAt: waitingJobs?._min.createdAt ?? null, succeededAt: lastJob?._max.doneAt ?? null },
      }], manage: { app: timeApp, screen: 'integrations' },
    });
  }

  if (hooks.length) {
    const failed = new Map(failedDeliveries.map((f) => [f.webhookId, f._count._all]));
    const parts: IntegrationPart[] = hooks.map((h) => {
      const n = failed.get(h.id) || 0;
      const lastBad = h.lastStatus != null && (h.lastStatus < 200 || h.lastStatus >= 300);
      const waiting = waitingDeliveries.find(r => r.webhookId === h.id);
      const delivery = { pending: waiting?._count._all ?? 0, oldestAt: waiting?._min.createdAt ?? null, succeededAt: delivered.find(r => r.webhookId === h.id)?._max.deliveredAt ?? null };
      return { name: h.name, delivery, status: n || delivery.pending || lastBad || h.lastError ? 'attention' : 'ok', note: n ? `${plural(n, 'delivery', 'deliveries')} failed this week` : connectionProblem(h.lastError), lastSeenAt: iso(h.lastDeliveredAt) };
    });
    const waiting = parts.reduce((sum, part) => sum + (part.delivery?.pending ?? 0), 0);
    out.push({
      key: 'webhooks', label: 'Webhooks', about: 'Addresses CLOR tells when something happens, such as a punch or approved leave.',
      status: worst(parts), summary: plural(hooks.length, 'webhook') + (waiting ? `, ${plural(waiting, 'update')} waiting` : ''), lastActivityAt: iso(latest(hooks.map((h) => h.lastDeliveredAt))), parts, manage: { app: timeApp, screen: 'integrations' },
    });
  }

  if (providers.length) {
    out.push({
      key: 'sso', label: 'Single sign-on', about: 'People sign in with your company account instead of a CLOR password.',
      status: providers.some(p => p.lastError) ? 'attention' : 'ok', summary: providers.map((p) => `${p.name} (${p.kind})`).join(', '), lastActivityAt: null,
      parts: providers.map(p => ({ name: p.name, status: p.lastError ? 'attention' : 'ok', note: connectionProblem(p.lastError), lastSeenAt: iso(p.lastUsedAt) })), manage: { app: 'admin', screen: 'sso' },
    });
  }

  if (scim.length) {
    const parts: IntegrationPart[] = scim.map((t) => ({ name: `Token ${t.tokenPrefix}…`, status: t.lastError ? 'attention' : t.lastUsedAt ? 'ok' : 'off', note: connectionProblem(t.lastError) || (t.lastUsedAt ? null : 'Not used yet'), lastSeenAt: iso(t.lastUsedAt) }));
    out.push({
      key: 'scim', label: 'User provisioning (SCIM)', about: 'Your directory adds and removes CLOR users for you.',
      status: worst(parts), summary: plural(scim.length, 'token'), lastActivityAt: iso(latest(scim.map((t) => t.lastUsedAt))), parts, manage: { app: 'admin', screen: 'sso' },
    });
  }

  if (keys.length) {
    /* A key's name is its API client's, the one given when it was made. */
    const clients = await peoplePrisma.apiClient.findMany({ where: { orgId, id: { in: keys.map((k) => k.ownerId) } }, select: { id: true, name: true } }).catch(() => []);
    const clientName = new Map(clients.map((c) => [c.id, c.name]));
    const soon = new Date(now.getTime() + 30 * DAY);
    const parts: IntegrationPart[] = keys.map((k) => {
      const expiring = k.expiresAt && k.expiresAt < soon;
      const expired = k.expiresAt && k.expiresAt < now;
      const note = expired ? 'Expired' : k.needsReviewReason ? 'Needs review' : k.status === 'SUSPENDED' ? 'Paused' : expiring ? `Expires ${k.expiresAt!.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}` : null;
      return { name: k.label || clientName.get(k.ownerId) || `Key ${k.tokenPrefix}…`, status: expired || k.needsReviewReason || expiring ? 'attention' : k.status === 'SUSPENDED' ? 'off' : 'ok', note, lastSeenAt: iso(k.lastUsedAt) };
    });
    out.push({
      key: 'apiKeys', label: 'API keys', about: 'Keys other systems use to read from or send to CLOR.',
      status: worst(parts), summary: plural(keys.length, 'key'), lastActivityAt: iso(latest(keys.map((k) => k.lastUsedAt))), parts, manage: { app: 'admin', screen: 'credentials' },
    });
  }

  if (mail || mailSent || mailFailed) {
    const own = mail?.provider === 'SMTP';
    out.push({
      key: 'email', label: 'E-mail', about: own ? `Mail goes out through your own server${mail?.fromEmail ? ` as ${mail.fromEmail}` : ''}.` : 'Mail goes out through CLOR.',
      status: mailFailed || mail?.lastError ? 'attention' : 'ok',
      summary: `${plural(mailSent, 'e-mail')} sent this week${mailFailed ? `, ${mailFailed} not delivered` : ''}`,
      lastActivityAt: null, parts: mail?.lastError ? [{ name: 'Your mail server', status: 'attention', note: connectionProblem(mail.lastError), lastSeenAt: null }] : [],
      manage: null, manageNote: own ? 'Your mail server is set in Books, under Settings.' : undefined,
    });
  }

  /* What needs a look first, then the rest in the order above. */
  out.sort((a, b) => Number(b.status === 'attention') - Number(a.status === 'attention'));
  return { integrations: out };
}
