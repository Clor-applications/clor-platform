CREATE TABLE "EntryAttachment" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "accountId" TEXT NOT NULL,
  "orgId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "entityType" TEXT NOT NULL,
  "entityId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "mimeType" TEXT,
  "sizeBytes" INTEGER,
  "fileData" BYTEA,
  "storageKey" TEXT,
  "linkUrl" TEXT,
  "createdByUserId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX "EntryAttachment_target_idx"
  ON "EntryAttachment"("accountId", "orgId", "branchId", "entityType", "entityId");
