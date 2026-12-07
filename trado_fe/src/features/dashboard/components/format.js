/**
 * 首屏（TD-118）格式化工具
 *
 * 後端回傳的比率一律是小數（0.0123 = 1.23%），金額單位是元。
 * null 一律回 '—'：這一頁每一格都要能區分「算出來是 0」與「算不出來」。
 */

const isNum = (v) => v != null && Number.isFinite(Number(v))

/** 金額：1,234,567 */
export const fmtMoney = (v) => (isNum(v) ? Math.round(Number(v)).toLocaleString() : '—')

/** 金額＋正負號：+12,345 / −12,345 */
export const fmtMoneySigned = (v) => {
  if (!isNum(v)) return '—'
  const n = Math.round(Number(v))
  if (n === 0) return '0'
  return `${n > 0 ? '+' : '−'}${Math.abs(n).toLocaleString()}`
}

/** 比率 → 百分比（帶正號）：0.0123 → +1.23% */
export const fmtPct = (ratio, digits = 2) => {
  if (!isNum(ratio)) return '—'
  const s = (Number(ratio) * 100).toFixed(digits)
  // 四捨五入後是 0 就不要殘留「+0.00%」或「-0.00%」
  if (Number(s) === 0) return `${(0).toFixed(digits)}%`
  return `${Number(s) > 0 ? '+' : ''}${s}%`
}

/** 比率 → 百分比（不帶正號）：0.035 → 3.50% */
export const fmtPctAbs = (ratio, digits = 2) =>
  isNum(ratio) ? `${(Number(ratio) * 100).toFixed(digits)}%` : '—'

/** 小數：1.15 */
export const fmtNum = (v, digits = 2) => (isNum(v) ? Number(v).toFixed(digits) : '—')

/** 日期：2026-11-14 → 11/14 */
export const fmtDate = (iso) => (iso ? iso.slice(5).replace('-', '/') : '—')

export const BENCHMARK_LABELS = { TAIEX: '加權指數', '0050': '元大台灣50' }
