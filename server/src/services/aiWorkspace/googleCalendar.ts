import { createHash } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { DraftError } from './support.js';

const tokenUrl = 'https://oauth2.googleapis.com/token';
const scope = 'https://www.googleapis.com/auth/calendar.events';
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const stale = () => new DraftError(409, 'The schedule changed. Compare the times again.');
const unavailable = () => new DraftError(503, 'Could not verify Google Calendar. Check the connection and compare again.');

function configuration() {
  const calendar = process.env.OPS_GOOGLE_CALENDAR_ID?.trim();
  const email = process.env.OPS_GOOGLE_SERVICE_EMAIL?.trim();
  const key = process.env.OPS_GOOGLE_KEY_BASE64?.trim();
  if (!calendar || !/^[a-z0-9_.+-]+@group\.calendar\.google\.com$/i.test(calendar) ||
      !email || !/^[a-z0-9_.-]+@[a-z0-9.-]+\.iam\.gserviceaccount\.com$/i.test(email) || !key) return null;
  return { calendar, email, key };
}
export const hasDemoCalendar = () => Boolean(configuration());

export const syncInput = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('compare'), updatedAt: z.string().datetime() }),
  z.strictObject({ action: z.enum(['push', 'pull']), updatedAt: z.string().datetime(), review: z.string().regex(/^[0-9a-f]{64}$/) }),
]);
type Slot = { at: string; minutes: number };
type Booking = { id: string; updatedAt: Date; demoAt: Date; demoMinutes: number };
const eventSchema = z.object({
  id: z.string(), etag: z.string().regex(/^"[^"\r\n]+"$/), status: z.literal('confirmed'),
  start: z.object({ dateTime: z.string().datetime({ offset: true }) }),
  end: z.object({ dateTime: z.string().datetime({ offset: true }) }),
  extendedProperties: z.object({ private: z.object({ clorDemo: z.string() }) }),
  attendees: z.array(z.unknown()).max(0).optional(), attendeesOmitted: z.literal(false).optional(),
  recurringEventId: z.never().optional(), recurrence: z.never().optional(),
  eventType: z.literal('default').optional(),
});
const fields = 'id,etag,status,start,end,extendedProperties(private),attendees(self),attendeesOmitted,recurringEventId,recurrence,eventType';

async function accessToken(config: NonNullable<ReturnType<typeof configuration>>) {
  const assertion = jwt.sign({ scope }, Buffer.from(config.key, 'base64'), {
    issuer: config.email, audience: tokenUrl, algorithm: 'RS256', expiresIn: 300,
  });
  const response = await fetch(tokenUrl, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(6000),
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
  });
  if (!response.ok) throw unavailable();
  return z.object({ access_token: z.string().min(1) }).parse(await response.json()).access_token;
}

// This probe runs even when the CLOR agenda is empty. Request only the
// access role on the configured demo calendar. Never request event fields.
export async function verifyDemoCalendar() {
  const config = configuration();
  if (!config) throw new DraftError(503, 'Google Calendar is not configured.');
  const url = new URL('https://www.googleapis.com/calendar/v3/calendars/' + encodeURIComponent(config.calendar) + '/events');
  url.searchParams.set('fields', 'accessRole');
  url.searchParams.set('maxResults', '1');
  try {
    const token = await accessToken(config);
    const response = await fetch(url, { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(7000),
      headers: { Authorization: 'Bearer ' + token } });
    if (!response.ok) throw unavailable();
    const role = z.object({ accessRole: z.enum(['owner', 'writer', 'writerWithoutPrivateAccess', 'reader', 'freeBusyReader']) })
      .parse(await response.json()).accessRole;
    return { canSync: role === 'owner' || role === 'writer', checkedAt: new Date().toISOString() };
  } catch { throw unavailable(); }
}

// Only read one deterministic event. Never list personal calendars or accept a
// calendar, time, guest, URL or provider event ID from the browser.
export async function compareGoogleDemo(row: Booking, revision: string, operator: string) {
  const config = configuration();
  if (!config) throw new DraftError(503, 'Google Calendar is not configured.');
  const id = hash(['clor-demo', config.calendar, row.id]);
  const base = 'https://www.googleapis.com/calendar/v3/calendars/' + encodeURIComponent(config.calendar) + '/events';
  const local = { at: row.demoAt.toISOString(), minutes: row.demoMinutes };
  const token = await accessToken(config).catch(() => { throw unavailable(); });
  const call = async (method: 'GET' | 'PATCH' | 'POST', body?: object, etag?: string) => {
    const url = new URL(method === 'POST' ? base : base + '/' + id);
    url.searchParams.set('fields', fields);
    if (method !== 'GET') url.searchParams.set('sendUpdates', 'none');
    try {
      const response = await fetch(url, { method, redirect: 'error', signal: AbortSignal.timeout(7000),
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', ...(etag && { 'If-Match': etag }) },
        ...(body && { body: JSON.stringify(body) }) });
      if (method === 'GET' && response.status === 404) return null;
      if ([409, 410, 412].includes(response.status)) throw stale();
      if (!response.ok) throw unavailable();
      const parsed = eventSchema.safeParse(await response.json());
      if (!parsed.success || parsed.data.id !== id || parsed.data.extendedProperties.private.clorDemo !== id)
        throw new DraftError(409, 'Review this event in Google Calendar. Only individual CLOR demos without guests can sync.');
      const event = parsed.data;
      const start = Date.parse(event.start.dateTime);
      const minutes = (Date.parse(event.end.dateTime) - start) / 60000;
      if (start % 60000 || ![15, 30, 45, 60, 90, 120].includes(minutes))
        throw new DraftError(409, 'Use a supported demo duration and a whole-minute start in Google Calendar.');
      return { etag: event.etag, slot: { at: new Date(start).toISOString(), minutes } };
    } catch (e) {
      if (e instanceof DraftError) throw e;
      throw unavailable();
    }
  };
  const remote = await call('GET');
  const matches = (slot?: Slot) => slot?.at === local.at && slot.minutes === local.minutes;
  const review = hash([operator, revision, id, row.updatedAt, local, remote]);
  return {
    comparison: { review, local, google: remote?.slot ?? null, matches: matches(remote?.slot) },
    async push() {
      const times = { start: { dateTime: local.at }, end: { dateTime: new Date(+row.demoAt + local.minutes * 60000).toISOString() } };
      const saved = remote ? await call('PATCH', times, remote.etag) : await call('POST', {
        ...times, id, summary: 'CLOR demo · ' + id.slice(0, 6), visibility: 'private',
        extendedProperties: { private: { clorDemo: id } },
        reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 15 }] },
      });
      if (!matches(saved?.slot)) throw unavailable();
    },
  };
}
