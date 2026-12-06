import React, { useEffect, useState } from 'react';
import { emoji } from '@ui/components/ui/emoji';
import { ArrowRight, RefreshCw } from '@ui/components/ui/lineIcons';

import { orgId } from '@platform/context';
import { apiFetch } from '@platform/http';
import { errorWords } from '@ui/utils/errorWords';
import { markRead } from '@ui/api/notifications';
import { AppTag, Avatar, FilterSelect, LoadError, Loading, PageHead, ago, appName } from './wsKit';
import './workspace.css';
import './ws-security.css';

const PAGE_ICON = emoji('inbox-tray');
const getInbox = () => apiFetch(`/orgs/${encodeURIComponent(orgId())}/workspace/inbox`, { skipWarehouseHeader: true });
const APP_NAME = { accounting: 'Books', payroll: 'Payroll', people: 'People', attendance: 'Attendance', admin: 'Admin center' };
const EMPTY_INBOX = { rows: [], updates: [], unanswered: [] };
const DAY = 86400000;

const VIEWS = [
  { key: 'decide', label: 'To decide', empty: 'Nothing waits for your decision.' },
  { key: 'task', label: 'Your tasks', empty: 'No tasks are assigned to you.' },
  { key: 'followup', label: 'Help Desk follow-up', empty: 'No Help Desk cases are awaiting follow-up.' },
  { key: 'updates', label: 'Updates', empty: 'No updates yet.' },
];

const label = (app) => APP_NAME[app] || appName(app);

function InboxApp({ app }) {
  return app === 'admin'
    ? <span className="ws-tag ws-tag--workspace">Admin center</span>
    : <AppTag app={app}>{label(app)}</AppTag>;
}

