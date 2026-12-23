import { usePrivacy } from '@/contexts/PrivacyContext'
import React from 'react'
import { useNavigate } from 'react-router-dom'
import { Card, Tooltip, theme as antdTheme } from 'antd'
import { fmtMoney, fmtNum, fmtPct, fmtPctAbs } from './format'

const BUDGET_LABELS = {
  stop_risk: '總停損',
  sector: '族群集中',
  beta: 'Beta',
}

/** 使用率 → 顏色：100% 以上紅、80% 以上橘，其餘主色。紅綠在這裡不代表漲跌 */
const usageColor = (usage, token) => {
  if (usage == null) return token.colorBorder
  if (usage >= 1) return token.colorError
  if (usage >= 0.8) return token.colorWarning
  return token.colorPrimary
}

/** 一組風險預算：實際值、上限、進度條 */
const BudgetRow = ({ label, value, usage, foot, token, hint }) => {
  const color = usageColor(usage, token)
  return (
    <div className="budget-row">
      <div className="budget-row-head">
        <Tooltip title={hint || null}>
          <span className="text-hint" style={{ cursor: hint ? 'help' : 'default' }}>
            {label}
          </span>
        </Tooltip>
        <span className="budget-row-value fw-600">{value}</span>
      </div>
      <div className="budget-track">
        <div
          className="budget-fill"
          style={{
            width: usage == null ? 0 : `${Math.min(usage * 100, 100)}%`,
            background: color,
          }}
        />
      </div>
      <span className="text-hint budget-row-foot">{foot}</span>
    </div>
  )
}

/** 次要數字：一列六格 */
const Mini = ({ label, value, color, hint }) => (
  <Tooltip title={hint || null}>
    <div className="overview-stat">
      <span className="text-hint overview-stat-label">{label}</span>
      <span className="overview-stat-value fw-600" style={{ color }}>
        {value}
      </span>
    </div>
  </Tooltip>
)

/**
 * 風險總覽（TD-118）
 *
 * 主數字是「三組預算中最吃額度的一組」，並標明是哪一組——
 * 使用者只要看到一個數字，就知道風險預算還剩多少，再往下才知道是被哪一組卡住。
 * 門檻由 RiskBudgetService 提供，TD-116 完成前是系統預設值。
 */
const RiskOverviewCard = ({ overview }) => {
  const navigate = useNavigate()
  const { token } = antdTheme.useToken()
  const { mask } = usePrivacy()

  const risk = overview?.risk
  const hasPositions = (risk?.openPositions ?? 0) > 0

  const bindingLabel = risk?.bindingBudget ? BUDGET_LABELS[risk.bindingBudget] : null
  const heroColor = usageColor(risk?.budgetUsage, token)

  const heroSub = !hasPositions
    ? '目前沒有未平倉部位'
    : bindingLabel
      ? `受「${bindingLabel}」限制${risk.budgetUsage > 1 ? ' · 已超出預算' : ''}`
      : '資料不足，無法計算'

  const go = () => navigate('/analysis?tab=risk')

  return (
    <Card
      className="dashboard-section-card overview-card risk-overview-card"
      title={<span className="text-subtitle">風險總覽</span>}
      extra={
        <Tooltip title="門檻目前為系統預設值；TD-116 完成後可自訂">
          <span className="text-hint">預設門檻</span>
        </Tooltip>
      }
      styles={{ body: { padding: '14px 16px 16px' } }}
      role="button"
      tabIndex={0}
      onClick={go}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          go()
        }
      }}
    >
      <div className="risk-hero">
        <div className="risk-hero-main">
          <span className="text-hint overview-stat-label">風險預算使用率</span>
          <span className="risk-hero-value" style={{ color: heroColor }}>
            {risk?.budgetUsage != null ? fmtPctAbs(risk.budgetUsage, 0) : '—'}
          </span>
          <span className="text-hint">{heroSub}</span>
        </div>
        <span className="risk-hero-link text-hint">持倉風險 →</span>
      </div>

      <div className="budget-list">
        <BudgetRow
          token={token}
          label="總停損風險"
          value={hasPositions ? fmtPctAbs(risk?.stopRiskRatio, 2) : '—'}
          usage={risk?.stopRiskUsage}
          hint="Σ(成本 − 停損) × 股數 ÷ 總資產。沒有有效停損的部位不計入"
          foot={`上限 ${fmtPctAbs(risk?.stopRiskBudget, 0)} · 約 ${mask(fmtMoney(risk?.totalStopRisk))} 元`}
        />
        <BudgetRow
          token={token}
          label="族群集中（最大族群）"
          value={
            hasPositions && risk?.topSector
              ? `${risk.topSector} ${fmtPctAbs(risk.topSectorRatio, 1)}`
              : '—'
          }
          usage={risk?.topSectorUsage}
          hint="實際比重最高的族群 vs 單一族群上限。尚未分類持股時不計算"
          foot={`上限 ${fmtPctAbs(risk?.topSectorBudget, 0)}`}
        />
        <BudgetRow
          token={token}
          label="Beta"
          value={hasPositions ? fmtNum(risk?.portfolioBeta) : '—（無持倉）'}
          usage={risk?.betaUsage}
          hint={`持倉 beta 落在 ${fmtNum(risk?.betaLow)}–${fmtNum(risk?.betaHigh)} 之外視為超出預算，超界幅度直接加在使用率上`}
          foot={`合理區間 ${fmtNum(risk?.betaLow)}–${fmtNum(risk?.betaHigh)}`}
        />
      </div>

      <div className="overview-stat-grid overview-stat-grid--risk">
        <Mini label="淨曝險" value={fmtPctAbs(risk?.netExposure, 1)} hint="(多單市值 − 空單市值) ÷ 總資產" />
        <Mini label="毛曝險" value={fmtPctAbs(risk?.grossExposure, 1)} hint="(多單市值 + 空單市值) ÷ 總資產" />
        <Mini label="現金比重" value={fmtPctAbs(risk?.cashRatio, 1)} />
        <Mini label="Top1" value={fmtPctAbs(risk?.top1Weight, 1)} hint="最大單一持股佔總資產" />
        <Mini
          label="當前回撤"
          value={fmtPct(risk?.currentDrawdown, 1)}
          hint="最新 TWR 淨值相對歷史高點，已排除出入金，與績效分析的最大回撤同基準"
        />
        <Mini
          label="未設停損"
          value={`${risk?.noStopCount ?? '—'} 檔`}
          color={risk?.noStopCount > 0 ? token.colorWarning : undefined}
          hint="持倉但沒有有效停損，等於最大虧損沒有上限"
        />
      </div>
    </Card>
  )
}

export default RiskOverviewCard
