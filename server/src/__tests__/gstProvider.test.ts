import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { gstMode, lookupTaxpayer, quickoInvoice, readGstReturn } from '../services/gstProvider.js';

const org = 'qa-org';
const gstin = '29AAGCB7383J1Z4';
const irn = 'a'.repeat(64);
const cfg = { verifiedAt: new Date(), mode: 'SANDBOX', provider: 'QUICKO', gstin, username: 'test', password: 'demo', clientId: '', clientSecret: '', baseUrl: '', headers: {}, publicKeyPem: '', autoRegister: false };
const input = { username: 'user', gstin, period: '2026-12', otp: '123456', kind: 'GSTR1' as const };
const mock = vi.fn();
function reply(data: unknown, status = 200) {
  mock.mockResolvedValueOnce({ status, json: async () => ({ code: status, data }) });
}
beforeEach(() => {
  vi.stubEnv('BOOKS_GST_ORGS', org);
  vi.stubEnv('BOOKS_GST_MODE', 'SANDBOX');
  vi.stubEnv('BOOKS_GST_KEY', 'key_test_example');
  vi.stubEnv('BOOKS_GST_SECRET', 'secret');
  vi.stubGlobal('fetch', mock);
  reply({ access_token: 'platform' });
});
afterEach(() => { mock.mockReset(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

it('rejects a different company, wrong key environment and mismatched seller without sending data', async () => {
  expect(gstMode('other')).toBeNull();
  expect(await quickoInvoice(org, cfg, 'register', { SellerDtls: { Gstin: 'other' } }, mock)).toMatchObject({ unsent: true });
  vi.stubEnv('BOOKS_GST_MODE', 'PRODUCTION');
  expect(gstMode(org)).toBeNull();
  expect(mock).not.toHaveBeenCalled();
});

it('uses only the test host and never forwards the API secret to a second endpoint', async () => {
  reply({ data: { gstin, lgnm: 'QA business' } });
  expect((await lookupTaxpayer(org, gstin)).lgnm).toBe('QA business');
  const [[url, auth], [target, call]] = mock.mock.calls;
  expect(url).toBe('https://test-api.sandbox.co.in/authenticate');
  expect(auth.headers['x-api-secret']).toBe('secret');
  expect(target).toBe('https://test-api.sandbox.co.in/gst/compliance/public/gstin/search');
  expect(call.headers.authorization).toBe('platform');
  expect(call.headers['x-api-secret']).toBeUndefined();
  expect(call.redirect).toBe('error');
});
it('refuses a GSTIN mismatch', async () => {
  reply({ data: { gstin: 'different', lgnm: 'another business' } });
  await expect(lookupTaxpayer(org, gstin)).rejects.toThrow(/matching/);
});
it.each(['register', 'cancel', 'ewaybill'] as const)('handles %s with a taxpayer token', async action => {
  reply({ Status: 1, access_token: 'taxpayer' });
  reply({ Status: 1, Data: { Irn: irn, AckNo: 123, AckDt: '2026-12-01', SignedQRCode: 'signed', CancelDate: '2026-12-02', EwbNo: 123456789012 } });
  const response = await quickoInvoice(org, cfg, action, { SellerDtls: { Gstin: gstin }, Irn: irn }, mock);
  expect(response.ok).toBe(true);
  expect(mock.mock.calls[1][0]).toBe('https://test-api.sandbox.co.in/gst/compliance/e-invoice/tax-payer/authenticate?force=false');
  const [url, call] = mock.mock.calls[2];
  expect(url).toBe('https://test-api.sandbox.co.in/gst/compliance/e-invoice/tax-payer/invoice' +
    (action === 'register' ? '' : '/' + irn + (action === 'cancel' ? '/cancel' : '/e-way-bill')));
  expect(call.headers.authorization).toBe('taxpayer');
  expect(JSON.stringify(response)).not.toContain('taxpayer');
});
it('marks a lost acknowledgement as uncertain', async () => {
  reply({ Status: 1, access_token: 'taxpayer' });
  mock.mockRejectedValueOnce(new Error('timeout'));
  expect(await quickoInvoice(org, cfg, 'register', { SellerDtls: { Gstin: gstin } }, mock)).toMatchObject({ ok: false, unsure: true });
});
it('does not expose a code or provider token in an error', async () => {
  mock.mockRejectedValueOnce(new Error('otp=123456&token=platform'));
  await expect(readGstReturn(org, input)).rejects.toThrow(/^The GST service did not confirm the request. Check access and provider status.$/);
});
it('refuses a code rejected inside a 200 response', async () => {
  reply({ status_cd: '0', access_token: 'invalid' });
  await expect(readGstReturn(org, input)).rejects.toThrow(/refused/);
  expect(mock).toHaveBeenCalledTimes(2);
});
it.each(['GSTR1','GSTR2B','GSTR3B'] as const)('reads %s with GSTIN and month checks', async kind => {
  reply({ status_cd: '1', access_token: 'return-token' });
  const data = { gstin, ret_period: '122026', sec_sum: [], sup_details: {}, docdata: { b2b: [] } };
  reply({ status_cd: '1', data: kind === 'GSTR2B' ? { data } : data });
  const result = await readGstReturn(org, { ...input, kind });
  expect(result.statement).toEqual(data);
  const [url, call] = mock.mock.calls[2];
  expect(url).toContain('/gstr-' + kind.slice(4).toLowerCase() + '/2026/12');
  expect(call.method).toBe('GET');
  expect(call.headers.authorization).toBe('return-token');
});
it.each([{ gstin, rtnprd: '112026' }, { gstin: 'other', rtnprd: '122026' }, { gstin, rtnprd: '122026', file_count: 2 },
  { gstin, rtnprd: '122026', fc: 2 }, { gstin, rtnprd: '122026', fc: '1' }])('rejects mismatched or split statements', async data => {
  reply({ status_cd: '1', access_token: 'token' });
  reply({ status_cd: '1', data: { data: { ...data, docdata: {} } } });
  await expect(readGstReturn(org, { ...input, kind: 'GSTR2B' })).rejects.toThrow(/complete/);
});

it('keeps test records out of production and refuses unverified invoice submissions', async () => {
  expect(await quickoInvoice(org, { ...cfg, verifiedAt: null }, 'register', { SellerDtls: { Gstin: gstin } }, mock)).toMatchObject({ unsent: true });
  vi.stubEnv('NODE_ENV', 'production');
  expect(gstMode(org)).toBeNull();
  vi.stubEnv('BOOKS_GST_MODE', 'PRODUCTION');
  vi.stubEnv('BOOKS_GST_KEY', 'key_live_example');
  expect(gstMode(org)).toBe('PRODUCTION');
  expect(await quickoInvoice(org, cfg, 'test', {}, mock)).toMatchObject({ unsent: true });
  expect(mock).not.toHaveBeenCalled();
});
