// Same format as the customer API's X-Request-Id (server/src/utils/log.ts).
export const REQUEST_ID = /^[A-Za-z0-9._:-]{8,80}$/;
export const REQUEST_WINDOWS = ['1h', '24h', '7d'] as const;
export type RequestWindow = typeof REQUEST_WINDOWS[number];
export const REQUEST_WINDOW_MS: Record<RequestWindow, number> = { '1h': 3600_000, '24h': 86_400_000, '7d': 604_800_000 };
const RELEASE = /^rel-[0-9a-f]{7}$/;
const METHODS = new Set(['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'HEAD', 'OPTIONS']);

export interface RequestSummary {
  at: number;
  operation: string;
  method: string;
  status: number;
  durationMs: number | null;
  release: string | null;
}

export interface RequestLookup {
  matches: RequestSummary[];
  partial: boolean;
}

export interface LogEvent {
  timestamp: number;
  message: string;
}

// Use fixed labels. A URL segment, query string, error message, or any other
// field from a log line can contain customer data and never leaves this parser.
function operationFor(url: unknown, method: string) {
  const path = typeof url === 'string' ? url.split(/[?#]/, 1)[0] : '';
  if (/^\/api\/orgs\/[^/]+\/invoices(?:\/|$)/.test(path)) {
    return method === 'POST' ? 'Create Books invoice' : method === 'PATCH' ? 'Update Books invoice' : 'Books invoices';
  }
  if (/^\/api\/(?:orgs\/[^/]+\/)?(?:attendance|time-clock)(?:\/|$)/.test(path)) return 'Attendance';
  if (/^\/api\/(?:orgs\/[^/]+\/)?(?:payroll|pay-runs)(?:\/|$)/.test(path)) return 'Payroll';
  if (/^\/api\/(?:orgs\/[^/]+\/)?(?:people|employees)(?:\/|$)/.test(path)) return 'People';
  if (/^\/api\/(?:account\/)?(?:auth|session)(?:\/|$)/.test(path)) return 'Sign-in or session';
  if (/^\/(?:api\/)?(?:health|ready)$/.test(path)) return 'API health check';
  return 'CLOR API request';
}

export function summarizeRequests(events: LogEvent[], requestId: string): RequestSummary[] {
  const rows = events.flatMap(({ message, timestamp }) => {
    if (!Number.isSafeInteger(timestamp) || timestamp < 0) return [];
    try {
      const row = JSON.parse(message);
      return row?.requestId === requestId ? [{ row, timestamp }] : [];
    } catch {
      return [];
    }
  });
  const completions = rows.filter(({ row }) => row.httpRequest);
  const releases = rows.flatMap(({ row, timestamp }) => {
    const context = row.serviceContext;
    return context?.service === 'clor-api' && typeof context.version === 'string' && RELEASE.test(context.version)
      ? [{ timestamp, release: context.version as string, request: row.context?.httpRequest }] : [];
  });
  return completions.flatMap(({ row, timestamp }) => {
    const request = row.httpRequest;
    if (!request || !METHODS.has(request.requestMethod) || !Number.isInteger(request.status) || request.status < 100 || request.status > 599) return [];
    const durationMs = typeof request.latency === 'string' && /^\d{1,8}(?:\.\d{1,6})?s$/.test(request.latency)
      ? Math.round(Number(request.latency.slice(0, -1)) * 1000) : null;
    const candidates = releases.filter((entry) => entry.request?.method === request.requestMethod && entry.request?.url === request.requestUrl
      && entry.timestamp <= timestamp && timestamp - entry.timestamp <= 10_000);
    const repeated = completions.some((entry) => entry.timestamp !== timestamp && Math.abs(entry.timestamp - timestamp) <= 10_000
      && entry.row.httpRequest.requestMethod === request.requestMethod && entry.row.httpRequest.requestUrl === request.requestUrl);
    const linked = new Set(candidates.map(({ release }) => release));
    const ownRelease = row.serviceContext?.service === 'clor-api' && typeof row.serviceContext.version === 'string'
      && RELEASE.test(row.serviceContext.version) ? row.serviceContext.version as string : null;
    return [{ at: timestamp, operation: operationFor(request.requestUrl, request.requestMethod), method: request.requestMethod as string,
      status: request.status as number, durationMs, release: ownRelease || (!repeated && linked.size === 1 ? [...linked][0] : null) }];
  }).sort((a, b) => b.at - a.at);
}
