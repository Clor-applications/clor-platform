// Quicko's Sandbox API. Provider credentials stay on the server. A taxpayer
// token lives only for the request that obtained it, never across companies.
import { isValidGstinChecksum } from '../utils/gstin.js';
import type { EInvoiceConfig, IrpResult } from './einvoice.js';

const hosts = { SANDBOX: 'https://test-api.sandbox.co.in', PRODUCTION: 'https://api.sandbox.co.in' };
export const gstHost = (mode: string) => mode === 'PRODUCTION' ? hosts.PRODUCTION : hosts.SANDBOX;
export class GstError extends Error {}
type Transport = (url: string, init: RequestInit) => Promise<{ status: number; json(): Promise<any> }>;
const root = '/gst/compliance';
const irp = root + '/e-invoice/tax-payer';
const taxpayer = root + '/tax-payer';

export function gstMode(orgId: string) {
  const { BOOKS_GST_MODE: mode, BOOKS_GST_ORGS: orgs, BOOKS_GST_KEY: key, BOOKS_GST_SECRET: secret } = process.env;
  if (!orgId || !orgs?.split(',').some(id => id.trim() === orgId) || !secret) return null;
  if (mode === 'SANDBOX' && process.env.NODE_ENV !== 'production' && key?.startsWith('key_test')) return mode;
  if (mode === 'PRODUCTION' && process.env.NODE_ENV === 'production' && key?.startsWith('key_live')) return mode;
  return null;
}

const tokenOf = (data: any) => {
  if (typeof data?.access_token !== 'string' || !data.access_token.trim()) throw new GstError('GST authentication failed. Check the credentials or request a fresh code.');
  return data.access_token as string;
};

