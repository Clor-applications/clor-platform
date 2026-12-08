import React, { useCallback, useEffect, useState } from 'react';

import PlatformCheckResults from '@ui/components/PlatformCheckResults';
import { PageHead, Panel } from '../../apps/admin/src/screens/wsKit';
import { opsPlatformChecks, opsRunPlatformChecks } from './api';
import { Err, Loading, errorWords, when } from './kit';

const consoleControl = 'https://console.clor.in/control';

export function PlatformChecks({ me }) {
  const [data, setData] = useState(null);
  const [selected, setSelected] = useState('');
  const [error, setError] = useState('');
  const [running, setRunning] = useState(false);
  const [feedback, setFeedback] = useState('');
  const load = useCallback(() => {
    setError('');
    opsPlatformChecks().then(setData).catch((err) => setError(errorWords(err, 'load platform checks')));
  }, []);
  useEffect(load, [load]);

  const runs = data?.runs ?? [];
  const run = runs.find(({ id }) => id === selected) ?? runs[0];
  async function start() {
    setRunning(true);
    setError('');
    setFeedback('');
    try {
      const reply = await opsRunPlatformChecks();
      setData(reply);
      setSelected(reply.runs[0]?.id ?? '');
      setFeedback(reply.reused ? 'Showing the run from the last 30 seconds.' : 'Platform check saved.');
    } catch (err) {
      setError(errorWords(err, 'run platform checks'));
    } finally {
      setRunning(false);
    }
  }

  return <>
    <PageHead title="Platform checks" description="Check database readiness, background jobs, and recent operational failures."
      actions={me.role !== 'READ_ONLY' ? <button type="button" className="ws-btn ws-btn--primary"
        disabled={running || !data?.configured} onClick={start}>{running ? 'Running checks…' : 'Run platform checks'}</button> : null}
    />
    <Err onRetry={load}>{error}</Err>
    {!data && !error ? <Loading /> : null}
    {feedback ? <p className="ws-notice" role="status">{feedback}</p> : null}
    {data ? <Panel title="Saved checks">
      {!data.configured ? <p>Platform checks are awaiting setup on this server.</p> : null}
      {data.configured && !run ? <p>Run platform checks to save the first result.</p> : null}
      {run ? <>
        <div className="platform-check-toolbar">
          <label>Choose a run
            <select className="ui-select" value={run.id} onChange={(event) => setSelected(event.target.value)}>
              {runs.map(({ id, at }) => <option key={id} value={id}>{when(at)}</option>)}
            </select>
          </label>
          <a className="ops-link" href={consoleControl + '?' + new URLSearchParams({ task: 'checks', run: run.id })}>Open this run in Console</a>
        </div>
        <PlatformCheckResults run={run} availabilityHref={consoleControl + '?task=health'} jobsHref="#/health" />
      </> : null}
    </Panel> : null}
  </>;
}
