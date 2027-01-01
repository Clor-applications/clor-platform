-- Existing HR settings and read receipts are not individual permission.
ALTER TABLE "Employee" ADD COLUMN "biometricConsentAt" TIMESTAMP(3), ADD COLUMN "phoneConsentAt" TIMESTAMP(3);
ALTER TABLE "DataRequest" ADD COLUMN "consentEvidence" JSONB;
ALTER TABLE "BiometricTemplate" ADD COLUMN "retiredAt" TIMESTAMP(3);
-- Disable pre-migration copies immediately. Never revive one on later consent.
UPDATE "BiometricTemplate" SET "retiredAt" = CURRENT_TIMESTAMP;
