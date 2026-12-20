import prisma from '../config/database.js';
import { NotFoundError, AppError } from '../errors/index.js';
import AccountService from './AccountService.js';
import StockPriceService from './StockPriceService.js';
import strategyService from './StrategyService.js';
import PreTradeCheckService from './PreTradeCheckService.js';
import { calculateFee, calculateTax } from '../utils/feeCalculator.js';
import { buildTradeWhere, buildTradeOrderBy } from '../utils/tradeFilter.js';
import { buildFingerprint } from '../utils/tradeFields.js';
import { computeTradeR } from './RiskService.js';

/**
 * 已平倉交易才給 R 值：R 需要「出場均價」才成立，
 * 未平倉的浮動 R 語意不同（還沒實現），不要混在同一個欄位。
 */
const attachRMultiple = (trade) => {
  if (trade.status !== 'closed') return { ...trade, rMultiple: null };
  const r = computeTradeR(trade.direction, trade.positionAdjustments || []);
  return { ...trade, rMultiple: r == null ? null : Number(r.toFixed(2)) };
};

/**
 * 對一批 trades 加上 currentPrice / unrealizedPnL
 * - 只有 status='open' 且 totalShares > 0 且有 avgPrice 才計算
 * - currentPrice 為 null 時（尚無 cache），unrealizedPnL 也為 null
 */
const enrichWithCurrentPrice = async (trades) => {
  const openSymbols = [
    ...new Set(
      trades
        .filter((t) => t.status === 'open' && (t.totalShares || 0) > 0)
        .map((t) => t.symbol)
        .filter(Boolean)
    ),
  ];
  if (openSymbols.length === 0) {
    return trades.map((t) => ({ ...t, currentPrice: null, unrealizedPnL: null }));
  }

  const latest = await StockPriceService.getLatest(openSymbols);

  return trades.map((trade) => {
    if (trade.status !== 'open' || !trade.totalShares || trade.totalShares <= 0) {
      return { ...trade, currentPrice: null, unrealizedPnL: null };
    }
    const priceInfo = latest[trade.symbol];
    if (!priceInfo) {
      return { ...trade, currentPrice: null, unrealizedPnL: null };
    }
    const currentPrice = priceInfo.close;
    const avgPrice = trade.avgPrice != null ? Number(trade.avgPrice) : 0;
    if (!avgPrice) {
      return { ...trade, currentPrice, unrealizedPnL: null };
    }
    const sign = trade.direction === 'short' ? -1 : 1;
    const unrealizedPnL = Math.round(sign * (currentPrice - avgPrice) * trade.totalShares);
    return { ...trade, currentPrice, unrealizedPnL };
  });
};

// 批次改標單次上限（一頁最多 100 筆，留點餘裕）
const MAX_BATCH_TRADES = 200;

class TradeService {
  async getAllTrades(userId, options = {}) {
    const {
      page = 1,
      limit = 20,
      status,
      symbol,
      direction,
      startDate,
      endDate,
      strategy,
      sortBy = 'createdAt',
      sortOrder = 'desc',
    } = options;

    // 驗證參數
    const pageNum = Math.max(1, parseInt(page) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(limit) || 20)); // 最多 100 筆
    const skip = (pageNum - 1) * limitNum;

    // 建立 where 條件（與匯出共用 utils/tradeFilter.js，避免清單與匯出檔不一致）
    const where = buildTradeWhere(userId, {
      status,
      symbol,
      direction,
      startDate,
      endDate,
      strategy,
    });

    // 建立排序條件
    const orderBy = buildTradeOrderBy(sortBy, sortOrder);

    // 並行查詢：取得資料和總數
    const [trades, total] = await Promise.all([
      prisma.trade.findMany({
        where,
        include: {
          positionAdjustments: {
            where: {
              deletedAt: null,  // 只取得未刪除的記錄
            },
            orderBy: {
              timestamp: 'asc', // adjustments 按時間排序
            },
          },
          strategy: {
            select: {
              id: true,
              name: true,
              category: true,
            },
          },
        },
        orderBy,
        skip,
        take: limitNum,
      }),
      prisma.trade.count({ where }),
    ]);

