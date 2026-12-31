import { compareGoogleDemo, hasDemoCalendar, syncInput } from '../services/aiWorkspace/googleCalendar.js';
import { requireEnabled } from '../services/aiWorkspace/opsDrafts.js';
import { DraftError } from '../services/aiWorkspace/support.js';
import { istDate, addDays } from '../utils/istDate.js';
import { lockAssistants } from '../services/aiWorkspace/agentPolicy.js';
import { salesContext } from '../services/aiWorkspace/replyContext.js';
import { enabledAppsByCompany } from '../services/companyApps.js';
import { appAccess } from '../services/subscriptions.js';
import { isDisplayCode } from '../services/displayCodes.js';
import { isSellableApp } from '../constants/appCatalog.js';
import { statusOf, waitingFor } from '../services/ops/approvals.js';
import { canReviewTrialQuote } from '../services/ops/trialQuotes.js';
import { expired, type SavedQuote } from '../services/ops/demoQuotes.js';
import { APP_OF, publishedPlans, trialLengths, trialOffer, withImplied } from '../services/trialPlan.js';
import { pausedRefusal } from '../services/platformSwitches.js';
import { Router } from 'express';
import type { Request } from 'express';
import cors from 'cors';
import { z } from 'zod';

import { requireAuth } from '../middleware/auth.js';
import { operatorUserIds, requireOperator, requireOperatorRole } from '../middleware/operator.js';
import { demoRequestLimiter } from '../middleware/rateLimit.js';
import { platformPrisma, type PlatformDb } from '../utils/platformPrisma.js';
import { outsideTenant } from '../utils/tenantScope.js';
import { clientIp, recordAuthEvent } from '../services/auth.js';
import { sendTemplate } from '../services/mailer.js';
import { requireOperatorStepUp } from '../services/stepUp.js';
import { ProvisionError, provisionAccount } from '../services/accountProvisioning.js';
import { QuotaBusyError } from '../services/quotaLock.js';
import { deriveStateCodeFromInput } from '../utils/gstin.js';
import { endExplorePass, issueExplorePass, passSummary, resendExplorePass } from '../services/explore.js';
import { audit } from './ops.js';

/**
 * "Request a demo" (roadmap items 3 and 4).
 *
 * The public side: clor.in/demo posts here with no sign-in. Checked field by
 * field, limited per address and per email, a hidden field for bots, kept as a
 * DemoRequest (platform data: there is no account yet), written to the
 * security log, and sent to sales@clor.in through the email outbox.
 *
 * The operator side: the CLOR team lists requests in the operator console,
 * moves them along (new, contacted, demo done, not a fit) with a note, and
 * after the demo clicks Create account — the one account-making path
 * (services/accountProvisioning.ts), with the chosen apps on a trial and a
 * set-password email to the owner. Behind requireOperator, its roles and
 * step-up, the way routes/ops.ts is. A customer's own owner never reaches it.
 */
export const demoRequestsRouter = Router();
export const opsDemoRequestsRouter = Router();

/* ---------------------------------------------------------------- shared */

export const COMPANY_SIZES = ['1-10', '11-20', '21-50', '51-200', '200+'] as const;
export const DEMO_STATUSES = ['NEW', 'CONTACTED', 'DEMO_DONE', 'ACCOUNT_CREATED', 'NOT_A_FIT'] as const;
/** What an operator may set by hand; ACCOUNT_CREATED comes only from Create account. */
const SETTABLE = ['NEW', 'CONTACTED', 'DEMO_DONE', 'NOT_A_FIT'] as const;
/** The apps by the names clor.in uses, in the site's order. */
const APP_NAMES: [string, string][] = [
  ['accounting', 'Books'],
  ['payroll', 'Payroll'],
  ['people', 'People'],
  ['attendance', 'Attendance'],
];
const DAY = 86_400_000;

/** An Indian phone number, as +91 and ten digits: mobiles start 6–9; a landline with its STD code is ten digits too. */
export function indianPhone(raw: string): string | null {
  let d = String(raw || '').replace(/[\s\-().]/g, '');
  if (d.startsWith('+91')) d = d.slice(3);
  else if (d.startsWith('0091')) d = d.slice(4);
  else if (/^91\d{10}$/.test(d)) d = d.slice(2);
  else if (/^0\d{10}$/.test(d)) d = d.slice(1);
  return /^[1-9]\d{9}$/.test(d) ? `+91${d}` : null;
}

/* ---------------------------------------------------------------- public */

/*
 * The site (clor.in) is another origin. The app's CORS list (app.ts,
 * CORS_ORIGIN) is for the signed-in app and sends credentials; this one route
 * is also open to the site's own origins, with no credentials, and nothing
 * else. Mounted in app.ts ahead of the app-wide CORS.
 */
export const siteOrigins = () =>
  new Set(
    [
      'https://clor.in',
      'https://www.clor.in',
      'https://staging.clor.in',
      ...String(process.env.SITE_ORIGINS || '').split(','),
      ...(process.env.NODE_ENV === 'production' ? [] : ['http://localhost:5190', 'http://127.0.0.1:5190', 'http://localhost:5191', 'http://127.0.0.1:5191']),
    ]
      .map((s) => s.trim())
      .filter(Boolean),
  );
export const demoRequestCors = cors({
  origin: (origin, cb) => cb(null, !origin || siteOrigins().has(origin)),
  methods: ['POST'],
  credentials: false,
  maxAge: 7200,
  allowedHeaders: ['Content-Type'],
});

const text = (label: string, min: number, max: number) =>
  z
    .string({ error: `Enter ${label}.` })
    .trim()
    .min(min, `Enter ${label}.`)
    .max(max, `Keep ${label} under ${max} characters.`);

/** The fields of a lead. An enquiry from the site chat may name no product: then `appsRequired` is false. */
const leadFields = (appsRequired: boolean) => ({
  name: text('your name', 2, 120),
  company: text('your company’s name', 2, 160),
  email: z.string({ error: 'Enter your work email.' }).trim().toLowerCase().max(200, 'That email is too long.').email('Enter an email address like name@company.in.').optional(),
  phone: z
    .string({ error: 'Enter a phone number.' })
    .trim()
    .transform((v, ctx) => {
      const p = indianPhone(v);
      if (!p) ctx.addIssue({ code: 'custom', message: 'Enter a 10-digit Indian phone number.' });
      return p || '';
    }).optional(),
  city: text('your city', 2, 80).optional(),
  companySize: z.enum(COMPANY_SIZES, { error: 'Choose the number of employees.' }).optional(),
  users: z.coerce
    .number({ error: 'Enter how many people will sign in.' })
    .int('Enter a whole number.')
    .min(1, 'At least one person signs in.')
    .max(100_000, 'Enter a smaller number.').optional(),
  audience: z.literal('firm').optional(),
  /** Set by the site's chat (website/src/components/Chat.jsx): the message is then the conversation so far. */
  channel: z.literal('chat').optional().catch(undefined),
  apps: z
    .array(z.string(), { error: 'Tick at least one product.' })
    .default([])
    .transform((list, ctx) => {
      const codes = [...new Set(list.map((a) => APP_OF[String(a).toLowerCase()]).filter(Boolean))];
      if (appsRequired && !codes.length) ctx.addIssue({ code: 'custom', message: 'Tick at least one product.' });
      return codes;
    }),
  message: z.string().trim().max(2000, 'Keep the message under 2,000 characters.').optional().nullable(),
  /** Where the visitor first landed from, as the website kept it for the visit. Never required; junk is dropped. */
  source: z
    .object({
      utm_source: z.string().trim().max(120).optional().nullable(),
      utm_medium: z.string().trim().max(120).optional().nullable(),
      utm_campaign: z.string().trim().max(160).optional().nullable(),
      referrer: z.string().trim().max(300).optional().nullable(),
      landing: z.string().trim().max(300).optional().nullable(),
    })
    .optional()
    .nullable()
    .catch(null),
});
const needsContact = (lead: { email?: string; phone?: string }, ctx: z.RefinementCtx) => {
  if (!lead.email && !lead.phone) ctx.addIssue({ code: 'custom', path: ['email'], message: 'Enter an email address or a callback number.' });
};
const demoBody = z.object(leadFields(true)).superRefine(needsContact);
/** An enquiry (the site chat's Ask a question): a question for the team, not a demo. The question is required; a product is not. */
const enquiryBody = z
  .object({ ...leadFields(false), kind: z.literal('enquiry'), message: text('your question', 3, 2000) })
  .superRefine(needsContact);

