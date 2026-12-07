import React, { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Segmented, Tabs } from 'antd'
import RiskCenter from '../../risk/pages'
import Overview from '../components/Overview'
import TradeDiagnostics from '../components/TradeDiagnostics'
import Discipline from '../components/Discipline'
import { RANGE_OPTIONS } from '../hooks/useTearsheet'
import '../styles/index.scss'

const TABS = [
  { key: 'risk', label: '持倉風險' },
  { key: 'overview', label: '績效總覽' },
  { key: 'diagnostics', label: '交易診斷' },
  { key: 'discipline', label: '紀律與審計' },
]

/** 風險與績效：分頁記在網址上，儀表板與舊的 /risk 連結才能直接指到某一頁 */
const Analysis = () => {
  const [params, setParams] = useSearchParams()
  // 從儀表板點過來時沿用同一個區間與基準，兩邊數字才對得起來
  const [range, setRange] = useState(() => {
    const initial = params.get('range')
    return RANGE_OPTIONS.some((o) => o.value === initial) ? initial : 'all'
  })
  const [benchmark, setBenchmark] = useState(() => (params.get('benchmark') === '0050' ? '0050' : 'TAIEX'))
  const requested = params.get('tab')
  const tab = TABS.some((t) => t.key === requested) ? requested : 'risk'

  return (
    <div className="Analysis">
      <div className="Analysis-header">
        <span className="text-title font-bold font-serif">風險與績效</span>
        {/* 持倉風險看的是現在，不吃區間 */}
        {tab !== 'risk' && <Segmented options={RANGE_OPTIONS} value={range} onChange={setRange} />}
      </div>

      <Tabs activeKey={tab} onChange={(key) => setParams({ tab: key }, { replace: true })} items={TABS} />

      {tab === 'risk' && <RiskCenter />}
      {tab === 'overview' && <Overview range={range} benchmark={benchmark} onBenchmarkChange={setBenchmark} />}
      {tab === 'diagnostics' && <TradeDiagnostics range={range} />}
      {tab === 'discipline' && <Discipline range={range} />}
    </div>
  )
}

export default Analysis
