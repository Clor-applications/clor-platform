-- Existing opt-ins retain their company cap and have no additional ticket cap.
ALTER TABLE "AgentDefinition" ADD COLUMN "ticketDailyLimit" INTEGER;
ALTER TABLE "AgentDefinition" ADD CONSTRAINT "AgentDefinition_ticketDailyLimit_check"
  CHECK ("ticketDailyLimit" IS NULL OR "ticketDailyLimit" BETWEEN 1 AND "dailyLimit");
