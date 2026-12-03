-- Signup and SSO issued sessions and logged successful sign-ins before updating User.lastLoginAt.
UPDATE "User" AS member
SET "lastLoginAt" = sign_in."createdAt"
FROM (
  SELECT "userId", "accountId", MAX("createdAt") AS "createdAt"
  FROM "AuthEvent"
  WHERE "eventType" = 'LOGIN_SUCCESS' AND "userId" IS NOT NULL AND "accountId" IS NOT NULL
  GROUP BY "userId", "accountId"
) AS sign_in
WHERE member."id" = sign_in."userId"
  AND member."accountId" = sign_in."accountId"
  AND (member."lastLoginAt" IS NULL OR member."lastLoginAt" < sign_in."createdAt");
