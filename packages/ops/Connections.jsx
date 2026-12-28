import { AttendanceAlerts } from './AttendanceAlerts';
import React, { useState } from 'react';
import { useConnectionCheck } from '@ui/hooks/useConnectionCheck';
import { PageHead } from '../../apps/admin/src/screens/wsKit';
import { SyncReceipt, SyncTime } from '@ui/components/ui/SyncReceipt';
import { CountLine } from '@ui/components/ui/CountLine';
import { activityLabel } from './connectionActivity';
import { opsBrokenConnections } from './api';
import { Empty, Err, Loading, errorWords } from './kit';

/**
 * Broken connections (server: /ops/connections/broken): every customer's reader, site agent, HR
 * connection, single sign-on or e-invoice link that is not working, longest broken first. Background
 * jobs counted these; nothing listed them, so finding the customer meant opening accounts one by one.
 * A row opens that customer's Connections tab, where Support acts. Read only.
 */
const STATE = { unknown: ['Count unknown', 'warn'], review: ['Check totals', 'warn'], waiting: ['Waiting', 'warn'], error: ['Failing', 'danger'], offline: ['Silent', 'warn'] };

function nextCheck(r) {
  if (r.kind === 'E-invoice') return 'Ask Finance to check the invoice reference with the provider before submitting again.';
  if (r.error === 'Access refused') return 'Ask the company admin to check access in the connected service. Never ask for a password or key.';
  if (r.kind === 'Site agent') return 'Ask the office to keep the connector online. Confirm a fresh queue report with zero waiting. Keep the queue intact.';
  if (r.kind === 'Attendance reader') return r.reader?.batch?.rejected || r.reader?.previousRejection
    ? 'Ask the attendance admin to compare the rejected lines with the reader log before payroll. Keep the log.'
    : 'Ask the office to check power and internet. Compare the next punch with the attendance register.';
  if (r.kind === 'Single sign-on') return 'Ask the sign-in administrator to keep a working session open and check the provider.';
  return 'Ask the company admin to compare one staff record in both systems. Avoid a full import.';
}

async function checkConnections(readers) {
  const data = await opsBrokenConnections(readers ? 'readers-offline' : undefined);
  if (!Array.isArray(data?.items) || (!data.items.length && (data.total || data.truncated))) {
    throw new Error('The list is incomplete. Refresh to check the connections again.');
  }
  return data;
}

export function BrokenConnections({ openCustomer, readers = false, go }) {
  const { data: d, error, refresh } = useConnectionCheck(checkConnections, readers);
  const [kind, setKind] = useState('');
  const kinds = Object.entries(d?.kinds || {}).sort((a, b) => b[1] - a[1]);
  const selected = d?.kinds?.[kind] ? kind : '';
  const rows = (d?.items || []).filter((r) => !selected || r.kind === selected);
  return (
    <div className="ws">
      <div className="ws-inner">
        <PageHead crumbs={['Platform']} title={readers ? 'Offline readers' : 'Broken connections'}
          description={readers ? 'Active readers last seen more than 30 minutes ago, earliest contact first.' : 'Errors, missing or old queue reports, waiting punches, recent rejections and day-long outages. Open the customer to check progress.'}
          actions={<div className="ops-inline-actions">
            {go && !readers && <button className="ws-name-link" onClick={() => go('connections', { view: 'webhooks-failed' })}>Failed app updates</button>}
            {go && <button className="ws-name-link" onClick={() => go('connections', readers ? {} : { view: 'readers-offline' })}>{readers ? 'All broken connections' : 'Offline readers'}</button>}
            <button className="ws-btn ws-btn--quiet" onClick={refresh}>Refresh</button>
          </div>} />
        {!readers && <AttendanceAlerts alerts={d?.attendanceAlerts} openCustomer={openCustomer} />}
        {d?.truncated && <p role="status">Showing the first {d.items.length} connections by last activity. Counts and filters cover this list only.</p>}
        {d?.total > d?.items?.length && <p role="status">Showing the oldest {d.items.length} of {d.total} offline readers.</p>}
        {d?.items?.length ? (
          <CountLine
            label="Broken connection figures"
            items={[
              { key: 'all', label: d.items.length === 1 ? 'connection to review' : 'connections to review', value: d.items.length, onClick: () => setKind(''), active: !selected },
              { key: 'customers', label: d.customers === 1 ? 'customer' : 'customers', value: d.customers },
              ...kinds.map(([k, n]) => ({ key: k, label: k, value: n, onClick: () => setKind((was) => (was === k ? '' : k)), active: selected === k })),
            ]}
          />
        ) : null}
        <Err onRetry={refresh}>{error && errorWords(error, 'load the broken connections')}</Err>
        {!d ? (
          error ? null : <Loading />
        ) : !d.items.length ? (
          <Empty>{readers ? 'No active readers have been silent for more than 30 minutes.' : d.attendanceAlerts?.total ? 'No other connection problems reported.' : 'No errors, overdue queue reports, waiting punches, recent rejections or day-long outages reported.'}</Empty>
        ) : (
          <div className="ws-table-wrap">
            <table className="ws-table ops-stack">
              <caption className="sr-only">Connections to review, by customer</caption>
              <thead>
                <tr>
                  <th>Customer</th>
                  <th>Connection</th>
                  <th>State</th>
                  <th>What to check</th>
                  <th>Activity</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const [word, tone] = STATE[r.state] || [r.state, 'off'];
                  return (
                    <tr key={`${r.kind}:${r.id}`}>
                      <td data-label="Customer">
                        <button type="button" className="ws-name-link" onClick={() => openCustomer(r.accountId)}>{r.customer || 'A customer'}</button>
                      </td>
                      <td data-label="Connection">
                        {r.name}
                        <div className="ws-item-sub">{r.kind}</div>
                      </td>
                      <td data-label="State"><span className={`ws-pill ws-pill--${tone}`}>{word}</span></td>
                      <td data-label="Details" style={{ whiteSpace: 'normal' }}>{r.error || (r.state === 'unknown' ? 'Check the latest queue report' : r.state === 'offline' ? readers ? 'No contact for over 30 minutes' : 'Has not called in for a day or more' : r.state === 'review' ? 'Punches need review' : 'Punches waiting')}
                        <details>
                          <summary>Check {r.name}</summary>
                          <SyncReceipt reader={r.reader} queue={r.queue} />
                          <p>{nextCheck(r)}</p>
                          <p>If several companies report the same problem, give the Console team the time and affected service. Leave customer data out.</p>
                        </details>
                      </td>
                      <td data-label="Activity" style={{ whiteSpace: 'normal' }}>{activityLabel(r.kind)}<div className="ws-item-sub"><SyncTime value={r.since} /></div></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
