import { platformPrisma } from '../utils/platformPrisma.js';

export const FAILED_PAYMENTS = ['payment.failed', 'PAYMENT_FAILED_WEBHOOK'];

// An attempt can help staff find an invoice. It is never a settlement match.
export function failedInvoiceId(type: string, raw: unknown): string | null {
  const body = raw as {
    payload?: { payment?: { entity?: { notes?: { invoiceId?: unknown } } } };
    data?: { order?: { order_tags?: { invoiceId?: unknown } } };
  } | null;
  const id = type === 'payment.failed' ? body?.payload?.payment?.entity?.notes?.invoiceId
    : type === 'PAYMENT_FAILED_WEBHOOK' ? body?.data?.order?.order_tags?.invoiceId : null;
  return typeof id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id) ? id : null;
}

type Attempt = { type: string; gateway: string; payload: string; accountId: string | null };
export function attemptInvoiceId(row: Attempt) {
  if (!row.accountId || !(row.gateway === 'razorpay' && row.type === 'payment.failed'
    || row.gateway === 'cashfree' && row.type === 'PAYMENT_FAILED_WEBHOOK')) return null;
  // Historical events may be truncated. Keep unverified attempts visible.
  try { return failedInvoiceId(row.type, JSON.parse(row.payload)); } catch { return null; }
}

/** A settled or cancelled invoice clears only its own failed attempts. */
export async function failedAttemptCounts(since: Date, until: Date) {
  const counts = new Map<string, number>();
  let after: string | undefined;
  for (;;) {
    const rows: (Attempt & { id: string })[] = await platformPrisma.paymentEvent.findMany({
      where: { type: { in: FAILED_PAYMENTS }, accountId: { not: null }, receivedAt: { gt: since, lte: until },
        ...(after && { id: { gt: after } }) },
      select: { id: true, type: true, gateway: true, accountId: true, payload: true },
      orderBy: { id: 'asc' }, take: 100,
    });
    const attempts = rows.map(row => ({ accountId: row.accountId!, invoiceId: attemptInvoiceId(row) }));
    const ids = [...new Set(attempts.flatMap(row => row.invoiceId || []))];
    const closed = ids.length ? await platformPrisma.billingInvoice.findMany({
      where: { id: { in: ids }, status: { in: ['PAID', 'VOID'] } }, select: { id: true, accountId: true },
    }) : [];
    const owners = new Map(closed.map(inv => [inv.id, inv.accountId]));
    for (const { invoiceId, accountId } of attempts) {
      if (invoiceId && owners.get(invoiceId) === accountId) continue;
      counts.set(accountId, (counts.get(accountId) || 0) + 1);
    }
    if (rows.length < 100) return counts;
    after = rows[rows.length - 1].id;
  }
}
