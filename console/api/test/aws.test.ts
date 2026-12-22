import { describe, expect, it } from 'vitest';
import { awsCloud, sign } from '../src/aws.js';
import { readConfig } from '../src/config.js';

const config = readConfig({ CONSOLE_CLOUD: 'aws', CONSOLE_AWS_STATE_DIR: '/state' } as NodeJS.ProcessEnv);
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

/** Stands in for the server's metadata service, ECR and RDS. Records what was asked. */
function fakeAws(over: Record<string, () => Response> = {}) {
  const asked: Array<{ url: string; headers: Record<string, string>; body?: string }> = [];
  const fetcher = (async (input: any, init: any = {}) => {
    const url = String(input);
    asked.push({ url, headers: init.headers || {}, body: init.body });
    for (const [part, answer] of Object.entries(over)) if (url.includes(part)) return answer();
    if (url.endsWith('/api/token')) return new Response('tok');
    if (url.endsWith('/security-credentials/')) return new Response('clor-ApiRole');
    if (url.includes('/security-credentials/clor-ApiRole')) return json({ AccessKeyId: 'AKIDEXAMPLE', SecretAccessKey: 'secret', Token: 'session', Expiration: new Date(Date.now() + 3600_000).toISOString() });
    if (url.includes('api.ecr.')) return json({ imageDetails: [{ imageTags: ['ad81ab7'], imagePushedAt: 1795400000 }, { imageTags: ['f0c108b'], imagePushedAt: 1795450000 }, { imagePushedAt: 1795460000 }] });
    if (url.includes('rds.')) return new Response(`<r><LatestRestorableTime>${new Date(Date.now() - 4 * 60_000).toISOString()}</LatestRestorableTime></r>`);
    return new Response('not found', { status: 404 });
  }) as typeof fetch;
  return { fetcher, asked };
}
const files = (f: Record<string, string>) => async (file: string) => {
  const name = file.split('/').pop()!;
  if (!(name in f)) throw new Error('ENOENT');
  return f[name];
};

