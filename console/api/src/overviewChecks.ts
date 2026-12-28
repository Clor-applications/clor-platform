import type { Run } from './github.js';

const fullEvents = new Set(['schedule', 'workflow_dispatch']);

// GitHub returns newest first. Use the same full run on Overview and Releases.
export function fullRunFor(runs: Run[] | null, sha: string | undefined) {
  if (!sha) return null;
  return runs?.find(run => fullEvents.has(run.event) && run.headSha === sha) ?? null;
}

const words = {
  passed: 'Passing', failed: 'Failing', stopped: 'Stopped', queued: 'Queued', running: 'Running',
};

function result(run: Run): keyof typeof words {
  if (run.status !== 'completed') return run.status === 'in_progress' ? 'running' : 'queued';
  if (run.conclusion === 'success') return 'passed';
  if (run.conclusion === 'failure' || run.conclusion === 'timed_out') return 'failed';
  return 'stopped';
}

function tone(outcome?: keyof typeof words | null): 'ok' | 'bad' | 'warn' {
  return outcome === 'passed' ? 'ok' : outcome === 'failed' ? 'bad' : 'warn';
}

export function testSummary(runs: Run[] | null, sha: string | undefined) {
  const full = fullRunFor(runs, sha);
  const quick = runs?.find(run => run.event === 'push' && run.headSha === sha);
  const nightly = runs?.find(run => run.event === 'schedule' && run.status === 'completed');
  const quickResult = quick && result(quick);
  const fullResult = full && result(full);
  const details = [
    sha && 'Version ' + sha.slice(0, 7),
    quickResult && 'Quick checks ' + quickResult,
    fullResult ? 'Full tests ' + fullResult : 'No full result confirmed',
    nightly && nightly !== full && 'Last nightly run ' + result(nightly) + ' on ' + nightly.headSha.slice(0, 7),
  ];
  const fact = details.filter(Boolean).join(' · ');
  if (quickResult === 'failed' && fullResult !== 'failed') {
    return { tone: 'bad' as const, state: 'Quick checks failed', fact, run: quick };
  }
  const state = fullResult ? 'Full tests ' + fullResult
    : !quickResult ? 'Not confirmed' : quickResult === 'passed' ? 'Quick checks only' : 'Quick checks ' + quickResult;
  return { tone: tone(fullResult), state, fact, run: full || quick };
}

export function securitySummary(runs: Run[] | null, sha: string | undefined) {
  const run = runs?.find(item => item.headSha === sha);
  const outcome = run && result(run);
  const fact = 'Dependency audit and secret scan' + (sha ? ' · Version ' + sha.slice(0, 7) : '');
  return { state: outcome ? words[outcome] : 'Not confirmed', tone: tone(outcome), fact, run };
}
