import React, { useEffect, useState } from 'react'
import { Button, InputNumber, Modal, Space, Tag, message } from 'antd'
import { getRiskRulesApi, updateRiskRulesApi } from '@api/api_risk'

// 比例欄位用 % 輸入（20 = 20%），送出時轉回 0.2；beta 直接用數值
const FIELDS = [
  { key: 'singlePositionMax', label: '單一持股上限', hint: '單一持股市值 ÷ 總資產', pct: true },
  { key: 'singleSectorMax', label: '單一族群上限', hint: '單一族群市值 ÷ 總資產', pct: true },
  { key: 'cashMin', label: '現金下限', hint: '現金 ÷ 總資產，低於此值警示', pct: true },
  { key: 'betaLow', label: 'Beta 下限', hint: '持倉 beta 低於此值，多頭會落後大盤', pct: false },
  { key: 'betaHigh', label: 'Beta 上限', hint: '持倉 beta 高於此值，波動被放大', pct: false },
  { key: 'stopRiskMax', label: '總停損風險上限', hint: 'Σ(成本 − 停損) × 股數 ÷ 總資產', pct: true },
  { key: 'nearStopPct', label: '接近停損', hint: '收盤價距停損此比例內視為「接近」', pct: true },
]

const toDisplay = (f, v) => (v == null ? null : f.pct ? Number((v * 100).toFixed(2)) : v)
const toStored = (f, v) => (v == null ? null : f.pct ? v / 100 : v)

/**
 * 風險門檻設定。每一項旁邊標示「自訂」或「預設」，
 * 「恢復預設」只把該項設回 null，不影響其他項目。
 */
const RiskRulesModal = ({ open, onClose, onSaved }) => {
  const [rules, setRules] = useState(null)
  const [draft, setDraft] = useState({})
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    let alive = true
    getRiskRulesApi().then((r) => {
      if (!alive) return
      setRules(r)
      setDraft(Object.fromEntries(FIELDS.map((f) => [f.key, toDisplay(f, r.values[f.key])])))
    })
    return () => {
      alive = false
    }
  }, [open])

  const resetOne = (f) => setDraft((d) => ({ ...d, [f.key]: toDisplay(f, rules.defaults[f.key]) }))

  const handleSave = async () => {
    // 跟預設值相同的項目一律存成 null，之後預設值調整時才會跟著走
    const payload = {}
    for (const f of FIELDS) {
      const v = toStored(f, draft[f.key])
      const isDefault = v == null || Math.abs(v - rules.defaults[f.key]) < 1e-9
      payload[f.key] = isDefault ? null : v
    }
    setSaving(true)
    try {
      await updateRiskRulesApi(payload)
      message.success('已更新風險門檻')
      onSaved?.()
      onClose()
    } catch {
      // 錯誤訊息由 request 攔截器顯示
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      title="風險門檻設定"
      open={open}
      onCancel={onClose}
      onOk={handleSave}
      okText="儲存"
      cancelText="取消"
      confirmLoading={saving}
      okButtonProps={{ disabled: !rules }}
      width={520}
      destroyOnClose
    >
      {rules && (
        <div className="risk-rules">
          {FIELDS.map((f) => {
            const stored = toStored(f, draft[f.key])
            const custom = stored != null && Math.abs(stored - rules.defaults[f.key]) > 1e-9
            return (
              <div className="risk-rules-row" key={f.key}>
                <div className="risk-rules-label">
                  <span className="fw-600">{f.label}</span>
                  <span className="text-hint">{f.hint}</span>
                </div>
                <Space size={8}>
                  <InputNumber
                    value={draft[f.key]}
                    onChange={(v) => setDraft((d) => ({ ...d, [f.key]: v }))}
                    min={f.pct ? 0.1 : 0.1}
                    max={f.pct ? 100 : 5}
                    step={f.pct ? 1 : 0.1}
                    addonAfter={f.pct ? '%' : null}
                    style={{ width: f.pct ? 110 : 90 }}
                  />
                  <Tag color={custom ? 'blue' : 'default'} style={{ margin: 0, width: 44, textAlign: 'center' }}>
                    {custom ? '自訂' : '預設'}
                  </Tag>
                  <Button size="small" type="link" disabled={!custom} onClick={() => resetOne(f)}>
                    恢復預設
                  </Button>
                </Space>
              </div>
            )
          })}
        </div>
      )}
    </Modal>
  )
}

export default RiskRulesModal
