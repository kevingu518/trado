-- CreateEnum
CREATE TYPE "StrategyStatus" AS ENUM ('WATCHING', 'PAPER', 'LIVE', 'PAUSED', 'RETIRED');

-- AlterTable
ALTER TABLE "Strategy"
  ADD COLUMN "status" "StrategyStatus" NOT NULL DEFAULT 'LIVE',
  ADD COLUMN "riskPerTradePct" DECIMAL(5,2),
  ADD COLUMN "capitalAllocationPct" DECIMAL(5,2),
  ADD COLUMN "holdingDaysMin" INTEGER,
  ADD COLUMN "holdingDaysMax" INTEGER,
  ADD COLUMN "killCriteria" TEXT;

-- 既有策略：原本停用的視為暫停
UPDATE "Strategy" SET "status" = 'PAUSED' WHERE "isActive" = false AND "isSystem" = false;
