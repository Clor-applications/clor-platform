import { oncePerRead } from '../../utils/accessCache.js';
import { peoplePrisma } from '../../utils/peoplePrisma.js';

/**
 * The company's attendance settings, whole. The time rules, the leave chain, the schedule and the month's figures each
 * ask for their part of this one row, a dozen times in one opening of People Home; within one read request it is read
 * once. A request that may write reads it afresh every time (utils/accessCache.ts). Callers must not change the row.
 */
export const attendanceSettingsOf = (orgId: string) =>
  oncePerRead(`attendanceSettings|${orgId}`, async () => await peoplePrisma.attendanceSettings.findUnique({ where: { orgId } }));
