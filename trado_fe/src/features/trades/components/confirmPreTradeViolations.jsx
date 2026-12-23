import React from 'react'
import { Modal } from 'antd'

/**
 * 存檔前的違規確認：有「違規」才打斷，只有警告不打斷。
 * 回傳 Promise<boolean>：true＝仍要送出，false＝回去修改。
 */
export const confirmPreTradeViolations = (result) =>
  new Promise((resolve) => {
    const violations = (result?.checks || []).filter((c) => c.status === 'violation')
    if (violations.length === 0) {
      resolve(true)
      return
    }
    Modal.confirm({
      title: `這筆交易有 ${violations.length} 項違規，仍要送出嗎？`,
      content: (
        <ul className="pretrade-confirm-list">
          {violations.map((c) => (
            <li key={c.id}>
              <b>{c.label}</b>：{c.message}
            </li>
          ))}
        </ul>
      ),
      okText: '仍要送出',
      okButtonProps: { danger: true },
      cancelText: '回去修改',
      onOk: () => resolve(true),
      onCancel: () => resolve(false),
    })
  })

export default confirmPreTradeViolations
