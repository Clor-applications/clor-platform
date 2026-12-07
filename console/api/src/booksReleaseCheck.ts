import type { Run, RunStep } from './github.js';

export const booksVerifyWorkflow = 'verify-live-books.yml';
export const booksVerifyRunPrefix = 'Verify live Books ';
export const isRevision = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{7,40}$/.test(value);
export const sameRevision = (a: string | null, b: string) => isRevision(a) && isRevision(b) && (a.startsWith(b) || b.startsWith(a));

const outcomes = {
  'Books check / Passed': ['PASSED', 'The QA account opened Sales Invoices and Books returned the invoice list.'],
  'Books check / Sign-in failed': ['FAILED', 'The QA account could not sign in to Books.'],
  'Books check / Invoice list failed': ['FAILED', 'The QA account signed in, but the Sales Invoices screen or its invoice list did not load.'],
  'Books check / QA setup unavailable': ['UNAVAILABLE', 'The dedicated QA account, company or sign-in setup could not be confirmed.'],
  'Books check / Unavailable': ['UNAVAILABLE', 'The runner could not complete the check or confirm the expected Books version.'],
} as const;

export type BooksCheck = {
  status: 'PASSED' | 'FAILED' | 'UNAVAILABLE' | 'PENDING';
  reason: string;
  at: number | null;
  revision: string | null;
  runId: number | null;
};

export const unavailable = (reason: string, revision: string | null = null, runId: number | null = null): BooksCheck =>
  ({ status: 'UNAVAILABLE', reason, revision, runId, at: null });

/** Use completed, trusted workflow markers. An old run for a redeployed revision cannot verify today's go-live. */
export function booksCheckResult(run: Run, steps: RunStep[], revision: string, liveAt?: number): BooksCheck {
  const job = liveAt === undefined ? 'verify' : 'release';
  const result = steps.find((step) =>
    step.job === job && step.status === 'completed' && step.conclusion === 'success' &&
    Object.hasOwn(outcomes, step.name) && Date.parse(step.completedAt || '') >= (liveAt ?? 0),
  );
  if (result) {
    const [status, reason] = outcomes[result.name as keyof typeof outcomes];
    return { status, reason, at: Date.parse(result.completedAt!), revision, runId: run.id };
  }

  const release = steps.find((step) => step.job === job && step.name === 'Release');
  const publishingThisRelease = liveAt === undefined ||
    (Date.parse(release?.startedAt || '') <= liveAt &&
      (release?.status === 'in_progress' || Date.parse(release?.completedAt || '') >= liveAt));
  if (run.status !== 'completed' && publishingThisRelease) {
    return { status: 'PENDING', reason: 'The release workflow has yet to report a result.', at: null, revision, runId: run.id };
  }
  return unavailable('No completed invoice-list check was recorded for this release.', revision, run.id);
}
