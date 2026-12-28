import { Router } from 'express';
import { z } from 'zod';

import { requireAuth } from '../middleware/auth.js';
import { requireOperator } from '../middleware/operator.js';
import { platformPrisma } from '../utils/platformPrisma.js';
import { outsideTenant } from '../utils/tenantScope.js';
import { platformCheckRunner } from '../services/ops/platformChecks.js';
import { storeChecks } from './status.js';
import { REQUEST_ID } from '../utils/log.js';
import { ticketCode, ticketReference } from '../services/support/tickets.js';
import { accountsByPhone } from '../services/ops/phoneSearch.js';
import { accountConnections, systemHealth, brokenConnections, failedUpdates, offlineReaders } from '../services/ops/systemHealth.js';
import { audit, customerTitle } from './ops.js';
import { requireOperatorRole } from '../middleware/operator.js';
import { requireOperatorStepUp } from '../services/stepUp.js';
import { alertRulesSchema, opsAlertRules, OPS_ALERT_RULES_KEY } from '../services/ops/alerts.js';
import { checkDraft, checks, CheckChanged, previewCheck, publishCheck, runStaffCheck, staffChecks } from '../services/ops/staffChecks.js';
import { doubledDocuments, type DoubledKind } from '../services/integrity/doubledPostings.js';
import { parkedEvents, retryParkedEvent } from '../services/events/bus.js';

/**
 * Operator console, Ops P0: system health, one customer's connections, the
 * search box at the top of every page, and the request-ID lookup. All read
 * only: account metadata, counts and names, never a customer's records.
 */
export const opsHealthRouter = Router();
opsHealthRouter.use('/ops', requireAuth, requireOperator);

/** Are the background workers running, and what failed in the last day. */
opsHealthRouter.get('/ops/health', (_req, res) => outsideTenant('ops: system health', async () => res.json(await systemHealth())));

const platformChecks = platformCheckRunner({
  stores: storeChecks,
  health: () => outsideTenant('ops: platform check counts', () => systemHealth()),
});

opsHealthRouter.get('/ops/platform-checks', async (_req, res) => {
  res.setHeader('Cache-Control', 'private, no-store');
  res.json(await platformChecks.read());
});

/* Starts diagnostics and records who asked. No customer or platform settings are written. */
opsHealthRouter.post('/ops/platform-checks', async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store');
  const outcome = await platformChecks.run((runId) => audit(req, 'PLATFORM_CHECK_REQUESTED', {}, { runId }));
  switch (outcome.status) {
    case 'disabled': return res.status(503).json({ error: 'Platform checks are not set up on this server yet.' });
    case 'busy': return res.status(409).json({ error: 'A platform check is already running. Check the latest result in a moment.' });
    case 'recent': return res.json({ ...await platformChecks.read(), reused: true });
    case 'saved': return res.status(201).json({ configured: true, runs: outcome.runs, reused: false });
  }
});


/**
 * Books to check: companies where a document's amount stands in the ledger
 * more often than it should (the reversal-of-a-reversal fault fixed on 17 Nov
 * 2026). Which company, how many documents of each kind, and between which
 * dates: never a document's number, party or amount. Read only.
 */
opsHealthRouter.get('/ops/books-check', (_req, res) =>
  outsideTenant('ops: books posted more than once', async () => {
    const found = await doubledDocuments();
    type Row = { accountId: string; orgId: string; documents: number; extra: number; kinds: Partial<Record<DoubledKind, number>>; from: string; to: string };
    const by = new Map<string, Row>();
    for (const d of found) {
      const r = by.get(d.orgId) || { accountId: d.accountId, orgId: d.orgId, documents: 0, extra: 0, kinds: {}, from: d.date, to: d.date };
      r.documents += 1;
      r.extra += d.extra;
      r.kinds[d.kind] = (r.kinds[d.kind] || 0) + 1;
      if (d.date < r.from) r.from = d.date;
      if (d.date > r.to) r.to = d.date;
      by.set(d.orgId, r);
    }
    const rows = [...by.values()];
    const [orgs, accounts] = rows.length
      ? await Promise.all([
          platformPrisma.org.findMany({ where: { id: { in: rows.map((r) => r.orgId) } }, select: { id: true, name: true } }),
          platformPrisma.account.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.accountId))] } }, select: { id: true, name: true } }),
        ])
      : [[], []];
    const orgName = new Map(orgs.map((o) => [o.id, o.name]));
    const accountName = new Map(accounts.map((a) => [a.id, a.name]));
    res.json({
      at: new Date().toISOString(),
      documents: found.length,
      companies: rows
        .map((r) => ({ ...r, company: orgName.get(r.orgId) || 'Company', customer: accountName.get(r.accountId) || null }))
        .sort((a, b) => b.documents - a.documents || a.company.localeCompare(b.company)),
    });
  }),
);

