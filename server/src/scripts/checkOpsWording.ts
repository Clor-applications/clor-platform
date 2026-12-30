import { checkLocalWording } from '../services/aiWorkspace/localModel.js';

const results = await checkLocalWording();
const candidate = process.argv.includes('--candidate');
if (!candidate) console.table(results);
if (results.some(row => row.result !== 'accepted')) {
  console.error('Some tasks needed template fallback. Review the local model before enabling it.');
  process.exitCode = 1;
} else if (candidate) {
  // Output only. A separate review is required before replacing the bundled copy.
  console.log(JSON.stringify(Object.fromEntries(results.map(row => [row.task, row.wording])), null, 2));
}
