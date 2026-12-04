import { useState } from 'react';
import { Paperclip } from 'lucide-react';
import EntryAttachments from './EntryAttachments';
import Modal from './ui/Modal';
import useAttachmentStatus from './useAttachmentStatus';

export default function AttachmentControl({ target, draftKey = '' }) {
  const [open, setOpen] = useState(false);
  const count = useAttachmentStatus(target, draftKey);
  if (!target) return null;
  return <>
    <button type="button" className={`ui-btn ui-btn-secondary ui-btn-sm ${count ? '!text-teal-700 !border-teal-400 !bg-teal-50' : ''}`}
      aria-label={`Attach documents${count ? `, ${count} attached` : ''}`} title={count ? `${count} attached` : 'Attach documents'}
      onClick={() => setOpen(true)}><Paperclip size={16} /></button>
    {open ? <Modal onClose={() => setOpen(false)} title="Attachments" maxWidthClass="max-w-xl">
      <EntryAttachments {...target} draftKey={draftKey} onSaved={() => setOpen(false)} />
    </Modal> : null}
  </>;
}
