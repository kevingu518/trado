import { RISK_THRESHOLDS } from './RiskExposureService.js';

/**
 * 風險預算（TD-118 先接線，設定介面在 TD-116）
 *
 * 儀表板和風險中心都只透過 getBudget(userId) 拿門檻，TD-116 完成後
 * 只要把來源換成使用者設定，呼叫端不用改。
 *
 * 回傳物件跟 RISK_THRESHOLDS 同一個介面，另外帶 source 說明資料來源：
 *   default = 系統預設值（目前一律如此）
 *   user    = 使用者自訂（TD-116）
 */
class RiskBudgetService {
  async getBudget(/* userId */) {
    return { ...RISK_THRESHOLDS, source: 'default' };
  }
}

export default new RiskBudgetService();
