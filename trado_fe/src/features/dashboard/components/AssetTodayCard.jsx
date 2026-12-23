import { usePrivacy } from '@/contexts/PrivacyContext'
import React from 'react'
import { useNavigate } from 'react-router-dom'
import { Card, Tooltip } from 'antd'
import { WarningOutlined } from '@ant-design/icons'
import {
  BENCHMARK_LABELS,
  fmtDate,
  fmtMoney,
  fmtMoneySigned,
  fmtPct,
  fmtPctAbs,
} from './format'

/**
 * 單一統計格：標籤／數值／補充說明。
 * onClick 給「點一下帶到交易紀錄」的格子用（持倉、今日交易）。
 */
const Stat = ({ label, value, sub, color, hint, onClick, small }) => {
  const body = (
    <div
      className={`overview-stat${onClick ? ' overview-stat--clickable' : ''}`}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      onClick={onClick}
      onKeyDown={
        onClick
          ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                onClick()
              }
            }
          : undefined
      }
    >
      <span className="text-hint overview-stat-label">{label}</span>
      <span
        className={`overview-stat-value fw-600${small ? ' overview-stat-value--sm' : ''}`}
        style={{ color }}
      >
        {value}
      </span>
      {sub && <span className="text-hint overview-stat-sub">{sub}</span>}
    </div>
  )
  return hint ? <Tooltip title={hint}>{body}</Tooltip> : body
}

/** 今日區在算不出來時的說明：休市 / 待收盤 / 新帳號資料不足 */
const todayPlaceholder = (overview) => {
  const { marketStatus, today } = overview || {}
  // 有前一天但資料不足（新帳號），優先講「資料累積中」
  if (marketStatus === 'weekend') return { title: '休市', sub: today?.date ? `最近交易日 ${fmtDate(today.date)}` : '尚無收盤紀錄' }
  if (marketStatus === 'awaiting_close') return { title: '今日待收盤', sub: today?.date ? `最近交易日 ${fmtDate(today.date)}` : '尚無收盤紀錄' }
  return { title: '資料累積中', sub: '需要至少兩個交易日的資產紀錄' }
}

/**
 * 資產總覽＋今日績效（TD-118）
 *
 * 左邊回答「我有多少錢」，右邊回答「今天賺賠多少」。今日損益的金額與 %
 * 都放在主數字列，其餘拆解（已實現／未實現與費用／交易／基準／超額）在下面一排。
 */
