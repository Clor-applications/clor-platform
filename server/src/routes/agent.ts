import { Router, type Request, type Response, type NextFunction } from 'express';
import { anyAppLive, closing } from '../services/principalAllowed.js';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { peoplePrisma, peopleWrite } from '../utils/peoplePrisma.js';
import { platformPrisma } from '../utils/platformPrisma.js';
import { decryptSecret, encryptSecret } from '../services/mailer.js';
import { istLocal } from '../services/attendance/punchMapping.js';
import { hashToken } from './publicApi.js';
import { verifyCredential, touchLastUsed, SYSTEM } from '../services/credentials.js';
import { issueAgentScimToken } from '../services/scimTokens.js';
import { agentKind, refusalOf } from '../services/credentialKinds.js';
import { storePunchBatch } from '../services/attendance/punches.js';
import { isFeatureEnabled } from '../services/features.js';
import { runInTenant } from '../utils/tenantScope.js';

/**
 * /agent/v1 — what the on-site connector (server/agent) talks to. A small
 * service on a customer's network, holding one token, that every minute:
 *
 *   GET  /config                 what to do: readers to pull (with their
 *                                credentials, in the clear over HTTPS), the
 *                                Tally target, LDAP settings, jobs waiting,
 *                                and the SCIM token once
 *   POST /readers/:id/punches    lines a reader gave it, as ingestPunches takes
 *                                (replay: true for lines it kept while CLOR was
 *                                out of reach: taken, but the cursor stays put)
 *   POST /jobs/:id/result        how a job went
 *
 * The agent is the client; CLOR never reaches into the customer's network.
 */
export const agentRouter = Router();

export const newAgentToken = () => `clora_${randomBytes(24).toString('base64url')}`;
export const AGENT_VERSION = '1.0.0';

type Agent = NonNullable<Awaited<ReturnType<typeof peoplePrisma.siteAgent.findUnique>>>;
declare module 'express-serve-static-core' {
  interface Request {
    agent?: Agent;
  }
}

const fail = (res: Response, status: number, error: string) => res.status(status).json({ error });

export const agentConfig = (a: { configJson: string }) => {
  try {
    return JSON.parse(a.configJson || '{}') as Record<string, any>;
  } catch {
    return {};
  }
};
export const agentSecrets = (a: { secretsEnc: string | null }): Record<string, string> => {
  try {
    return a.secretsEnc ? JSON.parse(decryptSecret(a.secretsEnc)) : {};
  } catch {
    return {};
  }
};

/* The download of the connector itself needs no token: it holds nothing. */
agentRouter.get('/download', (_req, res) => {
  const file = path.resolve(process.cwd(), 'dist-agent/clor-agent.cjs');
  if (!fs.existsSync(file)) return fail(res, 404, 'The connector is not built on this server.');
  res.setHeader('Content-Disposition', 'attachment; filename="clor-agent.cjs"');
  res.type('application/javascript').send(fs.readFileSync(file));
});

/* Its Ed25519 signature (scripts/sign-agent.mjs). A connector installs an update only when this checks out. */
agentRouter.get('/download.sig', (_req, res) => {
  const file = path.resolve(process.cwd(), 'dist-agent/clor-agent.cjs.sig');
  if (!fs.existsSync(file)) return fail(res, 404, 'The connector on this server is not signed, so connectors will not update to it. Sign it with npm run agent:sign before deploying.');
  res.type('text/plain').send(fs.readFileSync(file, 'utf8'));
});

