import { useEffect, useState } from 'react'
import { message } from 'antd'
import to from 'await-to-js'
import { analysisService } from '../services/analysis'
import { rangeToFrom } from './useTearsheet'

const useRangeData = (fetcher, range, errorText) => {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    // 快速切換區間時，丟掉較慢回來的舊回應
    let stale = false
    const load = async () => {
      setLoading(true)
      const [err, res] = await to(fetcher({ from: rangeToFrom(range) }))
      if (stale) return
      if (err) message.error(err.msg || err.message || errorText)
      setData(err ? null : res)
      setLoading(false)
    }
    load()
    return () => {
      stale = true
    }
  }, [fetcher, range, errorText])

  return { data, loading }
}

export const useDiagnostics = (range) =>
  useRangeData(analysisService.fetchDiagnostics, range, '載入交易診斷失敗')

export const useDisciplineData = (range) =>
  useRangeData(analysisService.fetchDiscipline, range, '載入紀律資料失敗')

export const useViolationAudit = (range) =>
  useRangeData(analysisService.fetchViolationAudit, range, '載入違規進場稽核失敗')
