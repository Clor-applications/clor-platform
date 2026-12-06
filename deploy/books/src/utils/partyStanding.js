import { documentOutstanding, payableOutstanding } from './onAccount';

/**
 * What a party is worth to the business right now.
 *
 * A customer master listed a `balance` field that nothing maintained, so the
 * column read ₹0.00 for everybody while the invoice list showed lakhs
 * outstanding against the same names. The figure a list of customers is opened
 * for is what they owe, so it is computed from the documents rather than
 * stored: total minus what has been paid, cancelled and draft documents left
 * out, and the part of it that is past its due date counted separately.
 */

export const isPostedPartyDocument = (doc) =>
  !['cancelled', 'canceled', 'draft', 'void', 'reversed', 'pending approval', 'pending_approval', 'rejected']
    .includes(String(doc?.status || '').trim().toLowerCase());

const nameKey = (value) => String(value || '').trim().toLowerCase();

export const matchesPartyDocument = (doc, party, idKey = 'customerId') => {
  if (party?.id == null || String(doc?.companyId) !== String(party.companyId)) return false;
  const localId = String(doc?.[idKey] || '');
  const serverId = String(doc?.partyId || '');
  const partyBackendId = String(party.backendPartyId || '');
  if (serverId && partyBackendId) return serverId === partyBackendId;
  if (localId && (localId === String(party.id) || localId === partyBackendId)) return true;
  if (localId && /^\d+$/.test(localId)) return false;
  const name = nameKey(doc?.[idKey === 'vendorId' ? 'vendorName' : 'customerName'] || doc?.partyName);
  return Boolean(name) && [party.name, party.displayName, party.legalName].some((value) => nameKey(value) === name);
};

export const openPartyDocument = (doc, notes, idKey = 'customerId') => {
  const scopedNotes = (notes || []).filter((note) =>
    (!note.companyId || String(note.companyId) === String(doc.companyId)) && isPostedPartyDocument(note)
  );
  return (idKey === 'vendorId' ? payableOutstanding : documentOutstanding)(doc, scopedNotes).outstanding;
};

/**
 * Outstanding per party id, from a set of documents.
 *
 * `idKey` is `customerId` on sales documents and `vendorId` on purchase ones —
 * the arithmetic either side of the business is identical, and writing it twice
 * is how the two screens end up disagreeing about what "overdue" means.
 */
export const outstandingByParty = ({ docs = [], notes = [], parties = [], idKey = 'customerId', companyId, todayIso }) => {
  const today = String(todayIso || new Date().toISOString().slice(0, 10));
  const byId = new Map();
  for (const doc of Array.isArray(docs) ? docs : []) {
    if (companyId !== undefined && String(doc?.companyId) !== String(companyId)) continue;
    if (!isPostedPartyDocument(doc)) continue;
    const party = parties.find((row) => matchesPartyDocument(doc, row, idKey));
    const id = String(party?.id ?? doc?.[idKey] ?? '').trim();
    if (!id) continue;
    const due = openPartyDocument(doc, notes, idKey);
    if (due <= 0.0001) continue;
    const row = byId.get(id) || { outstanding: 0, overdue: 0, documents: 0 };
    row.outstanding += due;
    row.documents += 1;
    const dueDate = String(doc?.dueDate || '').slice(0, 10);
    if (dueDate && dueDate < today) row.overdue += due;
    byId.set(id, row);
  }
  return byId;
};

/** The same for one party, with zeroes rather than undefined. */
export const standingOf = (byId, partyId) =>
  byId.get(String(partyId)) || { outstanding: 0, overdue: 0, documents: 0 };

/**
 * Whether a party is registered under GST.
 *
 * Two fields say it and they can disagree: `gstRegistration` is what somebody
 * chose in the form, `gstin` is the number itself. A party with a GSTIN typed
 * in is registered whatever the dropdown says — the number is the evidence.
 */
export const isGstRegistered = (party) => {
  if (String(party?.gstin || '').trim()) return true;
  // Matched as whole words, not as a substring: "Unregistered" contains
  // "registered", and a loose test called every unregistered party registered.
  return /^(regular|composition|sez|sez with payment|deemed export|registered)$/i.test(
    String(party?.gstRegistration || '').trim()
  );
};
