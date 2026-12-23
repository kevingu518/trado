import prisma from '../config/database.js';
import RiskExposureService from './RiskExposureService.js';
import RiskBudgetService from './RiskBudgetService.js';
import { AppError, NotFoundError } from '../errors/index.js';

/**
 * 下單前風險試算（TD-121）
 *
 * 回答：「這筆下去，會不會違反我自己的風控？」只讀不寫，不擋單。
 *
 * 口徑（與風險中心 RiskExposureService 一致）：
 *   - 分母一律是總資產（現金 + 持倉市值）。試算假設這筆成交不改變總資產（略過手續費）。
 *   - 同一代號的既有部位會合併計算：加碼看的是「加碼後的總部位」，不是這一筆。
 *   - 其他持股用最新收盤價估值，盤中與試算價有落差（回傳 priceBasis 讓畫面註明）。
 *
 * 等級：
 *   pass      通過
 *   warn      警告
 *   violation 違規
 *   na        算不出來（例如沒填停損價）。na 不算違規，由 message 說明原因
 *   skipped   這個方向不適用（例如空單的現金檢查）
 *
 * 門檻：
 *   系統門檻（單檔、族群、總停損風險、單筆風險預設）——超過門檻警告，超過門檻 × 1.25 違規。
 *   策略自訂（單筆風險上限、資金配置上限）——使用者明確寫下的上限，超過即違規，
 *   達上限 80% 警告。
 */

export const PRETRADE_DEFAULTS = {
  singleTradeRiskMax: 0.02, // 沒有策略自訂時，單筆風險上限（總資產）
  violationMultiplier: 1.25, // 系統門檻：超過門檻 × 此倍數 → 違規
  strategyWarnRatio: 0.8, // 策略自訂上限：達上限此比例 → 警告
};

const MAX_SHARES = 100_000_000;
const STATUS_RANK = { pass: 0, na: 0, skipped: 0, warn: 1, violation: 2 };

/** 台北時區的日期字串 YYYY-MM-DD */
const taipeiDate = (d) =>
  new Date(new Date(d).getTime() + 8 * 3600_000).toISOString().slice(0, 10);

const round = (v, digits = 4) => (v == null || !Number.isFinite(v) ? null : Number(v.toFixed(digits)));
const pct = (v, digits = 1) => (v == null ? '—' : `${(v * 100).toFixed(digits)}%`);
const money = (v) => (v == null ? '—' : Math.round(v).toLocaleString('en-US'));

/** 系統門檻：超過 limit 警告、超過 limit × multiplier 違規 */
const gradeBySystemLimit = (actual, limit, multiplier) => {
  if (actual > limit * multiplier) return 'violation';
  if (actual > limit) return 'warn';
  return 'pass';
};

/** 策略自訂上限：超過 limit 違規、達 limit × warnRatio 警告 */
const gradeByOwnLimit = (actual, limit, warnRatio) => {
  if (actual > limit) return 'violation';
  if (actual >= limit * warnRatio) return 'warn';
  return 'pass';
};

const normalizeInput = (raw = {}) => {
  const symbol = typeof raw.symbol === 'string' ? raw.symbol.trim() : '';
  if (!symbol) throw new AppError('symbol is required', 400);

  const direction = raw.direction;
  if (direction !== 'long' && direction !== 'short') {
    throw new AppError('direction must be long or short', 400);
  }

  const shares = Number(raw.shares);
  if (!Number.isInteger(shares) || shares <= 0 || shares > MAX_SHARES) {
    throw new AppError('shares must be a positive integer', 400);
  }

  const price = Number(raw.price);
  if (!Number.isFinite(price) || price <= 0) {
    throw new AppError('price must be a positive number', 400);
  }

  let stopLoss = null;
  if (raw.stopLoss !== undefined && raw.stopLoss !== null && raw.stopLoss !== '') {
    stopLoss = Number(raw.stopLoss);
    if (!Number.isFinite(stopLoss) || stopLoss <= 0) {
      throw new AppError('stopLoss must be a positive number', 400);
    }
  }

  const strategyId =
    typeof raw.strategyId === 'string' && raw.strategyId.trim() ? raw.strategyId.trim() : null;

  return { symbol, direction, shares, price, stopLoss, strategyId };
};

