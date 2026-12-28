import { createHash } from 'node:crypto';
import { z } from 'zod';

import type { ServiceState } from './cloud.js';
import type { ReleaseTag, Run } from './github.js';
import type { AuditEvent } from './store.js';
import { DATABASES, type Readiness } from './platformStatus.js';

export const destinations = ['api', 'platform', 'books', 'console', 'consoleService', 'website', 'connector'] as const;
type Destination = typeof destinations[number];
const commit = z.string().regex(/^[a-f0-9]{40}$/);
const surface = (id: string) => ['books', 'console', 'website'].includes(id) ? id : 'platform';
type Host = { id: string; name: string; url: string };
type Observation = Host & { sha: string | null; status: 'OK' | 'UNAVAILABLE' | 'NO_VERSION' | 'ASSET' | 'WRONG_APP'; asset?: string };

// Fetch only the fixed public host and its own built entry module. Never forward a session,
// follow a redirect or request an arbitrary path from the HTML.
export async function inspectShell(host: Host, fetcher: typeof fetch): Promise<Observation> {
  const options = { redirect: 'manual', signal: AbortSignal.timeout(6000), headers: { 'cache-control': 'no-cache' } } as const;
  const failed = { ...host, sha: null, status: 'UNAVAILABLE' } as const;
  try {
    const response = await fetcher(host.url, options);
    if (response.status !== 200 || !response.headers.get('content-type')?.toLowerCase().startsWith('text/html')) return failed;
    const reader = response.body?.getReader();
    if (!reader) return failed;
    const decoder = new TextDecoder();
    let html = '';
    try {
      while (html.length < 96_000 && !html.includes('</head>')) {
        const chunk = await reader.read();
        if (chunk.done) break;
        html += decoder.decode(chunk.value.subarray(0, 96_000), { stream: true });
      }
    } finally { await reader.cancel(); }
    const head = html.split('</head>')[0];
    const stamp = /<meta\s+name=["']clor-release["']\s+content=["'](platform|books|website|console):([a-f0-9]{40})["']/i.exec(head);
    if (!stamp) return { ...failed, status: 'NO_VERSION' };
    if (stamp[1] !== surface(host.id)) return { ...failed, status: 'WRONG_APP' };
    const asset = /<script\s+[^>]*?\bsrc=["'](?:\.)?(\/assets\/(?:[\w-]+\/)*[\w.-]+\.js)["']/i.exec(head)?.[1];
    const seen = { ...host, sha: stamp[2], asset };
    if (!asset) return { ...seen, status: 'ASSET' };
    try {
      const entry = await fetcher(new URL(asset, host.url), {
        ...options, headers: { ...options.headers, range: 'bytes=0-511' },
      });
      const entryReader = entry.body?.getReader();
      if (!entryReader) return { ...seen, status: 'ASSET' };
      try {
        if ((entry.status === 200 || entry.status === 206) && /^(?:application|text)\/(?:javascript|ecmascript)(?:;|$)/i.test(entry.headers.get('content-type') || '')) {
          let prefix = '';
          while (prefix.length < 512 && !prefix.trim()) {
            const chunk = await entryReader.read();
            if (chunk.done) break;
            prefix += new TextDecoder().decode(chunk.value.subarray(0, 512));
          }
          if (prefix.trim() && !prefix.trimStart().startsWith('<')) return { ...seen, status: 'OK' };
        }
      } finally { await entryReader.cancel(); }
    } catch { /* Keep the version, but do not mark the site as working. */ }
    return { ...seen, status: 'ASSET' };
  } catch { return failed; }
}

export const decision = z.strictObject({
  target: commit, destination: z.enum(destinations), observation: z.string().regex(/^[a-f0-9]{64}$/),
  result: z.enum(['PASSED', 'FAILED', 'UNCHANGED', 'INCLUDE']), note: z.string().trim().min(5).max(500),
  check: z.enum(['SIGNED_IN', 'PUBLIC_SITE', 'PLAN']),
}).refine(d => d.check === (d.result === 'UNCHANGED' || d.result === 'INCLUDE' ? 'PLAN' : d.destination === 'website' ? 'PUBLIC_SITE' : 'SIGNED_IN'));

export type EvidenceInput = {
  consoleRevision?: string; target: string | null; tags: ReleaseTag[]; service: ServiceState | null; ready: Readiness | null;
  hosts: Observation[]; webRun: Run | null; platformBuilt: boolean; releaseRun: Run | null;
  checkedAt: number; history: AuditEvent[]; preview: boolean;
};

function apiRevision(service: ServiceState | null, tags: ReleaseTag[]) {
  const live = service?.serving;
  if (!live || live.length !== 1 || live[0].percent !== 100) return null;
  const revision = live[0].revision;
  const tag = service.revisions.find(r => r.name === revision)?.tags.find(t => /^rel-[a-f0-9]{7,40}$/.test(t));
  const version = tag?.slice(4) || revision;
  if (commit.safeParse(version).success) return version;
  if (!/^[a-f0-9]{7,39}$/.test(version)) return null;
  const refs = tags.filter(t => t.name === 'rel-' + version && t.sha.startsWith(version) && commit.safeParse(t.sha).success);
  return refs.length === 1 ? refs[0].sha : null;
}

export function releaseEvidence(input: EvidenceInput) {
  const { service, ready, tags, history, checkedAt, preview } = input;
  const target = commit.safeParse(input.target).success ? input.target : null;
  const active = apiRevision(service, tags);
  const consoleRevision = commit.safeParse(input.consoleRevision).data ?? null;
  const healthy = ready?.ok && ready.status === 200 && Object.keys(DATABASES).every(key => ready.checks?.[key as keyof typeof DATABASES] === true);
  const rows = destinations.map(id => {
    const hosts = input.hosts.filter(host => surface(host.id) === id);
    const versions = id === 'api' ? [active] : id === 'consoleService' ? [consoleRevision] : hosts.map(h => h.sha);
    const live = versions.length && versions.every(v => v === versions[0]) ? versions[0] : null;
    const fault = id === 'api' ? Boolean(ready && (!ready.ok || Object.values(ready.checks ?? {}).includes(false)))
      : hosts.some(h => ['ASSET', 'WRONG_APP'].includes(h.status));
    const known = Boolean(live && (id === 'api' ? healthy : hosts.every(h => h.status === 'OK')));
    const matched = Boolean(target && known && live === target);
    const mixed = new Set(versions.filter(Boolean)).size > 1;
    // A signed-in Console task exercises both builds. Never reuse a pass
    // after either side has changed, even if the other still matches.
    const context = id === 'api' ? [service?.serving, active, healthy]
      : id === 'console' ? [consoleRevision]
      : id === 'consoleService' ? input.hosts.filter(host => host.id === 'console') : null;
    const observation = createHash('sha256').update(JSON.stringify([id, target, hosts, context])).digest('hex');
    const events = history.filter(e => e.detail.destination === id && e.detail.preview === preview && e.target === target);
    const plan = events.find(e => e.detail.check === 'PLAN');
    const result = events.find(e => e.detail.check !== 'PLAN');
    const current = result?.detail.observation === observation && (!plan || events.indexOf(result) < events.indexOf(plan)) ? result : null;
    const excluded = plan?.detail.result === 'UNCHANGED' && plan.detail.observation === observation && !matched && !fault && !mixed;
    const status = excluded ? 'UNCHANGED' : fault ? 'FAULT' : !target ? 'UNKNOWN' : mixed ? 'MIXED' : !known ? 'UNKNOWN'
      : !matched ? 'DIFFERENT' : current?.detail.result === 'FAILED' ? 'FAILED' : current?.detail.result === 'PASSED' ? 'CHECKED' : 'CHECK';
    const run = id === 'api' || id === 'website' ? input.releaseRun : id === 'books' || (id === 'platform' && input.platformBuilt) ? input.webRun : null;
    return {
      id, live, status, observation, hosts, matched, checkedAt: id === 'connector' ? null : checkedAt,
      canLeave: Boolean(target && !matched && !fault && !mixed && (known || id === 'connector')),
      review: run?.headSha === target ? { url: run.url, status: run.status, conclusion: run.conclusion, at: run.updatedAt } : null,
      history: events.slice(0, 10).map(e => ({ at: e.at, actor: e.actor, result: e.detail.result, note: e.reason })),
    };
  });
  const required = rows.filter(r => r.status !== 'UNCHANGED');
  const anyLive = required.some(r => r.matched || r.hosts.some(h => h.sha === target && target));
  const status = !target ? 'UNKNOWN' : required.some(r => r.status === 'FAILED' || r.status === 'FAULT') ? 'FAILED'
    : anyLive && required.some(r => !r.matched) ? 'PARTIAL'
    : required.length && required.every(r => r.status === 'CHECKED') ? 'CHECKED'
    : anyLive ? 'CHECK' : 'UNCONFIRMED';
  return { target, rows, status, preview };
}
