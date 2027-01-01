import { getAccessToken } from '@platform/accessToken';
import { API_BASE, apiFetch } from '@platform/http';
import { branchId, orgId } from '@platform/context';

/* Expenses, advances and salary advances (server: routes/peopleMoney.ts). */
const base = () => `/orgs/${encodeURIComponent(orgId())}/people/money`;
const opts = { skipWarehouseHeader: true };
const id = (v) => encodeURIComponent(v);
const send = (path, method, body) => apiFetch(`${base()}${path}`, { ...opts, method, body });

/* The claims, carrying the reimbursement line Payroll pays them on (`.reimbursement`: name, taxed). */
export const listClaims = (status) => apiFetch(`${base()}/claims${status ? `?status=${id(status)}` : ''}`, opts).then((r) => Object.assign(r?.claims || [], { reimbursement: r?.reimbursement || null }));
export const payClaim = (claimId, body) => send(`/claims/${id(claimId)}/pay`, 'POST', body).then((r) => r?.claim);
/** HR records a claim on someone's behalf: { employeeId, title, lines: [{ spentOn, categoryId, merchant, amount, note, bill?, billName? }] }. */
export const recordClaim = (body) => send('/claims', 'POST', body).then((r) => r?.claim);
/** A bill picked by HR, as the server takes it: a data URL with its type. */
export const readBill = (file) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve({ name: file.name, data: r.result });
  r.onerror = () => reject(new Error('Could not read the file.'));
  r.readAsDataURL(file);
});
export const sanctionClaim = (claimId, lines) => send(`/claims/${id(claimId)}/sanction`, 'POST', { lines }).then((r) => r?.claim);
export const markRecorded = (body) => send('/books-recorded', 'POST', body);

export const listAdvances = () => apiFetch(`${base()}/advances`, opts).then((r) => r?.advances || []);
export const payAdvance = (advanceId, body) => send(`/advances/${id(advanceId)}/pay`, 'POST', body);
export const advanceReturned = (advanceId, amount) => send(`/advances/${id(advanceId)}/returned`, 'POST', amount ? { amount } : {});
export const recoverAdvance = (advanceId) => send(`/advances/${id(advanceId)}/recover`, 'POST', {});

export const listSalaryAdvances = () => apiFetch(`${base()}/salary-advances`, opts).then((r) => r?.asks || []);
export const sendToPayroll = (askId) => send(`/salary-advances/${id(askId)}/send-to-payroll`, 'POST', {});

/** The record behind a money request in the Approvals inbox. */
export const moneyRequest = (requestId) => apiFetch(`${base()}/requests/${id(requestId)}`, opts);
export const getReport = (from, to) => apiFetch(`${base()}/report?from=${id(from || '')}&to=${id(to || '')}`, opts);

export const listCategories = () => apiFetch(`${base()}/categories`, opts).then((r) => r?.categories || []);
export const saveCategory = (body) => (body.id ? send(`/categories/${id(body.id)}`, 'PUT', body) : send('/categories', 'POST', body)).then((r) => r?.category);

async function fetchFile(path) {
  let token = '';
  try { token = String(getAccessToken() || '').trim(); } catch { /* private window */ }
  const branch = branchId();
  const res = await fetch(`${API_BASE}${base()}${path}`, { credentials: 'include', headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'x-org-id': orgId(), ...(branch ? { 'x-branch-id': branch } : {}) } });
  if (!res.ok) {
    let message = 'Could not open the file.';
    try { message = (await res.json())?.error || message; } catch { /* not JSON */ }
    throw new Error(message);
  }
  return res.blob();
}

/** A bill's photo or PDF in a new tab. */
export async function openBill(billId) {
  const blob = await fetchFile(`/bills/${id(billId)}`);
  const url = URL.createObjectURL(blob);
  window.open(url, '_blank', 'noopener');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** kind: books (paid now, not yet entered in Books) | claims (every decided claim in the range). */
export async function downloadCsv(kind, from, to) {
  const csv = await apiFetch(`${base()}/export.csv?kind=${id(kind)}&from=${id(from || '')}&to=${id(to || '')}`, { ...opts, asText: true });
  const blob = new Blob([csv.startsWith('\uFEFF') ? csv : `\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = kind === 'books' ? 'to-record-in-books.csv' : 'expense-claims.csv';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
