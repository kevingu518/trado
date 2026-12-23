import { useCallback, useEffect, useRef, useState } from 'react'
import { preTradeCheckApi } from '@/api/api_risk'

const DEBOUNCE_MS = 400

/** 參數是否足以試算：股號、方向、正整數股數、正價格 */
export const isCheckable = (p) =>
  !!p &&
  typeof p.symbol === 'string' && p.symbol.length > 0 &&
  (p.direction === 'long' || p.direction === 'short') &&
  Number.isInteger(p.shares) && p.shares > 0 &&
  Number.isFinite(p.price) && p.price > 0

const toPayload = (p) => ({
  symbol: p.symbol,
  direction: p.direction,
  shares: p.shares,
  price: p.price,
  stopLoss: p.stopLoss || null,
  strategyId: p.strategyId || null,
})

/**
 * 下單前檢查：輸入變動 400ms 後試算一次。
 * - 只採用「最後一次請求」的結果，避免慢回來的舊結果蓋掉新的。
 * - 試算失敗只回 error，不丟例外；呼叫端據此決定「檢查暫時無法使用」，不阻擋存檔。
 */
export const usePreTradeCheck = (params, enabled = true) => {
  const [result, setResult] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const seqRef = useRef(0)

  const key = JSON.stringify(params ? toPayload({ ...params }) : null)
  const ready = enabled && isCheckable(params)

  useEffect(() => {
    if (!ready) {
      seqRef.current += 1
      setResult(null)
      setError(null)
      setLoading(false)
      return undefined
    }
    const seq = ++seqRef.current
    setLoading(true)
    const timer = setTimeout(async () => {
      try {
        const data = await preTradeCheckApi(JSON.parse(key))
        if (seq !== seqRef.current) return
        setResult(data)
        setError(null)
      } catch (err) {
        if (seq !== seqRef.current) return
        setError(err)
        setResult(null)
      } finally {
        if (seq === seqRef.current) setLoading(false)
      }
    }, DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [key, ready])

  /** 存檔當下重算一次，不採用可能過期的結果；失敗回 null（不阻擋存檔） */
  const checkNow = useCallback(async (p) => {
    if (!isCheckable(p)) return null
    try {
      return await preTradeCheckApi(toPayload(p))
    } catch {
      return null
    }
  }, [])

  return { result, loading, error, checkNow, ready }
}

export default usePreTradeCheck
