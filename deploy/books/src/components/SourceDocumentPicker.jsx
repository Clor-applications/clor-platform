import { useId, useState } from 'react';
import Modal from './ui/Modal';

export default function SourceDocumentPicker({ title, label, documents, emptyMessage, continueLabel, onClose, onSelect }) {
  const id = useId();
  const [selectedId, setSelectedId] = useState('');
  const source = documents.find((document) => String(document.id) === selectedId);
  return (
    <Modal title={title} maxWidthClass="max-w-lg" onClose={onClose}>
      {documents.length ? (
        <div className="space-y-3">
          <label className="ui-label" htmlFor={id}>{label}</label>
          <select id={id} className="ui-select w-full" autoFocus value={selectedId} onChange={(event) => setSelectedId(event.target.value)}>
            <option value="">Choose a document</option>
            {documents.map((document) => (
              <option key={document.id} value={String(document.id)}>{document.number} · {document.customerName}</option>
            ))}
          </select>
          <button type="button" className="ui-btn ui-btn-primary" disabled={!source} onClick={() => source && onSelect(source)}>
            {continueLabel}
          </button>
        </div>
      ) : <p>{emptyMessage}</p>}
    </Modal>
  );
}
