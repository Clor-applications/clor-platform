import { addDaysIso, istDay } from '@ui/utils/dates';

export function callbackDate(start, minutes) {
  const end = start + minutes * 60000;
  if (!Number.isFinite(end)) return null;
  return new Date(addDaysIso(istDay(end), 1) + 'T00:00:00+05:30').toISOString();
}

const stamp = time => new Date(time).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');

// A personal calendar snapshot, never an invitation. Keep contact details,
// free text, attendees and notification addresses out of the calendar file.
export function demoCalendar({ id, demoAt, demoMinutes }, now = new Date()) {
  const start = Date.parse(demoAt);
  if (!Number.isFinite(start) || !Number.isInteger(demoMinutes) || demoMinutes < 1 || demoMinutes > 120 ||
    !/^[a-zA-Z0-9_-]{1,48}$/.test(id)) return null;
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//CLOR//Ops//EN', 'BEGIN:VEVENT',
    'UID:demo-' + id + '@ops.clor.in', 'DTSTAMP:' + stamp(now),
    'DTSTART:' + stamp(start), 'DTEND:' + stamp(start + demoMinutes * 60000),
    'SUMMARY:CLOR demo', 'CLASS:PRIVATE', 'BEGIN:VALARM', 'ACTION:DISPLAY',
    'DESCRIPTION:CLOR demo', 'TRIGGER:-PT15M', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR', '',
  ].join('\r\n');
}
