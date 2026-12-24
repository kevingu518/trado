import RiskAlertService from '../services/RiskAlertService.js';
import RiskExposureService from '../services/RiskExposureService.js';
import PreTradeCheckService from '../services/PreTradeCheckService.js';
import RiskBudgetService from '../services/RiskBudgetService.js';

const riskController = {
  async getAlerts(req, res) {
    const data = await RiskAlertService.getAlerts(req.user.id);
    res.json({ success: true, data });
  },

  async getExposure(req, res) {
    // accountId 先收下，多帳號（TD-113）接上後才會有值
    const budget = await RiskBudgetService.getBudget(req.user.id);
    const data = await RiskExposureService.getExposure(req.user.id, {
      accountId: req.query.accountId || null,
      thresholds: budget,
    });
    res.json({ success: true, data });
  },

  // GET /api/risk/rules：目前生效的門檻＋預設值（前端用來顯示「恢復預設」）
  async getRules(req, res) {
    const data = await RiskBudgetService.getRules(req.user.id);
    res.json({ success: true, data });
  },

  // PUT /api/risk/rules：欄位傳 null 代表該項恢復預設
  async updateRules(req, res) {
    const data = await RiskBudgetService.updateRules(req.user.id, req.body || {});
    res.json({ success: true, data });
  },

  // POST /api/risk/pre-trade-check：只試算，不寫入
  async preTradeCheck(req, res) {
    const data = await PreTradeCheckService.check(req.user.id, req.body || {});
    res.json({ success: true, data });
  },

  async ackAlert(req, res) {
    const { tradeId, alertType, priceDate } = req.body;
    const data = await RiskAlertService.acknowledge(req.user.id, {
      tradeId,
      alertType,
      priceDate,
    });
    res.json({ success: true, data });
  },

  async unackAlert(req, res) {
    // DELETE 帶 body 不是所有 client 都支援，這裡同時接受 body 與 query
    const { tradeId, alertType, priceDate } = { ...req.query, ...req.body };
    const data = await RiskAlertService.unacknowledge(req.user.id, {
      tradeId,
      alertType,
      priceDate,
    });
    res.json({ success: true, data });
  },

  async ackAll(req, res) {
    const data = await RiskAlertService.acknowledgeAll(req.user.id);
    res.json({ success: true, data });
  },
};

export default riskController;
