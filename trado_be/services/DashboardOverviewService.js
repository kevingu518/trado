import prisma from '../config/database.js';
import EquityService from './EquityService.js';
import RiskExposureService from './RiskExposureService.js';
import RiskBudgetService from './RiskBudgetService.js';
import { DEFAULT_BENCHMARK } from '../utils/benchmarks.js';

/**
 * 儀表板首屏：今日資產 / 今日績效 / 風險總覽（TD-118）
 *
 * 三塊數字都只回答一個問題，而且都必須對得上其他頁面：
 *   資產  → EquityService.getValuation（與交易紀錄頁同一份估值）
 *   今日  → EquityService.buildSeries 最後兩點（不靠 BalanceSnapshot，
 *           避免快照時點早於收盤抓價造成落後一天）
 *   風險  → RiskExposureService.getExposure（門檻來自 RiskBudgetService）
 *
 * 資料品質原則：算不出來回 null，不回 0。null 與「沒有風險」是兩件事，
 * 前端一律顯示「—」或「資料累積中」。
 */

const round = (v, digits = 4) => (v == null || !Number.isFinite(v) ? null : Number(v.toFixed(digits)));

const todayTaipeiIso = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(new Date());

const nextIso = (iso) => {
  const d = new Date(`${iso}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
};

/** 市場狀態：今天的收盤價是否已更新，決定首屏顯示「今日收盤」還是「休市」 */
const marketStatusOf = (asOf, today) => {
  if (asOf === today) return 'trading_day';
  const dow = new Date(`${today}T00:00:00.000Z`).getUTCDay(); // 0 = 週日、6 = 週六
  if (dow === 0 || dow === 6) return 'weekend';
  // 平日但今天還沒有收盤價：可能休市，也可能抓價 job 還沒跑完
  return 'awaiting_close';
};

class DashboardOverviewService {
  /**
   * @param {string} userId
   * @param {Object} [options]
   * @param {string} [options.benchmark] 白名單檢查已在 controller 做
   */
  async getOverview(userId, { benchmark = DEFAULT_BENCHMARK } = {}) {
    const today = todayTaipeiIso();

    const [valuation, series, budget] = await Promise.all([
      EquityService.getValuation(userId),
      EquityService.buildSeries(userId, { benchmark }),
      RiskBudgetService.getBudget(userId),
    ]);

    const days = series.days || [];
    const lastDay = days.length ? days[days.length - 1] : null;
    const prevDay = days.length > 1 ? days[days.length - 2] : null;

    // 今日損益的歸日：有收盤價時就是最後一個交易日；若今天有成交、
    // 今天收盤價還沒 publish，buildSeries 會多留一格，也用那一格
    const asOf = lastDay ? lastDay.date : null;
    const marketStatus = asOf ? marketStatusOf(asOf, today) : 'awaiting_close';

    const [todayBlock, exposure] = await Promise.all([
      this._buildToday(userId, asOf, prevDay, lastDay, benchmark),
      RiskExposureService.getExposure(userId, { thresholds: budget }),
    ]);

    return {
      asOf,
      isTradingDay: marketStatus === 'trading_day',
      marketStatus,
      account: this._buildAccount(valuation),
      today: todayBlock,
      risk: this._buildRisk(exposure, budget, this._currentDrawdown(days)),
    };
  }

  _buildAccount(valuation) {
    let longValue = 0;
    let shortValue = 0;
    for (const p of valuation.positions || []) {
      if (p.direction === 'short') shortValue += Math.abs(p.marketValue);
      else longValue += p.marketValue;
    }
    const costBase = Math.abs(valuation.costValue);
    return {
      totalAssets: valuation.totalAssets,
      cash: valuation.cashBalance,
      positionValue: valuation.marketValue,
      costValue: valuation.costValue,
      unrealizedPnL: valuation.unrealizedPnL,
      // 多空並存時成本會互相抵銷，所以用成本絕對值當分母
      unrealizedPct: costBase > 0 ? round(valuation.unrealizedPnL / costBase, 4) : null,
      longValue,
      shortValue,
      openPositions: (valuation.positions || []).length,
      missingPriceSymbols: valuation.missingPriceSymbols || [],
    };
  }

  async _buildToday(userId, asOf, prevDay, lastDay, benchmark) {
    if (!asOf || !prevDay || !lastDay || !(prevDay.totalAssets > 0)) {
      return {
        available: false,
        date: asOf,
        prevDate: prevDay ? prevDay.date : null,
        pnl: null,
        returnPct: null,
        realizedPnl: null,
        unrealizedAndCost: null,
        trades: 0,
        wins: 0,
        losses: 0,
        benchmark,
        benchmarkReturn: null,
        excess: null,
      };
    }

    // 已實現損益以 Asia/Taipei 歸日；closedAt 是 timestamp，不能直接比日期字串
    const closedTrades = await prisma.trade.findMany({
      where: {
        userId,
        status: 'closed',
        closedAt: {
          gte: new Date(`${asOf}T00:00:00.000+08:00`),
          lt: new Date(`${nextIso(asOf)}T00:00:00.000+08:00`),
        },
      },
      select: { netProfitLoss: true },
    });

    const realizedPnl = closedTrades.reduce((s, t) => s + (t.netProfitLoss || 0), 0);
    const wins = closedTrades.filter((t) => (t.netProfitLoss || 0) > 0).length;
    const losses = closedTrades.filter((t) => (t.netProfitLoss || 0) < 0).length;

    // 今日損益 =（最後一日資產 − 最後一日出入金）− 前一交易日資產
    const pnl = lastDay.totalAssets - lastDay.netFlow - prevDay.totalAssets;
    const returnPct = pnl / prevDay.totalAssets;

    const benchmarkReturn =
      lastDay.benchmarkClose != null && prevDay.benchmarkClose > 0
        ? lastDay.benchmarkClose / prevDay.benchmarkClose - 1
        : null;

    return {
      available: true,
      date: asOf,
      prevDate: prevDay.date,
      pnl,
      returnPct: round(returnPct, 6),
      realizedPnl,
      // 今日新開倉的手續費也會讓資產變少，混進「未實現」會對不上帳
      unrealizedAndCost: pnl - realizedPnl,
      trades: closedTrades.length,
      wins,
      losses,
      benchmark,
      benchmarkReturn: round(benchmarkReturn, 6),
      excess: benchmarkReturn != null ? round(returnPct - benchmarkReturn, 6) : null,
    };
  }

  _buildRisk(exposure, budget, currentDrawdown) {
    const hasPositions = (exposure.positions || []).length > 0;

    const stopRatio = exposure.stopRisk.ratio;
    const stopBudget = budget.stopRiskMax;
    const stopUsage =
      hasPositions && stopRatio != null && stopBudget > 0 ? stopRatio / stopBudget : null;

    // 族群集中：取實際比重最高的族群，跟單一族群上限比
    const sectorRows = (exposure.sectors.categories || []).filter((c) => c.actualRatio != null);
    const topSector = sectorRows.length
      ? sectorRows.reduce((a, c) => (c.actualRatio > a.actualRatio ? c : a))
      : null;
    const sectorUsage =
      hasPositions && topSector && budget.singleSectorMax > 0
        ? topSector.actualRatio / budget.singleSectorMax
        : null;

    // Beta：區間內用 beta ÷ 上限；超出區間時把超界幅度直接加到 100% 以上
    const betaValue = exposure.beta.portfolio;
    let betaUsage = null;
    if (hasPositions && betaValue != null) {
      if (betaValue > budget.betaHigh) betaUsage = 1 + (betaValue - budget.betaHigh);
      else if (betaValue < budget.betaLow) betaUsage = 1 + (budget.betaLow - betaValue);
      else betaUsage = budget.betaHigh > 0 ? betaValue / budget.betaHigh : null;
    }

    // 使用率＝三組預算的最高者，卡片要標明是哪一組吃掉了額度
    const candidates = [
      { code: 'stop_risk', usage: stopUsage },
      { code: 'sector', usage: sectorUsage },
      { code: 'beta', usage: betaUsage },
    ].filter((c) => c.usage != null);
    const binding = candidates.reduce((a, c) => (!a || c.usage > a.usage ? c : a), null);

    return {
      budgetSource: budget.source || 'default',
      budgetUsage: binding ? round(binding.usage, 4) : null,
      bindingBudget: binding ? binding.code : null,

      totalStopRisk: exposure.stopRisk.total,
      stopRiskRatio: stopRatio,
      stopRiskBudget: stopBudget,
      stopRiskUsage: round(stopUsage, 4),

      topSector: topSector ? topSector.name : null,
      topSectorRatio: topSector ? topSector.actualRatio : null,
      topSectorBudget: budget.singleSectorMax,
      topSectorUsage: round(sectorUsage, 4),

      portfolioBeta: betaValue,
      betaLow: budget.betaLow,
      betaHigh: budget.betaHigh,
      betaUsage: round(betaUsage, 4),

      netExposure: exposure.exposure.netRatio,
      grossExposure: exposure.exposure.grossRatio,
      cashRatio: exposure.exposure.cashRatio,
      top1Weight: exposure.concentration.top1,
      currentDrawdown,
      openPositions: (exposure.positions || []).length,
      noStopCount: (exposure.noStopPositions || []).length,
    };
  }

  /** 當前回撤：最新 TWR 淨值相對歷史高點，與 /analysis 最大回撤同基準（排除出入金） */
  _currentDrawdown(days) {
    let peak = null;
    let last = null;
    for (const d of days) {
      if (d.twrIndex == null) continue;
      if (peak == null || d.twrIndex > peak) peak = d.twrIndex;
      last = d.twrIndex;
    }
    if (peak == null || last == null || !(peak > 0)) return null;
    return round(last / peak - 1, 4);
  }
}

export default new DashboardOverviewService();
