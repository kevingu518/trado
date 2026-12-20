import React from 'react'
import { Card, Rate, Spin, theme as antdTheme } from 'antd'
import { useDisciplineData } from '../hooks/useDiagnostics'
import ViolationAudit from './ViolationAudit'

const SectionTitle = ({ label }) => <span className="text-subtitle">{label}</span>

const Discipline = ({ range }) => {
  const { data: discipline, loading } = useDisciplineData(range)
  const { token } = antdTheme.useToken()

  const root = getComputedStyle(document.documentElement)
  const CLR_UP = root.getPropertyValue('--color-up').trim()
  const CLR_DOWN = root.getPropertyValue('--color-down').trim()

  const EMOTION_COLOR = {
    CALM: token.colorInfo,
    ANXIOUS: token.colorWarning,
    CONFIDENT: token.colorSuccess,
    GREEDY: token.colorWarningActive,
    FEARFUL: token.colorError,
  }

  return (
    <Spin spinning={loading}>
      {discipline && (
        <div className="analysis-grid">
            <ViolationAudit range={range} />

            {/* ══════ 紀律追蹤 ══════ */}
            <Card
              className="analysis-card"
              title={<SectionTitle label="紀律追蹤" />}
              styles={{ body: { padding: '16px' } }}
            >
              <div className="discipline-col">
                {discipline.totalTrades === 0 ? (
                  <div className="empty-hint text-hint">此時段無紀律資料</div>
                ) : (
                  <>
                {/* 自評分數 */}
                <div className="discipline-item">
                  <span className="mc-label text-hint">平均自評</span>
                  <div className="discipline-rating-row">
                    <Rate disabled allowHalf value={discipline.avgRating} style={{ fontSize: 14 }} />
                    <span className="text-body fw-600">{discipline.avgRating}</span>
                  </div>
                  <span className="text-hint">
                    已檢討 {discipline.totalReviewed}/{discipline.totalTrades} 筆
                  </span>
                </div>

                {/* 紀律遵守率 */}
                <div className="discipline-item">
                  <span className="mc-label text-hint">紀律遵守率</span>
                  <div className="discipline-bar-wrap">
                    <div className="discipline-bar">
                      <div
                        className="discipline-bar-pass"
                        style={{
                          flex: discipline.disciplinePass,
                          background: CLR_UP,
                        }}
                      />
                      <div
                        className="discipline-bar-fail"
                        style={{
                          flex: discipline.disciplineFail,
                          background: CLR_DOWN,
                        }}
                      />
                    </div>
                    <span className="text-body fw-600">
                      {discipline.disciplinePass + discipline.disciplineFail > 0
                        ? Math.round((discipline.disciplinePass / (discipline.disciplinePass + discipline.disciplineFail)) * 100)
                        : 0}%
                    </span>
                  </div>
                  <span className="text-hint">
                    遵守 {discipline.disciplinePass} / 違反 {discipline.disciplineFail}
                  </span>
                </div>

                {/* 情緒分佈 */}
                <div className="discipline-item">
                  <span className="mc-label text-hint">交易時情緒</span>
                  <div className="emotion-bar-wrap">
                    <div className="emotion-bar">
                      {discipline.emotions.map(e => (
                        <div
                          key={e.value}
                          className="emotion-bar-seg"
                          style={{ flex: e.count, background: EMOTION_COLOR[e.value] }}
                        />
                      ))}
                    </div>
                  </div>
                  <div className="emotion-legend">
                    {discipline.emotions.map(e => (
                      <span key={e.value} className="emotion-legend-item">
                        <span className="emotion-dot" style={{ background: EMOTION_COLOR[e.value] }} />
                        <span className="text-hint">{e.label} {e.count}</span>
                      </span>
                    ))}
                  </div>
                </div>

                {/* 常見失誤 */}
                <div className="discipline-item">
                  <span className="mc-label text-hint">常見失誤</span>
                  <div className="error-list">
                    {discipline.errors.map((e, i) => (
                      <div key={i} className="error-row">
                        <span className="error-label text-hint">{e.label}</span>
                        <span className="error-count fw-600" style={{ color: CLR_DOWN }}>{e.count}</span>
                      </div>
                    ))}
                  </div>
                </div>
                  </>
                )}
              </div>
            </Card>
        </div>
      )}
    </Spin>
  )
}

export default Discipline
