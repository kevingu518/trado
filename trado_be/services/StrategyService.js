import prisma from '../config/database.js';
import { NotFoundError, AppError } from '../errors/index.js';

const STATUS_VALUES = ['WATCHING', 'PAPER', 'LIVE', 'PAUSED', 'RETIRED'];
// 可被新交易選用的狀態；isActive 由 status 推導，避免兩個開關互相矛盾
const SELECTABLE_STATUSES = new Set(['PAPER', 'LIVE']);

const emptyToNull = (v) => (v === '' || v === undefined ? null : v);

/**
 * 驗證並正規化結構化風控欄位。只處理 data 裡出現的 key，回傳可直接寫進 prisma 的片段。
 */
export const normalizeRiskFields = (data) => {
  const out = {};
  const pct = (key, label, max = 100) => {
    if (!(key in data)) return;
    const v = emptyToNull(data[key]);
    if (v === null) { out[key] = null; return; }
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0 || n > max) {
      throw new AppError(`${label}必須介於 0 到 ${max} 之間`, 400);
    }
    out[key] = n;
  };
  pct('riskPerTradePct', '單筆風險 %');
  pct('capitalAllocationPct', '資金配置 %');

  for (const [key, label] of [['holdingDaysMin', '預期持有天數下限'], ['holdingDaysMax', '預期持有天數上限']]) {
    if (!(key in data)) continue;
    const v = emptyToNull(data[key]);
    if (v === null) { out[key] = null; continue; }
    const n = Number(v);
    if (!Number.isInteger(n) || n < 0 || n > 3650) {
      throw new AppError(`${label}必須是 0～3650 的整數`, 400);
    }
    out[key] = n;
  }
  const min = out.holdingDaysMin ?? (('holdingDaysMin' in out) ? null : undefined);
  const max = out.holdingDaysMax ?? (('holdingDaysMax' in out) ? null : undefined);
  if (min != null && max != null && min > max) {
    throw new AppError('預期持有天數下限不可大於上限', 400);
  }

  if ('killCriteria' in data) {
    const v = typeof data.killCriteria === 'string' ? data.killCriteria.trim() : '';
    out.killCriteria = v || null;
  }

  if ('status' in data && data.status != null) {
    if (!STATUS_VALUES.includes(data.status)) {
      throw new AppError(`status must be one of: ${STATUS_VALUES.join(', ')}`, 400);
    }
    out.status = data.status;
    out.isActive = SELECTABLE_STATUSES.has(data.status);
  }
  return out;
};

// 每位使用者最多可建立的策略數（需與前端 strategy.config.js 同步）
const MAX_STRATEGIES_PER_USER = 20;

// 系統建立的「雜項」策略名稱（每位使用者一筆，匯整所有未指定策略的交易）
export const SYSTEM_STRATEGY_NAME = '雜項';

class StrategyService {
  async getAllStrategies(userId, options = {}) {
    const {
      page = 1,
      limit = 20,
      category,
      isActive,
      sortBy = 'createdAt',
      sortOrder = 'desc',
    } = options;

    // 驗證參數
    const pageNum = Math.max(1, parseInt(page) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(limit) || 20)); // 最多 100 筆
    const skip = (pageNum - 1) * limitNum;

    // 建立 where 條件
    const where = {
      userId,
      ...(category && { category }),
      ...(isActive !== undefined && { isActive: isActive === 'true' || isActive === true }),
    };

    // 建立排序條件
    const orderBy = {};
    const validSortFields = ['createdAt', 'updatedAt', 'name', 'category'];
    const sortField = validSortFields.includes(sortBy) ? sortBy : 'createdAt';
    const order = sortOrder.toLowerCase() === 'asc' ? 'asc' : 'desc';
    orderBy[sortField] = order;

    // 並行查詢：取得資料和總數（列表同時帶入當前績效快照）
    const [strategies, total] = await Promise.all([
      prisma.strategy.findMany({
        where,
        orderBy,
        skip,
        take: limitNum,
        include: {
          performance: {
            where: { isCurrentSnapshot: true },
            take: 1,
          },
        },
      }),
      prisma.strategy.count({ where }),
    ]);

