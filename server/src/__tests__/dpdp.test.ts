import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';

/**
 * DPDP, strictly: fingerprint and face copies opt-in and sealed, never for
 * anyone under 18 or who withdrew; phone location never for under 18s; the
 * employee privacy notice, read receipts, my-data download, consent
 * withdrawal; the breach register; retention of locations and originals.
 */

const { buildApp } = await import('../app.js');
const { peoplePrisma } = await import('../utils/peoplePrisma.js');
const { platformPrisma } = await import('../utils/platformPrisma.js');
const { purgeExpiredRecords } = await import('../services/retention.js');

const app = buildApp().listen(0, '127.0.0.1');
afterAll(async () => {
  await new Promise((done) => app.close(done));
  await peoplePrisma.$disconnect();
});

const rnd = () => Math.random().toString(36).slice(2, 8);
type Ctx = { token: string; orgId: string; branchId: string; email: string };
const at = (c: Ctx) => ({ Authorization: `Bearer ${c.token}`, 'x-org-id': c.orgId, 'x-branch-id': c.branchId });

async function makeOwner(features: Record<string, boolean> = { people: true, attendance: true }): Promise<Ctx> {
  const email = `dpdp.${Date.now()}.${rnd()}@example.com`;
  const signup = await request(app).post('/api/auth/signup').send({ email, password: 'Passw0rd!23', name: 'Reader owner' }).expect(200);
  const setup = await request(app)
    .post('/api/auth/setup-company')
    .set('Authorization', `Bearer ${signup.body.token}`)
    .send({ companyName: `DPDP Co ${Date.now()}-${rnd()}`, state: 'Karnataka' })
    .expect(200);
  const ctx = { token: signup.body.token, orgId: setup.body.company.orgId, branchId: setup.body.branch.id, email };
  if (Object.keys(features).length) await request(app).put(`/api/orgs/${ctx.orgId}/features`).set(at(ctx)).send({ features }).expect(200);
  return ctx;
}
const api = (c: Ctx) => ({
  get: (p: string) => request(app).get(`/api/orgs/${c.orgId}/attendance${p}`).set(at(c)),
  post: (p: string, b: unknown = {}) => request(app).post(`/api/orgs/${c.orgId}/attendance${p}`).set(at(c)).send(b as any),
  put: (p: string, b: unknown) => request(app).put(`/api/orgs/${c.orgId}/attendance${p}`).set(at(c)).send(b as any),
});
const person = async (c: Ctx, body: Record<string, unknown>) =>
  (await request(app).post(`/api/orgs/${c.orgId}/people/employees`).set(at(c)).send({ dateOfJoining: '2026-01-01', ...body }).expect(201)).body.employee;

/** What a reader sends. */
const reader = (sn: string) => ({
  handshake: () => request(app).get(`/iclock/cdata?SN=${sn}&options=all&pushver=2.4.1&language=69`),
  heartbeat: (info?: string) => request(app).get(`/iclock/getrequest?SN=${sn}${info ? `&INFO=${encodeURIComponent(info)}` : ''}`),
  push: (lines: string[], table = 'ATTLOG') =>
    request(app).post(`/iclock/cdata?SN=${sn}&table=${table}&Stamp=9999`).set('Content-Type', 'text/plain').send(lines.join('\n')),
  result: (body: string) => request(app).post(`/iclock/devicecmd?SN=${sn}`).set('Content-Type', 'text/plain').send(body),
});
const serial = () => `TST${Date.now().toString(36).toUpperCase()}${rnd().toUpperCase()}`;
const addReader = async (c: Ctx, sn: string, direction = 'both') =>
  (await api(c).post('/devices', { serialNumber: sn, name: `Gate ${sn.slice(-4)}`, direction }).expect(201)).body;
const day = async (c: Ctx, employeeId: string, date: string) =>
  (await api(c).get(`/records?from=${date}&to=${date}&employeeId=${employeeId}`).expect(200)).body.records[0];


const tmpl = (s: string) => Buffer.from(`template-${s}-`.repeat(20)).toString('base64');
const dp = (c: Ctx) => ({
  get: () => api(c).get('/data-protection'),
  put: (b: unknown) => api(c).put('/data-protection', b),
});
const portalFor = async (c: Ctx, employeeId: string, code: string) => {
  const list = await api(c).get('/portal-access').expect(200);
  const company = list.body.company.code;
  const issued = await api(c).post('/portal-access/codes', { employeeIds: [employeeId] }).expect(200);
  const ok = await request(app).post('/api/portal/activate').send({ company, employeeCode: code, activationCode: issued.body.codes[0].activationCode, password: 'mine pass 1' }).expect(200);
  const token = ok.body.token;
  return {
    get: (p: string) => request(app).get(`/api/portal${p}`).set('Authorization', `Bearer ${token}`),
    post: (p: string, b: unknown = {}) => request(app).post(`/api/portal${p}`).set('Authorization', `Bearer ${token}`).send(b as any),
  };
};

