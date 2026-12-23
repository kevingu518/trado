#!/usr/bin/env node
/**
 * 儀表板示範資料（TD-118 驗收用）
 *
 * 目的：讓「10 秒決策頁」有資料可看——已平倉交易（本月／今日都有）、
 * 三個策略、族群對應、以及今天新開的部位（含／不含停損各一）。
 *
 * 安全性：
 *   - 只影響 --user 指定的那一個帳號，其他帳號不動。
 *   - 只新增資料；舊交易、出入金、StockPrice 一律不覆寫。
 *   - 建立的交易都帶 positionNote = seed:td118-demo，重跑或 --clean 會先刪掉
 *     自己建的那一批（連同 PositionAdjustment / TradeStrategy 級聯刪除）。
 *
 * 用法：
 *   node prisma/scripts/seedDashboardDemo.js --user=<email>            寫入示範資料
 *   node prisma/scripts/seedDashboardDemo.js --user=<email> --clean    只清掉示範資料
 *
 * 寫入後建議跑一次快照重建，讓資產曲線有每日淨值：
 *   node prisma/scripts/rebuildSnapshots.js --user=<email>
 */

import 'dotenv/config';
import prisma from '../../config/database.js';
import TradeService from '../../services/TradeService.js';
import { calculateFee, calculateTax } from '../../utils/feeCalculator.js';

const arg = (name, fallback = null) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const has = (name) => process.argv.includes(`--${name}`);

const EMAIL = arg('user');
if (!EMAIL) {
  console.error('請用 --user=<email> 指定要寫入示範資料的帳號');
  process.exit(1);
}
const MARK = 'seed:td118-demo';

const todayIso = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(new Date());

/** 台北時間的成交時間戳 */
const tp = (iso, time) => new Date(`${iso}T${time}:00+08:00`);

const round1 = (v) => Math.round(v * 10) / 10;

/**
 * 取「當日或之前最近一個交易日」的收盤價。
 * 今天是平日但收盤價還沒 publish 時，會退回前一個交易日，這正是我們要的。
 */
const closeOn = async (symbol, iso) => {
  const row = await prisma.stockPrice.findFirst({
    where: { symbol, date: { lte: new Date(`${iso}T00:00:00.000Z`) } },
    orderBy: { date: 'desc' },
    select: { close: true, date: true },
  });
  if (!row) throw new Error(`找不到 ${symbol} 在 ${iso} 之前的收盤價`);
  return { price: Number(row.close), date: row.date.toISOString().slice(0, 10) };
};

// ── 策略 ─────────────────────────────────────────────
const STRATEGIES = [
  {
    name: '趨勢動能',
    category: 'TREND_FOLLOWING',
    description: '突破平台＋量增進場；跌破 10 日線或移動停利出場。單筆風險不超過總資產 1%。',
  },
  {
    name: '波段逆轉',
    category: 'CONTRARIAN',
    description: '急跌後量縮止穩分批承接；反彈 8～12% 或跌破前低出場。',
  },
  {
    name: '高股息存股',
    category: 'DIVIDEND_INVESTING',
    description: '殖利率 5% 以上、連年配息且產業不衰退，長期持有領息。',
  },
];

// ── 族群對應（沿用帳號既有的族群名稱；沒有對應的品項就不建）──
const CATEGORY_MAP = {
  2330: '晶圓代工',
  8299: '記憶體',
  3105: '第三代半導體',
  3324: '散熱',
  6187: '設備',
  3583: '設備',
  3715: 'PCB',
  4958: 'PCB',
  5309: '儲能',
  2301: '儲能',
  7703: '軍工',
  6282: '電動車',
  2327: '被動元件',
  2478: '被動元件',
  3026: '被動元件',
  1513: '重電',
  1519: '重電',
  8114: '網通',
  3665: '連接器',
  6725: '廠務',
};

/**
 * 交易定義
 *   legs 依時間排序；buy/sell 價格都取當日收盤價。
 *   stop: true 代表第一個買進就掛停損（-6%）。
 *   today: true 代表「今天」——收盤價還沒更新時會退回前一交易日，模擬當日成交。
 */
