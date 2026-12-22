import React, { useState } from 'react';
import Modal from './Modal';
import { confirmDialog } from './notify';

export function ScreenshotImage({ photo, alt }) {
  const [large, setLarge] = useState(false);
  const src = 'data:image/jpeg;base64,' + photo;
  return (
    <>
      <button type="button" className="grid min-w-0 gap-1 text-left" onClick={() => setLarge(true)} aria-haspopup="dialog">
        <img src={src} alt={alt} className="max-h-64 w-full rounded-lg border object-contain" />
        <span className="ws-link">Enlarge screenshot</span>
      </button>
      {large && <Modal title="Screenshot" maxWidthClass="max-w-7xl" onClose={() => setLarge(false)}>
        <img src={src} alt={alt} className="mx-auto max-w-full" />
      </Modal>}
    </>
  );
}

// Mounted with the ticket ID as its key. Never keep an image across tickets.
export function TicketScreenshot({ load, remove, busy }) {
  const [photo, setPhoto] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  async function toggle() {
    if (photo) return setPhoto('');
    setError('');
    setPending(true);
    try {
      const image = await load();
      if (!image?.photo) throw new Error();
      setPhoto(image.photo);
    } catch (e) {
      setError(e.status === 404 ? 'This screenshot is no longer available. Refresh the ticket.' :
        'The screenshot could not be opened. Try again or ask the sender to describe the issue.');
    } finally {
      setPending(false);
    }
  }
  async function discard() {
    if (await confirmDialog({
      title: 'Remove this screenshot?',
      message: 'This permanently removes the image from this ticket for everyone. People may already have seen it. The conversation stays here.',
      confirmLabel: 'Remove for everyone', cancelLabel: 'Keep screenshot',
    })) {
      setPhoto('');
      setError('');
      remove();
    }
  }
  return (
    <section className="my-3 grid min-w-0 gap-2" aria-label="Ticket screenshot">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="ws-btn ws-btn--quiet" disabled={pending || busy} aria-expanded={Boolean(photo)} onClick={toggle}>
          {pending ? 'Opening screenshot…' : photo ? 'Hide screenshot' : 'View screenshot'}
        </button>
        {remove && <button type="button" disabled={pending || busy} className="ws-link" onClick={discard}>Remove screenshot</button>}
      </div>
      <p className="ui-caption">{remove
        ? 'Shared with CLOR Support and your account owners and admins. You can remove it at any time.'
        : 'Opening this customer image is recorded. Keep it in Support and leave it out of emails and Engineering reports.'}</p>
      {error && <p role="alert" className="text-sm">{error}</p>}
      {photo && <ScreenshotImage photo={photo} alt="Screenshot shared with this support request" />}
    </section>
  );
}
