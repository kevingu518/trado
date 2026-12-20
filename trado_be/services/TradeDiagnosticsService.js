import prisma from '../config/database.js';
import DashboardService, { tradeStats } from './DashboardService.js';
import RiskService from './RiskService.js';

/**
 * 交易診斷：成本侵蝕、單筆損益分布、策略 × 持有天數矩陣
 *
 * 只看已平倉交易，期間以 closedAt 篩選。
 * 缺淨損益的交易整筆排除；缺毛利／費用／稅的交易不列入成本分析。
 * 兩者都回報排除筆數，不把「沒資料」當成 0。
 *
 * 策略歸屬：一筆交易只算一次，以 Trade.strategyId 為準，
 * 沒有才取 TradeStrategy 最早的一筆，避免矩陣合計重複計算。
 */

export const HOLDING_BUCKETS = [
  { key: 'd0', label: '當日', below: 1 },
  { key: 'd1', label: '1–5 天', below: 6 },
  { key: 'd6', label: '6–20 天', below: 21 },
  { key: 'd21', label: '21–60 天', below: 61 },
  { key: 'd61', label: '60 天以上', below: Infinity },
  { key: 'unknown', label: '未知', below: null },
];

const bucketOf = (days) =>
  days == null ? 'unknown' : HOLDING_BUCKETS.find((b) => days < b.below).key;

const ratio = (a, b) => (b > 0 ? Number((a / b).toFixed(4)) : null);

const average = (list) => (list.length ? list.reduce((s, v) => s + v, 0) / list.length : null);

/** 沒有虧損單時盈虧比算不出來，回 null */
const payoff = (rows) => {
  const win = average(rows.filter((r) => r.net > 0).map((r) => r.net));
  const loss = average(rows.filter((r) => r.net < 0).map((r) => -r.net));
  return win != null && loss ? Number((win / loss).toFixed(2)) : null;
};

const summarize = (rows) => ({
  count: rows.length,
  rrRatio: payoff(rows),
  net: rows.reduce((s, r) => s + r.net, 0),
  winRate: ratio(rows.filter((r) => r.net > 0).length, rows.length),
});

export const buildCost = (rows) => {
  const complete = rows.filter((r) => r.gross != null && r.fee != null && r.tax != null);
  const empty = () => ({ gross: 0, fee: 0, tax: 0, net: 0 });
  const add = (acc, r) => {
    for (const k of ['gross', 'fee', 'tax', 'net']) acc[k] += r[k];
    return acc;
  };
  const months = new Map();
  for (const r of complete) {
    const month = r.closedDate.slice(0, 7);
    months.set(month, add(months.get(month) || empty(), r));
  }
  const total = complete.reduce(add, empty());
  return {
    ...total,
    // 毛利 ≤ 0 時「成本佔毛利幾成」沒有意義
    erosion: ratio(total.fee + total.tax, total.gross),
    trades: complete.length,
    excluded: rows.length - complete.length,
    monthly: [...months].sort(([a], [b]) => a.localeCompare(b)).map(([month, v]) => ({ month, ...v })),
  };
};

export const buildMatrix = (rows) => {
  const byStrategy = new Map();
  for (const r of rows) {
    if (!byStrategy.has(r.strategy)) byStrategy.set(r.strategy, []);
    byStrategy.get(r.strategy).push(r);
  }
  const used = HOLDING_BUCKETS.filter((b) => rows.some((r) => r.bucket === b.key));
  return {
    columns: used.map(({ key, label }) => ({ key, label })),
    rows: [...byStrategy]
      .map(([strategy, list]) => ({
        strategy,
        total: summarize(list),
        cells: Object.fromEntries(
          used
            .map((b) => [b.key, list.filter((r) => r.bucket === b.key)])
            .filter(([, cell]) => cell.length > 0)
            .map(([key, cell]) => [key, summarize(cell)]),
        ),
      }))
      .sort((a, b) => b.total.count - a.total.count),
  };
};

const toRow = (t) => {
  const entryAction = t.direction === 'short' ? 'sell' : 'buy';
  const entryValue = t.positionAdjustments
    .filter((a) => a.action === entryAction)
    .reduce((s, a) => s + a.shares * Number(a.price), 0);
  const holdingDays = t.holdingDuration == null ? null : Number(t.holdingDuration);
  return {
    id: t.id,
    symbol: t.symbol,
    direction: t.direction,
    strategy: t.strategy?.name || t.strategies[0]?.strategy.name || '未分類',
    // 沒綁策略、或綁的是系統「未分類」，都算未分類
    uncategorized: !(t.strategy || t.strategies[0]?.strategy) ||
      !!(t.strategy ? t.strategy.isSystem : t.strategies[0]?.strategy.isSystem),
    closedDate: t.closedAt.toISOString().slice(0, 10),
    holdingDays,
    bucket: bucketOf(holdingDays),
    gross: t.grossProfitLoss,
    fee: t.totalFee,
    tax: t.totalTax,
    net: t.netProfitLoss,
    returnRate: t.netProfitLoss == null ? null : ratio(t.netProfitLoss, entryValue),
  };
};

/** 未分類佔比：策略績效表只涵蓋「有歸類」的那部分，這個數字告訴使用者涵蓋率 */
const buildUncategorized = (rows) => {
  const list = rows.filter((r) => r.uncategorized);
  return {
    count: list.length,
    share: rows.length ? list.length / rows.length : null,
    net: list.reduce((s, r) => s + r.net, 0),
  };
};

