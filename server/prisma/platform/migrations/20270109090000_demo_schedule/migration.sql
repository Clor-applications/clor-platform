ALTER TABLE "DemoRequest"
  ADD COLUMN "demoAt" TIMESTAMP(3),
  ADD COLUMN "demoMinutes" INTEGER,
  ADD CONSTRAINT "DemoRequest_appointment_check" CHECK (
    ("demoAt" IS NULL AND "demoMinutes" IS NULL)
    OR ("demoAt" IS NOT NULL AND "demoMinutes" IS NOT NULL AND "demoMinutes" IN (15,30,45,60,90,120) AND "assignedToUserId" IS NOT NULL)
  );

CREATE INDEX "DemoRequest_assignedToUserId_demoAt_idx" ON "DemoRequest"("assignedToUserId", "demoAt");