function InboxTable({ rows, view, title, onOpen, selected, onSelect }) {
  const updates = view === 'updates';
  const tasks = view === 'task';
  return (
    <div className="ws-table-wrap">
      <table className="ws-table ws-sec-table ws-activity-table ws-inbox-table" role="table" data-updates={updates ? '' : undefined}>
        <caption className="sr-only">{title}</caption>
        <colgroup>
          <col className="ws-col-what" />
          {updates ? null : <col className="ws-col-who" />}
          <col className="ws-col-app" />
          <col className="ws-col-when" />
          <col className="ws-col-open" />
        </colgroup>
        <thead role="rowgroup">
          <tr role="row">
            <th scope="col" role="columnheader">{updates ? 'Update' : 'Item'}</th>
            {updates ? null : <th scope="col" role="columnheader" className="ws-inbox-who">Who</th>}
            <th scope="col" role="columnheader" className="ws-mid">App</th>
            <th scope="col" role="columnheader" className="ws-mid">{updates ? 'When' : tasks ? 'Due' : 'Waiting'}</th>
            <th scope="col" role="columnheader"><span className="sr-only">Open</span></th>
          </tr>
        </thead>
        <tbody role="rowgroup">
          {rows.map((row) => {
            const detail = updates ? row.body : tasks ? null : row.detail;
            const when = updates ? ago(row.at) : tasks ? row.detail?.replace(/^Due /, '') : ago(row.since);
            return (
              <tr key={updates ? row.id : row.key} role="row" data-selected={selected === row || undefined}>
                <td className="ws-inbox-item" role="cell">
                  <div className="ws-inbox-item-title">
                    <button type="button" className="ws-name-link" aria-pressed={selected === row} onClick={() => onSelect(row)}>{row.title}</button>
                    {updates && !row.read ? <span className="ws-state" data-tone="info">Unread</span> : null}
                  </div>
                  {detail ? <p className="ws-card-blurb">{detail}</p> : null}
                </td>
                {updates ? null : (
                  <td className="ws-inbox-who" role="cell">
                    {row.who ? <span className="ws-sec-who"><Avatar name={row.who} /><span>{row.who}</span></span> : '—'}
                  </td>
                )}
                <td className="ws-mid ws-inbox-app" role="cell"><InboxApp app={row.app} /></td>
                <td className="ws-mid ws-sec-when ws-inbox-when" role="cell">
                  <div className="ws-inbox-timing">
                    {row.overdue ? <span className="ws-state" data-tone="danger">Overdue</span> : null}
                    <span>{tasks && when ? <span className="ws-inbox-due-prefix" aria-hidden="true">Due </span> : null}{when || '—'}</span>
                  </div>
                </td>
                <td className="num ws-inbox-action" role="cell">
                  {row.open ? (
                    <button type="button" className="ws-row-link" onClick={() => onOpen(row.open)} aria-label={`Open ${row.title} in ${label(row.open.app)}`}>
                      Open <ArrowRight size={14} aria-hidden="true" />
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

export default function Inbox({ openApp, openScreen }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [tab, setTab] = useState('decide');
  const [app, setApp] = useState('');
  const [selection, setSelection] = useState(null);
  const [now, setNow] = useState(0);

  useEffect(() => {
    let live = true;
    getInbox()
      .then((result) => {
        if (!live) return;
        setData(result || EMPTY_INBOX);
        setNow(Date.now());
      })
      .catch((failure) => { if (live) setError(errorWords(failure, 'load the inbox')); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [attempt]);

  function refresh() {
    if (loading) return;
    setLoading(true);
    setError('');
    setAttempt((previous) => previous + 1);
  }

  function changeView(next) {
    setSelection(null);
    setTab(next);
    setApp('');
  }

  function open(destination) {
    if (destination.app === 'admin') openScreen?.(destination.screen, destination.params || {});
    else openApp?.(destination.app, destination.screen, destination.params || {});
  }
  function select(row) {
    setSelection(row.key ?? row.id);
    if (tab !== 'updates' || row.read) return;
    markRead([row.id]).then(({ unread }) => setData((previous) => ({ ...previous, unread, updates: previous.updates.map((item) => item.id === row.id ? { ...item, read: true } : item) }))).catch(refresh);
  }

  const current = VIEWS.find(({ key }) => key === tab);
  const inbox = data || EMPTY_INBOX;
  const decisions = inbox.rows.filter((row) => row.kind === 'decide');
  const tasks = inbox.rows.filter((row) => row.kind === 'task');
  const followup = inbox.rows.filter((row) => row.kind === 'followup');
  const unread = inbox.unread ?? inbox.updates.filter((update) => !update.read).length;
  const tabCounts = { decide: decisions.length, task: tasks.length, followup: followup.length, updates: unread };
  const all = tab === 'updates' ? inbox.updates : tab === 'task' ? tasks : tab === 'followup' ? followup : decisions;
  const byApp = new Map();
  for (const row of all) byApp.set(row.app, (byApp.get(row.app) || 0) + 1);
  const apps = [...byApp].sort((a, b) => b[1] - a[1]);
  const appOptions = app && !byApp.has(app) ? [...byApp.keys(), app] : [...byApp.keys()];
  const rows = all.filter((row) => !app || row.app === app);
  const selected = rows.find(row => (row.key ?? row.id) === selection) || rows[0];
  const missing = inbox.unanswered.map((source) => (source === 'updates' ? 'your updates' : label(source)));
  const overdue = inbox.rows.filter((row) => row.overdue).length;
  const oldest = decisions.reduce((first, row) => (!first || row.since < first ? row.since : first), null);
  const decisionAges = [0, 0, 0];
  for (const decision of decisions) {
    const age = now - Date.parse(decision.since);
    decisionAges[age < DAY ? 0 : age < 7 * DAY ? 1 : 2] += 1;
  }
  const counts = [
    { label: 'waiting on you', value: decisions.length + tasks.length },
    { label: 'overdue', value: overdue, tone: 'neg' },
    { label: unread === 1 ? 'unread update' : 'unread updates', value: unread },
  ];
  const showUpdatesLink = tab !== 'updates' && inbox.updates.length > 0;
  const showSummary = decisions.length > 0 || apps.length > 1 || showUpdatesLink;

  return (
    <div className="ws ws-admin-inbox">
      <div className="ws-inner ws-board">
        <PageHead crumbs={['Home', 'Inbox']} icon={PAGE_ICON} title="Inbox" counts={counts} />

        <div className="ws-inbox-toolbar">
          <div className="ws-inbox-views" role="group" aria-label="Inbox views">
            {VIEWS.map(({ key, label: name }) => (
              <button key={key} type="button" aria-pressed={tab === key} className="ui-chip" onClick={() => changeView(key)}>
                {name}{tabCounts[key] ? <span className="ws-inbox-count">{tabCounts[key]}</span> : null}
              </button>
            ))}
          </div>
          <div className="ws-inbox-tools">
            {appOptions.length > 1 || app ? (
              <FilterSelect label="App" value={app} options={[['', 'All'], ...appOptions.map((id) => [id, label(id)])]} onChange={setApp} />
            ) : null}
            <button type="button" onClick={refresh} className="ws-btn ws-btn--quiet" disabled={loading}>
              <RefreshCw size={16} aria-hidden="true" /> {loading ? 'Loading…' : 'Refresh'}
            </button>
          </div>
        </div>

        {missing.length && !error ? (
          <p role="status" className="ws-inbox-source-notice">
            {`Could not reach ${missing.join(' and ')}. Some items may be missing. Refresh to try again.`}
          </p>
        ) : null}
        {error ? <LoadError onRetry={refresh}>{error}{data ? ' Showing the last loaded items.' : ''}</LoadError> : null}
        {loading && !data ? <Loading shape="rows" label="Loading the inbox…" /> : null}

        {data ? (
          <div className={`ws-activity-layout${showSummary || selected ? '' : ' ws-inbox-list-only'}`}>
            <div className="ws-activity-main" aria-busy={loading}>
              {rows.length ? (
                <InboxTable selected={selected} onSelect={select} rows={rows} view={tab} title={current.label} onOpen={open} />
              ) : (
                <div className="ws-inbox-empty">
                  {app ? (
                    <>
                      <p className="ws-inbox-empty-title">No items match this app filter.</p>
                      <button type="button" className="ws-btn ws-btn--quiet" onClick={() => setApp('')}>Clear app filter</button>
                    </>
                  ) : (
                    <p className="ws-inbox-empty-title">{missing.length ? 'No items returned for this view yet.' : current.empty}</p>
                  )}
                </div>
              )}
            </div>

            {showSummary || selected ? (
              <aside className="ws-activity-side" aria-label="Inbox summary">
                {selected && <section className="ws-activity-box ws-inbox-detail" aria-label="Selected item">
                  <InboxApp app={selected.app} />
                  <h2 className="ws-h2">{selected.title}</h2>
                  {selected.body || selected.detail ? <p>{selected.body || selected.detail}</p> : null}
                  {selected.who && <p className="ws-cell-sub">{selected.who}</p>}
                  {selected.open && <button type="button" className="ws-btn ws-btn--primary" onClick={() => open(selected.open)}>Open in {label(selected.open.app)}</button>}
                </section>}
                {oldest ? (
                  <section className="ws-activity-box">
                    <h2 className="ws-activity-box-title">Decisions by age</h2>
                    <p className="ws-activity-sub">Oldest request · {ago(oldest)}</p>
                    <ul className="ws-activity-bars">
                      {['Under 1 day', '1 to 6 days', '7 days or more'].map((age, index) => (
                        <li key={age}>
                          <span className="ws-activity-bar-label">{age}</span>
                          <span className="ws-activity-bar" aria-hidden="true"><span style={{ width: `${(decisionAges[index] / decisions.length) * 100}%` }} /></span>
                          <span className="ws-activity-bar-n">{decisionAges[index]}</span>
                        </li>
                      ))}
                    </ul>
                  </section>
                ) : null}

                {apps.length > 1 ? (
                  <section className="ws-activity-box">
                    <h2 className="ws-activity-box-title">{current.label} by app</h2>
                    <ul className="ws-activity-people">
                      {apps.map(([id, total]) => (
                        <li key={id}>
                          <button type="button" className="ws-activity-person" aria-pressed={app === id} onClick={() => setApp(app === id ? '' : id)}>
                            <InboxApp app={id} />
                            <span className="ws-activity-bar-n">{total}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </section>
                ) : null}

                {showUpdatesLink ? (
                  <section className="ws-activity-box">
                    <h2 className="ws-activity-box-title">Updates</h2>
                    <button type="button" className="ws-inbox-link" onClick={() => changeView('updates')}>
                      See updates <ArrowRight size={14} aria-hidden="true" />
                    </button>
                  </section>
                ) : null}
              </aside>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
