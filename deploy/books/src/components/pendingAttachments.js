import { addAttachment } from '../api/attachments';

const drafts = new Map();

export function stageAttachmentFiles(key, target, files) {
  const orgId = String(localStorage.getItem('activeOrgId') || '');
  if (!key || !orgId || !target?.entityType) throw new Error('Select a company first.');
  const previous = drafts.get(key);
  const draft = previous || { orgId, entityType: target.entityType, branchId: String(target.branchId || ''), files: [], saving: false };
  draft.files.push(...files);
  drafts.set(key, draft);
  return draft.files;
}

export const pendingAttachmentFiles = (key) => drafts.get(key)?.files || [];
export const markAttachmentSave = (key, entityId) => {
  const draft = drafts.get(key);
  if (!draft) return;
  draft.saving = true;
  if (entityId != null) draft.expectedEntityId = String(entityId);
};
export const discardAttachmentDraft = (key) => { if (!drafts.get(key)?.saving) drafts.delete(key); };
export function removePendingAttachmentFile(key, index) {
  const draft = drafts.get(key);
  if (draft) draft.files.splice(index, 1);
  return draft?.files || [];
}

const collections = {
  invoice: 'invoices', bill: 'bills', estimate: 'estimates', creditNote: 'creditNotes',
  debitNote: 'debitNotes', salesOrder: 'salesOrders', purchaseOrder: 'purchaseOrders',
  deliveryChallan: 'deliveryChallans', receipt: 'payments', payment: 'payments',
  expense: 'expenses', journal: 'journalEntries', branchTransfer: 'branchTransfers',
  warehouseTransfer: 'warehouseTransfers', stockAdjustment: 'stockAdjustments',
  customer: 'customers', vendor: 'vendors', item: 'items', ledger: 'chartOfAccounts',
};

const asBase64 = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result || '').split(',')[1] || '');
  reader.onerror = () => reject(new Error(`Could not read ${file.name}.`));
  reader.readAsDataURL(file);
});

/** Called after a new record has been saved, so drafts never attach to a guessed ID. */
export async function attachDraftsForNewRecords(previous, next, orgId) {
  let attached = 0;
  for (const [key, draft] of drafts) {
    if (!draft.saving || draft.uploading || draft.orgId !== orgId || !draft.files.length) continue;
    const collection = collections[draft.entityType];
    if (!collection) continue;
    const before = new Set((previous?.[collection] || []).map((row) => String(row.id)));
    const added = (next?.[collection] || []).filter((row) => !before.has(String(row.id)) && row.id != null);
    const matching = added.filter((row) => draft.expectedEntityId
      ? String(row.id) === draft.expectedEntityId
      : !draft.branchId || !row.branchId || String(row.branchId) === draft.branchId);
    if (matching.length !== 1) continue;
    const row = matching[0];
    draft.uploading = true;
    drafts.delete(key);
    const savedId = row.backendInvoiceId || row.backendDocId || row.backendEntryId || row.backendPaymentId
      || row.backendPartyId || row.backendItemId || row.backendLedgerId || row.id;
    const target = { entityType: draft.entityType, entityId: String(savedId), branchId: String(draft.branchId === '*' ? '*' : row.branchId || draft.branchId || '*') };
    try {
      while (draft.files.length) {
        const file = draft.files[0];
        await addAttachment(file.kind === 'link'
          ? { ...target, kind: 'link', name: file.name, ...(file.particulars ? { particulars: file.particulars } : {}), url: file.url }
          : { ...target, kind: 'file', name: file.name, ...(file.particulars ? { particulars: file.particulars } : {}), mimeType: file.type, data: await asBase64(file) });
        draft.files.shift();
        attached += 1;
      }
    } catch (error) {
      // The entry is already saved. Keep the files available for a retry from its attachment panel.
      drafts.set(key, { ...draft, entityId: target.entityId, branchId: target.branchId, saving: false });
      throw error;
    }
  }
  return attached;
}

export async function retryPendingAttachments(target) {
  const orgId = String(localStorage.getItem('activeOrgId') || '');
  for (const [key, draft] of drafts) {
    if (draft.orgId !== orgId || draft.entityType !== target.entityType || draft.entityId !== String(target.entityId)) continue;
    drafts.delete(key);
    for (const file of draft.files) await addAttachment(file.kind === 'link'
      ? { ...target, kind: 'link', name: file.name, ...(file.particulars ? { particulars: file.particulars } : {}), url: file.url }
      : { ...target, kind: 'file', name: file.name, ...(file.particulars ? { particulars: file.particulars } : {}), mimeType: file.type, data: await asBase64(file) });
  }
}
