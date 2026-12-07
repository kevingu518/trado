import React, { useState } from 'react'
import { Collapse, Spin } from 'antd'

/**
 * 「詳細數據」收摺（TD-118）
 *
 * 首屏只回答五個問題，原本的分析卡片全部收進來，計算方式不動。
 * 期間切換在上方的績效走勢卡，這裡的資料跟著同一個期間，今日類區塊不受影響。
 * 內容第一次展開才掛載——圖表元件不便宜，預設折疊時不該付這筆成本。
 * children 可以傳 function：詳細數據用到 detail 的資料，展開且載入完成前
 * 不該去碰那些還是 null 的欄位。
 */
const DetailCollapse = ({ ready = true, loading = false, children }) => {
  const [activeKey, setActiveKey] = useState([])
  const [mounted, setMounted] = useState(false)

  const handleChange = (keys) => {
    const next = Array.isArray(keys) ? keys : [keys]
    if (next.length > 0) setMounted(true)
    setActiveKey(next)
  }

  const renderBody = () => (typeof children === 'function' ? children() : children)

  const items = [
    {
      key: 'detail',
      label: <span className="text-subtitle">詳細數據</span>,
      children: mounted ? (
        <Spin spinning={loading}>
          {ready ? (
            renderBody()
          ) : (
            <div className="dashboard-detail-loading text-hint">詳細數據載入中…</div>
          )}
        </Spin>
      ) : null,
    },
  ]

  return (
    <Collapse
      className="dashboard-detail-collapse"
      activeKey={activeKey}
      onChange={handleChange}
      items={items}
      expandIconPosition="start"
    />
  )
}

export default DetailCollapse
