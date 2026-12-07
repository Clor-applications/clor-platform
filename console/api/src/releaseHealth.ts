import type { Alarm } from './incidents.js';
import type { LogEvent } from './requestLookup.js';

export const RELEASE_WINDOW_MINUTES = 15;
export const RELEASE_WINDOW_MS = RELEASE_WINDOW_MINUTES * 60_000;
export const RELEASE_SETTLE_MS = 2 * 60_000;
export const RELEASE_LOG_RETENTION_MS = 30 * 86_400_000;
export const RELEASE_MIN_REQUESTS = 30;
export const RELEASE_ALARMS = ['clor-api-errors', 'clor-api-silent', 'clor-server-down'] as const;

export interface TrafficWindow {
  requests: number;
  errors: number;
  latencySamples: number;
  p95Ms: number | null;
}

export interface ReleaseTraffic {
  before: TrafficWindow;
  after: TrafficWindow;
  partial: boolean;
}

export function summarizeReleaseTraffic(events: LogEvent[], liveAt: number, partial: boolean): ReleaseTraffic {
  const windows = [
    { requests: 0, errors: 0, durations: [] as number[] },
    { requests: 0, errors: 0, durations: [] as number[] },
  ];
  for (const { timestamp, message } of events) {
    if (typeof timestamp !== 'number' || !Number.isFinite(timestamp) || timestamp < liveAt - RELEASE_WINDOW_MS || timestamp >= liveAt + RELEASE_WINDOW_MS || !message) continue;
    try {
      const request = JSON.parse(message)?.httpRequest;
      if (typeof request?.requestUrl !== 'string' || !request.requestUrl.startsWith('/api/') || request.requestMethod === 'OPTIONS') continue;
      const { status, latency } = request;
      if (!Number.isInteger(status) || status < 100 || status > 599) continue;
      const window = windows[timestamp < liveAt ? 0 : 1];
      window.requests++;
      if (status >= 500) window.errors++;
      if (typeof latency === 'string' && /^\d+(?:\.\d+)?s$/.test(latency)) {
        const ms = Math.round(Number(latency.slice(0, -1)) * 1000);
        if (Number.isSafeInteger(ms)) window.durations.push(ms);
      }
    } catch {
      // A malformed log line supplies no request evidence.
    }
  }
  const [before, after] = windows.map(({ requests, errors, durations }) => {
    durations.sort((a, b) => a - b);
    return { requests, errors, latencySamples: durations.length, p95Ms: durations[Math.ceil(durations.length * 0.95) - 1] ?? null };
  });
  return { before, after, partial };
}

type TrafficState = 'COLLECTING' | 'COMPLETE' | 'PARTIAL' | 'LOW_TRAFFIC' | 'UNAVAILABLE' | 'EXPIRED';

export function assessReleaseHealth({ liveAt, ready, alarms, traffic, at }: {
  liveAt: number | null;
  ready: boolean | null;
  alarms: Array<Alarm['state'] | null>;
  traffic: ReleaseTraffic | null;
  at: number;
}) {
  const compareAt = liveAt === null ? null : liveAt + RELEASE_WINDOW_MS + RELEASE_SETTLE_MS;
  let trafficState: TrafficState;
  if (liveAt === null) trafficState = 'UNAVAILABLE';
  else if (at - (liveAt - RELEASE_WINDOW_MS) >= RELEASE_LOG_RETENTION_MS) trafficState = 'EXPIRED';
  else if (compareAt !== null && at < compareAt) trafficState = 'COLLECTING';
  else if (!traffic) trafficState = 'UNAVAILABLE';
  else if (traffic.partial) trafficState = 'PARTIAL';
  else if ([traffic.before, traffic.after].some((window) => window.requests < RELEASE_MIN_REQUESTS)) trafficState = 'LOW_TRAFFIC';
  else trafficState = 'COMPLETE';

  const concerns: string[] = [];
  if (ready === false) concerns.push('The shared API is failing its readiness check.');
  if (alarms.includes('ALARM')) concerns.push('An API alarm is firing now.');

  let latencyComplete = false;
  if (trafficState === 'COMPLETE' && traffic) {
    const { before, after } = traffic;
    if (after.errors >= 3 && after.errors / after.requests - before.errors / before.requests >= 0.02) concerns.push('Server errors increased after the release.');
    const beforeLatency = before.p95Ms;
    const afterLatency = after.p95Ms;
    if (beforeLatency !== null && afterLatency !== null && before.latencySamples === before.requests && after.latencySamples === after.requests) {
      latencyComplete = true;
      if (afterLatency >= beforeLatency * 1.5 && afterLatency - beforeLatency >= 100) concerns.push('Slow requests took longer after the release.');
    }
  }
  const monitoringComplete = ready === true && alarms.every((state) => state === 'OK');
  const status = concerns.length ? 'ATTENTION'
    : trafficState === 'COLLECTING' ? 'MONITORING'
    : trafficState === 'COMPLETE' && latencyComplete && monitoringComplete ? 'VERIFIED'
    : 'UNAVAILABLE';

  return { status, trafficState, compareAt, concerns, latencyComplete };
}
