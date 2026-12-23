import React from 'react'
import { Button, Spin, Tag } from 'antd'
import { usePrivacy } from '@/contexts/PrivacyContext'
import '../styles/PreTradeCheckCard.scss'

const STATUS_META = {
  pass: { label: '通過', color: 'success' },
  warn: { label: '警告', color: 'warning' },
  violation: { label: '違規', color: 'error' },
  na: { label: '無法計算', color: 'default' },
  skipped: { label: '略過', color: 'default' },
}

const OVERALL_LABEL = {
  pass: '全部通過',
  warn: '有警告',
  violation: '有違規',
  na: '無法計算',
}

/** 訊息裡的千分位金額（≥1,000）遮罩；百分比與小額價格不動 */
const maskAmounts = (text, masked) =>
  masked ? String(text).replace(/\d{1,3}(?:,\d{3})+/g, '••••') : text

const PreTradeCheckCard = ({ result, loading, error, ready, onApplyShares }) => {
  const { masked } = usePrivacy()

  let body
  if (!ready) {
    body = <div className="pretrade-hint">輸入股號、價格與股數後，這裡會顯示下單前檢查</div>
  } else if (error && !result) {
    body = <div className="pretrade-hint">檢查暫時無法使用，不影響存檔</div>
  } else if (!result) {
    body = <div className="pretrade-hint"><Spin size="small" /> 計算中…</div>
  } else {
    const suggested = result.suggestedShares
    const visible = result.checks.filter((c) => c.status !== 'skipped' || c.id === 'cash')
    // 通過的項目收成一行，只把需要注意的（警告、違規、無法計算）展開，卡片才不會太高
    const passed = visible.filter((c) => c.status === 'pass')
    const shownChecks = visible.filter((c) => c.status !== 'pass')
    body = (
      <>
        <ul className="pretrade-list">
          {shownChecks.map((c) => (
            <li key={c.id} className={`pretrade-item is-${c.status}`}>
              <Tag className="pretrade-tag" color={STATUS_META[c.status]?.color}>
                {STATUS_META[c.status]?.label}
              </Tag>
              <span className="pretrade-label">{c.label}</span>
              <span className="pretrade-msg">{maskAmounts(c.message, masked)}</span>
            </li>
          ))}
          {passed.length > 0 && (
            <li className="pretrade-item is-pass">
              <Tag className="pretrade-tag" color="success">通過</Tag>
              <span className="pretrade-msg pretrade-passed">
                {passed.map((c) => c.label).join('、')}
              </span>
            </li>
          )}
        </ul>

        {suggested && (
          <div className="pretrade-suggest">
            {suggested.alreadyWithin ? (
              <span>目前股數在「{suggested.bindingLabel}」上限內，最多可到 {suggested.shares.toLocaleString()} 股</span>
            ) : suggested.shares === 0 ? (
              <span>目前沒有可下單的股數（卡在「{suggested.bindingLabel}」）</span>
            ) : (
              <>
                <span>
                  建議股數 <b>{suggested.shares.toLocaleString()}</b> 股
                  （卡在「{suggested.bindingLabel}」）
                </span>
                {onApplyShares && suggested.shares > 0 && (
                  <Button size="small" type="link" onClick={() => onApplyShares(suggested.shares)}>
                    套用
                  </Button>
                )}
              </>
            )}
          </div>
        )}

        <div className="pretrade-foot">
          其他持股以 {result.priceBasis?.asOf || '最近'} 收盤價估值，盤中與試算價會有落差；僅供提醒，不會阻擋送出
        </div>
      </>
    )
  }

  const overall = result?.overall
  return (
    <div className={`pretrade-card ${overall ? `is-${overall}` : ''}`}>
      <div className="pretrade-head">
        <span className="pretrade-title">下單前檢查</span>
        {loading && result && <Spin size="small" />}
        {overall && (
          <Tag color={STATUS_META[overall]?.color}>{OVERALL_LABEL[overall] || overall}</Tag>
        )}
      </div>
      {body}
    </div>
  )
}

export default PreTradeCheckCard
