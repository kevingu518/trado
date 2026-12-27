import AccountService from '../services/AccountService.js';
import ReconciliationService from '../services/ReconciliationService.js';

const accountController = {
  async getBalance(req, res) {
    const data = await AccountService.getBalance(req.user.id);
    res.json({ success: true, data });
  },

  async deposit(req, res) {
    const { amount, date, method, notes } = req.body;
    const data = await AccountService.deposit(req.user.id, { amount, date, method, notes });
    res.json({ success: true, data });
  },

  async withdraw(req, res) {
    const { amount, date, method, notes } = req.body;
    const data = await AccountService.withdraw(req.user.id, { amount, date, method, notes });
    res.json({ success: true, data });
  },

  async getBalanceHistory(req, res) {
    const { start_date, end_date, page, limit } = req.query;
    const data = await AccountService.getHistory(req.user.id, {
      startDate: start_date,
      endDate: end_date,
      page,
      limit,
    });
    res.json({ success: true, ...data });
  },

  async getTradeSettings(req, res) {
    const data = await AccountService.getTradeSettings(req.user.id);
    res.json({ success: true, data });
  },

  async updateTradeSettings(req, res) {
    const data = await AccountService.updateTradeSettings(req.user.id, req.body);
    res.json({ success: true, data });
  },

  async setCashBalance(req, res) {
    const { balance, date } = req.body;
    const data = await AccountService.setCashBalance(req.user.id, balance, date);
    res.json({ success: true, data });
  },

  async getDividends(req, res) {
    const data = await AccountService.getDividends(req.user.id);
    res.json({ success: true, data });
  },

  async setDividendAmount(req, res) {
    const { symbol, exDate, amount, notes } = req.body;
    const data = await AccountService.setDividendAmount(req.user.id, { symbol, exDate, amount, notes });
    res.json({ success: true, data });
  },

  async getReconciliationStatus(req, res) {
    res.json({ success: true, data: await ReconciliationService.getStatus(req.user.id) });
  },

  async compareHoldings(req, res) {
    const { holdings, cash } = req.body;
    res.json({ success: true, data: await ReconciliationService.compare(req.user.id, { holdings, cash }) });
  },

  async confirmReconciliation(req, res) {
    const { holdings, cash } = req.body;
    res.json({ success: true, data: await ReconciliationService.confirm(req.user.id, { holdings, cash }) });
  },

  async getCashHealth(req, res) {
    const data = await AccountService.getCashHealth(req.user.id);
    res.json({ success: true, data });
  },
};

export default accountController;