/**
 * 純計算：給定快照與輸入，回傳所有檢查結果。不碰資料庫，方便單獨測試。
 *
 * @param {Object} p
 * @param {Object} p.input         normalizeInput 的結果
 * @param {Object} p.snapshot      { totalAssets, cashBalance, positions[], stopRiskTotal, gross, net,
 *                                   sectorValue, sectorName }
 *                                 positions[]: { symbol, marketValue(帶正負), strategyId }
 * @param {Object|null} p.strategy { id, name, riskPerTradePct, capitalAllocationPct }（百分比，例如 1.5）
 * @param {Object} p.limits        門檻（RiskBudgetService 合併 PRETRADE_DEFAULTS）
 */
export const evaluatePreTrade = ({ input, snapshot, strategy, limits }) => {
  const { symbol, direction, shares, price, stopLoss } = input;
  const isLong = direction === 'long';
  const sign = isLong ? 1 : -1;
  const { totalAssets, cashBalance } = snapshot;
  const denom = totalAssets > 0 ? totalAssets : null;
  const mult = limits.violationMultiplier;

  const newValue = sign * price * shares; // 帶正負的市值
  const checks = [];
  const caps = []; // 建議股數的各項上限：{ id, label, shares }

  const addCheck = (check) => checks.push(check);

  // ── 無法計算：總資產 ≤ 0 ──
  if (!denom) {
    return {
      overall: 'na',
      checks: [
        {
          id: 'account',
          label: '帳戶資料',
          status: 'na',
          message: '總資產為 0 或負值，無法以總資產為分母試算',
        },
      ],
      exposure: null,
      suggestedShares: null,
      position: { value: round(Math.abs(newValue), 0) },
    };
  }

  // ── 1) 單一持股權重（合併同代號既有部位）──
  const existingValue = snapshot.positions
    .filter((p) => p.symbol === symbol)
    .reduce((s, p) => s + p.marketValue, 0);
  const afterValue = existingValue + newValue;
  const weightBefore = Math.abs(existingValue) / denom;
  const weightAfter = Math.abs(afterValue) / denom;
  {
    const status = gradeBySystemLimit(weightAfter, limits.singlePositionMax, mult);
    addCheck({
      id: 'position',
      label: '單一持股權重',
      status,
      before: round(weightBefore),
      actual: round(weightAfter),
      limit: limits.singlePositionMax,
      violationLimit: round(limits.singlePositionMax * mult),
      message:
        status === 'pass'
          ? `${symbol} 佔總資產 ${pct(weightAfter)}，未超過 ${pct(limits.singlePositionMax, 0)} 上限`
          : `${symbol} ${existingValue === 0 ? '買進' : '加碼'}後佔總資產 ${pct(weightAfter)}，${
              status === 'violation' ? '超過違規線' : '超過'
            } ${pct(status === 'violation' ? limits.singlePositionMax * mult : limits.singlePositionMax, 0)}`,
    });
    // 同向加碼才有「還能買多少」；反向會抵銷部位，不當作上限
    const sameSide = existingValue === 0 || Math.sign(existingValue) === sign;
    if (sameSide) {
      const room = limits.singlePositionMax * denom - Math.abs(existingValue);
      caps.push({ id: 'position', label: '單一持股權重', shares: Math.floor(room / price) });
    }
  }

  // ── 2) 單筆風險 ──
  let tradeRiskAmount = null;
  let stopValid = false;
  if (stopLoss == null) {
    addCheck({
      id: 'tradeRisk',
      label: '單筆風險',
      status: 'na',
      noStop: true,
      message: '未設停損，無法計算單筆風險',
    });
  } else {
    stopValid = isLong ? stopLoss < price : stopLoss > price;
    if (!stopValid) {
      addCheck({
        id: 'tradeRisk',
        label: '單筆風險',
        status: 'violation',
        invalidStop: true,
        message: isLong
          ? '多單停損必須低於進場價；停損在錯的一邊等於沒有停損'
          : '空單停損必須高於進場價；停損在錯的一邊等於沒有停損',
      });
    } else {
      tradeRiskAmount = Math.abs(price - stopLoss) * shares;
      const ratio = tradeRiskAmount / denom;
      const ownLimit = strategy?.riskPerTradePct != null ? Number(strategy.riskPerTradePct) / 100 : null;
      let status;
      let limit;
      let violationLimit = null;
      let source;
      if (ownLimit != null) {
        status = gradeByOwnLimit(ratio, ownLimit, limits.strategyWarnRatio);
        limit = ownLimit;
        source = `策略「${strategy.name}」`;
      } else {
        limit = limits.singleTradeRiskMax;
        violationLimit = round(limit * mult);
        status = gradeBySystemLimit(ratio, limit, mult);
        source = '系統預設';
      }
      addCheck({
        id: 'tradeRisk',
        label: '單筆風險',
        status,
        amount: Math.round(tradeRiskAmount),
        actual: round(ratio),
        limit: round(limit),
        violationLimit,
        limitSource: source,
        message: `停損 ${money(stopLoss)}，最大虧損約 ${money(tradeRiskAmount)}（總資產 ${pct(ratio, 2)}），${source}上限 ${pct(limit, 2)}`,
      });
      const perShare = Math.abs(price - stopLoss);
      caps.push({ id: 'tradeRisk', label: '單筆風險', shares: Math.floor((limit * denom) / perShare) });
    }
  }

  // ── 3) 總停損風險 ──
  if (tradeRiskAmount == null) {
    addCheck({
      id: 'totalStopRisk',
      label: '總停損風險',
      status: 'na',
      message: stopLoss == null ? '未設停損，這筆不計入總停損風險' : '停損方向不合理，這筆不計入總停損風險',
    });
  } else {
    const before = snapshot.stopRiskTotal / denom;
    const after = (snapshot.stopRiskTotal + tradeRiskAmount) / denom;
    const status = gradeBySystemLimit(after, limits.stopRiskMax, mult);
    addCheck({
      id: 'totalStopRisk',
      label: '總停損風險',
      status,
      before: round(before),
      actual: round(after),
      limit: limits.stopRiskMax,
      violationLimit: round(limits.stopRiskMax * mult),
      message: `所有持倉停損風險合計 ${pct(before, 2)} → ${pct(after, 2)}，上限 ${pct(limits.stopRiskMax, 0)}`,
    });
    caps.push({
      id: 'totalStopRisk',
      label: '總停損風險',
      shares: Math.floor((limits.stopRiskMax * denom - snapshot.stopRiskTotal) / Math.abs(price - stopLoss)),
    });
  }

  // ── 4) 族群集中度 ──
  if (snapshot.sectorName == null) {
    addCheck({
      id: 'sector',
      label: '族群集中度',
      status: 'na',
      message: `${symbol} 尚未歸類族群，無法檢查族群集中度`,
    });
  } else {
    const before = Math.abs(snapshot.sectorValue) / denom;
    const after = Math.abs(snapshot.sectorValue + newValue) / denom;
    const status = gradeBySystemLimit(after, limits.singleSectorMax, mult);
    addCheck({
      id: 'sector',
      label: '族群集中度',
      status,
      before: round(before),
      actual: round(after),
      limit: limits.singleSectorMax,
      violationLimit: round(limits.singleSectorMax * mult),
      message: `「${snapshot.sectorName}」佔總資產 ${pct(before)} → ${pct(after)}，上限 ${pct(limits.singleSectorMax, 0)}`,
    });
    if (snapshot.sectorValue === 0 || Math.sign(snapshot.sectorValue) === sign) {
      const room = limits.singleSectorMax * denom - Math.abs(snapshot.sectorValue);
      caps.push({ id: 'sector', label: '族群集中度', shares: Math.floor(room / price) });
    }
  }

  // ── 5) 策略資金配置 ──
  if (!strategy) {
    addCheck({ id: 'strategyAllocation', label: '策略資金配置', status: 'na', message: '未指定策略' });
  } else if (strategy.capitalAllocationPct == null) {
    addCheck({
      id: 'strategyAllocation',
      label: '策略資金配置',
      status: 'na',
      message: `策略「${strategy.name}」沒有設定資金配置上限`,
    });
  } else {
    const limit = Number(strategy.capitalAllocationPct) / 100;
    const used = snapshot.positions
      .filter((p) => p.strategyId === strategy.id)
      .reduce((s, p) => s + Math.abs(p.marketValue), 0);
    const before = used / denom;
    // 同策略同代號的既有部位已在 used 內；這筆是新增的市值
    const after = (used + Math.abs(newValue)) / denom;
    const status = gradeByOwnLimit(after, limit, limits.strategyWarnRatio);
    addCheck({
      id: 'strategyAllocation',
      label: '策略資金配置',
      status,
      before: round(before),
      actual: round(after),
      limit: round(limit),
      limitSource: `策略「${strategy.name}」`,
      message: `策略「${strategy.name}」動用資金 ${pct(before)} → ${pct(after)}，上限 ${pct(limit, 0)}`,
    });
    caps.push({
      id: 'strategyAllocation',
      label: '策略資金配置',
      shares: Math.floor((limit * denom - used) / price),
    });
  }

  // ── 6) 現金（僅多單）──
  if (!isLong) {
    addCheck({
      id: 'cash',
      label: '現金',
      status: 'skipped',
      message: '空單暫不檢查現金（融券保證金規則另案處理）',
    });
  } else {
    const cost = price * shares;
    const cashAfter = cashBalance - cost;
    const ratioAfter = cashAfter / denom;
    let status = 'pass';
    if (cashAfter < 0) status = 'violation';
    else if (ratioAfter < limits.cashMin) status = 'warn';
    addCheck({
      id: 'cash',
      label: '現金',
      status,
      before: round(cashBalance / denom),
      actual: round(ratioAfter),
      limit: limits.cashMin,
      message:
        status === 'violation'
          ? `需要 ${money(cost)}，現金只有 ${money(cashBalance)}，不足 ${money(-cashAfter)}`
          : `買進後現金 ${pct(ratioAfter)}，現金下限 ${pct(limits.cashMin, 0)}`,
    });
    caps.push({ id: 'cash', label: '現金', shares: Math.floor(cashBalance / price) });
  }

  // ── 曝險前後對照（不分級，沒有對應門檻）──
  const grossBefore = snapshot.gross;
  const netBefore = snapshot.net;
  const grossAfter = grossBefore + Math.abs(newValue);
  const netAfter = netBefore + newValue;
  const exposure = {
    grossRatio: { before: round(grossBefore / denom), after: round(grossAfter / denom) },
    netRatio: { before: round(netBefore / denom), after: round(netAfter / denom) },
    cashRatio: {
      before: round(cashBalance / denom),
      // 空單不檢查現金，也就不推算賣空後的現金
      after: isLong ? round((cashBalance - price * shares) / denom) : null,
    },
  };

  // ── 建議股數：各項上限取最小；沒有任何可算的上限就不給 ──
  let suggestedShares = null;
  if (caps.length > 0) {
    const binding = caps.reduce((a, b) => (b.shares < a.shares ? b : a));
    suggestedShares = {
      shares: Math.max(0, binding.shares),
      binding: binding.id,
      bindingLabel: binding.label,
      alreadyWithin: shares <= Math.max(0, binding.shares),
    };
  }

  const overall = checks.reduce(
    (worst, c) => (STATUS_RANK[c.status] > STATUS_RANK[worst] ? c.status : worst),
    'pass'
  );

  return {
    overall,
    checks,
    exposure,
    suggestedShares,
    position: {
      value: round(Math.abs(newValue), 0),
      afterValue: round(Math.abs(afterValue), 0),
      tradeRiskAmount: tradeRiskAmount == null ? null : Math.round(tradeRiskAmount),
      hasStop: stopLoss != null,
      stopValid: stopLoss == null ? null : stopValid,
    },
  };
};

