-- AlterTable：下單前檢查稽核（TD-123）。既有紀錄不回填，維持 NULL（不算違規也不算正常）
ALTER TABLE "PositionAdjustment"
  ADD COLUMN "preTradeStatus" VARCHAR(10),
  ADD COLUMN "violationItems" JSONB;
