ALTER TABLE "SupportTicket"
  ADD COLUMN "followUpAt" TIMESTAMP(3),
  ADD COLUMN "followUpAction" TEXT,
  ADD CONSTRAINT "SupportTicket_followUp_check" CHECK (
    ("followUpAt" IS NULL AND "followUpAction" IS NULL) OR
    ("followUpAt" IS NOT NULL AND "followUpAction" IS NOT NULL AND
     "followUpAction" IN ('REPLY', 'CALL', 'CHECK_CLIENT', 'CHECK_ENGINEERING'))
  );
