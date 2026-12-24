-- TD-116：使用者自訂風險門檻，欄位為 NULL 代表沿用系統預設
CREATE TABLE "RiskRule" (
  "userId" VARCHAR(36) NOT NULL,
  "singlePositionMax" DOUBLE PRECISION,
  "singleSectorMax" DOUBLE PRECISION,
  "cashMin" DOUBLE PRECISION,
  "betaLow" DOUBLE PRECISION,
  "betaHigh" DOUBLE PRECISION,
  "stopRiskMax" DOUBLE PRECISION,
  "nearStopPct" DOUBLE PRECISION,
  "updatedAt" TIMESTAMP(6) NOT NULL,
  CONSTRAINT "RiskRule_pkey" PRIMARY KEY ("userId")
);
ALTER TABLE "RiskRule" ADD CONSTRAINT "RiskRule_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
