import { Router } from 'express';
import { tallyJournalXml } from '../services/payroll/tally.js';
import { z } from 'zod';

import { requireAuth } from '../middleware/auth.js';
import { requireTenantContext } from '../middleware/tenantContext.js';
import { authorize, requirePermission } from '../middleware/rbac.js';
import { PermissionAction } from '../constants/enums.js';
import { payrollPrisma } from '../utils/payrollPrisma.js';
import { peoplePrisma, peopleWrite } from '../utils/peoplePrisma.js';
import { accountingFor } from '../services/payroll/accounting/client.js';
import { PAYROLL_MODULE, PAYROLL_RESOURCE, payrollRouteOk } from '../services/payroll/guards.js';
import { PayrollPostingError, previewPosting, postPayrollRun, reversePayrollPosting } from '../services/payroll/posting.js';

/**
 * Payroll into the books, and the look at it beforehand.
 *
 * The preview is not a nicety. Payroll is usually the largest entry a company
 * writes each month, and finance seeing it only after it has been posted is how
 * a misconfigured component becomes a correcting journal. So the entry is shown
 * first, in full, with whatever would stop it.
 */
export const payrollPostingRouter = Router();
payrollPostingRouter.use(requireAuth, requireTenantContext);

const RESOURCE = PAYROLL_RESOURCE.posting;
const TALLY_RUN_STATES = ['APPROVED', 'LOCKED', 'PAID', 'POSTED'];

function requireTallyReady(status: string) {
  if (!TALLY_RUN_STATES.includes(status)) {
    throw new PayrollPostingError('RUN_NOT_APPROVED', 'Approve this payroll run before sending it to Tally or downloading a journal.');
  }
}

const handle = (res: any, e: unknown) => {
  if (e instanceof PayrollPostingError) return res.status(e.status).json({ error: e.message, code: e.code });
  throw e;
};

payrollPostingRouter.get(
  '/orgs/:orgId/payroll/runs/:id/posting-preview',
  requirePermission(PAYROLL_MODULE, PermissionAction.VIEW, RESOURCE),
  async (req, res) => {
    if (!(await payrollRouteOk(req, res))) return;
    const { accountId, orgId } = req.tenant!;
    try {
      const preview = await previewPosting(accountId, orgId, String(req.params.id));
      const canReverse = ['POSTED', 'REVERSING'].includes(preview.alreadyPosted?.status || '')
        && !(await authorize(req, PAYROLL_MODULE, PermissionAction.CREATE, RESOURCE))
        && !(await authorize(req, PAYROLL_MODULE, PermissionAction.APPROVE, PAYROLL_RESOURCE.runs));
      res.json({ preview: { ...preview, canReverse } });
    } catch (e) {
      return handle(res, e);
    }
  }
);

payrollPostingRouter.post(
  '/orgs/:orgId/payroll/runs/:id/post',
  requirePermission(PAYROLL_MODULE, PermissionAction.CREATE, RESOURCE),
  async (req, res) => {
    if (!(await payrollRouteOk(req, res))) return;
    const { accountId, orgId, branchId } = req.tenant!;

    const schema = z.object({ postingDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ error: 'That posting date is not a date.' });

    try {
      const { posting, replayed } = await postPayrollRun({
        accountId,
        orgId,
        branchId,
        userId: req.auth!.userId,
        runId: String(req.params.id),
        postingDate: parsed.data.postingDate,
      });
      res.status(replayed ? 200 : 201).json({
        replayed,
        posting: {
          id: posting.id,
          runId: posting.runId,
          postingDate: posting.postingDate,
          journalEntryId: posting.journalEntryId,
          totalDebit: Number(posting.totalDebit),
          totalCredit: Number(posting.totalCredit),
          status: posting.status,
          postedAt: posting.postedAt,
        },
      });
    } catch (e) {
      return handle(res, e);
    }
  }
);

/**
 * The same entry as Tally import XML (Gateway of Tally → Import Data →
 * Vouchers). Ledger names are CLOR's account names; they must exist in the
 * Tally company by the same name.
 */
