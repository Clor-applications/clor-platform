import rateLimit from 'express-rate-limit';
import { gstMode, GstError, readGstReturn } from '../services/gstProvider.js';
import { isValidGstinChecksum } from '../utils/gstin.js';
import type { Request, Response, Router } from 'express';
import { z } from 'zod';

import { PermissionAction } from '../constants/enums.js';
import { gstSnapshot } from '../services/gstSnapshot.js';
import { authorize } from '../middleware/rbac.js';
import { KIND_WORD, RETURN_KINDS, ReturnError, registrationFor, checkPeriod, filingProof, recordFiling, returnRegister, setFrequency, withdrawFiling, type ReturnKind } from '../services/compliance/gstReturns.js';

/**
 * Compliance → GST returns. Each return is guarded by its own report's rights
 * in Books: seeing it needs view, recording or withdrawing a filing needs
 * export, the right that makes the file to upload. Mounted inside
 * complianceRouter, so sign-in, company and the Compliance subscription are
 * already checked.
 */
const may = async (req: Request, kind: ReturnKind, action: string) => !(await authorize(req, 'REPORTS', action as never, KIND_WORD[kind]));
const allowed = async (req: Request, action: string) => {
  const ok = await Promise.all(RETURN_KINDS.map((k) => may(req, k, action)));
  return RETURN_KINDS.filter((_, i) => ok[i]);
};
const no = (res: Response, what: string) => res.status(403).json({ error: `Your role does not let you ${what}.`, code: 'FORBIDDEN' });

const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response, next: (e: unknown) => void) => {
  try {
    await fn(req, res);
  } catch (e) {
    if (e instanceof ReturnError) return res.status(e.status).json({ error: e.message, code: e.code });
    next(e);
  }
};
const parse = <T extends z.ZodTypeAny>(schema: T, value: unknown): z.infer<T> => {
  const r = schema.safeParse(value);
  if (!r.success) throw new ReturnError(400, r.error.issues[0]?.message || 'Check the details.', 'INVALID');
  return r.data;
};

const gstin = z.string().trim().toUpperCase().length(15, 'Choose a GSTIN.');
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Choose a return period.');
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter the filing date.').refine((d) => { const t = new Date(`${d}T00:00:00Z`); return !Number.isNaN(t.getTime()) && t.toISOString().startsWith(d); }, 'Enter the filing date.');
const filing = z.object({
  gstin,
  kind: z.enum(RETURN_KINDS),
  period: month,
  arn: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{15}$/, 'The ARN has 15 letters and digits. Copy it from the portal.'),
  filedOn: date,
  proof: z.object({ name: z.string().max(300), mime: z.string().max(100), dataUrl: z.string().max(7_200_000) }).nullish(),
});

export function gstReturnRoutes(router: Router) {
  const base = '/orgs/:orgId/compliance/gst';

  const portal = z.object({
    kind: z.enum(['GSTR1', 'GSTR2B', 'GSTR3B']), period: month,
    gstin: gstin.refine(isValidGstinChecksum, 'Check the GSTIN.'),
    username: z.string().trim().min(1).max(100),
  }).strict();
  const limit = rateLimit({
    windowMs: 60000, max: 5, legacyHeaders: false, standardHeaders: true,
    keyGenerator: req => req.tenant!.orgId + ':' + req.auth!.userId,
    message: { error: 'Wait one minute before requesting another GST code.' },
  });
  for (const action of ['otp', 'read'] as const) {
    router.post(`${base}/portal/${action}`, limit, wrap(async (req, res) => {
      res.set('Cache-Control', 'no-store');
      const input = parse(action === 'otp' ? portal : portal.extend({ otp: z.string().regex(/^\d{6}$/) }), req.body);
      const resource = input.kind === 'GSTR2B' ? 'GST Reports' : KIND_WORD[input.kind];
      if (await authorize(req, 'REPORTS', PermissionAction.EXPORT, resource)) return no(res, 'download this GST report');
      await registrationFor(req, input.gstin);
      const { orgId } = req.tenant!;
      if (!gstMode(orgId)) return res.status(503).json({ error: 'GST access is not configured for this company.' });
      try {
        res.json(await readGstReturn(orgId, input));
      } catch (err) {
        if (err instanceof GstError) return res.status(502).json({ error: err.message });
        throw err;
      }
    }));
  }

  router.get(`${base}/returns`, wrap(async (req, res) => {
    const kinds = await allowed(req, PermissionAction.VIEW);
    if (!kinds.length) return no(res, 'see GST returns');
    res.json({ ...(await returnRegister(req, kinds)), can: { record: await allowed(req, PermissionAction.EXPORT) } });
  }));

  router.get(`${base}/checks`, wrap(async (req, res) => {
    if (!(await allowed(req, PermissionAction.VIEW)).length) return no(res, 'see GST returns');
    res.json(await checkPeriod(req, parse(z.object({ gstin, period: month }), req.query)));
  }));

  router.post(`${base}/filings`, wrap(async (req, res) => {
    const input = parse(filing, req.body);
    if (!(await may(req, input.kind, PermissionAction.EXPORT))) return no(res, `record a ${KIND_WORD[input.kind]} filing`);
    res.status(201).json({ filing: await recordFiling(req, input) });
  }));

  router.post(`${base}/filings/:id/withdraw`, wrap(async (req, res) => {
    const kinds = await allowed(req, PermissionAction.EXPORT);
    if (!kinds.length) return no(res, 'withdraw a filing record');
    const { reason } = parse(z.object({ reason: z.string().trim().min(5, 'Say what was wrong with it.').max(500) }), req.body);
    res.json(await withdrawFiling(req, String(req.params.id), reason, kinds));
  }));

  router.get(`${base}/filings/:id/proof`, wrap(async (req, res) => {
    const kinds = await allowed(req, PermissionAction.VIEW);
    if (!kinds.length) return no(res, 'see GST returns');
    res.json(await filingProof(req, String(req.params.id), kinds));
  }));

  /* How often a GSTIN files decides both returns, so it needs both rights. */
  router.put(`${base}/frequency`, wrap(async (req, res) => {
    if ((await allowed(req, PermissionAction.EXPORT)).length < RETURN_KINDS.length) return no(res, 'change how often returns are filed');
    await setFrequency(req, parse(z.object({ gstin, frequency: z.enum(['MONTHLY', 'QUARTERLY']), from: month }), req.body));
    res.json({ ok: true });
  }));
}

// Books exports require Books report rights, independently of the Compliance add-on.
export function booksGstExportRoute(router: Router) {
  router.get('/orgs/:orgId/gst/export-snapshot', wrap(async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    if (req.params.orgId !== req.tenant!.orgId) return no(res, 'export this company');
    const input = parse(z.object({ gstin, period: month, kind: z.enum(RETURN_KINDS) }), req.query);
    if (!(await may(req, input.kind, PermissionAction.VIEW)) || !(await may(req, input.kind, PermissionAction.EXPORT))) {
      return no(res, 'export this GST return');
    }
    res.json(await gstSnapshot(req, input));
  }));
}
