import React, { useEffect, useState } from 'react';
import { PageHead, ago } from '../../apps/admin/src/screens/wsKit';
import { CountLine } from '@ui/components/ui/CountLine';
import { opsBrokenConnections } from './api';
import { Empty, Err, Loading, errorWords } from './kit';

/**
 * Broken connections (server: /ops/connections/broken): every customer's reader, site agent, HR
 * connection, single sign-on or e-invoice link that is not working, longest broken first. Background
 * jobs counted these; nothing listed them, so finding the customer meant opening accounts one by one.
 * A row opens that customer's Connections tab, where Support acts. Read only.
 */
const STATE = { error: ['Failing', 'danger'], offline: ['Silent', 'warn'] };

export function BrokenConnections({ openCustomer, readers = false, go }) {
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [kind, setKind] = useState('');
  const [tick, setTick] = useState(0);
  const refresh = () => { setError(''); setD(null); setKind(''); setTick(n => n + 1); };
  useEffect(() => {
    let live = true;
    opsBrokenConnections(readers ? 'readers-offline' : undefined)
      .then((r) => live && (setD(r), setError('')))
      .catch((e) => live && setError(errorWords(e, 'load the broken connections')));
    return () => {
      live = false;
    };
  }, [tick, readers]);

  const kinds = Object.entries(d?.kinds || {}).sort((a, b) => b[1] - a[1]);
  const rows = (d?.items || []).filter((r) => !kind || r.kind === kind);
  return (
    <div className="ws">
      <div className="ws-inner">
        <PageHead crumbs={['Platform']} title={readers ? 'Offline readers' : 'Broken connections'}
          description={readers ? 'Active readers last seen more than 30 minutes ago, oldest first.' : 'Connection errors and outages lasting more than a day, oldest first.'}
          actions={<div className="ops-inline-actions">
            {go && <button className="ws-name-link" onClick={() => go('connections', readers ? {} : { view: 'readers-offline' })}>{readers ? 'All broken connections' : 'Offline readers'}</button>}
            <button className="ws-btn ws-btn--quiet" onClick={refresh}>Refresh</button>
          </div>} />
        {d?.total > d?.items?.length && <p role="status">Showing the oldest {d.items.length} of {d.total} offline readers.</p>}
        {d?.items?.length ? (
          <CountLine
            label="Broken connection figures"
            items={[
              { key: 'all', label: d.items.length === 1 ? 'connection not working' : 'connections not working', value: d.items.length, onClick: () => setKind(''), active: !kind },
              { key: 'customers', label: d.customers === 1 ? 'customer' : 'customers', value: d.customers },
              ...kinds.map(([k, n]) => ({ key: k, label: k, value: n, onClick: () => setKind((was) => (was === k ? '' : k)), active: kind === k })),
            ]}
          />
        ) : null}
        <Err onRetry={refresh}>{error}</Err>
        {!d ? (
          error ? null : <Loading />
        ) : !d.items.length ? (
          <Empty>{readers ? 'No active readers have been silent for more than 30 minutes.' : 'No connection errors or day-long outages reported.'}</Empty>
        ) : (
          <div className="ws-table-wrap">
            <table className="ws-table ops-stack">
              <caption className="sr-only">Connections that are not working, by customer</caption>
              <thead>
                <tr>
                  <th>Customer</th>
                  <th>Connection</th>
                  <th>State</th>
                  <th>What it said</th>
                  <th>Last worked</th>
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
                      <td data-label="Details" style={{ whiteSpace: 'normal' }}>{r.error || (r.state === 'offline' ? readers ? 'No contact for over 30 minutes' : 'Has not called in for a day or more' : '')}</td>
                      <td data-label="Last worked">{r.since ? ago(r.since) : 'Never'}</td>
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
