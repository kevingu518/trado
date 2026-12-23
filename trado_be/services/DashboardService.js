import prisma from '../config/database.js';
import EquityService from './EquityService.js';
import RiskService from './RiskService.js';
import { DEFAULT_BENCHMARK } from '../utils/benchmarks.js';

// ── 枚舉中文映射 ──────────────────────────────────────
const EMOTION_LABELS = {
  CALM: '冷靜',
  ANXIOUS: '焦慮',
  EXCITED: '興奮',
  FEARFUL: '恐懼',
  GREEDY: '貪婪',
  CONFIDENT: '自信',
  DOUBTFUL: '猶豫',
  FRUSTRATED: '挫折',
  IMPATIENT: '急躁',
  NEUTRAL: '中性',
};

const ERROR_LABELS = {
  ENTRY_TIMING: '進場時機錯誤',
  EXIT_TIMING: '出場時機錯誤',
  POSITION_SIZE: '部位大小錯誤',
  EMOTION_CONTROL: '情緒控制問題',
  STRATEGY_DEVIATION: '偏離策略',
  RISK_MANAGEMENT: '風險管理問題',
  MARKET_ANALYSIS: '市場分析錯誤',
  OTHER: '其他',
};

/**
 * 勝率的 Wilson 95% 信賴區間
 *
 * 直接拿 wins/n 當勝率，在樣本少時會嚴重高估把握：3 勝 0 敗看起來是 100%，
 * 但它跟 300 勝 0 敗不是同一件事。Wilson 區間在 p 接近 0 或 1、n 很小時仍然穩定
 * （Wald 區間會給出超過 100% 或負的下界），適合這種「勝率」型比例。
 */
const wilsonInterval = (k, n, z = 1.96) => {
  if (n === 0) return { low: null, high: null };
  const phat = k / n;
  const denom = 1 + (z * z) / n;
  const center = (phat + (z * z) / (2 * n)) / denom;
  const margin = (z * Math.sqrt((phat * (1 - phat)) / n + (z * z) / (4 * n * n))) / denom;
  return {
    low: Number((Math.max(0, center - margin) * 100).toFixed(1)),
    high: Number((Math.min(1, center + margin) * 100).toFixed(1)),
  };
};

// 少於這個交易筆數，勝率與盈虧比的信賴區間會太寬，前端標示為小樣本
const MIN_TRADES_FOR_CONFIDENCE = 30;

/** 單筆交易品質統計；儀表板與交易診斷共用，兩邊口徑才一致 */
export const tradeStats = (pnls) => {
  const myPnL = pnls.reduce((a, b) => a + b, 0);
  const tradeCount = pnls.length;
  const avgPnl = tradeCount > 0 ? Math.round(myPnL / tradeCount) : 0;

  const wins = pnls.filter((p) => p > 0);
  const losses = pnls.filter((p) => p < 0);
  const winRate = tradeCount > 0 ? (wins.length / tradeCount) * 100 : 0;

  const avgWin = wins.length > 0 ? wins.reduce((a, b) => a + b, 0) / wins.length : 0;
  const avgLoss =
    losses.length > 0 ? Math.abs(losses.reduce((a, b) => a + b, 0) / losses.length) : 0;
  const rrRatio = avgLoss > 0 ? Number((avgWin / avgLoss).toFixed(2)) : 0;

  // 獲利因子 = 總獲利 / 總虧損（金額加總，不是筆數加總）
  const grossProfit = wins.reduce((a, b) => a + b, 0);
  const grossLoss = Math.abs(losses.reduce((a, b) => a + b, 0));
  const profitFactor = grossLoss > 0 ? Number((grossProfit / grossLoss).toFixed(2)) : null;

  // 期望值 = 每筆交易平均會賺多少。winRate 用比例而非百分比
  const pWin = tradeCount > 0 ? wins.length / tradeCount : 0;
  const expectancy =
    tradeCount > 0 ? Math.round(pWin * avgWin - (1 - pWin) * avgLoss) : null;

  // 勝率本身有抽樣誤差，附上 95% Wilson 區間與樣本數
  const winRateCi = wilsonInterval(wins.length, tradeCount);

  return {
    myPnL,
    trades: tradeCount,
    winRate: Number(winRate.toFixed(1)),
    winRateCi,
    rrRatio,
    profitFactor,
    expectancy,
    avgWin: Math.round(avgWin),
    avgLoss: Math.round(avgLoss),
    // 樣本少於 30 筆時，勝率與盈虧比的估計不穩定，前端要標示
    tradeSampleSufficient: tradeCount >= MIN_TRADES_FOR_CONFIDENCE,
    minTradesForConfidence: MIN_TRADES_FOR_CONFIDENCE,
    avgPnl,
  };
};

class DashboardService {
  /**
   * 聚合 Dashboard 所有數據
   */
  async getDashboardData(userId, from, benchmark = DEFAULT_BENCHMARK) {
    const performance = await this._getPerformance(userId, from, benchmark);

    return { performance };
  }

  // ── 績效指標 ──────────────────────────────────────────

