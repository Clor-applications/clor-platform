import React, { useState } from 'react';
import useRequest from '@ui/components/ui/useRequest';
import { istDay } from '@ui/utils/dates';
import { opsMarketingReport } from './api';
import { campaignDraft, campaignOptions } from './businessRequest';
import { day, Err, errorWords, Loading } from './kit';

const quiet = 'ws-btn ws-btn--quiet ws-btn--small';
const primary = 'ws-btn ws-btn--primary ws-btn--small';
export function WeeklyCampaign({ plan, change, disabled, inbox }) {
  const focus = inbox.data.team.marketing;
  if (!focus || focus.monday !== plan.monday) return <p role="status">The weekly plan has changed. Clear this task and check the latest campaign.</p>;
  const { product, audience, monday } = focus;
  return <>
    <p>Week of {day(monday)} IST · CLOR {product} for {audience}</p>
    <p className="ws-item-sub">Suggested drafts only. No posts or messages are scheduled.</p>
    <div role="group" aria-label="Weekly drafts" className="flex flex-wrap gap-2">
      {Object.keys(campaignOptions.channel).map(channel => <button type="button" className={quiet}
        key={channel} aria-pressed={channel === plan.channel} disabled={disabled}
        onClick={() => change({ ...plan, channel })}>{channel}</button>)}
    </div>
    <Campaign plan={{ product, audience, city: 'All locations', channel: plan.channel }}
      disabled={disabled} change={change} week={monday} />
  </>;
}

export function Campaign({ plan, change, disabled, week }) {
  const [draft] = useState(() => campaignDraft(plan, week));
  const [copied, setCopied] = useState('');
  async function copy() {
    try { await navigator.clipboard.writeText(draft.text); setCopied('Draft copied. Nothing was published or sent.'); }
    catch { setCopied('Select the draft and copy it manually.'); }
  }
  return <>
    {!week && <>
      <p>Review this {plan.channel} draft for demo requests. Change the audience, product or channel below.</p>
      <div className="ai-work-fields">
        {Object.entries(campaignOptions).map(([field, options]) => <label key={field}>
          {field === 'city' ? 'Location' : field[0].toUpperCase() + field.slice(1)}
          <select className="ui-select" value={plan[field]} disabled={disabled} onChange={e => change({ ...plan, [field]: e.target.value })}>
            {Object.keys(options).map(key => <option key={key}>{key}</option>)}
          </select>
        </label>)}
      </div>
    </>}
    <div className="ai-campaign-copy whitespace-pre-wrap" aria-label="Campaign copy">{draft.text}</div>
    <div className="flex flex-wrap gap-2 items-center">
      <a className="ws-name-link" href={'https://clor.in' + draft.article.path} target="_blank" rel="noopener noreferrer">Check product details</a>
      <span className="ws-item-sub">Use direct messages only for contacts who opted in.</span>
    </div>
    <div className="flex flex-wrap gap-2">
      <button type="button" className={primary} disabled={disabled} onClick={copy}>Review complete · Copy draft</button>
      {week && <button type="button" className={quiet} disabled={disabled}
        onClick={() => change({ ...plan, work: 'campaign' })}>Customise draft</button>}
      <button type="button" className={quiet} disabled={disabled} onClick={() => change({ work: 'results', days: 30 })}>Marketing results</button>
    </div>
    {copied && <p role="status">{copied}</p>}
  </>;
}

export function Results({ plan, change, disabled, go }) {
  const { data, error, reload } = useRequest(() => opsMarketingReport(plan.days), [plan.days]);
  if (error) return <Err onRetry={reload}>{errorWords(error, 'load marketing results')}</Err>;
  if (!data || data.days !== plan.days) return <Loading />;
  const { totals, rows } = data;
  return <>
    <div className="flex flex-wrap gap-2 items-center">
      {[7, 30, 90].map(days => <button type="button" key={days} className={quiet} disabled={disabled}
        aria-pressed={plan.days === days} onClick={() => change({ work: 'results', days })}>{days} days</button>)}
      <span className="ws-item-sub">{day(data.start)} – {day(data.at)} IST</span>
    </div>
    <div className="ai-work-totals">
      <div><strong>{totals.leads}</strong>Enquiries</div>
      <div><strong>{totals.booked}</strong>Upcoming demos</div>
      <div><strong>{totals.linked}</strong>Linked accounts</div>
    </div>
    {!rows.length ? <p>No enquiries were recorded in this period.</p> :
      <div className="ai-source-report"><table aria-label="Enquiries by source and campaign">
        <thead><tr><th>Source and campaign</th><th>Leads</th><th>Upcoming</th><th>Linked</th></tr></thead>
        <tbody>{rows.map(row => <tr key={JSON.stringify([row.source, row.campaign])}>
          <td><strong>{row.source}</strong>{row.campaign && <div className="ws-item-sub">{row.campaign}</div>}</td>
          <td>{row.leads}</td><td>{row.booked}</td><td>{row.linked}</td>
        </tr>)}</tbody>
      </table></div>}
    <p className="ws-item-sub">{data.more && 'Top 10 groups shown. '}First-visit sources for enquiries created in this period. Linked accounts may still be on trial.</p>
    <div className="flex flex-wrap gap-2">
      <button type="button" className={primary} disabled={disabled} onClick={() => change({ work: 'enquiries', kind: 'sales' })}>Review sales enquiries</button>
      <button type="button" className={quiet} disabled={disabled} onClick={() => go('demos', { dateBy: 'received', from: istDay(data.start), to: istDay(data.at) })}>View requests</button>
    </div>
  </>;
}
