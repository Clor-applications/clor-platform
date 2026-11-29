-- A company that had enabled either legacy centre type keeps the combined
-- capability. Preserve all other allocation preferences and historical rows.
INSERT INTO "DimensionSetting" (
  "id", "accountId", "orgId", "kind", "enabled", "mandatory",
  "headerAllocation", "lineAllocation", "multipleAllocations",
  "automaticRules", "defaultDimensionId", "updatedAt"
)
SELECT lower(hex(randomblob(16))), org."accountId", org."id", kinds."kind",
  true, false, true, true, false, false, NULL, CURRENT_TIMESTAMP
FROM "Org" AS org
CROSS JOIN (SELECT 'COST_CENTRE' AS "kind" UNION ALL SELECT 'PROFIT_CENTRE') AS kinds
WHERE (
  EXISTS (SELECT 1 FROM "DimensionSetting" AS setting WHERE setting."orgId" = org."id" AND setting."enabled" = true)
  OR EXISTS (SELECT 1 FROM "FeatureSetting" AS feature WHERE feature."orgId" = org."id" AND feature."key" IN ('costCenters', 'profitCenters') AND feature."enabled" = true)
)
AND NOT EXISTS (SELECT 1 FROM "FeatureSetting" AS combined WHERE combined."orgId" = org."id" AND combined."key" = 'centres' AND combined."enabled" = false)
ON CONFLICT("orgId", "kind") DO UPDATE SET "enabled" = true, "updatedAt" = CURRENT_TIMESTAMP;