/** Every customer's connection that is not working: in error, or a reader or agent silent for a day. Every staff role reads it. */
opsHealthRouter.get('/ops/connections/broken', (req, res) =>
  outsideTenant('ops: broken connections', async () =>
    res.json(req.query.view === 'webhooks-failed' ? await failedUpdates() : req.query.view === 'readers-offline' ? await offlineReaders() : await brokenConnections()),
  ),
);

/** One customer's readers, agents, HR and sign-on connections, e-invoice link, and failed mail. */
opsHealthRouter.get('/ops/accounts/:id/connections', (req, res) =>
  outsideTenant('ops: customer connections', async () => {
    const id = String(req.params.id);
    const a = await platformPrisma.account.findUnique({ where: { id }, select: { id: true } });
    if (!a) return res.status(404).json({ error: 'No such customer' });
    res.json(await accountConnections(id));
  }),
);

const searchQuery = z.object({ q: z.string().trim().min(2).max(120) });

/**
 * The search box on every console page: a customer by any name, code, email,
 * GSTIN or phone; one of CLOR's own invoices by number; a request ID.
 */
opsHealthRouter.get('/ops/search', (req, res) =>
  outsideTenant('ops: search', async () => {
    const parsed = searchQuery.safeParse(req.query);
    if (!parsed.success) return res.json({ customers: [], people: [], invoices: [], requestId: null });
    const q = parsed.data.q;
    const number = ticketReference(q);
    const ci = { contains: q, mode: 'insensitive' as const };
    const digits = q.replace(/\D/g, '');
    const phone = digits.length >= 6 ? digits.slice(-10) : null;
    const accountOr: any[] = [
      { name: ci },
      { code: ci },
      { legacyCode: ci },
      { orgs: { some: { OR: [{ name: ci }, { code: ci }, { legacyCode: ci }, { branches: { some: { gstin: ci } } }] } } },
    ];
    const byPhone = phone ? await accountsByPhone(q) : [];
    if (byPhone.length) accountOr.push({ id: { in: byPhone } });
    const userOr: any[] = [{ email: ci }, { fullName: ci }, { code: ci }];
    const [accounts, users, invoices, ticket] = await Promise.all([
      platformPrisma.account.findMany({ where: { OR: accountOr }, take: 8, orderBy: { createdAt: 'desc' }, select: { id: true, name: true, code: true, suspendedAt: true, orgs: { select: { name: true }, orderBy: { createdAt: 'asc' }, take: 1 } } }),
      platformPrisma.user.findMany({ where: { OR: userOr }, take: 8, orderBy: { createdAt: 'desc' }, select: { id: true, fullName: true, email: true, accountId: true } }),
      platformPrisma.billingInvoice.findMany({ where: { number: ci }, take: 5, orderBy: { createdAt: 'desc' }, select: { id: true, number: true, status: true, total: true, accountId: true } }),
      number !== null && number > 0 && number <= 2147483647 ? platformPrisma.supportTicket.findUnique({
        where: { number }, select: { id: true, number: true, status: true },
      }) : null,
    ]);
    /* Every customer named the way the Customers list names it: the business, not the owner. */
    const ids = [...new Set([...accounts.map((a) => a.id), ...users.map((u) => u.accountId)])];
    const [accts, owners] = ids.length
      ? await Promise.all([
          platformPrisma.account.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, orgs: { select: { name: true }, orderBy: { createdAt: 'asc' }, take: 1 } } }),
          platformPrisma.accountMembership.findMany({ where: { accountId: { in: ids }, role: 'OWNER' }, orderBy: { createdAt: 'asc' }, select: { accountId: true, userId: true } }),
        ])
      : [[], []];
    const ownerUsers = owners.length ? await platformPrisma.user.findMany({ where: { id: { in: owners.map((o) => o.userId) } }, select: { id: true, fullName: true } }) : [];
    const nameOf = new Map(ownerUsers.map((u) => [u.id, u.fullName]));
    const ownerName = new Map<string, string>();
    for (const o of owners) if (!ownerName.has(o.accountId) && nameOf.get(o.userId)) ownerName.set(o.accountId, nameOf.get(o.userId)!);
    const titleOf = new Map(accts.map((a) => [a.id, customerTitle(a.name, ownerName.get(a.id), a.orgs[0]?.name)]));
    res.set('Cache-Control', 'private, no-store').json({
      ticket: ticket ? { id: ticket.id, code: ticketCode(ticket.number), status: ticket.status } : null,
      customers: accounts.map((a) => ({ id: a.id, title: titleOf.get(a.id) || a.name, code: a.code, suspended: Boolean(a.suspendedAt) })),
      people: users.map((u) => ({ id: u.id, name: u.fullName, email: u.email, accountId: u.accountId, accountName: titleOf.get(u.accountId) || null })),
      invoices,
      requestId: REQUEST_ID.test(q) && /[0-9]/.test(q) && q.length >= 16 ? q : null,
    });
  }),
);

