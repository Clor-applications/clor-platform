// Reads an AWS change set (JSON on stdin) and refuses it unless it only does
// what the step allows: scripts/move-api-server.sh passes "Add:ApiServerNext",
// "Remove:ApiServer" or nothing. Small in-place changes (the address, roles,
// the image store's rules) pass; the database, the network and the servers do not.
import { readFileSync } from 'node:fs';

const allowed = process.argv[2] || '';
const mayChangeInPlace = new Set(['ApiAddress', 'ApiRole', 'ReleaseRole', 'ImageStore', 'ConsoleImageStore']);
const set = JSON.parse(readFileSync(0, 'utf8'));
const changes = (set.Changes || []).map((c) => c.ResourceChange).filter(Boolean);
if (set.Status !== 'CREATE_COMPLETE' || set.NextToken || !changes.length) {
  console.error(`   The change set is not ready to read (${set.Status || 'no status'}).`);
  process.exit(1);
}
let refused = 0;
for (const c of changes) {
  const what = `${c.Action}:${c.LogicalResourceId}`;
  const inPlace = c.Action === 'Modify' && c.Replacement === 'False' && mayChangeInPlace.has(c.LogicalResourceId);
  const ok = inPlace || what === allowed;
  if (!ok) refused += 1;
  console.log(`   ${ok ? 'expected' : 'REFUSED '}  ${what}${c.Replacement ? ` (replaced: ${c.Replacement})` : ''}`);
}
if (allowed && !changes.some((c) => `${c.Action}:${c.LogicalResourceId}` === allowed)) {
  console.error(`   ${allowed} is missing from the change.`);
  refused += 1;
}
process.exit(refused ? 1 : 0);
