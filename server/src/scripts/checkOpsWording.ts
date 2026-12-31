import { centralEnabled, checkLocalWording } from '../services/aiWorkspace/localModel.js';
import { report } from '../services/aiWorkspace/inferenceProtocol.js';
import { centralCompletion } from '../services/aiWorkspace/inferenceConnection.js';

const central = process.argv.includes('--central');
if (central && (!centralEnabled() || process.env.OPS_AI_LOCAL_MODEL?.trim())) {
  throw new Error('Expected private Server AI. Check the worker address, TLS mount and provider overrides.');
}

const results = await checkLocalWording();
const candidate = process.argv.includes('--candidate');
if (!candidate) console.table(results);
if (results.some(row => row.result !== 'accepted')) {
  console.error('Some tasks needed template fallback. Review the local model before enabling it.');
  process.exitCode = 1;
} else if (central) {
  const cases = {
    finance: ['cash', 'owed'], reviews: ['received', 'verify'], sales: ['buyer', 'walkthrough'],
    support: ['help', 'waiting'], incidents: ['service', 'unavailable'], onboarding: ['first', 'access'],
    trial: ['free', 'ending'], renewal: ['contract', 'ending'], all: ['volume', 'workload'],
  } as const;
  for (const [queue, signals] of Object.entries(cases)) {
    const result = await centralCompletion({ signals: [...signals] });
    if (!result.text || report.parse(JSON.parse(result.text)).queue !== queue) throw new Error('Incorrect report route for ' + queue);
    console.log('Passed', queue);
  }
} else if (candidate) {
  // Output only. A separate review is required before replacing the bundled copy.
  console.log(JSON.stringify(Object.fromEntries(results.map(row => [row.task, row.wording])), null, 2));
}
