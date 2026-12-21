import { listAudit } from '@platform/admin/audit';

export const activityColumns = [
  ['when', 'When (IST)'], ['branch', 'Branch'], ['app', 'App'], ['action', 'Action'], ['record', 'Record'],
  ['reference', 'Record reference'], ['recordId', 'Record ID'], ['decisionNote', 'Decision note'],
  ['message', 'What happened'], ['by', 'By'], ['actorType', 'Actor type'], ['email', 'Email'], ['company', 'Company'],
].map(([key, label]) => ({ key, label }));
export const allColumns = activityColumns.map(c => c.key);
export const emptyActivity = { app: '', entity: '', action: '', branchId: '', from: '', to: '', q: '', userId: '' };
export const dayFrom = span => ['7', '30', '90'].includes(span)
  ? new Date(Date.now() + 330 * 60000 - (Number(span) - 1) * 86400000).toISOString().slice(0, 10) : '';

export function activityView(org, filters, span, columns) {
  const { app, branchId, action, entity, from, to } = filters;
  return { org, app, branchId, action, entity, from, to, span, columns };
}

export function activityUrl(view) {
  const link = new URL(location.pathname, location.origin);
  link.searchParams.set('app', 'admin');
  link.searchParams.set('open', 'audit');
  link.searchParams.set('s.activity', JSON.stringify(view));
  return link.href;
}

export function initialActivity(org, key, apps, param) {
  const defaults = { filters: emptyActivity, span: '', columns: allColumns };
  const query = new URLSearchParams(window.location.search);
  const linked = param != null || query.has('s.activity');
  const asked = query.get('for');
  const supported = id => apps.some(a => a.id === id);
  let stored;
  try { stored = key && localStorage.getItem(key + '.report'); } catch { /* private browser */ }
  const raw = linked ? param ?? query.get('s.activity') : asked === null && stored;
  if (linked || raw) {
    try {
      const v = JSON.parse(raw);
      if (!v || !org || v.org !== org || (linked && !v.branchId) || (v.app && !supported(v.app)) ||
        !['', 'custom', '7', '30', '90'].includes(v.span) ||
        ![v.app, v.entity, v.action, v.branchId].every(value => typeof value === 'string' && /^[\w.-]{0,60}$/.test(value)) ||
        ![v.from, v.to].every(day => typeof day === 'string' && (!day || /^\d{4}-\d{2}-\d{2}$/.test(day))) ||
        !Array.isArray(v.columns) || !v.columns.includes('action')) throw new Error();
      const filters = { ...emptyActivity, app: v.app, entity: v.entity, action: v.action, branchId: v.branchId,
        from: v.span === 'custom' ? v.from : dayFrom(v.span), to: v.span === 'custom' ? v.to : '' };
      return { filters, span: v.span, columns: allColumns.filter(id => v.columns.includes(id)), pinned: Boolean(stored) };
    } catch {
      return { ...defaults, invalid: true, pinned: Boolean(stored) };
    }
  }
  let app = asked === 'attendance' ? 'attendance-only' : asked;
  try { if (app === null && key) app = localStorage.getItem(key); } catch { /* private browser */ }
  return { ...defaults, filters: { ...emptyActivity, app: supported(app) ? app : '' }, pinned: Boolean(stored) };
}

export function sameActivity(snapshot, response) {
  return response?.asOf === snapshot.asOf && response?.viewerId === snapshot.viewerId &&
    response?.accountId === snapshot.accountId && response?.orgId === snapshot.orgId &&
    response?.includesCompany === snapshot.includesCompany &&
    Array.isArray(response?.branchIds) && response.branchIds.join('|') === snapshot.branchIds.join('|');
}

export async function exportActivity(snapshot, filters, live, progress) {
  const entries = new Map();
  let cursor = '';
  do {
    const page = await listAudit({ ...filters, report: 'export', asOf: snapshot.asOf, cursor, limit: 200 });
    if (!live()) return null;
    if (!page.canExport || !sameActivity(snapshot, page)) throw Object.assign(new Error('Access changed'), { status: 403 });
    for (const item of page.entries) {
      const companyEntry = !filters.branchId && page.includesCompany === true && item.branchId === '';
      if (entries.has(item.id) || !item.id || (!companyEntry && !page.branchIds.includes(item.branchId))) throw new Error('Invalid activity');
      entries.set(item.id, item);
    }
    cursor = page.nextCursor;
    if (cursor && (cursor !== page.entries.at(-1)?.id || entries.size >= snapshot.total)) throw new Error('Invalid page');
    progress(entries.size);
  } while (cursor);
  if (entries.size !== snapshot.total) throw new Error('Incomplete report');
  return Array.from(entries.values());
}
