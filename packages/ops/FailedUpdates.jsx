import React from 'react';
import { useConnectionCheck } from '@ui/hooks/useConnectionCheck';
import { SyncTime } from '@ui/components/ui/SyncReceipt';
import { PageHead } from '../../apps/admin/src/screens/wsKit';
import { opsBrokenConnections } from './api';
import { Empty, Err, Loading, errorWords } from './kit';

const count = n => Number.isSafeInteger(n) && n >= 0;
async function checkUpdates() {
  const data = await opsBrokenConnections('webhooks-failed');
  // Older services return the general connections list for an unknown view.
  const { items, total, unavailable, truncated } = data || {};
  if (data?.view !== 'webhooks-failed' || !Array.isArray(items) || !count(total) || !count(unavailable)
    || typeof truncated !== 'boolean' || items.some(r => !r?.accountId || !count(r.failed) || !r.failed)) {
    throw new Error('Could not confirm the failed updates. Refresh to check again.');
  }
  const shown = items.reduce((n, r) => n + r.failed, 0) + unavailable;
  if (truncated ? shown >= total : shown !== total) throw new Error('The count changed. Refresh to check again.');
  return data;
}

export function FailedUpdates({ openCustomer, go }) {
  const { data, error, refresh, loading } = useConnectionCheck(checkUpdates);
  return <div className="ws"><div className="ws-inner">
    <PageHead crumbs={['Platform']} title="Failed app updates"
      actions={<div className="ops-inline-actions">
        <button className="ws-name-link" onClick={() => go('connections')}>All broken connections</button>
        <button className="ws-btn ws-btn--quiet" onClick={refresh}>Refresh</button>
      </div>} />
    <p>Support checks daily and when a client reports a missing update. A webhook tells another app about a change, such as approved leave.</p>
    <Err onRetry={refresh}>{error && errorWords(error, 'check failed app updates')}</Err>
    {loading && <Loading label="Checking failed updates…" />}
    {data && <section aria-labelledby="update-window" className="ops-section">
      <h2 className="ops-h2" id="update-window">{data.total} failed · Created in the last 24 hours</h2>
      <p>This excludes updates waiting for another attempt. Checked <SyncTime value={data.at} />.</p>
      {!!data.unavailable && <p role="status">Updates for unavailable accounts · {data.unavailable}. Ask Engineering to check these privately.</p>}
      {data.truncated && <p role="status">Showing the first {data.items.length} {data.items.length === 1 ? 'customer' : 'customers'} available, oldest updates first. Ask Engineering for the remaining cases.</p>}
      {!data.total && <Empty>No failed updates in this period. Check the original change with the client before closing the ticket.</Empty>}
      {!!data.items.length && <div className="ws-table-wrap">
        <table className="ws-table ops-stack ops-queue-table">
          <caption className="sr-only">Failed app updates by customer, oldest first</caption>
          <thead><tr><th>Customer</th><th>Failed</th><th>Oldest update</th></tr></thead>
          <tbody>{data.items.map(r => <tr key={r.accountId}>
            <td data-label="Customer" style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}>
              <button type="button" className="ws-name-link" onClick={() => openCustomer(r.accountId)}>{r.customer || 'Open customer'}</button>
            </td>
            <td data-label="Failed" className="tabular-nums">{r.failed}</td>
            <td data-label="Oldest update" style={{ whiteSpace: 'normal' }}><SyncTime value={r.oldestAt} /></td>
          </tr>)}</tbody>
        </table>
      </div>}
      {!!data.total && <p>Open a customer for the seven-day count. The other app may have made the change without replying. Ask its admin to check before anyone resends it. Keep the ticket open until it appears exactly once. If several companies are affected, alert the engineer on duty.</p>}
    </section>}
  </div></div>;
}
