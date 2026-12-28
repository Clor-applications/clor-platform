import { randomUUID } from 'node:crypto';

import type { Pool } from 'pg';
import { ticketsMatch } from './incidents.js';
import type { Incident, IncidentContact, IncidentEvent, IncidentStep, RequestEvidence, SupportEvidence } from './incidents.js';

export type Role = 'OWNER' | 'ENGINEER' | 'VIEWER';
export const ROLES: Role[] = ['VIEWER', 'ENGINEER', 'OWNER'];
export const atLeast = (have: Role, need: Role) => ROLES.indexOf(have) >= ROLES.indexOf(need);

/** A person. They sign in with GitHub, with their CLOR staff login, or both. */
export interface Member {
  revision: number;
  id: string;
  name: string;
  role: Role;
  active: boolean;
  githubUserId: string | null;
  githubLogin: string | null;
  /** The CLOR platform user id, bound the first time they sign in with CLOR. */
  clorUserId: string | null;
  /** The address they were added by. It decides access only until `clorUserId` is bound. */
  clorEmail: string | null;
  /** For sign-in with a password. Lower case. */
  email: string | null;
  passwordHash: string | null;
  /** Hash of the one-time code that lets them choose a password, and when it stops working. */
  setupCodeHash: string | null;
  setupExpiresAt: Date | null;
  totpSecretEnc: string | null;
  totpEnabledAt: Date | null;
  totpLastStep: number | null;
  addedBy: string | null;
  createdAt: Date;
}

export interface AuditEvent {
  id: string;
  at: Date;
  memberId: string;
  actor: string;
  action: string;
  target: string;
  reason: string | null;
  detail: Record<string, unknown>;
  ip: string | null;
}

export interface AuditFilter {
  from?: Date;
  until?: Date;
  beforeId?: string;
  target?: string;
  action?: string;
  memberId?: string;
  limit: number;
}

export type NewMember = Pick<Member, 'name' | 'role' | 'githubUserId' | 'githubLogin' | 'clorUserId' | 'clorEmail' | 'addedBy'> & Partial<Pick<Member, 'email' | 'setupCodeHash' | 'setupExpiresAt'>>;
export type MemberPatch = Partial<Pick<Member, 'name' | 'role' | 'active' | 'githubUserId' | 'githubLogin' | 'clorUserId' | 'clorEmail' | 'email' | 'passwordHash' | 'setupCodeHash' | 'setupExpiresAt'>>;

type AccessPatch = Pick<Member, 'role' | 'active'> & {
  resetAuthenticator: boolean;
  setup?: { hash: string; expiresAt: Date };
};
type AuditInput = Omit<AuditEvent, 'id' | 'at'>;

export class MemberExistsError extends Error {
  constructor() { super('That sign-in already belongs to a member.'); }
}

export type Duty = { id: string; start: number; end: number; lead: string; backup: string | null };

/** Everything the Console keeps for itself. Two implementations: Postgres, and memory for tests and local preview. */
export interface Store {
  listDuty(at: number): Promise<Duty[]>;
  addDuty(shift: Duty, leadRevision: number, backupRevision: number | null, event: AuditInput): Promise<boolean>;
  removeDuty(id: string, at: number, event: AuditInput): Promise<boolean>;
  ping(): Promise<void>;
  getMember(id: string): Promise<Member | null>;
  findByGithub(githubUserId: string): Promise<Member | null>;
  findByClor(clorUserId: string): Promise<Member | null>;
  findByEmail(email: string): Promise<Member | null>;
  /** A member added by this address who has not signed in with CLOR yet. */
  findWaitingByClorEmail(email: string): Promise<Member | null>;
  listMembers(): Promise<Member[]>;
  createMember(m: NewMember, event?: AuditInput): Promise<Member>;
  updateMember(id: string, patch: MemberPatch): Promise<Member>;
  changeAccess(id: string, revision: number, patch: AccessPatch, event: AuditInput): Promise<Member | null>;
  setTotp(id: string, t: { secretEnc: string | null; enabledAt: Date | null; lastStep: number | null }): Promise<void>;
  setTotpLastStep(id: string, step: number): Promise<void>;
  addAudit(e: Omit<AuditEvent, 'id' | 'at'>): Promise<AuditEvent>;
  listAudit(f: AuditFilter): Promise<AuditEvent[]>;
  listIncidents(ticket?: string): Promise<Incident[]>;
  getIncident(id: string): Promise<Incident | null>;
  openIncident(incident: Incident): Promise<boolean>;
  confirmContact(id: string, reviewedEvents: number, event: IncidentContact): Promise<boolean>;
  advanceIncident(id: string, from: IncidentStep, event: IncidentEvent): Promise<boolean>;
  attachRequest(id: string, event: RequestEvidence | SupportEvidence): Promise<boolean>;
}

