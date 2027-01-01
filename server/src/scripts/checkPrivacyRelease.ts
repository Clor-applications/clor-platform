// Run in the candidate container. Do not listen, start jobs or read any employee payload into Node.
import { checkPoolBudget, readCapacity } from '../services/databaseCapacity.js';
import { assertProductionSecrets } from '../utils/productionSecrets.js';
import { peoplePrisma } from '../utils/peoplePrisma.js';
import { prisma } from '../utils/prisma.js';

async function inspect() {
  assertProductionSecrets();
  const budget = checkPoolBudget(await readCapacity());
  const [inventory] = await peoplePrisma.$queryRaw<Array<Record<string, number>>>`
    SELECT
      (SELECT count(*)::int FROM "RetentionRule" WHERE "legalHold") AS holds,
      (SELECT count(*)::int FROM "DataBreach" WHERE "status" = 'OPEN') AS incidents,
      (SELECT count(*)::int FROM "DataRequest" WHERE "type" = 'GRIEVANCE' AND "status" = 'PENDING') AS grievances,
      (SELECT count(*)::int FROM "BiometricTemplate") AS templates,
      (SELECT count(*)::int FROM "DeviceCommand" WHERE "status" IN ('PENDING', 'SENT')
        AND "command" ~* '^DATA UPDATE (FINGERTMP|FACE|USERPIC|BIODATA) '
        AND position(chr(9) || 'TemplateRef=' in "command") = 0) AS queued
  `;
  if (!inventory) throw new Error('Cannot establish the privacy migration inventory.');
  if (process.env.PRIVACY_CHECK === 'after') {
    const active = await peoplePrisma.biometricTemplate.count({ where: { retiredAt: null } });
    if (active || inventory.queued) throw new Error('Legacy biometric records remain active after migration.');
  }
  // The host retains the counts privately, outside the public workflow log.
  process.stdout.write(JSON.stringify({ budget, inventory }) + '\n');
}

try {
  await inspect();
} finally {
  await Promise.all([peoplePrisma.$disconnect(), prisma.$disconnect()]);
}
