export const safeArray = (v) => (Array.isArray(v) ? v : []);

export const toNum = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

export const normalizeId = (v) => String(v ?? '').trim();

/**
 * A transfer moves in two steps and each step belongs to one side of it.
 *
 *   Draft            the sender is still writing it
 *   Transferred Out  the sender submitted it — stock has left the source and
 *                    the receiver sees it as Pending Approval
 *   Transfer In      the receiver counted the goods and accepted them, so the
 *                    stock lands (Short Received when the count disagrees)
 *
 * Older transfers were saved with the names on the right, so read them through
 * `canonicalStatus` and write only the names on the left.
 */
export const TRANSFER_STATUS = {
  DRAFT: 'Draft',
  OUT: 'Transferred Out',
  IN: 'Transfer In',
  SHORT: 'Short Received',
  CLOSED: 'Closed',
  REJECTED: 'Rejected',
  CANCELLED: 'Cancelled',
};

const LEGACY_STATUS = {
  // Submitted never moved any stock, so it is really still a draft.
  Submitted: TRANSFER_STATUS.DRAFT,
  'In Transit': TRANSFER_STATUS.OUT,
  Received: TRANSFER_STATUS.IN,
  Approved: TRANSFER_STATUS.IN,
};

export const canonicalStatus = (transferOrStatus) => {
  const raw =
    typeof transferOrStatus === 'string' ? transferOrStatus : String(transferOrStatus?.status || '');
  const s = raw.trim();
  if (!s) return TRANSFER_STATUS.DRAFT;
  return LEGACY_STATUS[s] || s;
};

/** What the transfer is called from where the user is standing. */
export const statusForViewer = (transfer) => {
  const s = canonicalStatus(transfer);
  if (s === TRANSFER_STATUS.OUT) return 'In Transit';
  return s;
};

/**
 * Movement wording: a transfer is one document seen from two ends. The sending
 * warehouse does a Transfer Out; the receiving one a Transfer In.
 */
export const movementLabel = (mode, direction) =>
  direction === 'in'
    ? `Transfer In (${mode === 'branch' ? 'Branch' : 'Warehouse'} movement)`
    : `Transfer Out (${mode === 'branch' ? 'Branch' : 'Warehouse'} movement)`;

/** Lines whose received quantity differs from what was sent. */
export const mismatchLines = (transfer) =>
  safeArray(transfer?.lines)
    .map((l) => ({
      itemId: normalizeId(l?.itemId),
      sent: toNum(l?.qty || 0),
      received: l?.receivedQty === undefined || l?.receivedQty === null ? toNum(l?.qty || 0) : toNum(l.receivedQty),
    }))
    .filter((l) => Math.abs(l.sent - l.received) > 0.0001);
