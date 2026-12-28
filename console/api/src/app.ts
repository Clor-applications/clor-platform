import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';

import cookieParser from 'cookie-parser';
import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import QRCode from 'qrcode';
import { z } from 'zod';
import { dutyChange, dutyDirectory } from './duty.js';

import type { Cloud, ReleaseAdviceEvidence } from './cloud.js';
import { cloudflareOn, githubOn, passwordOn, type Config } from './config.js';
import { exploreGuide, guideRevision, visibleRepoPath } from './explore.js';
import { GitHubError, onlyReleaseRecord, type GitHub, type Run, type Waiting } from './github.js';
import { ALARMS, INCIDENT_STEPS, ticketsMatch, type Incident, type IncidentContact } from './incidents.js';
import { supportPayload, verifyGrant, type Grant } from './grant.js';
import { blocksConsoleMerge, marksFor, writtenBy } from './marks.js';
import { savedPlatformChecks } from './platformChecks.js';
import { DATABASES, PLATFORM_SURFACES, checkFrontDoor } from './platformStatus.js';
import { checkPassword, hashPassword, hashSetupCode, MIN_PASSWORD, newSetupCode, sameHash } from './password.js';
import { MAX_REPOSITORY_PREVIEW, repositoryPreview } from './repositoryPreview.js';
import { fullRunFor, securitySummary, testSummary } from './overviewChecks.js';
import { decision, inspectShell, releaseEvidence } from './releaseEvidence.js';
import { assessReleaseHealth, RELEASE_ALARMS, RELEASE_LOG_RETENTION_MS, RELEASE_MIN_REQUESTS, RELEASE_SETTLE_MS, RELEASE_WINDOW_MINUTES, RELEASE_WINDOW_MS, type ReleaseTraffic } from './releaseHealth.js';
import { REQUEST_ID, REQUEST_WINDOWS, type RequestSummary } from './requestLookup.js';
import { seal, unseal } from './seal.js';
import { atLeast, MemberExistsError, type Member, type Role, type Store } from './store.js';
import { newSecret, otpauthUri, verifyCode } from './totp.js';

export interface Deps {
  config: Config;
  store: Store;
  github: GitHub;
  cloud: Cloud;
  now?: () => number;
  publicFetch?: typeof fetch;
}

interface Session {
  /** The member. */
  mid: string;
  /** How they came in. Only a GitHub sign-in carries a GitHub token; the others connect GitHub when they need one. */
  via: 'github' | 'clor' | 'password';
  /** The person's own GitHub token. Sealed inside the cookie; never sent to the page. */
  tok: string;
  exp: number;
  stepUpAt: number;
}

const COOKIE = 'console_session';
const STATE_COOKIE = 'console_state';
export const STEP_UP_MS = 5 * 60_000;

const reason = z.string().trim().min(3, 'Say why, in a few words.').max(500);
const code = z.string().trim().regex(/^\d{6}$/, 'Six digits.');

type Checked<T> = { ok: true; value: T; checkedAt: number } | { ok: false; value: T | null; checkedAt: number | null };

