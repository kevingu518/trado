import React from 'react'
import { useNavigate } from 'react-router-dom'
import { Button, Card, Tag, Tooltip, theme as antdTheme } from 'antd'
import { Column } from '@ant-design/plots'
import MetricCell from './MetricCell'

const SectionTitle = ({ label }) => <span className="text-subtitle">{label}</span>

/** 風險單位（R）。rTrades = 0 代表沒有交易填停損，顯示原因而不是 0R */
const RiskUnitCard = ({ risk }) => {
  const navigate = useNavigate()
  const { token } = antdTheme.useToken()
  const root = getComputedStyle(document.documentElement)
  const CLR_UP = root.getPropertyValue('--color-up').trim()
  const CLR_DOWN = root.getPropertyValue('--color-down').trim()
  const CLR_NONE = token.colorTextQuaternary
  const pnlColor = (v) => (v > 0 ? CLR_UP : v < 0 ? CLR_DOWN : CLR_NONE)

  return (
              <Card
                className="analysis-card Analysis-wide"
                title={
                  <div className="card-title-row">
                    <SectionTitle label="風險單位（R）" />
                    {risk && risk.rTrades > 0 && (
                      <Tooltip
                        title={`R = 每單位盈虧 ÷ 初始風險（進場價到停損價）。本期間 ${risk.rTrades} / ${risk.tradesTotal} 筆已平倉交易算得出 R`}
                      >
                        <Tag bordered={false} style={{ marginRight: 0, fontSize: 11 }}>
                          {risk.rTrades} / {risk.tradesTotal} 筆可計算
                        </Tag>
                      </Tooltip>
                    )}
                  </div>
                }
                styles={{ body: { padding: '16px' } }}
              >
                {!risk || risk.rTrades === 0 ? (
                  <div className="risk-empty">
                    <div className="text-body">
                      本期間 {risk?.tradesTotal || 0} 筆已平倉交易，只有 {risk?.tradesWithStop || 0} 筆設定了停損
                      （設定率{' '}
                      {risk?.tradesTotal ? ((risk.tradesWithStop / risk.tradesTotal) * 100).toFixed(0) : 0}%），算不出 R。
                    </div>
                    <div className="text-hint">
                      停損設定率本身就是紀律指標：沒有停損的交易，虧損沒有上限。填了停損價，才會多出 R 值、R 分布與停損遵守率。
                    </div>
                    <Button size="small" onClick={() => navigate('/trades')}>
                      前往交易頁補上停損價
                    </Button>
                  </div>
                ) : (
                  <>
                    <div className="perf-kpi-row">
                      <MetricCell
                        label="平均 R"
                        hint="每筆交易平均賺賠幾個 R。1R = 進場價到停損價的距離"
                        value={<>{risk.avgR > 0 ? '+' : ''}{risk.avgR.toFixed(2)}<span className="mc-unit text-hint">R</span></>}
                        color={pnlColor(risk.avgR)}
                      />
                      <MetricCell
                        label="中位數 R"
                        hint={`${risk.rTrades} 筆的中位數。平均數容易被一兩筆大獲利拉高，中位數看的是「典型的一筆」`}
                        value={<>{risk.medianR > 0 ? '+' : ''}{risk.medianR.toFixed(2)}<span className="mc-unit text-hint">R</span></>}
                        color={pnlColor(risk.medianR)}
                      />
                      <MetricCell
                        label="停損遵守率"
                        hint={`R ≥ −1 的比例：${risk.rTrades - (risk.stopBreaches || 0)} / ${risk.rTrades} 筆。低於 −1 代表實際虧損超過原本設定的風險（停損沒執行或跳空）`}
                        value={`${risk.stopAdherence.toFixed(1)}%`}
                        color={risk.stopAdherence >= 80 ? CLR_UP : CLR_DOWN}
                      />
                      <MetricCell
                        label="停損設定率"
                        hint={`${risk.tradesWithStop} / ${risk.tradesTotal} 筆已平倉交易有填停損價。沒有停損的交易算不出 R，也不知道最大虧損會到哪裡`}
                        value={`${risk.tradesTotal ? ((risk.tradesWithStop / risk.tradesTotal) * 100).toFixed(1) : 0}%`}
                        color={risk.tradesWithStop / (risk.tradesTotal || 1) >= 0.8 ? CLR_UP : CLR_DOWN}
                      />
                      <MetricCell
                        label="最好／最差"
                        hint="本期間單筆交易的最大獲利與最大虧損，以 R 表示"
                        value={
                          <>
                            <span style={{ color: CLR_UP }}>+{risk.bestR.toFixed(1)}</span>
                            <span className="text-hint"> / </span>
                            <span style={{ color: CLR_DOWN }}>{risk.worstR.toFixed(1)}</span>
                            <span className="mc-unit text-hint">R</span>
                          </>
                        }
                        color={CLR_NONE}
                      />
                    </div>
                    <div className="risk-dist">
                      <div className="mc-label text-hint">R 分布：每筆交易落在哪個風險區間</div>
                      <Column
                        data={risk.distribution}
                        xField="label"
                        yField="count"
                        scale={{ y: { nice: true }, x: { padding: 0.4 } }}
                        style={(d) => ({
                          fill: d.key === '0-1' || d.key === '1-2' || d.key === '2-3' || d.key === 'gte3'
                            ? CLR_UP
                            : CLR_DOWN,
                          fillOpacity: 0.85,
                          radiusTopLeft: 2,
                          radiusTopRight: 2,
                        })}
                        axis={{
                          x: { title: false },
                          y: { title: false, tickCount: 4 },
                        }}
                        tooltip={{
                          items: [
                            { field: 'count', name: '交易筆數', valueFormatter: (v) => `${v} 筆` },
                          ],
                        }}
                        height={150}
                        autoFit={true}
                      />
                    </div>
                  </>
                )}
              </Card>
  )
}

export default RiskUnitCard