async function connect(orgId: string, transport: Transport = fetch) {
  const mode = gstMode(orgId);
  if (!mode) throw new GstError('The GST service is not enabled for this company.');
  const base = hosts[mode];
  const key = process.env.BOOKS_GST_KEY!;
  const secret = process.env.BOOKS_GST_SECRET!;
  const send = async (path: string, token?: string, body?: unknown) => {
    // Never propagate upstream errors, URLs containing OTPs or raw authentication responses.
    try {
      const res = await transport(base + path, {
        method: body === undefined && token ? 'GET' : 'POST',
        redirect: 'error', signal: AbortSignal.timeout(15000),
        headers: { 'Content-Type': 'application/json', 'x-api-version': '1.0.0', 'x-api-key': key,
          ...(token ? { authorization: token } : { 'x-api-secret': secret }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      if (res.status < 200 || res.status >= 300) throw new Error();
      const json = await res.json();
      if (json?.code !== 200 || !json.data || typeof json.data !== 'object') throw new Error();
      return json.data;
    } catch {
      throw new GstError('The GST service did not confirm the request. Check access and provider status.');
    }
  };
  const token = tokenOf(await send('/authenticate'));
  return { send, token, mode };
}

export async function lookupTaxpayer(orgId: string, gstin: string) {
  const { send, token } = await connect(orgId);
  const result = await send(root + '/public/gstin/search', token, { gstin });
  if (String(result.status_cd ?? 1) !== '1' || result.data?.gstin !== gstin || !result.data.lgnm) {
    throw new GstError('No matching taxpayer returned.');
  }
  return result.data;
}

export type GstRead = { username: string; gstin: string; period: string; kind: 'GSTR1' | 'GSTR2B' | 'GSTR3B'; otp?: string };
const paths = { GSTR1: 'gstr-1', GSTR2B: 'gstr-2b', GSTR3B: 'gstr-3b' };
export async function readGstReturn(orgId: string, input: GstRead) {
  const { send, token, mode } = await connect(orgId);
  const { username, gstin, otp, period, kind } = input;
  const identity = { username, gstin };
  if (!otp) {
    const issued = await send(taxpayer + '/otp', token, identity);
    if (String(issued.status_cd) !== '1') throw new GstError('GST portal did not issue a code. Check API access and username.');
    return { mode, sent: true };
  }
  const verified = await send(taxpayer + '/otp/verify?otp=' + encodeURIComponent(otp), token, identity);
  if (String(verified.status_cd) !== '1') throw new GstError('The GST portal refused the code. Request another code.');
  const [year, month] = period.split('-');
  const result = await send(taxpayer + '/gstrs/' + paths[kind] + '/' + year + '/' + Number(month), tokenOf(verified));
  const data = kind === 'GSTR2B' ? result.data?.data : result.data;
  // A positive fc announces separate document files, even if it names just
  // one. This client does not request file_number or assemble those files.
  const paginated = kind === 'GSTR2B' && [result.data, data].some(
    part => Number(part?.fc) > 0 || Number(part?.file_count) > 1
  );
  if (String(result.status_cd) !== '1' || data?.gstin !== gstin || (data.rtnprd ?? data.ret_period) !== month + year ||
      (kind === 'GSTR1' && !Array.isArray(data.sec_sum)) || (kind === 'GSTR3B' && !data.sup_details) ||
      (kind === 'GSTR2B' && (!data.docdata || paginated))) {
    throw new GstError('No complete statement matched this GSTIN and month. Check the download on the GST portal.');
  }
  return { mode, kind, period, gstin, statement: data };
}

type Operation = 'test' | 'register' | 'cancel' | 'ewaybill';
export async function quickoInvoice(orgId: string, cfg: EInvoiceConfig, action: Operation, payload: any, transport: Transport): Promise<IrpResult> {
  if (gstMode(orgId) !== cfg.mode || !isValidGstinChecksum(cfg.gstin) || !cfg.username || !cfg.password)
    return { ok: false, unsent: true, error: 'Check the GST provider environment, company access and e-invoice credentials.' };
  if (action !== 'test' && !cfg.verifiedAt)
    return { ok: false, unsent: true, error: 'Test the saved Quicko connection in settings first.' };
  if (action === 'register' && payload?.SellerDtls?.Gstin !== cfg.gstin)
    return { ok: false, unsent: true, error: 'The invoice seller GSTIN must match the gateway GSTIN.' };
  if (action === 'cancel' || action === 'ewaybill') {
    if (!/^[a-f0-9]{64}$/i.test(payload?.Irn)) return { ok: false, unsent: true, error: 'Invalid IRN.' };
  }
  let submitted = false;
  try {
    const { send, token } = await connect(orgId, transport);
    const login = await send(irp + '/authenticate?force=false', token, { gstin: cfg.gstin, username: cfg.username, password: cfg.password });
    if (String(login.Status) !== '1') throw new GstError('Check the e-invoice API user, password and GSP mapping.');
    const irpToken = tokenOf(login);
    if (action === 'test') return { ok: true };
    const suffix = action === 'register' ? '' : '/' + payload.Irn + (action === 'cancel' ? '/cancel' : '/e-way-bill');
    submitted = true;
    const result = await send(irp + '/invoice' + suffix, irpToken, payload);
    const data = result.Data;
    if (String(result.Status) !== '1') {
      const code = String(result.ErrorDetails?.[0]?.ErrorCode || '');
      const duplicate = code === '2150';
      return { ok: false, duplicate, unsure: duplicate || !/^\d+$/.test(code),
        error: /^\d+$/.test(code) ? 'GST portal returned code ' + code + '. Check the document on the portal.' : 'GST portal response was incomplete.' };
    }
    if (action === 'ewaybill' && /^\d{12}$/.test(data?.EwbNo)) return { ok: true, raw: data };
    if (action === 'cancel' && data?.Irn === payload.Irn && data.CancelDate) return { ok: true, irn: data.Irn, ackDate: data.CancelDate };
    if (action === 'register' && /^[a-f0-9]{64}$/i.test(data?.Irn) && data.AckNo && data.AckDt) {
      return { ok: true, irn: data.Irn, ackNo: String(data.AckNo), ackDate: data.AckDt,
        signedQr: data.SignedQRCode, signedInvoice: data.SignedInvoice };
    }
    throw new GstError('Provider confirmation was incomplete. Check the portal before retrying.');
  } catch (error) {
    return { ok: false, unsent: !submitted, unsure: submitted, error: error instanceof GstError ? error.message : 'GST service unavailable.' };
  }
}
