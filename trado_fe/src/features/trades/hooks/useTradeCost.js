import { useEffect, useRef, useState } from 'react'
import { estimateTradeCostApi } from '@/api/api_trade'

const DEBOUNCE_MS = 300

export const isCostable = (p) =>
  !!p &&
  (p.action === 'buy' || p.action === 'sell') &&
  Number.isInteger(p.shares) && p.shares > 0 &&
  Number.isFinite(p.price) && p.price > 0

/**
 * 下單成本試算：輸入變動 300ms 後呼叫一次，只採用最後一次請求的結果。
 * 失敗只回 error，不影響存檔。
 */
export const useTradeCost = (params, enabled = true) => {
  const [result, setResult] = useState(null)
  const [error, setError] = useState(null)
  const seqRef = useRef(0)

  const key = JSON.stringify(
    params
      ? {
          action: params.action,
          shares: params.shares,
          price: params.price,
          direction: params.direction === 'short' ? 'short' : 'long',
          tradeId: params.tradeId || null,
          date: params.date || null,
          symbol: params.symbol || null,
        }
      : null,
  )
  const ready = enabled && isCostable(params)

  useEffect(() => {
    if (!ready) {
      seqRef.current += 1
      setResult(null)
      setError(null)
      return undefined
    }
    const seq = ++seqRef.current
    const timer = setTimeout(async () => {
      try {
        const data = await estimateTradeCostApi(JSON.parse(key))
        if (seq !== seqRef.current) return
        setResult(data)
        setError(null)
      } catch (err) {
        if (seq !== seqRef.current) return
        setError(err)
        setResult(null)
      }
    }, DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [key, ready])

  return { cost: result, error, ready }
}

export default useTradeCost