/** One word for the list: the campaign's source, else the referring site, else direct. */
export function sourceLabel(src: { utm_source?: string | null; referrer?: string | null } | null | undefined): string {
  const utm = src?.utm_source?.trim().toLowerCase();
  if (utm) return utm.slice(0, 60);
  try {
    const host = src?.referrer ? new URL(src.referrer).hostname.replace(/^www\./, '') : '';
    if (host && !/(^|\.)clor\.in$/.test(host)) return host.slice(0, 60);
  } catch {
    /* Not a URL: treated as no referrer. */
  }
  return 'direct';
}

/** zod's issues as one message per field, the first for each. */
const fieldErrors = (e: z.ZodError) => {
  const out: Record<string, string> = {};
  for (const i of e.issues) {
    const k = String(i.path[0] ?? 'form');
    if (!out[k]) out[k] = i.message;
  }
  return out;
};

demoRequestsRouter.post('/public/demo-requests', ...demoRequestLimiter, (req, res) =>
  outsideTenant('demo request: a visitor with no account', async () => {
    const b = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    /* A bot filled the hidden field: the same answer as a real request, and nothing kept. */
    if (String(b.website ?? '').trim()) return res.status(201).json({ ok: true });
    const paused = await pausedRefusal('demoRequests');
    if (paused) return res.status(paused.status).json(paused.body);
    const enquiry = b.kind === 'enquiry';
    const parsed = (enquiry ? enquiryBody : demoBody).safeParse(b);
    if (!parsed.success) return res.status(400).json({ error: 'Check the fields marked below.', code: 'INVALID', fields: fieldErrors(parsed.error) });
    const d = parsed.data;
    const ip = clientIp(req);
    const userAgent = req.headers['user-agent'] ? String(req.headers['user-agent']).slice(0, 300) : null;
    const row = await platformPrisma.demoRequest.create({
      data: { name: d.name, company: d.company, email: d.email, phone: d.phone, city: d.city, companySize: d.companySize, users: d.users, apps: d.apps, message: d.message || null, source: sourceLabel(d.source), sourceDetail: d.source || d.audience || d.channel || enquiry ? JSON.parse(JSON.stringify({ ...d.source, audience: d.audience, channel: d.channel, kind: enquiry ? 'enquiry' : undefined })) : undefined, ip: ip ?? null, userAgent },
      select: { id: true },
    });
    await recordAuthEvent({ email: d.email, eventType: 'DEMO_REQUESTED', ip, userAgent: userAgent ?? undefined, detail: JSON.stringify({ demoRequestId: row.id, apps: d.apps }) });
    const appNames = APP_NAMES.filter(([code]) => d.apps.includes(code)).map(([, n]) => n);
    await sendTemplate({
      templateKey: 'sales.demo_requested',
      to: process.env.SALES_EMAIL || 'sales@clor.in',
      toName: 'CLOR sales',
      relatedType: 'DemoRequest',
      relatedId: row.id,
      transactional: true,
      data: {
        name: d.name,
        company: d.company,
        apps: appNames.join(', ') || 'Not chosen',
        companySize: d.companySize ?? '—',
        users: d.users == null ? '—' : String(d.users),
        city: d.city ?? '—',
        email: d.email ?? '—',
        phone: d.phone ?? '—',
        message: [enquiry ? 'An enquiry, not a demo request: the visitor asked a question.' : '', d.audience === 'firm' ? 'CA firm walkthrough requested.' : '', d.channel === 'chat' ? 'Sent from the chat on clor.in. The conversation:' : '', d.message].filter(Boolean).join('\n') || 'No message.',
        opsUrl: process.env.OPS_URL || 'https://ops.clor.in',
      },
    });
    /*
     * Explore (roadmap item 6): a 14-day link to the sample company, mailed to
     * them and shown on the thank-you. It opens a made-up company read-only,
     * nothing of anybody's, so handing it to whoever filled the form is safe.
     * A pass that cannot be made must not lose the request: it is kept, and
     * an operator can send one from the console.
     */
    let explore: { url: string; expiresAt: Date } | null = null;
    try {
      if (d.email) {
        const issued = await issueExplorePass({ demoRequestId: row.id, email: d.email, name: d.name, apps: d.apps });
        explore = { url: issued.url, expiresAt: issued.pass.expiresAt };
      }
    } catch (e) {
      console.error('Explore pass for a demo request failed:', (e as Error)?.message || e);
    }
    res.status(201).json({ ok: true, explore });
  }),
);

/* -------------------------------------------------------------- operator */

opsDemoRequestsRouter.use('/ops/demo-requests', requireAuth, requireOperator);

const shape = (r: any) => ({
  id: r.id,
  name: r.name,
  company: r.company,
  email: r.email,
  phone: r.phone,
  city: r.city,
  companySize: r.companySize,
  users: r.users,
  apps: r.apps,
  message: r.message,
  status: r.status,
  note: r.note,
  statusChangedAt: r.statusChangedAt,
  accountId: r.accountId,
  assignedToUserId: r.assignedToUserId ?? null,
  assignedToName: r.assignedToName ?? null,
  followUpAt: r.followUpAt ?? null,
  demoAt: r.demoAt ?? null,
  demoMinutes: r.demoMinutes ?? null,
  updatedAt: r.updatedAt,
  source: r.source ?? null,
  sourceDetail: r.sourceDetail ?? null,
  createdAt: r.createdAt,
});

/** The staff names for a page of requests. */
async function withOwners<T extends { assignedToUserId?: string | null }>(rows: T[], db: PlatformDb = platformPrisma) {
  const ids = [...new Set(rows.map((r) => r.assignedToUserId).filter(Boolean))] as string[];
  const users = ids.length ? await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, fullName: true, email: true } }) : [];
  const name = new Map(users.map((u) => [u.id, u.fullName || u.email]));
  return rows.map((r) => ({ ...r, assignedToName: r.assignedToUserId ? name.get(r.assignedToUserId) || null : null }));
}

const demoView = z.enum(['all', 'mine', 'due', 'unassigned', 'scheduled', 'mineOverdue', 'minePast']);
const rangeFields = {
  dateBy: z.enum(['received', 'followUp', 'demo']).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
};
const validRange = (input: { from?: string; to?: string }) => !input.from || !input.to || input.from <= input.to;
const listQuery = z.object({
  status: z.enum(['all', ...DEMO_STATUSES]).optional(),
  page: z.coerce.number().int().min(0).max(10_000).optional(),
  view: demoView.optional(),
  source: z.string().trim().max(60).optional(),
  ...rangeFields,
}).refine(validRange);

