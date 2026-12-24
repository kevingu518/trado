/**
 * 倉位統計（純計算，不碰資料庫）：從一筆交易的成交紀錄算出持股、均價、損益。
 * 由 TradeService.calculateTradeMetrics 抽出，行為不變，目的是讓核心損益可以單獨測試。
 *
 * 成本法：加權平均。
 *  - 買進：成本 += 股數 × 價格 + 手續費
 *  - 賣出：按當時平均成本沖銷持股；賣出手續費不影響剩餘持股的平均成本，只計入淨損益
 *  - 損益只在股數歸零（已平倉）時計算：毛損益 = 賣出總額 − 買進總額，淨損益再扣全部手續費與證交稅
 *  - 空單鏡像處理：賣出是建倉、買進是回補；avgPrice 是平均放空價（不含費用）。
 *    舊版把空單當多單算，開了空單就被判成已平倉並顯示虛假獲利（TD-127 發現）
 *
 * @param {Array<{action:string, shares:number, price:number|string, fee?:number, tax?:number, timestamp:Date}>} adjustments 依時間升冪
 * @param {{direction?:string, closedAt?:Date|null, now?:Date}} opts
 */
export const computePositionMetrics = (adjustments, { direction = 'long', closedAt = null, now = new Date() } = {}) => {
  let totalShares = 0;
  let totalCost = 0; // 總成本（含手續費）
  let totalFee = 0; // 總手續費
  let totalTax = 0; // 總證交稅
  let totalBuyCost = 0; // 買入總成本（不含手續費）
  let totalSellRevenue = 0; // 賣出總收入（不含手續費）
  let totalSellShares = 0; // 賣出總股數
  let totalSellValue = 0; // 賣出成交總額（股數 × 價格）

  const isShort = direction === 'short';

  for (const adj of adjustments) {
    const shares = adj.shares;
    const price = parseFloat(adj.price);
    const fee = adj.fee || 0;
    const tax = adj.tax || 0;
    totalFee += fee;
    totalTax += tax;

    if (adj.action === 'buy') {
      totalBuyCost += shares * price;
      if (!isShort) {
        // 多單買進 = 建倉／加碼：增加股數和成本（成本含手續費）
        totalShares += shares;
        totalCost += (shares * price) + fee;
      } else if (totalShares > 0) {
        // 空單買進 = 回補：按當時平均賣價沖銷
        const avgCostPerShare = totalCost / totalShares;
        const sharesToCover = Math.min(shares, totalShares);
        totalShares -= sharesToCover;
        totalCost -= sharesToCover * avgCostPerShare;
      }
    } else if (adj.action === 'sell') {
      totalSellRevenue += shares * price;
      totalSellShares += shares;
      totalSellValue += shares * price;
      if (isShort) {
        // 空單賣出 = 建倉／加碼：持股數是「空單股數」，成本基礎用賣價（不含費用）
        totalShares += shares;
        totalCost += shares * price;
      } else if (totalShares > 0) {
        const avgCostPerShare = totalCost / totalShares;
        const sharesToSell = Math.min(shares, totalShares);
        totalShares -= sharesToSell;
        totalCost -= sharesToSell * avgCostPerShare; // 賣出手續費不進剩餘持股成本（TD-142）
      }
    }
  }

  const avgPrice = totalShares > 0 ? parseFloat((totalCost / totalShares).toFixed(2)) : null;
  const avgSellPrice = totalSellShares > 0 ? parseFloat((totalSellValue / totalSellShares).toFixed(2)) : null;
  const totalValue = totalShares > 0 && avgPrice ? parseFloat((totalShares * avgPrice).toFixed(2)) : null;

  // 建倉次數：多單算 buy、空單算 sell；direction 不明時以第一筆動作判斷
  let entryCount = 0;
  if (direction === 'long') {
    entryCount = adjustments.filter((a) => a.action === 'buy').length;
  } else if (direction === 'short') {
    entryCount = adjustments.filter((a) => a.action === 'sell').length;
  } else if (adjustments.length > 0) {
    const firstAction = adjustments[0].action;
    if (firstAction === 'buy' || firstAction === 'sell') {
      entryCount = adjustments.filter((a) => a.action === firstAction).length;
    }
  }

  // 持有時間（天，1 位小數，最小 0）
  let holdingDuration = null;
  if (adjustments.length > 0) {
    const endTime = closedAt || now;
    const diffDays = (endTime - adjustments[0].timestamp) / (1000 * 60 * 60 * 24);
    holdingDuration = Math.max(0, parseFloat((Math.round(diffDays * 10) / 10).toFixed(1)));
  }

  const shouldBeClosed = totalShares === 0;

  let grossProfitLoss = null;
  let netProfitLoss = null;
  if (shouldBeClosed && adjustments.length > 0) {
    grossProfitLoss = Math.round(totalSellRevenue - totalBuyCost);
    netProfitLoss = Math.round(grossProfitLoss - totalFee - totalTax);
  }

  return {
    totalShares,
    avgPrice,
    avgSellPrice,
    totalValue,
    totalFee,
    totalTax,
    entryCount,
    holdingDuration,
    shouldBeClosed,
    grossProfitLoss,
    netProfitLoss,
  };
};
