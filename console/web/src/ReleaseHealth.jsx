import React, { useEffect, useState } from 'react';
import { Activity, ArrowRight, CircleAlert, CircleCheck, Clock3, RefreshCw, Rocket, Sparkles } from 'lucide-react';

import { api } from './api';
import { publicationPath } from './publicationStatus';
import { alertImpact } from './operatorStatus';
import { useStatusCheck } from './useStatusCheck';
import { exact, Loading, Notice, PageHead, Pill } from './kit';
import './release-health.css';

const STATUS = {
  VERIFIED: { label: 'Verified', tone: 'ok', icon: CircleCheck },
  MONITORING: { label: 'Monitoring', tone: 'warn', icon: Clock3 },
  ATTENTION: { label: 'Needs attention', tone: 'bad', icon: CircleAlert },
  UNAVAILABLE: { label: 'Verification incomplete', tone: 'none', icon: Activity },
};

const ALARM = {
  OK: ['ok', 'Clear'], ALARM: ['bad', 'Active'], INSUFFICIENT_DATA: ['warn', 'Waiting for data'],
};

const number = new Intl.NumberFormat('en-IN');
const percent = new Intl.NumberFormat('en-IN', { style: 'percent', maximumFractionDigits: 2 });

function Link({ href, go, children, className = 'con-link' }) {
  return <a href={href} className={className} onClick={(event) => {
    if (!go || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    go(href);
  }}>{children}</a>;
}

function Time({ at }) {
  return <time dateTime={new Date(at).toISOString()}>{exact(at)}</time>;
}

function ReleaseDecision({ data, role, go }) {
  const alarm = data.alarms.find(item => item.state === 'ALARM');
  const practice = data.preview && <p><strong>Practice only.</strong> Do not contact anyone or change a release.</p>;
  if (data.status === 'ATTENTION') {
    const impact = alarm?.id === 'clor-api-silent' && data.readiness !== false
      ? 'The service stopped reporting activity. Clients may still be able to work.'
      : data.readiness === false ? 'The shared service failed a check. Clients may have difficulty signing in or saving.'
      : alarm ? alertImpact(alarm.id, alarm.state) : 'Some tasks may be slower or fail. The cause is still unknown.';
    const action = role === 'OWNER' ? 'Pause further releases. Review the affected tasks and recovery options with the engineer on duty.'
      : role === 'ENGINEER' ? 'Check the failed task with Support. Record the impact and give the owner a time for the next update.'
      : 'Tell the engineer on duty and the release owner the version, time and any reported problems. Ask Support to check for a saved record before retrying.';
    return <>
      {practice}
      <p>{impact}</p>
      <p>{data.preview ? 'Check for an incident and find out when the next update is due.' : action}</p>
      <Link go={go} href={alarm ? '/monitoring?' + new URLSearchParams({ alarm: alarm.id }) : '/monitoring'}>
        {alarm ? 'Check the warning' : 'Review incidents'}
      </Link>
      {data.concerns?.length > 0 && <details><summary>Technical findings</summary>
        <ul>{data.concerns.map(concern => <li key={concern}>{concern}</li>)}</ul>
      </details>}
    </>;
  }
  if (data.status === 'VERIFIED') return <>
    {practice}
    <p>The shared service passed its checks. {data.preview ? 'Find the published pages that still need a signed-in check.' :
      'Before announcing the update, check the published pages and ask Support to test the changed task after signing in.'}</p>
    <Link go={go} href={publicationPath}>Check published pages</Link>
  </>;
  if (data.status === 'MONITORING') return <>
    {practice}
    <p>The comparison period is still open. This page checks every 30 seconds.</p>
    <p>If clients are blocked, check for a warning now.</p>
    <Link go={go} href="/monitoring">Review incidents</Link>
  </>;
  return <>
    {practice}
    <p>{data.trafficState === 'LOW_TRAFFIC' ? 'There are too few requests to judge the update.' :
      'Some checks are missing. Service quality is still unknown.'}</p>
    <p>{data.preview ? 'Find the missing check below.' :
      'Refresh before reporting recovery. If evidence is still missing, ask the engineer on duty to check directly.'}</p>
    <Link go={go} href="/control?task=health">Check app availability</Link>
  </>;
}

function Metric({ title, before, after, format, note }) {
  const max = Math.max(before ?? 0, after ?? 0) || 1;
  return <div className="con-release-metric">
    <h3>{title}</h3>
    <dl>
      {[['Before', before], ['After', after]].map(([period, value]) => <div key={period}>
        <dt>{period}</dt>
        <dd>{value === null ? 'Unavailable' : format(value)}</dd>
        <dd className="con-release-track" aria-hidden="true"><span style={{ width: `${100 * (value ?? 0) / max}%` }} /></dd>
      </div>)}
    </dl>
    <p className="con-quiet">{note}</p>
  </div>;
}

function Traffic({ data }) {
  const { live, trafficState, traffic, windowMinutes, minRequests, compareAt } = data;
  const showMetrics = ['COMPLETE', 'LOW_TRAFFIC'].includes(trafficState) && traffic;
  const notes = {
    COLLECTING: <>First comparison available around <Time at={compareAt} />.</>,
    EXPIRED: 'The older records needed for comparison have expired.',
    PARTIAL: 'Only part of the activity could be checked. A reliable comparison needs both complete periods.',
    LOW_TRAFFIC: `Verification needs at least ${minRequests} requests in each window. Treat these numbers as a small sample.`,
    UNAVAILABLE: live?.at ? 'The activity records are unavailable. Refresh to try again.' : 'A recorded go-live time is needed to compare traffic.',
  };
  const rate = ({ requests, errors }) => requests ? errors / requests : null;
  return <section className="con-release-health-panel" aria-labelledby="release-traffic-title">
    <h2 id="release-traffic-title">Traffic before and after</h2>
    <p className="con-quiet">{windowMinutes} minutes on each side of go-live. Based on completed requests to the shared API.</p>
    {notes[trafficState] ? <Notice>{notes[trafficState]}</Notice> : null}
    {showMetrics ? <div className="con-release-metrics">
      <Metric title="Server error rate" before={rate(traffic.before)} after={rate(traffic.after)} format={percent.format}
        note={`${number.format(traffic.before.errors)} before · ${number.format(traffic.after.errors)} after`} />
      <Metric title="Response time" before={traffic.before.latencySamples === traffic.before.requests ? traffic.before.p95Ms : null}
        after={traffic.after.latencySamples === traffic.after.requests ? traffic.after.p95Ms : null}
        format={(value) => `${number.format(value)} ms`} note="95% of requests finished within this time" />
      <Metric title="Requests" before={traffic.before.requests} after={traffic.after.requests} format={number.format} note="Completed API requests" />
    </div> : null}
    {trafficState === 'COMPLETE' && !data.latencyComplete ? <Notice>Some requests are missing response times. The Console cannot verify speed.</Notice> : null}
  </section>;
}

function Advice({ data, go }) {
  const [answer, setAnswer] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const explainsCurrent = answer && answer.live.at === data.live?.at && answer.live.revision === data.live?.revision;
  async function explain() {
    setBusy(true);
    setError('');
    setAnswer(null);
    try {
      setAnswer(await api.explainRelease());
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return <section className="con-release-health-panel" aria-labelledby="release-ai">
    <div className="con-release-health-heading">
      <h2 id="release-ai">Explain this release</h2>
      {data.aiAvailable ? <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" disabled={busy || !data.live?.at} onClick={explain}>
        <Sparkles size={15} aria-hidden="true" /> {busy ? 'Reviewing…' : 'Ask AI'}
      </button> : <Link go={go} href="/integrations">View AI setup</Link>}
    </div>
    <p className="con-quiet">Cloudflare Workers AI uses the totals and check results above to suggest where to look next. Explanations use the daily free allowance.</p>
    {data.aiAvailable && !data.live?.at ? <p className="con-quiet">Waiting for a confirmed go-live time.</p> : null}
    {error ? <Notice tone="bad">{error}</Notice> : null}
    {explainsCurrent ? <div className="con-release-advice" role="status"><Pill>{data.preview ? 'Preview explanation' : 'AI explanation'}</Pill><p>{answer.text}</p></div> : null}
    {answer && !explainsCurrent ? <Notice>Refresh Release Health to see the version this explanation was based on.</Notice> : null}
  </section>;
}

export default function ReleaseHealth({ go, me }) {
  const { data, error, expired, loading, reload } = useStatusCheck(api.releaseHealth);
  const collecting = data?.trafficState === 'COLLECTING' && !error && !loading;
  useEffect(() => {
    if (!collecting) return undefined;
    const timer = setInterval(reload, 30_000);
    return () => clearInterval(timer);
  }, [collecting, reload]);

  const status = !error && !loading && data ? STATUS[data.status] : null;
  const Icon = status?.icon;
  return <div className="con-release-health">
    <PageHead title="Release health" titleClassName="con-display-title">
      {data?.preview ? <Pill>Preview data</Pill> : null}
      <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" disabled={loading} onClick={reload}>
        <RefreshCw size={15} aria-hidden="true" /> {loading ? 'Checking…' : 'Refresh'}
      </button>
      <Link go={go} href="/releases?live=1" className="ui-btn ui-btn-secondary ui-btn-sm"><Rocket size={15} aria-hidden="true" /> Releases</Link>
    </PageHead>
    {loading ? <Loading /> : null}
    {expired ? <Notice>{error.message}</Notice> : error ? <Notice tone="bad">Release health could not be refreshed. Try again.</Notice> : null}
    {status ? <>
      <section className="con-release-health-hero" data-tone={status.tone} aria-labelledby="release-verdict">
        <div className="con-release-health-verdict">
          <span className="con-release-verdict-icon"><Icon size={25} aria-hidden="true" /></span>
          <div>
            <span className="con-quiet">Shared service (API)</span>
            <h2 id="release-verdict">{status.label}</h2>
            <div className="con-release-decision">
              <ReleaseDecision data={data} role={me?.role} go={go} />
            </div>
          </div>
        </div>
        <dl className="con-release-versions">
          <div>
            <dt>{data.previous?.recorded ? 'Earlier release record' : 'Previous version'}</dt>
            <dd>{data.previous?.tag ? <Link go={go} href={`/releases?${new URLSearchParams({ release: data.previous.tag })}`}><code>{data.previous.label}</code></Link>
              : data.previous ? <code>{data.previous.label}</code> : 'Unavailable'}</dd>
          </div>
          <ArrowRight size={18} aria-hidden="true" />
          <div>
            <dt>Live version</dt>
            <dd>{data.live ? <Link go={go} href="/releases?live=1"><code>{data.live.revision}</code></Link> : 'Unavailable'}</dd>
            <dd className="con-quiet">{data.live?.at ? <>Went live <Time at={data.live.at} /></> : 'Go-live time unavailable'}</dd>
          </div>
        </dl>
      </section>
      <Traffic data={data} />
      <section className="con-release-health-panel" aria-labelledby="release-live-checks">
        <div className="con-release-health-heading"><h2 id="release-live-checks">Current checks</h2><span className="con-quiet">Checked <Time at={data.at} /></span></div>
        <ul className="con-release-checks">
          <li><span>Shared API readiness</span><Pill tone={data.readiness === true ? 'ok' : data.readiness === false ? 'bad' : 'none'}>
            {data.readiness === true ? 'Passing' : data.readiness === false ? 'Failing' : 'Unavailable'}
          </Pill></li>
          {data.alarms.map(({ id, title, state, changedAt }) => {
            const [tone, label] = ALARM[state] || ['none', 'Unavailable'];
            return <li key={id}>
              <div><Link go={go} href={`/monitoring?${new URLSearchParams({ alarm: id })}`}>{title}</Link>
                {state === 'ALARM' && changedAt ? <small className="con-quiet">Active since <Time at={changedAt} /></small> : null}
              </div><Pill tone={tone}>{label}</Pill>
            </li>;
          })}
        </ul>
      </section>
      {me?.role === 'ENGINEER' || me?.role === 'OWNER' ? <Advice data={data} go={go} /> : null}
    </> : null}
  </div>;
}
