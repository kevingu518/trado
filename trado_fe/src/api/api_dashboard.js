import request from './request';

/**
 * Dashboard API
 * 首屏（今日資產／今日績效／風險總覽）與績效走勢分開兩個端點：
 * 首屏不隨期間切換重新計算，績效走勢才吃 from。
 */
export const getDashboardApi = (params = {}) => request.get('/dashboard', { params });

export const getDashboardOverviewApi = (params = {}) => request.get('/dashboard/overview', { params });
