ALTER TABLE "CentreGroup" ADD COLUMN "description" TEXT;
ALTER TABLE "CentreGroup" ADD COLUMN "parentGroupId" TEXT REFERENCES "CentreGroup"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "CentreGroup_orgId_parentGroupId_idx" ON "CentreGroup"("orgId", "parentGroupId");
CREATE UNIQUE INDEX "CentreGroup_orgId_name_nocase_key" ON "CentreGroup"("orgId", lower("name"));
