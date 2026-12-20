import { useState } from 'react';
import { downloadAttachment } from '../api/attachments';

const blank = () => ({ id: crypto.randomUUID(), particulars: '', file: null, link: false, url: '' });

export default function CustomerDocumentTable({ rows, pending, busy, error, validateFile, save, remove, removePending }) {
  const [drafts, setDrafts] = useState(() => [blank()]);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const update = (id, patch) => setDrafts(previous => previous.map(row => row.id === id ? { ...row, ...patch } : row));
  const discard = id => setDrafts(previous => previous.filter(row => row.id !== id));
  const active = drafts.filter(row => row.file || row.url.trim() || row.particulars.trim());
  const submit = async () => {
    setMessage('');
    setSaving(true);
    try {
      const documents = active.map(row => {
        let document;
        if (row.link) {
          const url = new URL(row.url);
          if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('Enter a valid HTTP or HTTPS link.');
          document = { kind: 'link', name: url.hostname, url: url.href };
        } else {
          if (!row.file) throw new Error('Choose an attachment for each completed row.');
          document = row.file.slice(0, row.file.size, row.file.type);
          document = new File([document], row.file.name, { type: row.file.type });
        }
        document.particulars = row.particulars.trim();
        return document;
      });
      for (const [index, document] of documents.entries()) {
        await save([document]);
        discard(active[index].id);
      }
    } catch (err) { setMessage(err.message); }
    finally { setSaving(false); }
  };

  return <fieldset disabled={saving || busy} className="customer-create-form min-w-0">
    <div className="party-master-table space-y-2">
      <table className="ui-table w-full table-fixed text-sm" aria-label="Documents">
        <thead><tr><th className="w-2/5 text-left">Particulars</th><th className="text-left">Attachment</th></tr></thead>
        <tbody>
          {[...rows, ...pending].map((row, index) => <tr key={row.id || index}>
            <td className="break-words">{row.particulars || '—'}</td>
            <td><div className="flex items-center justify-between gap-2">
              {row.kind === 'link' ? <a className="ui-link truncate" href={row.linkUrl || row.url} target="_blank" rel="noreferrer">{row.name}</a> :
                row.id ? <button type="button" className="ui-link truncate" onClick={() => downloadAttachment(row).catch(err => setMessage(err.message))}>{row.name}</button> : <span className="truncate">{row.name}</span>}
              <button type="button" className="ui-btn ui-btn-ghost ui-btn-sm" onClick={() => row.id ? remove(row) : removePending(index - rows.length)}>Remove</button>
            </div></td>
          </tr>)}
          {drafts.map(row => <tr key={row.id}>
            <td><input className="ui-input w-full" aria-label="Particulars" placeholder="e.g. GST certificate" maxLength={1000} value={row.particulars} onChange={e => update(row.id, { particulars: e.target.value })} /></td>
            <td><div className="flex flex-wrap items-center gap-2">
              {row.link ? <input className="ui-input min-w-0 flex-1" aria-label="Cloud document URL" placeholder="https://…" value={row.url} onChange={e => update(row.id, { url: e.target.value })} /> :
                <label className="ui-btn ui-btn-secondary ui-btn-sm max-w-full cursor-pointer focus-within:ring-2"><span className="truncate">{row.file?.name || 'Choose file'}</span><input type="file" className="sr-only" aria-label="Choose file" onChange={e => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  if (!validateFile(file)) { setMessage('Choose a supported document of 6 MB or less.'); return; }
                  setMessage(''); update(row.id, { file });
                }} /></label>}
              <button type="button" className="ui-link" onClick={() => update(row.id, { link: !row.link, url: '', file: null })}>{row.link ? 'Use file' : 'Cloud link'}</button>
              <button type="button" className="ui-btn ui-btn-ghost ui-btn-sm" onClick={() => discard(row.id)}>Remove</button>
            </div></td>
          </tr>)}
        </tbody>
      </table>
      <div className="flex items-center justify-between">
        <button type="button" className="ui-btn ui-btn-ghost ui-btn-sm" onClick={() => setDrafts(previous => [...previous, blank()])}>+ Add document</button>
        <button type="button" disabled={!active.length} className="ui-btn ui-btn-primary ui-btn-sm" onClick={submit}>Save attachments</button>
      </div>
      {(message || error) && <p role="alert" className="text-sm text-[rgb(var(--neg))]">{message || error}</p>}
    </div>
  </fieldset>;
}
