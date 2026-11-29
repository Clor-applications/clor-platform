DROP INDEX "AccountingDimension_orgId_kind_code_key";
ALTER TABLE "AccountingDimension" DROP COLUMN "code";
CREATE UNIQUE INDEX "AccountingDimension_orgId_kind_name_key" ON "AccountingDimension"("orgId", "kind", "name");
CREATE UNIQUE INDEX "AccountingDimension_orgId_kind_name_nocase_key" ON "AccountingDimension"("orgId", "kind", lower("name"));
