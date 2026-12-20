import type { Config } from './config.js';
import type { Alarm } from './incidents.js';
import { readReadiness, type Readiness } from './platformStatus.js';
import type { ReleaseTraffic } from './releaseHealth.js';
import type { RequestLookup, RequestWindow } from './requestLookup.js';

export interface ServiceState {
  serving: Array<{ revision: string; percent: number; since?: string; previousRevision?: string }>;
  /** Newest first. `tags` are the Cloud Run traffic tags on the revision, e.g. rel-1a2b3c4. */
  revisions: Array<{ name: string; createdAt: string; image: string; tags: string[] }>;
}

export interface PagesState {
  commit: string;
  createdAt: string;
  url: string;
}

/**
 * Everything the Console reads from Google Cloud and Cloudflare. Reads only:
 * its service account holds viewer roles and its Cloudflare token is
 * read-only, so there is nothing here that could change production even if
 * this code were wrong.
 */
export interface Cloud {
  alarms?(): Promise<Alarm[]>;
  explainRelease?(evidence: ReleaseAdviceEvidence): Promise<string>;
  releaseTraffic?(liveAt: number): Promise<ReleaseTraffic>;
  lookupRequest?(id: string, window: RequestWindow, at: number): Promise<RequestLookup>;
  service(name: string): Promise<ServiceState>;
  ready(): Promise<Readiness>;
  lastBackup(): Promise<{ status: string; endedAt: string } | null>;
  lastMigration(): Promise<{ ok: boolean; endedAt: string } | null>;
  pages(project: string): Promise<PagesState | null>;
}

export interface ReleaseAdviceEvidence {
  status: string;
  trafficState: string;
  readiness: boolean | null;
  concerns: string[];
  alarms: Array<{ id: string; state: Alarm['state'] | null }>;
  traffic: ReleaseTraffic | null;
  windowMinutes: number;
}

// A recent build or a preview does not establish publication. Only accept
// a successful deploy stage from the project's production deployment.
// https://developers.cloudflare.com/api/pages/methods/get/
export async function readPublishedPages(config: Config, projectName: string, fetcher: typeof fetch): Promise<PagesState | null> {
  const { accountId, token } = config.cloudflare;
  if (!accountId || !token) throw new Error('Cloudflare is not connected to the Console yet.');
  const res = await fetcher(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/pages/projects/${encodeURIComponent(projectName)}`, {
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`Cloudflare answered ${res.status}`);
  const response = await res.json() as { success: boolean; result?: { canonical_deployment?: {
    environment?: string; latest_stage?: { name: string; status: string }; created_on: string; url: string;
    deployment_trigger?: { metadata?: { commit_hash?: string } };
  } } };
  if (!response.success || !response.result) throw new Error('Cloudflare could not confirm the project.');
  const deployment = response.result.canonical_deployment;
  if (deployment?.environment !== 'production' || deployment.latest_stage?.name !== 'deploy' || deployment.latest_stage.status !== 'success') return null;
  return { commit: deployment.deployment_trigger?.metadata?.commit_hash || '', createdAt: deployment.created_on, url: deployment.url };
}

const short = (name: string) => name.split('/').pop() || name;

export function realCloud(config: Config, fetcher: typeof fetch = fetch): Cloud {
  const { project, region } = config.gcp;
  let token: { value: string; expiresAt: number } | null = null;

  async function gcpToken() {
    if (token && token.expiresAt - Date.now() > 60_000) return token.value;
    const res = await fetcher('http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token', { headers: { 'metadata-flavor': 'Google' }, signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw new Error(`Google Cloud gave no token (${res.status})`);
    const j = (await res.json()) as { access_token: string; expires_in: number };
    token = { value: j.access_token, expiresAt: Date.now() + j.expires_in * 1000 };
    return token.value;
  }
  async function gcp(url: string) {
    const res = await fetcher(url, { headers: { authorization: `Bearer ${await gcpToken()}` }, signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(`Google Cloud answered ${res.status}`);
    return res.json() as Promise<any>;
  }
  const run = `https://run.googleapis.com/v2/projects/${project}/locations/${region}`;

  return {
    async service(name) {
      const [svc, revs] = await Promise.all([gcp(`${run}/services/${name}`), gcp(`${run}/services/${name}/revisions?pageSize=15`)]);
      const statuses: any[] = svc.trafficStatuses || [];
      const tagsOf = (revision: string) => statuses.filter((t) => t.tag && short(t.revision || '') === revision).map((t) => t.tag as string);
      return {
        serving: statuses.filter((t) => (t.percent || 0) > 0).map((t) => ({ revision: short(t.revision || svc.latestReadyRevision || ''), percent: t.percent })).sort((a, b) => b.percent - a.percent),
        revisions: (revs.revisions || []).map((r: any) => ({ name: short(r.name), createdAt: r.createTime, image: r.containers?.[0]?.image || '', tags: tagsOf(short(r.name)) })),
      };
    },
    async ready() {
      const res = await fetcher(config.readyUrl, { signal: AbortSignal.timeout(10000) });
      return readReadiness(res);
    },
    async lastBackup() {
      const j = await gcp(`https://sqladmin.googleapis.com/v1/projects/${project}/instances/${config.gcp.sqlInstance}/backupRuns?maxResults=1`);
      const b = j.items?.[0];
      return b ? { status: b.status, endedAt: b.endTime || b.startTime } : null;
    },
    async lastMigration() {
      const j = await gcp(`${run}/jobs/${config.gcp.migrateJob}/executions?pageSize=1`);
      const e = j.executions?.[0];
      return e ? { ok: (e.succeededCount || 0) > 0 && !(e.failedCount > 0), endedAt: e.completionTime || e.createTime } : null;
    },
    pages: projectName => readPublishedPages(config, projectName, fetcher),
  };
}
