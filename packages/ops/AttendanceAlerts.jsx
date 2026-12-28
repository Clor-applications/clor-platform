import React, { useState } from 'react';
import { ChevronDown } from '@ui/components/ui/lineIcons';
import { SyncTime } from '@ui/components/ui/SyncReceipt';
import { Panel } from '../../apps/admin/src/screens/wsKit';

const checks = {
  'no-punches': ['No punches received when the alert opened', 'A reader can be online while punches are missing. Ask the attendance admin whether a shift was expected on the date shown. Compare the reader log with the attendance register before payroll. Never mark anyone absent from this alert alone.'],
  connector: ['Office connector has not checked in', 'Ask the office admin to check the computer and internet. Keep the connector running and confirm the next upload.'],
  'connector-error': ['Office connector reported a problem', 'Ask the office admin to check the upload queue and latest receipt. Keep the queue intact and avoid importing the file again.'],
  never: ['Reader has never checked in', 'Ask the office admin to confirm setup, power and internet. Verify the first punch in the register.'],
  delayed: ['Reader check-in delayed', 'Ask the office admin to check the network and confirm the next punch arrives.'],
  offline: ['Reader stopped reporting', 'Ask the office admin to check power and internet. Compare the stored punches with the register after reconnection.'],
  clock: ['Reader time may be wrong', 'Ask the attendance admin to compare the reader clock with local time and verify recorded shifts before payroll.'],
  full: ['Reader storage nearly full', 'Ask the attendance admin to verify all punches are saved. Keep the original log intact.'],
  commands: ['Reader changes failed', 'Ask the attendance admin to check which changes failed before retrying.'],
  stuck: ['Reader changes waiting', 'Ask the attendance admin to check the pending changes and confirm the next update. Avoid sending the same change twice.'],
};

export function AttendanceAlerts({ alerts, count, openCustomer }) {
  const [limit, setLimit] = useState(5);
  const items = alerts?.items || [];
  const total = alerts?.total ?? count;
  if (!total && !items.length) return null;
  return (
    <div className="ops-attendance-alerts">
      <Panel title={`Open attendance alerts (${total})`}>
        {!items.length ? <p>Alert details unavailable. Ask the attendance admin to check reader health and the register before payroll.</p> : (
          <>
            <p>Support should check these daily and before payroll. Keep the case open until the attendance admin confirms the records match.</p>
            {total > items.length && <p role="status">Showing the oldest {items.length} of {total}. {openCustomer ? 'Open a customer’s Connections for their alerts.' : 'Ask the attendance admin for the full list.'}</p>}
            <ul className="ws-list">
              {items.slice(0, limit).map(a => {
                const [title, action] = Object.hasOwn(checks, a.kind) ? checks[a.kind] : ['Attendance needs review', 'Ask the attendance admin to check reader health and the register.'];
                return (
                  <li key={a.id}>
                    {openCustomer && <button type="button" className="ws-name-link" onClick={() => openCustomer(a.accountId)}>{a.customer || 'Open customer'}</button>}
                    <div><strong>{a.company || 'Company unconfirmed'}</strong>{a.reader && ` · ${a.reader}`}</div>
                    <div className="ws-item-sub">Opened <SyncTime value={a.openedAt} /></div>
                    <details>
                      <summary>{title}<ChevronDown size={18} aria-hidden="true" /></summary>
                      <p>{action}</p>
                    </details>
                  </li>
                );
              })}
            </ul>
            {items.length > limit && <button type="button" className="ws-btn ws-btn--quiet" onClick={() => setLimit(n => n + 5)}>Show more alerts ({items.length - limit} left)</button>}
          </>
        )}
      </Panel>
    </div>
  );
}
