import { NOTICE_EVENT, onPeopleEvent } from '../people/outbox.js';
import { forwardEvent, type PlatformEventName } from './bus.js';

/**
 * People's outbox lives in People's own database, so its events cannot be
 * written in a platform transaction. They are forwarded instead: People's
 * worker calls this like any consumer and marks its event delivered only after
 * the platform row is in, so a crash between the two forwards again, and the
 * unique source key keeps one row. Leave and attendance notices stay inside
 * People (they are not a catalogue event).
 */
let stop: (() => void) | null = null;

export function forwardPeopleEvents() {
  if (stop) return stop;
  const off = onPeopleEvent('*', async (e) => {
    if (e.name === NOTICE_EVENT) return;
    await forwardEvent(`people:${e.eventId}`, { accountId: e.accountId, orgId: e.orgId, correlationId: e.correlationId }, e.name as PlatformEventName, e.data, e.employeeId, new Date(e.occurredAt));
  });
  stop = () => {
    off();
    stop = null;
  };
  return stop;
}