describe('fingerprints and faces under DPDP', () => {
  it('keeps no copy and copies nothing until the company switches copying on with a confirmation', async () => {
    const c = await makeOwner();
    const a = serial();
    const b = serial();
    await addReader(c, a);
    await addReader(c, b);
    const ravi = await person(c, { name: 'Ravi', code: '104', dateOfBirth: '1990-05-01' });
    const finger = tmpl('104');
    await reader(a).push([`USER PIN=104\tName=Ravi\tPri=0`, `FP PIN=104\tFID=6\tSize=1200\tValid=1\tTMP=${finger}`], 'OPERLOG').expect(200);
    expect(await peoplePrisma.biometricTemplate.count({ where: { orgId: c.orgId } })).toBe(0);
    expect(await peoplePrisma.deviceCommand.count({ where: { serialNumber: b, command: { contains: 'FINGERTMP' } } })).toBe(0);
    const devB = (await api(c).get('/devices').expect(200)).body.devices.find((d: any) => d.serialNumber === b);
    expect((await api(c).post(`/devices/${devB.id}/commands`, { action: 'FETCH_TEMPLATES' })).status).toBe(409);
    expect((await dp(c).get().expect(200)).body.settings.biometricCopy).toBe(false);

    expect((await dp(c).put({ biometricCopy: true }).expect(400)).body.error).toMatch(/Confirm/);
    await dp(c).put({ biometricCopy: true, attest: true }).expect(200);
    await reader(a).push([`FP PIN=104\tFID=6\tSize=1200\tValid=1\tTMP=${finger}`], 'OPERLOG').expect(200);
    expect(await peoplePrisma.biometricTemplate.count({ where: { orgId: c.orgId } })).toBe(0);
    const me = await portalFor(c, ravi.id, '104');
    const { version } = (await me.get('/privacy-notice').expect(200)).body.notice;
    const grant = { what: 'BIOMETRIC', version };
    await me.post('/consent/grant', grant).expect(409);
    await me.post('/privacy-notice/read', { version }).expect(200);
    await me.post('/consent/grant', { ...grant, version: 'stale' }).expect(409);
    await me.post('/consent/grant', grant).expect(200);
    await me.post('/consent/grant', grant).expect(200);
    const events = await peoplePrisma.dataRequest.findMany({ where: { employeeId: ravi.id, type: 'CONSENT' } });
    expect(events).toHaveLength(1);
    expect(events[0].consentEvidence).toMatchObject({ purpose: 'BIOMETRIC', action: 'GRANT', language: 'en', source: 'EMPLOYEE_PORTAL', noticeVersion: version });
    await reader(a).push([`FP PIN=104\tFID=6\tSize=1200\tValid=1\tTMP=${finger}`], 'OPERLOG').expect(200);
    const stored = await peoplePrisma.biometricTemplate.findMany({ where: { orgId: c.orgId } });
    expect(stored).toHaveLength(1);
    /* Sealed at rest; the reader gets the template itself. */
    expect(stored[0].data.startsWith('enc:')).toBe(true);
    expect(stored[0].data).not.toContain(finger.slice(0, 20));
    const copy = await peoplePrisma.deviceCommand.findFirst({ where: { serialNumber: b, command: { contains: 'FINGERTMP' } } });
    expect(copy!.command).toContain('TemplateRef=');
    expect(copy!.command).not.toContain(finger);
    const audit = await platformPrisma.auditLog.findFirst({ where: { orgId: c.orgId, entity: 'DataProtection' }, orderBy: { createdAt: 'desc' } });
    expect(audit!.message).toMatch(/switched on/);

    /* Off again: every copy goes at once. */
    const off = (await dp(c).put({ biometricCopy: false }).expect(200)).body;
    expect(off.templatesDeleted).toBe(1);
    expect(await peoplePrisma.biometricTemplate.count({ where: { orgId: c.orgId } })).toBe(0);
  });

  it('never keeps a copy for someone under 18, and never reads their location', async () => {
    const c = await makeOwner();
    await dp(c).put({ biometricCopy: true, attest: true }).expect(200);
    const a = serial();
    await addReader(c, a);
    const year = new Date().getFullYear();
    const kid = await person(c, { name: 'Young Worker', code: '501', dateOfBirth: `${year - 16}-01-15` });
    await reader(a).push([`FP PIN=501\tFID=1\tSize=1200\tValid=1\tTMP=${tmpl('501')}`], 'OPERLOG').expect(200);
    expect(await peoplePrisma.biometricTemplate.count({ where: { orgId: c.orgId } })).toBe(0);
    const status = (await dp(c).get().expect(200)).body.status;
    expect(status.minors.map((m: any) => m.name)).toEqual(['Young Worker']);

    await api(c).post('/geofences', { name: 'Office', latitude: 12.9757, longitude: 77.6061, radiusMeters: 200 }).expect(201);
    await api(c).put('/portal-access', { employeeIds: [kid.id], mobilePunch: true }).expect(200);
    const me = await portalFor(c, kid.id, '501');
    const r = await me.post('/punch', { latitude: 12.9757, longitude: 77.6061, accuracy: 10 }).expect(403);
    expect(r.body.code).toBe('MINOR');
    expect((await me.get('/me').expect(200)).body.phone.allowed).toBe(false);
  });

  it('lets a person withdraw: their copies are deleted and none are kept again', async () => {
    const c = await makeOwner();
    await dp(c).put({ biometricCopy: true, attest: true }).expect(200);
    const a = serial();
    await addReader(c, a);
    const p = await person(c, { name: 'Meena', code: '601', dateOfBirth: '1990-05-01' });
    await peoplePrisma.employee.update({ where: { id: p.id }, data: { biometricConsentAt: new Date() } });
    await reader(a).push([`FP PIN=601\tFID=1\tSize=1200\tValid=1\tTMP=${tmpl('601')}`], 'OPERLOG').expect(200);
    expect(await peoplePrisma.biometricTemplate.count({ where: { orgId: c.orgId, employeeId: p.id } })).toBe(1);
    const me = await portalFor(c, p.id, '601');
    const w = (await me.post('/consent/withdraw', { what: 'BIOMETRIC' }).expect(200)).body;
    expect(w.message).toMatch(/deleted 1 stored copy/);
    expect(await peoplePrisma.biometricTemplate.count({ where: { orgId: c.orgId, employeeId: p.id } })).toBe(0);
    await reader(a).push([`FP PIN=601\tFID=2\tSize=1200\tValid=1\tTMP=${tmpl('601b')}`], 'OPERLOG').expect(200);
    expect(await peoplePrisma.biometricTemplate.count({ where: { orgId: c.orgId, employeeId: p.id } })).toBe(0);
    const reqs = (await me.get('/data-requests').expect(200)).body.requests;
    expect(reqs[0]).toMatchObject({ type: 'WITHDRAW', status: 'RESOLVED' });
    await me.post('/consent/withdraw', { what: 'PHONE' }).expect(200);
    expect((await peoplePrisma.employee.findUnique({ where: { id: p.id } }))!.mobilePunch).toBe(false);
  });
});