payrollPostingRouter.get(
  '/orgs/:orgId/payroll/runs/:id/tally',
  requirePermission(PAYROLL_MODULE, PermissionAction.VIEW, RESOURCE),
  async (req, res) => {
    if (!(await payrollRouteOk(req, res))) return;
    const { accountId, orgId } = req.tenant!;
    try {
      const run = await payrollPrisma.payrollRun.findFirst({ where: { accountId, orgId, id: String(req.params.id) } });
      if (!run) return res.status(404).json({ error: 'No such payroll run.' });
      requireTallyReady(run.status);
      const period = await payrollPrisma.payrollPeriod.findFirst({ where: { id: run.periodId } });
      const preview = await previewPosting(accountId, orgId, run.id);
      if (['REVERSING', 'REVERSED'].includes(preview.alreadyPosted?.status || '')) {
        throw new PayrollPostingError('POSTING_REVERSED', 'Export the original and reversal together from Books.');
      }
      if (!preview.lines.length || !preview.balanced || preview.problems.length) return res.status(400).json({ error: 'The entry must balance with every component mapped before it can go to Tally.' });
      const ledgers = await accountingFor(accountId).getLedgersByIds(orgId, [...new Set(preview.lines.map((l) => l.ledgerAccountId))]);
      const names = new Map(ledgers.map((l) => [l.id, l.name]));
      const date = period?.endDate || new Date().toISOString().slice(0, 10);
      const label = period?.name || date.slice(0, 7);
      const xml = tallyJournalXml({
        date,
        voucherNumber: run.number,
        remoteId: `clor-payroll-${run.id}`,
        narration: `Payroll ${label} (${run.number})`,
        lines: preview.lines.map((l) => ({ ledgerName: names.get(l.ledgerAccountId) || l.ledgerName, debit: l.debit, credit: l.credit })),
      });
      res.json({ filename: `payroll-${run.number.replace(/[^\w.-]+/g, '-')}-tally.xml`, xml, lines: preview.lines.length, totalDebit: preview.totalDebit, totalCredit: preview.totalCredit, balanced: preview.balanced, problems: preview.problems });
    } catch (e) {
      return handle(res, e);
    }
  }
);