const TRADES = [
  // ── 9 月 ────────────────────────────────────────────
  {
    symbol: '3105', strategy: '趨勢動能', status: 'closed',
    legs: [
      { action: 'buy', date: '2026-09-08', time: '09:12', shares: 400 },
      { action: 'sell', date: '2026-09-24', time: '10:05', shares: 400 },
    ],
    review: {
      emotion: 'CONFIDENT', followedDiscipline: 'yes', selfRating: 8, exitReason: '達到目標價',
      reviewNotes: '突破前波高點後量能配合，照計畫分段出場。',
    },
  },
  {
    symbol: '6282', strategy: '波段逆轉', status: 'closed',
    legs: [
      { action: 'buy', date: '2026-09-02', time: '09:30', shares: 3000 },
      { action: 'sell', date: '2026-09-18', time: '09:48', shares: 3000 },
    ],
    review: {
      emotion: 'ANXIOUS', errorCategory: 'EXIT_TIMING', followedDiscipline: 'no', selfRating: 5, exitReason: '跌破支撐停損',
      reviewNotes: '反彈沒有量，卻在跌破支撐後才出場，停損執行慢了兩天。',
    },
  },
  {
    symbol: '1513', strategy: '高股息存股', status: 'closed',
    legs: [
      { action: 'buy', date: '2026-09-10', time: '09:20', shares: 1000 },
      { action: 'sell', date: '2026-09-30', time: '10:15', shares: 1000 },
    ],
    review: {
      emotion: 'CALM', followedDiscipline: 'yes', selfRating: 7, exitReason: '換股',
      reviewNotes: '殖利率仍高，但資金要轉進更強勢的族群。',
    },
  },
  // ── 10 月 ────────────────────────────────────────────
  {
    symbol: '3324', strategy: '趨勢動能', status: 'closed',
    legs: [
      { action: 'buy', date: '2026-10-05', time: '09:05', shares: 200 },
      { action: 'sell', date: '2026-10-20', time: '09:35', shares: 200 },
    ],
    review: {
      emotion: 'FEARFUL', errorCategory: 'ENTRY_TIMING', followedDiscipline: 'no', selfRating: 4, exitReason: '跌破月線',
      reviewNotes: '追高在漲停隔天，進場點位太差。',
    },
  },
  {
    symbol: '6187', strategy: '趨勢動能', status: 'closed',
    legs: [
      { action: 'buy', date: '2026-10-08', time: '09:18', shares: 100 },
      { action: 'buy', date: '2026-10-14', time: '10:32', shares: 100 },
      { action: 'sell', date: '2026-10-22', time: '09:41', shares: 200 },
    ],
    review: {
      emotion: 'DOUBTFUL', errorCategory: 'EMOTION_CONTROL', followedDiscipline: 'no', selfRating: 3, exitReason: '跌破月線',
      reviewNotes: '下跌加碼攤平，違反「只加碼獲利部位」的原則。',
    },
  },
  {
    symbol: '2327', strategy: '高股息存股', status: 'closed',
    legs: [
      { action: 'buy', date: '2026-10-12', time: '09:10', shares: 400 },
      { action: 'sell', date: '2026-10-29', time: '11:02', shares: 400 },
    ],
    review: {
      emotion: 'ANXIOUS', errorCategory: 'POSITION_SIZE', followedDiscipline: 'no', selfRating: 4, exitReason: '停損',
      reviewNotes: '單一部位佔比過高，回檔時心理壓力很大。',
    },
  },
  {
    symbol: '3026', strategy: '波段逆轉', status: 'closed',
    legs: [
      { action: 'buy', date: '2026-10-15', time: '09:25', shares: 300 },
      { action: 'sell', date: '2026-10-30', time: '09:52', shares: 300 },
    ],
    review: {
      emotion: 'IMPATIENT', errorCategory: 'ENTRY_TIMING', followedDiscipline: 'yes', selfRating: 4, exitReason: '跌破支撐停損',
      reviewNotes: '接刀太早，第一筆就下了三分之一倉位。',
    },
  },
  {
    symbol: '3583', strategy: '趨勢動能', status: 'closed',
    legs: [
      { action: 'buy', date: '2026-10-07', time: '09:40', shares: 300 },
      { action: 'sell', date: '2026-10-27', time: '10:20', shares: 300 },
    ],
    review: {
      emotion: 'FRUSTRATED', errorCategory: 'STRATEGY_DEVIATION', followedDiscipline: 'no', selfRating: 3, exitReason: '跌破月線',
      reviewNotes: '沒有等訊號成立就進場，事後看是逆勢承接。',
    },
  },
  // ── 11 月（本月） ────────────────────────────────────
  {
    symbol: '2330', strategy: '趨勢動能', status: 'closed',
    legs: [
      { action: 'buy', date: '2026-11-02', time: '09:08', shares: 100 },
      { action: 'sell', date: '2026-11-10', time: '10:30', shares: 100 },
    ],
    review: {
      emotion: 'CALM', followedDiscipline: 'yes', selfRating: 6, exitReason: '移動停利',
      reviewNotes: '部位太小、進出成本吃掉獲利，但紀律有守住。',
    },
  },
  {
    symbol: '8299', strategy: '波段逆轉', status: 'closed',
    legs: [
      { action: 'buy', date: '2026-11-03', time: '09:16', shares: 150 },
      { action: 'sell', date: '2026-11-11', time: '09:44', shares: 150 },
    ],
    review: {
      emotion: 'CONFIDENT', followedDiscipline: 'yes', selfRating: 8, exitReason: '達到目標價',
      reviewNotes: '量縮止穩後進場，反彈到目標價就出。',
    },
  },
  {
    symbol: '8114', strategy: '高股息存股', status: 'closed',
    legs: [
      { action: 'buy', date: '2026-11-04', time: '09:22', shares: 1500 },
      { action: 'sell', date: '2026-11-12', time: '10:12', shares: 1500 },
    ],
    review: {
      emotion: 'NEUTRAL', errorCategory: 'MARKET_ANALYSIS', followedDiscipline: 'yes', selfRating: 5, exitReason: '換股',
      reviewNotes: '大盤轉弱，先把資金抽回來。',
    },
  },
  {
    symbol: '2478', strategy: '波段逆轉', status: 'closed',
    legs: [
      { action: 'buy', date: '2026-11-05', time: '09:28', shares: 2000 },
      { action: 'sell', date: '2026-11-13', time: '09:50', shares: 2000 },
    ],
    review: {
      emotion: 'CONFIDENT', followedDiscipline: 'yes', selfRating: 8, exitReason: '達到目標價',
      reviewNotes: '被動元件族群轉強，順勢操作。',
    },
  },
  // ── 今天平倉（讓首屏「今日」有已實現損益） ────────────
  {
    symbol: '3715', strategy: '趨勢動能', status: 'closed',
    legs: [
      { action: 'buy', date: '2026-10-28', time: '09:14', shares: 2000 },
      { action: 'sell', date: '__TODAY__', time: '09:38', shares: 2000 },
    ],
    review: {
      emotion: 'EXCITED', followedDiscipline: 'yes', selfRating: 7, exitReason: '達到目標價',
      reviewNotes: '沿 5 日線上攻，今天出在早盤急拉。',
    },
  },
  {
    symbol: '5309', strategy: '波段逆轉', status: 'closed',
    legs: [
      { action: 'buy', date: '2026-11-06', time: '09:30', shares: 3000 },
      { action: 'sell', date: '__TODAY__', time: '10:02', shares: 3000 },
    ],
    review: {
      emotion: 'FRUSTRATED', errorCategory: 'EXIT_TIMING', followedDiscipline: 'no', selfRating: 4, exitReason: '跌破支撐停損',
      reviewNotes: '反彈失敗，停損又拖了一天。',
    },
  },
  // ── 今天新開（一檔有停損、一檔沒有 → 風險卡看得到「未設停損」）──
  {
    symbol: '7703', strategy: '趨勢動能', status: 'open', stop: true,
    legs: [{ action: 'buy', date: '__TODAY__', time: '09:06', shares: 1000 }],
  },
  {
    symbol: '6282', strategy: '波段逆轉', status: 'open', stop: false,
    legs: [{ action: 'buy', date: '__TODAY__', time: '09:19', shares: 2000 }],
  },
];