const same = (a: string | null, b: string) => (a || '').toLowerCase() === b.toLowerCase();

export function memoryStore(now: () => number = Date.now): Store & { audit: AuditEvent[] } {
  const duty = new Map<string, Duty>();
  const members = new Map<string, Member>();
  const audit: AuditEvent[] = [];
  const incidents = new Map<string, Incident>();
  const find = (test: (m: Member) => boolean) => {
    const m = [...members.values()].find(test);
    return m ? { ...m } : null;
  };
  return {
    audit,
    async ping() {},
    async listDuty(at) {
      return [...duty.values()].filter(s => s.end > at).sort((a, b) => a.start - b.start).map(s => ({ ...s }));
    },
    async addDuty(shift, leadRevision, backupRevision, event) {
      if (members.get(shift.lead)?.revision !== leadRevision || (shift.backup && members.get(shift.backup)?.revision !== backupRevision)) return false;
      if (duty.has(shift.id) || [...duty.values()].some(s => s.start < shift.end && shift.start < s.end)) return false;
      duty.set(shift.id, { ...shift });
      audit.push({ ...event, id: String(audit.length + 1), at: new Date(now()) });
      return true;
    },
    async removeDuty(id, at, event) {
      const shift = duty.get(id);
      if (!shift || shift.end <= at) return false;
      duty.delete(id);
      audit.push({ ...event, id: String(audit.length + 1), at: new Date(now()) });
      return true;
    },
    async getMember(id) {
      return find((m) => m.id === id);
    },
    async findByGithub(githubUserId) {
      return find((m) => m.githubUserId === githubUserId);
    },
    async findByClor(clorUserId) {
      return find((m) => m.clorUserId === clorUserId);
    },
    async findByEmail(email) {
      return find((m) => Boolean(m.email) && same(m.email, email));
    },
    async findWaitingByClorEmail(email) {
      return find((m) => !m.clorUserId && same(m.clorEmail, email));
    },
    async listMembers() {
      return [...members.values()].map((m) => ({ ...m })).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    },
    async createMember(m, event) {
      for (const other of members.values()) {
        if ((m.githubUserId && other.githubUserId === m.githubUserId) ||
          (m.clorUserId && other.clorUserId === m.clorUserId) ||
          (m.email && same(other.email, m.email)) ||
          (m.clorEmail && !m.clorUserId && same(other.clorEmail, m.clorEmail))) throw new MemberExistsError();
      }
      const row: Member = { revision: 1, email: null, setupCodeHash: null, setupExpiresAt: null, ...m, passwordHash: null, id: randomUUID(), active: true, totpSecretEnc: null, totpEnabledAt: null, totpLastStep: null, createdAt: new Date(now()) };
      members.set(row.id, row);
      if (event) audit.push({ ...event, id: String(audit.length + 1), at: new Date(now()) });
      return { ...row };
    },
    async updateMember(id, patch) {
      const m = members.get(id);
      if (!m) throw new Error('No such member.');
      for (const other of members.values()) {
        if (other.id === id) continue;
        if (patch.githubUserId && other.githubUserId === patch.githubUserId) throw new Error('That GitHub account already belongs to a member.');
        if (patch.clorUserId && other.clorUserId === patch.clorUserId) throw new Error('That CLOR login already belongs to a member.');
        if (patch.email && same(other.email, patch.email)) throw new Error('That email address already belongs to a member.');
      }
      Object.assign(m, patch);
      m.revision++;
      return { ...m };
    },
    async changeAccess(id, revision, patch, event) {
      const m = members.get(id);
      if (!m || m.revision !== revision) return null;
      m.role = patch.role;
      m.active = patch.active;
      if (patch.setup) Object.assign(m, { passwordHash: null, setupCodeHash: patch.setup.hash, setupExpiresAt: patch.setup.expiresAt });
      if (patch.resetAuthenticator) Object.assign(m, { totpSecretEnc: null, totpEnabledAt: null, totpLastStep: null });
      m.revision++;
      audit.push({ ...event, id: String(audit.length + 1), at: new Date(now()) });
      return { ...m };
    },
    async setTotp(id, t) {
      const m = members.get(id);
      if (m) Object.assign(m, { revision: m.revision + 1, totpSecretEnc: t.secretEnc, totpEnabledAt: t.enabledAt, totpLastStep: t.lastStep });
    },
    async setTotpLastStep(id, step) {
      const m = members.get(id);
      if (m) m.totpLastStep = step;
    },
    async addAudit(e) {
      const row: AuditEvent = { ...e, id: String(audit.length + 1), at: new Date(now()) };
      audit.push(row);
      return row;
    },
    async listAudit(f) {
      const before = f.beforeId && audit.find(e => e.id === f.beforeId);
      if (f.beforeId && !before) return [];
      return audit
        .filter(e => (!f.from || e.at >= f.from) && (!f.until || e.at < f.until) &&
          (!before || +e.at < +before.at || (+e.at === +before.at && BigInt(e.id) < BigInt(before.id))))
        .filter((e) => (!f.target || e.target === f.target) && (!f.action || e.action === f.action) && (!f.memberId || e.memberId === f.memberId))
        .sort((a, b) => +b.at - +a.at || Number(b.id) - Number(a.id))
        .slice(0, f.limit);
    },
    async listIncidents(ticket) {
      return [...incidents.values()]
        .filter(row => ticket === undefined || row.events.some(event => 'kind' in event && event.kind === 'SUPPORT' && event.code === ticket))
        .sort((a, b) => Number(a.step === 'VERIFIED') - Number(b.step === 'VERIFIED') || b.detectedAt - a.detectedAt)
        .slice(0, 50);
    },
    async getIncident(id) {
      return incidents.get(id) || null;
    },
    async openIncident(incident) {
      if ([...incidents.values()].some((row) => row.alarmId === incident.alarmId
        && (row.step !== 'VERIFIED' || row.detectedAt === incident.detectedAt))) return false;
      incidents.set(incident.id, incident);
      return true;
    },
    async confirmContact(id, reviewedEvents, event) {
      const current = incidents.get(id);
      if (!current || current.step === 'VERIFIED' || current.events.length !== reviewedEvents) return false;
      incidents.set(id, { ...current, events: [...current.events, event] });
      return true;
    },
    async advanceIncident(id, from, event) {
      const current = incidents.get(id);
      if (!current || current.step !== from) return false;
      if (event.step === 'VERIFIED' && (!ticketsMatch(current, event.reviewedTickets)
        || (event.reviewedTickets?.length && !event.note?.trim()))) return false;
      incidents.set(id, { ...current, step: event.step, events: [...current.events, event] });
      return true;
    },
    async attachRequest(id, event) {
      const current = incidents.get(id);
      if (!current || current.step === 'VERIFIED' || current.events.some((row) => 'kind' in row
        && (event.kind === 'SUPPORT' ? row.kind === 'SUPPORT' && row.code === event.code
          : row.kind === 'REQUEST' && row.requestId === event.requestId && row.request.at === event.request.at))) return false;
      incidents.set(id, { ...current, events: [...current.events, event] });
      return true;
    },
  };
}

