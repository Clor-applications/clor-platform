export const optionalColumns = { date: 'Date received', apps: 'Apps', size: 'Company size', users: 'Users', owner: 'Owner' };
export const dateChoices = { received: 'Date received', followUp: 'Follow-up date', demo: 'Demo date' };
export const emptyList = { status: 'all', page: 0, view: 'all', source: '' };

export function dateFilters({ dateBy, from, to }) {
  if (!from && !to) return {};
  return { dateBy: Object.hasOwn(dateChoices, dateBy) ? dateBy : 'received',
    ...(from ? { from } : {}), ...(to ? { to } : {}) };
}

export function hiddenColumns(hide = '') {
  return Object.keys(optionalColumns).filter(column => hide.split(',').includes(column));
}

// A URL contains just the filters and column keys. A view name or ID never goes into a link.
export function savedFilters(saved) {
  return { status: saved.status, source: saved.source, view: saved.view, ...dateFilters(saved),
    ...(saved.hidden.length ? { hide: saved.hidden.join(',') } : {}), page: 0 };
}

export function matchesView(saved, current) {
  return ['status', 'source', 'view', 'dateBy', 'from', 'to'].every(k => saved[k] === current[k])
    && saved.hidden.slice().sort().join() === hiddenColumns(current.hide).sort().join();
}
