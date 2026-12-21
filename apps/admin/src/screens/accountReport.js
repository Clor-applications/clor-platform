import { accountAudit } from '@platform/admin/account';

export const auditColumns = [
  { key: 'when', label: 'When (IST)' },
  { key: 'who', label: 'Who' },
  { key: 'action', label: 'Action' },
  { key: 'result', label: 'Result' },
  { key: 'detail', label: 'Detail' },
  { key: 'scope', label: 'Scope' },
];

export function firstDay(span) {
  if (!['7', '30', '90'].includes(span)) return '';
  const today = Date.now() + 330 * 60000;
  return new Date(today - (Number(span) - 1) * 86400000).toISOString().slice(0, 10);
}

export function viewKey({ accountId, viewerId }) {
  return 'clor.accountAudit.v1.' + accountId + '.' + viewerId;
}

// Keep date presets relative. Never persist report rows, people or search text.
export function readView(key) {
  try {
    const view = JSON.parse(localStorage.getItem(key));
    if (!view || !['', '7', '30', '90', 'custom'].includes(view.span) ||
      !['', 'OK', 'DENIED'].includes(view.result) || typeof view.action !== 'string' ||
      !Array.isArray(view.columns) || !view.columns.includes('action') ||
      ![view.from, view.to].every(d => d === '' || /^\d{4}-\d{2}-\d{2}$/.test(d))) return null;
    return { span: view.span, columns: view.columns, filters: { actor: '', result: view.result, action: view.action,
      from: view.span === 'custom' ? view.from : firstDay(view.span), to: view.span === 'custom' ? view.to : '' } };
  } catch { return null; }
}

export function sameReport(a, b) {
  return a?.accountId === b?.accountId && a?.viewerId === b?.viewerId && a?.asOf === b?.asOf;
}

// Each page is authorised again. A changed scope, missing page, duplicate
// or changed count cancels the download before any file is created.
export async function allAuditEvents(snapshot, filters, current, progress) {
  let cursor = '';
  const records = new Map();
  do {
    const page = await accountAudit({ ...filters, limit: 200, asOf: snapshot.asOf, cursor });
    if (!current()) return null;
    if (!sameReport(snapshot, page) || (!cursor && page.total !== snapshot.total)) throw new Error('Report changed');
    for (const event of page.events) {
      if (records.has(event.id)) throw new Error('Repeated audit event');
      records.set(event.id, event);
    }
    cursor = page.next;
    if (cursor && (!page.events.length || page.events.at(-1).id !== cursor || records.size >= snapshot.total)) throw new Error('Invalid page');
    progress(records.size);
  } while (cursor);
  if (records.size !== snapshot.total) throw new Error('Report incomplete');
  return Array.from(records.values());
}
