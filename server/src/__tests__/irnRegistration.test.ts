import { beforeAll, describe, expect, it, vi } from 'vitest';
import { prisma } from '../utils/prisma.js';
import { irnUnsettled, registerDocument } from '../services/irnRegistration.js';
import { assertPurchaseDocRemovable } from '../services/settledDocGuard.js';
import { clearNicSessions, registerOnIrp } from '../services/einvoice.js';

/*
 * One document, one registration. The portal here behaves as the real one
 * does: it keeps one IRN per document number, and answers a repeat with
 * "Duplicate IRN" and the IRN it holds.
 */
const rnd = () => Math.random().toString(36).slice(2, 8);
const scope = { accountId: `acc-${rnd()}`, orgId: `org-${rnd()}`, branchId: `br-${rnd()}` };
type Reply = { status: number; body?: unknown } | Error;
let calls = 0;

const portal = (reply: (n: number) => Reply | Promise<Reply>) =>
  vi.stubGlobal('fetch', async () => {
    const r = await reply(++calls);
    if (r instanceof Error) throw r;
    return { status: r.status, json: async () => { if (r.body === undefined) throw new Error('not JSON'); return r.body; }, text: async () => '' };
  });
const REGISTERED = { status: 200, body: { Irn: 'irn-1', AckNo: '1', AckDt: '2026-12-25 10:00:00', SignedQRCode: 'qr' } };
const DUPLICATE = { status: 200, body: { Status: '0', ErrorDetails: [{ ErrorCode: '2150', ErrorMessage: 'Duplicate IRN' }], InfoDtls: [{ InfCd: 'DUPIRN', Desc: { AckNo: 1, AckDt: '2026-12-25 10:00:00', Irn: 'irn-1' } }] } };
const timeout = () => Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });

const invoice = (over: Record<string, unknown> = {}) =>
  prisma.invoice.create({ data: { ...scope, number: `INV-${rnd()}`, date: '2026-12-25', customerName: 'Buyer', status: 'Unpaid', itemsJson: '[]', createdByUserId: 'u1', ...over } as any });
const read = (id: string) => prisma.invoice.findUniqueOrThrow({ where: { id } });
const register = async (id: string) => registerDocument('invoice', await read(id), scope.orgId, { DocDtls: { No: 'x' } });

beforeAll(async () => {
  clearNicSessions();
  await prisma.eInvoiceSetting.create({ data: { accountId: scope.accountId, orgId: scope.orgId, baseUrl: 'https://gsp.example.test', updatedByUserId: 'u1' } as any });
});

describe('registering once', () => {
  it('two requests at once: one reaches the portal, the other is told to wait', async () => {
    const { id } = await invoice();
    calls = 0;
    let answer: (r: Reply) => void = () => {};
    portal(() => new Promise<Reply>((done) => { answer = done; }));
    const doc = await read(id);
    const first = registerDocument('invoice', doc, scope.orgId, {});
    await vi.waitFor(() => expect(calls).toBe(1));
    const second = await registerDocument('invoice', doc, scope.orgId, {});
    expect(second).toMatchObject({ ok: false, status: 409, code: 'IRN_IN_PROGRESS' });
    expect(irnUnsettled(await read(id))).toMatch(/being registered/);
    answer(REGISTERED);
    expect((await first).ok).toBe(true);
    expect(calls).toBe(1);
    expect(await read(id)).toMatchObject({ irn: 'irn-1', irnStatus: 'REGISTERED' });
  });

  it('a request made from an old copy of the row never undoes the registration', async () => {
    const { id } = await invoice();
    const old = await read(id);
    portal(() => REGISTERED);
    await register(id);
    portal(() => ({ status: 400, body: { message: 'Refused' } }));
    expect(await registerDocument('invoice', old, scope.orgId, {})).toMatchObject({ ok: false, status: 409 });
    expect((await read(id)).irnStatus).toBe('REGISTERED');
  });

  it('no answer is not a refusal: it stays unknown, and asking again finds the IRN', async () => {
    const { id } = await invoice();
    portal(() => timeout());
    expect(await register(id)).toMatchObject({ ok: false, code: 'IRN_UNKNOWN' });
    const row = await read(id);
    expect(row.irnStatus).toBe('UNKNOWN');
    expect(irnUnsettled(row)).toMatch(/has not confirmed/);
    portal(() => DUPLICATE);
    expect((await register(id)).ok).toBe(true);
    const found = await read(id);
    expect(found).toMatchObject({ irn: 'irn-1', irnStatus: 'REGISTERED', irnAckNo: '1' });
    /* The 24 hours to cancel run from when the portal registered it (India's time). */
    expect(found.irnRegisteredAt!.toISOString()).toBe('2026-12-25T04:30:00.000Z');
    expect(found.irnError).toMatch(/signed QR/);
  });

  it('a retry that never left the building says nothing about the earlier one', async () => {
    const { id } = await invoice();
    portal(() => timeout());
    await register(id);
    portal(() => Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNREFUSED' } }));
    await register(id);
    expect((await read(id)).irnStatus).toBe('UNKNOWN');
  });

  it('a plain refusal is a refusal, and an unreachable gateway on the first try registers nothing', async () => {
    const a = await invoice();
    portal(() => ({ status: 200, body: { Status: '0', ErrorDetails: [{ ErrorMessage: 'Invalid HSN' }] } }));
    expect(await register(a.id)).toMatchObject({ ok: false, error: 'Invalid HSN' });
    expect((await read(a.id)).irnStatus).toBe('FAILED');
    const b = await invoice();
    portal(() => Object.assign(new Error('fetch failed'), { cause: { code: 'ENOTFOUND' } }));
    await register(b.id);
    expect((await read(b.id)).irnStatus).toBe('FAILED');
    expect(irnUnsettled(await read(b.id))).toBeNull();
  });

  it('a request that died is taken over after a few minutes', async () => {
    const { id } = await invoice({ irnStatus: 'REGISTERING', irnAttemptAt: new Date(Date.now() - 10 * 60_000) });
    portal(() => DUPLICATE);
    expect((await register(id)).ok).toBe(true);
  });

  it('a cancelled IRN is not brought back to life by the portal repeating it', async () => {
    const { id } = await invoice({ irn: 'irn-1', irnStatus: 'CANCELLED', irnCancelledAt: new Date() });
    portal(() => DUPLICATE);
    const r = await register(id);
    expect(r).toMatchObject({ ok: false, status: 409 });
    expect((await read(id)).irnStatus).toBe('CANCELLED');
  });

  it('an unreadable or empty reply is unsure, not refused', async () => {
    portal(() => ({ status: 502 }));
    expect(await registerOnIrp(scope.orgId, {})).toMatchObject({ ok: false, unsure: true });
    portal(() => ({ status: 200, body: {} }));
    expect(await registerOnIrp(scope.orgId, {})).toMatchObject({ ok: false, unsure: true });
  });
});

describe('a credit note on the GST network', () => {
  const guard = (doc: Record<string, unknown>) => assertPurchaseDocRemovable({ ...scope, kind: 'CREDIT_NOTE', doc: { id: 'cn-none', ...doc }, verb: 'cancel' });
  it('is not cancelled in the books while its IRN is live or unsettled', async () => {
    await expect(guard({ irn: 'x', irnStatus: 'REGISTERED' })).rejects.toThrow(/live IRN/);
    await expect(guard({ irnStatus: 'UNKNOWN' })).rejects.toThrow(/has not confirmed/);
    await expect(guard({ irn: 'x', irnStatus: 'CANCELLED' })).resolves.toBeUndefined();
  });
});