describe('the employee privacy notice and rights', () => {
  it('builds the notice from the company’s settings, asks for a new read when it changes, and records reads', async () => {
    const c = await makeOwner();
    const p = await person(c, { name: 'Kiran', code: '701', workEmail: 'kiran@example.com' });
    const me = await portalFor(c, p.id, '701');
    const first = (await me.get('/privacy-notice').expect(200)).body;
    expect(first.read).toBe(false);
    const text = JSON.stringify(first.notice.sections);
    expect(text).toMatch(/Data Fiduciary/);
    expect(text).toMatch(/CLOR keeps no copy/);
    expect(text).toMatch(/Data Protection Board of India/);
    expect(text).toMatch(/section 7\(i\)/);
    expect((await me.get('/me').expect(200)).body.privacy).toEqual({ version: first.notice.version, read: false });
    await me.post('/privacy-notice/read', { version: 'old' }).expect(409);
    await me.post('/privacy-notice/read', { version: first.notice.version }).expect(200);
    expect((await me.get('/me').expect(200)).body.privacy.read).toBe(true);

    await dp(c).put({ privacyContactName: 'Priya (HR)', privacyContactEmail: 'privacy@example.com', publishNotice: true }).expect(200);
    const second = (await me.get('/privacy-notice').expect(200)).body;
    expect(second.notice.version).not.toBe(first.notice.version);
    expect(second.read).toBe(false);
    expect(JSON.stringify(second.notice.sections)).toMatch(/privacy@example.com/);
    expect((await dp(c).get().expect(200)).body.status).toMatchObject({ noticeRead: 1, noticeReadCurrent: 0 });
  });

  it('gives a person their attendance and privacy archive and accepts access, nominee and grievance requests', async () => {
    const c = await makeOwner();
    const a = serial();
    await addReader(c, a);
    const p = await person(c, { name: 'Lata', code: '801' });
    await reader(a).push(['801\t2026-09-01 09:00:00\t0\t1']).expect(200);
    const me = await portalFor(c, p.id, '801');
    const data = (await me.get('/my-data').expect(200)).body;
    expect(data.summary.sharedWith.join(' ')).toMatch(/CLOR \(Data Processor\)/);
    expect(data.punches).toHaveLength(1);
    expect(data.profile.portalPasswordHash).toBeUndefined();
    expect(data.profile.name).toBe('Lata');
    expect(Object.keys(data)).toEqual(['summary', 'profile', 'readerIds', 'punches', 'phonePunchAttempts', 'attendanceDays', 'corrections', 'leave', 'dataRequests', 'biometricCopies']);
    await me.post('/data-requests', { type: 'ACCESS', details: 'Please send copies of my issued letters.' }).expect(201);
    const n = (await me.post('/data-requests', { type: 'NOMINATE', details: 'My brother, Ravi, +91 90000 00000' }).expect(201)).body.request;
    expect(new Date(n.dueAt).getTime()).toBeGreaterThan(Date.now() + 29 * 86_400_000);
    await me.post('/data-requests', { type: 'GRIEVANCE', details: 'My punch on 1 Sept was moved without telling me.' }).expect(201);
    expect((await dp(c).get().expect(200)).body.status.requestsWaiting).toBe(3);
  });
});