class PreTradeCheckService {
  /**
   * @param {string} userId
   * @param {Object} rawInput { symbol, direction, shares, price, stopLoss?, strategyId? }
   */
  async check(userId, rawInput) {
    const input = normalizeInput(rawInput);

    let strategy = null;
    if (input.strategyId) {
      strategy = await prisma.strategy.findUnique({
        where: { id: input.strategyId },
        select: {
          id: true,
          userId: true,
          name: true,
          riskPerTradePct: true,
          capitalAllocationPct: true,
        },
      });
      if (!strategy || strategy.userId !== userId) {
        throw new NotFoundError('Strategy not found');
      }
    }

    const budget = await RiskBudgetService.getBudget(userId);
    const limits = { ...PRETRADE_DEFAULTS, ...budget };

    const [exposure, openTrades, mapping] = await Promise.all([
      RiskExposureService.getExposure(userId, { thresholds: budget }),
      prisma.trade.findMany({
        where: { userId, status: 'open' },
        select: { id: true, strategyId: true },
      }),
      prisma.stockCategoryMap.findFirst({
        where: { userId, symbol: input.symbol },
        select: { categoryId: true },
      }),
    ]);

    const strategyByTrade = new Map(openTrades.map((t) => [t.id, t.strategyId]));
    const positions = exposure.positions.map((p) => ({
      symbol: p.symbol,
      marketValue: p.marketValue,
      strategyId: strategyByTrade.get(p.tradeId) || null,
    }));

    const category = mapping
      ? exposure.sectors.categories.find((c) => c.id === mapping.categoryId)
      : null;
    const sectorName = category ? category.name : null;
    // 族群市值與風險中心同源（族群配置頁的算法）
    const sectorValue = category ? category.marketValue || 0 : 0;

    const result = evaluatePreTrade({
      input,
      snapshot: {
        totalAssets: exposure.account.totalAssets,
        cashBalance: exposure.account.cashBalance,
        positions,
        stopRiskTotal: exposure.stopRisk.total,
        gross: exposure.exposure.grossValue,
        net: exposure.exposure.netValue,
        sectorName,
        sectorValue,
      },
      strategy,
      limits,
    });

    return {
      ...result,
      input,
      account: {
        totalAssets: exposure.account.totalAssets,
        cashBalance: exposure.account.cashBalance,
      },
      // 其他持股用最新收盤價估值；畫面要註明「盤中與試算價有落差」
      priceBasis: { asOf: exposure.asOf, note: '其他持股以最新收盤價估值' },
      limits: {
        singlePositionMax: limits.singlePositionMax,
        singleSectorMax: limits.singleSectorMax,
        stopRiskMax: limits.stopRiskMax,
        cashMin: limits.cashMin,
        singleTradeRiskMax: limits.singleTradeRiskMax,
        violationMultiplier: limits.violationMultiplier,
        source: budget.source || 'default',
      },
    };
  }

