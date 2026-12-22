import { createSign } from 'node:crypto';

import type { Config } from './config.js';

export type Checks = 'GREEN' | 'RED' | 'RUNNING' | 'NONE';

export interface Pull {
  number: number;
  title: string;
  url: string;
  body: string;
  draft: boolean;
  branch: string;
  base: string;
  baseSha: string;
  crossRepository: boolean;
  review: 'APPROVED' | 'CHANGES_REQUESTED' | 'REVIEW_REQUIRED' | null;
  mergeable: 'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN';
  headSha: string;
  author: string;
  authorIsBot: boolean;
  additions: number;
  deletions: number;
  changedFiles: number;
  /** Paths changed. If `filesTruncated`, GitHub listed only the first hundred. */
  files: string[];
  filesTruncated: boolean;
  labels: string[];
  createdAt: string;
  pushedAt: string;
  checks: Checks;
}

export interface Run {
  id: number;
  workflow: string;
  event: string;
  status: string;
  conclusion: string | null;
  headSha: string;
  title: string;
  actor: string;
  createdAt: string;
  updatedAt: string;
  url: string;
}

export interface RunStep {
  job: string;
  name: string;
  status: string;
  conclusion: string | null;
}

export interface PendingDeployment {
  environmentId: number;
  environment: string;
  canApprove: boolean;
}

export interface ReleaseTag {
  name: string;
  sha: string;
  date: string;
  by: string;
  message: string;
}

export interface Waiting {
  commits: number;
  pulls: Array<{ number: number; title: string }>;
  files: string[];
  filesTruncated: boolean;
}

/**
 * Everything the Console asks of GitHub. Reads go as the GitHub App (its
 * installation on this one repository). Writes go as the signed-in person,
 * with their own token, so GitHub's record names a human and GitHub's own
 * rules for that human still apply.
 */
export interface RepositoryTree {
  paths: string[];
  sizes?: Record<string, number>;
  truncated: boolean;
}

export interface GitHub {
  authorizeUrl(state: string): string;
  exchangeCode(code: string): Promise<{ token: string; expiresAt: number }>;
  whoAmI(userToken: string): Promise<{ id: string; login: string }>;
  userByLogin(login: string): Promise<{ id: string; login: string } | null>;

  mainHead(): Promise<{ sha: string; treeSha: string; message: string; date: string }>;
  repositoryTree(treeSha: string): Promise<RepositoryTree>;
  repositoryFile(revision: string, path: string): Promise<Buffer>;
  openPulls(): Promise<Pull[]>;
  runs(workflow: string, opts?: { branch?: string; perPage?: number }): Promise<Run[]>;
  runSteps(runId: number): Promise<RunStep[]>;
  pendingDeployments(runId: number, userToken: string): Promise<PendingDeployment[]>;
  releaseTags(): Promise<ReleaseTag[]>;
  waitingSince(tag: string | null, head?: string): Promise<Waiting>;

  dispatch(userToken: string, workflow: string, inputs: Record<string, string>): Promise<void>;
  approveRun(userToken: string, runId: number, environmentIds: number[], comment: string): Promise<void>;
  addLabel(userToken: string, pull: number, label: string): Promise<void>;
  merge(userToken: string, pull: number, headSha: string): Promise<void>;
  close(userToken: string, pull: number, comment: string): Promise<void>;
}

/** Newest release first, by the tag's own date. */
export const sortNewestFirst = (tags: ReleaseTag[]) => [...tags].sort((a, b) => (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0));

/**
 * What is merged since the last release is only the record of that release
 * (its CHANGELOG.md entry, which lands by pull request afterwards): nothing
 * for customers is waiting.
 */
export const onlyReleaseRecord = (w: Waiting | null | undefined) => Boolean(w && !w.filesTruncated && w.files.length > 0 && w.files.every((f) => f === 'CHANGELOG.md'));

interface Comparison {
  total_commits: number;
  commits: { commit: { message: string } }[];
  files?: { filename: string }[];
}

