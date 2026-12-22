import React, { useRef } from 'react';
import { ScreenshotImage } from '@ui/components/ui/TicketScreenshot';

// Only the reduced preview leaves the device, after the sender checks it.
async function preview(file) {
  if (!['image/png', 'image/jpeg'].includes(file.type) || file.size > 8 * 1024 * 1024) return null;
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d', { alpha: false });
    for (const width of [1920, 1440, 1024]) {
      const scale = Math.min(1, width / Math.max(bitmap.width, bitmap.height));
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const data = canvas.toDataURL('image/jpeg', 0.88);
      if (data.startsWith('data:image/jpeg;base64,') && data.length <= 800 * 1024) return data.split(',')[1];
    }
    return null;
  } finally {
    bitmap.close();
  }
}

export default function ScreenshotPicker({ value, onChange, busy }) {
  const input = useRef(null);
  const choose = async event => {
    const file = event.target.files?.[0];
    if (!file) return;
    event.target.value = '';
    onChange({ loading: true });
    const photo = await preview(file).catch(() => null);
    if (input.current) onChange(photo ? { photo, allow: false } : { failed: true });
  };
  return (
    <div className="grid min-w-0 gap-2">
      <p className="text-sm font-semibold">Screenshot (optional)</p>
      <p className="ui-caption" id="screenshot-help">Crop out names, passwords, sign-in codes and bank details first. Choose one PNG or JPG up to 8 MB.</p>
      <input ref={input} type="file" hidden accept="image/png,image/jpeg" onChange={choose} aria-label="Choose screenshot" />
      {value?.loading && <p role="status">Preparing a preview on this device…</p>}
      {value?.failed && <p role="alert" className="text-sm">No image attached. Choose a smaller PNG or JPG, or send just your message.</p>}
      {value?.photo && <ScreenshotImage photo={value.photo} alt="Preview of the screenshot to share" />}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="ws-btn ws-btn--quiet" aria-describedby="screenshot-help" disabled={busy || value?.loading} onClick={() => input.current.click()}>
          {value?.photo ? 'Replace screenshot' : 'Add screenshot'}
        </button>
        {value?.photo && <button type="button" className="ws-link" disabled={busy} onClick={() => onChange(undefined)}>Remove screenshot</button>}
      </div>
      {value?.photo && <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" checked={value.allow} disabled={busy} onChange={event => onChange({ ...value, allow: event.target.checked })} />
        <span>Share this screenshot with CLOR Support and my account owners and admins.
          <span className="block ui-caption">It stays on this ticket until removed. Emails and Engineering reports leave it out.</span>
        </span>
      </label>}
    </div>
  );
}
