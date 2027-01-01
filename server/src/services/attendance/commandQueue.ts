import { biometricPolicy } from './biometrics.js';
import { templateCommands } from './adms.js';
import { readerIdMatcher } from './readerIds.js';
import { peoplePrisma, peopleWrite } from '../../utils/peoplePrisma.js';
import type { Prisma } from '../../generated/people/index.js';

// References are useful only while both the stored template and the current
// site assignment still belong to this employee. Never replay a legacy payload.
async function resolveTransfer(next: { orgId: string; deviceId: string; command: string; sequence: number }) {
  const ref = /\tTemplateRef=([^\t]+)\tOwner=([^\t]+)$/.exec(next.command);
  if (!ref) return null;
  const [, id, employeeId] = ref;
  const { orgId } = next;
  if (!(await biometricPolicy(orgId, employeeId)).allows(employeeId)) return null;
  const stored = await peoplePrisma.biometricTemplate.findFirst({ where: { orgId, id, employeeId, retiredAt: null } });
  const reader = await peoplePrisma.attendanceDevice.findFirst({ where: { orgId, id: next.deviceId, isActive: true } });
  if (!stored || !reader) return null;
  const pin = / (?:PIN|Pin)=([^\t]+)/.exec(next.command)?.[1];
  if (!pin) return null;
  const person = (await readerIdMatcher(orgId))(pin, reader.areaId);
  if (person?.id !== employeeId || (person.areaId && reader.areaId && person.areaId !== reader.areaId)) return null;
  return templateCommands({ ...stored, pin }, reader).find((c) => c.seq === next.sequence)?.command ?? null;
}

/**
 * The next waiting command for a reader, taken for sending: oldest first, and claimed only while it is still
 * PENDING. HR can cancel a waiting command, and a reader can ask twice at once (a retry, two server instances);
 * the claim is what decides. A command cancelled, or taken by the other request, between the read and the claim
 * is passed over for the next one, so a cancelled command never reaches the reader and none is sent twice.
 */
export async function claimNextCommand(where: Prisma.DeviceCommandWhereInput, now = new Date()) {
  for (let tries = 0; tries < 5; tries++) {
    const next = await peoplePrisma.deviceCommand.findFirst({ where: { ...where, status: 'PENDING' }, orderBy: [{ sequence: 'asc' }, { id: 'asc' }] });
    if (!next) return null;
    const transfer = next.command.includes('\tTemplateRef=') || /^DATA UPDATE (FINGERTMP|FACE|BIODATA|USERPIC) /i.test(next.command);
    const claim = async () => {
      const command = transfer ? await resolveTransfer(next) : next.command;
      const pending = { id: next.id, status: 'PENDING', command: next.command };
      if (!command) {
        await peoplePrisma.deviceCommand.updateMany({
          where: pending, data: { status: 'CANCELLED', doneAt: now, command: '[cancelled biometric transfer]', lastError: 'Biometric transfer no longer authorised.' },
        });
        return null;
      }
      const taken = await peoplePrisma.deviceCommand.updateMany({ where: pending, data: { status: 'SENT', sentAt: now, attempts: { increment: 1 } } });
      return taken.count ? { ...next, command } : null;
    };
    const claimed = transfer ? await peopleWrite(next.orgId, claim) : await claim();
    if (claimed) return claimed;
  }
  /* Lost the claim every time: the reader asks again in a few seconds. */
  return null;
}

/**
 * A reader's answer settles a command only while it is still out with the reader on the attempt that was read:
 * SENT, with the same attempt count. A late or repeated answer (the command was re-queued and sent again, or an
 * earlier answer already settled it) changes nothing, so it cannot overwrite a newer result. Returns whether this
 * answer was the one that settled it.
 */
export async function settleCommand(
  cmd: { id: number; attempts: number },
  data: { status: 'DONE' | 'FAILED'; returnCode: number; lastError: string | null },
  now = new Date(),
) {
  const done = await peoplePrisma.deviceCommand.updateMany({
    where: { id: cmd.id, status: 'SENT', attempts: cmd.attempts },
    data: { ...data, doneAt: now },
  });
  return done.count > 0;
}
