import React from 'react'
import { usePrivacy } from '@/contexts/PrivacyContext'
import '../styles/TradeCostCard.scss'

const n = (v) => Math.round(v).toLocaleString('en-US')
const price = (v) => v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/**
 * 交易試算：成交金額、手續費、證交稅、總成本、損益兩平價。
 * 數字由後端算（與存檔同一組費率），這裡只負責顯示。
 * 單筆風險、現金等風控數字由「下單前檢查」卡負責，這裡不重複。
 */
const TradeCostCard = ({ cost, ready, error }) => {
  const { mask } = usePrivacy()

  let body
  if (!ready) {
    body = <div className="tradecost-hint">輸入價格與股數後，這裡會顯示手續費、證交稅與成本</div>
  } else if (error && !cost) {
    body = <div className="tradecost-hint">費用試算暫時無法使用，不影響存檔</div>
  } else if (!cost) {
    body = <div className="tradecost-hint">計算中…</div>
  } else {
    const { rates } = cost
    const isBuy = cost.action === 'buy'
    const discountText = rates.discount < 1 ? ` × ${+(rates.discount * 10).toFixed(2)} 折` : ''
    const taxRate = cost.isDayTrade ? '0.15%（當沖）' : '0.3%'
    const total = Math.abs(cost.cashEffect)

    const rows = [
      { label: '成交金額', value: mask(n(cost.amount)) },
      {
        label: '手續費',
        note: `0.1425%${discountText}${rates.minFeeApplied ? `，最低 ${rates.minFee} 元` : ''}`,
        value: mask(n(cost.fee)),
      },
      {
        label: '證交稅',
        note: isBuy ? '買進不收' : taxRate,
        value: mask(n(cost.tax)),
      },
      {
        label: isBuy ? '買進總成本' : '預估入帳',
        note: isBuy ? '含手續費' : '已扣手續費與稅',
        value: mask(n(total)),
        strong: true,
      },
    ]

    if (cost.exitEstimate) {
      const { fee, tax } = cost.exitEstimate
      rows.push({
        label: '預估出場成本',
        note: cost.direction === 'short' ? '以同價回補，估計值' : '以同價賣出，估計值',
        value: mask(n(fee + tax)),
      })
    }
    if (cost.breakevenPrice != null) {
      rows.push({
        label: '損益兩平價',
        note: cost.direction === 'short' ? '回補價低於此價才賺' : '賣出價高於此價才賺',
        value: price(cost.breakevenPrice),
      })
    }

    body = (
      <>
        {cost.priceCheck && (
          <div className="tradecost-warn" role="alert">
            {cost.priceCheck.message}
          </div>
        )}
        <dl className="tradecost-list">
          {rows.map((r) => (
            <div key={r.label} className={`tradecost-row ${r.strong ? 'is-strong' : ''}`}>
              <dt>
                {r.label}
                {r.note && <span className="tradecost-note">{r.note}</span>}
              </dt>
              <dd>{r.value}</dd>
            </div>
          ))}
        </dl>
        <div className="tradecost-foot">
          依你的券商折扣設定計算{rates.discount < 1 ? `（${+(rates.discount * 10).toFixed(2)} 折）` : '（無折扣）'}，與存檔時記錄的費用一致
        </div>
      </>
    )
  }

  return (
    <div className="tradecost-card">
      <div className="tradecost-head">交易試算</div>
      {body}
    </div>
  )
}

export default TradeCostCard