interface IncidentRow {
  id: string;
  alarm_id: Incident['alarmId'];
  detected_at: Date;
  owner_name: string;
  step: IncidentStep;
  events: Incident['events'];
}

const toIncident = (row: IncidentRow): Incident => ({
  id: row.id,
  alarmId: row.alarm_id,
  detectedAt: row.detected_at.getTime(),
  owner: row.owner_name,
  step: row.step,
  events: row.events,
});

const toMember = (r: Record<string, unknown>): Member => ({
  id: String(r.id),
  revision: Number(r.access_revision),
  name: String(r.name),
  role: r.role as Role,
  active: Boolean(r.active),
  githubUserId: r.github_user_id == null ? null : String(r.github_user_id),
  githubLogin: (r.github_login as string) ?? null,
  clorUserId: (r.clor_user_id as string) ?? null,
  clorEmail: (r.clor_email as string) ?? null,
  email: (r.email as string) ?? null,
  passwordHash: (r.password_hash as string) ?? null,
  setupCodeHash: (r.setup_code_hash as string) ?? null,
  setupExpiresAt: (r.setup_expires_at as Date) ?? null,
  totpSecretEnc: (r.totp_secret_enc as string) ?? null,
  totpEnabledAt: (r.totp_enabled_at as Date) ?? null,
  totpLastStep: r.totp_last_step == null ? null : Number(r.totp_last_step),
  addedBy: r.added_by == null ? null : String(r.added_by),
  createdAt: r.created_at as Date,
});

