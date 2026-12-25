import { prisma } from '../utils/prisma.js';
import { registerOnIrp } from './einvoice.js';

/**
 * Registering one document on the IRP, exactly once.
 *
 * The call used to be made on a plain check of the row, and whatever came back
 * was written over it. Two clicks both called the portal: one got the IRN, the
 * other "duplicate", and the second write turned a registered invoice into a
 * failed one, after which the books let it be cancelled with its IRN live. A
 * portal that timed out after accepting did the same.
 *
 * Now the row is claimed first (REGISTERING), one caller at a time. An answer
 * that never came is UNKNOWN, not FAILED. Sending it again is the way to find
 * out: the portal keeps one IRN per document number and year, and answers a
 * repeat with the IRN it already holds. Nothing here overwrites REGISTERED.
 */

export type IrnKind = 'invoice' | 'creditNote';
type Doc = { id: string; status: string; irn: string | null; irnStatus: string | null; irnAttemptAt: Date | null; irnCancelledAt: Date | null };

/** Longer than the portal calls can take together, so a claim this old belongs to a request that died. */
const CLAIM_MS = 3 * 60_000;

const NOUN: Record<IrnKind, string> = { invoice: 'invoice', creditNote: 'credit note' };
const NOT_KNOWN = 'The e-invoice portal did not answer clearly, so this may already be registered. Select Generate IRN again to check: the portal never registers the same number twice.';

const claimIsLive = (d: { irnStatus?: string | null; irnAttemptAt?: Date | null }) =>
  d.irnStatus === 'REGISTERING' && Boolean(d.irnAttemptAt) && Date.now() - d.irnAttemptAt!.getTime() < CLAIM_MS;

/** Why a document may not be cancelled or deleted while nobody knows whether it is on the GST network; null when that is settled. */
export function irnUnsettled(d: { irnStatus?: string | null; irnAttemptAt?: Date | null }): string | null {
  if (claimIsLive(d)) return 'This is being registered on the e-invoice portal. Wait a moment, then reload it.';
  if (d.irnStatus === 'REGISTERING' || d.irnStatus === 'UNKNOWN') {
    return 'The e-invoice portal has not confirmed whether this is registered. Get its IRN again first, then cancel or delete it.';
  }
  return null;
}

type Outcome = { ok: true; doc: any } | { ok: false; status: number; error: string; code?: string };

export async function registerDocument(kind: IrnKind, doc: Doc, orgId: string, payload: unknown): Promise<Outcome> {
  const table = (prisma as any)[kind];
  const at = new Date();
  const claimed = await table.updateMany({
    where: {
      id: doc.id,
      orgId,
      status: doc.status,
      OR: [
        { irnStatus: null },
        { irnStatus: { in: ['FAILED', 'UNKNOWN', 'CANCELLED'] } },
        { irnStatus: 'REGISTERING', OR: [{ irnAttemptAt: null }, { irnAttemptAt: { lt: new Date(at.getTime() - CLAIM_MS) } }] },
      ],
    },
    data: { irnStatus: 'REGISTERING', irnAttemptAt: at },
  });
  if (!claimed.count) {
    const now = await table.findUnique({ where: { id: doc.id }, select: { irn: true, irnStatus: true, irnAttemptAt: true } });
    if (now?.irnStatus === 'REGISTERED') return { ok: false, status: 409, error: `This ${NOUN[kind]} already has IRN ${now.irn}` };
    if (now && claimIsLive(now)) return { ok: false, status: 409, error: irnUnsettled(now)!, code: 'IRN_IN_PROGRESS' };
    return { ok: false, status: 409, error: `This ${NOUN[kind]} changed. Reload it before trying again.` };
  }

  /* Only while the claim is still ours: a later caller's answer is not undone by a late one. */
  const settle = (irnStatus: string, error: string) =>
    table.updateMany({ where: { id: doc.id, irnStatus: 'REGISTERING', irnAttemptAt: at }, data: { irnStatus, irnError: error.slice(0, 1000) } });

  let result: Awaited<ReturnType<typeof registerOnIrp>>;
  try {
    result = await registerOnIrp(orgId, payload);
  } catch (err) {
    await settle('UNKNOWN', String((err as Error)?.message || err));
    throw err;
  }

  /* The IRN this document had before it was cancelled is not a new registration. */
  const wasCancelled = Boolean(doc.irnCancelledAt);
  const irn = result.irn && !(wasCancelled && result.irn === doc.irn) ? result.irn : null;
  if ((result.ok || result.duplicate) && irn) {
    await table.updateMany({
      where: { id: doc.id, NOT: { irnStatus: 'REGISTERED' } },
      data: {
        irn,
        irnStatus: 'REGISTERED',
        irnAckNo: result.ackNo || null,
        irnAckDate: result.ackDate || null,
        irnSignedQr: result.signedQr || null,
        irnSignedInvoice: result.signedInvoice || null,
        einvoicePayloadJson: JSON.stringify(payload),
        irnError: result.signedQr ? null : 'The portal confirmed the IRN without its signed QR code. Download the QR code from the e-invoice portal.',
        irnRegisteredAt: ackInstant(result.ackDate, result.duplicate) ?? at,
        irnCancelledAt: null,
        irnCancelReason: null,
      },
    });
    return { ok: true, doc: await table.findUniqueOrThrow({ where: { id: doc.id } }) };
  }

  /* This attempt never reached the portal, so it says nothing about the earlier one that did. */
  if (result.unsent && (doc.irnStatus === 'UNKNOWN' || doc.irnStatus === 'REGISTERING')) {
    const error = result.error || NOT_KNOWN;
    await settle('UNKNOWN', error);
    return { ok: false, status: 502, error, code: 'IRN_UNKNOWN' };
  }
  if (wasCancelled && !result.unsure) {
    /* Refused, and its cancelled IRN still stands as the record. */
    const error = result.duplicate
      ? `The IRN of this ${NOUN[kind]} was cancelled, and the portal does not register the same number again. Raise a new ${NOUN[kind]} with a new number.`
      : result.error || 'IRP registration failed';
    await settle('CANCELLED', error);
    return { ok: false, status: result.duplicate ? 409 : 502, error };
  }
  if (result.duplicate) {
    const error = 'The e-invoice portal says this number is already registered but did not send its IRN. Look it up on the e-invoice portal.';
    await settle('UNKNOWN', error);
    return { ok: false, status: 409, error, code: 'IRN_UNKNOWN' };
  }
  if (result.unsure) {
    await settle('UNKNOWN', result.error || NOT_KNOWN);
    return { ok: false, status: 502, error: NOT_KNOWN, code: 'IRN_UNKNOWN' };
  }
  const error = result.error || 'IRP registration failed';
  /* A refusal after an unanswered call is about this call: the earlier one was not registered either, or the portal would have said duplicate. */
  await settle('FAILED', error);
  return { ok: false, status: 502, error };
}

/** When the portal registered it (its times are India's), for a repeat: the 24 hours to cancel run from then, not from now. */
function ackInstant(ackDate: string | undefined, duplicate: boolean | undefined): Date | null {
  if (!duplicate) return null;
  const m = String(ackDate || '').match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})/);
  const d = m ? new Date(`${m[1]}T${m[2]}+05:30`) : null;
  return d && !Number.isNaN(d.getTime()) ? d : null;
}