agentRouter.use(async (req: Request, res: Response, next: NextFunction) => {
  const m = /^Bearer\s+(clora_[A-Za-z0-9_-]{20,})$/i.exec(String(req.headers.authorization || ''));
  if (!m) return fail(res, 401, 'Send the connector token as "Authorization: Bearer <token>".');
  /* Batch 5: the registry and the agent's own row must both allow it (A-35 lookup across companies, then as its company). */
  const v = await verifyCredential('AGENT', m[1], agentKind);
  if (!v.ok) {
    const r = refusalOf(v, { invalid: 'This connector token is not valid (revoked, or made for another server).', off: 'This connector is switched off in CLOR.' });
    return res.status(r.status).json({ error: r.error, ...(r.code ? { code: r.code } : {}) });
  }
  const a = v.row;
  touchLastUsed(v.credential, String(req.ip || '') || null);
  if (v.credential.expiresAt) res.setHeader('X-Clor-Credential-Expires', v.credential.expiresAt.toISOString());
  req.agent = a;
  runInTenant(a.orgId, () => next());
});

/** Everything the agent needs for one round. */
agentRouter.get('/config', async (req, res) => {
  const a = req.agent!;
  const now = new Date();
  const version = String(req.query.version || req.headers['x-clor-agent'] || '').slice(0, 40) || null;
  const hostname = String(req.query.hostname || '').slice(0, 120) || null;
  const cfg = agentConfig(a);
  const secrets = agentSecrets(a);

  /* Secrets kept for the first fetch only (the SCIM token): handed over, then forgotten here. */
  let once: Record<string, string> = {};
  if (a.pendingEnc) {
    try {
      once = JSON.parse(decryptSecret(a.pendingEnc));
    } catch {
      once = {};
    }
  }
  await peoplePrisma.siteAgent.update({ where: { id: a.id }, data: { lastSeenAt: now, ...(version ? { version } : {}), ...(hostname ? { hostname } : {}), ...(a.pendingEnc ? { pendingEnc: null } : {}) } });

  const readers = await peoplePrisma.attendanceDevice.findMany({ where: { orgId: a.orgId, agentId: a.id, isActive: true } });
  const jobs = await peoplePrisma.agentJob.findMany({ where: { agentId: a.id, status: 'PENDING' }, orderBy: { createdAt: 'asc' }, take: 20 });
  if (jobs.length) await peoplePrisma.agentJob.updateMany({ where: { id: { in: jobs.map((j) => j.id) } }, data: { status: 'SENT', sentAt: now, attempts: { increment: 1 } } });

  res.json({
    agent: { id: a.id, name: a.name, pollSeconds: Number(cfg.pollSeconds) || 60, latestVersion: AGENT_VERSION },
    readers: readers.map((d) => ({
      id: d.id,
      name: d.name,
      vendor: d.vendor,
      baseUrl: d.apiUrl,
      username: d.apiUsername,
      password: d.apiSecret ? decryptSecret(d.apiSecret) : '',
      zone: d.sourceTimezone,
      config: d.configJson ? JSON.parse(d.configJson) : {},
      mapping: d.mappingJson ? JSON.parse(d.mappingJson) : null,
      /* Pull from here (ten minutes' overlap is the agent's job). */
      lastFetchedAt: d.lastFetchedAt,
      /* What the cloud knows of its clock; the connector reads the real thing and sets it when a minute or more out. */
      clockOffsetSec: d.clockOffsetSec,
      clockCheckedAt: d.clockCheckedAt,
    })),
    tally: cfg.tally && cfg.tally.host ? { host: cfg.tally.host, port: Number(cfg.tally.port) || 9000, company: cfg.tally.company || null } : null,
    ldap: cfg.ldap && cfg.ldap.url ? { ...cfg.ldap, bindPassword: secrets.ldapBindPassword || '', scimBase: `${process.env.API_PUBLIC_URL || process.env.PUBLIC_API_URL || 'https://api.clor.in'}/scim/v2` } : null,
    once,
    jobs: jobs.map((j) => ({ id: j.id, kind: j.kind, payload: JSON.parse(j.payloadJson) })),
  });
});

const countOrNull = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 && n <= 2_147_483_647 ? n : null;

