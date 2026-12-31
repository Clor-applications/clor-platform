import React from 'react';
import useRequest from '@ui/components/ui/useRequest';
import { opsCustomerHistory } from './api';
import { day, Err, errorWords, Loading, when } from './kit';

export function CustomerHistory({ row, kind, go }) {
  const { id, updatedAt } = row;
  const { data, error, reload } = useRequest(() => opsCustomerHistory({ id, kind, updatedAt }), [id, kind, updatedAt]);
  if (error?.status === 409) return <Err>Refresh enquiries and choose a current record.</Err>;
  if (error) return <Err onRetry={reload}>{errorWords(error, 'load customer history')}</Err>;
  if (!data) return <Loading />;
  return <section className="ai-customer-history grid gap-2" aria-label={'History for ' + row.title}>
    <strong>{kind === 'sales' ? 'Enquiry' : 'Ticket'} opened {when(data.opened)} IST</strong>
    {data.held && <p>Check contact preferences before proceeding. Outreach is on hold.</p>}
    {data.next && <p>Suggested question · {data.next}</p>}
    {data.events.length > 0 && <ol aria-label="Latest activity">
      {data.events.map(({ at, label }, i) => <li key={i} className="flex flex-wrap gap-x-3 justify-between py-1">
        <span>{label}</span><time className="ws-item-sub" dateTime={at}>{when(at)} IST</time>
      </li>)}
    </ol>}
    {data.related.length > 0 && <>
      <strong>Other tickets for this company</strong>
      {data.related.map(ticket => <div key={ticket.id} className="flex flex-wrap items-center gap-2">
        <button type="button" className="ws-name-link" onClick={() => go('tickets', {}, ticket.id)}>T-{ticket.number}</button>
        <span className="ws-item-sub">{[ticket.product, ticket.status.toLowerCase(), day(ticket.createdAt)].filter(Boolean).join(' · ')}</span>
      </div>)}
    </>}
  </section>;
}
