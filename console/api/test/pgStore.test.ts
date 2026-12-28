import { readFileSync } from 'node:fs';

import pg from 'pg';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { pgStore, type Store } from '../src/store.js';

/*
 * The Postgres store against a real server. Runs when
 * CONSOLE_TEST_POSTGRES_URL names one (CI: the job's PostgreSQL on 5434);
 * each test makes its own database, applies the migration, and drops it after.
 */
const server = process.env.CONSOLE_TEST_POSTGRES_URL;
const name = `clor_console_test_${process.pid}`;

describe.skipIf(!server)('the Postgres store', () => {
  let admin: pg.Client;
  let pool: pg.Pool;
  let store: Store;

  beforeEach(async () => {
    admin = new pg.Client({ connectionString: server });
    await admin.connect();
    await admin.query(`CREATE DATABASE ${name}`);
    const url = new URL(server!);
    url.pathname = `/${name}`;
    pool = new pg.Pool({ connectionString: url.toString(), max: 2 });
    await pool.query(readFileSync(new URL('../migrations/001_init.sql', import.meta.url), 'utf8'));
    await pool.query(readFileSync(new URL('../migrations/002_incidents.sql', import.meta.url), 'utf8'));
    await pool.query(readFileSync(new URL('../migrations/003_member_review.sql', import.meta.url), 'utf8'));
    await pool.query(readFileSync(new URL('../migrations/004_duty.sql', import.meta.url), 'utf8'));
    store = pgStore(pool);
  });
  afterEach(async () => {
    await pool?.end();
    await admin?.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin?.end();
  });

  it('keeps a single shift and audit entry across competing owners, allowing the next shift at the boundary', async () => {
    const member = { name: 'Team', role: 'ENGINEER' as const, githubLogin: null, clorUserId: null, clorEmail: null, addedBy: 'owner' };
    const a = await store.createMember({ ...member, githubUserId: '101' });
    const b = await store.createMember({ ...member, githubUserId: '102' });
    const event = { action: 'DUTY_ADDED', memberId: 'owner', actor: 'Team lead', target: 'Team', detail: {}, reason: 'Night shift', ip: null };
    const shift = { id: 'one', start: 100, end: 200, lead: a.id, backup: b.id };
    const result = await Promise.all(['one','two'].map(id => store.addDuty({ ...shift, id }, 1, 1, event)));
    expect(result.sort()).toEqual([false, true]);
    expect(await store.addDuty({ ...shift, id: 'three', start: 199, end: 300 }, 1, 1, event)).toBe(false);
    const next = { ...shift, id: 'next', start: 200, end: 300, backup: null };
    expect(await store.addDuty(next, 1, null, event)).toBe(true);
    expect(await store.listDuty(200)).toEqual([next]);
    await store.updateMember(b.id, { active: false });
    expect(await store.addDuty({ ...shift, id: 'stale', start: 300, end: 400 }, 1, 1, event)).toBe(false);
    const remove = () => store.removeDuty(next.id, 201, { ...event, action: 'DUTY_REMOVED' });
    expect((await Promise.all([remove(), remove()])).sort()).toEqual([false, true]);
    expect(await store.listDuty(200)).toEqual([]);
    expect(await store.listAudit({ limit: 10 })).toHaveLength(3);
  });

  it('commits each new member and its history together, including simultaneous invitations', async () => {
    const member = { name: 'Shift', role: 'VIEWER' as const, githubUserId: null, githubLogin: null, clorUserId: null, clorEmail: null, addedBy: 'owner' };
    const event = { action: 'MEMBER_ADDED', memberId: 'owner', actor: 'Team lead', target: member.name, detail: {}, reason: 'New shift', ip: null };
    for (const identity of [{ email: 'a@example.org' }, { clorEmail: 'b@example.org' }, { githubUserId: '8525', githubLogin: 'shift' }]) {
      const add = () => store.createMember({ ...member, ...identity }, event);
      const results = await Promise.allSettled([add(), add()]);
      expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
      expect(results.find(r => r.status === 'rejected')?.reason.message).toMatch(/already belongs/);
    }
    const waiting = (await store.findWaitingByClorEmail('b@example.org'))!;
    await store.updateMember(waiting.id, { clorUserId: 'b' });
    await expect(store.createMember({ ...member, clorEmail: 'B@example.org' }, event)).rejects.toThrow(/already belongs/);
    await pool.query("ALTER TABLE console_audit_event ADD CONSTRAINT reject_test_action CHECK (action <> 'FAIL_TEST')");
    await expect(store.createMember({ ...member, email: 'third@example.org' }, { ...event, action: 'FAIL_TEST' })).rejects.toThrow(/reject_test_action/);
    expect(await store.findByEmail('third@example.org')).toBeNull();
    expect(await store.listMembers()).toHaveLength(3);
    expect(await store.listAudit({ limit: 10 })).toHaveLength(3);
  });

  it('saves only one reviewed access change and its audit entry under contention', async () => {
    const m = await store.createMember({ name: 'On duty', role: 'VIEWER', githubUserId: null, githubLogin: null, clorUserId: null, clorEmail: 'shift@example.org', addedBy: null });
    const event = { action: 'MEMBER_CHANGED', memberId: 'owner', actor: 'Team lead', target: m.name, detail: {}, reason: 'Change shift', ip: null };
    const results = await Promise.all([true, false].map(active => store.changeAccess(m.id, m.revision, {
      role: active ? 'ENGINEER' : 'VIEWER', active, resetAuthenticator: false,
    }, event)));
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await store.listAudit({ target: m.name, limit: 5 })).toHaveLength(1);
    const winner = (await store.getMember(m.id))!;
    expect(winner.revision).toBe(m.revision + 1);
    expect(winner.role).toBe(winner.active ? 'ENGINEER' : 'VIEWER');
    const setup = { hash: 'test-marker', expiresAt: new Date(Date.now() + 60000) };
    await store.setTotp(m.id, { secretEnc: 'test-only', enabledAt: new Date(), lastStep: 1 });
    const reset = { active: winner.active, role: winner.role, setup, resetAuthenticator: true };
    expect(await store.changeAccess(m.id, winner.revision, reset, event)).toBeNull();
    const current = (await store.getMember(m.id))!;
    const saved = await store.changeAccess(m.id, current.revision, reset, event);
    expect(saved).toMatchObject({ setupCodeHash: setup.hash, setupExpiresAt: setup.expiresAt, totpSecretEnc: null, totpEnabledAt: null, totpLastStep: null });
    expect(await store.listAudit({ target: m.name, limit: 5 })).toHaveLength(2);
    // A failed audit insert must leave the account untouched.
    await pool.query("ALTER TABLE console_audit_event ADD CONSTRAINT reject_test_action CHECK (action <> 'FAIL_TEST')");
    await expect(store.changeAccess(m.id, saved!.revision, { ...reset, active: !saved!.active }, { ...event, action: 'FAIL_TEST' })).rejects.toThrow(/reject_test_action/);
    expect(await store.getMember(m.id)).toEqual(saved);
  });

  // protects=a member is found by either sign-in, GitHub's numeric id is kept exactly (beyond 32 bits), and each sign-in belongs to one member only; fails_when=an id is rounded, a lookup misses, or a second member takes the same GitHub account or CLOR login; no_claim=none beyond protects
  it('keeps a member under both sign-ins, each belonging to one member', async () => {
    const gh = '9007199254740993';
    const m = await store.createMember({ name: 'big-id', role: 'ENGINEER', githubUserId: gh, githubLogin: 'big-id', clorUserId: null, clorEmail: 'Dev@Clor.in', addedBy: null });
    expect((await store.findByGithub(gh))!.id).toBe(m.id);
    expect((await store.findWaitingByClorEmail('dev@clor.in'))!.id).toBe(m.id);
    await store.updateMember(m.id, { clorUserId: 'clor-user-1', clorEmail: 'dev@clor.in' });
    expect(await store.findWaitingByClorEmail('dev@clor.in')).toBeNull();
    expect((await store.findByClor('clor-user-1'))!.githubUserId).toBe(gh);
    await store.setTotp(m.id, { secretEnc: 'sealed', enabledAt: new Date('2026-11-14T00:00:00Z'), lastStep: 59 });
    await store.setTotpLastStep(m.id, 60);
    await store.updateMember(m.id, { role: 'VIEWER', active: false });
    expect(await store.getMember(m.id)).toMatchObject({ role: 'VIEWER', active: false, totpSecretEnc: 'sealed', totpLastStep: 60 });
    await expect(store.createMember({ name: 'again', role: 'VIEWER', githubUserId: gh, githubLogin: 'again', clorUserId: null, clorEmail: null, addedBy: null })).rejects.toThrow(/already belongs/);
    const other = await store.createMember({ name: 'other', role: 'VIEWER', githubUserId: '7', githubLogin: 'other', clorUserId: null, clorEmail: null, addedBy: null });
    await expect(store.updateMember(other.id, { clorUserId: 'clor-user-1' })).rejects.toThrow(/already belongs/);
    await expect(pool.query("INSERT INTO console_member (id, name, role) VALUES ('x', 'nobody', 'VIEWER')")).rejects.toThrow(/check/);
    expect((await store.listMembers()).map((x) => x.name)).toEqual(['big-id', 'other']);
  });

  // protects=the log is append-only in the database itself: no line can be changed, removed or emptied, by anyone; fails_when=an UPDATE, DELETE or TRUNCATE succeeds; no_claim=a superuser can still drop the trigger; the production role must not own the table (SETUP.md)
  it('refuses to change, remove or empty the log', async () => {
    const who = { memberId: 'm-1', actor: 'owner', ip: null };
    await store.addAudit({ ...who, action: 'RELEASE_STAGED', target: 'c5fbc8e', reason: null, detail: { sha: 'c5fbc8e' } });
    await store.addAudit({ ...who, action: 'ROLLED_BACK', target: 'clor-api-00127-622', reason: 'Errors', detail: {} });
    for (const sql of ["UPDATE console_audit_event SET reason = 'edited'", 'DELETE FROM console_audit_event', 'TRUNCATE console_audit_event']) await expect(pool.query(sql), sql).rejects.toThrow(/append-only/);
    const all = await store.listAudit({ limit: 10 });
    expect(all.map((e) => e.action)).toEqual(['ROLLED_BACK', 'RELEASE_STAGED']);
    expect(all[1].detail).toEqual({ sha: 'c5fbc8e' });
    expect((await store.listAudit({ action: 'ROLLED_BACK', limit: 10 })).map((e) => e.reason)).toEqual(['Errors']);
    expect((await store.listAudit({ target: 'c5fbc8e', limit: 10 })).map(e => e.action)).toEqual(['RELEASE_STAGED']);
    expect(await store.listAudit({ memberId: 'm-42', limit: 10 })).toEqual([]);
    expect(await store.listAudit({ beforeId: all[0].id, limit: 10 })).toEqual([all[1]]);
    expect(await store.listAudit({ until: new Date(0), limit: 10 })).toEqual([]);
    expect(await store.listAudit({ from: new Date(0), limit: 10 })).toEqual(all);
  });

  it('keeps only one contact for the same reviewed incident history', async () => {
    const at = Date.now();
    const id = 'contact-fixture';
    await store.openIncident({ id, alarmId: 'clor-db-memory-low', detectedAt: at, owner: 'opener',
      step: 'OPEN', events: [{ step: 'OPEN', at, actor: 'opener' }] });
    const confirm = (memberId: string) => store.confirmContact(id, 1, {
      kind: 'CONTACT', actor: memberId, memberId, at, nextAt: at + 900_000,
    });
    expect((await Promise.all([confirm('one'), confirm('two')])).sort()).toEqual([false, true]);
    expect((await store.getIncident(id))?.events).toHaveLength(2);
  });

  it('attaches request evidence once without overwriting an incident step', async () => {
    const at = Date.now();
    await store.openIncident({ id: 'incident-one', alarmId: 'clor-api-errors', detectedAt: at,
      owner: 'operator', step: 'OPEN', events: [{ step: 'OPEN', at, actor: 'operator' }] });
    const event = { kind: 'REQUEST' as const, at, actor: 'operator', requestId: 'demo-request-500',
      request: { at, operation: 'Create Books invoice', method: 'POST', status: 500, durationMs: null, release: null } };
    const changes = await Promise.all([store.attachRequest('incident-one', event), store.attachRequest('incident-one', event),
      store.advanceIncident('incident-one', 'OPEN', { step: 'INVESTIGATING', at, actor: 'operator' })]);
    expect(changes.slice(0, 2).sort()).toEqual([false, true]);
    expect(changes[2]).toBe(true);
    const current = await store.getIncident('incident-one');
    expect(current?.step).toBe('INVESTIGATING');
    expect(current?.events).toHaveLength(3);
    expect(current?.events).toContainEqual(event);
    const report = { kind: 'SUPPORT' as const, code: 'T-777', app: 'people', reportedAt: at, at, actor: 'operator', symptom: 'LOAD', requestId: null };
    const linked = await Promise.all([store.attachRequest('incident-one', report), store.attachRequest('incident-one', report)]);
    expect(linked.sort()).toEqual([false, true]);
    expect(await store.advanceIncident('incident-one', 'INVESTIGATING', { step: 'FIX_IN_PROGRESS', at, actor: 'operator' })).toBe(true);
    const verified = { step: 'VERIFIED' as const, at, actor: 'operator' };
    expect(await store.advanceIncident('incident-one', 'FIX_IN_PROGRESS', verified)).toBe(false);
    const previous = { ...verified, note: 'Checked with test data', reviewedTickets: ['T-777'] };
    await store.attachRequest('incident-one', { ...report, code: 'T-778' });
    expect(await store.advanceIncident('incident-one', 'FIX_IN_PROGRESS', previous)).toBe(false);
    const reviewedTickets = ['T-777', 'T-778'];
    expect(await store.advanceIncident('incident-one', 'FIX_IN_PROGRESS', { ...verified, reviewedTickets })).toBe(false);
    expect(await store.advanceIncident('incident-one', 'FIX_IN_PROGRESS', { ...previous, reviewedTickets })).toBe(true);
    expect((await store.getIncident('incident-one'))?.events.at(-1)).toMatchObject({ reviewedTickets });
  });

  it('looks up the full ticket number before limiting verified incident history', async () => {
    const at = Date.now();
    const report = { kind: 'SUPPORT' as const, code: 'T-721', app: 'people', reportedAt: at, at, actor: 'operator', symptom: 'LOAD', requestId: null };
    for (let i = 0; i < 53; ++i) {
      await store.openIncident({ id: 'closed-' + i, alarmId: 'clor-api-errors', detectedAt: at + i, owner: 'first',
        step: 'VERIFIED', events: [{ ...report, code: i === 0 ? 'T-72' : 'T-721' }] });
    }
    expect(await store.listIncidents()).toHaveLength(50);
    expect(await store.listIncidents('T-72')).toMatchObject([{ id: 'closed-0' }]);
    expect(await store.listIncidents('T-7')).toEqual([]);
  });

  it('commits either the last report or closure, never an unchecked report on a closed incident', async () => {
    const at = Date.now();
    const id = 'incident-race';
    await store.openIncident({ id, alarmId: 'clor-server-busy', detectedAt: at, owner: 'first',
      step: 'FIX_IN_PROGRESS', events: [{ step: 'FIX_IN_PROGRESS', at, actor: 'first', note: 'Testing' }] });
    const report = { kind: 'SUPPORT' as const, code: 'T-902', app: 'people', reportedAt: at, at, actor: 'first', symptom: 'LOAD', requestId: null };
    const [closed, attached] = await Promise.all([
      store.advanceIncident(id, 'FIX_IN_PROGRESS', { step: 'VERIFIED', at, actor: 'second', note: 'Service checked', reviewedTickets: [] }),
      store.attachRequest(id, report),
    ]);
    expect(Number(closed) + Number(attached)).toBe(1);
    const saved = await store.getIncident(id);
    expect(saved?.step).toBe(closed ? 'VERIFIED' : 'FIX_IN_PROGRESS');
    expect(saved?.events.some(row => 'kind' in row && row.kind === 'SUPPORT')).toBe(attached);
  });
});
