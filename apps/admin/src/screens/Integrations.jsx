import React, { useEffect, useState } from 'react';
import { ArrowRight, ChevronDown } from '@ui/components/ui/lineIcons';
import { SyncReceipt } from '@ui/components/ui/SyncReceipt';
import { emoji } from '@ui/components/ui/emoji';
import { errorWords } from '@ui/utils/errorWords';

import { hasApp, orgId } from '@platform/context';
import { apiFetch } from '@platform/http';
import { Loading, LoadError, PageHead, ago } from './wsKit';
import './workspace.css';
import './ws-security.css';

const PAGE_ICON = emoji('puzzle-piece');
const WHERE = { people: 'People', attendance: 'Attendance', admin: 'Admin center' };
const STATUS = {
  attention: { label: 'Needs attention', tone: 'danger' },
  off: { label: 'Not in use', tone: 'off' },
  import: { label: 'File import', tone: 'off' },
};

// The API returns configured connections. This list adds the options that can still be set up.
const AVAILABLE = [
  { key: 'readers', label: 'Attendance readers', about: 'Fingerprint and face readers that send punches to CLOR.', time: true, screen: 'readers' },
  { key: 'connectors', label: 'On-site connector', about: 'Connects attendance readers and Tally on your office computer to CLOR.', time: true, screen: 'integrations' },
  { key: 'webhooks', label: 'Webhooks', about: 'Notify other systems about events such as a punch or approved leave.', time: true, screen: 'integrations' },
  { key: 'sso', label: 'Single sign-on', about: 'Lets people sign in with their company account.', app: 'admin', screen: 'sso' },
  { key: 'scim', label: 'Directory sync', about: 'Adds and removes CLOR users when they change in your company directory.', app: 'admin', screen: 'sso' },
  { key: 'apiKeys', label: 'API keys', about: 'Give other systems access to CLOR data.', app: 'admin', screen: 'credentials' },
];

function State({ status }) {
  if (status === 'ok') return <span>No issues reported</span>;
  const { label, tone } = STATUS[status] || { label: 'Status unknown', tone: 'off' };
  return <span className="ws-state" data-tone={tone}>{label}</span>;
}

function nextCheck(kind, part) {
  if (part.note === 'Access refused') return 'Ask your administrator to check access in the connected service. Keep passwords and keys private.';
  if (kind === 'readers') {
    if (part.reader?.batch?.rejected || part.reader?.previousRejection) return 'Compare the rejected lines with the reader log. Check the clock and date format before correcting missing punches. Keep the original log.';
    if (part.status === 'attention') return 'Check power and internet at the reader. Keep it on and refresh after the next scheduled read. Contact support if the time does not advance.';
    if (part.reader?.batch) return 'Check the attendance register before payroll. A saved punch may still need a person or a shift assigned.';
  }
  if (kind === 'connectors') return 'Keep the office computer online and the connector running. Check that the reported time advances and the waiting count falls to zero. Never clear the queue.';
  if (kind === 'webhooks') return 'CLOR sends updates to your other app. Check its delivery history before retrying. A second delivery could repeat an action.';
  if (kind === 'scim') return 'Your directory sends staff changes to CLOR. Compare the affected person in both lists before making another change.';
  if (kind === 'sso' && part.status === 'attention') return 'Ask your sign-in administrator to check the provider. Keep a working administrator session open.';
  return null;
}

function ConnectionDetails({ label, kind, parts }) {
  const attention = parts.filter((part) => part.status === 'attention').length;
  const title = attention
    ? `Connection details · ${attention} ${attention === 1 ? 'needs' : 'need'} attention`
    : 'Connection details';
  return (
    <details className="ws-integration-parts">
      <summary aria-label={`${title}, ${label}`}>
        <ChevronDown size={14} aria-hidden="true" />
        <span>{title}</span>
      </summary>
      <ul role="list">
        {parts.map((part, index) => (
          <li key={`${part.name}-${index}`}>
            <div className="ws-integration-part-head">
              <strong>{part.name}</strong>
              <State status={part.status} />
            </div>
            {part.note ? <p className="ws-cell-sub">{part.note}</p> : null}
            <SyncReceipt reader={part.reader} queue={part.queue} delivery={part.delivery} />
            {nextCheck(kind, part) && <p className="ws-cell-sub">{nextCheck(kind, part)}</p>}
            {part.lastSeenAt ? <p className="ws-cell-sub">Last activity <time dateTime={part.lastSeenAt}>{ago(part.lastSeenAt)}</time></p> : null}
          </li>
        ))}
      </ul>
    </details>
  );
}

