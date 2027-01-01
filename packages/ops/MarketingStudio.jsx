import React, { useState } from 'react';
import useRequest from '@ui/components/ui/useRequest';
import { opsMarketingCalendar, opsReviewMarketing } from './api';
import { day, Err, errorWords, Loading } from './kit';
import { MarketingResearch } from './MarketingResearch';
import { marketingExport } from './marketingExport';
import { MarketingGraphic } from './MarketingGraphic';

const quiet = 'ws-btn ws-btn--quiet ws-btn--small';
const primary = 'ws-btn ws-btn--primary ws-btn--small';
const states = { draft: 'Draft', approved: 'Approved', shared: 'Shared manually' };

function strategy(week, weeks) {
  const previous = weeks.find(w => w.monday < week.monday && w.product === week.product);
  const best = previous?.items.filter(i => i.leads && i.source !== 'google')
    .sort((a, b) => b.linked - a.linked || b.booked - a.booked || b.leads - a.leads)[0];
  const fallback = week.items.find(i => i.source === 'linkedin') || week.items[0];
  const focus = week.items.find(i => i.source === best?.source) || fallback;
  const reason = best ? 'On the week of ' + day(previous.monday) + ', this channel brought in ' +
    best.leads + ' enquiries, with ' + best.booked + ' upcoming demos and ' + best.linked + ' linked accounts.' :
    'Start with a small organic test. Compare tagged enquiries after seven days.';
  return { focus, reason };
}

function readout(week) {
  const leads = week.items.reduce((total, item) => total + item.leads, 0);
  const [best] = [...week.items].sort((a, b) => b.leads - a.leads);
  if (!leads) return 'No tagged enquiries yet. Check the demo link before distribution.';
  const tied = week.items.filter(i => i.leads === best.leads);
  const focus = tied.length > 1 ? 'Several sources are tied.' : best.format + ' brought in ' + best.leads + ' of ' + leads + ' enquiries.';
  return focus + ' ' + (week.items.some(i => i.booked || i.linked)
    ? 'Review the demo and account outcomes before repeating the campaign.'
    : 'Check the sales queue for follow-ups. No upcoming demos or linked accounts are recorded.');
}

function MarketingItem({ week, item, disabled, revision, onSave, setRunning, refresh, editing, setEditing }) {
  const [message, setMessage] = useState('');
  const [problem, setProblem] = useState('');
  const [body, setBody] = useState('');
  const link = item.text.split('\n').at(-1);
  const ready = item.state !== 'draft';
  const file = ready && marketingExport(item, week.tag);
  const opening = week.opening?.text;
  const canTest = !ready && !editing && opening && week.hook && item.copy.includes(week.hook);
  function edit(text) {
    setMessage('');
    setProblem('');
    setBody(text.slice(0, -link.length).trim());
    setEditing(true);
  }
  async function record(state, copy) {
    if (disabled) return;
    setMessage('');
    setProblem('');
    setRunning(true);
    try {
      const saved = await opsReviewMarketing({ monday: week.monday, source: item.source, version: item.version,
        revision: item.revision, switchRevision: revision, state, ...(copy ? { copy } : {}) });
      onSave(saved);
      setEditing(false);
      setMessage('Saved · ' + states[state] + '. Nothing was sent.');
    } catch (e) {
      setProblem(errorWords(e, 'save this marketing item'));
    } finally { setRunning(false); }
  }
  async function copyText() {
    try { await navigator.clipboard.writeText(item.copy); setMessage('Copied. Nothing was sent.'); }
    catch { setMessage('Select the text and copy it manually.'); }
  }
  return <div className="ai-studio-detail" aria-label="Selected draft" role="group">
    <div>
      <span className="ws-item-sub">{item.role} · {day(item.date)} IST</span>
      <h4 className="font-semibold">{item.format} · {states[item.state]}</h4>
    </div>
    {item.graphic && <MarketingGraphic graphic={item.graphic} filename={week.tag} ready={ready && !disabled} />}
    {editing ? <>
      <label className="grid gap-2">Edit {item.graphic ? 'caption' : 'copy'}
        <textarea className="ui-input" rows={10} disabled={disabled} value={body} maxLength={3998 - link.length}
          onChange={e => setBody(e.target.value)} />
      </label>
      <span className="ws-item-sub">Use public information only. The tracking link is added automatically.</span>
      <div className="ai-campaign-copy">{link}</div>
    </> : <div className="ai-campaign-copy whitespace-pre-wrap" aria-label="Marketing copy">{item.copy}</div>}
    {canTest && <div className="ai-campaign-copy grid gap-2">
      <strong>Alternative opening · {week.opening.source === 'server-model' ? 'Private server' : 'Local model'}</strong>
      <p>{opening}</p>
      <button type="button" disabled={disabled} className={quiet}
        onClick={() => edit(item.copy.replace(week.hook, opening))}>Try this opening in editor</button>
    </div>}
    <p>{item.review} <a className="ws-name-link" href={week.sourcePage} target="_blank" rel="noopener noreferrer">Check product details</a></p>
    <div className="flex flex-wrap gap-2">
      {editing ? <>
        <button className={primary} type="button" disabled={disabled || !body.trim()} onClick={() => record('draft', body.trim() + '\n\n' + link)}>Save copy</button>
        <button className={quiet} type="button" disabled={disabled} onClick={() => { setEditing(false); setProblem(''); }}>Cancel edit</button>
      </> : ready ? <>
        <button className={primary} type="button" disabled={disabled} onClick={copyText}>Copy approved text</button>
        {file && !disabled && <a className={quiet} download={file.name}
          href={'data:' + file.mime + ';charset=utf-8,' + encodeURIComponent(file.contents)}>
          Download {file.name.endsWith('.html') ? 'web preview' : file.name.endsWith('.eml') ? 'email draft' : 'text'}
        </a>}
        {item.state === 'approved' && <button className={quiet} type="button" disabled={disabled}
          onClick={() => record('shared')}>I shared this manually</button>}
        <button className={quiet} type="button" disabled={disabled} onClick={() => record('draft')}>Return to draft</button>
      </> : <>
        <button className={quiet} type="button" disabled={disabled} onClick={() => edit(item.copy)}>{item.graphic ? 'Edit caption' : 'Edit copy'}</button>
        <button className={primary} type="button" disabled={disabled} onClick={() => record('approved')}>Approve for manual use</button>
      </>}
    </div>
    {problem && <Err onRetry={refresh}>{problem}</Err>}
    {message && <p role="status">{message}</p>}
    <p className="ws-item-sub">{item.leads} enquiries · {item.booked} upcoming demos · {item.linked} linked accounts</p>
  </div>;
}