// Proposal titles are clues for reviewers. Only the file comparison can establish a record-only change.
export function releaseComparison(comparison: Comparison): Waiting {
  const proposals = new Map<number, string>();
  for (const { commit } of comparison.commits) {
    const [first, ...body] = commit.message.split(/\r?\n/);
    const merge = /^Merge pull request #(\d+)\b/.exec(first);
    const squash = /^(.+) \(#(\d+)\)$/.exec(first);
    const number = Number(merge?.[1] ?? squash?.[2]);
    const title = merge ? body.find(line => line.trim()) || first : squash?.[1];
    if (title && Number.isSafeInteger(number) && number > 0) proposals.set(number, title);
  }
  const files = (comparison.files || []).map(f => f.filename);
  return {
    commits: comparison.total_commits,
    pulls: [...proposals].reverse().map(([number, title]) => ({ number, title })),
    files,
    filesTruncated: !comparison.files || files.length >= 300 || comparison.total_commits > comparison.commits.length,
  };
}

export class GitHubError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const API = 'https://api.github.com';
const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');

const PULLS_QUERY = `query($owner:String!,$repo:String!,$after:String){repository(owner:$owner,name:$repo){pullRequests(states:OPEN,first:60,after:$after,orderBy:{field:UPDATED_AT,direction:DESC}){
  totalCount pageInfo{hasNextPage endCursor}
  nodes{
  number title url bodyText isDraft baseRefName baseRefOid headRefName headRefOid isCrossRepository reviewDecision mergeable additions deletions changedFiles createdAt
  author{login __typename}
  labels(first:20){nodes{name}}
  files(first:100){totalCount nodes{path}}
  commits(last:1){nodes{commit{committedDate pushedDate statusCheckRollup{state}}}}
}}}}`;

const TAGS_QUERY = `query($owner:String!,$repo:String!){repository(owner:$owner,name:$repo){refs(refPrefix:"refs/tags/",query:"rel-",first:100,orderBy:{field:TAG_COMMIT_DATE,direction:DESC}){nodes{
  name target{__typename oid ... on Tag{message tagger{name date} target{oid}} ... on Commit{committedDate messageHeadline author{name}}}
}}}}`;

const rollup = (state: string | undefined): Checks =>
  state === 'SUCCESS' ? 'GREEN' : state === 'FAILURE' || state === 'ERROR' ? 'RED' : state === 'PENDING' || state === 'EXPECTED' ? 'RUNNING' : 'NONE';

// A changing list must never be mistaken for a complete set of open proposals.
type ProposalPage<T> = { totalCount: number; nodes: T[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } };
export async function readOpenProposals<T extends { number: number }>(read: (after?: string) => Promise<ProposalPage<T>>) {
  const result = new Map<number, T>();
  const cursors = new Set<string>();
  let after: string | undefined;
  let total: number | undefined;
  for (;;) {
    const { nodes, totalCount, pageInfo } = await read(after);
    total ??= totalCount;
    for (const item of nodes) {
      if (result.has(item.number)) throw new GitHubError(502, 'The open proposal list changed while loading. Check again.');
      result.set(item.number, item);
    }
    const cursor = pageInfo.endCursor;
    if (total !== totalCount || (pageInfo.hasNextPage
      ? !cursor || cursors.has(cursor) || !nodes.length || result.size >= total
      : result.size !== total)) throw new GitHubError(502, 'The open proposal list changed while loading. Check again.');
    if (!pageInfo.hasNextPage || !cursor) return [...result.values()];
    cursors.add(cursor);
    after = cursor;
  }
}

export function realGitHub(config: Config, fetcher: typeof fetch = fetch): GitHub {
  const g = config.github;
  const repo = `${API}/repos/${g.owner}/${g.repo}`;
  let installation: { token: string; expiresAt: number } | null = null;

  const appJwt = () => {
    const now = Math.floor(Date.now() / 1000);
    const head = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iat: now - 60, exp: now + 540, iss: g.appId })}`;
    return `${head}.${createSign('RSA-SHA256').update(head).sign(g.privateKey).toString('base64url')}`;
  };

  async function call(token: string, method: string, url: string, body?: unknown) {
    const res = await fetcher(url, {
      method,
      headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'clor-console', ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) {
      let message = `GitHub answered ${res.status}`;
      try {
        const j = (await res.json()) as { message?: string };
        if (j.message) message = `${message}: ${j.message}`;
      } catch {
        /* no body */
      }
      throw new GitHubError(res.status, message);
    }
    return res.status === 204 ? null : res.json();
  }

  async function appToken() {
    if (installation && installation.expiresAt - Date.now() > 120_000) return installation.token;
    const j = (await call(appJwt(), 'POST', `${API}/app/installations/${g.installationId}/access_tokens`)) as { token: string; expires_at: string };
    installation = { token: j.token, expiresAt: Date.parse(j.expires_at) };
    return installation.token;
  }
  const read = async (url: string) => call(await appToken(), 'GET', url);
  const graph = async (query: string, after?: string) => {
    const j = (await call(await appToken(), 'POST', `${API}/graphql`, { query, variables: { owner: g.owner, repo: g.repo, after } })) as { data?: any; errors?: Array<{ message: string }> };
    if (j.errors?.length || !j.data) throw new GitHubError(502, `GitHub answered: ${j.errors?.[0]?.message || 'no data'}`);
    return j.data.repository;
  };
  const toRun = (workflow: string) => (r: any): Run => ({
    id: r.id,
    workflow,
    event: r.event,
    status: r.status,
    conclusion: r.conclusion,
    headSha: r.head_sha,
    title: r.display_title || r.name || '',
    actor: r.triggering_actor?.login || r.actor?.login || '',
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    url: r.html_url,
  });

  return {
    authorizeUrl: (state) => `https://github.com/login/oauth/authorize?client_id=${encodeURIComponent(g.clientId)}&state=${encodeURIComponent(state)}&redirect_uri=${encodeURIComponent(`${config.apiOrigin}/api/auth/callback`)}`,

    async exchangeCode(code) {
      const res = await fetcher('https://github.com/login/oauth/access_token', {
        method: 'POST',
        headers: { accept: 'application/json', 'content-type': 'application/json' },
        body: JSON.stringify({ client_id: g.clientId, client_secret: g.clientSecret, code }),
        signal: AbortSignal.timeout(15000),
      });
      const j = (await res.json()) as { access_token?: string; expires_in?: number; error_description?: string };
      if (!j.access_token) throw new GitHubError(401, j.error_description || 'GitHub did not sign you in.');
      return { token: j.access_token, expiresAt: Date.now() + (j.expires_in ? j.expires_in * 1000 : 8 * 3600_000) };
    },

    async whoAmI(userToken) {
      const j = (await call(userToken, 'GET', `${API}/user`)) as { id: number; login: string };
      return { id: String(j.id), login: j.login };
    },

    async userByLogin(login) {
      try {
        const j = (await read(`${API}/users/${encodeURIComponent(login)}`)) as { id: number; login: string; type: string };
        return j.type === 'User' ? { id: String(j.id), login: j.login } : null;
      } catch (e) {
        if (e instanceof GitHubError && e.status === 404) return null;
        throw e;
      }
    },

    async mainHead() {
      const j = (await read(`${repo}/commits/main`)) as any;
      return { sha: j.sha, treeSha: j.commit.tree.sha, message: String(j.commit.message).split('\n')[0], date: j.commit.committer.date };
    },

    async repositoryTree(treeSha) {
      const j = (await read(`${repo}/git/trees/${encodeURIComponent(treeSha)}?recursive=1`)) as {
        tree: Array<{ path: string; type: string; mode: string; size?: number }>;
        truncated: boolean;
      };
      const blobs = j.tree.filter((entry) => entry.type === 'blob' && entry.mode !== '120000');
      return {
        paths: blobs.map(({ path }) => path),
        sizes: Object.fromEntries(blobs.flatMap(({ path, size }) => typeof size === 'number' ? [[path, size]] : [])),
        truncated: j.truncated,
      };
    },

    async repositoryFile(revision, path) {
      const encoded = path.split('/').map(encodeURIComponent).join('/');
      const file = (await read(`${repo}/contents/${encoded}?ref=${encodeURIComponent(revision)}`)) as { type?: string; encoding?: string; content?: string };
      if (file.type !== 'file' || file.encoding !== 'base64' || typeof file.content !== 'string') {
        throw new GitHubError(415, 'This file cannot be previewed.');
      }
      return Buffer.from(file.content, 'base64');
    },

    async openPulls() {
      const nodes = await readOpenProposals(async after => (await graph(PULLS_QUERY, after)).pullRequests);
      return nodes.map((p: any): Pull => {
        const last = p.commits.nodes[0]?.commit;
        return {
          number: p.number,
          title: p.title,
          url: p.url,
          body: String(p.bodyText || '').slice(0, 4000),
          draft: p.isDraft,
          branch: p.headRefName,
          base: p.baseRefName,
          baseSha: p.baseRefOid,
          crossRepository: p.isCrossRepository,
          review: p.reviewDecision,
          mergeable: p.mergeable,
          headSha: p.headRefOid,
          author: p.author?.login || 'ghost',
          authorIsBot: p.author?.__typename === 'Bot',
          additions: p.additions,
          deletions: p.deletions,
          changedFiles: p.changedFiles,
          files: p.files.nodes.map((f: any) => f.path),
          filesTruncated: p.files.totalCount > p.files.nodes.length || p.changedFiles > p.files.nodes.length,
          labels: p.labels.nodes.map((l: any) => l.name),
          createdAt: p.createdAt,
          pushedAt: last?.pushedDate || last?.committedDate || p.createdAt,
          checks: rollup(last?.statusCheckRollup?.state),
        };
      });
    },

    async runs(workflow, opts = {}) {
      const q = new URLSearchParams({ per_page: String(opts.perPage || 20) });
      if (opts.branch) q.set('branch', opts.branch);
      const j = (await read(`${repo}/actions/workflows/${workflow}/runs?${q}`)) as { workflow_runs: any[] };
      return j.workflow_runs.map(toRun(workflow));
    },

    async runSteps(runId) {
      const j = (await read(`${repo}/actions/runs/${runId}/jobs?per_page=30`)) as { jobs: any[] };
      return j.jobs.flatMap((job) => (job.steps || []).map((s: any): RunStep => ({ job: job.name, name: s.name, status: s.status, conclusion: s.conclusion })));
    },

    async pendingDeployments(runId, userToken) {
      const j = (await call(userToken, 'GET', `${repo}/actions/runs/${runId}/pending_deployments`)) as any[];
      return j.map((d) => ({ environmentId: d.environment.id, environment: d.environment.name, canApprove: Boolean(d.current_user_can_approve) }));
    },

    async releaseTags() {
      const r = await graph(TAGS_QUERY);
      /* GitHub's own order by tag date is not dependable (15 Nov 2026: the newest tag came back fourth), so it is sorted here. */
      return sortNewestFirst(r.refs.nodes.map((n: any): ReleaseTag =>
        n.target.__typename === 'Tag'
          ? { name: n.name, sha: n.target.target.oid, date: n.target.tagger?.date || '', by: n.target.tagger?.name || '', message: String(n.target.message || '').split('\n')[0] }
          : { name: n.name, sha: n.target.oid, date: n.target.committedDate, by: n.target.author?.name || '', message: n.target.messageHeadline || '' },
      )).slice(0, 20);
    },

    async waitingSince(tag, head = 'main') {
      if (!tag) return { commits: 0, pulls: [], files: [], filesTruncated: false };
      const comparison = await read(`${repo}/compare/${encodeURIComponent(tag)}...${encodeURIComponent(head)}?per_page=100`);
      return releaseComparison(comparison as Comparison);
    },

    async dispatch(userToken, workflow, inputs) {
      await call(userToken, 'POST', `${repo}/actions/workflows/${workflow}/dispatches`, { ref: 'main', inputs });
    },
    async approveRun(userToken, runId, environmentIds, comment) {
      await call(userToken, 'POST', `${repo}/actions/runs/${runId}/pending_deployments`, { environment_ids: environmentIds, state: 'approved', comment });
    },
    async addLabel(userToken, pull, label) {
      await call(userToken, 'POST', `${repo}/issues/${pull}/labels`, { labels: [label] });
    },
    async merge(userToken, pull, headSha) {
      const result = await call(userToken, 'PUT', `${repo}/pulls/${pull}/merge`, { sha: headSha, merge_method: 'merge' }) as { merged?: boolean } | null;
      if (result?.merged !== true) throw new GitHubError(409, 'GitHub did not confirm the merge. Check the proposal before trying again.');
    },
    async close(userToken, pull, comment) {
      await call(userToken, 'POST', `${repo}/issues/${pull}/comments`, { body: comment });
      await call(userToken, 'PATCH', `${repo}/pulls/${pull}`, { state: 'closed' });
    },
  };
}

/** Stands in when the GitHub settings are absent: every call says so, and the Console shows "Not connected". */
export function offGitHub(): GitHub {
  const off = async (): Promise<never> => {
    throw new GitHubError(503, 'GitHub is not connected to the Console yet.');
  };
  return {
    authorizeUrl: () => '',
    exchangeCode: off, whoAmI: off, userByLogin: off, mainHead: off, repositoryTree: off, repositoryFile: off, openPulls: off, runs: off, runSteps: off, pendingDeployments: off,
    releaseTags: off, waitingSince: off, dispatch: off, approveRun: off, addLabel: off, merge: off, close: off,
  };
}