    // 處理策略欄位（從資料庫讀取 entryCount 和 holdingDuration，無需計算）
    const tradesWithMetrics = trades.map(trade => {
      // 取得策略（單一物件或 null）
      const strategy = trade.strategy ? {
        id: trade.strategy.id,
        name: trade.strategy.name,
        category: trade.strategy.category,
      } : null;

      // 移除原始的 strategy 關聯，避免混淆
      const { strategy: _, ...tradeWithoutStrategy } = trade;

      return attachRMultiple({
        ...tradeWithoutStrategy,
        // entryCount 和 holdingDuration 已經從資料庫讀取，直接使用
        strategy,
      });
    });

    // 對 open trades 補上 currentPrice / unrealizedPnL（純 DB read，不會觸發外部 API）
    const enriched = await enrichWithCurrentPrice(tradesWithMetrics);

    const totalPages = Math.ceil(total / limitNum);

    return {
      trades: enriched,
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
        totalPages,
        hasNext: pageNum < totalPages,
        hasPrev: pageNum > 1,
      },
    };
  }

  async getTradeById(id, userId) {
    const trade = await prisma.trade.findUnique({
      where: { id },
      include: {
        positionAdjustments: {
          where: {
            deletedAt: null,  // 只取得未刪除的記錄
          },
          orderBy: {
            timestamp: 'asc',
          },
        },
        strategy: {
          select: {
            id: true,
            name: true,
            category: true,
          },
        },
      },
    });

    if (!trade) {
      throw new NotFoundError('Trade not found');
    }

    // 檢查是否為該用戶的交易
    if (trade.userId !== userId) {
      throw new AppError('Access denied', 403);
    }

    const [enriched] = await enrichWithCurrentPrice([trade]);
    return attachRMultiple(enriched);
  }

  async createTrade(data, userId) {
    // 抽出可選的「同時建立首筆倉位」與「同步補入金」資料
    const { firstPosition, deposit, ...tradeFields } = data;

    // 驗證 direction 必須是 'long' 或 'short'
    if (tradeFields.direction && !['long', 'short'].includes(tradeFields.direction)) {
      throw new AppError('Direction must be either "long" or "short"', 400);
    }

    // 處理 createdAt（開倉日）
    const tradeData = {
      ...tradeFields,
      userId,
    };

    // 如果傳入了 createdAt，處理日期格式
    if (tradeFields.createdAt) {
      // 如果只有日期（YYYY-MM-DD），補上時間部分為當天開始（00:00:00）
      if (typeof tradeFields.createdAt === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(tradeFields.createdAt)) {
        tradeData.createdAt = new Date(tradeFields.createdAt + 'T00:00:00.000Z');
      } else if (tradeFields.createdAt instanceof Date) {
        tradeData.createdAt = tradeFields.createdAt;
      } else {
        tradeData.createdAt = new Date(tradeFields.createdAt);
      }
    }

    // 策略 fallback：未指定或不存在的 strategyId 一律導向使用者的系統「未分類」策略
    if (tradeFields.strategyId) {
      const strategy = await prisma.strategy.findUnique({
        where: { id: tradeFields.strategyId },
        select: { id: true, userId: true },
      });

      if (!strategy || strategy.userId !== userId) {
        const systemStrategy = await strategyService.ensureSystemStrategy(userId);
        tradeData.strategyId = systemStrategy.id;
      }
    } else {
      const systemStrategy = await strategyService.ensureSystemStrategy(userId);
      tradeData.strategyId = systemStrategy.id;
    }

    // 預先驗證 deposit
    let depositPayload = null;
    if (deposit) {
      const amount = Number(deposit.amount);
      if (!amount || amount <= 0) {
        throw new AppError('Deposit amount must be greater than 0', 400);
      }
      const depositDate = deposit.date ? new Date(deposit.date) : new Date();
      const currentBalance = await AccountService._computeCashBalance(userId);
      depositPayload = {
        userId,
        type: 'deposit',
        amount,
        balance: currentBalance + amount,
        method: deposit.method || null,
        notes: deposit.notes || null,
        date: depositDate,
      };
    }

    // 預先準備 firstPosition（補上 fee / tax，timestamp 正規化）
    let positionPayload = null;
    if (firstPosition) {
      const { action, shares, price, date, stopLoss, note } = firstPosition;
      if (!['buy', 'sell'].includes(action)) {
        throw new AppError('Position action must be "buy" or "sell"', 400);
      }
      if (!shares || shares <= 0) {
        throw new AppError('Position shares must be greater than 0', 400);
      }
      if (price == null || Number(price) <= 0) {
        throw new AppError('Position price must be greater than 0', 400);
      }

      // 正規化 timestamp
      let timestamp;
      if (date instanceof Date) {
        timestamp = date;
      } else if (typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
        timestamp = new Date(date + 'T00:00:00.000Z');
      } else if (date) {
        timestamp = new Date(date);
      } else {
        timestamp = tradeData.createdAt || new Date();
      }

      // 取得用戶券商手續費折扣
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { brokerFeeDiscount: true },
      });
      const discount = user?.brokerFeeDiscount ? Number(user.brokerFeeDiscount) : 1.0;
      const fee = calculateFee(shares, price, discount);
      // 首筆倉位不可能當沖（同 trade 還沒有反向 adjustment），稅率以非當沖計
      const tax = action === 'sell' ? calculateTax(shares, price, false) : 0;

      positionPayload = {
        action,
        shares,
        price,
        timestamp,
        stopLoss: stopLoss || null,
        note: note || null,
        fee,
        tax,
        isDayTrade: false,
      };
    }

    // 下單前檢查稽核（TD-123）：存檔前以後端重算，結果隨首筆倉位寫入。
    // 必須在交易建立之前算，否則會把自己這筆算進既有部位
    if (positionPayload) {
      const isEntry = positionPayload.action === (tradeData.direction === 'short' ? 'sell' : 'buy');
      if (isEntry && tradeData.symbol && tradeData.direction) {
        const audit = await PreTradeCheckService.auditEntry(userId, {
          symbol: tradeData.symbol,
          direction: tradeData.direction,
          shares: positionPayload.shares,
          price: positionPayload.price,
          stopLoss: positionPayload.stopLoss,
          strategyId: tradeData.strategyId,
          timestamp: positionPayload.timestamp,
        });
        if (audit) Object.assign(positionPayload, audit);
      }
    }

    // Atomic：deposit + trade + firstPosition 一起成功或一起失敗
    const tradeId = await prisma.$transaction(async (tx) => {
      if (depositPayload) {
        await tx.accountTransaction.create({ data: depositPayload });
      }

      const created = await tx.trade.create({ data: tradeData });

      if (positionPayload) {
        await tx.positionAdjustment.create({
          data: {
            ...positionPayload,
            tradeId: created.id,
            // 手動開單的第一筆也要有指紋，否則匯出後再匯入會認不出它（TD-112 匯出#2）
            fingerprint: buildFingerprint({
              timestamp: positionPayload.timestamp,
              symbol: tradeData.symbol,
              action: positionPayload.action,
              shares: positionPayload.shares,
              price: positionPayload.price,
            }),
          },
        });
      }

      return created.id;
    });

    // 後置作業：重算 metrics（會連帶觸發快照），或單純更新快照
    if (positionPayload) {
      await this.calculateTradeMetrics(tradeId);
    } else if (depositPayload) {
      await AccountService.createOrUpdateSnapshot(userId, depositPayload.date);
    }

    return await prisma.trade.findUnique({
      where: { id: tradeId },
      include: {
        positionAdjustments: {
          where: { deletedAt: null },
          orderBy: { timestamp: 'asc' },
        },
      },
    });
  }

  async updateTrade(id, data, userId) {
    const trade = await prisma.trade.findUnique({
      where: { id },
    });

    if (!trade) {
      throw new NotFoundError('Trade not found');
    }

    // 檢查是否為該用戶的交易
    if (trade.userId !== userId) {
      throw new AppError('Access denied', 403);
    }

    const allowedFields = [
      'symbol',
      'direction',
      'createdAt',
      'reviewNotes',
      'errorCategory',
      'emotion',
      'followedDiscipline',
      'selfRating',
      'strategyId',
    ];

    const updateData = {};
    for (const field of allowedFields) {
      if (data[field] !== undefined) {
        updateData[field] = data[field];
      }
    }

    if (Object.keys(updateData).length === 0) {
      throw new AppError(
        'No valid fields to update. Allowed: symbol, direction, createdAt, reviewNotes, errorCategory, emotion, followedDiscipline, selfRating, strategyId',
        400
      );
    }

    // 驗證 direction 必須是 'long' 或 'short'
    if (updateData.direction && !['long', 'short'].includes(updateData.direction)) {
      throw new AppError('Direction must be either "long" or "short"', 400);
    }

    // 處理 createdAt（YYYY-MM-DD 字串轉 Date）
    if (updateData.createdAt) {
      if (typeof updateData.createdAt === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(updateData.createdAt)) {
        updateData.createdAt = new Date(updateData.createdAt + 'T00:00:00.000Z');
      } else if (!(updateData.createdAt instanceof Date)) {
        updateData.createdAt = new Date(updateData.createdAt);
      }
    }

    // 策略 fallback：若使用者把策略清空、或傳入不存在的 strategyId，
    // 一律導向該使用者的系統「未分類」策略，讓統計永遠涵蓋所有交易
    if (updateData.strategyId !== undefined) {
      if (updateData.strategyId) {
        const strategy = await prisma.strategy.findUnique({
          where: { id: updateData.strategyId },
          select: { id: true, userId: true },
        });
        if (!strategy || strategy.userId !== userId) {
          const systemStrategy = await strategyService.ensureSystemStrategy(userId);
          updateData.strategyId = systemStrategy.id;
        }
      } else {
        const systemStrategy = await strategyService.ensureSystemStrategy(userId);
        updateData.strategyId = systemStrategy.id;
      }
    }

    const directionChanged = updateData.direction && updateData.direction !== trade.direction;
    const strategyIdChanged =
      updateData.strategyId !== undefined && updateData.strategyId !== trade.strategyId;
    const previousStrategyId = trade.strategyId;

    await prisma.trade.update({
      where: { id },
      data: updateData,
    });

    // direction 變更會影響 entryCount（多單算 buy、空單算 sell），重算 metrics
    // calculateTradeMetrics 內部會刷新「目前」綁定的策略；若 strategyId 從 A 變 B，
    // 還要額外刷新 A，避免 A 的快照保留已搬走的交易。
    if (directionChanged) {
      await this.calculateTradeMetrics(id);
    }

    if (strategyIdChanged) {
      try {
        await strategyService.refreshSnapshotsForStrategies(
          [previousStrategyId, updateData.strategyId].filter(Boolean)
        );
      } catch (err) {
        console.error('[TradeService] Failed to refresh strategy snapshot:', err.message);
      }
    }

    return await prisma.trade.findUnique({
      where: { id },
      include: {
        positionAdjustments: true,
        strategy: {
          select: { id: true, name: true, category: true },
        },
      },
    });
  }

  /**
   * 批次改標策略
   * - 只動屬於該使用者的交易；其他人的 id 直接忽略（不洩漏是否存在）
   * - 同時清掉這些交易在 TradeStrategy 的舊連結，否則績效回算（兩個來源取聯集）
   *   會讓交易同時算進新舊兩個策略
   * @returns {{ updated: number, skipped: number }}
   */
  async batchUpdateStrategy(userId, tradeIds, strategyId) {
    if (!Array.isArray(tradeIds) || tradeIds.length === 0) {
      throw new AppError('tradeIds is required', 400);
    }
    const ids = [...new Set(tradeIds.filter((v) => typeof v === 'string' && v))];
    if (ids.length === 0) throw new AppError('tradeIds is required', 400);
    if (ids.length > MAX_BATCH_TRADES) {
      throw new AppError(`一次最多改標 ${MAX_BATCH_TRADES} 筆`, 400);
    }
    if (!strategyId || typeof strategyId !== 'string') {
      throw new AppError('strategyId is required', 400);
    }

    const target = await prisma.strategy.findUnique({
      where: { id: strategyId },
      select: { id: true, userId: true },
    });
    if (!target || target.userId !== userId) {
      throw new NotFoundError('Strategy not found');
    }

    const owned = await prisma.trade.findMany({
      where: { id: { in: ids }, userId },
      select: { id: true, strategyId: true, strategies: { select: { strategyId: true } } },
    });
    const ownedIds = owned.map((t) => t.id);
    if (ownedIds.length === 0) return { updated: 0, skipped: ids.length };

    const affectedStrategyIds = new Set([strategyId]);
    for (const t of owned) {
      if (t.strategyId) affectedStrategyIds.add(t.strategyId);
      for (const link of t.strategies) affectedStrategyIds.add(link.strategyId);
    }

    await prisma.$transaction([
      prisma.tradeStrategy.deleteMany({ where: { tradeId: { in: ownedIds } } }),
      prisma.trade.updateMany({
        where: { id: { in: ownedIds }, userId },
        data: { strategyId },
      }),
    ]);

    try {
      await strategyService.refreshSnapshotsForStrategies([...affectedStrategyIds]);
    } catch (err) {
      console.error('[TradeService] Failed to refresh strategy snapshot:', err.message);
    }

    return { updated: ownedIds.length, skipped: ids.length - ownedIds.length };
  }

  async deleteTrade(id, userId) {
    const trade = await prisma.trade.findUnique({
      where: { id },
    });

    if (!trade) {
      throw new NotFoundError('Trade not found');
    }

    // 檢查是否為該用戶的交易
    if (trade.userId !== userId) {
      throw new AppError('Access denied', 403);
    }

    // 刪除前先收集綁定的策略 ID，刪除後刷新這些策略的快照
    const linkedStrategyIds = await strategyService.getLinkedStrategyIds(id);

    await prisma.trade.delete({
      where: { id },
    });

    try {
      await strategyService.refreshSnapshotsForStrategies(linkedStrategyIds);
    } catch (err) {
      console.error('[TradeService] Failed to refresh strategy snapshot:', err.message);
    }

    return { message: 'Trade deleted successfully' };
  }

  /**
   * 根據 positionAdjustments 計算並更新 Trade 的持倉統計和盈虧分析
   * @param {string} tradeId - Trade ID
   * @returns {Promise<{totalShares: number|null, avgPrice: number|null, totalValue: number|null, totalFee: number|null, entryCount: number|null, holdingDuration: number|null}>}
   */
  async calculateTradeMetrics(tradeId) {
    const adjustments = await prisma.positionAdjustment.findMany({
      where: { 
        tradeId,
        deletedAt: null,  // 只計算未刪除的記錄
      },
      orderBy: { timestamp: 'asc' },
    });

    // 取得當前 trade 的狀態和方向
    const currentTrade = await prisma.trade.findUnique({
      where: { id: tradeId },
      select: { status: true, closedAt: true, direction: true },
    });

    if (!currentTrade) {
      throw new NotFoundError('Trade not found');
    }

    if (adjustments.length === 0) {
      // 沒有 adjustments，清空相關欄位
      await prisma.trade.update({
        where: { id: tradeId },
        data: {
          totalShares: null,
          avgPrice: null,
          avgSellPrice: null,
          totalValue: null,
          totalFee: null,
          entryCount: 0,  // 沒有 adjustments 時，entryCount 應該是 0
          holdingDuration: null,
        },
      });
      return {
        totalShares: null,
        avgPrice: null,
        avgSellPrice: null,
        totalValue: null,
        totalFee: null,
        entryCount: 0,  // 沒有 adjustments 時，entryCount 應該是 0
        holdingDuration: null,
      };
    }

    // 計算總股數和總成本
    let totalShares = 0;
    let totalCost = 0; // 總成本（含手續費）
    let totalFee = 0; // 總手續費
    let totalTax = 0; // 總證交稅
    let totalBuyCost = 0; // 買入總成本（不含手續費）
    let totalSellRevenue = 0; // 賣出總收入（不含手續費）
    let totalSellShares = 0; // 賣出總股數
    let totalSellValue = 0; // 賣出成交總額（股數 × 價格）

    for (const adj of adjustments) {
      const shares = adj.shares;
      const price = parseFloat(adj.price);
      const fee = adj.fee || 0;
      const tax = adj.tax || 0;
      totalFee += fee; // 累加所有手續費
      totalTax += tax; // 累加所有證交稅

      if (adj.action === 'buy') {
        // 買入：增加股數和成本
        totalShares += shares;
        totalCost += (shares * price) + fee;
        totalBuyCost += shares * price;
      } else if (adj.action === 'sell') {
        // 賣出：減少股數，成本按當前平均成本計算
        totalSellRevenue += shares * price;
        totalSellShares += shares;
        totalSellValue += shares * price;
        if (totalShares > 0) {
          const avgCostPerShare = totalCost / totalShares;
          const sharesToSell = Math.min(shares, totalShares);
          totalShares -= sharesToSell;
          totalCost -= (sharesToSell * avgCostPerShare) + fee;
        }
      }
    }

    // 計算平均價格（保留小數點後2位）
    const avgPrice = totalShares > 0
      ? parseFloat((totalCost / totalShares).toFixed(2))
      : null;

    // 計算平均賣價（加權平均，不含手續費/稅）
    const avgSellPrice = totalSellShares > 0
      ? parseFloat((totalSellValue / totalSellShares).toFixed(2))
      : null;

    // 計算總價值（總股數 * 平均價格）
    const totalValue = totalShares > 0 && avgPrice
      ? parseFloat((totalShares * avgPrice).toFixed(2))
      : null;

    // 計算建倉次數（根據 direction 判斷）
    let entryCount = 0;
    if (currentTrade.direction === 'long') {
      // 多單：計算 buy 的次數
      entryCount = adjustments.filter(adj => adj.action === 'buy').length;
    } else if (currentTrade.direction === 'short') {
      // 空單：計算 sell 的次數
      entryCount = adjustments.filter(adj => adj.action === 'sell').length;
    } else {
      // 容錯處理：如果 direction 不是預期值，根據第一個 adjustment 的 action 判斷
      if (adjustments.length > 0) {
        const firstAction = adjustments[0].action;
        if (firstAction === 'buy') {
          // 如果第一個是 buy，假設是多單，計算 buy 的次數
          entryCount = adjustments.filter(adj => adj.action === 'buy').length;
        } else if (firstAction === 'sell') {
          // 如果第一個是 sell，假設是空單，計算 sell 的次數
          entryCount = adjustments.filter(adj => adj.action === 'sell').length;
        }
      }
    }

    // 計算持有時間（天數）
    let holdingDuration = null;
    if (adjustments.length > 0) {
      const firstTimestamp = adjustments[0].timestamp;
      const endTime = currentTrade.closedAt || new Date();
      const diffMs = endTime - firstTimestamp;
      const diffDays = diffMs / (1000 * 60 * 60 * 24);
      holdingDuration = Math.max(0, parseFloat((Math.round(diffDays * 10) / 10).toFixed(1))); // 保留小數點後1位，最小為 0
    }

    // 判斷是否應該自動設為 closed（倉位為 0）
    const shouldBeClosed = totalShares === 0;

    // 計算損益（僅在已平倉時計算）
    let grossProfitLoss = null;
    let netProfitLoss = null;
    if (shouldBeClosed && adjustments.length > 0) {
      grossProfitLoss = Math.round(totalSellRevenue - totalBuyCost);
      netProfitLoss = Math.round(grossProfitLoss - totalFee - totalTax);
    }

    // 準備更新資料
    const updateData = {
      totalShares: totalShares > 0 ? totalShares : null,
      avgPrice: avgPrice ? avgPrice : null,
      avgSellPrice,
      totalValue: totalValue ? totalValue : null,
      totalFee: totalFee > 0 ? totalFee : null,
      totalTax: totalTax > 0 ? totalTax : null,
      entryCount: entryCount,  // 保留 0，不要設為 null
      holdingDuration: holdingDuration !== null ? holdingDuration : null,
      grossProfitLoss,
      netProfitLoss,
    };

    // 如果倉位為 0，自動設為 closed
    if (shouldBeClosed && currentTrade.status !== 'closed') {
      updateData.status = 'closed';
      // 如果還沒有 closedAt，設定為當前時間
      if (!currentTrade.closedAt) {
        updateData.closedAt = new Date();
      }
    }

    // 更新 Trade 表
    await prisma.trade.update({
      where: { id: tradeId },
      data: updateData,
    });

    // 每次 metrics 更新都觸發快照更新（因為交易會影響現金餘額）
    const trade = await prisma.trade.findUnique({
      where: { id: tradeId },
      select: { userId: true },
    });
    if (trade) {
      try {
        await AccountService.createOrUpdateSnapshot(trade.userId, new Date());
      } catch (err) {
        console.error('[TradeService] Failed to update snapshot:', err.message);
      }
    }

    // 同步刷新此交易綁定的策略績效快照（status / netProfitLoss 可能已變動）
    try {
      const ids = await strategyService.getLinkedStrategyIds(tradeId);
      await strategyService.refreshSnapshotsForStrategies(ids);
    } catch (err) {
      console.error('[TradeService] Failed to refresh strategy snapshot:', err.message);
    }

    return {
      totalShares: totalShares > 0 ? totalShares : null,
      avgPrice,
      avgSellPrice,
      totalValue,
      totalFee: totalFee > 0 ? totalFee : null,
      totalTax: totalTax > 0 ? totalTax : null,
      entryCount: entryCount,
      holdingDuration: holdingDuration !== null ? holdingDuration : null,
      grossProfitLoss,
      netProfitLoss,
      status: updateData.status || currentTrade.status,
    };
  }
}

export default new TradeService();
