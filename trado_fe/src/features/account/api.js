import request from '@/api/request';

export const accountAPI = {
  // ========== 個人資料相關 ==========
  // 取得當前使用者資料
  getProfile: () => 
    request.get('/account/profile'),
  
  // 更新使用者資料
  updateProfile: (data) => 
    request.put('/account/profile', data),
  
  // 上傳頭像
  uploadAvatar: (file) => {
    const formData = new FormData();
    formData.append('avatar', file);
    return request.upload('/account/avatar', formData);
  },

  // 恢復 Google 頭像
  restoreGoogleAvatar: () => 
    request.post('/account/avatar/restore-google'),

  // ========== 資金管理相關 ==========
  // 取得帳戶餘額
  getBalance: () => 
    request.get('/account/balance'),
  
  // 取得資金變動記錄
  getBalanceHistory: (params = {}) => 
    request.get('/account/balance/history', { params }),
  
  // 入金
  deposit: (data) => 
    request.post('/account/deposit', data),
  
  // 出金
  withdraw: (data) =>
    request.post('/account/withdraw', data),

  // 設定現金餘額（可指定校準日期）
  setCashBalance: (data) =>
    request.put('/account/cash-balance', data),

  // 現金健檢：是否曾經變負、從哪天開始、建議補登金額
  getCashHealth: () =>
    request.get('/account/cash-health'),

  // 現金股利：系統依除息日前持股試算，含使用者覆寫
  getDividends: () =>
    request.get('/account/dividends'),

  // 修改股利實際入帳金額（amount = null 恢復試算值，0 = 不入帳）
  setDividendAmount: (data) =>
    request.put('/account/dividends', data),

  // 回來對帳：久未記錄狀態、持倉比對、標記已對帳
  getReconciliationStatus: () =>
    request.get('/account/reconciliation/status'),
  compareHoldings: (data) =>
    request.post('/account/reconciliation/holdings', data),
  confirmReconciliation: (data) =>
    request.post('/account/reconciliation/confirm', data),

  // ========== 交易設定相關 ==========
  // 取得交易設定
  getTradeSettings: () => 
    request.get('/account/trade-settings'),
  
  // 更新交易設定
  updateTradeSettings: (data) => 
    request.put('/account/trade-settings', data),
};
