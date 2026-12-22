import { apiFetch } from '@platform/http';

// Never publish a partial balance or continue an old request after a reload.
export async function invoiceHistory(current = () => true) {
  const invoices = [];
  const seen = new Set();
  let path = '/billing/invoices';
  let account;
  let payOnline = true;
  while (current()) {
    const page = await apiFetch(path);
    if (!current()) return null;
    payOnline = payOnline && Boolean(page.payOnline);
    for (const row of page.invoices) {
      account ??= row.accountId;
      if (account !== row.accountId || seen.has(row.id)) throw new Error('Reload the invoice list.');
      seen.add(row.id);
      invoices.push(row);
    }
    if (!page.next) return { invoices, payOnline };
    if (page.next !== page.invoices.at(-1)?.id) throw new Error('Reload the invoice list.');
    path = '/billing/invoices?after=' + encodeURIComponent(page.next);
  }
  return null;
}
