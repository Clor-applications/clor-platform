import { exceptionsFirst } from '@ui/components/ui/ExceptionTag';

const PAGE = 20;

/** Search, sort and page the directory rows. */
export function companyRows(companies, { q = '', sort = 'priority', dir = 1, page = 0, status = 'all' }) {
  const needle = q.trim().toLowerCase();
  const field = sort === 'priority' ? 'name' : sort;
  const sorted = companies
    .filter((c) => status === 'all' || (status === 'archived' ? c.archived : !c.archived && (status === 'active' ? c.gstin : !c.gstin)))
    .filter((c) => !needle || `${c.name} ${c.gstin} ${c.state}`.toLowerCase().includes(needle))
    .sort((a, b) => {
      const x = a[field];
      const y = b[field];
      return (typeof x === 'number' ? x - y : String(x || '').localeCompare(String(y || ''))) * dir;
    });
  /* Rows with a tag (archived, or no GSTIN) come first (DESIGN.md "Status tags"). */
  const rows = sort === 'priority' ? exceptionsFirst(sorted, (c) => c.archived || !c.gstin) : sorted;
  return { total: rows.length, rows: rows.slice(page * PAGE, page * PAGE + PAGE), pages: Math.max(1, Math.ceil(rows.length / PAGE)) };
}
