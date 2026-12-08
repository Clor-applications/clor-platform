-- Carry outside access granted before engagements into engagements.
-- Every ACTIVE grant with no engagement is gathered by (company, firm account)
-- into one ACTIVE engagement. Nothing is widened: each grant keeps its own apps
-- row, and the engagement names a set of apps whenever any grant named one.
-- The end date is the latest one only when every grant has one. Safe to run again.
SET clor.bypass = 'on';

INSERT INTO "Engagement" ("id", "accountId", "orgId", "firmAccountId", "requestedByUserId", "status", "apps", "endsAt", "note", "approvedByUserId", "approvedAt", "decidedAt", "createdAt", "updatedAt")
SELECT
  'eng_' || md5(oa."orgId" || ':' || oa."homeAccountId"),
  MIN(oa."accountId"),
  oa."orgId",
  oa."homeAccountId",
  COALESCE(MIN(oa."approvedByUserId"), MIN(oa."userId")),
  'ACTIVE',
  MIN(oa."apps"),
  CASE WHEN COUNT(*) = COUNT(oa."expiresAt") THEN MAX(oa."expiresAt") ELSE NULL END,
  'Carried over from outside access',
  MIN(oa."approvedByUserId"),
  MIN(oa."approvedAt"),
  MIN(oa."approvedAt"),
  NOW(),
  NOW()
FROM "OutsideAccess" oa
WHERE oa."status" = 'ACTIVE' AND oa."engagementId" IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM "Engagement" e
    WHERE e."orgId" = oa."orgId" AND e."firmAccountId" = oa."homeAccountId" AND e."status" IN ('REQUESTED', 'ACTIVE')
  )
GROUP BY oa."orgId", oa."homeAccountId"
ON CONFLICT ("id") DO NOTHING;

INSERT INTO "EngagementMember" ("id", "engagementId", "orgId", "userId", "addedByUserId", "addedAt")
SELECT
  'engm_' || md5(e."id" || ':' || oa."userId"),
  e."id",
  oa."orgId",
  oa."userId",
  COALESCE(oa."approvedByUserId", e."requestedByUserId"),
  oa."approvedAt"
FROM "OutsideAccess" oa
JOIN "Engagement" e ON e."orgId" = oa."orgId" AND e."firmAccountId" = oa."homeAccountId" AND e."status" IN ('REQUESTED', 'ACTIVE')
WHERE oa."status" = 'ACTIVE' AND oa."engagementId" IS NULL
ON CONFLICT ("engagementId", "userId") DO NOTHING;

UPDATE "OutsideAccess" oa
SET "engagementId" = e."id"
FROM "Engagement" e
WHERE oa."status" = 'ACTIVE' AND oa."engagementId" IS NULL
  AND e."orgId" = oa."orgId" AND e."firmAccountId" = oa."homeAccountId" AND e."status" = 'ACTIVE';