describe('breach register', () => {
  it('records a breach, tells the affected people, and tracks the Board’s 72 hours', async () => {
    const c = await makeOwner();
    await dp(c).put({ privacyContactEmail: 'dpo@example.com' }).expect(200);
    const a = await person(c, { name: 'Has Email', code: '901', personalEmail: 'one@example.com' });
    const b = await person(c, { name: 'No Email', code: '902' });
    /* The employee form saves the personal address in `email` (review R-09): that person is told too. */
    const d = await person(c, { name: 'Plain Email', code: '903', email: 'three@example.com' });
    const made = (await api(c).post('/data-protection/breaches', {
      title: 'Laptop with an attendance export lost', description: 'An HR laptop holding an attendance export was lost on a train.',
      discoveredAt: new Date(Date.now() - 80 * 3_600_000).toISOString(), categories: ['identity', 'attendance'], employeeIds: [a.id, b.id, d.id],
      consequences: 'Your name and punch times may be seen by someone else.', mitigation: 'The laptop is encrypted and has been locked remotely.', stepsForPeople: 'Nothing is needed; tell HR if you are contacted about it.',
    }).expect(201)).body.breach;
    expect(made).toMatchObject({ affected: 3, boardReportLate: true });
    await api(c).put(`/data-protection/breaches/${made.id}`, { status: 'CLOSED' }).expect(409);
    const sent = (await api(c).post(`/data-protection/breaches/${made.id}/notify`).expect(200)).body;
    expect(sent.sent).toBe(2);
    expect(sent.breach.peopleNotifiedAt).toBeNull();
    expect(sent.breach.pending).toEqual([{ employeeId: b.id, status: 'UNSENT' }]);
    const repeated = await api(c).post(`/data-protection/breaches/${made.id}/notify`).expect(200);
    expect(repeated.body.sent).toBe(0);
    expect(sent.noEmail.map((x: any) => x.name)).toEqual(['No Email']);
    const mails = await platformPrisma.emailOutbox.findMany({ where: { orgId: c.orgId, templateKey: 'people.data_breach' } });
    expect(mails.map((m) => m.toEmail).sort()).toEqual(['one@example.com', 'three@example.com']);
    const mail = mails.find((m) => m.toEmail === 'one@example.com');
    expect(mail!.bodyText).toMatch(/dpo@example.com/);
    await api(c).put(`/data-protection/breaches/${made.id}`, { boardIntimatedAt: new Date().toISOString(), boardReportAt: new Date().toISOString(), boardReference: 'DPB/2026/1' }).expect(200);
    const listed = (await api(c).get('/data-protection/breaches').expect(200)).body.breaches[0];
    expect(listed).toMatchObject({ boardReference: 'DPB/2026/1', boardReportLate: false });
    const path = `/data-protection/breaches/${made.id}`;
    await api(c).put(path, { status: 'CLOSED' }).expect(409);
    const contact = { employeeId: b.id, method: 'PHONE', reference: 'Contact log entry 42' };
    await api(c).put(path, { contact: { ...contact, employeeId: a.id } }).expect(409);
    const resolved = await api(c).put(path, { contact }).expect(200);
    expect(resolved.body.breach).toMatchObject({ notifiedCount: 3, pending: [] });
    expect(resolved.body.breach.contactEvidence[0]).toMatchObject(contact);
    // A delayed outbox retry must be reconciled even after the aggregate reached three.
    await platformPrisma.emailOutbox.update({ where: { id: mail!.id }, data: { status: 'FAILED' } });
    await api(c).put(path, { status: 'CLOSED' }).expect(409);
    const waiting = await api(c).post(path + '/notify').expect(200);
    expect(waiting.body.breach.pending).toEqual([{ employeeId: a.id, status: 'FAILED' }]);
    expect(await platformPrisma.emailOutbox.count({ where: { orgId: c.orgId, templateKey: 'people.data_breach' } })).toBe(2);
    await platformPrisma.emailOutbox.update({ where: { id: mail!.id }, data: { status: 'SENT' } });
    await api(c).put(path, { status: 'CLOSED' }).expect(200);
    await api(c).post(path + '/notify').expect(409);
  });
});