export function MarketingStudio({ disabled, revision, setRunning, change }) {
  const { data, setData, error, reload, refreshing } = useRequest(opsMarketingCalendar, []);
  const [monday, setMonday] = useState('');
  const [source, setSource] = useState('');
  const [editing, setEditing] = useState(false);
  if (error) return <Err onRetry={reload}>{errorWords(error, 'load the marketing calendar')}</Err>;
  if (!data) return <Loading />;
  const week = data.weeks.find(w => w.monday === monday) || data.weeks.find(w => w.monday === data.current);
  const { focus, reason } = strategy(week, data.weeks);
  const item = week.items.find(i => i.source === source) || focus;
  const reviewed = week.items.filter(i => i.state !== 'draft').length;
  const shared = week.items.filter(i => i.state === 'shared').length;
  const blocked = disabled || editing || refreshing;
  function save(saved) {
    setData(current => ({ ...current, weeks: current.weeks.map(w => w.monday !== week.monday ? w :
      { ...w, items: w.items.map(i => i.source !== saved.source ? i : { ...i, ...saved }) }) }));
  }
  return <>
    <div className="ai-work-fields">
      <label>Campaign week (IST)
        <select className="ui-select" disabled={blocked} value={week.monday}
          onChange={e => { setMonday(e.target.value); setSource(''); }}>
          {data.weeks.map(w => <option key={w.monday} value={w.monday}>
            {day(w.monday)} · {w.product}{w.monday === data.current ? ' · This week' : ''}
          </option>)}
        </select>
      </label>
      <div className="self-end">{reviewed} of {week.items.length} reviewed · {shared} shared manually</div>
    </div>
    <div>
      <strong>CLOR {week.product} · {week.title}</strong>
      <p>{week.objective}</p>
      <p><strong>Suggested first review · {focus.format}</strong> {reason}</p>
      <p className="ws-item-sub">Suggested dates only. Approval saves your decision. No posting, messaging or ad spend.</p>
    </div>
    <MarketingResearch week={week} />
    <div className="ai-studio">
      <div role="group" aria-label="Content calendar" className="ai-studio-list">
        {week.items.map(i => <button key={i.source} type="button" onClick={() => setSource(i.source)}
          disabled={blocked} aria-pressed={item.source === i.source}>
          <strong>{i.format}</strong>
          <span>{day(i.date)} · {states[i.state]}</span>
        </button>)}
      </div>
      <MarketingItem key={week.monday + item.source} week={week} item={item} revision={revision} disabled={disabled || refreshing}
        setRunning={setRunning} onSave={save} refresh={() => { setEditing(false); reload(); }} editing={editing} setEditing={setEditing} />
    </div>
    <div className="grid gap-2">
      <strong>Campaign analyst</strong>
      <p>{readout(week)}</p>
      <p className="ws-item-sub">First visits from tagged links. Linked accounts can include trials. Results cover the displayed calendar window.</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={quiet} disabled={blocked} onClick={reload}>Refresh results</button>
        <button type="button" className={quiet} disabled={blocked} onClick={() => change({ work: 'results', days: 30 })}>All marketing results</button>
        <button type="button" className={quiet} disabled={blocked} onClick={() => change({ work: 'enquiries', kind: 'sales' })}>Review sales enquiries</button>
      </div>
    </div>
  </>;
}
