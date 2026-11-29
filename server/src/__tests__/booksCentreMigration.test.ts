import { PrismaClient } from '@prisma/client';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

it('migrates legacy centres through forced RLS without changing their shared references', async () => {
  const url = new URL(process.env.PG_ADMIN_URL!);
  url.pathname = new URL(process.env.DATABASE_URL!).pathname;
  url.search = '';
  const owner = new PrismaClient({ datasources: { db: { url: url.toString() } } });
  const schema = `books_legacy_probe_${Date.now()}`;
  try {
    await owner.$executeRawUnsafe(`CREATE SCHEMA "${schema}" AUTHORIZATION clor_app`);
    await owner.$transaction(async tx => {
      await tx.$executeRawUnsafe('SET LOCAL ROLE clor_app');
      await tx.$executeRawUnsafe(`SET LOCAL search_path TO "${schema}"`);
      await tx.$executeRawUnsafe('CREATE TABLE "JournalLine" ("id" TEXT PRIMARY KEY)');
      await tx.$executeRawUnsafe('CREATE TABLE "OrgMaster" ("id" TEXT PRIMARY KEY, "accountId" TEXT, "orgId" TEXT, "kind" TEXT, "name" TEXT, "isActive" BOOLEAN, "createdByUserId" TEXT, "createdAt" TIMESTAMP(3), "updatedAt" TIMESTAMP(3))');
      await tx.$executeRawUnsafe(`INSERT INTO "OrgMaster" VALUES ('existing-a','account','company-a','COST_CENTER','Accounts',true,'creator',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP), ('existing-b','account','company-b','COST_CENTER','Accounts',false,'creator',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)`);
      await tx.$executeRawUnsafe('ALTER TABLE "OrgMaster" ENABLE ROW LEVEL SECURITY');
      await tx.$executeRawUnsafe('ALTER TABLE "OrgMaster" FORCE ROW LEVEL SECURITY');
      await tx.$executeRawUnsafe(`CREATE POLICY tenant_isolation ON "OrgMaster" USING (current_setting('clor.bypass',true)='on' OR "orgId"=current_setting('clor.org_id',true))`);
      for (const directory of ['20261129190000_books_dimensions', '20261129190100_books_dimensions_rls']) {
        const sql = readFileSync(new URL(`../../prisma/migrations/${directory}/migration.sql`, import.meta.url), 'utf8');
        for (const statement of sql.replace(/--[^\n]*/g, '').split(';').map(part => part.trim()).filter(Boolean)) await tx.$executeRawUnsafe(statement);
      }
      await tx.$executeRawUnsafe(`SELECT set_config('clor.org_id','company-a',true)`);
      const visible = await tx.$queryRawUnsafe<Array<{ id: string; sharedKey: string; kind: string }>>('SELECT "id", "sharedKey", "kind" FROM "AccountingDimension" ORDER BY "kind"');
      expect(visible).toEqual([{ id: 'existing-a', sharedKey: 'existing-a', kind: 'COST_CENTRE' }, { id: 'profit:existing-a', sharedKey: 'existing-a', kind: 'PROFIT_CENTRE' }]);
      await tx.$executeRawUnsafe(`SELECT set_config('clor.org_id','company-b',true)`);
      const inactive = await tx.$queryRawUnsafe<Array<{ sharedKey: string; isActive: boolean }>>('SELECT "sharedKey", "isActive" FROM "AccountingDimension"');
      expect(inactive).toHaveLength(2);
      expect(inactive.every(row => row.sharedKey === 'existing-b' && row.isActive === false)).toBe(true);
      const originals = await tx.$queryRawUnsafe<Array<{ id: string }>>('SELECT "id" FROM "OrgMaster"');
      expect(originals).toEqual([{ id: 'existing-b' }]);
    }, { timeout: 30_000 });
  } finally {
    await owner.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await owner.$disconnect();
  }
});