function IntegrationTable({ title, rows, configured = false, openApp, openScreen }) {
  const action = configured ? 'Manage' : 'Set up';
  const infoLabel = configured ? 'Details' : 'Set up in';
  return (
    <div className="ws-table-wrap">
      <table className="ws-table ws-integration-directory" role="table">
        <caption className="sr-only">{title}</caption>
        <thead role="rowgroup">
          <tr role="row">
            <th scope="col" role="columnheader" data-int-column="name">Integration</th>
            {configured ? <th scope="col" role="columnheader" data-int-column="status">Status</th> : null}
            <th scope="col" role="columnheader" data-int-column="info">{infoLabel}</th>
            <th scope="col" role="columnheader" data-int-column="action"><span className="sr-only">Action</span></th>
          </tr>
        </thead>
        <tbody role="rowgroup">
          {rows.map(({ key, label, about, status, parts, summary, lastActivityAt, manage, manageNote }) => {
            const where = manage ? WHERE[manage.app] || manage.app : null;
            const go = manage?.app === 'admin'
              ? openScreen && (() => openScreen(manage.screen))
              : manage && openApp && (() => openApp(manage.app, manage.screen, {}));
            return (
              <tr key={key} role="row">
                <td role="rowheader" data-int-column="name">
                  <h3>{label}</h3>
                  {about ? <p className="ws-cell-sub">{about}</p> : null}
                  {parts?.length ? <ConnectionDetails kind={key} label={label} parts={parts} /> : null}
                </td>
                {configured ? (
                  <td role="cell" data-int-column="status">
                    <span className="ws-integration-field" aria-hidden="true">Status</span>
                    <State status={status} />
                  </td>
                ) : null}
                <td role="cell" data-int-column="info">
                  <span className="ws-integration-field" aria-hidden="true">{infoLabel}</span>
                  {configured ? (
                    <>
                      <span className="ui-num">{summary}</span>
                      {lastActivityAt ? <p className="ws-cell-sub">Last activity <time dateTime={lastActivityAt}>{ago(lastActivityAt)}</time></p> : null}
                      {manageNote ? <p className="ws-cell-sub">{manageNote}</p> : null}
                    </>
                  ) : where}
                </td>
                <td role="cell" data-int-column="action">
                  {go ? (
                    <button type="button" className="ws-row-link" onClick={go} aria-label={`${action} ${label} in ${where}`}>
                      {action} <ArrowRight size={14} aria-hidden="true" />
                    </button>
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export default function Integrations({ openApp, openScreen }) {
  const [query, setQuery] = useState('');
  const [result, setResult] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const companyId = orgId();
  const current = result?.companyId === companyId && result.attempt === attempt ? result : null;

  useEffect(() => {
    let live = true;
    apiFetch(`/orgs/${encodeURIComponent(companyId)}/workspace/integrations`, { skipWarehouseHeader: true })
      .then(({ integrations }) => {
        if (!Array.isArray(integrations)) throw new Error('Could not load connections for this company.');
        if (live) setResult({ companyId, attempt, rows: integrations });
      })
      .catch((error) => {
        if (live) setResult({ companyId, attempt, error: errorWords(error, 'load the integrations') });
      });
    return () => { live = false; };
  }, [companyId, attempt]);

  const rows = current?.rows || [];
  const attention = rows.filter((row) => row.status === 'attention').length;
  const inactive = rows.filter((row) => row.status === 'off').length;
  const counts = [
    { label: 'set up', value: rows.length },
    { label: attention === 1 ? 'needs attention' : 'need attention', value: attention, tone: 'neg' },
    { label: 'not in use', value: inactive },
  ];
  const timeApp = hasApp('people') ? 'people' : hasApp('attendance') ? 'attendance' : null;
  const configured = new Set(rows.map((row) => row.key));
  const available = AVAILABLE
    .filter((option) => !configured.has(option.key) && (!option.time || timeApp))
    .map((option) => ({ ...option, manage: { app: option.time ? timeApp : option.app, screen: option.screen } }));

  const needle = query.trim().toLocaleLowerCase();
  const matches = row => [row.label, row.about, ...(row.parts || []).map(part => part.name)].some(text => text?.toLocaleLowerCase().includes(needle));
  const listed = rows.filter(matches);
  const options = available.filter(matches);

  return (
    <div className="ws ws-integrations-page">
      <div className="ws-inner ws-board">
        <PageHead
          crumbs={['Apps', 'Integrations']}
          icon={PAGE_ICON}
          title="Integrations"
          description="See which systems this company has connected and where to manage them."
          actions={<button type="button" className="ws-btn ws-btn--quiet" disabled={!current} onClick={() => setAttempt(value => value + 1)}>Refresh status</button>}
          counts={counts}
        />

        {!current ? <Loading shape="rows" label="Loading integrations…" /> : null}
        {current?.error ? <LoadError onRetry={() => setAttempt((value) => value + 1)}>{current.error}</LoadError> : null}

        {current?.rows ? (
          <>
            <label className="ws-search ws-integration-search">
              <span className="sr-only">Search integrations</span>
              <input className="ui-input" type="search" value={query} placeholder="Search integrations" onChange={event => setQuery(event.target.value)} />
            </label>
            <section className="ws-integration-section" aria-labelledby="configured-integrations">
              <h2 id="configured-integrations">Configured integrations</h2>
              {listed.length ? (
                <IntegrationTable title="Configured integrations" rows={listed} configured openApp={openApp} openScreen={openScreen} />
              ) : <p className="ws-integration-empty">{needle ? 'No configured integrations match your search.' : 'No integrations are set up for this company yet.'}</p>}
            </section>
            {options.length ? (
              <section className="ws-integration-section" aria-labelledby="available-integrations">
                <h2 id="available-integrations">Available to set up</h2>
                <IntegrationTable title="Available to set up" rows={options} openApp={openApp} openScreen={openScreen} />
              </section>
            ) : null}
          </>
        ) : null}
      </div>
    </div>
  );
}
