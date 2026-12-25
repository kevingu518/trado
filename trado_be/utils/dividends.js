/**
 * 現金股利入帳（TD-138）：純計算，不碰資料庫。
 *
 * 只處理「純現金息」事件（kind = 息、有每股現金股利、沒有配股）：
 *  - 這類事件的現金由帳本入帳，持股估值改用原始價（不再做除息還原），否則股利會被算兩次
 *  - 權息、配股、減資仍維持原本的還原價處理，現金不入帳（已知限制）
 * 只計算多單；空單的除息補償先不處理。
 */

/** 是否為可由帳本入帳的純現金息事件 */
export const isCashOnlyEvent = (a) =>
  a.kind === '息' && Number(a.cashDividend) > 0 && !(Number(a.stockRatio) > 0);

/**
 * @param {{
 *   fills: Array<{date:string, action:string, shares:number, symbol:string|null, direction?:string}>,
 *   actions: Array<{symbol:string, exDate:string, kind:string, cashDividend:number|null, stockRatio:number|null}>,
 *   overrides?: Array<{symbol:string, exDate:string, amount:number, notes?:string|null}>,
 *   today?: string  YYYY-MM-DD，之後的除息日不入帳
 * }} input
 * @returns {Array<{symbol, exDate, shares, perShare, expected, amount, overridden, notes}>} 依除息日升冪
 */
export const computeDividends = ({ fills, actions, overrides = [], today = new Date().toISOString().slice(0, 10) }) => {
  const ov = new Map(overrides.map((o) => [`${o.symbol}|${o.exDate}`, o]));
  const out = [];
  for (const a of actions) {
    if (!isCashOnlyEvent(a) || a.exDate > today) continue;
    // 除息日「前一天收盤」持有的股數：成交日早於除息日者
    let shares = 0;
    for (const f of fills) {
      if (f.symbol !== a.symbol || f.date >= a.exDate) continue;
      if ((f.direction || 'long') !== 'long') continue;
      shares += f.action === 'buy' ? f.shares : f.action === 'sell' ? -f.shares : 0;
    }
    if (shares <= 0) continue;
    const perShare = Number(a.cashDividend);
    const expected = Math.floor(shares * perShare); // 券商以元為單位，小數捨去
    const o = ov.get(`${a.symbol}|${a.exDate}`);
    out.push({
      symbol: a.symbol,
      exDate: a.exDate,
      shares,
      perShare,
      expected,
      amount: o ? o.amount : expected,
      overridden: !!o,
      notes: o?.notes ?? null,
    });
  }
  return out.sort((x, y) => (x.exDate < y.exDate ? -1 : x.exDate > y.exDate ? 1 : x.symbol.localeCompare(y.symbol)));
};