describe('retention', () => {
  it('drops the position of old phone punches and old reader originals, keeping the punch', async () => {
    const c = await makeOwner();
    const sn = serial();
    const { device } = await addReader(c, sn);
    await person(c, { name: 'Old Punch', code: '990' });
    await reader(sn).push(['990\t2024-01-02 09:00:00\t0\t1']).expect(200);
    const punch = await peoplePrisma.devicePunch.findFirst({ where: { orgId: c.orgId, pin: '990' } });
    await peoplePrisma.devicePunch.update({ where: { id: punch!.id }, data: { latitude: 12.9, longitude: 77.6, accuracyM: 10 } });
    await peoplePrisma.readerEvent.updateMany({ where: { orgId: c.orgId, deviceId: device.id }, data: { receivedAt: new Date('2024-01-02T03:30:00Z') } });
    await purgeExpiredRecords();
    const after = await peoplePrisma.devicePunch.findUnique({ where: { id: punch!.id } });
    expect(after).toMatchObject({ latitude: null, longitude: null, accuracyM: null, localTime: '2024-01-02 09:00:00' });
    expect(await peoplePrisma.readerEvent.count({ where: { orgId: c.orgId, deviceId: device.id } })).toBe(0);
  });
});

describe('privacy safeguards across the whole workflow', () => {
  for (const minor of [true, false])
    it('never records coordinates on ' + (minor ? 'MINOR' : 'PHONE_OFF'), async () => {
      const c = await makeOwner();
      const p = await person(c, { name: 'Test Worker', code: '901', dateOfBirth: minor ? new Date().getFullYear() - 15 + '-01-01' : '1990-01-01' });
      await api(c)
        .put('/portal-access', { employeeIds: [p.id], mobilePunch: true })
        .expect(200);
      const me = await portalFor(c, p.id, '901');
      if (!minor) await me.post('/consent/withdraw', { what: 'PHONE' }).expect(200);
      const response = await me.post('/punch', { latitude: 12.91, longitude: 77.61, accuracy: 12 }).expect(403);
      expect(response.body.code).toBe(minor ? 'MINOR' : 'PHONE_OFF');
      const rows = await peoplePrisma.phonePunchAttempt.findMany({ where: { orgId: c.orgId, employeeId: p.id } });
      expect(rows.filter((x) => x.latitude != null || x.longitude != null || x.accuracyM != null).length).toBe(0);
    });
  for (const mode of ['withdraw', 'disable'])
    it('blocks pending fingerprint transfer after ' + mode, async () => {
      const c = await makeOwner();
      const a = serial(),
        b = serial();
      await addReader(c, a);
      await addReader(c, b);
      const p = await person(c, { name: 'Test Adult', code: '902', dateOfBirth: '1991-03-06' });
      await peoplePrisma.employee.update({ where: { id: p.id }, data: { biometricConsentAt: new Date() } });
      await dp(c).put({ biometricCopy: true, attest: true }).expect(200);
      const finger = tmpl('audit-test');
      await reader(a)
        .push(['FP PIN=902\tFID=6\tSize=1200\tValid=1\tTMP=' + finger], 'OPERLOG')
        .expect(200);
      const where = { serialNumber: b, command: { contains: 'TemplateRef=' }, status: 'PENDING' };
      expect(await peoplePrisma.deviceCommand.count({ where })).toBe(1);
      expect(await peoplePrisma.deviceCommand.count({ where: { serialNumber: b, command: { contains: finger } } })).toBe(0);
      if (mode === 'withdraw') await (await portalFor(c, p.id, '902')).post('/consent/withdraw', { what: 'BIOMETRIC' }).expect(200);
      else await dp(c).put({ biometricCopy: false }).expect(200);
      expect(await peoplePrisma.biometricTemplate.count({ where: { orgId: c.orgId } })).toBe(0);
      const { claimNextCommand } = await import('../services/attendance/commandQueue.js');
      const next = await claimNextCommand({ serialNumber: b, command: { contains: 'TemplateRef=' } });
      expect(next).toBeNull();
      expect(await peoplePrisma.deviceCommand.count({ where: { ...where, status: 'CANCELLED' } })).toBe(1);
    });
  it('rechecks an age correction before retrying a previously claimed command', async () => {
    const c = await makeOwner();
    const a = serial(),
      b = serial();
    await addReader(c, a);
    await addReader(c, b);
    const p = await person(c, { name: 'Age correction', code: '908', dateOfBirth: '1991-03-06' });
    await peoplePrisma.employee.update({ where: { id: p.id }, data: { biometricConsentAt: new Date() } });
    await dp(c).put({ biometricCopy: true, attest: true }).expect(200);
    await reader(a)
      .push(['FP PIN=908\tFID=6\tSize=1200\tValid=1\tTMP=' + tmpl('retry')], 'OPERLOG')
      .expect(200);
    const { claimNextCommand } = await import('../services/attendance/commandQueue.js');
    const target = { serialNumber: b, command: { contains: 'TemplateRef=' } };
    const sent = await claimNextCommand(target);
    expect(sent?.command).toContain(tmpl('retry'));
    await peoplePrisma.employee.update({ where: { id: p.id }, data: { dateOfBirth: new Date().getFullYear() - 15 + '-01-01' } });
    await peoplePrisma.deviceCommand.update({ where: { id: sent!.id }, data: { status: 'PENDING' } });
    expect(await claimNextCommand(target)).toBeNull();
    expect((await peoplePrisma.deviceCommand.findUniqueOrThrow({ where: { id: sent!.id } })).status).toBe('CANCELLED');
  });
  it('does not store biometric data for unmatched IDs', async () => {
    const c = await makeOwner();
    const a = serial();
    await addReader(c, a);
    await dp(c).put({ biometricCopy: true, attest: true }).expect(200);
    await reader(a)
      .push(['FP PIN=903\tFID=1\tSize=1200\tValid=1\tTMP=' + tmpl('903')], 'OPERLOG')
      .expect(200);
    expect(await peoplePrisma.biometricTemplate.count({ where: { orgId: c.orgId, employeeId: null } })).toBe(0);
  });
  it('does not copy without a valid birth date, and checks the exact birthday', async () => {
    const { verifiedAdult } = await import('../services/attendance/biometrics.js');
    expect(verifiedAdult('2004-02-30', '2027-01-01')).toBe(false);
    expect(verifiedAdult('2009-01-02', '2027-01-01')).toBe(false);
    expect(verifiedAdult('2009-01-02', '2027-01-02')).toBe(true);
    const c = await makeOwner();
    const a = serial();
    await addReader(c, a);
    await person(c, { name: 'Date missing', code: '907' });
    await dp(c).put({ biometricCopy: true, attest: true }).expect(200);
    await reader(a)
      .push(['FP PIN=907\tFID=1\tSize=1200\tValid=1\tTMP=' + tmpl('907')], 'OPERLOG')
      .expect(200);
    expect(await peoplePrisma.biometricTemplate.count({ where: { orgId: c.orgId } })).toBe(0);
  });
  it('grievance due date matches the employee promise', async () => {
    const c = await makeOwner(),
      p = await person(c, { name: 'Test Date', code: '904' });
    const me = await portalFor(c, p.id, '904');
    const notice = JSON.stringify((await me.get('/privacy-notice').expect(200)).body.notice.sections);
    const days = Number(notice.match(/answer within (\d+) days/)?.[1]);
    expect(days).toBeGreaterThan(0);
    const r = (await me.post('/data-requests', { type: 'GRIEVANCE', details: 'Test grievance about the date' }).expect(201)).body.request;
    expect(Math.round((Date.parse(r.dueAt) - Date.now()) / 86400000)).toBe(days);
  });
  it('cannot close without notifying anyone and missing Board steps', async () => {
    const c = await makeOwner(),
      p = await person(c, { name: 'No Address', code: '905' });
    const base = '/data-protection/breaches';
    const r = (
      await api(c)
        .post(base, {
          title: 'Test',
          description: 'Test',
          discoveredAt: new Date().toISOString(),
          categories: ['attendance'],
          employeeIds: [p.id],
          consequences: 'Test',
          mitigation: 'Test',
          stepsForPeople: 'Test',
        })
        .expect(201)
    ).body.breach;
    const n = (
      await api(c)
        .post(base + '/' + r.id + '/notify')
        .expect(200)
    ).body;
    expect(n.sent).toBe(0);
    expect(n.noEmail).toHaveLength(1);
    await api(c)
      .put(base + '/' + r.id, { status: 'CLOSED' })
      .expect(409);
    await api(c)
      .put(base + '/' + r.id, { contact: { employeeId: p.id, method: 'IN_PERSON', reference: 'Signed receipt 1' } })
      .expect(200);
    await api(c)
      .put(base + '/' + r.id, { status: 'CLOSED' })
      .expect(409);
  });
  it('removes expired field addresses and attempt positions', async () => {
    const c = await makeOwner(),
      a = serial();
    await addReader(c, a);
    const p = await person(c, { name: 'Test Location', code: '906' });
    await reader(a).push(['906\t2024-01-02 09:00:00\t0\t1']).expect(200);
    const punch = await peoplePrisma.devicePunch.findFirstOrThrow({ where: { orgId: c.orgId, pin: '906' } });
    const coords = { latitude: 12.91, longitude: 77.61, accuracyM: 12 };
    await peoplePrisma.devicePunch.update({ where: { id: punch.id }, data: { ...coords, address: 'Synthetic address', outsideSite: true } });
    const attempt = await peoplePrisma.phonePunchAttempt.create({
      data: { ...coords, orgId: c.orgId, accountId: punch.accountId, employeeId: p.id, at: punch.at, code: 'OUTSIDE', message: 'Test' },
    });
    const legacy = await peoplePrisma.deviceCommand.create({
      data: { orgId: c.orgId, accountId: punch.accountId, deviceId: punch.deviceId, serialNumber: a, status: 'DONE', command: 'DATA UPDATE FACE synthetic' },
    });
    const readCommand = async () => (await peoplePrisma.deviceCommand.findUniqueOrThrow({ where: { id: legacy.id } })).command;
    const hold = await peoplePrisma.retentionRule.create({
      data: { accountId: punch.accountId, orgId: c.orgId, dataType: 'ATTENDANCE', legalHold: true, keepYears: 1, basis: 'Test hold' },
    });
    await purgeExpiredRecords();
    expect(await readCommand()).toBe(legacy.command);
    expect((await peoplePrisma.devicePunch.findUniqueOrThrow({ where: { id: punch.id } })).address).toBe('Synthetic address');
    expect((await peoplePrisma.phonePunchAttempt.findUniqueOrThrow({ where: { id: attempt.id } })).accuracyM).toBe(12);
    await peoplePrisma.retentionRule.update({ where: { id: hold.id }, data: { legalHold: false } });
    await purgeExpiredRecords();
    await purgeExpiredRecords();
    expect(await readCommand()).toBe('[retired biometric transfer]');
    const saved = await peoplePrisma.devicePunch.findUniqueOrThrow({ where: { id: punch.id } });
    expect(saved.latitude).toBeNull();
    const failed = await peoplePrisma.phonePunchAttempt.findUnique({ where: { id: attempt.id } });
    expect({ addressRemains: !!saved.address, attemptLocationRemains: failed?.latitude != null }).toEqual({
      addressRemains: false,
      attemptLocationRemains: false,
    });
  });
});