/** The same file handed to an on-site connector to post into Tally over its HTTP port. */
payrollPostingRouter.post(
  '/orgs/:orgId/payroll/runs/:id/tally/send',
  requirePermission(PAYROLL_MODULE, PermissionAction.CREATE, RESOURCE),
  async (req, res) => {
    if (!(await payrollRouteOk(req, res))) return;
    const { accountId, orgId } = req.tenant!;
    const agentId = String(req.body?.agentId || '');
    const agent = agentId ? await peoplePrisma.siteAgent.findFirst({ where: { id: agentId, orgId, isActive: true } }) : null;
    if (!agent) return res.status(400).json({ error: 'Choose an on-site connector that is switched on.' });
    let cfg: any = {};
    try {
      cfg = JSON.parse(agent.configJson || '{}');
    } catch {
      cfg = {};
    }
    if (!cfg.tally?.host) return res.status(400).json({ error: `${agent.name} has no Tally address set (Attendance → Integrations → On-site connectors).` });
    try {
      const run = await payrollPrisma.payrollRun.findFirst({ where: { accountId, orgId, id: String(req.params.id) } });
      if (!run) return res.status(404).json({ error: 'No such payroll run.' });
      requireTallyReady(run.status);
      const period = await payrollPrisma.payrollPeriod.findFirst({ where: { id: run.periodId } });
      const preview = await previewPosting(accountId, orgId, run.id);
      if (['REVERSING', 'REVERSED'].includes(preview.alreadyPosted?.status || '')) {
        throw new PayrollPostingError('POSTING_REVERSED', 'Export the original and reversal together from Books.');
      }
      if (!preview.lines.length || !preview.balanced || preview.problems.length) return res.status(400).json({ error: 'The entry must balance with every component mapped before it can go to Tally.' });
      const ledgers = await accountingFor(accountId).getLedgersByIds(orgId, [...new Set(preview.lines.map((l) => l.ledgerAccountId))]);
      const names = new Map(ledgers.map((l) => [l.id, l.name]));
      const date = period?.endDate || new Date().toISOString().slice(0, 10);
      const label = period?.name || date.slice(0, 7);
      const xml = tallyJournalXml({ date, voucherNumber: run.number, remoteId: `clor-payroll-${run.id}`, narration: `Payroll ${label} (${run.number})`, lines: preview.lines.map((l) => ({ ledgerName: names.get(l.ledgerAccountId) || l.ledgerName, debit: l.debit, credit: l.credit })), companyName: cfg.tally.company || undefined });
      const { job, replayed } = await peopleWrite(orgId, async () => {
        await peoplePrisma.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`payroll-tally:${agent.id}:${run.id}`}))`;
        const existing = await peoplePrisma.agentJob.findFirst({
          where: { accountId, orgId, agentId: agent.id, kind: 'TALLY_XML', status: { in: ['PENDING', 'SENT', 'DONE'] }, payloadJson: { contains: `"runId":${JSON.stringify(run.id)}` } },
        });
        if (existing) return { job: existing, replayed: true };
        const created = await peoplePrisma.agentJob.create({ data: { accountId, orgId, agentId: agent.id, kind: 'TALLY_XML', payloadJson: JSON.stringify({ label: `Payroll ${label} → Tally`, xml, runId: run.id }), createdByUserId: req.auth!.userId } });
        return { job: created, replayed: false };
      });
      res.status(replayed ? 200 : 201).json({ job: { id: job.id, status: job.status }, agent: agent.name, replayed });
    } catch (e) {
      return handle(res, e);
    }
  }
);

/** What was posted, and the journal it became. */
payrollPostingRouter.get(
  '/orgs/:orgId/payroll/runs/:id/posting',
  requirePermission(PAYROLL_MODULE, PermissionAction.VIEW, RESOURCE),
  async (req, res) => {
    if (!(await payrollRouteOk(req, res))) return;
    const { accountId, orgId } = req.tenant!;

    const posting = await payrollPrisma.payrollPosting.findFirst({
      where: { accountId, orgId, runId: String(req.params.id) },
      include: { lines: { orderBy: { displayOrder: 'asc' } } },
    });
    if (!posting) return res.json({ posting: null });

    /* The journal as accounting holds it, so the receipt can be checked
       against the books rather than believed. */
    const entry = posting.journalEntryId
      ? await accountingFor(accountId).getJournalEntry(orgId, posting.journalEntryId)
      : null;

    res.json({
      posting: {
        id: posting.id,
        postingDate: posting.postingDate,
        totalDebit: Number(posting.totalDebit),
        totalCredit: Number(posting.totalCredit),
        status: posting.status,
        reversedByEntryId: posting.reversedByEntryId,
        reversedAt: posting.reversedAt,
        postedAt: posting.postedAt,
        journalEntryId: posting.journalEntryId,
        lines: posting.lines.map((l) => ({
          ledgerAccountId: l.ledgerAccountId,
          ledgerName: l.ledgerName,
          debit: Number(l.debit),
          credit: Number(l.credit),
          description: l.description || '',
          costCenterId: l.costCenterId || null,
        })),
      },
      journalEntry: entry,
    });
  }
);

payrollPostingRouter.post(
  '/orgs/:orgId/payroll/runs/:id/posting/reverse',
  requirePermission(PAYROLL_MODULE, PermissionAction.CREATE, RESOURCE),
  requirePermission(PAYROLL_MODULE, PermissionAction.APPROVE, PAYROLL_RESOURCE.runs),
  async (req, res) => {
    if (!(await payrollRouteOk(req, res))) return;
    const parsed = z.object({ date: z.string().date(), reason: z.string().trim().min(1).max(300) }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Enter a valid reversal date and reason.' });
    const { accountId, orgId, branchId } = req.tenant!;
    try {
      const result = await reversePayrollPosting({ accountId, orgId, branchId, runId: String(req.params.id),
        userId: req.auth!.userId, ...parsed.data });
      res.status(result.replayed ? 200 : 201).json(result);
    } catch (error) {
      return handle(res, error);
    }
  }
);
