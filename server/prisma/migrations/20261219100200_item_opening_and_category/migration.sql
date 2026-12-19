ALTER TABLE "ItemMaster"
  ADD COLUMN "category" TEXT,
  ADD COLUMN "openingBranchId" TEXT,
  ADD COLUMN "openingRate" DECIMAL(65,30),
  ADD COLUMN "openingDate" TEXT;

UPDATE "ItemMaster" AS item
SET "openingBranchId" = warehouse."branchId"
FROM "Warehouse" AS warehouse
WHERE item."openingWarehouseId" = warehouse."id"
  AND item."accountId" = warehouse."accountId"
  AND item."orgId" = warehouse."orgId";
