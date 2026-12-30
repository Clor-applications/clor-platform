import { Prisma } from '@prisma/client';
import { platformPrisma } from '../utils/platformPrisma.js';

export type PartyKind = 'CUSTOMER' | 'VENDOR';
export const codeKinds = { customer: 'CUSTOMER', vendor: 'VENDOR', ledger: 'LEDGER' } as const;
type CodeKind = PartyKind | 'LEDGER';

export const codeComponents = ['prefix', 'sequence', 'suffix'] as const;

const normalizeFormat = (kind: CodeKind, saved: Record<string, any>) => {
  // Keep the relative order of supported components in older saved formats.
  const parts = Array.isArray(saved.componentOrder)
    ? saved.componentOrder.filter(part => codeComponents.includes(part)) : [];
  const componentOrder = parts.length === codeComponents.length && new Set(parts).size === parts.length
    ? parts : [...codeComponents];
  return {
    prefix: saved.prefix ?? (kind === 'LEDGER' ? 'LED' : kind === 'VENDOR' ? 'VEND' : 'CUST'),
    suffix: saved.suffix ?? '',
    separator: saved.separator ?? '-',
    digits: saved.digits ?? 5,
    nextNumber: saved.nextNumber ?? 1,
    mode: saved.mode ?? 'automatic',
    componentOrder,
  };
};

export const savedPartyFormats = (profileJson: string | null) => {
  let saved: Record<string, any> = {};
  try { saved = JSON.parse(profileJson || '{}')?.partyCodeSettings || {}; }
  catch { /* use defaults */ }
  // Only saved formats count toward enabling the corresponding feature.
  return {
    ...(saved.customer && { customer: normalizeFormat('CUSTOMER', saved.customer) }),
    ...(saved.ledger && { ledger: normalizeFormat('LEDGER', saved.ledger) }),
    ...(saved.vendor && { vendor: normalizeFormat('VENDOR', saved.vendor) }),
  };
};

export const codeFormatFor = (profileJson: string | null, kind: CodeKind): ReturnType<typeof normalizeFormat> =>
  savedPartyFormats(profileJson)[kind.toLowerCase() as keyof typeof codeKinds] ?? normalizeFormat(kind, {});

export const renderPartyCode = (format: ReturnType<typeof codeFormatFor>, sequence: bigint) => {
  const values: Record<string, string> = {
    prefix: format.prefix,
    sequence: String(sequence).padStart(Number(format.digits), '0'),
    suffix: format.suffix,
  };
  return format.componentOrder.map((part: string) => values[part]).filter(Boolean).join(format.separator);
};

export async function reservePartyCode(tx: Prisma.TransactionClient, accountId: string, orgId: string, kind: CodeKind, format: ReturnType<typeof codeFormatFor>, unavailableCodes?: ReadonlySet<string>) {
  for (let attempt = 0; attempt < 10000; attempt += 1) {
    const counter = await tx.partyCodeCounter.upsert({
      where: { orgId_kind_branchScope: { orgId, kind, branchScope: '' } },
      create: { accountId, orgId, kind, branchScope: '', nextNumber: BigInt(format.nextNumber) + 1n },
      update: { nextNumber: { increment: 1 } },
    });
    const sequence = counter.nextNumber - 1n;
    if (String(sequence).length > Number(format.digits)) throw Object.assign(new Error('The code sequence has reached its configured digit limit'), { status: 409 });
    const code = renderPartyCode(format, sequence);
    if ((code.match(/\d/g) || []).length > 10) throw new Error('No numbers remain in this code format');
    if (unavailableCodes?.has(code.toUpperCase())) continue;
    const used = kind === 'LEDGER'
      ? await tx.ledgerAccount.findFirst({ where: { orgId, code }, select: { id: true } })
      : await tx.party.findFirst({ where: { orgId, code }, select: { id: true } });
    if (!used) return code;
  }
  throw Object.assign(new Error('No unused code could be allotted'), { status: 409 });
}

export async function backfillPartyCodes(tx: Prisma.TransactionClient, accountId: string, orgId: string, kind: PartyKind, profileJson: string | null) {
  const format = codeFormatFor(profileJson, kind);
  const parties = await tx.party.findMany({
    where: { accountId, orgId, partyType: { in: [kind, 'BOTH'] }, OR: [{ code: null }, { code: '' }] },
    select: { id: true, name: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  const assigned: Array<{ id: string; name: string; code: string; kind: PartyKind }> = [];
  for (const party of parties) {
    const code = await reservePartyCode(tx, accountId, orgId, kind, format);
    await tx.party.update({ where: { id: party.id }, data: { code } });
    assigned.push({ id: party.id, name: party.name, code, kind });
  }
  return assigned;
}