class TradeDiagnosticsService {
  async getDiagnostics(userId, { from, to } = {}) {
    const start = from ? new Date(`${from}T00:00:00.000Z`) : new Date(0);
    const end = to ? new Date(`${to}T23:59:59.999Z`) : new Date();
    const trades = await prisma.trade.findMany({
      where: {
        userId,
        status: 'closed',
        closedAt: {
          not: null,
          gte: start,
          lte: end,
        },
      },
      orderBy: { closedAt: 'asc' },
      include: {
        strategy: { select: { name: true, isSystem: true } },
        strategies: {
          orderBy: { createdAt: 'asc' },
          take: 1,
          select: { strategy: { select: { name: true, isSystem: true } } },
        },
        positionAdjustments: {
          where: { deletedAt: null },
          select: { action: true, shares: true, price: true },
        },
      },
    });

    const all = trades.map(toRow);
    const rows = all.filter((r) => r.net != null);

    const risk = await RiskService.getRiskStats(userId, start, end);

    return {
      stats: tradeStats(rows.map((r) => r.net)),
      risk,
      meta: {
        trades: rows.length,
        excluded: all.length - rows.length,
        uncategorized: buildUncategorized(rows),
      },
      cost: buildCost(rows),
      matrix: buildMatrix(rows),
      points: rows.map(({ id, symbol, direction, strategy, closedDate, holdingDays, net, returnRate }) => ({
        id, symbol, direction, strategy, closedDate, holdingDays, net, returnRate,
      })),
    };
  }

  /** 違規進場稽核：與紀律追蹤同口徑，以開倉日（createdAt）篩選；績效只算其中已平倉的 */
  async getViolationAudit(userId, { from, to } = {}) {
    const trades = await prisma.trade.findMany({
      where: {
        userId,
        createdAt: {
          gte: from ? new Date(`${from}T00:00:00.000Z`) : new Date(0),
          lte: to ? new Date(`${to}T23:59:59.999Z`) : new Date(),
        },
      },
      select: {
        status: true,
        netProfitLoss: true,
        positionAdjustments: {
          where: { deletedAt: null },
          select: { preTradeStatus: true, violationItems: true },
        },
      },
    });

    return buildViolationAudit(
      trades.map((t) => ({
        class: classifyEntry(t.positionAdjustments),
        net: t.status === 'closed' ? t.netProfitLoss : null,
        items: t.positionAdjustments.flatMap((a) =>
          a.preTradeStatus === 'violation' && Array.isArray(a.violationItems) ? a.violationItems : [],
        ),
      })),
    );
  }

  /** 紀律追蹤以開倉日（createdAt）篩選，沿用原儀表板口徑 */
  getDiscipline(userId, { from, to } = {}) {
    return DashboardService._getDiscipline(
      userId,
      from ? new Date(`${from}T00:00:00.000Z`) : new Date(0),
      to ? new Date(`${to}T23:59:59.999Z`) : new Date(),
    );
  }
}

export const MIN_AUDIT_SAMPLE = 10;

/**
 * 一筆交易的進場稽核分類（TD-123）：
 *   violation  任何一次建倉／加碼在存檔當下被判違規
 *   normal     有被檢查過，且沒有違規（含警告）
 *   unchecked  沒有任何稽核紀錄（舊資料、匯入、補登）。不算違規也不算正常
 */
export const classifyEntry = (adjustments) => {
  const audited = adjustments.filter((a) => a.preTradeStatus != null);
  if (audited.length === 0) return 'unchecked';
  return audited.some((a) => a.preTradeStatus === 'violation') ? 'violation' : 'normal';
};

const groupPerformance = (nets) => {
  const st = tradeStats(nets);
  return {
    closed: nets.length,
    winRate: nets.length ? st.winRate : null,
    expectancy: st.expectancy,
    avgPnl: nets.length ? st.avgPnl : null,
    net: st.myPnL,
    sampleLow: nets.length < MIN_AUDIT_SAMPLE,
  };
};

/** 純計算：trades = [{ class, nets(已平倉才有), items[] }]，方便單獨測試 */
export const buildViolationAudit = (trades) => {
  const by = (cls) => trades.filter((t) => t.class === cls);
  const violation = by('violation');
  const normal = by('normal');
  const checked = violation.length + normal.length;

  const itemCounts = new Map();
  for (const t of violation) {
    // 同一筆交易同一項目只算一次
    for (const item of new Map(t.items.map((i) => [i.id, i])).values()) {
      const cur = itemCounts.get(item.id) || { id: item.id, label: item.label, count: 0 };
      cur.count += 1;
      itemCounts.set(item.id, cur);
    }
  }

  const perf = (list) =>
    groupPerformance(list.filter((t) => t.net != null).map((t) => t.net));

  return {
    total: trades.length,
    checked,
    unchecked: by('unchecked').length,
    violationCount: violation.length,
    violationShare: checked ? Number((violation.length / checked).toFixed(4)) : null,
    violation: { count: violation.length, ...perf(violation) },
    normal: { count: normal.length, ...perf(normal) },
    items: [...itemCounts.values()].sort((a, b) => b.count - a.count),
    minSample: MIN_AUDIT_SAMPLE,
  };
};

export default new TradeDiagnosticsService();