const hiddenColumns = z.array(z.enum(['date', 'apps', 'size', 'users', 'owner'])).max(5)
  .refine(values => new Set(values).size === values.length);
const savedView = z.strictObject({
  id: z.uuid(),
  name: z.string().trim().min(1).max(48),
  status: z.enum(['all', ...DEMO_STATUSES]),
  view: demoView,
  source: z.string().trim().max(60),
  hidden: hiddenColumns,
  ...rangeFields,
}).refine(validRange);
const savedSettings = z.strictObject({
  views: z.array(savedView).max(12),
  pinned: z.uuid().nullable(),
}).refine(({ views, pinned }) =>
  new Set(views.map(v => v.id)).size === views.length &&
  new Set(views.map(v => JSON.stringify([v.view, v.status, v.source, v.dateBy, v.from, v.to, [...v.hidden].sort()]))).size === views.length &&
  new Set(views.map(v => v.name.toLowerCase())).size === views.length &&
  (!pinned || views.some(v => v.id === pinned)));
const saveSettings = z.strictObject({ revision: z.number().int().min(0).max(2147483646), settings: savedSettings });
/** End of today in India: a follow-up "today" is due all day. */
const endOfTodayIst = (now = new Date()) => {
  const ist = new Date(now.getTime() + 330 * 60_000);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() + 1) - 330 * 60_000);
};
const OPEN_STATUSES = ['NEW', 'CONTACTED', 'DEMO_DONE'];
const CALLBACK_STATUSES = [...OPEN_STATUSES, 'ACCOUNT_CREATED'];
const PAGE = 25;

