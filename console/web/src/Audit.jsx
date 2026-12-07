import React, { useState } from 'react';
import { RefreshCw } from 'lucide-react';

import { api } from './api';
import { Loading, Notice, PageHead, exact, useLoad } from './kit';
import './operations.css';

const ACTION = {
  AUTHENTICATOR_SET_UP: 'Set up an authenticator',
  FULL_TESTS_STARTED: 'Started the full tests',
  RELEASE_STAGED: 'Staged a release',
  RELEASE_STARTED: 'Started a release',
  RELEASE_APPROVED: 'Approved a release run',
  ROLLED_BACK: 'Rolled back the API',
  PR_FULL_TESTS: 'Started full tests on a pull request',
  PR_MERGED: 'Merged a pull request',
  PR_CLOSED: 'Closed a pull request',
  MEMBER_ADDED: 'Added a member',
  MEMBER_CHANGED: 'Changed a member',
};
const words = (action) => (action.endsWith('_FAILED') ? `Failed: ${ACTION[action.replace(/_FAILED$/, '')] || action}` : ACTION[action] || action);

/* Every change made from the Console, newest first. Kept for good: no line is ever changed or removed. */
export default function Audit() {
  const { data, error, loading, reload } = useLoad(() => api.audit());
  const [search, setSearch] = useState('');
  const [failedOnly, setFailedOnly] = useState(false);
  const query = search.trim().toLowerCase();
  const events = data?.events.filter((event) => (!failedOnly || event.action.endsWith('_FAILED')) &&
    [event.who, words(event.action), event.target, event.reason].some((field) => String(field ?? '').toLowerCase().includes(query)));
  return (
    <>
      <PageHead title="Audit log">
        <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" disabled={loading} onClick={reload}><RefreshCw size={15} aria-hidden="true" /> Refresh</button>
      </PageHead>
      {error ? <Notice tone="bad">{error.message}</Notice> : null}
      {!data && loading ? <Loading /> : null}
      {data && data.events.length === 0 ? <p className="con-quiet">Nothing has been changed from the Console yet.</p> : null}
      {data && data.events.length ? (
        <>
          <div className="con-audit-filter">
            <label>Search the latest 200 audit entries <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
            <label><input type="checkbox" checked={failedOnly} onChange={(event) => setFailedOnly(event.target.checked)} /> Failed actions only</label>
          </div>
          {events.length ? (
            <div className="con-table-wrap">
              <table className="con-table">
                <thead><tr><th scope="col">When</th><th scope="col">Who</th><th scope="col">What</th><th scope="col">On</th><th scope="col">Reason</th></tr></thead>
                <tbody>
                  {events.map((e) => (
                    <tr key={e.id} data-failed={e.action.endsWith('_FAILED') || undefined}>
                      <td className="con-nowrap">{exact(e.at)}</td>
                      <td>{e.who}</td>
                      <td>{words(e.action)}</td>
                      <td><code className="con-key">{e.target}</code></td>
                      <td>{e.reason || (e.detail?.error ? e.detail.error : '')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <p className="con-quiet" role="status">No matching audit entries.</p>}
        </>
      ) : null}
    </>
  );
}
