-- TD-128：Trade.strategyId 成為唯一的策略連結來源
-- 1) 把只存在於 TradeStrategy 的連結補回 Trade.strategyId（取最早一筆）
UPDATE "Trade" t
SET "strategyId" = ts."strategyId"
FROM (
  SELECT DISTINCT ON ("tradeId") "tradeId", "strategyId"
  FROM "TradeStrategy"
  ORDER BY "tradeId", "createdAt" ASC
) ts
WHERE t."id" = ts."tradeId" AND t."strategyId" IS NULL;

-- 2) 仍未綁策略的交易，歸到該使用者的系統「未分類」策略
UPDATE "Trade" t
SET "strategyId" = s."id"
FROM "Strategy" s
WHERE t."strategyId" IS NULL AND s."userId" = t."userId" AND s."isSystem" = true;

-- 3) 移除關聯表
DROP TABLE "TradeStrategy";
