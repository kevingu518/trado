import prisma from '../config/database.js';
import { AppError } from '../errors/index.js';
import { calculateFee, calculateTax, FEE_RATE, MIN_FEE } from '../utils/feeCalculator.js';
import PriceSanityService from './PriceSanityService.js';

/**
 * 下單成本試算：成交金額、手續費、證交稅、現金流向、損益兩平價。
 * 只讀不寫；費率與存檔時用的是同一組函式（feeCalculator），所以這裡顯示的就是存檔後會記的數字。
 *
 * 角色：
 *   entry  建倉／加碼（多單買進、空單賣出）：額外給「預估出場成本」與損益兩平價
 *   exit   減碼／平倉：只給這一筆的費稅與現金流向
 *
 * 現金流向 cashEffect：正 = 入帳、負 = 扣款。
 */

const MAX_SHARES = 100_000_000;

const normalize = (raw = {}) => {
  const action = raw.action;
  if (action !== 'buy' && action !== 'sell') throw new AppError('action must be buy or sell', 400);

  const shares = Number(raw.shares);
  if (!Number.isInteger(shares) || shares <= 0 || shares > MAX_SHARES) {
    throw new AppError('shares must be a positive integer', 400);
  }
  const price = Number(raw.price);
  if (!Number.isFinite(price) || price <= 0) throw new AppError('price must be a positive number', 400);

  const direction = raw.direction === 'short' ? 'short' : 'long';
  const tradeId = typeof raw.tradeId === 'string' && raw.tradeId ? raw.tradeId : null;
  const date = typeof raw.date === 'string' && /^\d{4}-\d{2}-\d{2}/.test(raw.date) ? raw.date.slice(0, 10) : null;
  const symbol = typeof raw.symbol === 'string' && raw.symbol.trim() ? raw.symbol.trim().slice(0, 20) : null;
  return { action, shares, price, direction, tradeId, date, symbol };
};

/** 二分搜尋：f 在 [lo, hi] 單調遞增，找最小的 x 使 f(x) >= target（進位到分）；hi 也達不到就回 null */
const solveMin = (f, target, lo, hi) => {
  if (f(hi) < target) return null;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (f(mid) >= target) hi = mid;
    else lo = mid;
  }
  return Math.ceil(hi * 100 - 1e-9) / 100;
};

/** 二分搜尋：f 在 [lo, hi] 單調遞增，找最大的 x 使 f(x) <= target（捨去到分）；lo 就超過就回 null */
const solveMax = (f, target, lo, hi) => {
  if (f(lo) > target) return null;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (f(mid) <= target) lo = mid;
    else hi = mid;
  }
  return Math.floor(lo * 100 + 1e-9) / 100;
};

/**
 * 純計算，不碰資料庫。
 * @param {Object} p { action, shares, price, direction }
 * @param {number} discount 手續費折扣（0~1）
 * @param {boolean} isDayTrade 賣出時是否當沖（影響稅率）
 */
export const computeCost = ({ action, shares, price, direction }, discount, isDayTrade = false) => {
  const amount = Math.round(shares * price);
  const fee = calculateFee(shares, price, discount);
  const tax = action === 'sell' ? calculateTax(shares, price, isDayTrade) : 0;
  const cashEffect = action === 'buy' ? -(amount + fee) : amount - fee - tax;

  const role = (direction === 'short' ? 'sell' : 'buy') === action ? 'entry' : 'exit';

  let exitEstimate = null;
  let breakevenPrice = null;
  if (role === 'entry') {
    if (direction === 'long') {
      // 之後以同價賣出：手續費 + 證交稅（以非當沖計）
      exitEstimate = {
        action: 'sell',
        fee: calculateFee(shares, price, discount),
        tax: calculateTax(shares, price, false),
      };
      const cost = amount + fee;
      const proceeds = (b) => Math.round(b * shares) - calculateFee(shares, b, discount) - calculateTax(shares, b, false);
      breakevenPrice = solveMin(proceeds, cost, price, price * 5);
    } else {
      // 之後以同價回補：只有手續費
      exitEstimate = { action: 'buy', fee: calculateFee(shares, price, discount), tax: 0 };
      const received = amount - fee - tax;
      // 回補成本隨價格遞增；找最大的回補價，使回補成本不超過賣出所得
      const coverCost = (b) => Math.round(b * shares) + calculateFee(shares, b, discount);
      breakevenPrice = solveMax(coverCost, received, 0.01, price);
    }
  }

  return {
    action,
    role,
    direction,
    amount,
    fee,
    tax,
    isDayTrade: action === 'sell' ? isDayTrade : false,
    cashEffect,
    exitEstimate,
    breakevenPrice,
    rates: {
      feeRate: FEE_RATE,
      discount,
      minFee: MIN_FEE,
      minFeeApplied: fee === MIN_FEE && Math.round(amount * FEE_RATE * discount) < MIN_FEE,
    },
  };
};

class TradeCostService {
  async estimate(userId, rawInput) {
    const input = normalize(rawInput);

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { brokerFeeDiscount: true },
    });
    const discount = user?.brokerFeeDiscount ? Number(user.brokerFeeDiscount) : 1.0;

    // 賣出時沿用存檔邏輯：同一筆交易同一天已有買進 → 當沖稅率
    let isDayTrade = false;
    if (input.action === 'sell' && input.tradeId) {
      const day = input.date || new Date().toISOString().slice(0, 10);
      const sameDayBuy = await prisma.positionAdjustment.findFirst({
        where: {
          tradeId: input.tradeId,
          action: 'buy',
          deletedAt: null,
          trade: { userId },
          timestamp: { gte: new Date(`${day}T00:00:00.000Z`), lte: new Date(`${day}T23:59:59.999Z`) },
        },
        select: { id: true },
      });
      isDayTrade = sameDayBuy !== null;
    }

    // 價格合理性：標的優先用傳入的，沒有就從 tradeId 查；查不到或比對失敗都不影響試算
    let priceCheck = null;
    try {
      let symbol = input.symbol;
      if (!symbol && input.tradeId) {
        const trade = await prisma.trade.findFirst({
          where: { id: input.tradeId, userId },
          select: { symbol: true },
        });
        symbol = trade?.symbol || null;
      }
      priceCheck = await PriceSanityService.check(symbol, input.price, input.date);
    } catch (err) {
      console.warn('[TradeCostService] 價格合理性檢查失敗：', err.message);
    }

    return { ...computeCost(input, discount, isDayTrade), priceCheck };
  }
}

export default new TradeCostService();
