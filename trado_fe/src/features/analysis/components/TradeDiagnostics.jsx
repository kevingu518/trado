import React, { useState } from 'react'
import { Alert, Card, Empty, Segmented, Space, Spin, Table, Tag, theme as antdTheme } from 'antd'
import { Column, Scatter } from '@ant-design/plots'
import { usePrivacy } from '@/contexts/PrivacyContext'
import { useTheme } from '@/contexts/ThemeContext'
import { fmtMoney, fmtMoneySigned, fmtPct, fmtPctAbs } from '@/features/dashboard/components/format'
import { useDiagnostics } from '../hooks/useDiagnostics'
import RiskUnitCard from './RiskUnitCard'

const Kpi = ({ label, value, color }) => (
  <div className="analysis-kpi-item">
    <span className="mc-label">{label}</span>
    <span className="analysis-kpi-value fw-600" style={{ color }}>{value}</span>
  </div>
)

const Title = ({ children }) => <span className="text-subtitle">{children}</span>

const TradeDiagnostics = ({ range }) => {
  const { data, loading } = useDiagnostics(range)
  const { masked, mask } = usePrivacy()
  const { theme } = useTheme()
  const { token } = antdTheme.useToken()
  const [yMode, setYMode] = useState('returnRate')
  const [xMode, setXMode] = useState('closedDate')

  const root = getComputedStyle(document.documentElement)
  const up = root.getPropertyValue('--color-up').trim()
  const down = root.getPropertyValue('--color-down').trim()
  const pnlColor = (v) => (v > 0 ? up : v < 0 ? down : undefined)

  if (!data || data.meta.trades === 0) {
    return (
      <Spin spinning={loading}>
        <Card className="analysis-card">
          {loading ? null : <Empty description="這個區間沒有可分析的已平倉交易" />}
        </Card>
      </Spin>
    )
  }

  const { cost, matrix, points, meta, stats, risk } = data
  const byDate = xMode === 'closedDate'

  const strategyColumns = [
    { title: '策略', dataIndex: 'strategy' },
    { title: '累計損益', key: 'net', align: 'right', sorter: (a, b) => a.total.net - b.total.net, render: (_, r) => <span className="fw-600" style={{ color: pnlColor(r.total.net) }}>{mask(fmtMoneySigned(r.total.net))}</span> },
    { title: '勝率', key: 'winRate', align: 'right', render: (_, r) => fmtPctAbs(r.total.winRate, 0) },
    { title: '盈虧比', key: 'rr', align: 'right', render: (_, r) => (r.total.rrRatio == null ? '—' : `${r.total.rrRatio}x`) },
    { title: '筆數', key: 'count', align: 'right', render: (_, r) => r.total.count },
  ]

  const monthlyData = cost.monthly.flatMap((m) => [
    { month: m.month, type: '毛利', value: m.gross },
    { month: m.month, type: '淨利', value: m.net },
  ])

  const isRate = yMode === 'returnRate'
  const scatterData = points
    .filter((p) => (byDate || p.holdingDays != null) && p[yMode] != null)
    .map((p) => ({
      ...p,
      x: byDate ? new Date(p.closedDate) : p.holdingDays,
      y: isRate ? p.returnRate * 100 : p.net,
      result: p.net > 0 ? '獲利' : p.net < 0 ? '虧損' : '打平',
    }))
  const fmtY = (v) => (isRate ? `${Number(v).toFixed(1)}%` : mask(fmtMoney(v)))

  const maxAbs = Math.max(1, ...matrix.rows.flatMap((r) => Object.values(r.cells).map((c) => Math.abs(c.net))))

  const renderCell = (cell, key, heat = true) => {
    if (!cell) return <td key={key} />
    const color = pnlColor(cell.net)
    // 遮罩時一併拿掉深淺，避免從顏色看出金額量級
    const alpha = mask(8 + Math.round((Math.abs(cell.net) / maxAbs) * 32))
    return (
      <td
        key={key}
        style={{
          background: heat && color ? `color-mix(in srgb, ${color} ${typeof alpha === 'number' ? alpha : 12}%, transparent)` : undefined,
        }}
      >
        <div className="fw-600" style={{ color }}>{mask(fmtMoneySigned(cell.net))}</div>
        <div className="mc-label">{cell.count} 筆 · 勝率 {fmtPctAbs(cell.winRate, 0)}</div>
      </td>
    )
  }

  return (
    <Spin spinning={loading}>
      <div className="Analysis-body">
        <Card
          className="analysis-card Analysis-wide"
          title={<Title>交易統計</Title>}
          extra={!stats.tradeSampleSufficient && <Tag color="warning">少於 {stats.minTradesForConfidence} 筆，抽樣誤差大</Tag>}
        >
          <div className="analysis-kpi-grid">
            <Kpi label="已平倉筆數" value={stats.trades} />
            <Kpi label={`勝率（95% 區間 ${stats.winRateCi.low}–${stats.winRateCi.high}%）`} value={`${stats.winRate}%`} />
            <Kpi label="盈虧比" value={stats.rrRatio > 0 ? `${stats.rrRatio}x` : '—'} />
            <Kpi label="獲利因子" value={stats.profitFactor ?? '—'} />
            <Kpi label="期望值／筆" value={mask(fmtMoneySigned(stats.expectancy))} color={pnlColor(stats.expectancy)} />
            <Kpi label="平均獲利" value={mask(fmtMoney(stats.avgWin))} color={up} />
            <Kpi label="平均虧損" value={mask(fmtMoney(stats.avgLoss))} color={down} />
          </div>
        </Card>

        <Card
          className="analysis-card Analysis-wide"
          title={<Title>成本侵蝕</Title>}
          extra={
            <span className="text-hint">
              {cost.trades} 筆已平倉
              {cost.excluded + meta.excluded > 0 && `，${cost.excluded + meta.excluded} 筆缺損益或費用資料未列入`}
            </span>
          }
        >
          <div className="analysis-kpi-grid">
            <Kpi label="毛利" value={mask(fmtMoneySigned(cost.gross))} color={pnlColor(cost.gross)} />
            <Kpi label="手續費" value={mask(fmtMoney(cost.fee))} />
            <Kpi label="交易稅" value={mask(fmtMoney(cost.tax))} />
            <Kpi label="淨利" value={mask(fmtMoneySigned(cost.net))} color={pnlColor(cost.net)} />
            <Kpi label="成本佔毛利" value={fmtPctAbs(cost.erosion, 1)} />
          </div>
          <Column
            key={String(masked)}
            data={monthlyData}
            xField="month"
            yField="value"
            colorField="type"
            group
            scale={{ color: { domain: ['毛利', '淨利'], range: [token.colorTextQuaternary, theme.primary] } }}
            axis={{ x: { title: false }, y: { title: false, labelFormatter: (v) => mask(fmtMoney(v)) } }}
            tooltip={{ items: [{ channel: 'y', valueFormatter: (v) => mask(fmtMoneySigned(v)) }] }}
            height={260}
            autoFit
          />
        </Card>

        <Card
          className="analysis-card Analysis-wide"
          title={<Title>單筆損益分布</Title>}
          extra={
            <Space>
            <Segmented
              size="small"
              value={xMode}
              onChange={setXMode}
              options={[
                { label: '平倉日', value: 'closedDate' },
                { label: '持有天數', value: 'holdingDays' },
              ]}
            />
            <Segmented
              size="small"
              value={yMode}
              onChange={setYMode}
              options={[
                { label: '報酬率', value: 'returnRate' },
                { label: '淨損益', value: 'net' },
              ]}
            />
            </Space>
          }
        >
          <Scatter
            key={`${masked}-${xMode}-${yMode}`}
            data={scatterData}
            xField="x"
            yField="y"
            colorField="result"
            shapeField="point"
            scale={{
              color: { domain: ['獲利', '虧損', '打平'], range: [up, down, token.colorTextQuaternary] },
              ...(byDate && { x: { type: 'time' } }),
            }}
            style={{ fillOpacity: 0.7 }}
            axis={{ x: { title: byDate ? false : '持有天數' }, y: { title: false, labelFormatter: fmtY } }}
            tooltip={{
              title: (d) => `${d.symbol} · ${d.closedDate}`,
              items: [
                (d) => ({ name: '策略', value: d.strategy }),
                (d) => ({ name: '持有', value: d.holdingDays == null ? '—' : `${d.holdingDays} 天` }),
                (d) => ({ name: '報酬率', value: fmtPct(d.returnRate) }),
                (d) => ({ name: '淨損益', value: mask(fmtMoneySigned(d.net)) }),
              ],
            }}
            height={300}
            autoFit
          />
        </Card>

        <Card
          className="analysis-card Analysis-wide"
          title={<Title>策略績效</Title>}
          extra={
            meta.uncategorized.count > 0 && (
              <span className="text-hint">
                未分類 {meta.uncategorized.count} 筆（{fmtPctAbs(meta.uncategorized.share, 0)}）
              </span>
            )
          }
        >
          {meta.uncategorized.share >= 0.5 && (
            <Alert
              type="warning"
              showIcon
              style={{ marginBottom: 12 }}
              message={`有 ${fmtPctAbs(meta.uncategorized.share, 0)} 的已平倉交易沒有歸類到策略`}
              description="下表只代表有歸類的那部分，不能當作整體策略表現。到交易列表替交易補上策略後，這裡的數字才完整。"
            />
          )}
          <Table rowKey="strategy" size="small" pagination={false} columns={strategyColumns} dataSource={matrix.rows} scroll={{ y: 240 }} />
        </Card>

        <Card
          className="analysis-card Analysis-wide"
          title={<Title>策略 × 持有天數</Title>}
          extra={<span className="text-hint">格內為淨損益；筆數少的格子僅供參考</span>}
        >
          <div className="Analysis-matrix">
            <table>
              <thead>
                <tr>
                  <th>策略</th>
                  {matrix.columns.map((c) => <th key={c.key}>{c.label}</th>)}
                  <th>合計</th>
                </tr>
              </thead>
              <tbody>
                {matrix.rows.map((r) => (
                  <tr key={r.strategy}>
                    <th>{r.strategy}</th>
                    {matrix.columns.map((c) => renderCell(r.cells[c.key], c.key))}
                    {renderCell(r.total, 'total', false)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        <RiskUnitCard risk={risk} />
      </div>
    </Spin>
  )
}

export default TradeDiagnostics
