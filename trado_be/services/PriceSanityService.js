import prisma from '../config/database.js';
import { DEFAULT_BENCHMARK } from '../utils/benchmarks.js';

/**
 * 下單價格合理性檢查：只提醒，不阻擋，也不計入違規進場。
 *
 * 價格打錯（例如把 377 打成 1000）或日期落在休市日，都是資料輸入錯誤，不是紀律問題，
 * 所以結果獨立於下單前檢查的違規統計，只放在成本試算卡上提示。
 *
 * 判斷依據（由強到弱）：
 *  1. 該日有行情：價格落在當日最低～最高之外 → 價格不可能成交
 *  2. 該日沒有行情但有前一個交易日收盤：偏離超過 10%（台股單日漲跌幅限制）→ 價格異常
 *  3. 該日是週末，或在已有行情的區間內卻休市 → 非交易日
 * 沒有行情資料可比對時一律不出聲，不猜測。
 */

export const DAILY_LIMIT = 0.1;
// 券商均價、零股價與四捨五入會讓成交價略微超出高低點，給一點容差避免誤報
export const RANGE_TOLERANCE = 0.005;

const isWeekend = (dateIso) => {
  const day = new Date(`${dateIso}T00:00:00.000Z`).getUTCDay();
  return day === 0 || day === 6;
};

/**
 * 純判斷。
 * @param {Object} p
 * @param {number} p.price
 * @param {string|null} p.dateIso        成交日 YYYY-MM-DD
 * @param {{low:number,high:number,close:number}|null} p.dayRow 成交日當天的行情
 * @param {{date:string,close:number}|null} p.refClose 成交日（含）之前最近一個有效收盤
 * @param {boolean} p.holiday            成交日在有行情的區間內卻沒有任何交易（休市）
 * @returns {null|{code:string,message:string,refClose?:number,refDate?:string,low?:number,high?:number}}
 */
export const evaluatePrice = ({ price, dateIso, dayRow = null, refClose = null, holiday = false }) => {
  if (dateIso && (isWeekend(dateIso) || holiday)) {
    return {
      code: 'non_trading_day',
      message: `${dateIso} ${isWeekend(dateIso) ? '是週末' : '休市'}，沒有交易；請確認成交日期`,
    };
  }

  if (dayRow && dayRow.high > 0 && dayRow.low > 0) {
    const lo = dayRow.low * (1 - RANGE_TOLERANCE);
    const hi = dayRow.high * (1 + RANGE_TOLERANCE);
    if (price < lo || price > hi) {
      return {
        code: 'out_of_range',
        message: `價格 ${price} 不在當日最低 ${dayRow.low}～最高 ${dayRow.high} 之間，請確認是否打錯`,
        low: dayRow.low,
        high: dayRow.high,
        refClose: dayRow.close,
        refDate: dateIso,
      };
    }
    return null;
  }

  if (refClose && refClose.close > 0) {
    const deviation = Math.abs(price / refClose.close - 1);
    if (deviation > DAILY_LIMIT) {
      return {
        code: 'far_from_close',
        message: `價格偏離最近收盤價 ${refClose.close}（${refClose.date}）${(deviation * 100).toFixed(0)}%，超過單日漲跌幅限制 10%，請確認是否打錯`,
        refClose: refClose.close,
        refDate: refClose.date,
      };
    }
  }
  return null;
};

const toIso = (d) => d.toISOString().slice(0, 10);

class PriceSanityService {
  /**
   * @param {string} symbol
   * @param {number} price
   * @param {string|null} dateIso 沒帶就當作今天（還沒收盤，用最近的收盤價比對）
   */
  async check(symbol, price, dateIso = null) {
    if (!symbol || !(price > 0)) return null;
    const day = dateIso || toIso(new Date());
    const dayDate = new Date(`${day}T00:00:00.000Z`);

    const [dayRow, prev, benchLatest, benchOnDay] = await Promise.all([
      prisma.stockPrice.findUnique({
        where: { symbol_date: { symbol, date: dayDate } },
        select: { low: true, high: true, close: true },
      }),
      prisma.stockPrice.findFirst({
        where: { symbol, date: { lte: dayDate }, close: { gt: 0 } },
        orderBy: { date: 'desc' },
        select: { date: true, close: true },
      }),
      prisma.stockPrice.findFirst({
        where: { symbol: DEFAULT_BENCHMARK },
        orderBy: { date: 'desc' },
        select: { date: true },
      }),
      prisma.stockPrice.findUnique({
        where: { symbol_date: { symbol: DEFAULT_BENCHMARK, date: dayDate } },
        select: { date: true },
      }),
    ]);

    // 有行情區間內、非週末卻沒有大盤資料 → 休市；超出已有資料的最新日期就不下判斷
    const holiday = !!benchLatest && !benchOnDay && dayDate <= benchLatest.date && !isWeekend(day);

    const validDayRow =
      dayRow && Number(dayRow.close) > 0
        ? { low: Number(dayRow.low), high: Number(dayRow.high), close: Number(dayRow.close) }
        : null;
    const refClose = prev ? { date: toIso(prev.date), close: Number(prev.close) } : null;

    return evaluatePrice({ price, dateIso: day, dayRow: validDayRow, refClose, holiday });
  }
}

export default new PriceSanityService();