const toAudit = (r: Record<string, unknown>): AuditEvent => ({
  id: String(r.id),
  at: r.at as Date,
  memberId: String(r.member_id),
  actor: String(r.actor),
  action: String(r.action),
  target: String(r.target),
  reason: (r.reason as string) ?? null,
  detail: (r.detail as Record<string, unknown>) ?? {},
  ip: (r.ip as string) ?? null,
});

const COLUMN: Record<keyof MemberPatch, string> = { name: 'name', role: 'role', active: 'active', githubUserId: 'github_user_id', githubLogin: 'github_login', clorUserId: 'clor_user_id', clorEmail: 'clor_email', email: 'email', passwordHash: 'password_hash', setupCodeHash: 'setup_code_hash', setupExpiresAt: 'setup_expires_at' };

export function pgStore(pool: Pool): Store {
  const q = (text: string, values: unknown[] = []) => pool.query(text, values);
  const one = async (text: string, values: unknown[]) => {
    const r = await q(text, values);
    return r.rows[0] ? toMember(r.rows[0]) : null;
  };
  /* A second member with the same GitHub account or CLOR login is refused by the unique columns. */
  const taken = (e: unknown) => {
    if ((e as { code?: string })?.code !== '23505') throw e;
    throw new Error('That sign-in already belongs to a member.');
  };
  return {
    async ping() {
      await q('SELECT 1');
    },
    async listDuty(at) {
      const rows = await q('SELECT * FROM console_duty WHERE ends_at > $1 ORDER BY starts_at', [at]);
      return rows.rows.map(r => ({ id: r.id, start: Number(r.starts_at), end: Number(r.ends_at), lead: r.lead_id, backup: r.backup_id }));
    },
    async addDuty(shift, leadRevision, backupRevision, event) {
      // Lock the reviewed member revisions through the insert. The exclusion
      // constraint settles competing schedules, including different owners.
      const rows = await q(`WITH reviewed AS (
        SELECT id FROM console_member WHERE (id = $4 AND access_revision = $6)
          OR (id = $5 AND access_revision = $7) ORDER BY id FOR SHARE
      ), added AS (
        INSERT INTO console_duty (id, starts_at, ends_at, lead_id, backup_id)
        SELECT $1, $2, $3, $4, $5 WHERE (SELECT count(*) FROM reviewed) = CASE WHEN $5::text IS NULL THEN 1 ELSE 2 END
        ON CONFLICT DO NOTHING RETURNING id
      ) INSERT INTO console_audit_event (member_id, actor, action, target, reason, detail, ip)
        SELECT $8, $9, $10, $11, $12, $13, $14 FROM added`,
      [shift.id, shift.start, shift.end, shift.lead, shift.backup, leadRevision, backupRevision,
        event.memberId, event.actor, event.action, event.target, event.reason, JSON.stringify(event.detail), event.ip]);
      return rows.rowCount === 1;
    },
    async removeDuty(id, at, event) {
      const rows = await q(`WITH removed AS (
        DELETE FROM console_duty WHERE id = $1 AND ends_at > $2 RETURNING id
      ) INSERT INTO console_audit_event (member_id, actor, action, target, reason, detail, ip)
        SELECT $3, $4, $5, $6, $7, $8, $9 FROM removed`,
      [id, at, event.memberId, event.actor, event.action, event.target, event.reason, JSON.stringify(event.detail), event.ip]);
      return rows.rowCount === 1;
    },
    getMember: (id) => one('SELECT * FROM console_member WHERE id = $1', [id]),
    findByGithub: (id) => one('SELECT * FROM console_member WHERE github_user_id = $1', [id]),
    findByClor: (id) => one('SELECT * FROM console_member WHERE clor_user_id = $1', [id]),
    findByEmail: (email) => one('SELECT * FROM console_member WHERE lower(email) = lower($1)', [email]),
    findWaitingByClorEmail: (email) => one('SELECT * FROM console_member WHERE clor_user_id IS NULL AND lower(clor_email) = lower($1)', [email]),
    async listMembers() {
      return (await q('SELECT * FROM console_member ORDER BY created_at')).rows.map(toMember);
    },
    async createMember(m, event) {
      const values: unknown[] = [randomUUID(), m.name, m.role, m.githubUserId, m.githubLogin, m.clorUserId, m.clorEmail,
        m.addedBy, m.email ?? null, m.setupCodeHash ?? null, m.setupExpiresAt ?? null];
      // Invitations must not claim a CLOR address already bound to a staff login.
      // The unique indexes also settle competing inserts after the lookup.
      const insert = `INSERT INTO console_member (id, name, role, github_user_id, github_login, clor_user_id, clor_email, added_by, email, setup_code_hash, setup_expires_at)
        SELECT $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11
        WHERE $6::text IS NOT NULL OR $7::text IS NULL OR NOT EXISTS (SELECT 1 FROM console_member WHERE lower(clor_email) = lower($7))
        ON CONFLICT DO NOTHING RETURNING *`;
      if (event) values.push(event.memberId, event.actor, event.action, event.target, event.reason, JSON.stringify(event.detail), event.ip);
      const row = await one(event ? `WITH added AS (${insert}), logged AS (
        INSERT INTO console_audit_event (member_id, actor, action, target, reason, detail, ip)
        SELECT $12, $13, $14, $15, $16, $17, $18 FROM added
      ) SELECT * FROM added` : insert, values);
      if (!row) throw new MemberExistsError();
      return row;
    },
    async updateMember(id, patch) {
      const keys = Object.keys(patch) as Array<keyof MemberPatch>;
      if (!keys.length) return (await this.getMember(id))!;
      const sets = keys.map((k, i) => `${COLUMN[k]} = $${i + 2}`);
      const r = await q(`UPDATE console_member SET access_revision = access_revision + 1, ${sets.join(', ')} WHERE id = $1 RETURNING *`, [id, ...keys.map((k) => patch[k])]).catch(taken);
      if (!r!.rows[0]) throw new Error('No such member.');
      return toMember(r!.rows[0]);
    },
    async changeAccess(id, revision, patch, event) {
      // The review, access change and audit entry succeed or fail together.
      const sets = ['role = $3', 'active = $4', 'access_revision = access_revision + 1'];
      const values: unknown[] = [id, revision, patch.role, patch.active, event.memberId, event.actor, event.action, event.target, event.reason, JSON.stringify(event.detail), event.ip];
      if (patch.setup) {
        sets.push('password_hash = NULL', 'setup_code_hash = $12', 'setup_expires_at = $13');
        values.push(patch.setup.hash, patch.setup.expiresAt);
      }
      if (patch.resetAuthenticator) sets.push('totp_secret_enc = NULL', 'totp_enabled_at = NULL', 'totp_last_step = NULL');
      return one(`WITH changed AS (
        UPDATE console_member SET ${sets.join(', ')}
        WHERE id = $1 AND access_revision = $2 RETURNING *
      ), logged AS (
        INSERT INTO console_audit_event (member_id, actor, action, target, reason, detail, ip)
        SELECT $5, $6, $7, $8, $9, $10, $11 FROM changed
      ) SELECT * FROM changed`, values);
    },
    async setTotp(id, t) {
      await q('UPDATE console_member SET access_revision = access_revision + 1, totp_secret_enc = $2, totp_enabled_at = $3, totp_last_step = $4 WHERE id = $1', [id, t.secretEnc, t.enabledAt, t.lastStep]);
    },
    async setTotpLastStep(id, step) {
      await q('UPDATE console_member SET totp_last_step = $2 WHERE id = $1', [id, step]);
    },
    async addAudit(e) {
      const r = await q(
        `INSERT INTO console_audit_event (member_id, actor, action, target, reason, detail, ip) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
        [e.memberId, e.actor, e.action, e.target, e.reason, JSON.stringify(e.detail), e.ip],
      );
      return toAudit(r.rows[0]);
    },
    async listAudit(f) {
      const where: string[] = [];
      const values: unknown[] = [];
      if (f.from) where.push(`at >= $${values.push(f.from)}`);
      if (f.until) where.push(`at < $${values.push(f.until)}`);
      // Resolve the boundary in Postgres to keep sub-millisecond ordering.
      if (f.beforeId) where.push(`(at, id) < (SELECT at, id FROM console_audit_event WHERE id = $${values.push(f.beforeId)})`);
      if (f.target) where.push(`target = $${values.push(f.target)}`);
      if (f.action) where.push(`action = $${values.push(f.action)}`);
      if (f.memberId) where.push(`member_id = $${values.push(f.memberId)}`);
      values.push(f.limit);
      const r = await q(`SELECT * FROM console_audit_event ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY at DESC, id DESC LIMIT $${values.length}`, values);
      return r.rows.map(toAudit);
    },
    async listIncidents(ticket) {
      // Filter before limiting so old tickets remain findable after the recent list rolls over.
      const filter = ticket === undefined ? '' : 'WHERE events @> $1::jsonb';
      const rows = await pool.query<IncidentRow>(`SELECT * FROM console_incident ${filter}
        ORDER BY (step = 'VERIFIED'), detected_at DESC LIMIT 50`,
        ticket === undefined ? [] : [JSON.stringify([{ kind: 'SUPPORT', code: ticket }])]);
      return rows.rows.map(toIncident);
    },
    async getIncident(id) {
      const row = (await pool.query<IncidentRow>('SELECT * FROM console_incident WHERE id = $1', [id])).rows[0];
      return row ? toIncident(row) : null;
    },
    async openIncident({ id, alarmId, detectedAt, owner, step, events }) {
      const result = await q(`INSERT INTO console_incident (id, alarm_id, detected_at, owner_name, step, events)
        VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING`, [id, alarmId, new Date(detectedAt), owner, step, JSON.stringify(events)]);
      return result.rowCount === 1;
    },
    async confirmContact(id, reviewedEvents, event) {
      const result = await q(`UPDATE console_incident SET events = events || jsonb_build_array($3::jsonb)
        WHERE id = $1 AND step <> 'VERIFIED' AND jsonb_array_length(events) = $2`,
        [id, reviewedEvents, JSON.stringify(event)]);
      return result.rowCount === 1;
    },
    async advanceIncident(id, from, event) {
      const result = await q(`UPDATE console_incident SET step = $3, events = events || jsonb_build_array($4::jsonb)
        WHERE id = $1 AND step = $2
        AND ($3 <> 'VERIFIED' OR (
          jsonb_path_query_array(events, '$[*] ? (@.kind == "SUPPORT").code') = $5::jsonb
          AND ($5::jsonb = '[]'::jsonb OR $6::boolean)))`,
        [id, from, event.step, JSON.stringify(event), JSON.stringify(event.reviewedTickets ?? []), Boolean(event.note?.trim())]);
      return result.rowCount === 1;
    },
    async attachRequest(id, event) {
      const duplicate = event.kind === 'SUPPORT' ? [{ kind: event.kind, code: event.code }] : [{ kind: event.kind, requestId: event.requestId, request: { at: event.request.at } }];
      const result = await q(`UPDATE console_incident SET events = events || jsonb_build_array($2::jsonb)
        WHERE id = $1 AND step <> 'VERIFIED' AND NOT (events @> $3::jsonb)`, [id, JSON.stringify(event), JSON.stringify(duplicate)]);
      return result.rowCount === 1;
    },
  };
}
