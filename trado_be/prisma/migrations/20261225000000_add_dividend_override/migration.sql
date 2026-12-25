CREATE TABLE "DividendOverride" (
    "id" VARCHAR(36) NOT NULL,
    "userId" VARCHAR(36) NOT NULL,
    "symbol" VARCHAR(20) NOT NULL,
    "exDate" DATE NOT NULL,
    "amount" INTEGER NOT NULL,
    "notes" TEXT,
    "createdAt" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(6) NOT NULL,

    CONSTRAINT "DividendOverride_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "DividendOverride_userId_symbol_exDate_key" ON "DividendOverride"("userId", "symbol", "exDate");
CREATE INDEX "DividendOverride_userId_idx" ON "DividendOverride"("userId");

ALTER TABLE "DividendOverride" ADD CONSTRAINT "DividendOverride_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
