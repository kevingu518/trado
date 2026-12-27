import prisma from '../config/database.js';
import { ValidationError } from '../errors/index.js';
import EquityService from './EquityService.js';
import { DEFAULT_BENCHMARK } from '../utils/benchmarks.js';
import { normalizeHoldings, compareHoldings } from '../utils/reconcile.js';

export const STALE_DAYS = 7; // 超過幾天沒有任何記錄就提示對帳

const todayTaipeiIso = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(new Date());
const iso = (d) => d.toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((new Date(b) - new Date(a)) / 86400000);

/**
 * 回來對帳：久未記錄提示、持倉對帳、標記已對帳日（TD-140）
 */
class ReconciliationService {
  /** 系統目前的持股（帶方向，空單為負），同一檔多筆交易加總 */
  async _systemHoldings(userId) {
    const v = await EquityService.getValuation(userId);
    const map = new Map();
    for (const p of v.positions) {
      const signed = (p.direction === 'short' ? -1 : 1) * p.shares;
      map.set(p.symbol, (map.get(p.symbol) || 0) + signed);
    }
    for (const [k, n] of map) if (n === 0) map.delete(k);
    return { holdings: map, cash: v.cashBalance };
  }

  async getStatus(userId) {
    const today = todayTaipeiIso();
    const [fill, txn, mark, held] = await Promise.all([
      prisma.positionAdjustment.findFirst({
        where: { deletedAt: null, trade: { userId } },
        orderBy: { timestamp: 'desc' },
        select: { timestamp: true },
      }),
      prisma.accountTransaction.findFirst({ where: { userId }, orderBy: { date: 'desc' }, select: { date: true } }),
      prisma.reconciliationMark.findFirst({ where: { userId }, orderBy: [{ asOfDate: 'desc' }, { createdAt: 'desc' }] }),
      this._systemHoldings(userId),
    ]);

    const last = [fill?.timestamp, txn?.date].filter(Boolean).map(iso).sort().at(-1) || null;
    const daysSinceActivity = last ? Math.max(0, daysBetween(last, today)) : null;

    return {
      today,
      lastActivityDate: last,
      daysSinceActivity,
      staleDays: STALE_DAYS,
      isStale: daysSinceActivity !== null && daysSinceActivity > STALE_DAYS && held.holdings.size > 0,
      lastReconciledDate: mark ? iso(mark.asOfDate) : null,
      // 對帳之後又有新記錄，表示「已對帳」已不是最新狀態
      reconciledIsCurrent: !!mark && (!last || iso(mark.asOfDate) >= last),
      priceGaps: await this._priceGaps([...held.holdings.keys()]),
    };
  }

  /** 持股的收盤價缺幾個交易日（以基準指數有價的日期為交易日曆） */
  async _priceGaps(symbols) {
    if (symbols.length === 0) return [];
    const bench = await prisma.stockPrice.findFirst({
      where: { symbol: DEFAULT_BENCHMARK, close: { gt: 0 } },
      orderBy: { date: 'desc' },
      select: { date: true },
    });
    if (!bench) return [];
    const out = [];
    for (const symbol of symbols) {
      const latest = await prisma.stockPrice.findFirst({
        where: { symbol, close: { gt: 0 } },
        orderBy: { date: 'desc' },
        select: { date: true },
      });
      const from = latest ? latest.date : new Date('1970-01-01');
      const missingDays = await prisma.stockPrice.count({
        where: { symbol: DEFAULT_BENCHMARK, close: { gt: 0 }, date: { gt: from } },
      });
      if (missingDays > 0) out.push({ symbol, latestPriceDate: latest ? iso(latest.date) : null, missingDays });
    }
    return out;
  }

  async compare(userId, { holdings, cash = null }) {
    let broker;
    try {
      broker = normalizeHoldings(holdings);
    } catch (err) {
      throw new ValidationError(err.message);
    }
    const sys = await this._systemHoldings(userId);
    const items = compareHoldings(sys.holdings, broker);

    let cashResult = null;
    if (cash !== null && cash !== undefined && cash !== '') {
      const n = Number(cash);
      if (!Number.isFinite(n) || n < 0) throw new ValidationError('現金餘額必須是大於等於 0 的數字');
      const diff = Math.round(n) - sys.cash;
      cashResult = {
        system: sys.cash,
        broker: Math.round(n),
        diff,
        status: diff === 0 ? 'match' : 'mismatch',
        suggestion: diff === 0 ? null : '請用「設定現金餘額」校準，或補登漏記的入出金與股利',
      };
    }
    const allMatch = items.every((i) => i.status === 'match') && (!cashResult || cashResult.status === 'match');
    return { items, cash: cashResult, allMatch };
  }

  /** 全部一致才留下「已對帳」紀錄 */
  async confirm(userId, { holdings, cash = null }) {
    const result = await this.compare(userId, { holdings, cash });
    if (!result.allMatch) throw new ValidationError('仍有差異，請先補登後再標記已對帳');
    const asOf = todayTaipeiIso();
    const norm = [...normalizeHoldings(holdings)].map(([symbol, shares]) => ({ symbol, shares }));
    await prisma.reconciliationMark.create({
      data: {
        userId,
        asOfDate: new Date(asOf),
        holdings: norm,
        cash: result.cash ? result.cash.broker : null,
      },
    });
    return this.getStatus(userId);
  }
}

export default new ReconciliationService();