export function createApp({ config, store, github, cloud, now = Date.now, publicFetch = fetch }: Deps) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(helmet({ contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: 'same-site' } }));
  app.use(cookieParser());
  app.use(express.json({ limit: '32kb' }));

  /* Only through Cloudflare (console/web/functions/api): the direct run.app address answers nothing but its health check. */
  app.use((req, res, next) => {
    if (!config.edgeSecret || req.path === '/api/health') return next();
    const given = Buffer.from(String(req.headers['x-console-edge'] || ''));
    const want = Buffer.from(config.edgeSecret);
    if (given.length !== want.length || !timingSafeEqual(given, want)) return res.status(403).json({ error: 'Open the Console at its own address.', code: 'EDGE_REQUIRED' });
    next();
  });

  /* The page lives on another address (console.clor.in), so it is named here and nobody else is. */
  app.use((req, res, next) => {
    res.setHeader('Vary', 'Origin');
    if (req.headers.origin === config.webOrigin) {
      res.setHeader('Access-Control-Allow-Origin', config.webOrigin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Headers', 'content-type, x-console, x-console-view');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH');
    }
    if (req.method === 'OPTIONS') return res.status(204).end();
    next();
  });

  /*
   * A change must come from the Console's own page. The cookie is SameSite=Lax,
   * which still lets every other clor.in address send it, so a write also has
   * to carry the page's origin and a header a plain form cannot set.
   */
  app.use((req, res, next) => {
    if (['GET', 'HEAD'].includes(req.method)) return next();
    if (req.headers.origin !== config.webOrigin || req.headers['x-console'] !== '1') return res.status(403).json({ error: 'This did not come from the Console.' });
    next();
  });

  // --- last good answers --------------------------------------------------
  /* An outside source that cannot be reached is reported as such, with the
     last good answer and its time. Never a stale answer dressed as fresh. */
  const lastGood = new Map<string, { value: unknown; at: number }>();
  const fresh = new Map<string, { value: unknown; at: number }>();
  async function checked<T>(key: string, load: () => Promise<T>, maxAgeMs = 20_000): Promise<Checked<T>> {
    const hit = fresh.get(key);
    if (hit && now() - hit.at < maxAgeMs) return { ok: true, value: hit.value as T, checkedAt: hit.at };
    try {
      const value = await load();
      const entry = { value, at: now() };
      fresh.set(key, entry);
      lastGood.set(key, entry);
      return { ok: true, value, checkedAt: entry.at };
    } catch {
      const old = lastGood.get(key);
      return { ok: false, value: old ? (old.value as T) : null, checkedAt: old ? old.at : null };
    }
  }
  const forget = (...keys: string[]) => keys.forEach((k) => fresh.delete(k));

  // --- session ------------------------------------------------------------
  const cookieOptions = { httpOnly: true, secure: config.production, sameSite: 'lax' as const, path: '/api' };
  const setSession = (res: Response, s: Session) => res.cookie(COOKIE, seal(config.sessionSecret, 'session', s), { ...cookieOptions, expires: new Date(s.exp) });
  const readSession = (req: Request): Session | null => {
    const raw = req.cookies?.[COOKIE];
    const s = raw ? unseal<Session>(config.sessionSecret, 'session', raw) : null;
    return s && s.exp > now() ? s : null;
  };
  /* Each way of signing in, and each outside service, is on when its own settings are present. None is assumed. */
  const clorOn = Boolean(config.clor.grantPublicKey);
  const ghOn = githubOn(config);
  const pwOn = passwordOn(config);
  const cfOn = cloudflareOn(config) || config.devFakes;
  const ownerEmail = (email: string | null) => Boolean(pwOn && email && config.ownerEmails.includes(email.toLowerCase()));
  const ownerClor = (email: string | null) => Boolean(clorOn && email && config.ownerClorEmails.includes(email.toLowerCase()));
  const isBootstrap = (m: Member) => Boolean(m.githubUserId && config.ownerGithubIds.includes(m.githubUserId)) || ownerEmail(m.email) || (Boolean(m.clorUserId) && ownerClor(m.clorEmail));
  /** A bootstrap owner is an owner whatever their row says, and cannot be switched off from the page. */
  const effective = (m: Member): Member => (isBootstrap(m) ? { ...m, role: 'OWNER', active: true } : m);
  const SESSION_MS = 8 * 3600_000;
  const logLine = (m: Member, req: Request, action: string, target: string, detail: Record<string, unknown> = {}, why: string | null = null) =>
    store.addAudit({ memberId: m.id, actor: m.name, action, target, reason: why, detail, ip: req.ip || null });

  /** The member behind a GitHub account, if there is one. The first owner is made here, from the service's own setting. */
  async function memberForGithub(who: { id: string; login: string }) {
    let m = await store.findByGithub(who.id);
    if (!m && config.ownerGithubIds.includes(who.id)) m = await store.createMember({ name: who.login, role: 'OWNER', githubUserId: who.id, githubLogin: who.login, clorUserId: null, clorEmail: null, addedBy: null });
    if (m && m.githubLogin !== who.login) m = await store.updateMember(m.id, { githubLogin: who.login });
    return m && effective(m).active ? m : null;
  }

  /**
   * The member behind a CLOR login. Known by the CLOR user id once they have
   * signed in; before that, by the address an owner added them with, which is
   * bound to the id here and never decides access again.
   */
  async function memberForClor(g: Grant) {
    let m = await store.findByClor(g.clorUserId);
    if (!m) {
      const waiting = await store.findWaitingByClorEmail(g.email);
      if (waiting) m = await store.updateMember(waiting.id, { clorUserId: g.clorUserId, clorEmail: g.email });
    }
    /*
     * A first owner by CLOR login, named in the service's settings. If the same
     * person already has a member here by password under that address, the CLOR
     * login is added to that member rather than making a second one.
     */
    /* Once: after the address is bound to a CLOR user id, no other CLOR account may claim it. */
    const claimed = !m && ownerClor(g.email) && (await store.listMembers()).some((x) => x.clorUserId && (x.clorEmail || '').toLowerCase() === g.email);
    if (!m && ownerClor(g.email) && !claimed) {
      const same = await store.findByEmail(g.email);
      m = same && !same.clorUserId
        ? await store.updateMember(same.id, { clorUserId: g.clorUserId, clorEmail: g.email })
        : await store.createMember({ name: g.name, role: 'OWNER', githubUserId: null, githubLogin: null, clorUserId: g.clorUserId, clorEmail: g.email, addedBy: null });
      await store.addAudit({ memberId: m.id, actor: m.name, action: 'CLOR_LOGIN_LINKED', target: g.email, reason: null, detail: { clorUserId: g.clorUserId, firstOwner: true }, ip: null });
    }
    return m && effective(m).active ? m : null;
  }

  /* A pass is used once. Kept in memory: it lives a minute, and is tied to one browser's sign-in attempt besides. */
  const usedGrants = new Map<string, number>();
  const useOnce = (jti: string) => {
    for (const [k, until] of usedGrants) if (until < now()) usedGrants.delete(k);
    if (usedGrants.has(jti)) return false;
    usedGrants.set(jti, now() + 180_000);
    return true;
  };

  type Intent = 'sign-in' | 'connect' | 'link';
  const startState = (res: Response, intent: Intent, mid: string | null) => {
    const state = randomBytes(16).toString('hex');
    res.cookie(STATE_COOKIE, seal(config.sessionSecret, 'state', { state, intent, mid, exp: now() + 600_000 }), { ...cookieOptions, maxAge: 600_000 });
    return state;
  };
  const takeState = (req: Request, res: Response) => {
    const kept = unseal<{ state: string; intent: Intent; mid: string | null; exp: number }>(config.sessionSecret, 'state', String(req.cookies?.[STATE_COOKIE] || ''));
    res.clearCookie(STATE_COOKIE, cookieOptions);
    return kept && kept.exp >= now() && kept.state === req.query.state ? kept : null;
  };
  const back = (res: Response, note?: string) => res.redirect(`${config.webOrigin}/${note ? `?signin=${note}` : ''}`);
  /** Adding a way to sign in is a change: the session must be this member's, with a code entered in the last five minutes. */
  const steppedUpSession = (req: Request) => {
    const s = readSession(req);
    return s && now() - s.stepUpAt < STEP_UP_MS ? s : null;
  };

  const r = express.Router();

  r.get('/health', (_req, res) => res.json({ ok: true }));
  r.get('/auth/options', (_req, res) => res.json({ github: ghOn, clor: clorOn, password: pwOn }));

  /*
   * GitHub. Three uses of the same round trip:
   *   sign-in   no session yet
   *   connect   a session that came in with CLOR needs the person's own GitHub
   *             token before it can change anything on GitHub
   * Connecting also links the GitHub account to the member the first time.
   */
  r.get('/auth/github', (req, res) => {
    if (!ghOn) return back(res, 'github-off');
    if (req.query.connect === '1') {
      const s = steppedUpSession(req);
      if (!s) return back(res, 'code-first');
      return res.redirect(github.authorizeUrl(startState(res, 'connect', s.mid)));
    }
    res.redirect(github.authorizeUrl(startState(res, 'sign-in', null)));
  });

  r.get('/auth/callback', async (req, res) => {
    const kept = takeState(req, res);
    if (!ghOn || !kept || typeof req.query.code !== 'string') return back(res, 'failed');
    try {
      const { token, expiresAt } = await github.exchangeCode(req.query.code);
      const who = await github.whoAmI(token);
      if (kept.intent === 'connect') {
        const s = steppedUpSession(req);
        const m = s && s.mid === kept.mid ? await store.getMember(s.mid) : null;
        if (!s || !m || !effective(m).active) return back(res, 'failed');
        if (m.githubUserId && m.githubUserId !== who.id) return back(res, 'other-github');
        if (!m.githubUserId) {
          if (await store.findByGithub(who.id)) return back(res, 'github-taken');
          await logLine(m, req, 'GITHUB_LINKED', who.login, { githubUserId: who.id });
          await store.updateMember(m.id, { githubUserId: who.id, githubLogin: who.login });
        }
        setSession(res, { ...s, tok: token, exp: Math.min(s.exp, expiresAt) });
        return back(res);
      }
      const m = await memberForGithub(who);
      if (!m) return back(res, 'not-a-member');
      setSession(res, { mid: m.id, via: 'github', tok: token, exp: Math.min(expiresAt, now() + SESSION_MS), stepUpAt: 0 });
      back(res);
    } catch {
      back(res, 'failed');
    }
  });

  /*
   * CLOR staff login. The browser goes to the operator console, which asks the
   * customer API for a one-minute pass for this attempt and sends the browser
   * back here with it (grant.ts). `link=1` adds the CLOR login to a member who
   * is already signed in with GitHub.
   */
  r.get('/auth/clor', (req, res) => {
    if (!clorOn) return back(res, 'clor-off');
    let state: string;
    if (req.query.link === '1') {
      const s = steppedUpSession(req);
      if (!s) return back(res, 'code-first');
      state = startState(res, 'link', s.mid);
    } else state = startState(res, 'sign-in', null);
    res.redirect(`${config.clor.opsOrigin}/?console_grant=${state}`);
  });

  async function clorCallback(req: Request, res: Response, g: Grant | null, kept: ReturnType<typeof takeState>) {
    if (!kept || !g || !useOnce(g.jti)) return back(res, 'failed');
    if (kept.intent === 'link') {
      const s = steppedUpSession(req);
      const m = s && s.mid === kept.mid ? await store.getMember(s.mid) : null;
      if (!s || !m || !effective(m).active) return back(res, 'failed');
      if (m.clorUserId && m.clorUserId !== g.clorUserId) return back(res, 'other-clor');
      if (!m.clorUserId) {
        if (await store.findByClor(g.clorUserId)) return back(res, 'clor-taken');
        await logLine(m, req, 'CLOR_LOGIN_LINKED', g.email, { clorUserId: g.clorUserId });
        await store.updateMember(m.id, { clorUserId: g.clorUserId, clorEmail: g.email });
      }
      return back(res);
    }
    const m = await memberForClor(g);
    if (!m) return back(res, 'not-a-member');
    /* No GitHub token and no code yet: this session reads nothing until the Console's own authenticator code is entered. */
    setSession(res, { mid: m.id, via: 'clor', tok: '', exp: now() + SESSION_MS, stepUpAt: 0 });
    back(res);
  }

  r.get('/auth/clor/callback', (req, res, next) => {
    const kept = takeState(req, res);
    const g = clorOn && kept && typeof req.query.grant === 'string' ? verifyGrant(req.query.grant, config.clor.grantPublicKey, kept.state, now()) : null;
    clorCallback(req, res, g, kept).catch(next);
  });

  /* Local preview only (CONSOLE_DEV_FAKES=1, refused in production by index.ts). */
  if (config.devFakes && !config.production) {
    r.get('/auth/dev', async (req, res) => {
      if (req.query.via === 'clor') {
        const m = await memberForClor({ clorUserId: String(req.query.id || 'clor-owner'), email: String(req.query.email || 'owner@clor.in'), name: 'Owner', jti: randomBytes(8).toString('hex') });
        if (!m) return back(res, 'not-a-member');
        setSession(res, { mid: m.id, via: 'clor', tok: '', exp: now() + SESSION_MS, stepUpAt: 0 });
        return back(res);
      }
      const m = await memberForGithub({ id: String(req.query.id || config.ownerGithubIds[0] || '1'), login: String(req.query.login || 'owner') });
      if (!m) return back(res, 'not-a-member');
      setSession(res, { mid: m.id, via: 'github', tok: 'dev-token', exp: now() + SESSION_MS, stepUpAt: 0 });
      back(res);
    });
  }

  // The browser shares its session across tabs. A page can pin the member and
  // role it showed. This can only refuse a request, never establish permission.
  // Keep older clients working through the service-first rollout.
  const changedAccount = (res: Response) =>
    res.status(409).json({ code: 'ACCOUNT_CHANGED', error: 'A different account is signed in. Close this tab and check your sign-in.' });
  const wrongAccount = (req: Request, session: Session) => {
    const view = req.get('x-console-view');
    return view !== undefined && view.split(':')[0] !== session.mid;
  };
  r.post('/auth/sign-out', (req, res) => {
    const session = readSession(req);
    if (session && wrongAccount(req, session)) return changedAccount(res);
    res.clearCookie(COOKIE, cookieOptions);
    res.json({ ok: true });
  });

  // --- who may do what ----------------------------------------------------
  const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) => fn(req, res).catch(next);

  /*
   * Email and password: the Console's own sign-in, needing no outside service.
   * The password gets a session that can read nothing; the Console's
   * authenticator code is asked next, as for a CLOR sign-in.
   *
   * A password is chosen with a one-time setup code: the first owners use the
   * one in the service's settings, everybody else the one an owner is shown
   * when adding them or resetting their password.
   */
  const tries = new Map<string, { count: number; until: number }>();
  const LOCK_MS = 15 * 60_000;
  const locked = (key: string) => {
    const t = tries.get(key);
    return Boolean(t && t.count >= 5 && t.until > now());
  };
  const miss = (key: string) => {
    const t = tries.get(key);
    tries.set(key, { count: t && t.until > now() ? t.count + 1 : 1, until: now() + LOCK_MS });
  };
  const emailField = z.string().trim().toLowerCase().email().max(200);

  r.post('/auth/password', wrap(async (req, res) => {
    const parsed = z.object({ email: emailField, password: z.string().min(1).max(500) }).safeParse(req.body);
    if (!pwOn || !parsed.success) return res.status(400).json({ error: 'An email address and a password.' });
    const key = `in:${parsed.data.email}`;
    if (locked(key)) return res.status(429).json({ error: 'Too many tries. Wait 15 minutes and try again.' });
    const m = await store.findByEmail(parsed.data.email);
    const ok = await checkPassword(parsed.data.password, m?.passwordHash ?? null);
    if (!m || !ok || !effective(m).active) {
      miss(key);
      return res.status(401).json({ error: 'That email address or password is not right.' });
    }
    tries.delete(key);
    setSession(res, { mid: m.id, via: 'password', tok: '', exp: now() + SESSION_MS, stepUpAt: 0 });
    res.json({ ok: true });
  }));

  r.post('/auth/password/setup', wrap(async (req, res) => {
    const parsed = z.object({ email: emailField, code: z.string().trim().min(1).max(100), password: z.string().max(500) }).safeParse(req.body);
    if (!pwOn || !parsed.success) return res.status(400).json({ error: 'An email address, your setup code and a new password.' });
    /* Said before anything is checked or counted: a short code is a mix-up (an authenticator code, a PIN), not a guess. */
    if (parsed.data.code.replace(/[\s-]/g, '').length < 16) return res.status(400).json({ error: 'That is too short to be a setup code. Use the long one-time code from your Console owner. The phone code comes later.' });
    if (parsed.data.password.length < MIN_PASSWORD) return res.status(400).json({ error: `Use ${MIN_PASSWORD} characters or more for the password.` });
    const { email } = parsed.data;
    const key = `setup:${email}`;
    if (locked(key)) return res.status(429).json({ error: 'Too many tries. Wait 15 minutes and try again.' });
    const given = hashSetupCode(parsed.data.code);
    let m = await store.findByEmail(email);
    /* A first owner, named in the service's settings: its setup code works until they have a password. */
    const asOwner = ownerEmail(email) && !m?.passwordHash && sameHash(given, hashSetupCode(config.ownerSetupCode));
    const asMember = Boolean(m?.setupCodeHash && m.setupExpiresAt && m.setupExpiresAt.getTime() > now() && sameHash(given, m.setupCodeHash));
    if ((!asOwner && !asMember) || (m && !effective(m).active)) {
      miss(key);
      return res.status(401).json({ error: 'That setup code is not right for this address, or it has run out. Ask an owner for a new one.' });
    }
    tries.delete(key);
    if (!m) m = await store.createMember({ name: email, role: 'OWNER', githubUserId: null, githubLogin: null, clorUserId: null, clorEmail: null, addedBy: null, email });
    await logLine(m, req, 'PASSWORD_SET', m.name, { firstOwner: asOwner });
    await store.updateMember(m.id, { passwordHash: await hashPassword(parsed.data.password), setupCodeHash: null, setupExpiresAt: null });
    setSession(res, { mid: m.id, via: 'password', tok: '', exp: now() + SESSION_MS, stepUpAt: 0 });
    res.json({ ok: true });
  }));

  const requireMember = (req: Request, res: Response, next: NextFunction) =>
    (async () => {
      res.set('Cache-Control', 'private, no-store');
      const s = readSession(req);
      if (!s) return res.status(401).json({ error: 'Sign in.', code: 'SIGN_IN' });
      if (wrongAccount(req, s)) return changedAccount(res);
      const row = await store.getMember(s.mid);
      if (!row || !effective(row).active) return res.status(403).json({ error: 'You are not a member of the Console.', code: 'NOT_A_MEMBER' });
      const member = effective(row);
      const view = req.get('x-console-view');
      if (view !== undefined && view !== member.id + ':' + member.role) {
        return res.status(409).json({ code: 'ROLE_CHANGED', error: 'Your Console role changed. Reload to check your access.' });
      }
      res.locals.session = s;
      res.locals.member = member;
      next();
    })().catch(next);
  const requireEnrolled = (_req: Request, res: Response, next: NextFunction) =>
    (res.locals.member as Member).totpEnabledAt ? next() : res.status(403).json({ error: 'Set up your authenticator first.', code: 'ENROL' });
  /*
   * A session that came in with a CLOR login or a password has proved who the
   * person is and nothing else. Before it reads anything it must also pass this
   * Console's own authenticator, once. So a fault in the customer API, or its
   * signing key in the wrong hands, does not open the Console by itself.
   */
  const requireSignInCode = (_req: Request, res: Response, next: NextFunction) => {
    const s = res.locals.session as Session;
    return s.via === 'github' || s.stepUpAt > 0 ? next() : res.status(401).json({ error: 'Enter a code from your authenticator.', code: 'SIGN_IN_CODE' });
  };
  const requireRole = (need: Role) => (_req: Request, res: Response, next: NextFunction) =>
    atLeast((res.locals.member as Member).role, need) ? next() : res.status(403).json({ error: need === 'OWNER' ? 'Only an owner can do this.' : 'Your role only reads.', code: 'ROLE' });
  const requireStepUp = (_req: Request, res: Response, next: NextFunction) =>
    now() - (res.locals.session as Session).stepUpAt < STEP_UP_MS ? next() : res.status(401).json({ error: 'Enter a code from your authenticator.', code: 'STEP_UP' });
  /* A change on GitHub is made with the person's own GitHub token, so GitHub's record names them. */
  const requireGitHub = (_req: Request, res: Response, next: NextFunction) => {
    if (!ghOn) return res.status(409).json({ error: 'GitHub is not connected to the Console yet, so this cannot be done from here.', code: 'GITHUB_OFF' });
    return (res.locals.session as Session).tok ? next() : res.status(401).json({ error: 'Connect your GitHub account to make changes.', code: 'CONNECT_GITHUB' });
  };

  const me = (res: Response) => res.locals.member as Member;
  const sess = (res: Response) => res.locals.session as Session;
  const publicMember = (m: Member) => ({ id: m.id, revision: m.revision, name: m.name, email: m.email, passwordSet: Boolean(m.passwordHash), setupWaiting: Boolean(m.setupCodeHash && m.setupExpiresAt && m.setupExpiresAt.getTime() > now()), githubLogin: m.githubLogin, clorEmail: m.clorEmail, clorSignedIn: Boolean(m.clorUserId), role: effective(m).role, active: effective(m).active, authenticator: Boolean(m.totpEnabledAt), bootstrap: isBootstrap(m), since: m.createdAt });

  /**
   * One change: written to the log first, so nothing happens unrecorded, then
   * done. If it fails, a second line says so. A change that worked leaves
   * exactly one line.
   */
  async function act(req: Request, res: Response, what: { action: string; target: string; reason?: string; detail?: Record<string, unknown> }, run: () => Promise<void>) {
    await logLine(me(res), req, what.action, what.target, what.detail, what.reason || null);
    try {
      await run();
    } catch (e) {
      const message = e instanceof Error ? e.message : 'It did not work.';
      await logLine(me(res), req, `${what.action}_FAILED`, what.target, { error: message });
      const status = e instanceof GitHubError && [403, 404, 409, 422].includes(e.status) ? 409 : 502;
      res.status(status).json({ error: message });
      return false;
    }
    return true;
  }

  // --- me and the authenticator -------------------------------------------
  r.get('/me', requireMember, (_req, res) => {
    const m = me(res);
    const s = sess(res);
    res.json({ id: m.id, name: m.name, role: m.role, via: s.via, authenticator: Boolean(m.totpEnabledAt), needsCode: Boolean(m.totpEnabledAt) && s.via !== 'github' && !s.stepUpAt, github: { available: ghOn, connected: Boolean(s.tok), linked: Boolean(m.githubUserId), login: m.githubLogin }, password: { available: pwOn, set: Boolean(m.passwordHash), email: m.email }, clor: { available: clorOn, linked: Boolean(m.clorUserId), email: m.clorEmail }, steppedUpUntil: s.stepUpAt ? s.stepUpAt + STEP_UP_MS : null });
  });

  r.post('/two-factor/setup', requireMember, wrap(async (_req, res) => {
    const m = me(res);
    if (m.totpEnabledAt) return res.status(409).json({ error: 'Your authenticator is already set up. An owner can reset it.' });
    const secret = newSecret();
    await store.setTotp(m.id, { secretEnc: seal(config.sessionSecret, 'totp', secret), enabledAt: null, lastStep: null });
    const uri = otpauthUri(secret, m.name);
    res.json({ secret, uri, qr: await QRCode.toDataURL(uri, { margin: 1, width: 220 }) });
  }));

  /* Five wrong codes and the member waits five minutes: a six-digit code is not to be guessed at. */
  const wrong = new Map<string, { count: number; until: number }>();
  const checkCode = async (m: Member, given: string) => {
    const w = wrong.get(m.id);
    if (w && w.count >= 5 && w.until > now()) return false;
    const ok = await checkCodeOnce(m, given);
    if (ok) wrong.delete(m.id);
    else wrong.set(m.id, { count: w && w.until > now() ? w.count + 1 : 1, until: now() + STEP_UP_MS });
    return ok;
  };
  const checkCodeOnce = async (m: Member, given: string) => {
    const secret = m.totpSecretEnc ? unseal<string>(config.sessionSecret, 'totp', m.totpSecretEnc) : null;
    const step = secret ? verifyCode(secret, given, m.totpLastStep, now()) : null;
    if (step == null) return false;
    await store.setTotpLastStep(m.id, step);
    return true;
  };

  // Preserve the existing rejection status. Help every code prompt explain
  // the actual waiting time without extending it on a retry.
  const rejectCode = (res: Response, m: Member) => {
    const state = wrong.get(m.id);
    const remaining = state && state.count >= 5 ? Math.ceil((state.until - now()) / 1000) : 0;
    if (remaining > 0) {
      const minutes = Math.ceil(remaining / 60);
      return res.status(400).json({ code: 'CODE_WAIT', retryAfter: remaining,
        error: `Too many tries. Wait ${minutes} ${minutes === 1 ? 'minute' : 'minutes'} before using a fresh code.` });
    }
    return res.status(400).json({ error: 'That code did not work. Wait for the next code under CLOR Console and try again.' });
  };

  r.post('/two-factor/enable', requireMember, wrap(async (req, res) => {
    const m = me(res);
    const parsed = code.safeParse(req.body?.code);
    if (m.totpEnabledAt) return res.status(409).json({ error: 'Your authenticator is already set up.' });
    if (!parsed.success || !(await checkCode(m, parsed.data))) return rejectCode(res, me(res));
    await store.setTotp(m.id, { secretEnc: m.totpSecretEnc, enabledAt: new Date(now()), lastStep: (await store.getMember(m.id))!.totpLastStep });
    await logLine(m, req, 'AUTHENTICATOR_SET_UP', m.name, { via: sess(res).via });
    setSession(res, { ...sess(res), stepUpAt: now() });
    res.json({ ok: true });
  }));

  r.post('/step-up', requireMember, requireEnrolled, wrap(async (req, res) => {
    const parsed = code.safeParse(req.body?.code);
    if (!parsed.success || !(await checkCode(me(res), parsed.data))) return rejectCode(res, me(res));
    setSession(res, { ...sess(res), stepUpAt: now() });
    res.json({ steppedUpUntil: now() + STEP_UP_MS });
  }));

  /* Everything below reads or changes the platform: a member with an authenticator. */
  const guarded = express.Router();
  guarded.use(requireMember, requireEnrolled, requireSignInCode);
  const change = (need: Role) => [requireRole(need), requireStepUp];
  /* A change that is made on GitHub: also needs the person's own GitHub token. */
  const onGitHub = (need: Role) => [...change(need), requireGitHub];

  // --- shared reads -------------------------------------------------------
  const head = (maxAge?: number) => checked('head', () => github.mainHead(), maxAge);
  const tags = (maxAge = 60_000) => checked('tags', () => github.releaseTags(), maxAge);
  const ciRuns = () => checked('ci', () => github.runs(config.workflows.ci, { branch: 'main', perPage: 30 }));
  const apiService = (maxAge?: number) => checked('service', () => cloud.service(config.gcp.service), maxAge);
  const pulls = () => checked('pulls', () => github.openPulls(), 30_000);
  const releaseRuns = (maxAge?: number) =>
    checked('releaseRuns', async () => {
      const [a, b] = await Promise.all([github.runs(config.workflows.release, { perPage: 15 }), github.runs(config.workflows.rollback, { perPage: 10 })]);
      return [...a, ...b].sort((x, y) => Date.parse(y.createdAt) - Date.parse(x.createdAt));
    }, maxAge);
  const waiting = async (tagRead: ReturnType<typeof tags>, headRead: ReturnType<typeof head>) => {
    const [t, h] = await Promise.all([tagRead, headRead]);
    const last = t.value?.[0]?.name ?? null;
    if (!last || !t.ok || !h.ok || !h.value.sha) return { ok: false as const, value: null, checkedAt: null };
    return checked(`waiting:${last}:${h.value.sha}`, () => github.waitingSince(last, h.value.sha), 60_000);
  };
  function changeList(result: Checked<Waiting>, since?: string) {
    if (!result.ok || !since) return null;
    const w = result.value;
    const empty = onlyReleaseRecord(w) || (w.commits === 0 && !w.files.length && !w.filesTruncated);
    return { since, empty, pulls: empty ? [] : w.pulls, commits: w.commits, marks: marksFor(w.files), complete: !w.filesTruncated };
  }
  const sha7 = (sha: string) => sha.slice(0, 7);

  // The frontend is publicly served, so the CLOR guide and repository index come from this guarded API.
  guarded.get('/explore', (_req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    res.json({ ...exploreGuide, preview: config.devFakes, repository: `https://github.com/${config.github.owner}/${config.github.repo}` });
  });

  const browserRevision = z.enum(['main', 'guide']).default('main');
  const repoIndex = (revision: 'main' | 'guide') => checked(`repositoryTree:${revision}`, async () => {
    const source = revision === 'main' ? await github.mainHead() : { sha: guideRevision, treeSha: guideRevision, date: null };
    const tree = await github.repositoryTree(source.treeSha);
    return {
      sha: source.sha,
      date: source.date,
      paths: tree.paths.filter(visibleRepoPath).sort(),
      sizes: tree.sizes,
      truncated: tree.truncated,
    };
  }, revision === 'guide' ? 24 * 3600_000 : 120_000);

  guarded.get('/explore/repository', wrap(async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const revision = browserRevision.safeParse(req.query.revision);
    if (!revision.success) return res.status(400).json({ error: 'Choose the current repository or the guide snapshot.' });
    const index = await repoIndex(revision.data);
    if (!index.value) return res.status(503).json({ error: 'The repository index could not be loaded. Try again shortly.' });
    const { sha, date, paths, truncated } = index.value;
    res.json({ sha, date, paths, truncated, checkedAt: index.checkedAt, stale: !index.ok, preview: config.devFakes });
  }));

  guarded.get('/explore/file', wrap(async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    if (!atLeast((res.locals.member as Member).role, 'ENGINEER')) {
      return res.status(403).json({ error: 'Opening repository files requires an Engineer or Owner role.', code: 'ROLE' });
    }
    const query = z.object({ revision: browserRevision, path: z.string().min(1).max(800) }).safeParse(req.query);
    if (!query.success) return res.status(400).json({ error: 'Choose a file to open.' });
    const { revision, path } = query.data;
    const index = await repoIndex(revision);
    if (!index.value) return res.status(503).json({ error: 'The repository index could not be loaded. Try again shortly.' });
    if (!index.value.paths.includes(path)) return res.status(404).json({ error: 'This file is outside the available repository index.' });
    const { sha } = index.value;
    const { sizes } = index.value;
    const size = sizes && Object.hasOwn(sizes, path) ? sizes[path] : undefined;
    if (size != null && size > MAX_REPOSITORY_PREVIEW) return res.json({ path, sha, size, kind: 'large' });
    try {
      const preview = repositoryPreview(path, await github.repositoryFile(sha, path));
      res.json({ path, sha, ...preview });
    } catch (error) {
      if (error instanceof GitHubError && error.status === 415) return res.json({ path, sha, size, kind: 'binary' });
      res.status(502).json({ error: 'The file could not be loaded. Try again shortly.' });
    }
  }));

  // --- cloud alarms and incident tracking ---------------------------------
  const alarmId = z.enum(Object.keys(ALARMS) as Array<keyof typeof ALARMS>);
  const readAlarms = cloud.alarms?.bind(cloud);
  const alarmCacheKey = 'monitoring:alarms';
  const changeIncident = requireRole('ENGINEER');
  const evidencePurpose = 'incident-request-evidence';
  const lookups = new Map<string, { start: number; count: number; running: boolean }>();

  // Verify on both preview and attachment. Only these fields can reach the
  // incident. Neither the signed report nor customer text is kept here.
  const ticketNumber = z.string().regex(/^T-[1-9][0-9]{0,9}$/);
  const reportFields = z.object({
    code: ticketNumber, reportedAt: z.number().int().positive(),
    app: z.enum(['accounting', 'people', 'attendance', 'payroll', 'workspace']).nullable(),
    symptom: z.enum(['SIGN_IN', 'LOAD', 'SAVE', 'RESULT', 'SYNC', 'OTHER']),
    requestId: z.string().regex(REQUEST_ID).nullable(),
  });
  guarded.post('/monitoring/support-report', changeIncident, wrap(async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    if (!clorOn) return res.status(503).json({ error: 'Ask the Console owner to set up the CLOR connection.' });
    const input = z.strictObject({ handover: z.string().trim().max(2000), incidentId: z.uuid().optional() }).safeParse(req.body);
    if (!input.success) return res.status(400).json({ error: 'Check the handover and the incident you chose.' });
    const signed = supportPayload(input.data.handover, config.clor.grantPublicKey, now());
    const report = reportFields.safeParse(signed?.report);
    if (!signed || !report.success) return res.status(400).json({ error: 'This handover is invalid or expired. Ask Support for a fresh copy.' });
    const id = input.data.incidentId;
    if (!id) return res.json({ report: report.data, expiresAt: signed.expiresAt });
    const saved = await store.attachRequest(id, { kind: 'SUPPORT', at: now(), actor: me(res).name, ...report.data });
    if (!saved) return res.status(409).json({ error: 'This ticket is already linked or the incident is no longer open. Refresh the incident list.' });
    res.status(201).json({ code: report.data.code });
  }));

  guarded.post('/monitoring/request-lookup', changeIncident, wrap(async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const parsed = z.object({ id: z.string().trim().regex(REQUEST_ID), window: z.enum(REQUEST_WINDOWS) }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Enter the request ID shown with the error and choose a search range.' });
    if (!cloud.lookupRequest) return res.status(503).json({ error: 'Request lookup is unavailable in this Console.' });
    const memberId = me(res).id;
    const previous = lookups.get(memberId);
    const at = now();
    const limit = previous && at - previous.start < 60_000 ? previous : { start: at, count: 0, running: false };
    if (previous?.running || limit.count >= 6) return res.status(429).json({ error: 'Wait for your search to finish or try again in a minute.' });
    limit.count++;
    limit.running = true;
    lookups.set(memberId, limit);
    const { id: requestId, window } = parsed.data;
    try {
      const result = await cloud.lookupRequest(requestId, window, at);
      res.json({ requestId, partial: result.partial || result.matches.length > 15, preview: config.devFakes, matches: result.matches.slice(0, 15).map((request) => ({
        ...request, evidence: seal(config.sessionSecret, evidencePurpose, { memberId, expiresAt: now() + 10 * 60_000, requestId, request }),
      })) });
    } catch {
      res.status(503).json({ error: 'CloudWatch could not check this request. Try a shorter search range or try again shortly.' });
    } finally {
      limit.running = false;
    }
  }));

  guarded.post('/monitoring/incidents/:id/requests', changeIncident, wrap(async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const parsed = z.object({ evidence: z.string().min(30).max(2500) }).safeParse(req.body);
    const proof = parsed.success ? unseal<{ memberId: string; expiresAt: number; requestId: string; request: RequestSummary }>(config.sessionSecret, evidencePurpose, parsed.data.evidence) : null;
    if (!proof || proof.memberId !== me(res).id || proof.expiresAt <= now()) {
      return res.status(400).json({ error: 'Search again to attach a current request result.' });
    }
    const saved = await store.attachRequest(req.params.id, { kind: 'REQUEST', at: now(), actor: me(res).name, requestId: proof.requestId, request: proof.request });
    if (!saved) return res.status(409).json({ error: 'This request is already attached or the incident is closed or unavailable.' });
    res.status(201).json({ ok: true });
  }));

  async function incidentView(incident: Incident, viewer: Member) {
    const contacts = incident.events.filter((event): event is IncidentContact => 'kind' in event && event.kind === 'CONTACT');
    const last = incident.step === 'VERIFIED' ? undefined : contacts.at(-1);
    const member = last && await store.getMember(last.memberId).catch(() => null);
    const current = member && effective(member);
    const contact = last ? {
      name: last.actor, at: last.at, nextAt: last.nextAt, mine: last.memberId === viewer.id,
      available: Boolean(current?.active && current.totpEnabledAt && atLeast(current.role, 'ENGINEER')),
      overdue: now() >= last.nextAt,
    } : null;
    const events = incident.events.map(event => 'kind' in event && event.kind === 'CONTACT'
      ? { kind: event.kind, actor: event.actor, at: event.at, nextAt: event.nextAt } : event);
    return { ...incident, events, contact };
  }

  // Same read access as the incident list. Keep ticket numbers out of URLs,
  // and never include a different ticket, request evidence or notes in a match.
  guarded.post('/monitoring/ticket-lookup', wrap(async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const input = z.strictObject({ code: ticketNumber }).safeParse(req.body);
    if (!input.success) return res.status(400).json({ error: 'Enter the ticket number only, for example T-123.' });
    const { code } = input.data;
    const rows = await store.listIncidents(code).catch(() => null);
    if (!rows) return res.status(503).json({ error: 'Could not check linked incidents. Try again or ask the engineer on duty.' });
    const matches = await Promise.all(rows.map(async row => {
      const { id, alarmId, detectedAt, step, contact } = await incidentView(row, me(res));
      const tested = step === 'VERIFIED' && row.events.some(event =>
        'step' in event && event.step === 'VERIFIED' && event.reviewedTickets?.includes(code));
      return { id, alarmId, detectedAt, step, contact: contact?.available ? contact : null, tested };
    }));
    res.json({ code, preview: config.devFakes, matches, ...(matches.length === 50 && { limited: true }) });
  }));

  // Duty supplies a fallback. It never assigns, closes or acknowledges an incident.
  guarded.get('/monitoring/duty', wrap(async (_req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const at = now();
    const [members, shifts] = await Promise.all([store.listMembers(), store.listDuty(at)]);
    const { people, ambiguous, describe } = dutyDirectory(members.map(effective));
    const owner = me(res).role === 'OWNER';
    const current = shifts.find(s => s.start <= at && at < s.end);
    const next = shifts.find(s => s.start > at);
    res.json({ checkedAt: at, preview: config.devFakes, current: current ? describe(current) : null,
      nextAt: next?.start ?? null,
      ...(owner && { people, ambiguous, shifts: shifts.map(s => ({ ...describe(s), id: s.id })) }) });
  }));

  guarded.post('/monitoring/duty', ...change('OWNER'), wrap(async (req, res) => {
    const at = now();
    const parsed = dutyChange(reason, at).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Review the people, reason and times. Use different contacts and a shift of 15 minutes to 24 hours starting now or within 90 days.' });
    const c = parsed.data;
    const owner = me(res);
    const directory = dutyDirectory((await store.listMembers()).map(effective));
    const conflict = () => res.status(409).json({ error: 'The shift overlaps another shift, or the schedule or access changed. Check the latest schedule before trying again.' });
    const shift = c.action === 'add'
      ? { id: randomUUID(), start: c.start, end: c.end, lead: c.lead.id, backup: c.backup?.id ?? null }
      : (await store.listDuty(at)).find(s => s.id === c.id);
    if (!shift) return conflict();
    const detail = directory.describe(shift);
    const event = { memberId: owner.id, actor: owner.name, reason: c.reason, ip: req.ip || null,
      action: c.action === 'add' ? 'DUTY_ADDED' : 'DUTY_REMOVED', target: detail.lead ?? 'Unavailable contact',
      detail: { ...detail, preview: config.devFakes } };
    if (c.action === 'add') {
      if (directory.byId.get(c.lead.id)?.revision !== c.lead.revision ||
        (c.backup && directory.byId.get(c.backup.id)?.revision !== c.backup.revision)) return conflict();
      if (!await store.addDuty(shift, c.lead.revision, c.backup?.revision ?? null, event)) return conflict();
    } else if (!await store.removeDuty(shift.id, at, event)) return conflict();
    res.json({ ok: true, action: c.action, id: shift.id, ...detail });
  }));

  guarded.get('/monitoring/incidents', wrap(async (_req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    // A missing alarm feed must not hide open work. A failed incident read
    // must not turn a real alarm into a clean report or an invitation to duplicate it.
    const [source, incidents] = await Promise.all([
      readAlarms ? checked(alarmCacheKey, readAlarms, 30_000) : null,
      store.listIncidents().catch(() => null),
    ]);
    const statuses = new Map(source?.value?.map((alarm) => [alarm.id, alarm]));
    const alarms = alarmId.options.map((id) => ({ id, ...ALARMS[id], state: statuses.get(id)?.state ?? null, changedAt: statuses.get(id)?.changedAt ?? null }));
    res.json({ connected: Boolean(readAlarms), preview: config.devFakes, reachable: Boolean(source?.ok), checkedAt: source?.checkedAt ?? null, alarms,
      contactEnabled: true, incidents: incidents && await Promise.all(incidents.map(row => incidentView(row, me(res)))) });
  }));

  async function freshAlarm(id: keyof typeof ALARMS, res: Response) {
    if (!readAlarms) {
      res.status(503).json({ error: 'CloudWatch is unavailable in this Console.' });
      return null;
    }
    forget(alarmCacheKey);
    try {
      const alarms = await readAlarms();
      const alarm = alarms.find((row) => row.id === id);
      if (alarm) return alarm;
      res.status(409).json({ error: 'CloudWatch did not report this alarm. Check again before updating the incident.' });
    } catch {
      res.status(503).json({ error: 'CloudWatch could not be checked. Try again shortly.' });
    }
    return null;
  }

  guarded.post('/monitoring/incidents', changeIncident, wrap(async (req, res) => {
    const parsed = z.object({ alarmId, detectedAt: z.number().int().positive() }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Choose an active alarm to track.' });
    const alarm = await freshAlarm(parsed.data.alarmId, res);
    if (!alarm) return;
    if (alarm.state !== 'ALARM' || alarm.changedAt !== parsed.data.detectedAt) {
      return res.status(409).json({ error: 'The alarm has changed. Refresh and check its current status.' });
    }
    const id = randomUUID();
    const owner = me(res).name;
    const opened = await store.openIncident({ id, alarmId: alarm.id, detectedAt: alarm.changedAt, owner,
      step: 'OPEN', events: [{ step: 'OPEN', at: now(), actor: owner }] });
    if (!opened) return res.status(409).json({ error: 'Someone is already tracking this alarm. Refresh to see the incident.' });
    res.status(201).json({ id });
  }));

  guarded.post('/monitoring/incidents/:id/contact', changeIncident, wrap(async (req, res) => {
    const input = z.strictObject({
      reviewedEvents: z.number().int().positive().max(2147483647),
      minutes: z.union([z.literal(15), z.literal(30), z.literal(60)]),
    }).safeParse(req.body);
    if (!input.success || !z.uuid().safeParse(req.params.id).success) {
      return res.status(400).json({ error: 'Open the incident and choose when you will update the team.' });
    }
    const actor = me(res);
    const at = now();
    const saved = await store.confirmContact(req.params.id, input.data.reviewedEvents, {
      kind: 'CONTACT', memberId: actor.id, actor: actor.name, at, nextAt: at + input.data.minutes * 60_000,
    });
    if (!saved) return res.status(409).json({ error: 'The incident changed or closed. Refresh alerts and check who is handling it.' });
    res.json({ ok: true });
  }));

  guarded.patch('/monitoring/incidents/:id', changeIncident, wrap(async (req, res) => {
    const parsed = z.object({ step: z.enum(INCIDENT_STEPS), note: z.string().trim().max(500).optional(),
      reviewedTickets: z.array(reportFields.shape.code).optional() }).safeParse(req.body);
    if (!parsed.success || (parsed.data.step === 'FIX_IN_PROGRESS' && !parsed.data.note)) {
      return res.status(400).json({ error: 'Choose the next step and describe the fix when you start it.' });
    }
    const current = await store.getIncident(req.params.id);
    if (!current) return res.status(404).json({ error: 'This incident could not be found.' });
    const { step, note } = parsed.data;
    if (INCIDENT_STEPS[INCIDENT_STEPS.indexOf(current.step) + 1] !== step) {
      return res.status(409).json({ error: 'Choose the next step in the incident timeline. Refresh if it has changed.' });
    }
    const reviewedTickets = step === 'VERIFIED' ? parsed.data.reviewedTickets : undefined;
    let recoveredAt: number | undefined;
    if (step === 'VERIFIED') {
      if (!note && current.events.some(e => 'kind' in e && e.kind === 'SUPPORT'))
        return res.status(400).json({ error: 'Record the task you checked and the result before closing. Leave out customer details.' });
      if (!ticketsMatch(current, reviewedTickets))
        return res.status(409).json({ error: 'The linked tickets need another check. Refresh alerts and review every ticket before closing.' });
      const alarm = await freshAlarm(current.alarmId, res);
      if (!alarm) return;
      if (alarm.state !== 'OK' || alarm.changedAt == null || alarm.changedAt <= current.detectedAt) {
        return res.status(409).json({ error: 'CloudWatch has not confirmed recovery. Keep the incident open.' });
      }
      recoveredAt = alarm.changedAt;
    }
    const saved = await store.advanceIncident(current.id, current.step, { step, at: now(), actor: me(res).name, note, recoveredAt, reviewedTickets });
    if (!saved) return res.status(409).json({ error: 'This incident changed. Refresh alerts and review the latest step and linked tickets.' });
    res.json({ ok: true });
  }));

  const checkHistory = () => config.cloud === 'aws'
    ? checked('platformChecks', () => savedPlatformChecks(config.aws.stateDir), 5000)
    : null;

  guarded.get('/platform-checks', wrap(async (_req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const history = await checkHistory();
    if (history && !history.ok) return res.status(503).json({ error: 'Saved checks could not be loaded.' });
    res.json({ configured: Boolean(history), runs: history?.value ?? [] });
  }));

  guarded.get('/control', wrap(async (_req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const [ready, surfaces] = await Promise.all([
      checked('ready', () => cloud.ready()),
      Promise.all(PLATFORM_SURFACES.map(async (surface) => {
        const answer = await checked(`control:${surface.id}`, () => checkFrontDoor(surface.url, publicFetch), 120_000);
        return { ...surface, status: answer.ok ? answer.value : null, checkedAt: answer.checkedAt };
      })),
    ]);
    res.json({
      preview: config.devFakes,
      api: {
        status: ready.ok ? ready.value.status : null,
        healthy: ready.ok ? ready.value.ok : null,
        checkedAt: ready.checkedAt,
      },
      databases: Object.entries(DATABASES).map(([id, name]) => ({
        id, name, healthy: ready.ok ? ready.value.checks?.[id as keyof typeof DATABASES] ?? null : null,
      })),
      surfaces,
    });
  }));

  // --- overview -----------------------------------------------------------
  guarded.get('/overview', wrap(async (_req, res) => {
    const headRead = head();
    const tagRead = tags();
    const [h, t, ci, svc, ready, backup, migration, web, site, staging, open, wait, security] = await Promise.all([
      headRead,
      tagRead,
      ciRuns(),
      apiService(),
      checked('ready', () => cloud.ready()),
      checked('backup', () => cloud.lastBackup(), 300_000),
      checked('migration', () => cloud.lastMigration(), 60_000),
      checked('pages:web', () => cloud.pages(config.cloudflare.webProject), 60_000),
      checked('pages:site', () => cloud.pages(config.cloudflare.siteProject), 60_000),
      config.gcp.stagingService ? checked('staging', () => cloud.service(config.gcp.stagingService), 60_000) : Promise.resolve(null),
      pulls(),
      waiting(tagRead, headRead),
      checked('security', () => github.runs('security.yml', { branch: 'main', perPage: 5 }), 120_000),
    ]);

    type Tone = 'ok' | 'warn' | 'bad' | 'none';
    const row = (key: string, name: string, c: Checked<unknown>, tone: Tone, state: string, fact: string, link?: string) => ({
      key,
      name,
      tone: c.ok ? tone : 'none',
      state: c.ok ? state : 'Could not check',
      fact: !c.ok && (key === 'tests' || key === 'security') ? 'Could not confirm the result for the current version.'
        : c.ok || key === 'waiting' ? fact : c.value == null ? 'No answer yet from the source.' : `Last good answer: ${fact}`,
      checkedAt: c.checkedAt,
      link: link || null,
    });
    const ago = (iso: string | undefined | null) => iso || null;
    /* A service that is not set up is not a fault: it is said as such, without a tone. */
    const notConnected = <R extends ReturnType<typeof row>>(r: R, on: boolean, what: string) => (on ? r : { ...r, tone: 'none' as Tone, state: 'Not connected', fact: `${what} is not connected to the Console yet.`, checkedAt: null, link: null, since: null });

    const serving = svc.value?.serving[0];
    const servingRev = svc.value?.revisions.find((x) => x.name === serving?.revision);
    const relTag = servingRev?.tags.find((x) => x.startsWith('rel-')) || (servingRev?.image.split(':').pop() ? `rel-${servingRev.image.split(':').pop()}` : '');
    const tests = testSummary(ci.ok && h.ok ? ci.value : null, h.value?.sha);
    const sec = securitySummary(security.ok && h.ok ? security.value : null, h.value?.sha);
    // Both the proposed version and the run list must still be available.
    const sourceFor = (runs: Checked<Run[]>) => {
      if (!h.ok) return h;
      if (!runs.ok) return runs;
      return h.checkedAt < runs.checkedAt ? h : runs;
    };
    const failing = (open.value || []).filter((p) => p.checks === 'RED');
    const red = failing.length;
    const changes = changeList(wait, t.value?.[0]?.name);
    const waitingState = !changes ? 'Could not check'
      : !changes.complete ? 'Partial list' : changes.empty ? 'Nothing waiting'
      : changes.pulls.length ? `${changes.pulls.length} listed` : 'Changes to review';
    const waitingDetail = !changes ? 'The last release could not be compared. Ask the owner to check GitHub.'
      : !changes.complete || (!changes.empty && !changes.pulls.length) ? 'Ask the owner to compare the full change list on GitHub before release.'
      : `Since ${changes.since}`;
    // Recheck age at display time. A cached AWS reading can cross the one-hour
    // limit before the next poll. A recovery point is separate from a release snapshot.
    const continuous = config.cloud === 'aws';
    const point = backup.value?.endedAt;
    const pointAge = point ? now() - Date.parse(point) : NaN;
    const knownBackup = backup.value && (!continuous || (Number.isFinite(pointAge) && pointAge >= 0));
    const overdue = backup.value?.status === 'STALE' || (continuous && pointAge >= 60 * 60_000);
    const currentBackup = backup.value?.status === 'SUCCESSFUL' && !overdue;
    const backupState = !knownBackup ? 'Unknown' : overdue ? 'Backup overdue' : !currentBackup ? 'Last backup failed'
      : continuous ? 'Recent recovery point' : 'Backed up';
    const backupFact = continuous
      ? knownBackup ? 'Latest time AWS reports it can restore to' : 'No valid recovery time reported'
      : knownBackup ? 'Latest backup' : 'No backup found';
    const stagingRev = staging?.value?.revisions.find((x) => x.name === staging.value?.serving[0]?.revision);
    const gcpConsole =
      config.cloud === 'aws'
        ? `https://${config.aws.region}.console.aws.amazon.com/ecr/repositories/private/${encodeURIComponent(config.aws.repository)}?region=${config.aws.region}`
        : `https://console.cloud.google.com/run/detail/${config.gcp.region}/${config.gcp.service}/revisions?project=${config.gcp.project}`;
    const actions = `https://github.com/${config.github.owner}/${config.github.repo}/actions`;

    res.json({
      preview: config.devFakes,
      liveApi: svc.ok && serving ? { revision: relTag || serving.revision, percent: serving.percent, checkedAt: svc.checkedAt } : null,
      failedPulls: ghOn && open.ok ? failing.map(({ number, title, author, pushedAt, files }) => ({
        number, title, author, pushedAt, area: marksFor(files).includes('BOOKS') ? 'Books' : 'Code checks',
      })) : null,
      rows: [
        row('api', 'API', svc.ok && ready.ok ? svc : svc.ok ? ready : svc, ready.value?.ok ? 'ok' : 'bad', ready.value?.ok ? 'Working' : 'Not answering', serving ? `${relTag || serving.revision} is serving${serving.percent < 100 ? ` ${serving.percent}%` : ''}` : 'No revision is serving', gcpConsole),
        notConnected({ ...row('web', 'Web app', web, web.value ? 'ok' : 'none', web.value ? 'Published' : 'Unknown', web.value?.commit ? `Commit ${sha7(web.value.commit)}` : web.value ? 'Version unknown' : 'No confirmed publication'), since: ago(web.value?.createdAt) }, cfOn, 'Cloudflare'),
        notConnected({ ...row('site', 'Website', site, site.value ? 'ok' : 'none', site.value ? 'Published' : 'Unknown', site.value?.commit ? `Commit ${sha7(site.value.commit)}` : site.value ? 'Version unknown' : 'No confirmed publication'), since: ago(site.value?.createdAt) }, cfOn, 'Cloudflare'),
        { ...row('backup', 'Database backup', backup, !knownBackup ? 'none' : currentBackup ? 'ok' : 'bad', backupState, backupFact), since: knownBackup ? ago(point) : null },
        { ...row('migration', 'Database changes', migration, !migration.value ? 'none' : migration.value.ok ? 'ok' : 'bad', !migration.value ? 'Unknown' : migration.value.ok ? 'Applied' : 'Last run failed', migration.value ? 'Latest migration run' : 'No run yet'), since: ago(migration.value?.endedAt) },
        notConnected({ ...row('tests', 'Tests', sourceFor(ci), tests.tone, tests.state, tests.fact, tests.run?.url || actions), since: ago(tests.run?.updatedAt) }, ghOn, 'GitHub'),
        notConnected({ ...row('security', 'Security checks', sourceFor(security), sec.tone, sec.state, sec.fact, sec.run?.url || actions), since: ago(sec.run?.updatedAt) }, ghOn, 'GitHub'),
        notConnected(row('waiting', 'Waiting to release', wait, changes?.empty ? 'ok' : 'warn', waitingState, waitingDetail), ghOn, 'GitHub'),
        notConnected(row('pulls', 'Open pull requests', open, red ? 'bad' : 'ok', `${open.value?.length ?? 0} open`, red ? `${red} with failing checks` : 'None failing'), ghOn, 'GitHub'),
        ...(staging ? [{ ...row('staging', 'Staging', staging, staging.value?.serving[0] ? 'ok' : 'none', staging.value?.serving[0] ? 'Running' : 'Unknown', staging.value?.serving[0] ? staging.value.serving[0].revision : 'No revision is serving'), since: ago(stagingRev?.createdAt) }] : []),
      ],
    });
  }));

  // --- releases -----------------------------------------------------------
  async function releaseState(userToken?: string, maxAge?: number) {
    const headRead = head(maxAge);
    const tagRead = tags(maxAge);
    const [h, t, ci, svc, runs, wait] = await Promise.all([headRead, tagRead, ciRuns(), apiService(maxAge), releaseRuns(maxAge), waiting(tagRead, headRead)]);
    const sha = h.value?.sha;
    const full = fullRunFor(ci.value, sha);
    const testsGreen = Boolean(full && full.status === 'completed' && full.conclusion === 'success');
    const tag = sha ? `rel-${sha7(sha)}` : '';
    const stagedRev = svc.value?.revisions.find((x) => x.tags.includes(tag)) || null;
    const traffic = svc.value?.serving;
    const serving = traffic?.length === 1 && traffic[0].percent === 100 ? traffic[0].revision : null;
    const tagged = Boolean(sha && t.ok && t.value.some(x => x.sha === sha && x.name === tag));
    const servingTarget = Boolean(sha && (stagedRev?.name === serving || serving === sha || (tagged && serving === sha7(sha))));
    const released = Boolean(servingTarget && svc.ok && svc.value.serving.length === 1 && svc.value.serving[0].percent === 100) || (wait.ok && onlyReleaseRecord(wait.value));
    const conflictingTag = h.ok && svc.ok && !released && tagged;
    const busy = (runs.value || []).find((x) => x.status !== 'completed') || null;
    let pending: Array<{ runId: number; environment: string; canApprove: boolean }> = [];
    if (busy && busy.status === 'waiting' && userToken) {
      try {
        pending = (await github.pendingDeployments(busy.id, userToken)).map((p) => ({ runId: busy.id, environment: p.environment, canApprove: p.canApprove }));
      } catch {
        pending = [];
      }
    }
    const reachable = h.ok && ci.ok && svc.ok && runs.ok && t.ok;
    const next: 'UNKNOWN' | 'BUSY' | 'NOTHING' | 'TESTS' | 'TESTS_RUNNING' | 'STAGE' | 'RELEASE' =
      !reachable ? 'UNKNOWN' : busy ? 'BUSY' : conflictingTag ? 'UNKNOWN' : released ? 'NOTHING' : full && full.status !== 'completed' ? 'TESTS_RUNNING' : !testsGreen ? 'TESTS' : !stagedRev ? 'STAGE' : 'RELEASE';
    return { h, t, ci, svc, runs, wait, sha, full, testsGreen, tag, stagedRev, serving, released, conflictingTag, busy, pending, next };
  }

  // A workflow approval is evidence of permission, never proof that a browser received that build.
  async function publication(s: Awaited<ReturnType<typeof releaseState>>, freshRead = false) {
    const target = !s.h.ok ? null : s.t.ok && s.wait.ok && onlyReleaseRecord(s.wait.value)
      ? s.t.value[0]?.sha ?? null : s.h.value.sha;
    const web = async () => {
      const runs = await github.runs('release-books-frontend.yml', { branch: 'main', perPage: 20 });
      const run = runs.find(r => r.headSha === target && r.event === 'workflow_dispatch');
      if (!run) return null;
      const steps = await github.runSteps(run.id);
      return { run, platformBuilt: steps.some(step => step.name === 'Build platform frontend' && step.conclusion !== 'skipped') };
    };
    const [front, checks, ready, history] = await Promise.all([
      ghOn && target ? checked('web-review:' + target, web, freshRead ? 0 : undefined) : null,
      checked('release-hosts', () => Promise.all(PLATFORM_SURFACES.map(host =>
        config.devFakes ? { ...host, sha: null, status: 'NO_VERSION' as const } : inspectShell(host, publicFetch)
      )), freshRead ? 0 : 15_000),
      checked('ready', () => cloud.ready(), freshRead ? 0 : 15_000),
      target ? store.listAudit({ action: 'RELEASE_CHECK', target, limit: 200 }) : [],
    ]);
    const review = front?.ok ? front.value : null;
    const releaseRun = s.runs.ok ? s.runs.value.find(r => r.workflow === config.workflows.release && r.headSha === target) : null;
    return releaseEvidence({
      consoleRevision: config.consoleRevision, target, service: s.svc.ok ? s.svc.value : null, tags: s.t.ok ? s.t.value : [], ready: ready.ok ? ready.value : null,
      checkedAt: Math.min(checks.checkedAt ?? now(), ready.checkedAt ?? now(), s.svc.checkedAt ?? now()),
      hosts: checks.ok ? checks.value : PLATFORM_SURFACES.map(host => ({ ...host, sha: null, status: 'UNAVAILABLE' as const })),
      webRun: review?.run ?? null, platformBuilt: Boolean(review?.platformBuilt), releaseRun: releaseRun ?? null, history, preview: config.devFakes,
    });
  }

  guarded.post('/releases/evidence', ...change('ENGINEER'), wrap(async (req, res) => {
    const parsed = decision.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Choose the check you performed and describe the result.' });
    const { target, destination, observation, check, result, note } = parsed.data;
    if (check === 'PLAN' && me(res).role !== 'OWNER') return res.status(403).json({ error: 'Only an owner may change the release plan.' });
    forget('head', 'service', 'tags');
    const state = await releaseState();
    const evidence = await publication(state, true);
    const row = evidence.rows.find(item => item.id === destination);
    if (!row || target !== evidence.target || observation !== row.observation || !state.h.ok
      || (result === 'UNCHANGED' ? !row.canLeave : result === 'INCLUDE' ? row.status !== 'UNCHANGED' : !row.matched))
      return res.status(409).json({ error: 'The version or its checks have changed. Check again before recording a result.' });
    const latest = await github.mainHead().catch(() => null);
    if (latest?.sha !== state.h.value.sha) return res.status(409).json({ error: 'The proposed version changed. Check again.' });
    await logLine(me(res), req, 'RELEASE_CHECK', target, { destination, observation, result, check, preview: config.devFakes }, note);
    res.status(201).json({ recorded: true });
  }));

  guarded.get('/releases', wrap(async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    // A replacement decision can keep the same target and wording. Recheck
    // release identities and destinations on copy, not on every dashboard read.
    const handover = req.query.handover === '1';
    const s = await releaseState(sess(res).tok, handover ? 0 : undefined);
    const testsAvailable = ghOn && s.h.ok && s.ci.ok;
    const observed = await publication(s, handover).catch(() => null);
    // Previously published pages have a fixed row directory. Report the new
    // service separately while including it in the overall status above.
    const evidence = observed && { ...observed,
      rows: observed.rows.filter(row => row.id !== 'consoleService'),
      consoleService: observed.rows.find(row => row.id === 'consoleService'),
    };
    const active = s.svc.ok && s.serving ? s.svc.value.serving[0] : null;
    const activeTag = s.svc.value?.revisions.find(({ name }) => name === active?.revision)?.tags.find((tag) => tag.startsWith('rel-'));
    res.json({
      github: ghOn, preview: config.devFakes, evidence, conflictingTag: s.conflictingTag,
      reachable: s.next !== 'UNKNOWN',
      next: s.next,
      head: s.h.value ? { sha: s.h.value.sha, short: sha7(s.h.value.sha), message: s.h.value.message, date: s.h.value.date } : null,
      testsAvailable,
      tests: testsAvailable && s.full ? { status: s.full.status, conclusion: s.full.conclusion, url: s.full.url, at: s.full.updatedAt } : null,
      staged: s.stagedRev ? { revision: s.stagedRev.name, tag: s.tag, createdAt: s.stagedRev.createdAt } : null,
      serving: s.svc.ok ? s.serving : null,
      activeDeployment: active?.since ? { revision: active.revision, tag: activeTag || null, at: active.since } : null,
      historyReachable: ghOn && s.t.ok,
      waiting: changeList(s.wait, s.t.value?.[0]?.name),
      revisions: (s.svc.value?.revisions || []).map((x) => ({ name: x.name, createdAt: x.createdAt, tag: x.tags.find((y) => y.startsWith('rel-')) || null, serving: s.svc.ok && x.name === s.serving })),
      // Keep every active run visible, including older approvals linked from Notifications.
      runs: (s.runs.value || []).filter((run, index) => index < 12 || run.status !== 'completed').map((x) => ({ id: x.id, kind: x.workflow === config.workflows.rollback ? 'Roll back' : 'Release', title: x.title, status: x.status, conclusion: x.conclusion, actor: x.actor, at: x.createdAt, url: x.url })),
      pending: s.pending,
      history: (s.t.value || []).map((x) => ({ tag: x.name, short: sha7(x.sha), by: x.by, at: x.date, message: x.message })),
    });
  }));

  // One shared scan for the live release, even when several people open the page together.
  let releaseTrafficCheck: { liveAt: number; until: number; result: Promise<ReleaseTraffic | null> } | null = null;
  function readReleaseTraffic(liveAt: number, at: number) {
    if (!cloud.releaseTraffic || at < liveAt + RELEASE_WINDOW_MS + RELEASE_SETTLE_MS || at - (liveAt - RELEASE_WINDOW_MS) >= RELEASE_LOG_RETENTION_MS) return null;
    if (releaseTrafficCheck?.liveAt === liveAt && releaseTrafficCheck.until > at) return releaseTrafficCheck.result;
    const result = cloud.releaseTraffic(liveAt).catch(() => null);
    releaseTrafficCheck = { liveAt, until: at + 120_000, result };
    return result;
  }

  async function releaseHealth() {
    const [service, ready, alarmSource, history] = await Promise.all([
      apiService(), checked('ready', () => cloud.ready()),
      readAlarms ? checked(alarmCacheKey, readAlarms, 30_000) : null,
      ghOn ? tags() : null,
    ]);
    const at = now();
    const serving = service.ok && service.value.serving.length === 1 && service.value.serving[0].percent === 100 ? service.value.serving[0] : null;
    const since = serving?.since ? Date.parse(serving.since) : NaN;
    const liveAt = Number.isFinite(since) && since > RELEASE_WINDOW_MS && since <= at ? since : null;
    const tag = service.value?.revisions.find(({ name }) => name === serving?.revision)?.tags.find((name) => name.startsWith('rel-')) ?? null;
    const recordedTags = history?.ok ? history.value : [];
    const earlier = liveAt === null ? null : recordedTags.find((entry) => entry.name !== tag && entry.name !== `rel-${serving?.revision}` && Date.parse(entry.date) < liveAt);
    const previous = serving?.previousRevision ? {
      label: `rel-${serving.previousRevision}`, recorded: false,
      tag: recordedTags.find(({ name }) => name === `rel-${serving.previousRevision}`)?.name ?? null,
    } : earlier ? { label: earlier.name, recorded: true, tag: earlier.name } : null;
    const traffic = liveAt === null ? null : await readReleaseTraffic(liveAt, at);
    const readiness = ready.ok ? ready.value.ok : null;
    const alarms = RELEASE_ALARMS.map((id) => {
      const alarm = alarmSource?.ok ? alarmSource.value.find((item) => item.id === id) : null;
      return { id, title: ALARMS[id].title, state: alarm?.state ?? null, changedAt: alarm?.changedAt ?? null };
    });
    return {
      preview: config.devFakes,
      live: serving ? { revision: tag || serving.revision, at: liveAt } : null,
      previous,
      ...assessReleaseHealth({ liveAt, ready: readiness, alarms: alarms.map(({ state }) => state), traffic, at }),
      at, readiness, alarms, traffic,
      windowMinutes: RELEASE_WINDOW_MINUTES, minRequests: RELEASE_MIN_REQUESTS,
    };
  }

  // The edge secret middleware has authenticated the Pages forwarder before it can assert this header.
  const workersAi = (req: Request) => Boolean(config.edgeSecret) && req.get('x-console-workers-ai') === '1';
  const previewAdvice = !config.production && Boolean(cloud.explainRelease);

  guarded.get('/releases/health', wrap(async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    res.json({ ...await releaseHealth(), aiAvailable: workersAi(req) || previewAdvice });
  }));

  const adviceAttempts: number[] = [];
  let adviceRunning = false;
  guarded.post('/releases/health/explain', requireRole('ENGINEER'), wrap(async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const useWorkersAi = workersAi(req);
    if (!useWorkersAi && !previewAdvice) return res.status(503).json({ error: 'Free AI explanations are unavailable in this Console.' });
    const at = now();
    while (adviceAttempts.length && adviceAttempts[0] <= at - 3_600_000) adviceAttempts.shift();
    if (adviceRunning || adviceAttempts.length >= 20 || at - (adviceAttempts.at(-1) ?? -Infinity) < 15_000) {
      return res.status(429).json({ error: 'The explain tool is busy or has reached its usage limit. Try again later.' });
    }
    adviceRunning = true;
    try {
      const { live, status, trafficState, readiness, concerns, alarms, traffic, windowMinutes } = await releaseHealth();
      if (!live?.at) return res.status(409).json({ error: 'The Console needs a confirmed go-live time before it can explain the release.' });
      const evidence: ReleaseAdviceEvidence = { status, trafficState, readiness, concerns, alarms: alarms.map(({ id, state }) => ({ id, state })), traffic, windowMinutes };
      adviceAttempts.push(now());
      if (useWorkersAi) {
        res.setHeader('x-console-ai-evidence', '1');
        return res.json({ evidence, live });
      }
      const text = await cloud.explainRelease!(evidence);
      res.json({ text, live });
    } catch {
      res.status(503).json({ error: 'The Console could not prepare a release explanation. The release evidence is still available.' });
    } finally {
      adviceRunning = false;
    }
  }));

  guarded.get('/integrations', wrap(async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const [alarms, git, pages] = await Promise.all([
      readAlarms ? checked(alarmCacheKey, readAlarms, 30_000) : null,
      ghOn ? head() : null,
      cfOn ? checked('pages:web', () => cloud.pages(config.cloudflare.webProject), 60_000) : null,
    ]);
    const state = (source: Checked<unknown> | null) => source === null ? 'OFF' : source.ok ? 'CONNECTED' : 'UNREACHABLE';
    res.json({
      preview: config.devFakes,
      cloudWatch: state(alarms), github: state(git), cloudflare: state(pages),
      bedrock: 'OFF', // Older Console pages read this field until the next Pages deploy.
      workersAi: workersAi(req) || previewAdvice ? 'CONFIGURED' : 'OFF',
      dashboards: { grafana: config.integrations.grafana, glitchtip: config.integrations.glitchtip, uptimeKuma: config.integrations.uptimeKuma },
    });
  }));

  guarded.get('/notifications', wrap(async (_req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const [alarmSource, incidents, runs, checks] = await Promise.all([
      readAlarms ? checked(alarmCacheKey, readAlarms, 30_000) : null,
      store.listIncidents().catch(() => null),
      ghOn ? releaseRuns() : null,
      checkHistory(),
    ]);
    const latestCheck = checks?.ok ? checks.value[0] : null;
    const checkNeedsReview = latestCheck && (
      Object.values(latestCheck.stores ?? {}).includes(false) ||
      latestCheck.workers?.failing || latestCheck.workers?.late || latestCheck.signals?.flagged
    );
    const active = await Promise.all((incidents ?? []).filter(({ step }) => step !== 'VERIFIED').map(row => incidentView(row, me(res))));
    const tracked = new Set((incidents ?? []).map(({ alarmId, detectedAt }) => `${alarmId}:${detectedAt}`));
    const events = [
      ...(checkNeedsReview && latestCheck ? [{
        id: 'platform-check:' + latestCheck.id, kind: 'PLATFORM_CHECK', label: 'Platform check needs attention',
        at: Date.parse(latestCheck.at), href: '/control?' + new URLSearchParams({ task: 'checks', run: latestCheck.id }),
      }] : []),
      ...(alarmSource?.ok ? alarmSource.value : []).filter(({ id, state, changedAt }) => state === 'ALARM' && !tracked.has(`${id}:${changedAt}`)).map(({ id, changedAt }) => ({
        id: `alarm:${id}:${changedAt}`, kind: 'ALARM', alarmId: id, label: ALARMS[id].title, at: changedAt, href: `/monitoring?alarm=${id}`,
      })),
      ...active.map(({ id, alarmId, owner, detectedAt, step, contact, events: history }) => {
        const updates = history.filter(event => 'step' in event || event.kind === 'CONTACT');
        const late = contact?.available && contact.overdue;
        // Ticket links are append-only. Count links even when two arrive in
        // the same millisecond, without putting ticket references in the inbox.
        const reports = history.filter(event => 'kind' in event && event.kind === 'SUPPORT');
        const supportCount = reports.length;
        const revision = contact ? `:${updates.length}:${!contact.available ? 'check' : late ? 'late' : 'assigned'}` : '';
        // A new warning for the same service can arrive while an earlier incident is still open.
        const current = alarmSource?.ok ? alarmSource.value.find(alarm => alarm.id === alarmId) : null;
        const clearedAt = current?.state === 'OK' && current.changedAt != null && current.changedAt > detectedAt ? current.changedAt : undefined;
        const alarmState = clearedAt !== undefined ? 'OK' : current?.state === 'ALARM' && current.changedAt === detectedAt ? 'ALARM' : null;
        // Clearing a warning starts a client retest. Distinguish it even when
        // a later ticket or contact update determines the displayed time.
        const reading = clearedAt !== undefined ? `:cleared:${clearedAt}` : alarmState === null ? ':unknown' : '';
        const at = Math.max(updates.at(-1)?.at ?? detectedAt, reports.at(-1)?.at ?? 0, late ? contact.nextAt : 0, clearedAt ?? 0);
        const linked = supportCount ? ':tickets:' + supportCount : '';
        return { id: `incident:${id}:${step}:${at}${revision}${linked}${reading}`, kind: 'INCIDENT', incidentId: id, detectedAt, step, supportCount, ...(contact && { contact }), label: ALARMS[alarmId].title,
          alarmId, alarmState, clearedAt, at, openedBy: owner, href: `/monitoring?incident=${encodeURIComponent(id)}` };
      }),
      ...(runs?.ok ? runs.value : []).filter(({ status }) => status === 'waiting').map(({ id, title, updatedAt }) => ({
        id: `approval:${id}`, kind: 'APPROVAL', runId: id, label: title, at: Date.parse(updatedAt) || null, href: `/releases?run=${id}`,
      })),
    ].sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
    res.json({ preview: config.devFakes, events, incomplete: !incidents || !alarmSource?.ok || !runs?.ok || checks?.ok === false });
  }));

  guarded.get('/releases/runs/:id', wrap(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id)) return res.status(400).json({ error: 'Not a run.' });
    const steps = await checked(`steps:${id}`, () => github.runSteps(id), 5000);
    res.json({ reachable: steps.ok, steps: (steps.value || []).filter((x) => !/^(Set up job|Complete job|Post )/.test(x.name)) });
  }));

  // A confirmation may have waited for a phone code. Compare the version the
  // operator actually saw with fresh source results before dispatching anything.
  function currentRelease() {
    forget('head', 'tags', 'ci', 'service', 'releaseRuns');
    return releaseState();
  }
  const changedRelease = (res: Response) => res.status(409).json({
    code: 'REVIEW_CHANGED',
    error: 'The versions could not be matched to your review. Nothing was started. Check Releases again with the release owner.',
  });

  guarded.post('/releases/tests', ...onGitHub('ENGINEER'), wrap(async (req, res) => {
    const s = await currentRelease();
    if (!s.h.ok || !s.ci.ok || !s.sha) return res.status(503).json({ error: 'GitHub could not be reached. Nothing was started.' });
    if (req.body?.sha !== s.sha || s.next !== 'TESTS') return changedRelease(res);
    if (await act(req, res, { action: 'FULL_TESTS_STARTED', target: sha7(s.sha) }, () => github.dispatch(sess(res).tok, config.workflows.ci, {}))) {
      forget('ci');
      res.status(202).json({ ok: true });
    }
  }));

  const startRelease = (mode: 'stage' | 'go', need: Role) =>
    guarded.post(`/releases/${mode}`, ...onGitHub(need), wrap(async (req, res) => {
      const why = mode === 'go' ? reason.safeParse(req.body?.reason) : null;
      if (why && !why.success) return res.status(400).json({ error: 'Say what this release is, in a few words.' });
      const s = await currentRelease();
      if (s.conflictingTag) return res.status(503).json({ error: 'The release record and the running service disagree. Ask Engineering to check both before continuing.' });
      if (s.next === 'UNKNOWN' || !s.sha) return res.status(503).json({ error: 'GitHub or the cloud could not be reached. Nothing was started.' });
      if (s.released) return res.status(409).json({ error: 'This release has already been recorded. Verify each site before proceeding.' });
      if (s.busy) return res.status(409).json({ error: 'A release is already running. Wait for it to finish.' });
      if (!s.testsGreen) return res.status(409).json({ error: 'The full tests have not passed on this commit. Run them first.' });
      if (mode === 'go' && !s.stagedRev) return res.status(409).json({ error: 'This commit is not staged yet. Stage it first.' });
      if (req.body?.sha !== s.sha || (mode === 'stage' && s.next !== 'STAGE')) return changedRelease(res);
      if (mode === 'go' && (!s.serving || req.body.serving !== s.serving || req.body.staged !== s.stagedRev?.name)) return changedRelease(res);
      const what = { action: mode === 'go' ? 'RELEASE_STARTED' : 'RELEASE_STAGED', target: sha7(s.sha), reason: why?.data, detail: { sha: s.sha, serving: s.serving, staged: s.stagedRev?.name ?? null } };
      if (await act(req, res, what, () => github.dispatch(sess(res).tok, config.workflows.release, { mode, sha: s.sha! }))) {
        forget('releaseRuns');
        res.status(202).json({ ok: true });
      }
    }));
  startRelease('stage', 'ENGINEER');
  startRelease('go', 'OWNER');

  guarded.post('/releases/runs/:id/approve', ...onGitHub('OWNER'), wrap(async (req, res) => {
    const id = Number(req.params.id);
    forget('releaseRuns');
    const runs = await releaseRuns();
    const run = (runs.value || []).find((x) => x.id === id);
    if (!run) return res.status(404).json({ error: 'That run is not a release.' });
    if (!runs.ok || run.status !== 'waiting') return res.status(409).json({ error: 'Cannot confirm this run is waiting. Check its status again.' });
    const pending = await github.pendingDeployments(id, sess(res).tok);
    const mine = pending.filter((p) => p.canApprove);
    if (!mine.length) return res.status(409).json({ error: 'Nothing on this run is waiting for your approval.' });
    // A later step on the same run can request another environment during code entry.
    const reviewed = z.array(z.string().min(1)).safeParse(req.body?.environments);
    if (!reviewed.success || reviewed.data.length !== mine.length || !mine.every(p => reviewed.data.includes(p.environment))) {
      return res.status(409).json({ error: 'Approval details have changed. Refresh Releases and review the destinations again.' });
    }
    if (await act(req, res, { action: 'RELEASE_APPROVED', target: `run ${id}`, detail: { title: run.title, environments: mine.map((p) => p.environment) } }, () => github.approveRun(sess(res).tok, id, mine.map((p) => p.environmentId), `Approved in the Console by ${me(res).name}.`))) {
      forget('releaseRuns');
      res.json({ ok: true });
    }
  }));

  guarded.post('/releases/rollback', ...onGitHub('ENGINEER'), wrap(async (req, res) => {
    const parsed = z.object({ revision: z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/), reason }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Pick a revision and say why.' });
    forget('service', 'releaseRuns');
    const [svc, runs] = await Promise.all([apiService(), releaseRuns()]);
    if (!svc.ok || !runs.ok) return res.status(503).json({ error: 'Could not check live traffic and current runs. Nothing was started.' });
    if (runs.value.some(run => run.status !== 'completed')) return res.status(409).json({ error: 'Another release or rollback is still open. Ask the release owner to check that run first.' });
    if (!svc.value.revisions.some((x) => x.name === parsed.data.revision)) return res.status(404).json({ error: 'That revision does not exist.' });
    if (svc.value.serving[0]?.revision === parsed.data.revision && svc.value.serving[0].percent === 100) return res.status(409).json({ error: 'That revision is the one serving now.' });
    if (svc.value.serving.length !== 1 || svc.value.serving[0].percent !== 100 ||
        req.body.serving !== svc.value.serving[0].revision) return changedRelease(res);
    const what = { action: 'ROLLED_BACK', target: parsed.data.revision, reason: parsed.data.reason, detail: { from: svc.value.serving[0]?.revision || null } };
    if (await act(req, res, what, () => github.dispatch(sess(res).tok, config.workflows.rollback, { revision: parsed.data.revision, reason: parsed.data.reason }))) {
      forget('releaseRuns', 'service');
      res.status(202).json({ ok: true });
    }
  }));

  // --- pull requests ------------------------------------------------------
  type Proposal = Awaited<ReturnType<GitHub['openPulls']>>[number];
  function mergeBlock(p: Proposal, marks: ReturnType<typeof marksFor>) {
    if (p.base !== 'main') return 'This change targets another branch. Ask the author to confirm the review order before merging.';
    if (p.draft) return 'It is still a draft.';
    if (p.filesTruncated) return 'It changes more files than the Console can read. Review this one on GitHub.';
    if (blocksConsoleMerge(marks)) return 'It changes how releases or sign-in work. Review this one on GitHub.';
    if (p.checks === 'RED') return 'Its checks are failing.';
    if (p.checks === 'RUNNING') return 'Its checks are still running.';
    if (p.checks !== 'GREEN') return 'No checks have run on it.';
    if (p.review === 'CHANGES_REQUESTED') return 'The reviewer asked for changes. Ask the author to address them.';
    if (p.review === 'REVIEW_REQUIRED') return 'GitHub requires a review. Ask the assigned reviewer to check this version.';
    if (p.mergeable === 'CONFLICTING') return 'Edits overlap with other changes. Ask the author to resolve them and rerun checks.';
    if (p.mergeable !== 'MERGEABLE' || !p.headSha || !p.baseSha) return 'GitHub has not confirmed whether this version can be merged. Check again.';
    return null;
  }
  const describe = (p: Proposal) => {
    const marks = marksFor(p.files);
    return {
      number: p.number, title: p.title, url: p.url, body: p.body, draft: p.draft, branch: p.branch,
      base: p.base, baseSha: p.baseSha, headSha: p.headSha, review: p.review, crossRepository: p.crossRepository,
      author: p.author, writtenBy: writtenBy(p.branch, p.author, p.authorIsBot), checks: p.checks,
      fullTests: p.labels.includes('full-tests'), additions: p.additions, deletions: p.deletions, changedFiles: p.changedFiles,
      files: p.files, filesTruncated: p.filesTruncated, marks, createdAt: p.createdAt, pushedAt: p.pushedAt,
      cannotMerge: mergeBlock(p, marks),
    };
  };

  guarded.get('/pulls', wrap(async (_req, res) => {
    const open = await pulls();
    res.json({ github: ghOn, reachable: open.ok, checkedAt: open.checkedAt, pulls: (open.value || []).map(describe) });
  }));

  async function findPull(req: Request, res: Response) {
    const n = Number(req.params.n);
    forget('pulls');
    const open = await pulls();
    if (!open.ok) {
      res.status(503).json({ error: 'GitHub could not be reached. Nothing was changed.' });
      return null;
    }
    const p = (open.value || []).find((x) => x.number === n);
    if (!p) {
      res.status(404).json({ error: 'That pull request is no longer open. Check again.' });
      return null;
    }
    // Recheck the exact comparison the operator read, including after a code prompt.
    const reviewed = req.body;
    if (!p.headSha || !p.baseSha || !p.base || reviewed?.headSha !== p.headSha ||
        reviewed?.baseSha !== p.baseSha || reviewed?.base !== p.base) {
      res.status(409).json({ error: 'The proposal or its destination changed or could not be verified. Please review both versions before continuing.' });
      return null;
    }
    return p;
  }

  guarded.post('/pulls/:n/full-tests', ...onGitHub('ENGINEER'), wrap(async (req, res) => {
    const p = await findPull(req, res);
    if (!p) return;
    if (p.labels.includes('full-tests')) return res.status(409).json({ error: 'Full tests were already requested. Check their progress on GitHub.' });
    if (await act(req, res, { action: 'PR_FULL_TESTS', target: `#${p.number}`, detail: { title: p.title, sha: p.headSha } }, () => github.addLabel(sess(res).tok, p.number, 'full-tests'))) {
      forget('pulls');
      res.json({ ok: true });
    }
  }));

  guarded.post('/pulls/:n/merge', ...onGitHub('OWNER'), wrap(async (req, res) => {
    const p = await findPull(req, res);
    if (!p) return;
    const d = describe(p);
    if (d.cannotMerge) return res.status(409).json({ error: d.cannotMerge });
    if (await act(req, res, { action: 'PR_MERGED', target: `#${p.number}`, detail: { title: p.title, sha: p.headSha, base: p.base, baseSha: p.baseSha, marks: d.marks } }, () => github.merge(sess(res).tok, p.number, p.headSha))) {
      forget('pulls', 'head');
      res.json({ ok: true });
    }
  }));

  guarded.post('/pulls/:n/close', ...onGitHub('ENGINEER'), wrap(async (req, res) => {
    const why = reason.safeParse(req.body?.reason);
    if (!why.success) return res.status(400).json({ error: 'Say why it is being closed.' });
    const p = await findPull(req, res);
    if (!p) return;
    if (await act(req, res, { action: 'PR_CLOSED', target: `#${p.number}`, reason: why.data, detail: { title: p.title, sha: p.headSha, base: p.base } }, () => github.close(sess(res).tok, p.number, `Closed from the Console by ${me(res).name}: ${why.data}`))) {
      forget('pulls');
      res.json({ ok: true });
    }
  }));

  // --- audit and members --------------------------------------------------
  guarded.get('/audit', wrap(async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const day = z.iso.date().refine(value => value >= '0001-01-01');
    const parsed = z.object({
      from: day.optional(), to: day.optional(), action: z.string().optional(), who: z.string().optional(),
      before: z.string().regex(/^[1-9][0-9]{0,18}$/).refine(value => value.length < 19 || value <= '9223372036854775807').optional(),
    }).safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ error: 'Check the dates or refresh the audit log.' });
    const { from, to, action, who, before } = parsed.data;
    if (from && to && from > to) return res.status(400).json({ error: 'Choose an end date on or after the start date.' });
    const midnight = (day: string) => Date.parse(day + 'T00:00:00+05:30');
    const rows = await store.listAudit({
      from: from ? new Date(midnight(from)) : undefined, until: to ? new Date(midnight(to) + 86400000) : undefined,
      action, memberId: who, beforeId: before, limit: 201,
    });
    const events = rows.slice(0, 200);
    res.json({ checkedAt: new Date(now()), next: rows.length > events.length ? events.at(-1)?.id : null,
      events: events.map((e) => ({ id: e.id, at: e.at, who: e.actor, action: e.action, target: e.target, reason: e.reason, detail: e.detail })) });
  }));

  guarded.get('/members', requireRole('OWNER'), wrap(async (_req, res) => {
    res.json({ members: (await store.listMembers()).map(publicMember), clor: clorOn, github: ghOn, password: pwOn });
  }));

  const newMember = z.object({
    email: emailField.optional(),
    githubLogin: z.string().trim().regex(/^[A-Za-z0-9-]{1,39}$/).optional(),
    clorEmail: z.string().trim().toLowerCase().email().max(200).optional(),
    role: z.enum(['OWNER', 'ENGINEER', 'VIEWER']),
    reason,
  });

  guarded.post('/members', ...change('OWNER'), wrap(async (req, res) => {
    const parsed = newMember.safeParse(req.body);
    if (!parsed.success || (!parsed.data.email && !parsed.data.githubLogin && !parsed.data.clorEmail)) return res.status(400).json({ error: 'A way to sign in (an email address, a GitHub username or a CLOR login address), a role and a reason.' });
    const { email, githubLogin, clorEmail, role } = parsed.data;
    if (email && !pwOn) return res.status(409).json({ error: 'Sign-in with an email address and password is not set up for the Console.' });
    if (githubLogin && !ghOn) return res.status(409).json({ error: 'GitHub is not connected to the Console yet. Add them by email address.' });
    if (clorEmail && !clorOn) return res.status(409).json({ error: 'Sign-in with CLOR is not set up yet. Add them another way.' });
    const who = githubLogin ? await github.userByLogin(githubLogin) : null;
    if (githubLogin && !who) return res.status(404).json({ error: 'GitHub has no person with that username.' });
    if ((email && ownerEmail(email)) || (who && config.ownerGithubIds.includes(who.id)) || (clorEmail && ownerClor(clorEmail))) {
      return res.status(409).json({ code: 'MANAGED_OWNER', error: 'This sign-in is reserved for a Console owner. No member was added. Ask the team responsible for Console access to check it.' });
    }
    const name = email || who?.login || clorEmail!;
    /* Shown once, here; only its hash is kept. Good for three days. */
    const setupCode = email ? newSetupCode() : null;
    try {
      const row = await store.createMember({
        name, role, githubUserId: who?.id || null, githubLogin: who?.login || null, clorUserId: null, clorEmail: clorEmail || null,
        addedBy: me(res).id, email: email || null, setupCodeHash: setupCode ? hashSetupCode(setupCode) : null,
        setupExpiresAt: setupCode ? new Date(now() + 3 * 86_400_000) : null,
      }, {
        memberId: me(res).id, actor: me(res).name, action: 'MEMBER_ADDED', target: name, reason: parsed.data.reason, ip: req.ip || null,
        detail: { email: email || null, githubUserId: who?.id || null, clorEmail: clorEmail || null, role },
      });
      res.status(201).json({ member: publicMember(row), setupCode });
    } catch (e) {
      if (!(e instanceof MemberExistsError)) throw e;
      res.status(409).json({ code: 'MEMBER_EXISTS', error: 'This sign-in already belongs to a Console member. Refresh members and check their current access.' });
    }
  }));

  guarded.patch('/members/:id', ...change('OWNER'), wrap(async (req, res) => {
    const parsed = z.object({ role: z.enum(['OWNER', 'ENGINEER', 'VIEWER']).optional(), active: z.boolean().optional(), resetAuthenticator: z.literal(true).optional(), resetPassword: z.literal(true).optional(), reviewedRevision: z.number().int().positive().optional(), reason }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'A change and a reason.' });
    const was = await store.getMember(String(req.params.id));
    if (!was) return res.status(404).json({ error: 'No such member.' });
    const { role, active, resetAuthenticator, resetPassword, reviewedRevision } = parsed.data;
    if ([role, active, resetAuthenticator, resetPassword].filter(v => v !== undefined).length !== 1) {
      return res.status(400).json({ error: 'Choose one member change at a time.' });
    }
    if (resetPassword && (!pwOn || !was.email)) return res.status(409).json({ error: 'This member does not sign in with a password.' });
    if (isBootstrap(was) && (role || active === false)) return res.status(409).json({ error: 'This owner is set in the Console service itself and cannot be changed here.' });
    if (was.id === me(res).id && (active === false || (role && role !== 'OWNER'))) return res.status(409).json({ error: 'You cannot remove your own access.' });
    const changed = () => res.status(409).json({ code: 'MEMBER_CHANGED', error: 'Refresh members and review their current access before making a change.' });
    if (reviewedRevision !== was.revision) return changed();
    const setupCode = resetPassword ? newSetupCode() : null;
    const after = { role: role ?? was.role, active: active ?? was.active };
    const row = await store.changeAccess(was.id, reviewedRevision, {
      ...after, resetAuthenticator: Boolean(resetAuthenticator),
      ...(setupCode ? { setup: { hash: hashSetupCode(setupCode), expiresAt: new Date(now() + 3 * 86_400_000) } } : {}),
    }, {
      memberId: me(res).id, actor: me(res).name, action: 'MEMBER_CHANGED', target: was.name, reason: parsed.data.reason, ip: req.ip || null,
      detail: { before: { role: was.role, active: was.active }, after, resetAuthenticator: Boolean(resetAuthenticator), resetPassword: Boolean(resetPassword) },
    });
    if (!row) return changed();
    res.json({ member: publicMember(row), setupCode });
  }));

  r.use(guarded);
  app.use('/api', r);

  app.use((_req, res) => res.status(404).json({ error: 'Not found.' }));
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error(err instanceof Error ? err.stack || err.message : err);
    res.status(500).json({ error: 'Something went wrong in the Console.' });
  });
  return app;
}