/** Punches a reader on the LAN gave the agent, as ADMS-style lines. */
agentRouter.post('/readers/:id/punches', async (req, res) => {
  const a = req.agent!;
  const body = req.body || {};
  const rawLines: unknown[] = Array.isArray(body.lines) ? body.lines : [];
  const ignored = Array.isArray(body.aside) ? body.aside : [];
  if (body.ok !== false && !Array.isArray(body.lines)) return fail(res, 400, 'Send the list of punch lines.');
  // The connector can hold 50,000 lines. Never acknowledge a truncated batch.
  if (rawLines.length > 50_000 || ignored.length > 50_000) return fail(res, 413, 'Split this upload into smaller batches.');
  const result = await peopleWrite(a.orgId, async () => {
    const device = await peoplePrisma.attendanceDevice.findFirst({ where: { id: String(req.params.id), accountId: a.accountId, orgId: a.orgId, agentId: a.id, isActive: true } });
    if (!device) return null;
    const now = new Date();
    const seen = body.payload ? { lastPayload: String(body.payload).slice(0, 20_000), lastPayloadAt: now } : {};
    if (body.ok === false) {
      if (body.replay !== true) await peoplePrisma.attendanceDevice.update({ where: { id: device.id }, data: { lastReadAttemptAt: now, lastError: String(body.message || 'The connector could not read the reader.').slice(0, 300), ...seen } });
      return { added: 0 };
    }

    // Preserve each source position, including empty entries. An embedded newline cannot create another punch.
    const lines = rawLines.map(l => typeof l === 'string' && !/[\r\n]/.test(l) && /^[^\t]+\t\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\t/.test(l) ? l : 'unreadable');
    const sources = rawLines.map((l, i) => String((Array.isArray(body.sources) ? body.sources[i] : null) ?? l ?? '').slice(0, 8_000));
    const ids = rawLines.map((_, i) => Array.isArray(body.ids) && body.ids[i] != null ? String(body.ids[i]).slice(0, 120) : null);
    const aside = ignored.map((item: any) => ({ original: String(item?.original ?? '').slice(0, 8_000), reason: String(item?.reason ?? 'Set aside').slice(0, 200), id: item?.id != null ? String(item.id).slice(0, 120) : null }));
    const replayed = body.replay === true;
    const sourceCount = countOrNull(body.received);
    const receipt = lines.length || aside.length || sourceCount
      ? await storePunchBatch(device, lines.join('\n'), { sources, ids, aside, connector: { replayed, sourceCount } })
      : { received: 0, added: 0, duplicates: 0, rejected: 0, setAside: 0 };
    // A replay proves nothing about the reader's current health or live pull cursor.
    if (!replayed) {
      const missing = sourceCount != null && sourceCount > receipt.received + receipt.setAside;
      await peoplePrisma.attendanceDevice.update({ where: { id: device.id }, data: {
        lastReadAttemptAt: now, lastSeenAt: now, ...seen,
        ...(missing ? { lastError: 'The reader reported more records than it sent.' } : { lastFetchedAt: now, lastError: null }),
      } });
    }
    return receipt;
  });
  if (!result) return fail(res, 404, 'That reader is not assigned to this connector.');
  res.json(result);
});

/** The reader's clock as the connector read it (and set it, when it was out). */
agentRouter.post('/readers/:id/clock', async (req, res) => {
  const a = req.agent!;
  const device = await peoplePrisma.attendanceDevice.findFirst({ where: { id: String(req.params.id), orgId: a.orgId, agentId: a.id } });
  if (!device) return fail(res, 404, 'That reader is not assigned to this connector.');
  const now = new Date();
  const offset = Number(req.body?.offsetSec);
  const set = req.body?.set === true;
  const data: Record<string, unknown> = { lastSeenAt: now };
  if (Number.isFinite(offset)) Object.assign(data, { clockOffsetSec: set ? 0 : Math.max(-2_000_000_000, Math.min(2_000_000_000, Math.round(offset))), clockCheckedAt: now });
  if (req.body?.error) data.lastError = String(req.body.error).slice(0, 300);
  await peoplePrisma.attendanceDevice.update({ where: { id: device.id }, data });
  if (set || req.body?.error) {
    await peoplePrisma.deviceLog.create({
      data: { accountId: device.accountId, orgId: device.orgId, deviceId: device.id, kind: req.body?.error ? 'ERROR' : 'OPERATION', code: 'CLOCK_SET', localTime: istLocal(now), details: req.body?.error ? `Could not set the time: ${String(req.body.error).slice(0, 300)}` : `Time set by the connector (was ${Math.round(offset)} s out).` },
    });
  }
  res.json({ ok: true });
});

