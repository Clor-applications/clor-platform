import type { RequestSummary } from './requestLookup.js';

export const ALARMS = {
  'clor-api-errors': { title: 'API errors are elevated', area: 'CLOR API', firstCheck: 'Check recent API errors by request ID and compare when they started with the last release.' },
  'clor-api-silent': { title: 'API logs have stopped', area: 'CLOR API', firstCheck: 'Check whether the public API responds and whether background jobs are still running.' },
  'clor-server-down': { title: 'API server health check failed', area: 'API server', firstCheck: 'Check the public API and the server status to see whether customers are affected.' },
  'clor-server-busy': { title: 'API server load is high', area: 'API server', firstCheck: 'Compare server load and request volume with the same time before the alert.' },
  'clor-db-busy': { title: 'Database load is high', area: 'Shared database', firstCheck: 'Check recent query load and look for a job or release at the time the load rose.' },
  'clor-db-disk-low': { title: 'Database storage is low', area: 'Shared database', firstCheck: 'Check how quickly free storage is falling and whether storage autoscaling has room to grow.' },
  'clor-db-memory-low': { title: 'Database memory is low', area: 'Shared database', firstCheck: 'Compare free memory with database connections and query load before changing capacity.' },
  'clor-db-connections-high': { title: 'Database connections are high', area: 'Shared database', firstCheck: 'Check which apps or jobs opened connections and whether the count is still rising.' },
} as const;

export type AlarmId = keyof typeof ALARMS;
export interface Alarm {
  id: AlarmId;
  state: 'OK' | 'ALARM' | 'INSUFFICIENT_DATA';
  changedAt: number | null;
}

export const INCIDENT_STEPS = ['OPEN', 'INVESTIGATING', 'FIX_IN_PROGRESS', 'VERIFIED'] as const;
export type IncidentStep = typeof INCIDENT_STEPS[number];
export interface IncidentEvent {
  step: IncidentStep;
  at: number;
  actor: string;
  note?: string;
  recoveredAt?: number;
  reviewedTickets?: string[];
}

export interface RequestEvidence {
  kind: 'REQUEST';
  at: number;
  actor: string;
  requestId: string;
  request: RequestSummary;
}

export interface SupportEvidence {
  kind: 'SUPPORT';
  at: number;
  actor: string;
  code: string;
  app: string | null;
  reportedAt: number;
  symptom: string;
  requestId: string | null;
}

// The opener remains part of the record. Only a personal acknowledgement
// identifies the current contact, independently of who recorded progress.
export interface IncidentContact {
  kind: 'CONTACT';
  memberId: string;
  actor: string;
  at: number;
  nextAt: number;
}

export interface Incident {
  id: string;
  alarmId: AlarmId;
  detectedAt: number;
  owner: string;
  step: IncidentStep;
  events: Array<IncidentEvent | RequestEvidence | SupportEvidence | IncidentContact>;
}

// Reports are appended in order. Compare the exact list reviewed on screen,
// including when another report arrives during the service check.
export function ticketsMatch(incident: Incident, reviewed: string[] = []) {
  const linked = incident.events.flatMap(event => 'kind' in event && event.kind === 'SUPPORT' ? [event.code] : []);
  return linked.length === reviewed.length && linked.every((code, index) => reviewed[index] === code);
}

export function readAlarms(raw: unknown): Alarm[] {
  const response = raw as { MetricAlarms?: Array<{ AlarmName?: string; StateValue?: Alarm['state']; StateTransitionedTimestamp?: number }> } | null;
  if (!Array.isArray(response?.MetricAlarms)) throw new Error('AWS did not return metric alarms');
  return response.MetricAlarms.flatMap(({ AlarmName, StateValue, StateTransitionedTimestamp }) => {
    if (!AlarmName || !Object.hasOwn(ALARMS, AlarmName) || !StateValue || !['OK', 'ALARM', 'INSUFFICIENT_DATA'].includes(StateValue)) return [];
    const changedAt = typeof StateTransitionedTimestamp === 'number' && Number.isFinite(StateTransitionedTimestamp)
      ? Math.round(StateTransitionedTimestamp * 1000) : null;
    return [{ id: AlarmName as AlarmId, state: StateValue, changedAt }];
  });
}
