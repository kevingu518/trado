// src/features/trades/components/AddPositionModal.jsx
import React, { useEffect } from 'react'
import { Modal, Form, Input, DatePicker, InputNumber, Button, Space, message, Segmented, Switch } from 'antd'
import dayjs from 'dayjs'
import { PlusOutlined } from '@ant-design/icons'
import PreTradeCheckCard from './PreTradeCheckCard'
import TradeCostCard from './TradeCostCard'
import { useTradeCost } from '../hooks/useTradeCost'
import '../styles/TradeCostCard.scss'
import '../styles/ModalSplit.scss'
import confirmPreTradeViolations from './confirmPreTradeViolations'
import { usePreTradeCheck } from '../hooks/usePreTradeCheck'
import '../styles/AddPositionModal.scss'

const AddPositionModal = ({ 
  visible, 
  onClose, 
  onSave, 
  selectedRecord 
}) => {
  const [form] = Form.useForm()
  const actionValue = Form.useWatch('action', form)
  const dateValue = Form.useWatch('date', form)
  const sharesValue = Form.useWatch('shares', form)
  const priceValue = Form.useWatch('price', form)
  const stopLossValue = Form.useWatch('stopLoss', form)
  const withDeposit = Form.useWatch('withDeposit', form)

  // 只有「加碼」（多單買進／空單賣出）才檢查；減碼與平倉不增加風險
  const direction = selectedRecord?.direction === 'short' ? 'short' : 'long'
  const isAdding = direction === 'short' ? actionValue === 'sell' : actionValue === 'buy'
  const buildCheckParams = (action, shares, price, stopLoss) => ({
    symbol: selectedRecord?.symbol || '',
    direction,
    shares,
    price,
    stopLoss,
    strategyId: selectedRecord?.strategyId || null,
    _adding: direction === 'short' ? action === 'sell' : action === 'buy',
  })
  const preTrade = usePreTradeCheck(
    buildCheckParams(actionValue, sharesValue, priceValue, stopLossValue),
    visible && isAdding && !!selectedRecord?.symbol,
  )

  // 費用試算：加碼、減碼、平倉都顯示（賣出才有證交稅，同日有買進則依當沖稅率）
  const tradeCost = useTradeCost(
    {
      action: actionValue,
      shares: sharesValue,
      price: priceValue,
      direction,
      tradeId: selectedRecord?.id || selectedRecord?.key || null,
      symbol: selectedRecord?.symbol || null,
      date: dateValue ? dateValue.format('YYYY-MM-DD') : null,
    },
    visible && !!selectedRecord,
  )

  // 只有買進會花現金，賣出只會增加現金，所以只有買進才提供「同步補入金」
  const canDeposit = actionValue === 'buy'

  useEffect(() => {
    if (visible) {
      form.resetFields()
      form.setFieldsValue({
        date: dayjs(),
        action: selectedRecord?.direction === 'short' ? 'sell' : 'buy',
        withDeposit: false,
      })
    }
  }, [visible, form, selectedRecord])

  // 開啟「同步補入金」時，預設金額帶入買進成本（股數 × 價格），之後使用者可自行調整
  useEffect(() => {
    if (withDeposit && sharesValue && priceValue) {
      const current = form.getFieldValue('depositAmount')
      if (current == null || current === '') {
        form.setFieldsValue({ depositAmount: Math.round(sharesValue * priceValue) })
      }
    }
  }, [withDeposit, sharesValue, priceValue, form])

  // 處理保存
  const handleSave = async () => {
    try {
      const values = await form.validateFields()
      const positionData = {
        action: values.action,
        shares: values.shares,
        price: values.price,
        date: values.date, // 保持 dayjs 物件，DTO 會處理轉換
        stopLoss: values.stopLoss || null, // 停損價可能為空
        note: values.note || null, // 備註可能為空
        deposit: canDeposit && values.withDeposit && values.depositAmount > 0
          ? {
              amount: values.depositAmount,
              date: values.date ? values.date.format('YYYY-MM-DD') : null,
              method: null,
              notes: '補單同步入金',
            }
          : null,
      }

      // 加碼才做下單前檢查；有違規時請使用者確認（檢查失敗不阻擋）
      if (selectedRecord?.symbol) {
        const params = buildCheckParams(values.action, values.shares, values.price, values.stopLoss)
        if (params._adding) {
          const fresh = await preTrade.checkNow(params)
          if (fresh?.overall === 'violation') {
            const proceed = await confirmPreTradeViolations(fresh)
            if (!proceed) return
          }
        }
      }

      // 確保 selectedRecord 存在且有 id
      if (!selectedRecord) {
        message.error('交易記錄不存在，請重新選擇')
        return
      }

      const tradeId = selectedRecord.id || selectedRecord.key
      if (!tradeId) {
        message.error('交易 ID 不存在')
        return
      }

      await onSave(tradeId, positionData)
      form.resetFields()
      onClose()
    } catch (error) {
      console.error('保存失敗:', error)
      // 錯誤訊息由父組件處理
    }
  }

  // 處理取消
  const handleCancel = () => {
    form.resetFields()
    onClose()
  }

  return (
    <Modal
      title="新增倉位變動"
      open={visible}
      onCancel={handleCancel}
      className='AddPositionModal'
      width={880}
      centered
      styles={{ body: { maxHeight: 'calc(100vh - 200px)', overflowY: 'auto', paddingRight: 4 } }}
      footer={[
        <Button key="cancel" onClick={handleCancel} size="large" style={{ borderRadius: '4px' }}>
          取消
        </Button>,
        <Button 
          key="save" 
          type="primary" 
          icon={<PlusOutlined />} 
          onClick={handleSave}
          size="large"
          style={{ borderRadius: '4px' }}
        >
          新增
        </Button>
      ]}
    >
      <Form
        form={form}
        layout="vertical"
      >
        <div className="modal-split is-split">
        <div className="modal-split-main">
        <div style={{ marginBottom: 16, padding: 12, background: '#f5f5f5', borderRadius: '4px' }}>
          <div style={{ fontSize: '14px', fontWeight: 'bold', marginBottom: 4 }}>
            交易標的：{selectedRecord?.symbol} ({selectedRecord?.direction === 'long' ? '多' : '空'})
          </div>
          <div style={{ fontSize: '12px', color: '#666' }}>
            開倉日：{selectedRecord?.createdAt} | 狀態：{selectedRecord?.status === 'open' ? '持倉中' : '已完成'}
          </div>
        </div>

        <div className='useBetween gap-md'>
          <Form.Item
            label="日期"
            name="date"
            className='flex-1'
            rules={[{ required: true, message: '請選擇日期' }]}
          >
            <DatePicker 
              placeholder="選擇日期" 
              style={{ width: '100%', borderRadius: '4px' }}
              format="YYYY-MM-DD"
            />
          </Form.Item>

          <Form.Item
            label="動作"
            name="action"
            className='flex-1'
            rules={[{ required: true, message: '請選擇動作' }]}
          >
            <Segmented
              options={[
                { label: '買入', value: 'buy' },
                { label: '賣出', value: 'sell' }
              ]}
              block
              style={{ borderRadius: '4px' }}
            />
          </Form.Item>
        </div>

        <div className='useBetween gap-md'>
          <Form.Item
            label="價格"
            name="price"
            className='flex-1'
            rules={[
              { required: true, message: '請輸入價格' },
              { type: 'number', min: 0, message: '價格必須大於0' }
            ]}
          >
            <InputNumber 
              placeholder="請輸入價格" 
              style={{ width: '100%', borderRadius: '4px' }}
              min={0}
              precision={2}
              addonBefore="$"
            />
          </Form.Item>

          <Form.Item
            label="數量"
            name="shares"
            className='flex-1'
            rules={[
              { required: true, message: '請輸入數量' },
              { type: 'number', min: 1, message: '數量必須大於0' }
            ]}
          >
            <InputNumber 
              placeholder="請輸入數量" 
              style={{ width: '100%', borderRadius: '4px' }}
              min={1}
              precision={0}
            />
          </Form.Item>
        </div>

        <div className='useBetween gap-md'>
          <Form.Item
            label="停損價"
            name="stopLoss"
            className='flex-1'
            rules={[
              { type: 'number', min: 0, message: '停損價必須大於0' }
            ]}
          >
            <InputNumber 
              placeholder="請輸入停損價（選填）" 
              style={{ width: '100%', borderRadius: '4px' }}
              min={0}
              precision={2}
              addonBefore="$"
            />
          </Form.Item>

          <Form.Item
            label="備註"
            name="note"
            className='flex-1'
          >
            <Input 
              placeholder="請輸入備註（選填）" 
              style={{ borderRadius: '4px' }}
            />
          </Form.Item>
        </div>

        {canDeposit && (
          <div className={`deposit-block ${withDeposit ? 'is-expanded' : ''}`}>
            <Form.Item name="withDeposit" valuePropName="checked" className="deposit-toggle">
              <Space align="center">
                <Switch
                  size="small"
                  checked={!!withDeposit}
                  onChange={(checked) => form.setFieldsValue({ withDeposit: checked })}
                />
                <span style={{ fontSize: 13, color: 'var(--text-secondary)' }}>同步補入金</span>
              </Space>
            </Form.Item>

            {withDeposit && (
              <Form.Item
                label="入金金額"
                name="depositAmount"
                rules={[
                  { required: true, message: '請輸入入金金額' },
                  { type: 'number', min: 1, message: '入金金額必須大於 0' },
                ]}
                extra="這筆買進的資金來源還沒登記入金時使用；預設為買進成本（股數 × 價格），可自行調整"
              >
                <InputNumber
                  placeholder="入金金額"
                  style={{ width: '100%', borderRadius: '4px' }}
                  min={1}
                  precision={0}
                  addonBefore="$"
                />
              </Form.Item>
            )}
          </div>
        )}

        </div>

        <aside className="modal-split-aside">
          {selectedRecord && (
            <TradeCostCard {...tradeCost} />
          )}

          {isAdding && selectedRecord?.symbol && (
            <PreTradeCheckCard
              {...preTrade}
              onApplyShares={(n) => form.setFieldsValue({ shares: n })}
            />
          )}
        </aside>
        </div>
      </Form>
    </Modal>
  )
}

export default AddPositionModal
