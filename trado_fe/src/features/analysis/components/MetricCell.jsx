import React from 'react'
import { Tooltip } from 'antd'

const MetricCell = ({ label, value, color, hint, dim }) => (
  <div className="perf-kpi-item">
    <Tooltip title={hint || null}>
      <span className="mc-label text-hint" style={{ cursor: hint ? 'help' : 'default' }}>{label}</span>
    </Tooltip>
    <span className="perf-kpi-value fw-600" style={{ color, opacity: dim ? 0.45 : 1 }}>{value}</span>
  </div>
)

export default MetricCell