  /**
   * 績效
   *
   * 兩類指標刻意分開，因為它們回答不同問題：
   *  - 交易統計（勝率、賺賠比、平均損益）看的是「每一筆單的品質」
   *  - 帳戶績效（TWR、年化報酬、波動、Sharpe、MDD、alpha/beta）看的是
   *    「這段時間資金實際的表現」，用每日淨值序列算，才能與基準比較
   *
   * 舊版把「每筆交易損益的平均 / 標準差」叫做夏普，那不是 Sharpe ratio：
   * 它沒有年化、沒有無風險利率、也沒有時間尺度，數字無法解讀。
   */
  async _getPerformance(userId, from, benchmark = DEFAULT_BENCHMARK) {
    // 與分析頁同一組參數：只給起日、迄日到今天，兩邊報酬才會一致
    const startDate = from ? new Date(`${from}T00:00:00.000Z`) : new Date(0);
    const endDate = new Date();

    const [trades, equity, risk] = await Promise.all([
      prisma.trade.findMany({
        where: {
          userId,
          status: 'closed',
          closedAt: { gte: startDate, lte: endDate },
        },
        select: { netProfitLoss: true, closedAt: true },
        orderBy: { closedAt: 'asc' },
      }),
      EquityService.getPerformance(userId, { from, benchmark }),
      RiskService.getRiskStats(userId, startDate, endDate),
    ]);

    const stats = tradeStats(trades.map((t) => t.netProfitLoss || 0));

    const pct = (v) => (v == null ? null : Number((v * 100).toFixed(1)));

    return {
      // ── 帳戶績效（TWR，已排除出入金）──
      myReturn: pct(equity.totalReturn),
      marketReturn: pct(equity.marketReturn),
      excessReturn: pct(equity.excessReturn),
      annualizedReturn: pct(equity.annualizedReturn),
      maxDrawdown: pct(equity.maxDrawdown),
      assetMaxDrawdown: pct(equity.assetMaxDrawdown),
      volatility: pct(equity.volatility),
      sharpe: equity.sharpe,
      sortino: equity.sortino,
      calmar: equity.calmar,
      alpha: pct(equity.alpha),
      beta: equity.beta,
      trackingError: pct(equity.trackingError),
      informationRatio: equity.informationRatio,
      benchmark: equity.benchmark,
      observations: equity.observations,
      // 樣本不足時年化指標一律為 null，前端據此顯示「樣本不足」而不是畫出假數字：
      //   < 20 個交易日：波動、Sharpe、Sortino、beta、追蹤誤差、資訊比率
      //   < 60 個交易日：年化報酬、alpha、Calmar
      sampleSufficient: equity.sampleSufficient,
      annualizationSufficient: equity.annualizationSufficient,
      minObservations: equity.minObservations,
      minAnnualizedObservations: equity.minAnnualizedObservations,

      // ── 交易統計 ──
      ...stats,

      // ── 以風險為單位（R）──
      // 沒填停損價的交易算不出 R，這裡的樣本數可能遠小於 trades，
      // 前端要用 rTrades / tradesTotal 判斷資料夠不夠，不要當成 0 處理
      risk,

      // ── 圖表用 ──
      series: equity.series,
      missingPriceSymbols: equity.missingPriceSymbols,
    };
  }

  // ── 紀律追蹤 ──────────────────────────────────────────

  async _getDiscipline(userId, startDate, endDate) {
    const trades = await prisma.trade.findMany({
      where: {
        userId,
        createdAt: { gte: startDate, lte: endDate },
      },
      select: {
        selfRating: true,
        followedDiscipline: true,
        emotion: true,
        errorCategory: true,
        reviewNotes: true,
      },
    });

    const totalTrades = trades.length;
    if (totalTrades === 0) {
      return {
        avgRating: 0,
        totalReviewed: 0,
        totalTrades: 0,
        disciplinePass: 0,
        disciplineFail: 0,
        emotions: [],
        errors: [],
      };
    }

    // 平均自評
    const rated = trades.filter(t => t.selfRating != null);
    const avgRating = rated.length > 0
      ? Number((rated.reduce((sum, t) => sum + t.selfRating, 0) / rated.length).toFixed(1))
      : 0;

    // 已檢討筆數
    const totalReviewed = trades.filter(t => t.selfRating != null || (t.reviewNotes && t.reviewNotes.trim())).length;

    // 紀律遵守
    const disciplinePass = trades.filter(t => t.followedDiscipline === 'yes').length;
    const disciplineFail = trades.filter(t => t.followedDiscipline === 'no').length;

    // 情緒分佈
    const emotionCounts = {};
    for (const t of trades) {
      if (t.emotion) {
        emotionCounts[t.emotion] = (emotionCounts[t.emotion] || 0) + 1;
      }
    }
    const emotions = Object.entries(emotionCounts)
      .map(([value, count]) => ({
        label: EMOTION_LABELS[value] || value,
        value,
        count,
      }))
      .sort((a, b) => b.count - a.count);

    // 錯誤分佈
    const errorCounts = {};
    for (const t of trades) {
      if (t.errorCategory) {
        errorCounts[t.errorCategory] = (errorCounts[t.errorCategory] || 0) + 1;
      }
    }
    const errors = Object.entries(errorCounts)
      .map(([value, count]) => ({
        label: ERROR_LABELS[value] || value,
        count,
      }))
      .sort((a, b) => b.count - a.count);

    return {
      avgRating,
      totalReviewed,
      totalTrades,
      disciplinePass,
      disciplineFail,
      emotions,
      errors,
    };
  }
}

export default new DashboardService();
