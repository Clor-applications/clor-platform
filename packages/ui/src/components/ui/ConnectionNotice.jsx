import React from 'react';
import { useConnectionStatus } from './useRequest';
import './connection-notice.css';

// Keep the editor mounted. Reconnecting never submits or replays a write.
export default function ConnectionNotice() {
  const status = useConnectionStatus(true);
  return (
    <div role="status" aria-live="polite" aria-atomic="true" className="ui-connection-notice" data-online={status !== 'offline'}>
      {status === 'offline' && 'You’re offline. Reconnect before saving.'}
      {status === 'reconnected' && 'Back online. Check any unsaved changes.'}
    </div>
  );
}
