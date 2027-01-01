import { todayIst } from '../../utils/istDate.js';
import { hasLegalHold, lockPreservation } from '../people/preservation.js';
import { peoplePrisma, peopleWrite } from '../../utils/peoplePrisma.js';
import { decryptSecret, encryptSecret } from '../mailer.js';

/**
 * Fingerprints and faces under the DPDP Act, strictly.
 *
 * Readers keep their own templates; that is how a reader recognises a finger.
 * CLOR keeping a COPY — to put a person enrolled at one gate onto every other
 * gate — is a separate processing of biometric data, so it is:
 *  - off unless the company switches it on, and the admin who does records
 *    that employees were told and agreed (AttendanceSettings.biometricCopy);
 *  - only after an individual grant, until withdrawal or retirement;
 *  - never for anyone under 18 (DPDP s.9: no processing that could harm a
 *    child without verifiable parental consent, which CLOR does not collect);
 *  - retired on departure, withdrawal or company disablement. A hold
 *    delays deletion without permitting further use.
 * Companies that had copies before this rule: they are not used, and are
 * deleted after BIOMETRIC_GRACE_UNTIL unless the company switches copying on.
 */
export const BIOMETRIC_GRACE_UNTIL = '2026-11-18';

const SEALED = 'enc:';
export const sealTemplate = (data: string) => (data.startsWith(SEALED) ? data : `${SEALED}${encryptSecret(data)}`);
export const openTemplate = (data: string) => (data.startsWith(SEALED) ? decryptSecret(data.slice(SEALED.length)) : data);

/** Under 18 on the given day, from a YYYY-MM-DD date of birth. Unknown is not a child. */
export function isMinor(dateOfBirth: string | null | undefined, today = todayIst()) {
  if (!dateOfBirth || !/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth)) return false;
  const eighteenth = `${Number(dateOfBirth.slice(0, 4)) + 18}${dateOfBirth.slice(4)}`;
  return eighteenth > today;
}

// An unknown age is not positive evidence of adulthood.
export function verifiedAdult(dob: string | null | undefined, today = todayIst()) {
  if (!dob || !/^\d{4}-\d{2}-\d{2}$/.test(dob) || dob.startsWith('0000')) return false;
  const date = new Date(dob + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === dob && !isMinor(dob, today);
}

// Never cache a grant across requests or API instances.
export async function biometricPolicy(orgId: string, employeeId?: string) {
  const settings = await peoplePrisma.attendanceSettings.findUnique({ where: { orgId }, select: { biometricCopy: true } });
  const copy = Boolean(settings?.biometricCopy);
  const people = copy ? await peoplePrisma.employee.findMany({
    where: { orgId, id: employeeId, status: { not: 'LEFT' }, biometricOptOutAt: null, biometricConsentAt: { not: null }, dateOfBirth: { not: null } },
    select: { id: true, dateOfBirth: true },
  }) : [];
  const today = todayIst();
  const eligible = new Set(people.filter((p) => verifiedAdult(p.dateOfBirth, today)).map((p) => p.id));
  return { copy, eligible, allows: (id: string | null | undefined) => Boolean(id && eligible.has(id)) };
}

export type BiometricPolicy = Awaited<ReturnType<typeof biometricPolicy>>;
export const sendableWhere = (p: BiometricPolicy) => ({ retiredAt: null, employeeId: { in: [...p.eligible] } });

// A hold preserves evidence, never permission to read, replace or transmit it.
export async function retireCopies(orgId: string, employeeId?: string, companyPin?: string) {
  return peopleWrite(orgId, async () => {
    await lockPreservation(peoplePrisma, orgId);
    const where = employeeId ? { orgId, OR: [{ employeeId }, ...(companyPin ? [{ employeeId: null, scope: '', pin: companyPin }] : [])] } : { orgId };
    await cancelBiometricTransfers(orgId, employeeId);
    await peoplePrisma.employee.updateMany({ where: { orgId, id: employeeId, biometricConsentAt: { not: null } }, data: { biometricConsentAt: null } });
    if (await hasLegalHold(orgId)) {
      const held = await peoplePrisma.biometricTemplate.updateMany({ where: { ...where, retiredAt: null }, data: { retiredAt: new Date() } });
      return { count: 0, held: held.count, onHold: true };
    }
    const gone = await peoplePrisma.biometricTemplate.deleteMany({ where });
    return { count: gone.count, held: 0, onHold: false };
  });
}

export async function cancelBiometricTransfers(orgId: string, employeeId?: string) {
  await peoplePrisma.deviceCommand.updateMany({
    where: {
      orgId, status: { in: ['PENDING', 'SENT'] },
      command: employeeId ? { endsWith: '\tOwner=' + employeeId } : { contains: '\tTemplateRef=' },
    },
    data: { status: 'CANCELLED', doneAt: new Date(), lastError: 'Biometric copying withdrawn.' },
  });
}
