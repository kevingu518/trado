import { useState, useMemo, useCallback, useEffect } from 'react'
import { message } from 'antd'
import to from 'await-to-js'
import { dashboardService } from '../services/dashboard'
import { rangeToFrom } from '../../analysis/hooks/useTearsheet'

// 走勢卡用：後端給的已是百分比數值
export const fmtPct = (v) => `${v > 0 ? '+' : ''}${v.toFixed(1)}%`

// ── hook ─────────────────────────────────────────────────
export const useDashboard = () => {
  const [periodRange, setPeriodRange] = useState('month')
  const [benchmark, setBenchmark]     = useState('TAIEX')
  const [performance, setPerformance] = useState(null)
  const [loading, setLoading]         = useState(false)

  const fetchData = useCallback(async (period, bench) => {
    setLoading(true)
    const [err, data] = await to(dashboardService.fetchDashboard(rangeToFrom(period), bench))
    if (err) {
      message.error(err.msg || '載入儀表板失敗')
      setLoading(false)
      return
    }
    setPerformance(data.performance)
    setLoading(false)
  }, [])

  useEffect(() => {
    fetchData(periodRange, benchmark)
  }, [periodRange, benchmark, fetchData])

  // ── derived data ────────────────────────────────────────
  const perfDiff = performance
    ? (performance.myReturn != null && performance.marketReturn != null
        ? performance.myReturn - performance.marketReturn
        : null)
    : null

  /**
   * 淨值曲線：我的 TWR 指數 vs 基準
   * 基準是價格指數（TAIEX 三萬多點、0050 幾十元），不能直接畫在同一軸，
   * 所以兩條都除以各自第一筆收盤價，起點都是 1.0，看的是相對成長而非絕對點位。
   */
  const perfCurveData = useMemo(() => {
    const series = performance?.series || []
    if (series.length < 2) return []
    const firstBench = series.find(d => d.benchmarkClose != null)?.benchmarkClose
    const out = []
    series.forEach(d => {
      out.push({ date: new Date(d.date), value: d.twrIndex, series: '我的淨值' })
      if (firstBench && d.benchmarkClose != null) {
        out.push({ date: new Date(d.date), value: d.benchmarkClose / firstBench, series: '基準' })
      }
    })
    return out
  }, [performance])

  return {
    // state
    periodRange,
    setPeriodRange,
    benchmark,
    setBenchmark,
    loading,
    // data
    performance,
    perfDiff,
    perfCurveData,
    // actions
    refetch: () => fetchData(periodRange, benchmark),
  }
}