describe('the Console on AWS', () => {
  // protects=releases are read from the image store, newest first, and the serving one from the server's own record
  it('lists the releases in the image store and names the one serving', async () => {
    const { fetcher, asked } = fakeAws();
    const cloud = awsCloud(config, fetcher, files({ 'serving.json': JSON.stringify({ tag: 'f0c108b' }) }));
    const s = await cloud.service('clor-api');
    expect(s.revisions.map((r) => r.name)).toEqual(['f0c108b', 'ad81ab7']); // the untagged image is not a release
    expect(s.revisions[0].tags).toEqual(['rel-f0c108b']);
    expect(s.serving).toEqual([{ revision: 'f0c108b', percent: 100 }]);
    const ecr = asked.find((a) => a.url.includes('api.ecr.ap-south-1'))!;
    expect(ecr.headers.authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/\d{8}\/ap-south-1\/ecr\/aws4_request, SignedHeaders=[a-z0-9;-]+, Signature=[0-9a-f]{64}$/);
    expect(ecr.headers['x-amz-security-token']).toBe('session');
    expect(ecr.headers).not.toHaveProperty('host');
  });

  // protects=a server that has released nothing through the script yet says "nothing serving", not an error
  it('says nothing is serving, and no migration is known, before the first release', async () => {
    const cloud = awsCloud(config, fakeAws().fetcher, files({}));
    expect((await cloud.service('clor-api')).serving).toEqual([]);
    expect(await cloud.lastMigration()).toBeNull();
  });

  it('uses the serving record as the time the API became active', async () => {
    const since = '2026-12-07T05:40:51Z';
    const good = awsCloud(config, fakeAws().fetcher, files({ 'serving.json': JSON.stringify({ tag: 'f0c108b', since, previousTag: 'ad81ab7' }) }));
    expect((await good.service('clor-api')).serving).toEqual([{ revision: 'f0c108b', percent: 100, since, previousRevision: 'ad81ab7' }]);
    const malformed = awsCloud(config, fakeAws().fetcher, files({ 'serving.json': JSON.stringify({ tag: 'f0c108b', since: 'unknown' }) }));
    expect((await malformed.service('clor-api')).serving[0]).not.toHaveProperty('since');
  });

  it('reads the last migration from the server record', async () => {
    const cloud = awsCloud(config, fakeAws().fetcher, files({ 'migration.json': JSON.stringify({ ok: false, endedAt: '2026-11-24T10:00:00Z' }) }));
    expect(await cloud.lastMigration()).toEqual({ ok: false, endedAt: '2026-11-24T10:00:00Z' });
  });

  // protects=backups that stopped arriving are not shown as "Backed up"
  it('calls the backup good only while the database can be restored to within the last hour', async () => {
    expect((await awsCloud(config, fakeAws().fetcher, files({})).lastBackup())?.status).toBe('SUCCESSFUL');
    const old = fakeAws({ 'rds.': () => new Response('<r><LatestRestorableTime>2026-11-01T00:00:00Z</LatestRestorableTime></r>') });
    expect((await awsCloud(config, old.fetcher, files({})).lastBackup())?.status).toBe('STALE');
  });

  it.each(['bad clock', '2099-01-01T00:00:00Z'])('does not claim a backup for an invalid recovery time (%s)', async at => {
    const invalid = fakeAws({ 'rds.': () => new Response(`<r><LatestRestorableTime>${at}</LatestRestorableTime></r>`) });
    expect(await awsCloud(config, invalid.fetcher, files({})).lastBackup()).toBeNull();
  });

  it('fails loudly when AWS refuses, so the Console says "Could not check"', async () => {
    const down = fakeAws({ 'api.ecr.': () => new Response('denied', { status: 403 }) });
    await expect(awsCloud(config, down.fetcher, files({})).service('clor-api')).rejects.toThrow('AWS answered 403');
  });

  it('follows empty CloudWatch pages and sends an exact request ID to the CLOR API log group', async () => {
    const at = Date.now();
    const requestId = 'demo:request-500';
    const pages = [json({ events: [], nextToken: 'next' }), json({ events: [{ timestamp: at - 10,
      message: JSON.stringify({ requestId, httpRequest: { requestMethod: 'GET', requestUrl: '/health', status: 200 } }),
    }] })];
    const { fetcher, asked } = fakeAws({ 'logs.': () => pages.shift()! });
    const result = await awsCloud(config, fetcher).lookupRequest!(requestId, '1h', at);
    expect(result).toMatchObject({ partial: false, matches: [{ operation: 'API health check', status: 200 }] });
    const sent = asked.filter(({ url }) => url.startsWith('https://logs.'));
    expect(sent).toHaveLength(2);
    expect(sent[0].headers['x-amz-target']).toBe('Logs_20140328.FilterLogEvents');
    expect(sent[0].headers.authorization).toContain('/ap-south-1/logs/aws4_request');
    expect(JSON.parse(sent[0].body!)).toEqual({ logGroupName: 'clor/api', startTime: at - 3_600_000,
      endTime: at, limit: 30, filterPattern: '{ $.requestId = "demo:request-500" }' });
    expect(JSON.parse(sent[1].body!).nextToken).toBe('next');
  });

  it('queries both traffic intervals and treats a repeating CloudWatch token as incomplete', async () => {
    const liveAt = Date.now();
    const log = (offset: number, requestUrl = '/api/orgs/private/invoices') => ({ timestamp: liveAt + offset,
      message: JSON.stringify({ orgId: 'private', httpRequest: { requestUrl, status: offset < 0 ? 200 : 503, latency: '0.214s' } }) });
    const pages = [json({ events: [log(-1), log(-900_001)], nextToken: 'next' }), json({ events: [log(0), log(900_000), log(3, '/ready')], nextToken: 'next' })];
    const { fetcher, asked } = fakeAws({ 'logs.': () => pages.shift()! });
    const result = await awsCloud(config, fetcher).releaseTraffic!(liveAt);
    expect(result).toEqual({ partial: true, before: { requests: 1, errors: 0, latencySamples: 1, p95Ms: 214 },
      after: { requests: 1, errors: 1, latencySamples: 1, p95Ms: 214 } });
    expect(JSON.parse(asked.find(({ url }) => url.includes('logs.'))!.body!)).toMatchObject({
      logGroupName: 'clor/api', startTime: liveAt - 900_000, endTime: liveAt + 899_999,
    });
  });

  // protects=the signature AWS checks: this is AWS's own published example (GET iam ListUsers, 20150830)
  it('signs a request the way AWS documents', () => {
    const h = sign({
      method: 'GET',
      url: 'https://iam.amazonaws.com/?Action=ListUsers&Version=2010-05-08',
      service: 'iam',
      region: 'us-east-1',
      headers: { 'content-type': 'application/x-www-form-urlencoded; charset=utf-8' },
      body: '',
      keys: { accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY', token: '' },
      now: new Date('2015-08-30T12:36:00Z'),
    });
    expect(h.authorization).toBe('AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/iam/aws4_request, SignedHeaders=content-type;host;x-amz-date, Signature=5d672d79c15b13162d9279b0855cfba6789a8edb4c82c400e06b5924a6f2b5d7');
  });
});

describe('web publication evidence', () => {
  const project = { ...config, cloudflare: { ...config.cloudflare, accountId: 'account', token: 'example' } };
  const published = { environment: 'production', latest_stage: { name: 'deploy', status: 'success' },
    deployment_trigger: { metadata: { commit_hash: 'ab23456' } }, created_on: '2026-12-19T10:00:00Z', url: 'https://example.test' };
  // protects=only confirmed production deployments count; fails_when=a preview or unfinished stage looks published; no_claim=sample provider responses
  it.each([null, { ...published, environment: 'preview' }, { ...published, latest_stage: undefined },
    { ...published, latest_stage: { name: 'deploy', status: 'failure' } }, { ...published, latest_stage: { name: 'build', status: 'success' } },
  ])('ignores unconfirmed publication %#', async deployment => {
    const { fetcher } = fakeAws({ 'api.cloudflare.com/': () => json({ success: true, result: { canonical_deployment: deployment, latest_deployment: published } }) });
    expect(await awsCloud(project, fetcher).pages('example')).toBeNull();
  });

  it('reads the production version even when the latest build has a different version', async () => {
    const { fetcher, asked } = fakeAws({ 'api.cloudflare.com/': () => json({ success: true, result: { canonical_deployment: published, latest_deployment: {} } }) });
    expect(await awsCloud(project, fetcher).pages('example')).toEqual({ commit: 'ab23456', createdAt: published.created_on, url: published.url });
    expect(asked[0].url).toBe('https://api.cloudflare.com/client/v4/accounts/account/pages/projects/example');
  });
});