const resolveDate = (d) => (d === '__TODAY__' ? todayIso() : d);

const ensureStrategies = async (userId) => {
  const map = {};
  for (const s of STRATEGIES) {
    const existing = await prisma.strategy.findFirst({
      where: { userId, name: s.name },
      select: { id: true },
    });
    const row = existing
      ? await prisma.strategy.update({
          where: { id: existing.id },
          data: { description: s.description, category: s.category, isActive: true },
          select: { id: true, name: true },
        })
      : await prisma.strategy.create({
          data: { userId, name: s.name, description: s.description, category: s.category },
          select: { id: true, name: true },
        });
    map[s.name] = row.id;
  }
  return map;
};

const ensureCategoryMaps = async (userId) => {
  const categories = await prisma.stockCategory.findMany({
    where: { userId },
    select: { id: true, name: true },
  });
  const byName = new Map(categories.map((c) => [c.name, c.id]));

  let mapped = 0;
  const skipped = [];
  for (const [symbol, catName] of Object.entries(CATEGORY_MAP)) {
    const categoryId = byName.get(catName);
    if (!categoryId) {
      skipped.push(`${symbol}→${catName}`);
      continue;
    }
    await prisma.stockCategoryMap.upsert({
      where: { userId_symbol: { userId, symbol } },
      update: { categoryId },
      create: { userId, symbol, categoryId },
    });
    mapped += 1;
  }
  if (skipped.length) console.log(`  ⚠ 找不到族群、略過：${skipped.join(', ')}`);
  return mapped;
};