describe('individual consent and preservation', () => {
  it('requires fresh consent after HR re-enables punching and exports older attempts and addresses', async () => {
    const c = await makeOwner();
    const p = await person(c, { name: 'Field worker', code: '950', dateOfBirth: '1992-04-01' });
    const me = await portalFor(c, p.id, '950');
    const enable = () => api(c).put('/portal-access', { employeeIds: [p.id], mobilePunch: true, phonePunchMode: 'FIELD' }).expect(200);
    await enable();
    const { version } = (await me.get('/privacy-notice').expect(200)).body.notice;
    await me.post('/privacy-notice/read', { version }).expect(200);
    const point = { latitude: 12.91, longitude: 77.61, accuracy: 20 };
    await me.post('/punch', point).expect(403);
    await me.post('/consent/grant', { what: 'PHONE', version }).expect(200);
    const punch = await me.post('/punch', point).expect(201);
    expect(punch.body.address).toBeNull();
    await peoplePrisma.devicePunch.updateMany({ where: { employeeId: p.id }, data: { at: new Date('2022-02-02'), address: 'Legacy address' } });
    await me.post('/consent/withdraw', { what: 'PHONE' }).expect(200);
    await enable();
    await me.post('/punch', point).expect(403);
    const { accountId } = await peoplePrisma.employee.findUniqueOrThrow({ where: { id: p.id } });
    const entries = Array.from({ length: 501 }, (_, i) => ({
      accountId, orgId: c.orgId, employeeId: p.id, requestedByUserId: 'portal:' + p.id, reason: 'Synthetic record ' + i,
    }));
    await peoplePrisma.attendanceRequest.createMany({ data: entries.map((r) => ({ ...r, date: '2022-01-01' })) });
    await peoplePrisma.leaveRequest.createMany({ data: entries.map((r) => ({ ...r, leaveTypeId: 'test', fromDate: '2022-01-01', toDate: '2022-01-01', days: 1 })) });
    const file = await me.get('/my-data').expect(200);
    expect(file.body.corrections).toHaveLength(501);
    expect(file.body.leave).toHaveLength(501);
    expect(file.headers['cache-control']).toContain('no-store');
    expect(file.body.punches[0].address).toBe('Legacy address');
    expect(file.body.phonePunchAttempts).toHaveLength(2);
    expect(file.body.phonePunchAttempts.every((x: any) => x.latitude === null && x.longitude === null && x.accuracyM === null)).toBe(true);
    expect(file.body.dataRequests[0].consentEvidence.action).toBe('WITHDRAW');
  });

  for (const path of ['withdraw', 'disable', 'exit']) {
    it('preserves but blocks copies on ' + path + ' until hold release', async () => {
      const c = await makeOwner();
      const sn = serial();
      await addReader(c, sn);
      await dp(c).put({ biometricCopy: true, attest: true }).expect(200);
      const p = await person(c, { name: 'Held', code: '951', dateOfBirth: '1990-01-01' });
      const me = await portalFor(c, p.id, '951');
      const { version } = (await me.get('/privacy-notice').expect(200)).body.notice;
      await me.post('/privacy-notice/read', { version }).expect(200);
      const grant = () => me.post('/consent/grant', { what: 'BIOMETRIC', version }).expect(200);
      await grant();
      const enrol = () => reader(sn).push(['FP PIN=951\tFID=1\tSize=1200\tValid=1\tTMP=' + tmpl('951')], 'OPERLOG').expect(200);
      await enrol();
      const where = { orgId: c.orgId, employeeId: p.id };
      const before = await peoplePrisma.biometricTemplate.findFirstOrThrow({ where });
      const hold = await peoplePrisma.retentionRule.create({ data: { accountId: before.accountId, orgId: c.orgId, legalHold: true, basis: 'Test', dataType: 'ATTENDANCE', keepYears: 1 } });
      if (path === 'withdraw') await me.post('/consent/withdraw', { what: 'BIOMETRIC' }).expect(200);
      if (path === 'disable') await dp(c).put({ biometricCopy: false }).expect(200);
      if (path === 'exit') await (await import('../services/attendance/readerSync.js')).revokeFromReaders(c.orgId, p, null);
      await purgeExpiredRecords();
      const held = await peoplePrisma.biometricTemplate.findFirstOrThrow({ where });
      expect(held.retiredAt).toBeTruthy();
      expect(held.data).toBe(before.data);
      expect((await peoplePrisma.employee.findUniqueOrThrow({ where: { id: p.id } })).biometricConsentAt).toBeNull();
      if (path === 'withdraw') {
        await grant();
        await enrol();
        expect(await peoplePrisma.biometricTemplate.count({ where: { ...where, retiredAt: null } })).toBe(0);
      }
      await peoplePrisma.retentionRule.update({ where: { id: hold.id }, data: { legalHold: false } });
      await purgeExpiredRecords();
      expect(await peoplePrisma.biometricTemplate.count({ where })).toBe(0);
    });
  }
});
