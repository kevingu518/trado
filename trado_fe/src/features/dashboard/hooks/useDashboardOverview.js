import { useState, useCallback, useEffect } from 'react'
import to from 'await-to-js'
import { dashboardService } from '../services/dashboard'

/**
 * 首屏資料（TD-118）
 *
 * 只打 /api/dashboard/overview 一支，而且只跟著 benchmark 變——
 * 期間切換（本月／Q1…）不影響今日類區塊，所以 period 不在這裡。
 */
export const useDashboardOverview = (benchmark) => {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)

  const fetchData = useCallback(async (bench) => {
    setLoading(true)
    const [err, res] = await to(dashboardService.fetchOverview(bench))
    if (err) {
      setError(err)
      setLoading(false)
      return
    }
    setError(null)
    setData(res)
    setLoading(false)
  }, [])

  useEffect(() => {
    fetchData(benchmark)
  }, [benchmark, fetchData])

  return {
    data,
    loading,
    error,
    refresh: () => fetchData(benchmark),
  }
}