/** How a job went. */
agentRouter.post('/jobs/:id/result', async (req, res) => {
  const a = req.agent!;
  const job = await peoplePrisma.agentJob.findFirst({ where: { id: String(req.params.id), agentId: a.id } });
  if (!job) return fail(res, 404, 'No such job for this connector.');
  const ok = req.body?.ok === true;
  await peoplePrisma.agentJob.update({ where: { id: job.id }, data: { status: ok ? 'DONE' : 'FAILED', doneAt: new Date(), result: String(req.body?.result || (ok ? 'Done' : 'Failed')).slice(0, 2000) } });
  res.json({ ok: true });
});

// A configuration poll also updates lastSeenAt. Only a report can confirm the queue size.
agentRouter.post('/report', async (req, res) => {
  const a = req.agent!;
  const pendingLines = countOrNull(req.body?.spooled);
  const oldest = pendingLines && typeof req.body.oldestQueuedAt === 'string' ? new Date(req.body.oldestQueuedAt) : null;
  // Authentication can run concurrently for two reports. Read the previous
  // count under the row lock, never from the snapshot taken at sign-in.
  const saved = await peoplePrisma.$transaction(async tx => {
    const [prior] = await tx.$queryRaw<{ pendingLines: number | null; queueReportedAt: Date | null }[]>`
      SELECT "pendingLines", "queueReportedAt" FROM "SiteAgent"
      WHERE "id" = ${a.id} AND "orgId" = ${a.orgId} AND "accountId" = ${a.accountId}
        AND "isActive" AND "tokenHash" = ${a.tokenHash}
      FOR UPDATE`;
    if (!prior) return false;
    const now = new Date();
    await tx.siteAgent.update({ where: { id: a.id }, data: {
      lastSeenAt: now, lastSummary: String(req.body?.summary || '').slice(0, 500) || null, lastError: req.body?.error ? String(req.body.error).slice(0, 500) : null,
      previousLines: prior.pendingLines, previousQueueAt: prior.queueReportedAt,
      pendingLines, queueReportedAt: pendingLines == null ? null : now, oldestQueuedAt: oldest && oldest.getTime() > 0 && oldest <= now ? oldest : null,
    } });
    return true;
  });
  if (!saved) return fail(res, 403, 'This connector is no longer active.');
  res.json({ ok: true });
});

/* ---- Making agents: for routes/integrations.ts ---- */

/** A SCIM token for the agent's LDAP sync, made once and handed over on its next poll. */
export async function ensureScimForAgent(a: { id: string; accountId: string; orgId: string; scimTokenId: string | null; pendingEnc: string | null; createdByUserId: string; name?: string }, defaultRoleId: string | null, chosenByUserId: string) {
  /* A-31: a revoked token is as good as none — a new one is made and handed over. */
  const current = a.scimTokenId ? await platformPrisma.scimToken.findUnique({ where: { id: a.scimTokenId } }) : null;
  if (current && !current.revokedAt) {
    /* Review B1: whoever sets the role now answers for it; provisioning checks the role against them. */
    if (defaultRoleId !== undefined) await platformPrisma.scimToken.update({ where: { id: current.id }, data: { defaultRoleId, createdByUserId: chosenByUserId } });
    return current.id;
  }
  const row = await issueAgentScimToken(a, defaultRoleId, SYSTEM, chosenByUserId);
  return row.id;
}

agentRouter.use((_req, res) => fail(res, 404, 'No such connector endpoint.'));
