CREATE TABLE "ReconciliationMark" (
    "id" VARCHAR(36) NOT NULL,
    "userId" VARCHAR(36) NOT NULL,
    "asOfDate" DATE NOT NULL,
    "holdings" JSONB NOT NULL,
    "cash" INTEGER,
    "createdAt" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReconciliationMark_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ReconciliationMark_userId_asOfDate_idx" ON "ReconciliationMark"("userId", "asOfDate");

ALTER TABLE "ReconciliationMark" ADD CONSTRAINT "ReconciliationMark_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
