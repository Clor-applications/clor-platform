import React, { useEffect, useState } from 'react';
import { Cpu } from 'lucide-react';
import { opsTestModel } from './api';
import { modelReadiness, testDeviceModel } from './draftModel';

const readinessLabels = {
  unsupported: 'Not supported', unavailable: 'Unavailable', downloadable: 'Download required',
  downloading: 'Downloading', available: 'Ready', 'check-timeout': 'Check timed out', 'check-failed': 'Check failed',
};
const reasons = {
  unsupported: 'This browser does not expose the built-in language model.',
  unavailable: 'The browser reports that the model is unavailable on this device.',
  downloadable: 'The model needs a download. CLOR will not start it.',
  downloading: 'The model is downloading. Try again when it is ready.',
  'check-timeout': 'The browser did not report readiness within one second.',
  'check-failed': 'The browser could not confirm model readiness.',
  server: 'Server AI could not provide verified wording. CLOR used the saved fallback.',
  override: 'The server selected a different wording provider.',
  timeout: 'The model took longer than 6.5 seconds to respond.',
  failed: 'The browser could not generate a question.',
  invalid: 'The question did not pass the wording checks.',
  'not-used': 'The server did not use the browser’s suggestion.',
};

export function AiDiagnostics({ central, defaultSource, preview, lastDraftAt, busy, clock }) {
  const [open, setOpen] = useState(false);
  const [readiness, setReadiness] = useState(null);
  const [testing, setTesting] = useState(false);
  const [sample, setSample] = useState(null);
  const [serverSample, setServerSample] = useState(null);
  const [lastTestAt, setLastTestAt] = useState(null);

  useEffect(() => {
    if (!open) return;
    let current = true;
    setServerSample(null);
    if (central) return;
    setReadiness(null);
    setSample(null);
    modelReadiness().then(value => { if (current) setReadiness(value); });
    return () => { current = false; };
  }, [open, central]);

  async function testServer() {
    setTesting(true);
    setServerSample(null);
    try { setServerSample(await opsTestModel()); }
    catch { setServerSample({ status: 'failed' }); }
    finally { setTesting(false); }
  }

  async function test() {
    setTesting(true);
    setSample(null);
    try {
      const result = await testDeviceModel();
      setReadiness(result.readiness);
      setSample(result);
      if (result.question) setLastTestAt(Date.now());
    } finally {
      setTesting(false);
    }
  }

  const last = Math.max(lastTestAt || 0, lastDraftAt || 0);
  const reason = preview ? preview.reason : !central && !sample && !testing && reasons[readiness] && readiness;
  return <details className="ai-diagnostics" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary><Cpu size={16} aria-hidden="true" />AI diagnostics</summary>
    <div className="grid gap-3">
      <dl className="ai-diagnostics-grid">
        {central ? <div><dt>Server AI</dt><dd>{testing ? 'Testing…' : !serverSample ? 'Configured' :
          serverSample.status === 'accepted' ? 'Ready' : 'Check failed'}</dd></div> : <>
        <div><dt>Browser AI</dt><dd>{!readiness ? 'Checking…' : readiness === 'unsupported' ? 'Unsupported' : 'API detected'}</dd></div>
        <div><dt>Model readiness</dt><dd>{readinessLabels[readiness] || 'Checking…'}</dd></div>
        </>}
        <div><dt>{preview ? 'Last preview source' : 'Default draft source'}</dt><dd>{preview?.source || defaultSource}</dd></div>
        {!central && <div><dt>Last on-device success</dt><dd>{last
          ? <>{last === lastTestAt ? 'Sample' : 'Draft'} · {clock(last)}</> : 'None in this view'}</dd></div>}
      </dl>
      {reason && <p className="ws-card-blurb"><strong>{preview ? 'Last preview fallback' : 'Why on-device AI is unavailable'}</strong><br />
        {reasons[reason]}</p>}
      {central ? <div>
        <div className="ai-test-row">
          <button type="button" className="ws-btn ws-btn--primary ws-btn--small" onClick={testServer}
            disabled={busy || testing}>{testing ? 'Testing…' : 'Test server AI'}</button>
          <p className="ws-item-sub">Server AI works without a browser model. This sample uses no customer data or preview allowance.</p>
        </div>
        <div role="status" aria-live="polite" aria-atomic="true">
          {testing ? 'Checking the server with a sample question…' : serverSample && (serverSample.status === 'accepted'
            ? <p><strong>Sample passed · Server AI</strong> {serverSample.question}</p>
            : <p>{serverSample.status === 'rejected' ? 'The sample failed the wording checks.' : 'Server AI unavailable.'} Saved wording remains available.</p>)}
        </div>
      </div> : <div>
        <div className="ai-test-row">
          <button type="button" className="ws-btn ws-btn--primary ws-btn--small" onClick={test}
            disabled={!readiness || busy || testing}>{testing ? 'Testing…' : 'Test AI'}</button>
          <p className="ws-item-sub">Uses a sample billing question on this device. No customer data or downloads. Your daily preview count stays the same.</p>
        </div>
        <div role="status" aria-live="polite" aria-atomic="true">
          {testing ? 'Checking the browser and generating a sample…' : sample && (sample.question
            ? <p><strong>Sample passed · On-device AI</strong> {sample.question}</p>
            : <p><strong>Sample unsuccessful.</strong> {reasons[sample.reason]}</p>)}
        </div>
      </div>}
    </div>
  </details>;
}
