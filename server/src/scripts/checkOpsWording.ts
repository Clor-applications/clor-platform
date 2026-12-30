import { checkLocalWording } from '../services/aiWorkspace/localModel.js';

const results = await checkLocalWording();
console.table(results);
if (results.some(row => row.result !== 'accepted')) {
  console.error('Some tasks needed template fallback. Review the local model before enabling it.');
  process.exitCode = 1;
}
