-- Per-person notification proof. Do not infer success from legacy aggregate counters.
ALTER TABLE "DataBreach" ADD COLUMN "contactEvidence" JSONB NOT NULL DEFAULT '[]';

-- Bring open cases under the published promise without moving earlier deadlines.
UPDATE "DataRequest"
SET "dueAt" = "createdAt" + INTERVAL '30 days'
WHERE "type" = 'GRIEVANCE' AND "status" = 'PENDING'
  AND ("dueAt" IS NULL OR "dueAt" > "createdAt" + INTERVAL '30 days');

-- Retire legacy payloads, including retries and historical plaintext. Held
-- records are preserved for authorised review and cannot be dispatched.
UPDATE "DeviceCommand" AS d
SET "status" = CASE WHEN "status" IN ('PENDING','SENT') THEN 'CANCELLED' ELSE "status" END,
    "doneAt" = COALESCE("doneAt", CURRENT_TIMESTAMP),
    "command" = CASE WHEN EXISTS (
      SELECT 1 FROM "RetentionRule" r WHERE r."orgId" = d."orgId" AND r."legalHold"
    ) THEN "command" ELSE '[retired biometric transfer]' END
WHERE "command" ~* '^DATA UPDATE (FINGERTMP|FACE|USERPIC|BIODATA) '
  AND "command" NOT LIKE E'%\tTemplateRef=%';