/**
 * A request ID a customer read out (every error page shows one): where to
 * see what happened. The API's logs live in AWS CloudWatch (log group
 * LOGS_AWS_GROUP, deploy/aws) since the move of 23 Nov 2026; CLOR staff open
 * them there with the CLOR AWS sign-in, the console does not copy them.
 * Without LOGS_AWS_GROUP the link is the Google Cloud Logging one, as it was
 * on Cloud Run.
 */
export function requestLogsUrl(id: string, env: NodeJS.ProcessEnv = process.env): string {
  const group = String(env.LOGS_AWS_GROUP || '').trim();
  if (group) {
    const region = String(env.LOGS_AWS_REGION || env.AWS_REGION || 'ap-south-1').trim();
    /* The CloudWatch console reads its own double encoding after the #: "/" is $252F, "?" $3F, "=" $3D, a quote $2522. */
    const groupPart = encodeURIComponent(group).replace(/%/g, '$25');
    return `https://${region}.console.aws.amazon.com/cloudwatch/home?region=${region}#logsV2:log-groups/log-group/${groupPart}/log-events$3FfilterPattern$3D$2522${id}$2522$26start$3D-2592000000`;
  }
  const project = env.GOOGLE_CLOUD_PROJECT || env.GCP_PROJECT || env.OPS_GCP_PROJECT || 'clor-apps-511409';
  const query = `jsonPayload.requestId="${id}" OR trace:"${id}"`;
  return `https://console.cloud.google.com/logs/query;query=${encodeURIComponent(query)};duration=P30D?project=${encodeURIComponent(project)}`;
}

opsHealthRouter.get('/ops/request-lookup', (req, res) => {
  const id = String(req.query.id || '').trim();
  if (!REQUEST_ID.test(id)) return res.status(400).json({ error: 'That does not look like a request ID. It is the code shown under an error, 8 to 80 letters, digits and dashes.' });
  res.json({ id, logsUrl: requestLogsUrl(id) });
});

/**
 * Alerts (Ops plan P1): open ones, most serious and oldest first, and those
 * closed in the last week. Everyone on the console sees all of them; `mine`
 * keeps the ones meant for the reader's role.
 */
const alertQuery = z.object({
  view: z.enum(['open', 'mine', 'closed', 'new', 'urgent']).optional(),
  page: z.coerce.number().int().min(0).max(10_000).default(0),
  q: z.string().trim().max(120).optional(),
});

