import React from 'react'
import { Button, Tooltip } from 'antd'
import { EyeInvisibleOutlined, EyeOutlined } from '@ant-design/icons'
import { usePrivacy } from '@/contexts/PrivacyContext'
import { useShortcut } from '@/shortcuts'

const PrivacyToggle = () => {
  const { masked, toggle } = usePrivacy()

  // 用 e.code 比對：useKey 模式下的單鍵快速通道不檢查 Shift
  useShortcut('privacy-toggle', toggle, { useKey: false, deps: [toggle] })

  const label = masked ? '顯示金額' : '隱藏金額'

  return (
    <Tooltip title={`${label}（Shift+M）`} placement="right">
      <Button
        type={masked ? 'primary' : 'text'}
        icon={masked ? <EyeInvisibleOutlined /> : <EyeOutlined />}
        aria-label={label}
        aria-pressed={masked}
        onClick={toggle}
      />
    </Tooltip>
  )
}

export default PrivacyToggle
