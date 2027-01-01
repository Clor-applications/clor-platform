import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

/**
 * Compliance plugin, proof of filing: which GSTR-1 and GSTR-3B are due, which
 * the company filed on the portal with its ARN and receipt, and what to put
 * right in the books first.
 */
const { buildApp } = await import('../app.js');
const { platformPrisma } = await import('../utils/platformPrisma.js');
const { prisma } = await import('../utils/prisma.js');
const { outsideTenant, runInTenant } = await import('../utils/tenantScope.js');
const { setSubscription } = await import('../services/subscriptions.js');
const { dueOn, findingsIn, periodsBetween, runGstReturnDues } = await import('../services/compliance/gstReturns.js');

const app = buildApp().listen(0, '127.0.0.1');
afterAll(async () => {
  await new Promise((done) => app.close(done));
});

const GSTIN = '29AAGCB7383J1Z4';
const ARN = 'AA290426000001X';
const PDF = `data:application/pdf;base64,${Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF').toString('base64')}`;
const rnd = () => Math.random().toString(36).slice(2, 8);
type Ctx = { token: string; orgId: string; branchId: string; userId: string; accountId: string };
const at = (c: Ctx) => ({ Authorization: `Bearer ${c.token}`, 'x-org-id': c.orgId, 'x-branch-id': c.branchId });
const get = (c: Ctx, p: string) => request(app).get(`/api/orgs/${c.orgId}${p}`).set(at(c));
const post = (c: Ctx, p: string, b: unknown = {}) => request(app).post(`/api/orgs/${c.orgId}${p}`).set(at(c)).send(b as object);
const put = (c: Ctx, p: string, b: unknown = {}) => request(app).put(`/api/orgs/${c.orgId}${p}`).set(at(c)).send(b as object);