opsHealthRouter.get('/ops/alerts', (req, res) =>
  outsideTenant('ops: alerts', async () => {
    const role = res.locals.operatorRole as string;
    const parsed = alertQuery.safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ error: 'Check the alert filters.' });
    const { view, page, q } = parsed.data;
    const pageSize = 50;
    const search = { contains: q, mode: 'insensitive' as const };
    const where = {
      ...(q ? { OR: [{ title: search }, { detail: search }] } : {}),
      ...(view === 'mine' && role !== 'SUPER_ADMIN' ? { audience: role } : {}),
      ...(view === 'new' ? { acknowledgedAt: null } : {}),
      ...(view === 'urgent' ? { severity: 'critical' } : {}),
    };
    const openWhere = { ...where, resolvedAt: null };
    const closedWhere = { ...where, resolvedAt: { gt: new Date(Date.now() - 7 * 86_400_000) } };
    // Older clients request both lists in one call. New clients page just the selected view.
    const [rules, open, closed, total, active, critical, unacknowledged, automations] = await Promise.all([
      opsAlertRules(),
      view === 'closed' ? [] : platformPrisma.opsAlert.findMany({
        where: openWhere, orderBy: [{ severity: 'asc' }, { firstSeenAt: 'asc' }, { id: 'asc' }],
        skip: page * pageSize, take: view ? pageSize : 500,
      }),
      view && view !== 'closed' ? [] : platformPrisma.opsAlert.findMany({
        where: closedWhere, orderBy: [{ resolvedAt: 'desc' }, { id: 'desc' }],
        skip: page * pageSize, take: view ? pageSize : 200,
      }),
      platformPrisma.opsAlert.count({ where: view === 'closed' ? closedWhere : openWhere }),
      platformPrisma.opsAlert.count({ where: { resolvedAt: null } }),
      platformPrisma.opsAlert.count({ where: { resolvedAt: null, severity: 'critical' } }),
      platformPrisma.opsAlert.count({ where: { resolvedAt: null, acknowledgedAt: null } }),
      // A missing rule must not hide unrelated open alerts or appear to be off.
      staffChecks().catch(() => {
        console.error('[ops.alerts] staff check settings unavailable');
        return [];
      }),
    ]);
    const ackIds = [...new Set([...open, ...closed].map(a => a.acknowledgedBy).filter(Boolean) as string[])];
    const ackers = ackIds.length ? await platformPrisma.user.findMany({ where: { id: { in: ackIds } }, select: { id: true, fullName: true, email: true } }) : [];
    const name = new Map(ackers.map((u) => [u.id, u.fullName || u.email]));
    const shape = (a: any) => ({ ...a, acknowledgedBy: a.acknowledgedBy ? { id: a.acknowledgedBy, name: name.get(a.acknowledgedBy) || 'Staff' } : null, forMe: role === 'SUPER_ADMIN' || a.audience === role });
    res.json({
      open: open.map(shape),
      closed: closed.map(shape),
      counts: { open: active, critical, unacknowledged },
      total, page, pageSize,
      rules, automations,
    });
  }),
);

const staleCheck = 'The rule or its latest check changed. Refresh Alerts and review it again.';
opsHealthRouter.post('/ops/alerts/checks/preview', requireOperatorRole('SUPER_ADMIN'), (req, res) =>
  outsideTenant('ops: preview staff alerts', async () => {
    const draft = checkDraft.safeParse(req.body);
    if (!draft.success) return res.status(400).json({ error: 'Check the waiting time, scope and team.' });
    res.setHeader('Cache-Control', 'private, no-store');
    try { res.json(await previewCheck(draft.data)); }
    catch (error) {
      if (error instanceof CheckChanged) return res.status(409).json({ error: staleCheck });
      throw error;
    }
  }),
);
opsHealthRouter.put('/ops/alerts/checks', requireOperatorRole('SUPER_ADMIN'), requireOperatorStepUp, (req, res) =>
  outsideTenant('ops: change a staff alert rule', async () => {
    const input = z.object({ enabled: z.boolean(), draft: checkDraft }).strict().safeParse(req.body);
    if (!input.success) return res.status(400).json({ error: 'Check the waiting time, scope and team.' });
    try { res.json(await publishCheck(input.data.draft, input.data.enabled, req.auth!.userId)); }
    catch (error) {
      if (error instanceof CheckChanged) return res.status(409).json({ error: staleCheck });
      throw error;
    }
  }),
);
opsHealthRouter.post('/ops/alerts/checks/retry', requireOperatorRole('SUPER_ADMIN'), requireOperatorStepUp, (req, res) =>
  outsideTenant('ops: retry one failed alert check', async () => {
    const input = z.object({ key: z.enum(checks), id: z.uuid() }).strict().safeParse(req.body);
    if (!input.success) return res.status(400).json({ error: 'Choose a failed check.' });
    try { res.json(await runStaffCheck(input.data.key, new Date(), { id: input.data.id, actor: req.auth!.userId })); }
    catch (error) {
      if (error instanceof CheckChanged) return res.status(409).json({ error: staleCheck });
      throw error;
    }
  }),
);

