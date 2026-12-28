import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { generateKeyPairSync } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';

import pg from 'pg';

import { createApp } from './app.js';
import { awsCloud } from './aws.js';
import { realCloud } from './cloud.js';
import { githubOn, missingSettings, readConfig } from './config.js';
import { fakeCloud, fakeGitHub } from './fakes.js';
import { offGitHub, realGitHub } from './github.js';
import { checkReleaseDatabase } from './releaseCheck.js';
import { memoryStore, pgStore } from './store.js';

const config = readConfig();

if (config.devFakes) {
  if (config.production) {
    console.error('CONSOLE_DEV_FAKES is set in production. The Console will not start with canned answers and a sign-in without GitHub.');
    process.exit(1);
  }
  config.sessionSecret ||= 'local-preview-only-secret-not-for-production-use';
  if (!config.ownerGithubIds.length) config.ownerGithubIds = ['1001'];
  /* Preview: GitHub settings are faked on so its sign-in shows; password sign-in on with a setup code printed below. */
  Object.assign(config.github, { appId: 'dev', privateKey: 'dev', installationId: 'dev', clientId: 'dev', clientSecret: 'dev' });
  if (!config.ownerEmails.length) config.ownerEmails = ['owner@clor.in'];
  config.ownerSetupCode ||= 'PREVIEW-SETUP-CODE-0000';
  /* So the CLOR sign-in button shows in preview. No pass is ever checked against it: /api/auth/dev?via=clor stands in. */
  config.clor.grantPublicKey ||= generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const store = memoryStore();
  await store.createMember({ name: 'owner', role: 'OWNER', githubUserId: '1001', githubLogin: 'owner', clorUserId: null, clorEmail: 'owner@clor.in', addedBy: null, email: 'owner@clor.in' });
  await store.createMember({ name: 'dev-engineer', role: 'ENGINEER', githubUserId: '1002', githubLogin: 'dev-engineer', clorUserId: null, clorEmail: null, addedBy: null });
  await store.createMember({ name: 'dev-viewer', role: 'VIEWER', githubUserId: '1003', githubLogin: 'dev-viewer', clorUserId: null, clorEmail: null, addedBy: null });
  const git = promisify(execFile);
  const cwd = new URL('../../../', import.meta.url);
  const { stdout: head } = await git('git', ['rev-parse', 'HEAD'], { cwd });
  const github = fakeGitHub(async (revision) => {
    const { stdout } = await git('git', ['ls-tree', '-r', '-l', '-z', revision], { cwd, maxBuffer: 4 * 1024 * 1024 });
    const entries = stdout.split('\0').flatMap((line) => {
      const match = /^100[0-7]+ blob [0-9a-f]+ +([0-9]+)\t(.+)$/s.exec(line);
      return match ? [{ path: match[2], size: Number(match[1]) }] : [];
    });
    return { paths: entries.map(({ path }) => path), sizes: Object.fromEntries(entries.map(({ path, size }) => [path, size])), truncated: false };
  }, head.trim(), async (revision, path) => {
    const { stdout } = await git('git', ['show', `${revision}:${path}`], { cwd, encoding: 'buffer', maxBuffer: 1024 * 1024 });
    return stdout;
  });
  createApp({ config, store, github, cloud: fakeCloud(), publicFetch: async () => new Response(null, { status: 200 }) }).listen(config.port, '127.0.0.1', () => console.log(`Console API, local preview with canned answers, on http://127.0.0.1:${config.port}. Password sign-in: owner@clor.in, setup code ${config.ownerSetupCode}`));
} else {
  const marker = new URL('./console-revision', import.meta.url);
  if (existsSync(marker)) config.consoleRevision = readFileSync(marker, 'utf8').trim();
  const missing = missingSettings(config);
  if (missing.length) {
    console.error(`The Console cannot start. Missing or too short: ${missing.join(', ')}`);
    process.exit(1);
  }
  // Only the isolated candidate uses this flag. Never serve its health route
  // until the application login has passed the same read-only check as psql.
  if (process.env.CONSOLE_RELEASE_CHECK === '1') {
    try {
      await checkReleaseDatabase(config.databaseUrl);
    } catch {
      console.error('Console database check failed. Verify the connection, migrations and service permissions.');
      process.exit(1);
    }
  }
  const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 4 });
  createApp({ config, store: pgStore(pool), github: githubOn(config) ? realGitHub(config) : offGitHub(), cloud: config.cloud === 'aws' ? awsCloud(config) : realCloud(config) }).listen(config.port, () => console.log(`Console API on port ${config.port}`));
}
