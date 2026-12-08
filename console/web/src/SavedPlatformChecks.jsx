import React, { useState } from 'react';

import PlatformCheckResults from '@ui/components/PlatformCheckResults';
import { api } from './api';
import { Loading, Notice, exact, useLoad } from './kit';

const ops = 'https://ops.clor.in/';

export default function SavedPlatformChecks({ runId }) {
  const { data, error, loading, reload } = useLoad(api.platformChecks);
  const [selected, setSelected] = useState(runId ?? '');
  const runs = data?.runs ?? [];
  const run = runs.find(({ id }) => id === selected) ?? runs[0];

  return <section aria-labelledby="saved-platform-checks">
    <header className="con-control-head">
      <div>
        <h2 id="saved-platform-checks">Saved platform checks</h2>
        <p className="con-lede">Database readiness, background jobs, and recent failures checked in Ops Portal.</p>
      </div>
      <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" onClick={reload} disabled={loading}>Refresh results</button>
    </header>
    {error ? <Notice tone="bad">The saved checks could not be loaded.</Notice> : null}
    {loading && !data ? <Loading /> : null}
    {!error && data ? <>
      {!data.configured ? <Notice>The saved checks are awaiting setup on this server.</Notice> : null}
      {data.configured && !run ? <p>No results yet. <a className="con-link" href={ops + '#/platform-checks'}>Run platform checks in Ops</a></p> : null}
      {selected && run && run.id !== selected ? <Notice>That run is outside the saved list. Showing the latest available result.</Notice> : null}
      {run ? <>
        <div className="platform-check-toolbar">
          <label>Choose a run
            <select className="ui-select" value={run.id} onChange={(event) => setSelected(event.target.value)}>
              {runs.map(({ id, at }) => <option key={id} value={id}>{exact(at)}</option>)}
            </select>
          </label>
          <a className="con-link" href={ops + '#/platform-checks'}>Run platform checks in Ops</a>
        </div>
        <PlatformCheckResults run={run} availabilityHref="/control?task=health" jobsHref={ops + '#/health'} />
      </> : null}
    </> : null}
  </section>;
}