opsHealthRouter.put('/ops/alerts/rules', requireOperatorRole('SUPER_ADMIN'), requireOperatorStepUp, (req, res) =>
  outsideTenant('ops: update alert rules', async () => {
    const stale = { error: 'Refresh Alerts and review the current thresholds before saving.' };
    if (alertRulesSchema.safeParse(req.body).success) return res.status(409).json(stale);
    const parsed = z.object({ reviewed: alertRulesSchema, rules: alertRulesSchema }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Check each alert threshold before saving.' });
    const { reviewed, rules } = parsed.data;
    const saved = await platformPrisma.$transaction(async tx => {
      // Serialize even the first change, when there is no settings row to lock.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${OPS_ALERT_RULES_KEY}))`;
      const before = await opsAlertRules(tx);
      if (alertRulesSchema.keyof().options.some(key => before[key] !== reviewed[key])) return false;
      await tx.platformSetting.upsert({
        where: { key: OPS_ALERT_RULES_KEY },
        create: { key: OPS_ALERT_RULES_KEY, value: rules },
        update: { value: rules },
      });
      await audit(req, 'OPS_ALERT_RULES_UPDATED', {}, { before, after: rules }, { tx });
      return true;
    });
    if (!saved) return res.status(409).json(stale);
    res.json({ rules });
  }),
);

/** "I have seen it and I am on it": stops it counting as new; it stays open until the problem clears. */
opsHealthRouter.post('/ops/alerts/:id/acknowledge', requireOperatorRole('SUPPORT', 'BILLING', 'SALES'), requireOperatorStepUp, (req, res) =>
  outsideTenant('ops: acknowledge an alert', async () => {
    const a = await platformPrisma.opsAlert.findUnique({ where: { id: String(req.params.id) } });
    if (!a) return res.status(404).json({ error: 'No such alert.' });
    if (a.resolvedAt) return res.status(409).json({ error: 'This alert has already cleared.' });
    const role = res.locals.operatorRole as string;
    if (role !== 'SUPER_ADMIN' && a.audience !== role) return res.status(403).json({ error: 'This alert is for another team.' });
    const claimed = await platformPrisma.opsAlert.updateMany({
      where: { id: a.id, audience: a.audience, severity: a.severity, resolvedAt: null, acknowledgedAt: null },
      data: { acknowledgedAt: new Date(), acknowledgedBy: req.auth!.userId },
    });
    if (!claimed.count) return res.status(409).json({ error: 'The alert changed or someone has already taken it. Refresh the list.' });
    const updated = await platformPrisma.opsAlert.findUniqueOrThrow({ where: { id: a.id } });
    await audit(req, 'ALERT_ACKNOWLEDGED', { accountId: a.accountId }, { alert: a.key, title: a.title }, { customerLog: false });
    res.json({ alert: updated });
  }),
);

/** Platform events whose handlers failed every retry (services/events/bus.ts): names and errors, never the payload. */
opsHealthRouter.get('/ops/events/parked', async (req, res) => {
  res.json({ events: await parkedEvents(Number(req.query.limit) || 100) });
});

/** Send a parked event again on the next tick. Handlers that already succeeded with it are skipped. */
opsHealthRouter.post('/ops/events/:id/retry', requireOperatorRole('SUPPORT'), requireOperatorStepUp, async (req, res) => {
  const id = String(req.params.id);
  if (!(await retryParkedEvent(id))) return res.status(404).json({ error: 'No parked event with that id. It may have been retried already.' });
  await audit(req, 'PLATFORM_EVENT_RETRIED', {}, { eventId: id }, { customerLog: false });
  res.json({ retried: true });
});
