import { peoplePrisma } from '../../utils/peoplePrisma.js';
import { inScope, type TeamScope } from '../people/scope.js';
import { ISO_DATE } from './days.js';
import { PUNCH_ON_DECIDED, reasonsOf } from './trust.js';

/**
 * Sort keys by what they name, in this company and inside the caller's team:
 * `live` is an item still to settle; `gone` is one that exists but was fixed
 * at its source since (the day was corrected in Records, the request decided,
 * the reader problem closed), so there is nothing left to settle. Anything else
 * (another team's person, another company's record, a made-up key) is in
 * neither. Reader IDs and reader problems belong to no team, so only a
 * company-wide role may change them.
 */
export async function sortExceptionKeys(orgId: string, scope: TeamScope, keys: string[]) {
  const live = new Set<string>();
  const gone = new Set<string>();
  const put = (key: string, still: boolean) => (still ? live : gone).add(key);
  const parts = keys.map((key) => ({ key, kind: key.split(':')[0], rest: key.split(':').slice(1) }));
  const ofKind = (...k: string[]) => parts.filter((p) => k.includes(p.kind));
  const person = (id: string | null | undefined) => Boolean(id) && inScope(scope, id as string);
  const chunks = <T,>(list: T[]) => Array.from({ length: Math.ceil(list.length / 5000) }, (_, i) => list.slice(i * 5000, i * 5000 + 5000));
  /* A day of one person's record: still to settle while the day still shows it. */
  for (const c of chunks(ofKind('MISSING_OUT', 'OVERTIME', 'READER_ON_MANUAL'))) {
    const rows = await peoplePrisma.attendanceRecord.findMany({ where: { orgId, id: { in: c.map((p) => p.rest[0]) } }, select: { id: true, employeeId: true, checkIn: true, checkOut: true, overtimeMinutes: true, overtimeApproved: true, trust: true, trustReasons: true } });
    const byId = new Map(rows.map((r) => [r.id, r]));
    for (const p of c) {
      const r = byId.get(p.rest[0]);
      if (!r || !person(r.employeeId)) continue;
      if (p.kind === 'MISSING_OUT') put(p.key, Boolean(r.checkIn && !r.checkOut));
      else if (p.kind === 'OVERTIME') put(p.key, r.overtimeMinutes > 0 && !r.overtimeApproved);
      else put(p.key, r.trust === 'MANUAL' && reasonsOf(r.trustReasons).some((x) => x.code === PUNCH_ON_DECIDED));
    }
  }
  /* A working day with nothing on it: the person, a valid date, and still no record that day. */
  for (const c of chunks(ofKind('NO_RECORD').filter((p) => ISO_DATE.test(p.rest[1] || '')))) {
    const who = [...new Set(c.map((p) => p.rest[0]))];
    const there = new Set((await peoplePrisma.employee.findMany({ where: { orgId, id: { in: who } }, select: { id: true } })).map((r) => r.id));
    const days = new Set((await peoplePrisma.attendanceRecord.findMany({ where: { orgId, employeeId: { in: who }, date: { in: [...new Set(c.map((p) => p.rest[1]))] } }, select: { employeeId: true, date: true } })).map((r) => `${r.employeeId}:${r.date}`));
    for (const p of c) if (there.has(p.rest[0]) && person(p.rest[0])) put(p.key, !days.has(`${p.rest[0]}:${p.rest[1]}`));
  }
  for (const [kind, model] of [['CORRECTION', peoplePrisma.attendanceRequest], ['LEAVE', peoplePrisma.leaveRequest]] as const) {
    for (const c of chunks(ofKind(kind))) {
      const rows = await (model as any).findMany({ where: { orgId, id: { in: c.map((p) => p.rest[0]) } }, select: { id: true, employeeId: true, status: true } });
      const byId = new Map<string, { employeeId: string; status: string }>(rows.map((r: any) => [r.id, r]));
      for (const p of c) {
        const r = byId.get(p.rest[0]);
        if (r && person(r.employeeId)) put(p.key, r.status === 'PENDING');
      }
    }
  }
  const clash = ofKind('SHIFT_CLASH');
  if (clash.length) {
    const rows = await peoplePrisma.temporarySchedule.findMany({ where: { orgId, id: { in: clash.flatMap((p) => p.rest.slice(0, 2)) } }, select: { id: true, employeeId: true } });
    const byId = new Map(rows.map((r) => [r.id, r.employeeId]));
    for (const p of clash) if (p.rest.length === 2 && byId.get(p.rest[0]) === byId.get(p.rest[1]) && person(byId.get(p.rest[0]))) put(p.key, true);
  }
  if (scope.all) {
    const alerts = ofKind('READER');
    if (alerts.length) {
      const rows = await peoplePrisma.readerAlert.findMany({ where: { orgId, id: { in: alerts.map((p) => p.rest[0]) } }, select: { id: true, resolvedAt: true } });
      const byId = new Map(rows.map((r) => [r.id, r]));
      for (const p of alerts) if (byId.has(p.rest[0])) put(p.key, !byId.get(p.rest[0])!.resolvedAt);
    }
    const pins = ofKind('UNMATCHED');
    if (pins.length) {
      const asked = pins.map((p) => p.rest.join(':'));
      const seen = await peoplePrisma.devicePunch.groupBy({ by: ['pin'], where: { orgId, pin: { in: asked } }, _count: { _all: true } });
      const unmatched = new Set((await peoplePrisma.devicePunch.groupBy({ by: ['pin'], where: { orgId, employeeId: null, pin: { in: asked } } })).map((r) => r.pin));
      const known = new Set(seen.map((r) => r.pin));
      for (const p of pins) if (known.has(p.rest.join(':'))) put(p.key, unmatched.has(p.rest.join(':')));
    }
  }
  return { live, gone };
}