/**
 * 風險總覽的「族群集中」只算「啟用中」的族群（觀察中的不算目標比重）。
 * 先把有持倉的族群啟用，不然首屏那一格永遠是空的。
 * 只動用到的那幾個，其餘觀察清單維持原狀。
 */
const activateHeldCategories = async (userId) => {
  const [openTrades, mappings, categories] = await Promise.all([
    prisma.trade.findMany({
      where: { userId, status: 'open' },
      select: { symbol: true },
    }),
    prisma.stockCategoryMap.findMany({ where: { userId }, select: { symbol: true, categoryId: true } }),
    prisma.stockCategory.findMany({ where: { userId }, select: { id: true, name: true, isStandby: true } }),
  ]);

  const held = new Set(openTrades.map((t) => t.symbol));
  const catById = new Map(categories.map((c) => [c.id, c]));
  const toActivate = new Set();
  for (const m of mappings) {
    if (!held.has(m.symbol)) continue;
    const cat = catById.get(m.categoryId);
    if (cat && cat.isStandby) toActivate.add(cat.id);
  }

  if (toActivate.size > 0) {
    await prisma.stockCategory.updateMany({
      where: { id: { in: [...toActivate] } },
      data: { isStandby: false },
    });
  }
  const names = [...toActivate].map((id) => catById.get(id).name);
  return names;
};

const cleanSeeded = async (userId) => {
  const { count } = await prisma.trade.deleteMany({
    where: { userId, positionNote: MARK },
  });
  return count;
};