// Keep contact details out of URLs and browser history. The public form has
// its own mail and Explore workflow, neither of which belongs to staff entry.
const fields = leadFields(false);
const contact = { email: fields.email, phone: fields.phone };
const findLead = z.strictObject(contact).superRefine(needsContact);
const addLead = z.strictObject({
  ...contact,
  name: text('the contact’s name', 2, 120),
  company: text('the company name', 2, 160),
  apps: z.array(z.enum(['accounting', 'payroll', 'people', 'attendance'])).max(4).default([]),
  users: fields.users,
  note: z.string().trim().max(1000).optional(),
  followUp: z.iso.date().optional(),
  reviewed: z.array(z.string().min(1).max(64)).max(25).default([]),
}).superRefine(needsContact);
const contactMatches = (db: PlatformDb, { email, phone }: z.infer<typeof findLead>) =>
  db.demoRequest.findMany({
    where: { OR: [...(email ? [{ email }] : []), ...(phone ? [{ phone }] : [])] },
    select: { id: true, name: true, company: true, email: true, phone: true, status: true, assignedToUserId: true, createdAt: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 26,
  });
const leadRoles = ['SALES', 'SUPPORT', 'BILLING'] as const;
const leadWriters = requireOperatorRole(...leadRoles);
const hostRoles = ['SUPER_ADMIN', ...leadRoles];
opsDemoRequestsRouter.post('/ops/demo-requests/find', leadWriters, (req, res) =>
  outsideTenant('ops: check existing leads', async () => {
    const parsed = findLead.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    const rows = await contactMatches(platformPrisma, parsed.data);
    res.json({ matches: await withOwners(rows.slice(0, 25)), more: rows.length > 25 });
  }),
);

opsDemoRequestsRouter.post('/ops/demo-requests', leadWriters, requireOperatorStepUp, (req, res) =>
  outsideTenant('ops: add a lead from a conversation', async () => {
    const parsed = addLead.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    const { email, phone, name, company, apps, users, note, followUp, reviewed } = parsed.data;
    const followUpAt = followUp ? new Date(followUp + 'T00:00:00+05:30') : null;
    if (followUpAt && +followUpAt < +endOfTodayIst() - DAY) return res.status(400).json({ error: 'Choose today or a later date in India.' });
    const operatorUserId = req.auth!.userId;
    const result = await platformPrisma.$transaction(async tx => {
      // Staff may enter just one of the two contacts. Always lock email
      // before phone so overlapping submissions wait in the same order.
      for (const value of [email, phone]) {
        if (value) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'ops-lead:' + value}, 0))`;
      }
      const matches = await contactMatches(tx, parsed.data);
      const key = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
      if (matches.some(m => !reviewed.includes(m.id) || key(m.company) === key(company))) return { matches };
      const row = await tx.demoRequest.create({
        data: { name, company, email, phone, apps: [...new Set(apps)], users, note: note || null, followUpAt,
          assignedToUserId: operatorUserId, source: 'staff', sourceDetail: { channel: 'staff' } },
        select: { id: true },
      });
      await tx.operatorAuditEvent.create({ data: {
        operatorUserId, action: 'DEMO_LEAD_CREATED', ip: clientIp(req) ?? null,
        userAgent: req.headers['user-agent']?.slice(0, 300) ?? null,
        detail: { demoRequestId: row.id, followUp: followUp ?? null },
      } });
      return row;
    });
    if ('matches' in result) return res.status(409).json({
      error: 'Check the matching leads before continuing.', code: 'LEAD_MATCH',
      matches: await withOwners(result.matches.slice(0, 25)), more: result.matches.length > 25,
    });
    res.status(201).json(result);
  }),
);

// Keep personal preferences separate from lead data. Never accept a staff ID or role from the browser.
opsDemoRequestsRouter.get('/ops/demo-requests/views', leadWriters, (req, res) =>
  outsideTenant('ops: read my demo views', async () => {
    res.set('Cache-Control', 'private, no-store');
    const owner = { userId: req.auth!.userId, role: res.locals.operatorRole };
    const row = await platformPrisma.operatorDemoViews.findUnique({ where: { userId_role: owner } });
    res.json(row ? { revision: row.revision, settings: savedSettings.parse(row.settings) }
      : { revision: 0, settings: { views: [], pinned: null } });
  }),
);

opsDemoRequestsRouter.put('/ops/demo-requests/views', leadWriters, requireOperatorStepUp, (req, res) =>
  outsideTenant('ops: update my demo views', async () => {
    const parsed = saveSettings.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Check the view names, dates and columns. Use a different name for each view.' });
    const { settings, revision } = parsed.data;
    const owner = { userId: req.auth!.userId, role: res.locals.operatorRole };
    const saved = await platformPrisma.$transaction(async tx => {
      const changed = revision === 0
        ? await tx.operatorDemoViews.createMany({ data: [{ ...owner, settings }], skipDuplicates: true })
        : await tx.operatorDemoViews.updateMany({ where: { ...owner, revision }, data: { settings, revision: { increment: 1 } } });
      if (!changed.count) return false;
      await tx.operatorAuditEvent.create({ data: { operatorUserId: owner.userId, action: 'DEMO_VIEWS_CHANGED',
        detail: { count: settings.views.length, hasDefault: Boolean(settings.pinned), revision: revision + 1 } } });
      return true;
    });
    if (!saved) return res.status(409).json({ error: 'Your saved views changed in another window. Reload them and try again.' });
    res.json({ revision: revision + 1, settings });
  }),
);

function demoFilters(filters: z.infer<typeof listQuery>, me: string) {
  const { status = 'all', view = 'all', source, dateBy, from, to } = filters;
  const checkedAt = new Date();
  const dueBy = endOfTodayIst(checkedAt);
  const dayStart = (date: string) => new Date(date + 'T00:00:00+05:30');
  const bounds = { ...(from ? { gte: dayStart(from) } : {}), ...(to ? { lt: new Date(+dayStart(to) + DAY) } : {}) };
  const range = !from && !to ? {} : dateBy === 'demo' ? { demoAt: bounds } : dateBy === 'followUp'
    ? { followUpAt: bounds } : { createdAt: bounds };
  const active = { status: { in: OPEN_STATUSES } };
  const callback = { status: { in: CALLBACK_STATUSES }, followUpAt: { not: null } };
  const scheduled = { demoAt: { not: null } };
  const subsets = {
    all: {},
    mine: { assignedToUserId: me, OR: [active, scheduled, callback] },
    unassigned: { OR: [active, callback], assignedToUserId: null },
    scheduled,
    due: { ...callback, followUpAt: { lt: dueBy } },
    mineOverdue: { ...callback, assignedToUserId: me, followUpAt: { lt: new Date(+dueBy - DAY) } },
    minePast: { assignedToUserId: me, demoAt: { lt: checkedAt } },
  };
  const byStatus = status === 'all' ? {} : { status };
  const bySource = source ? { source } : {};
  const where = { AND: [range, subsets[view], byStatus, bySource] };
  const sort = view === 'scheduled' || view === 'minePast' ? { demoAt: 'asc' as const }
    : view === 'due' || view === 'mineOverdue' ? { followUpAt: 'asc' as const } : { createdAt: 'desc' as const };
  return { where, sort, checkedAt, range, byStatus, bySource, subsets, view };
}

const exportQuery = z.strictObject({
  ...listQuery.shape,
  expected: z.number().int().min(1).max(5000),
  hidden: hiddenColumns,
}).omit({ page: true }).refine(validRange);

// Re-evaluate relative dates and staff scope. Return only the visible contact
// and list fields. The audit records the scope without copying lead details.
opsDemoRequestsRouter.post('/ops/demo-requests/export', leadWriters, requireOperatorStepUp, (req, res) =>
  outsideTenant('ops: export demo requests', async () => {
    res.set('Cache-Control', 'private, no-store');
    const parsed = exportQuery.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Check the filters and choose up to 5,000 requests.' });
    const { expected, hidden, ...filters } = parsed.data;
    const operatorUserId = req.auth!.userId;
    const { where, sort, view } = demoFilters(filters, operatorUserId);
    const rows = await platformPrisma.$transaction(async tx => {
      if (await tx.demoRequest.count({ where }) !== expected) return null;
      const leads = await tx.demoRequest.findMany({
        where, orderBy: [sort, { id: 'asc' }], take: expected,
        select: {
          id: true, updatedAt: true, name: true, email: true, phone: true, company: true, city: true,
          source: true, status: true, followUpAt: true, demoAt: true, demoMinutes: true,
          createdAt: !hidden.includes('date'), apps: !hidden.includes('apps'), companySize: !hidden.includes('size'),
          users: !hidden.includes('users'), assignedToUserId: !hidden.includes('owner'),
        },
      });
      const named = await withOwners(leads, tx);
      await tx.operatorAuditEvent.create({ data: {
        operatorUserId, action: 'DEMO_LIST_EXPORTED', detail: {
          ...filters, view, source: Boolean(filters.source), hidden, rows: leads.length,
        },
      } });
      return named.map(({ email, phone, assignedToUserId, assignedToName, followUpAt, ...lead }) => ({
        ...lead, contact: email || phone,
        ...(!hidden.includes('owner') && { assignedToName }),
        followUpAt: CALLBACK_STATUSES.includes(lead.status) ? followUpAt : null,
      }));
    }, { isolationLevel: 'RepeatableRead' });
    if (!rows) return res.status(409).json({ error: 'The list changed. Refresh and check it again.' });
    res.json({ rows });
  }),
);

/** Every request, newest first, by status. */
opsDemoRequestsRouter.get('/ops/demo-requests', (req, res) =>
  outsideTenant('ops: demo requests', async () => {
    const parsed = listQuery.safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ error: 'Those filters are not right. Clear them and try again.' });
    const { page = 0 } = parsed.data;
    const { where, sort, checkedAt, range, byStatus, bySource, subsets, view } = demoFilters(parsed.data, req.auth!.userId);
    const count = (key: keyof typeof subsets) => platformPrisma.demoRequest.count({ where: { AND: [range, byStatus, bySource, subsets[key]] } });
    const byState = platformPrisma.demoRequest.groupBy({ by: ['status'], _count: true, where: { AND: [range, bySource, subsets[view]] } });
    const byOrigin = platformPrisma.demoRequest.groupBy({ by: ['source'], _count: true, where: { source: { not: null }, AND: [range, byStatus, subsets[view]] } });
    // Each menu shows counts within the other filters. Read one snapshot for totals and rows.
    const [total, rows, counts, due, mine, unassigned, appointments, mineOverdue, minePast, sources] = await platformPrisma.$transaction([
      platformPrisma.demoRequest.count({ where }),
      platformPrisma.demoRequest.findMany({ where, orderBy: [sort, { id: 'asc' }], skip: page * PAGE, take: PAGE }),
      byState,
      count('due'), count('mine'), count('unassigned'), count('scheduled'), count('mineOverdue'), count('minePast'),
      byOrigin,
    ], { isolationLevel: 'RepeatableRead' });
    res.json({
      total,
      page,
      pageSize: PAGE,
      counts: Object.fromEntries(counts.map((c) => [c.status, Number(c._count) || 0])),
      checkedAt,
      views: { due, mine, unassigned, scheduled: appointments, mineOverdue, minePast },
      sources: sources.map((x) => ({ source: x.source, count: Number(x._count) || 0 })).sort((a, b) => b.count - a.count),
      requests: (await withOwners(rows)).map(shape),
    });
  }),
);

/** Who a lead can be given to: CLOR staff who can act (not read-only). Before /:id so "team" is not read as an id. */
opsDemoRequestsRouter.get('/ops/demo-requests/team', (req, res) =>
  outsideTenant('ops: demo request team', async () => {
    const owners = operatorUserIds();
    const staff = await platformPrisma.user.findMany({
      where: {
        isActive: true, totpEnabledAt: { not: null },
        OR: [{ id: { in: [...owners] } }, { platformOperator: { active: true, role: { in: hostRoles } } }],
      },
      select: { id: true, fullName: true, email: true, platformOperator: { select: { role: true } } },
    });
    res.set('Cache-Control', 'private, no-store');
    res.json({ me: req.auth!.userId, team: staff.map(s => ({
      userId: s.id, name: s.fullName || s.email, role: owners.has(s.id) ? 'SUPER_ADMIN' : s.platformOperator?.role,
    })).sort((a, b) => a.name.localeCompare(b.name)) });
  }),
);

const unavailableHost = { code: 'DEMO_HOST_UNAVAILABLE', error: 'This person cannot take new work. Choose another team member and save the request first.' };

// Serialize bookings even for a host with no slots. Keep access stable until the handover commits.
async function lockDemoHost(tx: PlatformDb, host: string) {
  const users = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "User" WHERE id = ${host} AND "isActive" AND "totpEnabledAt" IS NOT NULL FOR NO KEY UPDATE`;
  if (!users.length) return false;
  if (operatorUserIds().has(host)) return true;
  const staff = await tx.$queryRaw<{ userId: string }[]>`
    SELECT "userId" FROM "PlatformOperator"
    WHERE "userId" = ${host} AND active AND role = ANY(${hostRoles}::text[]) FOR SHARE`;
  return staff.length > 0;
}

async function overlapsDemo(tx: PlatformDb, id: string, host: string, demoAt: Date, demoMinutes: number) {
  const others = await tx.demoRequest.findMany({
    where: { id: { not: id }, assignedToUserId: host, demoAt: {
      gt: new Date(+demoAt - 120 * 60000), lt: new Date(+demoAt + demoMinutes * 60000),
    } },
    select: { demoAt: true, demoMinutes: true },
  });
  return others.some((other) => other.demoAt && +other.demoAt + (other.demoMinutes ?? 0) * 60000 > +demoAt);
}

// Compare on demand, then re-read both systems before accepting a direction.
// Never hold a database lock during an external request.
opsDemoRequestsRouter.post('/ops/demo-requests/:id/google-calendar', requireOperatorRole('SUPER_ADMIN'), requireOperatorStepUp,
  (req, res) => outsideTenant('ops: synchronise one reviewed demo time', async () => {
    res.set('Cache-Control', 'private, no-store');
    const input = syncInput.safeParse(req.body);
    if (!input.success) return res.status(400).json({ error: 'Compare this booking before choosing a time.' });
    const id = String(req.params.id);
    const operator = req.auth!.userId;
    const changed = () => new DraftError(409, 'The booking or calendar changed. Refresh and compare again.');
    try {
      const revision = await requireEnabled();
      const where = { id, updatedAt: new Date(input.data.updatedAt), provisioningAt: null };
      const row = await platformPrisma.demoRequest.findFirst({ where, select: {
        updatedAt: true, demoAt: true, demoMinutes: true, assignedToUserId: true, status: true,
      } });
      if (!row?.demoAt || !row.demoMinutes || !row.assignedToUserId || row.status === 'NOT_A_FIT' || +row.demoAt <= Date.now())
        throw changed();
      const { demoAt, demoMinutes, assignedToUserId: host } = row;
      const { comparison, push } = await compareGoogleDemo({ id, updatedAt: row.updatedAt, demoAt, demoMinutes }, revision, operator);
      if (revision !== await requireEnabled() || !await platformPrisma.demoRequest.count({ where })) throw changed();
      if (input.data.action === 'compare') return res.json(comparison);
      if (comparison.review !== input.data.review || comparison.matches) throw changed();
      if (input.data.action === 'push') {
        await push();
        await audit(req, 'DEMO_GOOGLE_SYNC', {}, { demoRequestId: id, at: demoAt, minutes: demoMinutes });
        if (!await platformPrisma.demoRequest.count({ where })) throw changed();
        return res.json({ synced: 'push' });
      }
      const { google } = comparison;
      if (!google || Date.parse(google.at) <= Date.now()) throw changed();
      const next = new Date(google.at);
      await platformPrisma.$transaction(async tx => {
        if ((await lockAssistants(tx))?.updatedAt.toISOString() !== revision || !await lockDemoHost(tx, host)) throw changed();
        if (await overlapsDemo(tx, id, host, next, google.minutes))
          throw new DraftError(409, 'The host already has another demo at the Google time.');
        const result = await tx.demoRequest.updateMany({ where: { ...where, assignedToUserId: host, demoAt, demoMinutes },
          data: { demoAt: next, demoMinutes: google.minutes, updatedAt: new Date(Math.max(Date.now(), +row.updatedAt + 1)) } });
        if (!result.count) throw changed();
        await audit(req, 'DEMO_APPOINTMENT', {}, { demoRequestId: id, previous: demoAt, at: next,
          minutes: google.minutes, completed: false, host, source: 'google-calendar' }, { tx });
      });
      return res.json({ synced: 'pull' });
    } catch (error) {
      if (error instanceof DraftError) return res.status(error.status).json({ error: error.message });
      throw error;
    }
  }));

async function matchingTrial(email: string) {
  const signup = await platformPrisma.trialSignup.findFirst({
    where: { email: email.trim().toLowerCase(), status: 'CONFIRMED', accountId: { not: null } },
    select: { accountId: true, ownerUserId: true }, orderBy: { confirmedAt: 'desc' },
  });
  if (!signup?.accountId || !signup.ownerUserId) return null;
  const account = await platformPrisma.account.findFirst({
    where: { id: signup.accountId, users: { some: { id: signup.ownerUserId, email: { equals: email, mode: 'insensitive' } } } },
    select: { id: true, name: true, code: true },
  });
  return account ? { account, ownerUserId: signup.ownerUserId } : null;
}

opsDemoRequestsRouter.post('/ops/demo-requests/:id/link-trial', requireOperatorRole('SALES', 'BILLING'), requireOperatorStepUp, (req, res) =>
  outsideTenant('ops: link verified trial to demo', async () => {
    const id = String(req.params.id);
    const p = z.object({ accountId: z.string().min(1), reason: z.string().trim().min(3).max(500) }).strict().safeParse(req.body);
    if (!p.success) return res.status(400).json({ error: 'Confirm the account and explain how you checked it.' });
    const { accountId, reason } = p.data;
    const r = await platformPrisma.demoRequest.findUnique({ where: { id } });
    if (!r) return res.status(404).json({ error: 'No such request' });
    if (r.trialLinkedAt && r.accountId === accountId) return res.json({ linked: true });
    const match = !r.accountId && r.email ? await matchingTrial(r.email) : null;
    if (!match || match.account.id !== accountId)
      return res.status(409).json({ error: 'The account no longer matches this request. Check the company again.' });
    const { ownerUserId } = match;
    if (!ownerUserId || !(await platformPrisma.accountMembership.findFirst({ where: { accountId, userId: ownerUserId, status: 'ACTIVE', role: 'OWNER' } })) ||
        !(await platformPrisma.subscription.findFirst({ where: { accountId, status: 'trialing' } })))
      return res.status(409).json({ error: 'Check the current owner and subscription with Billing before continuing.' });
    try {
      const now = new Date();
      const saved = await platformPrisma.demoRequest.updateMany({
        where: { id, updatedAt: r.updatedAt, accountId: null, provisioningAt: null, status: { not: 'NOT_A_FIT' } },
        data: { accountId, ownerUserId, status: 'ACCOUNT_CREATED', trialLinkedAt: now, statusChangedAt: now, statusChangedByUserId: req.auth!.userId },
      });
      if (!saved.count) return res.status(409).json({ error: 'The request changed. Open it again before linking.' });
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002') return res.status(409).json({ error: 'Another request is already linked to this account.' });
      throw e;
    }
    await audit(req, 'DEMO_TRIAL_LINKED', { accountId }, { demoRequestId: id, reason }, { customerLog: false });
    res.json({ linked: true });
  }),
);

// A setup link names an active company. No invitation, access grant or
// customer session is created. Derive the account solely from the linked lead.
opsDemoRequestsRouter.get('/ops/demo-requests/:id/setup', requireOperatorRole('SALES', 'BILLING'), (req, res) =>
  outsideTenant('ops: prepare company setup instructions', async () => {
    res.setHeader('Cache-Control', 'private, no-store');
    const lead = await platformPrisma.demoRequest.findUnique({
      where: { id: String(req.params.id) }, select: { status: true, accountId: true },
    });
    if (lead?.status !== 'ACCOUNT_CREATED' || !lead.accountId)
      return res.status(409).json({ error: 'Confirm the account on this request before preparing setup instructions.' });
    const [account, access] = await Promise.all([
      platformPrisma.account.findUnique({
        where: { id: lead.accountId },
        select: { suspendedAt: true, orgs: { where: { archivedAt: null }, orderBy: [{ name: 'asc' }, { code: 'asc' }],
          select: { id: true, name: true, code: true } } },
      }),
      appAccess(lead.accountId),
    ]);
    const apps = access.entitledApps.filter(isSellableApp).sort();
    if (!account || account.suspendedAt || !access.inGoodStanding || !apps.length ||
        (access.status !== 'trialing' && access.status !== 'active')) {
      return res.status(409).json({ error: 'Setup is unavailable. Ask Billing to check the current subscription and account access.' });
    }
    const eligible = account.orgs.filter(org => isDisplayCode(org.code));
    // The plan can include apps that a company has turned off. Use the
    // same effective switches as the Admin Centre assignment checklist.
    const enabled = await enabledAppsByCompany(lead.accountId, eligible.map(org => org.id));
    const companies = eligible.map(({ id, code, name }) => ({
      code, name, apps: apps.filter(app => enabled.get(id)?.includes(app)),
    }));
    res.json({ accountId: lead.accountId, status: access.status, apps, companies });
  }),
);

/** One request, with what the team did on it. */
opsDemoRequestsRouter.get('/ops/demo-requests/:id', (req, res) =>
  outsideTenant('ops: one demo request', async () => {
    const id = String(req.params.id);
    // Read the quote, its latest decision and any other blocking request from
    // one snapshot. A client may be checking after losing a confirmation.
    const { r, waiting, decision } = await platformPrisma.$transaction(async tx => {
      const r = await tx.demoRequest.findUnique({ where: { id } });
      if (!r?.quoteId || !r.quote || !r.accountId) return { r, waiting: null, decision: null };
      const now = new Date();
      const waiting = r.quoteConvertedAt ? null : await waitingFor(r.accountId, tx, now);
      const last = canReviewTrialQuote(res.locals.operatorRole) ? await tx.opsApproval.findFirst({
        where: { accountId: r.accountId, kind: 'DEAL', payload: { path: ['quoteId'], equals: r.quoteId } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: { id: true, createdAt: true, expiresAt: true, status: true, decidedAt: true },
      }) : null;
      const decision = last && (!r.quoteConvertedAt || last.status === 'APPROVED') ? {
        id: last.id, requestedAt: last.createdAt, expiresAt: last.expiresAt, status: statusOf(last, now), decidedAt: last.decidedAt,
      } : null;
      return { r, waiting, decision };
    }, { isolationLevel: 'RepeatableRead' });
    if (!r) return res.status(404).json({ error: 'No such request' });
    res.setHeader('Cache-Control', 'private, no-store');
    const events = await platformPrisma.operatorAuditEvent.findMany({ where: { detail: { path: ['demoRequestId'], equals: id } }, orderBy: { at: 'desc' }, take: 50 });
    const people = await platformPrisma.user.findMany({ where: { id: { in: [...new Set(events.map((e) => e.operatorUserId))] } }, select: { id: true, fullName: true } });
    const who = new Map(people.map((p) => [p.id, p.fullName]));
    const account = r.accountId ? await platformPrisma.account.findUnique({ where: { id: r.accountId }, select: { id: true, name: true, code: true } }) : null;
    const pass = await platformPrisma.explorePass.findFirst({ where: { demoRequestId: id }, orderBy: { createdAt: 'desc' } });
    // Staff may check a trial against this enquiry. An email match alone never associates the records.
    const trialAccount = !r.accountId && r.email ? (await matchingTrial(r.email))?.account ?? null : null;
    const saved = r.quote as SavedQuote | null;
    const quote = saved && r.quoteId ? { ...saved, id: r.quoteId, convertedAt: r.quoteConvertedAt,
      expired: expired(saved.validThrough), pending: Boolean(waiting), approvalId: waiting?.id ?? null, decision,
      otherPending: Boolean(waiting && canReviewTrialQuote(res.locals.operatorRole) && waiting.id !== decision?.id) } : null;
    const daysBySelection = r.accountId || trialAccount ? null : trialLengths(await publishedPlans());
    const [withName] = await withOwners([r]);
    res.json({ ...(res.locals.operatorRole === 'SUPER_ADMIN' && hasDemoCalendar() && { googleCalendar: true }), request: shape(withName), account, trialAccount, trialLinkedAt: r.trialLinkedAt, quote, daysBySelection, explore: passSummary(pass), history: events.map((e) => ({ id: e.id, action: e.action, at: e.at, operatorName: who.get(e.operatorUserId) || null, detail: e.detail })) });
  }),
);

const callbackBody = z.strictObject({
  reviewedAt: z.string().datetime({ offset: true }),
  outcome: z.enum(['REACHED', 'NO_ANSWER', 'CLOSED']),
  next: z.iso.date().nullable(),
  note: z.string().trim().max(500).optional(),
});

// Recording a call changes only this request. Keep appointments and billing
// work separate and commit the staff history and next date together.
opsDemoRequestsRouter.post('/ops/demo-requests/:id/callback', leadWriters, requireOperatorStepUp, (req, res) =>
  outsideTenant('ops: record demo callback', async () => {
    const parsed = callbackBody.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Check the call result, note and next date.' });
    const { reviewedAt, outcome, next, note } = parsed.data;
    const id = String(req.params.id);
    const followUpAt = next ? new Date(next + 'T00:00:00+05:30') : null;
    if ((outcome === 'CLOSED' && next) || (outcome === 'NO_ANSWER' && !next) ||
      (followUpAt && +followUpAt < +endOfTodayIst() - DAY)) {
      return res.status(400).json({ error: 'For another call, choose today or later in India. Leave the date empty when closing.' });
    }
    const saved = await platformPrisma.$transaction(async tx => {
      const r = await tx.demoRequest.findUnique({ where: { id } });
      if (!r?.followUpAt || !CALLBACK_STATUSES.includes(r.status) || +r.updatedAt !== Date.parse(reviewedAt)) return null;
      if (followUpAt && r.assignedToUserId && !await lockDemoHost(tx, r.assignedToUserId)) return 'staff';
      const status = outcome === 'REACHED' && r.status === 'NEW' ? 'CONTACTED' : r.status;
      const updatedAt = new Date(Math.max(Date.now(), +r.updatedAt + 1));
      const changed = await tx.demoRequest.updateMany({
        where: { id, status: r.status, updatedAt: r.updatedAt, followUpAt: r.followUpAt, provisioningAt: null },
        data: { followUpAt, updatedAt, ...(status !== r.status && { status, statusChangedAt: updatedAt, statusChangedByUserId: req.auth!.userId }) },
      });
      if (!changed.count) return null;
      await audit(req, 'DEMO_CALLBACK_RECORDED', {}, {
        demoRequestId: id, outcome, previous: r.followUpAt, at: followUpAt, from: r.status, to: status, note: note || undefined,
      }, { tx, customerLog: false });
      return { id, updatedAt, outcome, followUpAt, status };
    });
    if (saved === 'staff') return res.status(400).json(unavailableHost);
    if (!saved) return res.status(409).json({ code: 'REQUEST_CHANGED', error: 'This request changed. Check the latest call history before trying again.' });
    res.json({ callback: saved });
  }),
);

const statusBody = z
  .object({
    assistantRevision: z.string().datetime().optional(),
    status: z.enum(SETTABLE).optional(),
    note: z.string().trim().max(1000).optional().nullable(),
    /** A CLOR staff member's userId, or null for nobody. */
    assignedToUserId: z.string().trim().min(1).max(64).optional().nullable(),
    /** When to call next (an ISO date or date-time), or null for none. */
    followUpAt: z.coerce.date().optional().nullable(),
    reviewedAt: z.string().datetime({ offset: true }).optional(),
    appointment: z.union([
      z.object({
        at: z.string().datetime({ offset: true }).transform((value) => new Date(value)),
        minutes: z.number().int().refine((value) => [15, 30, 45, 60, 90, 120].includes(value)),
      }).strict(),
      z.literal('done'), z.null(),
    ]).optional(),
  })
  .refine((b) => b.status !== undefined || b.note !== undefined || b.assignedToUserId !== undefined || b.followUpAt !== undefined || b.appointment !== undefined, 'Nothing to change.');

/** Move a request along, with a note. */
opsDemoRequestsRouter.patch('/ops/demo-requests/:id', requireOperatorRole('SALES', 'SUPPORT', 'BILLING'), requireOperatorStepUp, (req, res) =>
  outsideTenant('ops: demo request status', async () => {
    const id = String(req.params.id);
    const parsed = statusBody.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message === 'Nothing to change.' ? 'Nothing to change.' : 'Check the status, owner, demo time, duration and follow-up date.' });
    const b = parsed.data;
    const r = await platformPrisma.demoRequest.findUnique({ where: { id } });
    if (!r) return res.status(404).json({ error: 'No such request' });
    const stale = () => res.status(409).json({ error: 'Someone changed this request. Reload it before saving again.', code: 'REQUEST_CHANGED' });
    const host = b.assignedToUserId === undefined ? r.assignedToUserId : b.assignedToUserId;
    const handingOff = host !== r.assignedToUserId;
    const linked = r.status === 'ACCOUNT_CREATED';
    if (linked && b.followUpAt !== undefined && !b.reviewedAt) return stale();
    if (linked && b.status !== undefined) return res.status(409).json({ error: 'The account is made. Its status stays closed.', code: 'ACCOUNT_CREATED' });
    if (b.reviewedAt ? Date.parse(b.reviewedAt) !== r.updatedAt.getTime()
      : b.appointment !== undefined || (handingOff && r.assignedToUserId) || (r.demoAt && b.status !== undefined)) return stale();
    const booking = typeof b.appointment === 'object' ? b.appointment : null;
    // A manager confirmation reserves a new demo only. Keep the regular
    // staff editor independent of assistant permissions and pause state.
    if (b.assistantRevision) {
      if (res.locals.operatorRole !== 'SUPER_ADMIN') return res.status(403).json({ error: 'Owner access required.' });
      if (!booking || !host || !b.reviewedAt || b.note !== undefined || b.status !== undefined)
        return res.status(400).json({ error: 'Review the demo time and host.' });
      // The checked option on the review screen reserves one callback date
      // together with the slot. Existing callbacks must be edited separately.
      if (b.followUpAt !== undefined) {
        const end = new Date(+booking.at + booking.minutes * 60000);
        const due = new Date(addDays(istDate(end), 1) + 'T00:00:00+05:30');
        if (r.followUpAt || !b.followUpAt || +b.followUpAt !== +due)
          return res.status(400).json({ error: 'Check the next-day follow-up before booking.' });
      }
      if (r.demoAt || r.accountId || r.quoteId || !OPEN_STATUSES.includes(r.status) ||
          (r.assignedToUserId && r.assignedToUserId !== req.auth!.userId) || !salesContext(r)) return stale();
    }
    if (b.appointment === 'done' && b.status === 'NOT_A_FIT')
      return res.status(400).json({ error: 'Choose one outcome for this appointment.' });
    const completed = b.appointment === 'done' || (b.status === 'DEMO_DONE' && r.status !== 'DEMO_DONE' && Boolean(r.demoAt));
    const status = completed && !linked ? 'DEMO_DONE' : b.status ?? r.status;
    if (booking && (status === 'NOT_A_FIT' || completed || booking.at.getTime() <= Date.now() || booking.at.getSeconds() || booking.at.getMilliseconds()))
      return res.status(400).json({ error: 'Choose a future date and time on an open request or linked account.' });
    if (b.appointment === 'done' && !r.demoAt) return stale();
    const clear = completed || status === 'NOT_A_FIT' || b.appointment === null;
    const demoAt = clear ? null : booking?.at ?? r.demoAt;
    const demoMinutes = clear ? null : booking?.minutes ?? r.demoMinutes;
    if (demoAt && !host) return res.status(400).json({ error: 'Choose who will run the demo before saving it.' });
    const followUpAt = status === 'NOT_A_FIT' ? null : b.followUpAt === undefined ? r.followUpAt : b.followUpAt;
    const moved = status !== r.status;
    const result = await platformPrisma.$transaction(async (tx) => {
      if (b.assistantRevision && (await lockAssistants(tx))?.updatedAt.toISOString() !== b.assistantRevision) return 'stale';
      const newCall = followUpAt && followUpAt.getTime() !== r.followUpAt?.getTime();
      if (host && (handingOff || booking || newCall)) {
        if (!await lockDemoHost(tx, host)) return 'staff';
        if ((handingOff || booking) && demoAt && demoMinutes) {
          if (await overlapsDemo(tx, id, host, demoAt, demoMinutes)) return 'overlap';
        }
      }
      const claimed = await tx.demoRequest.updateMany({
        where: { id, status: r.status, updatedAt: r.updatedAt, provisioningAt: null },
        data: {
          note: b.note === undefined ? r.note : b.note || null,
          assignedToUserId: host, status, demoAt, demoMinutes, followUpAt,
          ...(moved ? { statusChangedAt: new Date(), statusChangedByUserId: req.auth!.userId } : {}),
          updatedAt: new Date(Math.max(Date.now(), +r.updatedAt + 1)),
        },
      });
      if (!claimed.count) return 'stale';
      return tx.demoRequest.findUniqueOrThrow({ where: { id } });
    });
    if (result === 'staff') return res.status(400).json(unavailableHost);
    if (result === 'overlap') return res.status(409).json({ error: 'That person has another demo at this time. Choose a different host or time.', code: 'DEMO_OVERLAP' });
    if (result === 'stale') return stale();
    const row = result;
    const [withName] = await withOwners([row]);
    if (moved || row.note !== r.note) await audit(req, 'DEMO_REQUEST_STATUS', {}, { demoRequestId: id, from: r.status, to: row.status, note: row.note || undefined });
    if (handingOff) await audit(req, 'DEMO_REQUEST_ASSIGNED', {}, { demoRequestId: id, from: r.assignedToUserId, to: row.assignedToUserId, hostName: withName.assignedToName });
    if (row.followUpAt?.getTime() !== r.followUpAt?.getTime()) await audit(req, 'DEMO_REQUEST_FOLLOW_UP', {}, { demoRequestId: id, at: row.followUpAt });
    if (demoAt?.getTime() !== r.demoAt?.getTime() || demoMinutes !== r.demoMinutes)
      await audit(req, 'DEMO_APPOINTMENT', {}, { demoRequestId: id, previous: r.demoAt, at: demoAt, minutes: demoMinutes, completed, host,
        ...(b.assistantRevision && { source: 'ai-manager' }) });
    res.json({ ...(b.assistantRevision && hasDemoCalendar() && { googleCalendar: true }), request: shape(withName) });
  }),
);

const closedRequest = { error: 'This request is closed. Change its status and save before continuing.', code: 'REQUEST_CLOSED' };
const createBody = z.object({
  reviewedAt: z.string().datetime({ offset: true }).optional(),
  ownerEmail: z.string().trim().toLowerCase().max(200).email().optional(),
  /* The head office's state: it decides CGST + SGST or IGST on every invoice, and the form asks only for a city. */
  state: z.string().trim().min(2).max(60),
  apps: z.array(z.string()).optional(),
  trialDays: z.number().int().min(1).max(90).optional(),
});

/** What Create account answers, the first time and every time after. */
async function made(r: { accountId: string | null; ownerUserId: string | null }) {
  const [account, owner] = await Promise.all([
    r.accountId ? platformPrisma.account.findUnique({ where: { id: r.accountId }, select: { id: true, name: true, code: true } }) : null,
    r.ownerUserId ? platformPrisma.user.findUnique({ where: { id: r.ownerUserId }, select: { id: true, email: true } }) : null,
  ]);
  return { account, owner };
}

/**
 * Create the account: owner, company with the chosen apps on a trial, and the
 * set-password email. Idempotent: a second click, or a second operator, gets
 * the account already made. The claim (provisioningAt) is taken with a
 * conditional update, so two at once cannot both start.
 */
opsDemoRequestsRouter.post('/ops/demo-requests/:id/create-account', requireOperatorRole('SALES', 'BILLING'), requireOperatorStepUp, (req: Request, res) =>
  outsideTenant('ops: create an account from a demo request', async () => {
    const id = String(req.params.id);
    const r = await platformPrisma.demoRequest.findUnique({ where: { id } });
    if (!r) return res.status(404).json({ error: 'No such request' });
    if (r.accountId) return res.json({ created: false, ...(await made(r)) });

    if (r.status === 'NOT_A_FIT') return res.status(409).json(closedRequest);
    const changed = () => res.status(409).json({ error: 'The request changed. Reload it and review the trial again.', code: 'REQUEST_CHANGED' });
    const parsed = createBody.safeParse(req.body);
    if (!parsed.success || !deriveStateCodeFromInput(parsed.data.state)) return res.status(400).json({ error: 'Choose the state of their head office.', code: 'STATE_REQUIRED' });
    if (parsed.data.reviewedAt && Date.parse(parsed.data.reviewedAt) !== +r.updatedAt) return changed();
    const ownerEmail = r.email || parsed.data.ownerEmail;
    if (!ownerEmail) return res.status(400).json({ error: 'Enter the owner’s email to create the account.', code: 'EMAIL_REQUIRED' });
    const apps = withImplied(parsed.data.apps ? [...new Set(parsed.data.apps.map((a) => APP_OF[String(a).toLowerCase()]).filter(Boolean))] : r.apps);
    if (!apps.length) return res.status(400).json({ error: 'Choose at least one app.', code: 'NO_APPS' });

    // A staff member can explicitly select a different duration for an assisted trial.
    const trialDays = parsed.data.trialDays ?? (await trialOffer(apps)).trialDays;
    if (!trialDays) return res.status(400).json({ error: 'Choose the trial length for this account.', code: 'TRIAL_DAYS_REQUIRED' });

    /* Stale after ten minutes: a crash halfway does not lock the request for ever. */
    const stale = new Date(Date.now() - 10 * 60_000);
    const claim = await platformPrisma.demoRequest.updateMany({
      where: { id, accountId: null, status: r.status, updatedAt: r.updatedAt, OR: [{ provisioningAt: null }, { provisioningAt: { lt: stale } }] },
      data: { provisioningAt: new Date() },
    });
    if (!claim.count) {
      const now = await platformPrisma.demoRequest.findUnique({ where: { id }, select: { accountId: true, ownerUserId: true, provisioningAt: true, status: true } });
      if (now?.accountId) return res.json({ created: false, ...(await made(now)) });
      if (now?.status === 'NOT_A_FIT') return res.status(409).json(closedRequest);
      if (!now?.provisioningAt) return changed();
      return res.status(409).json({ error: 'Somebody is creating this account right now. Look again in a minute.', code: 'IN_PROGRESS' });
    }

    const trialEndsAt = new Date(Date.now() + trialDays * DAY);
    let result;
    try {
      result = await provisionAccount({
        ownerName: r.name,
        ownerEmail,
        companyName: r.company,
        state: parsed.data.state,
        plan: { apps, status: 'trialing', trialEndsAt },
        /* requestedApp: the app the owner came for (the form puts the product page's app first), for the shell to open (roadmap item 5). */
        profile: { requestedApp: r.apps.find((a) => apps.includes(a)) || apps[0], city: r.city, companySize: r.companySize, expectedUsers: r.users, source: 'demo-request' },
        ip: clientIp(req),
        actor: 'a CLOR operator',
      });
    } catch (e) {
      await platformPrisma.demoRequest.update({ where: { id }, data: { provisioningAt: null } });
      if (e instanceof ProvisionError || e instanceof QuotaBusyError) return res.status(e.status).json({ error: e.message, code: e.code });
      throw e;
    }
    await platformPrisma.demoRequest.update({
      where: { id },
      data: { email: ownerEmail, accountId: result.account.id, ownerUserId: result.user.id, status: 'ACCOUNT_CREATED', statusChangedAt: new Date(), statusChangedByUserId: req.auth!.userId, provisioningAt: null },
    });
    await audit(req, 'DEMO_ACCOUNT_CREATED', { accountId: result.account.id, userId: result.user.id }, { demoRequestId: id, apps, trialDays, state: parsed.data.state });
    res.status(201).json({ created: true, ...(await made({ accountId: result.account.id, ownerUserId: result.user.id })) });
  }),
);

/* ------------------------------------------------------------- explore */

/**
 * The request's Explore pass (services/explore.ts): Resend mails a new link
 * (the old one stops working; a pass that had ended or run out opens for
 * another 14 days), End access stops the link and ends every session it
 * opened. Support or billing, with step-up, on the record like the rest.
 * A request from before Explore has no pass: Resend makes its first.
 */
opsDemoRequestsRouter.post('/ops/demo-requests/:id/explore/resend', requireOperatorRole('SALES', 'SUPPORT', 'BILLING'), requireOperatorStepUp, (req, res) =>
  outsideTenant('ops: resend an Explore link', async () => {
    const id = String(req.params.id);
    const r = await platformPrisma.demoRequest.findUnique({ where: { id } });
    if (!r) return res.status(404).json({ error: 'No such request' });
    if (r.status === 'NOT_A_FIT') return res.status(409).json(closedRequest);
    if (!r.email) return res.status(400).json({ error: 'An email is needed to send an Explore link.' });
    const existing = await platformPrisma.explorePass.findFirst({ where: { demoRequestId: id }, orderBy: { createdAt: 'desc' }, select: { id: true } });
    let pass;
    let reopened = false;
    if (existing) {
      const done = await resendExplorePass(existing.id, r.name, r.apps);
      pass = done?.pass;
      reopened = Boolean(done?.reopened);
    } else {
      pass = (await issueExplorePass({ demoRequestId: id, email: r.email, name: r.name, apps: r.apps })).pass;
    }
    await audit(req, 'EXPLORE_RESENT', {}, { demoRequestId: id, explorePassId: pass?.id, reopened, first: !existing });
    res.json({ explore: passSummary(pass) });
  }),
);

opsDemoRequestsRouter.post('/ops/demo-requests/:id/explore/end', requireOperatorRole('SALES', 'SUPPORT', 'BILLING'), requireOperatorStepUp, (req, res) =>
  outsideTenant('ops: end an Explore link', async () => {
    const id = String(req.params.id);
    const existing = await platformPrisma.explorePass.findFirst({ where: { demoRequestId: id }, orderBy: { createdAt: 'desc' }, select: { id: true } });
    if (!existing) return res.status(404).json({ error: 'This request has no Explore link.' });
    const done = await endExplorePass(existing.id, req.auth!.userId);
    await audit(req, 'EXPLORE_ENDED', {}, { demoRequestId: id, explorePassId: existing.id, sessionsEnded: done?.sessionsEnded ?? 0 });
    res.json({ explore: passSummary(done?.pass), sessionsEnded: done?.sessionsEnded ?? 0 });
  }),
);
