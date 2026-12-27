/**
 * 持倉對帳（TD-140）：純計算，不碰資料庫。
 * 比對系統持股與券商庫存，持股以「帶方向的股數」比較（空單為負）。
 */

/** 解析並整理使用者輸入的券商庫存；同一檔重複出現時加總。無效列直接丟錯，不默默略過。 */
export const normalizeHoldings = (rows) => {
  if (!Array.isArray(rows)) throw new Error('holdings 必須是陣列');
  const map = new Map();
  for (const r of rows) {
    const symbol = String(r?.symbol ?? '').trim().toUpperCase();
    const shares = Number(r?.shares);
    if (!symbol || !Number.isInteger(shares) || shares === 0) {
      throw new Error(`庫存格式有誤：${symbol || '(空白代號)'} ${r?.shares ?? ''}`.trim());
    }
    map.set(symbol, (map.get(symbol) || 0) + shares);
  }
  return map;
};

/**
 * @param {Map<string, number>} system 系統持股（帶方向）
 * @param {Map<string, number>} broker 券商庫存
 * @returns {Array<{symbol, system, broker, diff, status, suggestion}>}
 */
export const compareHoldings = (system, broker) => {
  const symbols = [...new Set([...system.keys(), ...broker.keys()])].sort();
  return symbols.map((symbol) => {
    const s = system.get(symbol) || 0;
    const b = broker.get(symbol) || 0;
    const diff = b - s;
    let status = 'match';
    let suggestion = null;
    if (diff !== 0) {
      if (s === 0) {
        status = 'broker_only';
        suggestion = `券商有 ${b} 股、系統沒有：請補登這筆買進`;
      } else if (b === 0) {
        status = 'system_only';
        suggestion = `系統有 ${s} 股、券商沒有：可能已賣出未記錄，請補登賣出`;
      } else if (diff < 0) {
        status = 'system_more';
        suggestion = `系統多了 ${-diff} 股：請補登賣出 ${-diff} 股，或檢查是否重複記錄`;
      } else {
        status = 'broker_more';
        suggestion = `系統少了 ${diff} 股：請補登買進 ${diff} 股`;
      }
    }
    return { symbol, system: s, broker: b, diff, status, suggestion };
  });
};
