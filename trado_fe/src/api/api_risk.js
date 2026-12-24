import request from './request';

/**
 * 風險中心 API
 * 警示是「每天收盤後算一次」的結果，不是即時報價。
 */
export const getRiskAlertsApi = () => request.get('/risk/alerts');

// accountId 目前不會有值，是留給多帳號（TD-113）的參數
export const getRiskExposureApi = (params = {}) => request.get('/risk/exposure', { params });

export const ackRiskAlertApi = ({ tradeId, alertType, priceDate }) =>
  request.post('/risk/alerts/ack', { tradeId, alertType, priceDate });

// DELETE 的參數用 query 傳，避免部分代理／瀏覽器吃掉 body
export const unackRiskAlertApi = ({ tradeId, alertType, priceDate }) =>
  request.delete('/risk/alerts/ack', { params: { tradeId, alertType, priceDate } });

export const ackAllRiskAlertsApi = () => request.post('/risk/alerts/ack-all');

/**
 * 下單前風險試算（只試算，不寫入）
 * { symbol, direction, shares, price, stopLoss?, strategyId? }
 */
export const preTradeCheckApi = (payload) => request.post('/risk/pre-trade-check', payload);

/** 風險門檻設定（TD-116）。PUT 欄位傳 null 代表該項恢復預設 */
export const getRiskRulesApi = () => request.get('/risk/rules');
export const updateRiskRulesApi = (payload) => request.put('/risk/rules', payload);
