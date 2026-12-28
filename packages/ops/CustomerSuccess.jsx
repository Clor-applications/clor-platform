import React, { useState } from 'react';
import useRequest from '@ui/components/ui/useRequest';
import { Panel } from '../../apps/admin/src/screens/wsKit';
import { opsAccounts } from './api';
import { Err, Loading, errorWords } from './kit';

const views = { all: 'At risk and watch', stalled: 'Stalled trials', quiet: 'Inactive customers' };
const quiet = 'ws-btn ws-btn--quiet ws-btn--small';
const importHelp = {
  'Rejected rows': 'Review the rejected row numbers and fix the first reported field. Check which rows were committed before retrying only missing records.',
  'Missing masters': 'Compare customer, supplier and ledger names with the source. Resolve missing references before importing transactions.',
  'Opening mismatch': 'Compare the cut-off date, debit and credit signs, and outstanding bills with the source trial balance before posting further entries.',
  'Duplicate records': 'Pause the retry. Match document numbers and dates against existing entries and retain the original import report.',
};

function followUp(account, view) {
  const reasons = (account.health?.reasons || []).filter(r => r.level !== 'good');
  const urgent = reasons.find(r => r.key === 'support' && r.level === 'risk');
  const issue = urgent || reasons.find(r => r.level === 'risk') || reasons[0];
  if (issue && issue.key !== 'usage') {
    return { reason: issue.text, action: issue.action, tab: issue.key === 'payment' ? 'money' : 'requests' };
  }
  if (view === 'stalled' || account.plan === 'trialing') {
    if (!account.companies) return { reason: 'Company setup pending', action: 'Walk the owner through adding the first company.', tab: 'overview' };
    if (!account.lastActiveAt || view === 'stalled') return { reason: 'Trial setup needs attention', action: 'Check the owner’s access and offer a guided first sign-in.', tab: 'users' };
    return { reason: issue?.text || 'Trial in progress', action: 'Ask which setup step is blocking the first real transaction.', tab: 'overview' };
  }
  return { reason: issue?.text || 'Low activity', action: 'Review the last sign-in and ask what stopped the team from returning.', tab: 'activity' };
}

function Portfolio({ view, go }) {
  const [page, setPage] = useState(0);
  const { data, error, loading, refreshing, reload } = useRequest(
    () => opsAccounts({ queue: 'customerSuccess', status: view, page, sort: 'health', limit: 8 }), [view, page]);
  if (error) return <Err onRetry={reload}>{errorWords(error, 'load customer health')}</Err>;
  if (loading || refreshing || !data) return <Loading />;
  const rows = data.accounts.filter(a => !a.suspended && !a.trialDeclined && (view !== 'all' || ['watch', 'risk'].includes(a.health?.level)));
  const more = (page + 1) * data.pageSize < data.total;
  return <div className="grid gap-3">
    {!rows.length && <p className="ws-item-sub">No customers need follow-up on this page.</p>}
    {rows.map(a => {
      const next = followUp(a, view);
      return <div className="grid gap-1 border-b pb-3" key={a.id}>
        <div className="flex flex-wrap items-center gap-2">
          <strong>{a.title || a.name}</strong>
          <span className="ws-pill">{next.reason}</span>
        </div>
        <p className="ws-card-blurb">{next.action}</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={quiet} onClick={() => go('customers', {}, a.id, next.tab)}>Review account</button>
          <button type="button" className={quiet} onClick={() => go('customers', {}, a.id, 'notes')}>Record follow-up</button>
        </div>
      </div>;
    })}
    <div className="flex flex-wrap gap-2">
      {page > 0 && <button type="button" className={quiet} onClick={() => setPage(page - 1)}>Previous</button>}
      {more && <button type="button" className={quiet} onClick={() => setPage(page + 1)}>Next</button>}
      <button type="button" className={quiet} onClick={reload}>Refresh accounts</button>
    </div>
  </div>;
}

export function CustomerSuccess({ go }) {
  const [view, setView] = useState('all');
  const [topic, setTopic] = useState('');
  return <>
    <Panel title="Customer success">
      <div className="grid gap-3">
        <p className="ws-card-blurb">Priorities use sign-ins, payment status and open support tickets. Check the current owner, any promised call and contact preferences before reaching out.</p>
        <div className="flex flex-wrap gap-2">
          {Object.entries(views).map(([key, name]) => <button key={key} type="button" className={view === key ? 'ws-btn ws-btn--primary ws-btn--small' : quiet}
            aria-pressed={view === key} onClick={() => setView(key)}>{name}</button>)}
        </div>
        <Portfolio key={view} view={view} go={go} />
      </div>
    </Panel>
    <Panel title="Onboarding · import help">
      <label className="grid gap-2">What did the customer report?
        <select className="ui-input" value={topic} onChange={e => setTopic(e.target.value)}>
          <option value="">Choose an issue</option>
          {Object.keys(importHelp).map(key => <option key={key}>{key}</option>)}
        </select>
      </label>
      {topic && <p role="status" className="ws-card-blurb mt-3">{importHelp[topic]}</p>}
    </Panel>
  </>;
}
