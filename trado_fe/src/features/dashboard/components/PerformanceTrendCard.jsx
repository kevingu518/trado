import React from 'react'
import { Card, Segmented, Spin, Tooltip, theme as antdTheme } from 'antd'
import { Line } from '@ant-design/plots'
import { useTheme } from '../../../contexts/ThemeContext'
import { fmtPct } from '../hooks/useDashboard'
import { BENCHMARK_LABELS } from './format'
import { RANGE_OPTIONS } from '../../analysis/hooks/useTearsheet'

const fmtDay = (v) => {
  const d = new Date(v)
  return `${d.getMonth() + 1}/${d.getDate()}`
}

const Metric = ({ label, value, color, hint }) => (
  <Tooltip title={hint}>
    <div className="overview-stat">
      <span className="text-hint overview-stat-label">{label}</span>
      <span className="overview-stat-value fw-600" style={{ color }}>
        {value}
      </span>
    </div>
  </Tooltip>
)

/**
 * 首屏績效走勢：TWR 淨值 vs 基準、核心指標、時段選擇。
 * 圖與指標都是比率，金額遮罩開啟時可以照常顯示。
 * 指標為 null 代表樣本不足，顯示「—」而不是 0。
 */
const PerformanceTrendCard = ({ perf, perfDiff, curve, periodRange, onPeriodChange, loading, onOpen }) => {
  const { theme } = useTheme()
  const { token } = antdTheme.useToken()

  const root = getComputedStyle(document.documentElement)
  const CLR_UP = root.getPropertyValue('--color-up').trim()
  const CLR_DOWN = root.getPropertyValue('--color-down').trim()
  const pnlColor = (v) => (v > 0 ? CLR_UP : v < 0 ? CLR_DOWN : undefined)

  const pct = (v) => (v != null ? fmtPct(v) : '—')
  const benchmarkLabel = BENCHMARK_LABELS[perf?.benchmark] || '基準'

  return (
    <Card
      className="dashboard-section-card overview-card trend-card"
      hoverable
      onClick={onOpen}
      title={<span className="text-subtitle">績效走勢</span>}
      extra={
        // 切換區間不該觸發整張卡的跳頁
        <span onClick={(e) => e.stopPropagation()}>
          <Segmented size="small" value={periodRange} onChange={onPeriodChange} options={RANGE_OPTIONS} />
        </span>
      }
      styles={{ body: { padding: '14px 16px 16px' } }}
    >
      <Spin spinning={loading}>
        <div className="overview-stat-grid overview-stat-grid--trend">
          <Metric label="期間報酬（TWR）" value={pct(perf?.myReturn)} color={pnlColor(perf?.myReturn)} hint="時間加權報酬率，已排除出入金" />
          <Metric label={`超額（vs ${benchmarkLabel}）`} value={pct(perfDiff)} color={pnlColor(perfDiff)} hint="期間報酬 − 基準報酬" />
        </div>

        {curve.length > 0 ? (
          <Line
            data={curve}
            xField="date"
            yField="value"
            colorField="series"
            shapeField="smooth"
            scale={{
              color: { domain: ['我的淨值', '基準'], range: [theme.primary, token.colorTextQuaternary] },
              y: { nice: true },
            }}
            style={{ lineWidth: 2 }}
            axis={{
              x: { title: false, labelFormatter: fmtDay },
              y: { title: false, labelFormatter: (v) => v.toFixed(2) },
            }}
            legend={{ color: { position: 'top', layout: { justifyContent: 'flex-end' } } }}
            tooltip={{
              items: [{ field: 'value', name: '相對淨值', valueFormatter: (v) => Number(v).toFixed(3) }],
            }}
            height={240}
            autoFit
          />
        ) : (
          <div className="empty-hint text-hint">{loading ? '載入中…' : '此時段資料不足，至少要兩個交易日'}</div>
        )}
      </Spin>
    </Card>
  )
}

export default PerformanceTrendCard