const createTrade = async ({ user, strategyIds, feeDiscount, def }) => {
  const strategyId = strategyIds[def.strategy];
  if (!strategyId) throw new Error(`找不到策略 ${def.strategy}`);

  const legs = [];
  for (const leg of def.legs) {
    const date = resolveDate(leg.date);
    const { price, date: priceDate } = await closeOn(def.symbol, date);
    legs.push({ ...leg, date, price, priceDate, timestamp: tp(date, leg.time) });
  }

  const firstBuy = legs.find((l) => l.action === 'buy');
  const lastLeg = legs[legs.length - 1];
  const isClosed = def.status === 'closed';

  const trade = await prisma.trade.create({
    data: {
      userId: user.id,
      symbol: def.symbol,
      assetType: 'stock',
      direction: 'long',
      status: def.status,
      strategyId,
      positionNote: MARK,
      createdAt: firstBuy.timestamp,
      closedAt: isClosed ? lastLeg.timestamp : null,
      ...(def.review || {}),
    },
    select: { id: true },
  });

  for (const leg of legs) {
    const fee = calculateFee(leg.shares, leg.price, feeDiscount);
    const tax = leg.action === 'sell' ? calculateTax(leg.shares, leg.price) : 0;
    const stopLoss =
      def.stop && leg === firstBuy ? round1(leg.price * 0.94) : null;

    await prisma.positionAdjustment.create({
      data: {
        tradeId: trade.id,
        action: leg.action,
        shares: leg.shares,
        price: leg.price,
        fee,
        tax,
        stopLoss,
        timestamp: leg.timestamp,
      },
    });
  }

  await prisma.trade.update({
    where: { id: trade.id },
    data: { strategyId },
  });

  // 一律走正式流程算統計（總股數、均價、損益、持有天數…），
  // 避免手算欄位與 App 的定義不一致
  const metrics = await TradeService.calculateTradeMetrics(trade.id);
  return { tradeId: trade.id, metrics, legs };
};

const main = async () => {
  const user = await prisma.user.findUnique({
    where: { email: EMAIL },
    select: { id: true, email: true, brokerFeeDiscount: true },
  });
  if (!user) {
    console.error(`找不到使用者 ${EMAIL}`);
    process.exitCode = 1;
    return;
  }

  const removed = await cleanSeeded(user.id);
  console.log(`${user.email}：清除舊的示範交易 ${removed} 筆`);

  if (has('clean')) {
    console.log('已清除示範交易（策略與族群對應保留）。');
    console.log(`記得重算快照：node prisma/scripts/rebuildSnapshots.js --user=${EMAIL}`);
    return;
  }

  const strategyIds = await ensureStrategies(user.id);
  console.log(`策略：${Object.keys(strategyIds).join('、')}`);

  const mapped = await ensureCategoryMaps(user.id);
  console.log(`族群對應：${mapped} 筆`);

  const feeDiscount = user.brokerFeeDiscount != null ? Number(user.brokerFeeDiscount) : 1.0;
  console.log(`手續費折扣：${feeDiscount}（${feeDiscount === 1 ? '不折扣' : `${feeDiscount * 10} 折`}）`);

  console.log('\n建立交易：');
  let closed = 0;
  let open = 0;
  for (const def of TRADES) {
    const { metrics, legs } = await createTrade({ user, strategyIds, feeDiscount, def });
    const entry = legs.find((l) => l.action === 'buy');
    const exit = def.status === 'closed' ? legs[legs.length - 1] : null;
    const pnl = metrics.netProfitLoss != null ? `淨 ${metrics.netProfitLoss.toLocaleString()}` : '持有中';
    console.log(
      `  ${def.symbol.padEnd(5)} ${def.status === 'closed' ? '平倉' : '開倉'} ${String(entry.shares).padStart(5)} 股` +
        ` ${entry.priceDate}=>${exit ? exit.priceDate : '—'}  ` +
        `均價 ${metrics.avgPrice?.toFixed?.(1) ?? metrics.avgPrice ?? '—'}  ${pnl}`
    );
    if (def.status === 'closed') closed += 1;
    else open += 1;
  }

  console.log(`\n完成：新增 ${closed} 筆已平倉、${open} 筆持倉交易。`);

  const activated = await activateHeldCategories(user.id);
  if (activated.length) {
    console.log(`族群：把有持倉的 ${activated.join('、')} 設為啟用（風險卡的族群集中才算得出來）`);
  }

  console.log(`重算快照：node prisma/scripts/rebuildSnapshots.js --user=${EMAIL}`);
};

main()
  .catch((err) => {
    console.error('失敗：', err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
