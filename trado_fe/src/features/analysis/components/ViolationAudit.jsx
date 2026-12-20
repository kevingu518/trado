import React from 'react'
import { Card, Spin, Table, Tag } from 'antd'
import { usePrivacy } from '@/contexts/PrivacyContext'
import { fmtMoneySigned } from '@/features/dashboard/components/format'
import { useViolationAudit } from '../hooks/useDiagnostics'

const Title = ({ children }) => <span className="text-subtitle">{children}</span>

const Kpi = ({ label, value, hint }) => (
  <div className="analysis-kpi-item">
    <span className="mc-label">{label}</span>
    <span className="analysis-kpi-value fw-600">{value}</span>
    {hint && <span className="text-hint">{hint}</span>}
  </div>
)

const pctText = (v, digits = 0) => (v == null ? '—' : `${(v * 100).toFixed(digits)}%`)

/**
 * 違規進場稽核（TD-123）
 * 「明知違規仍進場」的筆數，以及它和正常進場的績效差距。
 * 舊資料、匯入、補登沒有稽核紀錄，單獨列出，不算違規也不算正常。
 */
const ViolationAudit = ({ range }) => {
  const { data, loading } = useViolationAudit(range)
  const { mask } = usePrivacy()

  const root = getComputedStyle(document.documentElement)
  const up = root.getPropertyValue('--color-up').trim()
  const down = root.getPropertyValue('--color-down').trim()
  const pnlColor = (v) => (v > 0 ? up : v < 0 ? down : undefined)

  if (!data || data.checked === 0) {
    return (
      <Spin spinning={loading}>
        <Card className="analysis-card" title={<Title>違規進場稽核</Title>}>
          {loading ? null : (
            <div className="discipline-col">
              <div className="analysis-kpi-grid">
                <Kpi label="違規進場" value="—" />
                <Kpi label="違規占比" value="—" />
                <Kpi label="未檢查" value={`${data?.unchecked ?? 0} 筆`} hint="舊資料、匯入、補登" />
              </div>
              <div className="text-hint">
                從現在起，每次在「新增交易」或「加碼」存檔，系統會用當下的帳戶重算一次下單前檢查並記錄結果。
                累積幾筆後，這裡會列出違規進場的筆數、占比，以及和正常進場的勝率、期望值對比。
                既有交易不回填。
              </div>
            </div>
          )}
        </Card>
      </Spin>
    )
  }

  const rows = [
    { key: 'violation', label: '違規進場', ...data.violation },
    { key: 'normal', label: '正常進場', ...data.normal },
  ]

  const columns = [
    { title: '分組', dataIndex: 'label', render: (v, r) => <span className={r.key === 'violation' ? 'fw-600' : undefined} style={r.key === 'violation' ? { color: down } : undefined}>{v}</span> },
    { title: '筆數', dataIndex: 'count', align: 'right' },
    { title: '已平倉', dataIndex: 'closed', align: 'right' },
    { title: '勝率', key: 'winRate', align: 'right', render: (_, r) => (r.winRate == null ? '—' : `${r.winRate}%`) },
    { title: '期望值', key: 'expectancy', align: 'right', render: (_, r) => (r.expectancy == null ? '—' : <span style={{ color: pnlColor(r.expectancy) }}>{mask(fmtMoneySigned(r.expectancy))}</span>) },
    { title: '平均損益', key: 'avgPnl', align: 'right', render: (_, r) => (r.avgPnl == null ? '—' : <span style={{ color: pnlColor(r.avgPnl) }}>{mask(fmtMoneySigned(r.avgPnl))}</span>) },
    { title: '累計損益', key: 'net', align: 'right', render: (_, r) => <span className="fw-600" style={{ color: pnlColor(r.net) }}>{mask(fmtMoneySigned(r.net))}</span> },
    { title: '', key: 'sample', width: 110, render: (_, r) => (r.sampleLow ? <Tag bordered={false}>樣本不足</Tag> : null) },
  ]

  const anyLow = rows.some((r) => r.sampleLow)

  return (
    <Spin spinning={loading}>
      <Card className="analysis-card" title={<Title>違規進場稽核</Title>}>
        <div className="analysis-kpi-grid">
          <Kpi label="違規進場" value={`${data.violationCount} 筆`} hint={`共 ${data.checked} 筆有檢查紀錄`} />
          <Kpi label="違規占比" value={pctText(data.violationShare)} />
          {data.unchecked > 0 && <Kpi label="未檢查" value={`${data.unchecked} 筆`} hint="舊資料、匯入、補登" />}
        </div>

        <Table size="small" pagination={false} rowKey="key" columns={columns} dataSource={rows} style={{ marginTop: 12 }} />
        {anyLow && (
          <div className="text-hint" style={{ marginTop: 6 }}>
            標「樣本不足」的組別已平倉少於 {data.minSample} 筆，僅供參考。
          </div>
        )}

        {data.items.length > 0 && (
          <div className="discipline-item" style={{ marginTop: 16 }}>
            <span className="mc-label text-hint">違規項目（同一筆交易同一項目只算一次）</span>
            <div className="error-list">
              {data.items.map((i) => (
                <div key={i.id} className="error-row">
                  <span className="error-label text-hint">{i.label}</span>
                  <span className="error-count fw-600" style={{ color: down }}>{i.count}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </Card>
    </Spin>
  )
}

export default ViolationAudit