    // 缺快照的策略先補一份（僅第一次載入會跑，之後都有快照）
    await Promise.all(
      strategies.map(async (s) => {
        if (!s.performance || s.performance.length === 0) {
          const perf = await this.calculateAndCreateSnapshot(s.id);
          s.performance = [perf];
        }
      })
    );

    // 攤平 performance[0] 為 stats，方便前端使用
    const strategiesWithStats = strategies.map((s) => {
      const { performance, ...rest } = s;
      return { ...rest, stats: performance?.[0] ?? null };
    });

    const totalPages = Math.ceil(total / limitNum);

    return {
      strategies: strategiesWithStats,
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

  async getStrategyById(id, userId) {
    const strategy = await prisma.strategy.findUnique({
      where: { id },
    });

    if (!strategy) {
      throw new NotFoundError('Strategy not found');
    }

    // 檢查是否為該用戶的策略
    if (strategy.userId !== userId) {
      throw new AppError('Access denied', 403);
    }

    return strategy;
  }

  async createStrategy(data, userId) {
    // 驗證必填欄位
    if (!data.name) {
      throw new AppError('Name is required', 400);
    }

    // 驗證 category 必須是有效的值
    const validCategories = ['TREND_FOLLOWING', 'CONTRARIAN', 'DAY_TRADING', 'DIVIDEND_INVESTING'];
    if (data.category && !validCategories.includes(data.category)) {
      throw new AppError(
        `Category must be one of: ${validCategories.join(', ')}`,
        400
      );
    }

    // 檢查建立數量上限（系統策略不計入）
    const count = await prisma.strategy.count({ where: { userId, isSystem: false } });
    if (count >= MAX_STRATEGIES_PER_USER) {
      throw new AppError(
        `策略數量已達上限 (${MAX_STRATEGIES_PER_USER})，請先刪除不需要的策略`,
        400
      );
    }

    // 不允許使用者透過 API 自行建立系統策略
    const { isSystem: _ignoreIsSystem, ...safeData } = data;
    const risk = normalizeRiskFields(safeData);
    if (!('status' in risk) && safeData.isActive === false) {
      risk.status = 'PAUSED';
      risk.isActive = false;
    }

    return await prisma.strategy.create({
      data: {
        ...safeData,
        ...risk,
        userId,
      },
    });
  }

  async updateStrategy(id, data, userId) {
    const strategy = await prisma.strategy.findUnique({
      where: { id },
    });

    if (!strategy) {
      throw new NotFoundError('Strategy not found');
    }

    // 檢查是否為該用戶的策略
    if (strategy.userId !== userId) {
      throw new AppError('Access denied', 403);
    }

    if (strategy.isSystem) {
      throw new AppError('系統策略不可編輯', 400);
    }

    // 驗證 category 必須是有效的值
    const validCategories = ['TREND_FOLLOWING', 'CONTRARIAN', 'DAY_TRADING', 'DIVIDEND_INVESTING'];
    if (data.category !== undefined && data.category !== null && !validCategories.includes(data.category)) {
      throw new AppError(
        `Category must be one of: ${validCategories.join(', ')}`,
        400
      );
    }

    // 不允許切換 isSystem 旗標
    const { isSystem: _ignoreIsSystem, ...safeData } = data;
    const risk = normalizeRiskFields(safeData);
    // 舊版前端只送 isActive：沒帶 status 時，把開關換算成狀態，兩者才不會分岔
    if (!('status' in risk) && 'isActive' in safeData) {
      if (safeData.isActive && !SELECTABLE_STATUSES.has(strategy.status)) risk.status = 'LIVE';
      if (!safeData.isActive && SELECTABLE_STATUSES.has(strategy.status)) risk.status = 'PAUSED';
    }
    const updateData = { ...safeData, ...risk };
    // 比對最終狀態，isActive 一律以 status 為準
    if ('status' in risk) updateData.isActive = SELECTABLE_STATUSES.has(risk.status);

    return await prisma.strategy.update({
      where: { id },
      data: updateData,
    });
  }

  async deleteStrategy(id, userId) {
    const strategy = await prisma.strategy.findUnique({
      where: { id },
    });

    if (!strategy) {
      throw new NotFoundError('Strategy not found');
    }

    // 檢查是否為該用戶的策略
    if (strategy.userId !== userId) {
      throw new AppError('Access denied', 403);
    }

    if (strategy.isSystem) {
      throw new AppError('系統策略不可刪除', 400);
    }

    await prisma.strategy.delete({
      where: { id },
    });

    return { message: 'Strategy deleted successfully' };
  }

  /**
   * 取得或建立使用者的系統「未分類」策略
   * 用於：使用者建立後初始化、交易未指定策略時 fallback
   */
  async ensureSystemStrategy(userId, txClient = null) {
    const client = txClient || prisma;
    const existing = await client.strategy.findFirst({
      where: { userId, isSystem: true },
      select: { id: true },
    });
    if (existing) return existing;

    return await client.strategy.create({
      data: {
        userId,
        name: SYSTEM_STRATEGY_NAME,
        isSystem: true,
        isActive: true,
      },
      select: { id: true },
    });
  }

  /**
   * 從交易資料計算策略績效
   * @param {string} strategyId - 策略 ID
   * @param {Date} periodStart - 統計期間開始（可選）
   * @param {Date} periodEnd - 統計期間結束（可選）
   * @returns {Promise<Object>} 績效資料
   */
  async calculatePerformanceFromTrades(strategyId, periodStart = null, periodEnd = null) {
    // 建立時間範圍條件
    const dateFilter = {};
    if (periodStart) {
      dateFilter.gte = periodStart;
    }
    if (periodEnd) {
      dateFilter.lte = periodEnd;
    }

    // 取得該策略的所有已結束交易
    const whereClause = {
      status: 'closed',
      closedAt: { not: null },
      OR: [
        { strategyId },
        { strategies: { some: { strategyId } } }
      ],
    };

    // 如果有時間範圍，加入 closedAt 條件
    if (Object.keys(dateFilter).length > 0) {
      whereClause.closedAt = dateFilter;
    }

    const trades = await prisma.trade.findMany({
      where: whereClause,
      select: {
        netProfitLoss: true,
        holdingDuration: true,
        closedAt: true,
        createdAt: true,
      },
      orderBy: { closedAt: 'asc' },
    });

    if (trades.length === 0) {
      return {
        totalProfitLoss: 0,
        winRate: null,
        riskRewardRatio: null,
        avgHoldingDuration: null,
        maxDrawdown: null,
        totalTrades: 0,
        winningTrades: 0,
        losingTrades: 0,
      };
    }

    // 計算總盈虧
    const totalProfitLoss = trades.reduce((sum, trade) => 
      sum + (trade.netProfitLoss || 0), 0
    );

    // 計算勝率
    const winningTrades = trades.filter(t => (t.netProfitLoss || 0) > 0);
    const losingTrades = trades.filter(t => (t.netProfitLoss || 0) < 0);
    const winRate = trades.length > 0 
      ? (winningTrades.length / trades.length) * 100 
      : null;

    // 計算風險報酬比（平均獲利 / 平均虧損）
    const profits = winningTrades.map(t => t.netProfitLoss);
    const losses = losingTrades.map(t => Math.abs(t.netProfitLoss));
    
    const avgProfit = profits.length > 0 
      ? profits.reduce((a, b) => a + b, 0) / profits.length 
      : 0;
    const avgLoss = losses.length > 0 
      ? losses.reduce((a, b) => a + b, 0) / losses.length 
      : 0;
    
    const riskRewardRatio = avgLoss > 0 ? avgProfit / avgLoss : null;

    // 計算平均持倉時間
    const durations = trades
      .filter(t => t.holdingDuration !== null && t.holdingDuration !== undefined)
      .map(t => Number(t.holdingDuration));
    const avgHoldingDuration = durations.length > 0
      ? durations.reduce((a, b) => a + b, 0) / durations.length
      : null;

    // 計算最大回撤（從最高點到最低點的跌幅）
    let peak = 0;
    let maxDrawdown = 0;
    let cumulativeProfit = 0;

    for (const trade of trades) {
      cumulativeProfit += (trade.netProfitLoss || 0);
      if (cumulativeProfit > peak) {
        peak = cumulativeProfit;
      }
      const drawdown = peak > 0 
        ? ((cumulativeProfit - peak) / peak) * 100 
        : 0;
      if (drawdown < maxDrawdown) {
        maxDrawdown = drawdown;
      }
    }

    // 這三個欄位在 DB 是 Decimal(5,2)（上限 999.99）。平均虧損很小時風險報酬比、
    // 累積獲利很小的早期回撤都可能遠超上限，不夾住會讓整筆快照寫入失敗。
    const clamp = (v) => Math.max(-999.99, Math.min(999.99, v));

    return {
      totalProfitLoss,
      winRate: winRate !== null ? Number(clamp(winRate).toFixed(2)) : null,
      riskRewardRatio: riskRewardRatio !== null ? Number(clamp(riskRewardRatio).toFixed(2)) : null,
      avgHoldingDuration: avgHoldingDuration !== null ? Number(avgHoldingDuration.toFixed(1)) : null,
      maxDrawdown: maxDrawdown !== 0 ? Number(clamp(maxDrawdown).toFixed(2)) : null,
      totalTrades: trades.length,
      winningTrades: winningTrades.length,
      losingTrades: losingTrades.length,
    };
  }

  /**
   * 計算並建立或更新當前快照
   * @param {string} strategyId - 策略 ID
   * @param {Date} periodStart - 統計期間開始（可選）
   * @param {Date} periodEnd - 統計期間結束（可選）
   * @returns {Promise<Object>} 績效快照
   */
  async calculateAndCreateSnapshot(strategyId, periodStart = null, periodEnd = null) {
    // 計算績效
    const performance = await this.calculatePerformanceFromTrades(
      strategyId, 
      periodStart, 
      periodEnd
    );

    // 取得當前快照
    const current = await prisma.strategyPerformance.findFirst({
      where: { 
        strategyId, 
        isCurrentSnapshot: true,
        ...(periodStart === null && periodEnd === null ? {} : {
          periodStart: periodStart || null,
          periodEnd: periodEnd || null,
        })
      }
    });

    const snapshotDate = periodEnd || new Date();

    if (current) {
      // 更新現有快照
      return await prisma.strategyPerformance.update({
        where: { id: current.id },
        data: {
          ...performance,
          sourceType: 'auto',
          snapshotDate,
          periodStart,
          periodEnd,
        }
      });
    } else {
      // 建立新快照
      return await prisma.strategyPerformance.create({
        data: {
          strategyId,
          ...performance,
          isCurrentSnapshot: periodStart === null && periodEnd === null, // 只有全部歷史才是當前快照
          sourceType: 'auto',
          snapshotDate,
          periodStart,
          periodEnd,
        }
      });
    }
  }

  /**
   * 取得策略的當前績效快照
   * @param {string} strategyId - 策略 ID
   * @param {string} userId - 使用者 ID（用於權限檢查）
   * @returns {Promise<Object>} 績效快照
   */
  async getCurrentPerformance(strategyId, userId) {
    // 驗證策略權限
    await this.getStrategyById(strategyId, userId);

    // 取得當前快照
    let performance = await prisma.strategyPerformance.findFirst({
      where: { 
        strategyId, 
        isCurrentSnapshot: true 
      }
    });

    // 如果沒有快照，自動計算並建立
    if (!performance) {
      performance = await this.calculateAndCreateSnapshot(strategyId);
    }

    return performance;
  }

  /**
   * 手動更新績效（使用者直接輸入）
   * @param {string} strategyId - 策略 ID
   * @param {Object} data - 績效資料
   * @param {string} userId - 使用者 ID
   * @returns {Promise<Object>} 更新後的績效快照
   */
  async updatePerformanceManually(strategyId, data, userId) {
    // 驗證權限
    await this.getStrategyById(strategyId, userId);

    // 取得或建立當前快照
    let current = await prisma.strategyPerformance.findFirst({
      where: { strategyId, isCurrentSnapshot: true }
    });

    if (!current) {
      // 如果沒有快照，先建立一個
      current = await prisma.strategyPerformance.create({
        data: {
          strategyId,
          isCurrentSnapshot: true,
          sourceType: 'manual',
          snapshotDate: new Date(),
          periodStart: null,
          periodEnd: null,
        }
      });
    }

    // 更新為手動輸入的數值
    return await prisma.strategyPerformance.update({
      where: { id: current.id },
      data: {
        totalProfitLoss: data.totalProfitLoss,
        winRate: data.winRate,
        riskRewardRatio: data.riskRewardRatio,
        avgHoldingDuration: data.avgHoldingDuration,
        maxDrawdown: data.maxDrawdown,
        totalTrades: data.totalTrades,
        winningTrades: data.winningTrades,
        losingTrades: data.losingTrades,
        sourceType: 'manual', // 標記為手動輸入
      }
    });
  }

  /**
   * 取得策略的所有快照
   * @param {string} strategyId - 策略 ID
   * @param {string} userId - 使用者 ID
   * @returns {Promise<Array>} 快照列表
   */
  async getStrategySnapshots(strategyId, userId) {
    // 驗證權限
    await this.getStrategyById(strategyId, userId);

    return await prisma.strategyPerformance.findMany({
      where: { strategyId },
      orderBy: { snapshotDate: 'desc' },
    });
  }

  /**
   * 建立特定期間的快照
   * @param {string} strategyId - 策略 ID
   * @param {Date} periodStart - 期間開始
   * @param {Date} periodEnd - 期間結束
   * @param {string} userId - 使用者 ID
   * @returns {Promise<Object>} 新建立的快照
   */
  async createPeriodSnapshot(strategyId, periodStart, periodEnd, userId) {
    // 驗證權限
    await this.getStrategyById(strategyId, userId);

    // 計算該期間的績效
    const performance = await this.calculatePerformanceFromTrades(
      strategyId, 
      periodStart, 
      periodEnd
    );

    // 建立新快照（不設為當前快照）
    return await prisma.strategyPerformance.create({
      data: {
        strategyId,
        ...performance,
        isCurrentSnapshot: false, // 歷史快照
        sourceType: 'auto',
        snapshotDate: periodEnd,
        periodStart,
        periodEnd,
      }
    });
  }

  /**
   * 更新 getStrategyById 以包含績效資料
   */
  async getStrategyByIdWithPerformance(id, userId) {
    const strategy = await prisma.strategy.findUnique({
      where: { id },
      include: {
        performance: {
          where: { isCurrentSnapshot: true },
          take: 1,
        }
      }
    });

    if (!strategy) {
      throw new NotFoundError('Strategy not found');
    }

    // 檢查是否為該用戶的策略
    if (strategy.userId !== userId) {
      throw new AppError('Access denied', 403);
    }

    // 如果沒有快照，自動計算並建立
    if (!strategy.performance || strategy.performance.length === 0) {
      const performance = await this.calculateAndCreateSnapshot(id);
      strategy.performance = [performance];
    }

    return strategy;
  }

  /**
   * 取得指定交易已綁定的所有策略 ID（包含 Trade.strategyId 與 TradeStrategy 關聯表）
   */
  async getLinkedStrategyIds(tradeId) {
    const trade = await prisma.trade.findUnique({
      where: { id: tradeId },
      select: {
        strategyId: true,
        strategies: { select: { strategyId: true } },
      },
    });
    if (!trade) return [];
    const ids = [trade.strategyId, ...trade.strategies.map((s) => s.strategyId)].filter(Boolean);
    return [...new Set(ids)];
  }

  /**
   * 重算指定策略的當前快照，個別失敗不會中斷其他策略
   */
  async refreshSnapshotsForStrategies(strategyIds) {
    const unique = [...new Set((strategyIds || []).filter(Boolean))];
    if (unique.length === 0) return;
    await Promise.all(
      unique.map((id) =>
        this.calculateAndCreateSnapshot(id).catch((err) => {
          console.error(`[StrategyService] Failed to refresh snapshot for ${id}:`, err.message);
        })
      )
    );
  }
}

export default new StrategyService();
