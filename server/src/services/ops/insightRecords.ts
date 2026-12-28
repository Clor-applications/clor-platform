import { createHash } from 'node:crypto';
import { platformPrisma } from '../../utils/platformPrisma.js';

type Entry = {
  id: string;
  accountId: string | null;
  at?: Date;
  amount?: number | null;
  needsPrice?: boolean;
  invoice?: string | null;
  status?: string;
  plan?: string;
};

// The browser only receives the version of each group with its summary.
// Every drill-down recomputes that group under the caller's current access.
export function insightRecords() {
  const groups = new Map<string, Entry[]>();
  const ranges = new Map<string, string[]>();
  function add(key: string, entry: Entry) {
    const rows = groups.get(key);
    if (rows) rows.push(entry);
    else groups.set(key, [entry]);
  }
  function versions(months: string[]) {
    const checks: Record<string, string> = Object.create(null);
    for (const [key, rows] of groups) {
      rows.sort((a, b) => (b.at?.getTime() ?? 0) - (a.at?.getTime() ?? 0) || a.id.localeCompare(b.id));
      const hash = createHash('sha256').update(key);
      for (const row of rows) hash.update(JSON.stringify(row));
      checks[key] = hash.digest('hex');
    }
    for (const size of [3, 6, 12]) {
      for (const metric of ['signups', 'cancellations', 'collected']) {
        const parts = months.slice(-size).reverse().map(month => metric + '.' + month);
        if (!parts.some(part => checks[part])) continue;
        const key = metric + '.last' + size;
        checks[key] = createHash('sha256').update(JSON.stringify(parts.map(part => [part, checks[part]]))).digest('hex');
        ranges.set(key, parts);
      }
    }
    return checks;
  }
  async function page(checks: Record<string, string>, version: string, offset: number) {
    const key = Object.keys(checks).find(k => checks[k] === version);
    if (!key) return null;
    const all = groups.get(key) ?? ranges.get(key)!.flatMap(part => groups.get(part) ?? []);
    const batch = all.slice(offset, offset + 100);
    const ids = [...new Set(batch.flatMap(row => row.accountId ? [row.accountId] : []))];
    const accounts = await platformPrisma.account.findMany({ where: { id: { in: ids } }, select: { id: true, code: true, name: true } });
    const names = new Map(accounts.map(a => [a.id, a]));
    const rows = batch.map(row => ({ ...row, customer: row.accountId ? names.get(row.accountId) ?? null : null }));
    return { version, count: all.length, needsPrice: all.filter(row => row.needsPrice).length, amount: all.reduce((sum, row) => sum + (row.amount ?? 0), 0),
      offset, next: offset + rows.length < all.length ? offset + rows.length : null, rows };
  }
  return { add, versions, page };
}
