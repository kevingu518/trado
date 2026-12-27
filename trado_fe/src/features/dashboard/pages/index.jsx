import React from 'react'
import { useNavigate } from 'react-router-dom'
import { Segmented } from 'antd'
import { useDashboard } from '../hooks/useDashboard'
import { useDashboardOverview } from '../hooks/useDashboardOverview'
import AlertSummaryStrip from '../../risk/components/AlertSummaryStrip'
import AssetTodayCard from '../components/AssetTodayCard'
import RiskOverviewCard from '../components/RiskOverviewCard'
import PerformanceTrendCard from '../components/PerformanceTrendCard'
import CashHealthBanner from '../../account/components/CashHealthBanner'
import { useCashHealth } from '../../account/hooks/useAccount'
import ReconcileBanner from '../../account/components/ReconcileBanner'
import { useReconciliationStatus } from '../../account/hooks/useReconciliation'

const Dashboard = () => {
  const navigate = useNavigate()
  const {
    periodRange, setPeriodRange,
    benchmark, setBenchmark,
    loading,
    performance: perf,
    perfDiff,
    perfCurveData,
  } = useDashboard()

  // 首屏只跟著 benchmark 變（AC-10：期間切換不影響今日類區塊）
  const { data: overview, loading: overviewLoading, error: overviewError } = useDashboardOverview(benchmark)
  const { health: cashHealth } = useCashHealth()
  const { status: reconStatus } = useReconciliationStatus()

  return (
    <div className="Dashboard">
      <div className="dashboard-top-bar">
        <span className="text-title">儀表板</span>
        <div className="dashboard-top-right">
          {reconStatus?.lastReconciledDate && (
            <span className="text-hint">
              {reconStatus.reconciledIsCurrent ? '已對帳到' : '上次對帳'} {reconStatus.lastReconciledDate}
            </span>
          )}
          <span className="text-hint">績效基準</span>
          <Segmented
            size="small"
            value={benchmark}
            onChange={setBenchmark}
            options={[
              { label: '加權指數', value: 'TAIEX' },
              { label: '0050', value: '0050' },
            ]}
          />
        </div>
      </div>

      <ReconcileBanner
        status={reconStatus}
        style={{ marginBottom: 16 }}
        onReconcile={() => navigate('/settings?tab=balance')}
      />

      <CashHealthBanner
        health={cashHealth}
        style={{ marginBottom: 16 }}
        onFix={() => navigate('/settings?tab=balance')}
      />

      {/* 左欄看錢與績效，右欄看風險。「今日需要關注」等 TD-119 有內容再加回來 */}
      <div className="dashboard-overview-row">
        <div className="dashboard-overview-col">
          <AssetTodayCard overview={overview} />
          <PerformanceTrendCard
            perf={perf}
            perfDiff={perfDiff}
            curve={perfCurveData}
            periodRange={periodRange}
            onPeriodChange={setPeriodRange}
            loading={loading}
            onOpen={() => navigate(`/analysis?tab=overview&range=${periodRange}&benchmark=${benchmark}`)}
          />
        </div>
        <div className="dashboard-overview-col">
          <AlertSummaryStrip />
          <RiskOverviewCard overview={overview} />
        </div>
      </div>
      {overviewLoading && !overview && (
        <div className="dashboard-inline-hint text-hint">首屏資料載入中…</div>
      )}
      {overviewError && (
        <div className="dashboard-inline-hint text-hint">
          首屏資料暫時抓不到（{overviewError.msg || overviewError.message || '未知錯誤'}），完整分析仍可查看。
        </div>
      )}
    </div>
  )
}

export default Dashboard
