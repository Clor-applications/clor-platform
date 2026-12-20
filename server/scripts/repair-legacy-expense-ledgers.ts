import 'dotenv/config';
import { prisma } from '../src/utils/prisma.js';
import { postEntry, reverseEntry, type PostingLine } from '../src/services/ledger.js';

// Explicit, reviewed local repair. Dry-run by default; reruns do not post twice.
const arg = (name: string) => process.argv.find(value => value.startsWith(`${name}=`))?.slice(name.length + 1) || '';
const orgId = arg('--org');
const userId = arg('--user');
const apply = process.argv.includes('--apply');
const repairKey = 'restore-named-expense-ledgers-20261210-v1';
const expected = new Map([['EXP-4', 150000], ['EXP-5', 250000], ['EXP-6', 200000]]);
const allowed = new Set(['Professional fees', 'Interest expenses']);
if (!orgId || !userId) throw new Error('Explicit --org and --user are required.');
try {
 const org = await prisma.org.findUniqueOrThrow({ where: { id: orgId } });
 await prisma.user.findUniqueOrThrow({ where: { id: userId } });
 const results = await prisma.$transaction(async tx => {
  const output: unknown[] = [];
  for (const [number, subtotal] of expected) {
   const docs = await tx.expense.findMany({ where: { orgId, number } });
   if (docs.length !== 1) throw new Error(`Expected one ${number} in the chosen company.`);
   const doc = docs[0];
   const done = await tx.auditLog.findFirst({ where: { orgId, entity: 'EXPENSE', entityId: doc.id, action: 'LEDGER_RECLASSIFIED', metadata: { contains: repairKey } } });
   if (done) { output.push({ number, skipped: 'Already repaired' }); continue; }
   if (Number(doc.subtotal) !== subtotal || doc.currency !== 'INR' || Number(doc.exchangeRate) !== 1) throw new Error(`Unexpected amounts or currency on ${number}.`);
   const items = JSON.parse(doc.itemsJson || '[]');
   if (!items.length || items.some((line: any) => !allowed.has(String(line.description || '').trim()))) throw new Error(`Ambiguous ledger names on ${number}.`);
   const itemTotal = items.reduce((sum: number, line: any) => sum + Number(line.taxableAmount ?? Number(line.quantity) * Number(line.rate)), 0);
   if (itemTotal !== subtotal) throw new Error(`Line amounts disagree on ${number}.`);
   const entries = await tx.journalEntry.findMany({ where: { orgId, sourceDocType: 'EXPENSE', sourceDocId: doc.id }, include: { journal: true, lines: { include: { ledgerAccount: true, dimensionAllocations: true } } } });
   const contraIds = new Set(entries.map(entry => entry.reversedById).filter(Boolean));
   const active = entries.filter(entry => entry.status === 'POSTED' && !entry.reversedById && !contraIds.has(entry.id));
   if (active.length !== 1) throw new Error(`Expected one active posting for ${number}.`);
   const original = active[0];
   const oldExpenses = original.lines.filter(line => line.ledgerAccount.controlKind === 'EXPENSES');
   if (oldExpenses.reduce((sum, line) => sum + Number(line.debit) - Number(line.credit), 0) !== subtotal || oldExpenses.some(line => line.dimensionAllocations.length)) throw new Error(`Unexpected expense allocation on ${number}.`);
   const plan = { number, originalEntryId: original.id, date: doc.date, subtotal, ledgers: items.map((line: any) => ({ name: line.description, amount: Number(line.taxableAmount ?? Number(line.quantity) * Number(line.rate)) })) };
   if (!apply) { output.push(plan); continue; }
   const replacement: PostingLine[] = [];
   for (const line of original.lines.filter(line => !oldExpenses.some(old => old.id === line.id))) {
    if (line.dimensionAllocations.length) throw new Error(`Unexpected non-expense dimensions on ${number}.`);
    replacement.push({ ledgerAccountId: line.ledgerAccountId, debit: Number(line.debit), credit: Number(line.credit), partyId: line.partyId, partyType: line.partyType as 'CUSTOMER' | 'VENDOR' | null, description: line.description, itemId: line.itemId, warehouseId: line.warehouseId, taxCode: line.taxCode, hsnSac: line.hsnSac });
   }
   const updatedItems = [];
   for (const item of items) {
    const name = String(item.description).trim();
    const matches = await tx.ledgerAccount.findMany({ where: { accountId: doc.accountId, orgId, name } });
    if (matches.length > 1 || (matches[0] && (matches[0].accountType !== 'EXPENSE' || !matches[0].isActive))) throw new Error(`Ambiguous existing ledger ${name}.`);
    const account = matches[0] || await tx.ledgerAccount.create({ data: { accountId: doc.accountId, orgId, name, code: `RESTORED-${name.toUpperCase().replace(/[^A-Z]+/g, '-')}`, accountType: 'EXPENSE', sourceSystem: 'BOOKS_LEDGER_REPAIR', sourceKey: `restore:${name.toLowerCase()}`, createdByUserId: userId } });
    replacement.push({ ledgerAccountId: account.id, debit: Number(item.taxableAmount ?? Number(item.quantity) * Number(item.rate)), description: name });
    updatedItems.push({ ...item, ledgerAccountId: account.id });
   }
   await reverseEntry({ accountId: doc.accountId, orgId, branchId: doc.branchId, userId, entryId: original.id, date: doc.date, narration: `Reclassify ${number}: restore selected expense ledgers` }, tx);
   const posted = await postEntry({ accountId: doc.accountId, orgId, branchId: doc.branchId, userId, date: doc.date, journalCode: original.journal.code, narration: `Expense ${number}: restored selected expense ledgers`, refNo: doc.refNo, refDate: doc.refDate, sourceDocType: 'EXPENSE', sourceDocId: doc.id, lines: replacement }, tx);
   await tx.expense.update({ where: { id: doc.id }, data: { itemsJson: JSON.stringify(updatedItems) } });
   await tx.auditLog.create({ data: { accountId: doc.accountId, orgId, branchId: doc.branchId, entity: 'EXPENSE', entityId: doc.id, action: 'LEDGER_RECLASSIFIED', message: `${number} reclassified to its saved expense ledgers; original journal retained and reversed.`, metadata: JSON.stringify({ repairKey, originalEntryId: original.id, replacementEntryId: posted.id, authorization: 'User requested restoring the named ledgers and reclassifying these three expenses', plan }), createdByUserId: userId } });
   output.push({ ...plan, replacementEntryId: posted.id, replacementNumber: posted.entryNo });
  }
  return output;
 }, { maxWait: 30000, timeout: 60000 });
 console.log(JSON.stringify({ org: org.name, applied: apply, results }, null, 2));
} finally { await prisma.$disconnect(); }
