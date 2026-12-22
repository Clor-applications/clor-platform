ALTER TABLE "DemoRequest"
  ADD COLUMN "quoteId" TEXT,
  ADD COLUMN "quote" JSONB,
  ADD COLUMN "quoteConvertedAt" TIMESTAMP(3),
  ADD COLUMN "trialLinkedAt" TIMESTAMP(3);

CREATE UNIQUE INDEX "DemoRequest_quoteId_key" ON "DemoRequest"("quoteId");