const AssetTodayCard = ({ overview }) => {
  const navigate = useNavigate()
  const { mask } = usePrivacy()

  const root = getComputedStyle(document.documentElement)
  const CLR_UP = root.getPropertyValue('--color-up').trim()
  const CLR_DOWN = root.getPropertyValue('--color-down').trim()
  const pnlColor = (v) => (v > 0 ? CLR_UP : v < 0 ? CLR_DOWN : undefined)

  const account = overview?.account
  const today = overview?.today
  const asOf = overview?.asOf
  const missing = account?.missingPriceSymbols || []
  const cashRatio =
    account && account.totalAssets > 0 ? account.cash / account.totalAssets : null

  // overview 或 today 還是 null（首次載入、或新帳號沒有今日資料）時也要有東西可顯示
  const placeholder = !today?.available ? todayPlaceholder(overview) : null
  const benchmarkLabel = BENCHMARK_LABELS[today?.benchmark] || '基準'

  return (
    <Card
      className="dashboard-section-card overview-card"
      title={<span className="text-subtitle">資產與今日績效</span>}
      extra={
        <span className="overview-card-meta">
          {missing.length > 0 && (
            <Tooltip
              title={`${missing.join('、')} 沒有最新收盤價，以最後成交價估值，總資產與今日損益可能失準`}
            >
              <span className="overview-warn">
                <WarningOutlined /> {missing.length} 檔缺價，估值可能失準
              </span>
            </Tooltip>
          )}
          {asOf && <span className="text-hint">{fmtDate(asOf)} 收盤</span>}
        </span>
      }
      styles={{ body: { padding: '14px 16px 16px' } }}
    >
      <div className="asset-hero">
        <div
          className="asset-hero-block asset-hero-asset"
          role="button"
          tabIndex={0}
          onClick={() => navigate('/trades')}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              navigate('/trades')
            }
          }}
        >
          <span className="text-hint overview-stat-label">總資產</span>
          <span className="asset-hero-value">
            {mask(fmtMoney(account?.totalAssets))}
            <span className="mc-unit text-hint">元</span>
          </span>
          <span className="text-hint">現金＋持倉市值 · 點擊看持倉</span>
        </div>

        <div className="asset-hero-block asset-hero-today">
          {today?.available ? (
            <>
              <span className="text-hint overview-stat-label">
                今日損益 · {fmtDate(today.date)}
              </span>
              <span className="asset-hero-value" style={{ color: pnlColor(today.pnl) }}>
                {mask(fmtMoneySigned(today.pnl))}
                <span className="mc-unit text-hint">元</span>
              </span>
              <span className="asset-hero-sub fw-600" style={{ color: pnlColor(today.returnPct) }}>
                {fmtPct(today.returnPct)}
              </span>
            </>
          ) : (
            <>
              <span className="text-hint overview-stat-label">今日損益</span>
              <span className="asset-hero-value asset-hero-status">{placeholder.title}</span>
              <span className="text-hint">{placeholder.sub}</span>
            </>
          )}
        </div>
      </div>

      <div className="overview-stat-grid">
        <Stat
          label="現金"
          value={mask(fmtMoney(account?.cash))}
          sub={cashRatio != null ? `比重 ${fmtPctAbs(cashRatio, 1)}` : null}
        />
        <Stat
          label="持倉市值"
          value={mask(fmtMoney(account?.positionValue))}
          hint="多單市值 − 空單市值（空單以負值計入總資產）"
        />
        <Stat
          label="未實現損益"
          value={mask(fmtMoneySigned(account?.unrealizedPnL))}
          sub={account?.unrealizedPct != null ? `成本 ${fmtPct(account.unrealizedPct, 1)}` : null}
          color={pnlColor(account?.unrealizedPnL)}
          hint="持倉市值 − 持倉成本。空單與多單的成本會互相抵銷，% 以此時的總成本絕對值計算"
        />
        <Stat
          label="多／空市值"
          value={`多 ${mask(fmtMoney(account?.longValue))}`}
          sub={`空 ${mask(fmtMoney(account?.shortValue))}`}
          small
          hint={`多單市值 ${mask(fmtMoney(account?.longValue))} 元 · 空單市值 ${mask(fmtMoney(account?.shortValue))} 元`}
        />
        <Stat
          label="持倉檔數"
          value={`${account?.openPositions ?? '—'}`}
          sub="點擊看持倉"
          onClick={() => navigate('/trades')}
        />
      </div>

      {today?.available && (
        <div className="overview-stat-grid overview-stat-grid--today">
          <Stat
            label="已實現損益"
            value={mask(fmtMoneySigned(today.realizedPnl))}
            sub={`${today.trades} 筆平倉`}
            color={pnlColor(today.realizedPnl)}
            hint="今天以 Asia/Taipei 歸日、已平倉交易的淨損益加總"
          />
          <Stat
            label="未實現與費用變動"
            value={mask(fmtMoneySigned(today.unrealizedAndCost))}
            color={pnlColor(today.unrealizedAndCost)}
            hint="今日損益 − 今日已實現。新開倉的手續費、未平倉部位的評價變動都在這裡；有出入金時已排除，所以不會被誤算成績效"
          />
          <Stat
            label="今日交易"
            value={`${today.trades} 筆`}
            sub={`勝 ${today.wins} · 負 ${today.losses}`}
            onClick={() => navigate(`/trades?date=${today.date}`)}
          />
          <Stat
            label={`${benchmarkLabel}今日`}
            value={fmtPct(today.benchmarkReturn)}
            color={pnlColor(today.benchmarkReturn)}
            hint={`${benchmarkLabel}今日收盤對前一交易日的漲跌幅`}
          />
          <Stat
            label="超額"
            value={fmtPct(today.excess)}
            color={pnlColor(today.excess)}
            hint="今日報酬 − 基準今日報酬。正數代表今天贏過大盤"
          />
        </div>
      )}
    </Card>
  )
}

export default AssetTodayCard