async function owner(): Promise<Ctx> {
  const email = `gst.${Date.now()}.${rnd()}@example.com`;
  const signup = await request(app).post('/api/auth/signup').send({ email, password: 'Passw0rd!23', name: 'Asha Owner' }).expect(200);
  const setup = await request(app).post('/api/auth/setup-company').set('Authorization', `Bearer ${signup.body.token}`).send({ companyName: `Gst Co ${rnd()}`, state: 'Karnataka' }).expect(200);
  const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${signup.body.token}`).expect(200);
  const orgId = setup.body.company.orgId;
  const c = { token: signup.body.token, orgId, branchId: setup.body.branch.id, userId: me.body.user.id, accountId: me.body.orgs.find((o: any) => o.orgId === orgId).accountId };
  await outsideTenant('test: registration', () => platformPrisma.branch.update({ where: { id: c.branchId }, data: { gstin: GSTIN, gstRegistrationType: 'REGULAR' } }));
  await setSubscription(c.accountId, { apps: ['accounting', 'compliance'].map((appCode) => ({ appCode })), status: 'active' });
  return c;
}
async function colleague(boss: Ctx, permissions: string[]): Promise<Ctx> {
  const role = await post(boss, '/roles', { name: `Role ${rnd()}`, roleType: 'CUSTOM', permissions: [] }).expect(201);
  await put(boss, `/roles/${role.body.role.id}/permissions`, { permissions }).expect(200);
  const email = `c.${Date.now()}.${rnd()}@example.com`;
  const user = await request(app).post('/api/users').set(at(boss)).send({ email, fullName: 'Ravi', password: 'Passw0rd!23', orgIds: [boss.orgId], branchIdsByOrg: { [boss.orgId]: [boss.branchId] } }).expect(201);
  await post(boss, `/users/${user.body.user.id}/roles`, { roleId: role.body.role.id, branchId: null }).expect(201);
  const login = await request(app).post('/api/auth/login').send({ email, password: 'Passw0rd!23' }).expect(200);
  return { ...boss, token: login.body.token, userId: user.body.user.id };
}
const invoice = (c: Ctx, over: Record<string, unknown>) =>
  runInTenant(c.orgId, () => prisma.invoice.create({ data: { accountId: c.accountId, orgId: c.orgId, branchId: c.branchId, number: `I-${rnd()}`, date: '2026-04-10', customerName: 'Mysuru Stores', placeOfSupplyState: 'Karnataka', status: 'Unpaid', itemsJson: JSON.stringify([{ hsnSac: '8471' }]), createdByUserId: c.userId, ...over } as any }));
const monthsAgo = (n: number) => { const d = new Date(Date.now() + 5.5 * 3_600_000); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - n, 1)).toISOString().slice(0, 7); };
const PERIOD = monthsAgo(2);
const body = (over = {}) => ({ gstin: GSTIN, kind: 'GSTR1', period: PERIOD, arn: ARN, filedOn: `${monthsAgo(1)}-01`, ...over });

let boss: Ctx;
beforeAll(async () => {
  boss = await owner();
  await invoice(boss, { number: 'GOOD-1', date: `${PERIOD}-05` });
});

describe('periods and due dates', () => {
  it('names a quarter by its last month and uses each kind’s usual date', () => {
    const rows = [{ gstin: GSTIN, effectiveFrom: '2026-07', frequency: 'QUARTERLY' }];
    expect(periodsBetween(rows, GSTIN, '2026-05', '2026-09').map((p) => [p.period, p.label])).toEqual([['2026-05', 'May 2026'], ['2026-06', 'June 2026'], ['2026-09', 'Jul to Sept 2026']]);
    expect(dueOn('GSTR1', 'MONTHLY', '2026-12', GSTIN)).toBe('2027-01-11');
    expect(dueOn('GSTR3B', 'MONTHLY', '2026-05', GSTIN)).toBe('2026-06-20');
    expect(dueOn('GSTR1', 'QUARTERLY', '2026-06', GSTIN)).toBe('2026-07-13');
    expect(dueOn('GSTR3B', 'QUARTERLY', '2026-06', GSTIN)).toBe('2026-07-22');
    expect(dueOn('GSTR3B', 'QUARTERLY', '2026-06', '07AAGCB7383J1Z4')).toBe('2026-07-24');
  });
});

describe('findings', () => {
  const doc = { type: 'Invoice' as const, number: 'A-1', date: '2026-04-01', party: 'P', gstin: null, placeOfSupply: 'Karnataka', status: 'Unpaid', irn: null, irnStatus: null, itemsJson: '[{"hsnSac":"8471"}]' };
  const codes = (over: object, eInvoicing = false) => findingsIn([{ ...doc, ...over }], { eInvoicing }).map((f) => f.code);
  it('names each thing to correct and says nothing about a sound document', () => {
    expect(codes({})).toEqual([]);
    expect(codes({ gstin: '29AAGCB7383J1Z5' })).toEqual(['BAD_GSTIN']);
    expect(codes({ number: 'INVOICE/2026-27/0001' })).toEqual(['BAD_NUMBER']);
    expect(codes({ itemsJson: '[{"hsnSac":""}]' })).toEqual(['NO_HSN']);
    expect(codes({ placeOfSupply: '' })).toEqual(['NO_PLACE']);
    expect(codes({ status: 'Draft', number: '' })).toEqual(['NOT_ISSUED']);
    expect(codes({ status: 'Cancelled', number: '' })).toEqual([]);
  });
  it('asks for an IRN on a business sale only when e-invoicing is on', () => {
    expect(codes({ gstin: GSTIN })).toEqual([]);
    expect(codes({ gstin: GSTIN }, true)).toEqual(['NO_IRN']);
    expect(codes({ gstin: GSTIN, irn: 'x' }, true)).toEqual([]);
    expect(codes({}, true)).toEqual([]);
  });
});

describe('Books GST snapshot', () => {
  it('reads the complete registration, checks export permission and rejects broken sources', async () => {
    const c = await owner();
    const url = '/gst/export-snapshot';
    const query = { gstin: GSTIN, kind: 'GSTR3B', period: PERIOD };
    const empty = await get(c, url).query(query).expect(200);
    expect(empty.body).toMatchObject({ complete: true, orgId: c.orgId, counts: { invoices: 0, bills: 0, expenses: 0, creditNotes: 0, debitNotes: 0, journalEntries: 0, payments: 0 } });
    await invoice(c, { date: PERIOD + '-10', number: 'INCLUDED' });
    await invoice(c, { date: monthsAgo(1) + '-10', number: 'EXCLUDED' });
    const result = await get(c, url).query({ ...query, kind: 'GSTR1' }).expect(200);
    expect(result.body.data.invoices.map((r: any) => r.number)).toEqual(['INCLUDED']);
    await get(c, url).query({ ...query, gstin: '27AAGCB7383J1Z8' }).expect(404);
    await get(c, url).query({ ...query, period: '2026-13' }).expect(400);
    const viewer = await colleague(c, ['REPORTS::GSTR-1::VIEW']);
    await get(viewer, url).query({ ...query, kind: 'GSTR1' }).expect(403);
    await invoice(c, { date: PERIOD + '-11', itemsJson: 'null' });
    expect((await get(c, url).query(query).expect(409)).body.code).toBe('GST_INCOMPLETE');
  });
});

describe('the register', () => {
  it('starts at the first invoice, records one filing with its receipt, and keeps a withdrawn record', async () => {
    const before = await get(boss, '/compliance/gst/returns').expect(200);
    expect(before.body.registrations).toMatchObject([{ gstin: GSTIN, frequency: 'MONTHLY' }]);
    expect(before.body.returns.map((r: any) => `${r.period} ${r.kind}`)).toEqual([`${monthsAgo(1)} GSTR1`, `${monthsAgo(1)} GSTR3B`, `${PERIOD} GSTR1`, `${PERIOD} GSTR3B`]);
    expect(before.body.returns.at(-1)).toMatchObject({ filing: null, late: true });

    await post(boss, '/compliance/gst/filings', body({ arn: 'SHORT' })).expect(400);
    await post(boss, '/compliance/gst/filings', body({ period: monthsAgo(0) })).expect(400);
    await post(boss, '/compliance/gst/filings', body({ filedOn: '2099-01-01' })).expect(400);
    await post(boss, '/compliance/gst/filings', body({ gstin: '27AAGCB7383J1Z8' })).expect(404);
    await post(boss, '/compliance/gst/filings', body({ proof: { name: 'x.pdf', mime: 'application/pdf', dataUrl: 'data:application/pdf;base64,aGVsbG8=' } })).expect(400);

    const made = await post(boss, '/compliance/gst/filings', body({ proof: { name: 'ack.pdf', mime: 'application/pdf', dataUrl: PDF } })).expect(201);
    const id = made.body.filing.id;
    expect((await post(boss, '/compliance/gst/filings', body()).expect(409)).body.code).toBe('ALREADY_RECORDED');
    const row = (await get(boss, '/compliance/gst/returns').expect(200)).body.returns.find((r: any) => r.period === PERIOD && r.kind === 'GSTR1');
    expect(row).toMatchObject({ late: false, filing: { arn: ARN, proofName: 'ack.pdf', recordedBy: 'Asha Owner' } });
    expect(row.filing).not.toHaveProperty('proofData');
    expect((await get(boss, `/compliance/gst/filings/${id}/proof`).expect(200)).body.dataUrl).toBe(PDF);

    await outsideTenant('test: damage the receipt', () => platformPrisma.cmpReturnFiling.update({ where: { id }, data: { proofData: Buffer.from('other') } }));
    expect((await get(boss, `/compliance/gst/filings/${id}/proof`).expect(409)).body.code).toBe('PROOF_CHANGED');

    await post(boss, `/compliance/gst/filings/${id}/withdraw`, { reason: '' }).expect(400);
    await post(boss, `/compliance/gst/filings/${id}/withdraw`, { reason: 'Wrong ARN typed' }).expect(200);
    await post(boss, `/compliance/gst/filings/${id}/withdraw`, { reason: 'Wrong ARN typed' }).expect(409);
    await post(boss, '/compliance/gst/filings', body()).expect(201);
    const after = await get(boss, '/compliance/gst/returns').expect(200);
    expect(after.body.withdrawn).toMatchObject([{ id, withdrawReason: 'Wrong ARN typed', withdrawnBy: 'Asha Owner' }]);
  });

  it('two people recording the same return at once leave one record', async () => {
    const got = await Promise.all([1, 2, 3].map(() => post(boss, '/compliance/gst/filings', body({ kind: 'GSTR3B' }))));
    expect(got.map((r) => r.status).sort()).toEqual([201, 409, 409]);
  });

  it('keeps showing a record older than the list of dues', async () => {
    await outsideTenant('test: an old record', () => platformPrisma.cmpReturnFiling.create({ data: { accountId: boss.accountId, orgId: boss.orgId, gstin: GSTIN, kind: 'GSTR1', period: '2023-05', arn: ARN, filedOn: '2023-06-10', recordedById: boss.userId } }));
    expect((await get(boss, '/compliance/gst/returns').expect(200)).body.returns.at(-1)).toMatchObject({ period: '2023-05', label: 'May 2023', late: false, filing: { arn: ARN } });
  });

  it('checks a period’s own documents', async () => {
    await invoice(boss, { number: 'NOHSN-1', date: `${PERIOD}-09`, itemsJson: '[{}]' });
    await invoice(boss, { number: 'OTHER-1', date: `${monthsAgo(1)}-09`, itemsJson: '[{}]' });
    const r = await get(boss, `/compliance/gst/checks?gstin=${GSTIN}&period=${PERIOD}`).expect(200);
    expect(r.body).toMatchObject({ documents: 2, findings: [{ code: 'NO_HSN', count: 1, documents: [{ number: 'NOHSN-1' }] }] });
  });

  it('files quarterly from a quarter’s start, not over a recorded return', async () => {
    const c = await owner();
    const q = monthsAgo(((Number(monthsAgo(0).slice(5)) - 1) % 3) + 3);
    await put(c, '/compliance/gst/frequency', { gstin: GSTIN, frequency: 'QUARTERLY', from: '2026-05' }).expect(400);
    await put(c, '/compliance/gst/frequency', { gstin: GSTIN, frequency: 'QUARTERLY', from: q }).expect(200);
    expect((await get(c, '/compliance/gst/returns').expect(200)).body.registrations[0].frequency).toBe('QUARTERLY');
    await outsideTenant('test: a recorded return', () => platformPrisma.cmpReturnFiling.create({ data: { accountId: c.accountId, orgId: c.orgId, gstin: GSTIN, kind: 'GSTR1', period: q, arn: ARN, filedOn: `${q}-28`, recordedById: c.userId } }));
    await put(c, '/compliance/gst/frequency', { gstin: GSTIN, frequency: 'MONTHLY', from: q }).expect(409);
  });
});

describe('who may', () => {
  it('view shows only that return; recording needs export; another company sees nothing', async () => {
    const viewer = await colleague(boss, ['REPORTS::GSTR-1::VIEW']);
    const seen = await get(viewer, '/compliance/gst/returns').expect(200);
    expect(new Set(seen.body.returns.map((r: any) => r.kind))).toEqual(new Set(['GSTR1']));
    expect(seen.body.can.record).toEqual([]);
    await post(viewer, '/compliance/gst/filings', body({ period: monthsAgo(1), filedOn: `${monthsAgo(0)}-01` })).expect(403);
    await put(viewer, '/compliance/gst/frequency', { gstin: GSTIN, frequency: 'QUARTERLY', from: '2026-07' }).expect(403);
    const none = await colleague(boss, ['MASTERS::Items::VIEW']);
    await get(none, '/compliance/gst/returns').expect(403);
    const other = await owner();
    expect((await get(other, '/compliance/gst/returns').expect(200)).body.withdrawn).toEqual([]);
    const theirs = await outsideTenant('test: read', () => platformPrisma.cmpReturnFiling.findFirst({ where: { orgId: boss.orgId, withdrawnAt: null } }));
    await post(other, `/compliance/gst/filings/${theirs!.id}/withdraw`, { reason: 'Not mine at all' }).expect(404);
  });

  it('a GSTIN with a branch this person cannot open is left out', async () => {
    const c = await owner();
    const viewer = await colleague(c, ['REPORTS::GSTR-1::VIEW']);
    const b = await outsideTenant('test: read branch', () => platformPrisma.branch.findUniqueOrThrow({ where: { id: c.branchId } }));
    await outsideTenant('test: second branch', () => platformPrisma.branch.create({ data: { accountId: b.accountId, orgId: b.orgId, branchCode: `B${rnd()}`, branchName: 'Mysuru', addressLine1: 'x', state: b.state, country: b.country, gstin: GSTIN, gstRegistrationType: 'REGULAR', createdByUserId: c.userId } as any }));
    expect((await get(viewer, '/compliance/gst/returns').expect(200)).body).toMatchObject({ registrations: [], returns: [], hidden: 1 });
    expect((await get(c, '/compliance/gst/returns').expect(200)).body.registrations[0].branches).toHaveLength(2);
  });

  it('without Compliance there is no register', async () => {
    const c = await owner();
    await setSubscription(c.accountId, { apps: [{ appCode: 'accounting' }], status: 'active' });
    await get(c, '/compliance/gst/returns').expect(402);
  });
});

describe('reminders', () => {
  it('tells once per stage, and not about a recorded return', async () => {
    const c = await owner();
    const month = monthsAgo(1);
    await invoice(c, { date: `${month}-05` });
    const day = (d: number) => `${monthsAgo(0)}-${String(d).padStart(2, '0')}`;
    const mine = () => outsideTenant('test: notices', () => platformPrisma.notification.findMany({ where: { orgId: c.orgId, kind: 'compliance.gstReturn' }, select: { title: true } }));
    await runGstReturnDues(day(2));
    expect(await mine()).toEqual([]);
    await runGstReturnDues(day(5));
    await runGstReturnDues(day(5));
    expect(await mine()).toHaveLength(1);
    await runGstReturnDues(day(9));
    expect(await mine()).toHaveLength(2);
    await post(c, '/compliance/gst/filings', body({ period: month, filedOn: `${month}-28` })).expect(201);
    await runGstReturnDues(day(12));
    expect((await mine()).filter((n) => /GSTR-1/.test(n.title))).toHaveLength(2);
  });
});

describe('GST portal access', () => {
  const data = { gstin: GSTIN, username: 'qa', period: PERIOD, kind: 'GSTR2B' };
  const path = '/compliance/gst/portal/';
  it('checks permission and company ownership before sending a code', async () => {
    const c = await owner();
    const viewer = await colleague(c, ['REPORTS::GST Reports::VIEW']);
    await post(viewer, path + 'otp', data).expect(403);
    await post(c, path + 'otp', { ...data, gstin: '29AABCU9603R1ZJ' }).expect(404);
    await post(c, path + 'read', data).expect(400);
    await post(c, path + 'otp', data).expect(503);
  });
  it('allows an owner to reconcile a matching statement without returning credentials', async () => {
    const c = await owner();
    const reply = (value: any) => ({ status: 200, json: async () => ({ code: 200, data: value }) });
    const appAuth = reply({ access_token: 'app-token' });
    const statement = { gstin: GSTIN, rtnprd: PERIOD.slice(5) + PERIOD.slice(0,4), docdata: { b2b: [] } };
    const transport = vi.fn().mockResolvedValueOnce(appAuth).mockResolvedValueOnce(reply({ status_cd: '1' }))
      .mockResolvedValueOnce(appAuth).mockResolvedValueOnce(reply({ status_cd: '1', access_token: 'taxpayer-token' }))
      .mockResolvedValueOnce(reply({ status_cd: '1', data: { data: statement } }));
    try {
      vi.stubEnv('BOOKS_GST_ORGS', c.orgId);
      vi.stubEnv('BOOKS_GST_MODE', 'SANDBOX');
      vi.stubEnv('BOOKS_GST_KEY', 'key_test_example');
      vi.stubEnv('BOOKS_GST_SECRET', 'test-only');
      vi.stubGlobal('fetch', transport);
      await post(c, path + 'otp', data).expect(200);
      const result = await post(c, path + 'read', { ...data, otp: '123456' }).expect(200);
      expect(result.body.statement).toEqual(statement);
      expect(JSON.stringify(result.body)).not.toContain('token');
      expect(result.headers['cache-control']).toContain('no-store');
      transport.mockResolvedValueOnce(appAuth).mockResolvedValueOnce(reply({ data: { gstin: GSTIN, lgnm: 'Sample business' } }));
      const taxpayer = await request(app).get('/api/gstin/' + GSTIN).set(at(c)).expect(200);
      expect(taxpayer.body).toMatchObject({ source: 'portal', mode: 'SANDBOX', legalName: 'Sample business' });
      const other = await request(app).get('/api/gstin/' + GSTIN).set(at(boss)).expect(200);
      expect(other.body.source).toBe('derived');
    } finally { vi.unstubAllGlobals(); vi.unstubAllEnvs(); }
  });
});
