import CustomerDocumentTable from './CustomerDocumentTable';
import { useEffect, useRef, useState } from 'react';
import { Download, ExternalLink, FilePlus2, Link2, Paperclip, Trash2 } from 'lucide-react';
import { addAttachment, downloadAttachment, listAttachments, removeAttachment } from '../api/attachments';
import { notify } from './ui/notify';
import { pendingAttachmentFiles, removePendingAttachmentFile, retryPendingAttachments, stageAttachmentFiles } from './pendingAttachments';
import { emitAttachmentChange } from './useAttachmentStatus';

const MAX_FILE_SIZE = 6 * 1024 * 1024;
const FILE_TYPES = new Set([
  'application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'text/plain', 'text/csv',
  'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
]);

const asBase64 = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result || '').split(',')[1] || '');
  reader.onerror = () => reject(new Error('Could not read the selected file.'));
  reader.readAsDataURL(file);
});

/** Attachments are saved only against an existing entry ID. */
export default function EntryAttachments({ entityType, entityId, branchId, compact = false, namedFiles = false, draftKey = '', onSaved }) {
  const inputRef = useRef(null);
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [showLink, setShowLink] = useState(false);
  const [linkName, setLinkName] = useState('');
  const [linkUrl, setLinkUrl] = useState('');
  const [pendingFiles, setPendingFiles] = useState(() => pendingAttachmentFiles(draftKey));
  const [queued, setQueued] = useState([]);
  const ready = Boolean(entityType && entityId && branchId);


  useEffect(() => {
    if (!ready) { setRows([]); return; }
    let alive = true;
    setLoading(true);
    setError('');
    retryPendingAttachments({ entityType, entityId: String(entityId), branchId: String(branchId) })
      .then(() => listAttachments({ entityType, entityId: String(entityId), branchId: String(branchId) }))
      .then((result) => { if (alive) {
        const saved = result.attachments || [];
        setRows(saved);
        emitAttachmentChange({ entityType, entityId }, saved.length);
      } })
      .catch((err) => { if (alive) setError(err.message); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [entityType, entityId, branchId, ready]);

  const target = { entityType, entityId: String(entityId), branchId: String(branchId) };
  const upload = async (files) => {
    if (!files?.length) return;
    try {
      for (const file of files) {
        if (!FILE_TYPES.has(file.type)) throw new Error(`${file.name}: unsupported file type.`);
        if (file.size > MAX_FILE_SIZE) throw new Error(`${file.name}: maximum file size is 6 MB.`);
      }
      setQueued((previous) => [...previous, ...files]);
      setError('');
    } catch (err) { setError(err.message); return; }
  };

  const saveAttachments = async () => {
    if (!queued.length) return;
    if (!ready) {
      try {
        const saved = stageAttachmentFiles(draftKey, { entityType, branchId }, queued);
        setPendingFiles([...saved]);
        setQueued([]);
        emitAttachmentChange({ entityType }, saved.length, draftKey);
        onSaved?.();
      } catch (err) { setError(err.message); }
      return;
    }
    setBusy(true);
    setError('');
    const remaining = [...queued];
    try {
      for (const file of queued) {
        const body = file.kind === 'link'
          ? { ...target, kind: 'link', name: file.name, ...(file.particulars ? { particulars: file.particulars } : {}), url: file.url }
          : { ...target, kind: 'file', name: file.name, ...(file.particulars ? { particulars: file.particulars } : {}), mimeType: file.type, data: await asBase64(file) };
        const result = await addAttachment(body);
        remaining.shift();
        // The dialog closes in the same render as the final save.
        emitAttachmentChange(target, rows.length + queued.length - remaining.length);
        setRows((previous) => [...previous, result.attachment]);
      }
      setQueued([]);
      notify.success(`${queued.length} document${queued.length === 1 ? '' : 's'} attached.`);
      onSaved?.();
    } catch (err) { setError(err.message); notify.error(err.message); }
    finally { setQueued(remaining); setBusy(false); }
  };

  const addLink = async () => {
    try {
      const url = new URL(linkUrl);
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Enter an HTTP or HTTPS cloud link.');
      setQueued((previous) => [...previous, { kind: 'link', name: linkName.trim() || url.hostname, url: url.toString() }]);
      setLinkName(''); setLinkUrl(''); setShowLink(false);
      setError('');
    } catch (err) { setError(err.message); }
  };

  const remove = async (row) => {
    try {
      await removeAttachment(row.id);
      emitAttachmentChange(target, rows.length - 1);
      setRows((previous) => previous.filter((item) => item.id !== row.id));
      notify.success('Attachment removed.');
    } catch (err) { notify.error(err.message); }
  };

  if (namedFiles) return <CustomerDocumentTable rows={rows} pending={pendingFiles} busy={busy || loading}
    error={error} validateFile={file => FILE_TYPES.has(file.type) && file.size <= MAX_FILE_SIZE}
    save={async files => {
      if (!ready) {
        const staged = stageAttachmentFiles(draftKey, { entityType, branchId }, files);
        setPendingFiles([...staged]);
        return;
      }
      const file = files[0];
      const body = { ...target, name: file.name, particulars: file.particulars, kind: file.kind || 'file' };
      const result = await addAttachment(file.kind === 'link' ? { ...body, url: file.url } : { ...body, mimeType: file.type, data: await asBase64(file) });
      setRows(previous => [...previous, result.attachment]);
    }} remove={remove} removePending={index => setPendingFiles([...removePendingAttachmentFile(draftKey, index)])} />;

  return <section className={`${compact ? 'p-2' : 'p-1'} space-y-3`} aria-label="Attach documents">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="flex items-center gap-2 font-semibold"><Paperclip size={16} /> Documents <span className="ui-muted text-xs">{rows.length}</span></h3>
      {ready || draftKey ? <div className="flex gap-2">
        <input ref={inputRef} className="sr-only" type="file" multiple accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.csv,.doc,.docx,.xls,.xlsx" aria-label="Choose documents from computer" onChange={(event) => { upload(Array.from(event.target.files || [])); event.target.value = ''; }} />
        <button type="button" className="ui-btn ui-btn-primary ui-btn-sm" disabled={busy} onClick={() => inputRef.current?.click()}><FilePlus2 size={14} /> Choose files</button>
        <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" disabled={busy} onClick={() => setShowLink((value) => !value)}><Link2 size={14} /> Cloud link</button>
      </div> : null}
    </div>
    {!ready ? <p className="ui-muted text-sm">Save attachments here, then save the entry to upload them.</p> : null}
    {queued.length ? <ul className="max-h-40 overflow-auto divide-y divide-[rgb(var(--border))]">{queued.map((file, index) => <li key={`${file.name}-${index}`} className="flex items-center gap-2 py-2 text-sm"><Paperclip size={15} /><span className="min-w-0 flex-1 truncate">{file.name}</span><span className="ui-muted text-xs">Ready</span><button type="button" className="ui-btn ui-btn-ghost ui-btn-sm" aria-label={`Remove selected ${file.name}`} onClick={() => setQueued((previous) => previous.filter((_, itemIndex) => itemIndex !== index))}><Trash2 size={14} /></button></li>)}</ul> : null}
    {pendingFiles.length ? <ul className="divide-y divide-[rgb(var(--border))]">{pendingFiles.map((file, index) => <li key={`${file.name}-${index}`} className="flex items-center gap-2 py-2 text-sm"><Paperclip size={15} /><span className="min-w-0 flex-1 truncate">{file.name}</span><span className="ui-muted text-xs">Pending save</span><button type="button" className="ui-btn ui-btn-ghost ui-btn-sm" aria-label={`Remove ${file.name}`} onClick={() => setPendingFiles([...removePendingAttachmentFile(draftKey, index)])}><Trash2 size={14} /></button></li>)}</ul> : null}
    {showLink && (ready || draftKey) ? <div className="flex flex-wrap gap-2">
      <input className="ui-input min-w-40 flex-1" aria-label="Link name" placeholder="Document name" value={linkName} onChange={(event) => setLinkName(event.target.value)} />
      <input className="ui-input min-w-56 flex-[2]" aria-label="Cloud document URL" placeholder="https://…" type="url" required value={linkUrl} onChange={(event) => setLinkUrl(event.target.value)} />
      <button type="button" className="ui-btn ui-btn-primary ui-btn-sm" disabled={busy || !linkUrl.trim()} onClick={addLink}>Add link</button>
      <p className="ui-muted w-full text-xs">People also need access to the linked cloud document.</p>
    </div> : null}
    {loading ? <p className="ui-muted text-sm">Loading attachments…</p> : null}
    {error ? <p className="text-sm text-[rgb(var(--neg))]">{error}</p> : null}
    {!loading && !error && ready && rows.length === 0 ? <p className="ui-muted text-sm">No documents attached.</p> : null}
    {rows.length ? <ul className="divide-y divide-[rgb(var(--border))]">{rows.map((row) => <li key={row.id} className="flex items-center gap-2 py-2 text-sm">
      {row.kind === 'link' ? <Link2 size={15} /> : <Paperclip size={15} />}
      <span className="min-w-0 flex-1 truncate" title={row.name}>{row.name}</span>
      {row.sizeBytes ? <span className="ui-muted text-xs">{Math.ceil(row.sizeBytes / 1024)} KB</span> : null}
      {row.kind === 'link' ? <a className="ui-btn ui-btn-ghost ui-btn-sm" href={row.linkUrl} target="_blank" rel="noopener noreferrer" aria-label={`Open ${row.name}`}><ExternalLink size={14} /></a>
        : <button type="button" className="ui-btn ui-btn-ghost ui-btn-sm" aria-label={`Download ${row.name}`} onClick={() => downloadAttachment(row).catch((err) => notify.error(err.message))}><Download size={14} /></button>}
      <button type="button" className="ui-btn ui-btn-ghost ui-btn-sm" aria-label={`Remove ${row.name}`} onClick={() => remove(row)}><Trash2 size={14} /></button>
    </li>)}</ul> : null}
    <div className="flex justify-end border-t pt-3 ui-border-c"><button type="button" className="ui-btn ui-btn-primary ui-btn-sm" disabled={busy || loading || !queued.length} onClick={saveAttachments}>{busy ? 'Saving…' : `Save attachments${queued.length ? ` (${queued.length})` : ''}`}</button></div>
  </section>;
}
