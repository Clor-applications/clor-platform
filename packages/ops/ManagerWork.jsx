import React, { useState } from 'react';
import useRequest from '@ui/components/ui/useRequest';
import { CustomerHistory } from './CustomerHistory';
import { WhatsAppDesk } from './Communications';
import { opsEnquiries } from './api';
import { Err, errorWords, Loading, when } from './kit';
import { SupportDraft } from './SupportDraft';
import { DemoAgenda, DemoBooking } from './ManagerMeetings';
import { MarketingStudio } from './MarketingStudio';
import { Campaign, Results, WeeklyCampaign } from './ManagerMarketing';

const quiet = 'ws-btn ws-btn--quiet ws-btn--small';
const names = { whatsapp: 'WhatsApp messages', enquiries: 'Customer enquiries', book: 'Schedule a demo', agenda: 'Demo schedule',
  studio: 'Digital marketing team', weekly: 'Weekly campaign', results: 'Marketing results', campaign: 'Campaign draft' };

function EnquiryList({ plan, change, inbox, go, disabled }) {
  const [page, setPage] = useState(0);
  const [active, setActive] = useState('');
  const [history, setHistory] = useState('');
  const booking = plan.work === 'book';
  const kind = booking ? 'sales' : plan.kind;
  const { data, error, reload, refreshing } = useRequest(() => opsEnquiries(kind, page), [kind, page]);
  if (error) return <Err onRetry={reload}>{errorWords(error, 'load enquiries')}</Err>;
  if (!data || data.page !== page || data.kind !== kind) return <Loading />;
  const blocked = disabled || refreshing || !!active;
  return <>
    {!booking && <div className="flex flex-wrap gap-2">
      <button type="button" disabled={blocked} className={quiet} onClick={() => change({ work: 'whatsapp' })}>WhatsApp inbox</button>
      {['support', 'sales'].map(key => <button type="button" key={key} disabled={blocked} className={quiet}
        aria-pressed={kind === key} onClick={() => change({ work: 'enquiries', kind: key })}>
        {key === 'support' ? 'Support queries' : 'Sales enquiries'}</button>)}
    </div>}
    <p>{booking ? 'Select a due sales enquiry. You’ll review the host and time before booking.' :
      'Showing due work assigned to you or unassigned. Review the conversation before replying.'}</p>
    {!data.items.length && <p className="ws-item-sub">No {kind} enquiries due on this page.</p>}
    <ul className="ws-list">{data.items.map(row => {
      const open = () => go(kind === 'sales' ? 'demos' : 'tickets', {}, row.id);
      return <li key={row.id} className="grid gap-2 py-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div><button type="button" className="ws-name-link" disabled={disabled} onClick={open}>{row.title}</button>
            <p className="ws-item-sub">{[row.priority, row.products, row.mine ? 'Mine' : 'Unassigned',
              when(row.followUpAt || row.receivedAt) + ' IST'].filter(Boolean).join(' · ')}</p></div>
          <button type="button" className={quiet} disabled={blocked} aria-expanded={history === row.id}
            onClick={() => setHistory(history === row.id ? '' : row.id)}>{history === row.id ? 'Hide history' : 'Customer history'}</button>
          {kind === 'sales' && row.held && <span className="ws-item-sub">Contact on hold</span>}
          {kind === 'sales' && !row.held && <div className="flex flex-wrap gap-2">
            {!booking && !row.reviewed && <button type="button" className={quiet} disabled={blocked || inbox.disabled}
              onClick={() => inbox.preview('sales', { ...row, company: row.title })}>Preview reply</button>}
            <button type="button" className={quiet} disabled={blocked} onClick={() => change({ ...plan, work: 'book', row })}>
              {booking ? 'Select enquiry' : 'Plan demo'}</button>
          </div>}
          {kind === 'support' && !row.canDraft && <button type="button" className={quiet} disabled={blocked} onClick={open}>Review ticket</button>}
        </div>
        {history === row.id && <CustomerHistory key={'history-' + row.updatedAt} row={row} kind={kind} go={go} />}
        {kind === 'support' && row.canDraft && <SupportDraft ticket={row} key={row.updatedAt} continueInTicket={open}
          disabled={disabled || refreshing || (!!active && active !== row.id)} onActive={yes => setActive(yes ? row.id : '')} />}
      </li>;
    })}</ul>
    <div className="flex flex-wrap items-center gap-2">
      {page > 0 && <button type="button" className={quiet} disabled={blocked} onClick={() => setPage(page - 1)}>Previous</button>}
      {data.more && <button type="button" className={quiet} disabled={blocked} onClick={() => setPage(page + 1)}>Next</button>}
      <button type="button" className={quiet} disabled={blocked} onClick={reload}>Refresh enquiries</button>
      <button type="button" className={quiet} disabled={blocked} onClick={() => booking ? go('demos', { view: 'all' }) : inbox.onEnquiries(kind)}>
        {booking ? 'All demo requests' : 'Open follow-up desk'}</button>
    </div>
  </>;
}

export function ManagerWork({ plan, change, inbox, go, disabled, running, setRunning, revision }) {
  const props = { plan, change, inbox, go, disabled };
  return <section className="ai-manager-work" aria-label="Business task">
    <header className="flex flex-wrap items-center justify-between gap-2">
      <h3>{names[plan.work]}</h3>
      <button type="button" className={quiet} disabled={running} onClick={() => change(null)}>Clear task</button>
    </header>
    {plan.work === 'whatsapp' ? <WhatsAppDesk /> :
      plan.work === 'studio' ? <MarketingStudio {...props} revision={revision} setRunning={setRunning} /> :
      plan.work === 'weekly' ? <WeeklyCampaign {...props} /> :
      plan.work === 'campaign' ? <Campaign {...props} /> :
      plan.work === 'results' ? <Results {...props} /> :
      plan.work === 'agenda' ? <DemoAgenda {...props} /> :
      plan.work === 'book' && plan.row ? <DemoBooking {...props} row={plan.row} revision={revision}
        setRunning={setRunning} refresh={inbox.reload} back={() => change({ ...plan, row: undefined })} /> :
      <EnquiryList {...props} />}
  </section>;
}