  /**
   * 存檔稽核（TD-123）：以後端當下重算的結果為準，不信任前端送來的任何標記。
   *
   * 只稽核「今天」的建倉／加碼。補登過去的交易，其當下的帳戶與持股已不可考，
   * 拿現在的曝險去算只會產生假違規，所以回傳 null（= 未檢查，不算違規也不算正常）。
   * 算不出來（例如總資產為負）也回 null；稽核失敗不可擋住存檔。
   *
   * @returns {Promise<{preTradeStatus: string, violationItems: Array}|null>}
   */
  async auditEntry(userId, { symbol, direction, shares, price, stopLoss, strategyId, timestamp }) {
    try {
      if (timestamp && taipeiDate(timestamp) !== taipeiDate(new Date())) return null;
      const result = await this.check(userId, {
        symbol,
        direction,
        shares: Number(shares),
        price: Number(price),
        stopLoss: stopLoss ?? null,
        strategyId: strategyId ?? null,
      });
      if (result.overall === 'na') return null;
      return {
        preTradeStatus: result.overall,
        violationItems: result.checks
          .filter((c) => c.status === 'violation')
          .map(({ id, label }) => ({ id, label })),
      };
    } catch (err) {
      console.error('[PreTradeCheck] audit failed, skipped:', err.message);
      return null;
    }
  }
}

export default new PreTradeCheckService();
