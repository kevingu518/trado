import request from './request';

/**
 * 分析頁 API
 * 單一端點回傳整份 tearsheet（指標 + 曲線 + 月報酬 + 滾動指標），
 * 避免前端為了同一段序列打好幾次 request。
 */
export const getTearsheetApi = (params = {}) =>
  request.get('/analysis/tearsheet', { params });

/** 交易診斷：成本侵蝕、單筆損益點、策略 × 持有天數矩陣 */
export const getDiagnosticsApi = (params = {}) =>
  request.get('/analysis/diagnostics', { params });

/** 紀律追蹤 */
export const getDisciplineApi = (params = {}) =>
  request.get('/analysis/discipline', { params });

/** 違規進場稽核：違規筆數／占比、與正常進場的績效對比（TD-123） */
export const getViolationAuditApi = (params = {}) =>
  request.get('/analysis/violations', { params });
