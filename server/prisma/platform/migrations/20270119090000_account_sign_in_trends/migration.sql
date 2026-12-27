-- Keep sign-in writes available while the reporting index is built.
CREATE INDEX CONCURRENTLY "AuthEvent_accountId_eventType_createdAt_idx" ON "AuthEvent"("accountId", "eventType", "createdAt");
