import prisma from '../config/database.js';
import { AppError } from '../errors/index.js';
import { FEE_RATE, MIN_FEE, TAX_RATE, DAY_TRADE_TAX_RATE } from '../utils/feeCalculator.js';
import EquityService from './EquityService.js';
import { DEFAULT_BENCHMARK } from '../utils/benchmarks.js';

const todayTaipeiIso = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(new Date());

class AccountService {
  /**
   * 取得用戶當前餘額
   */
  async getBalance(userId) {
    // 動態計算含交易成本的現金餘額
    const currentBalance = await this._computeCashBalance(userId);

    // 計算總入金和總出金
    const aggregations = await prisma.accountTransaction.groupBy({
      by: ['type'],
      where: { userId },
      _sum: { amount: true },
    });

    let totalDeposit = 0;
    let totalWithdraw = 0;
    for (const agg of aggregations) {
      if (agg.type === 'deposit') totalDeposit = agg._sum.amount || 0;
      if (agg.type === 'withdraw') totalWithdraw = agg._sum.amount || 0;
    }

    return {
      balance: currentBalance,
      total_deposit: totalDeposit,
      total_withdraw: totalWithdraw,
      available_balance: currentBalance,
    };
  }

  /**
   * 入金
   */
  async deposit(userId, { amount, date, method, notes }) {
    if (!amount || amount <= 0) {
      throw new AppError('Amount must be greater than 0', 400);
    }

    const currentBalance = await this._computeCashBalance(userId);
    const newBalance = currentBalance + amount;

    const transaction = await prisma.accountTransaction.create({
      data: {
        userId,
        type: 'deposit',
        amount,
        balance: newBalance,
        method: method || null,
        notes: notes || null,
        date: new Date(date),
      },
    });

    // 觸發當天快照更新，補登過去的入金時，之後每天的快照也要跟著重算
    await this.createOrUpdateSnapshot(userId, new Date(date));
    await this._rebuildSnapshotsFrom(userId, date);

    return this.getBalance(userId);
  }

  /**
   * 出金
   */
  async withdraw(userId, { amount, date, method, notes }) {
    if (!amount || amount <= 0) {
      throw new AppError('Amount must be greater than 0', 400);
    }

    const currentBalance = await this._computeCashBalance(userId);
    if (currentBalance < amount) {
      throw new AppError('Insufficient balance', 400);
    }

    const newBalance = currentBalance - amount;

    const transaction = await prisma.accountTransaction.create({
      data: {
        userId,
        type: 'withdraw',
        amount,
        balance: newBalance,
        method: method || null,
        notes: notes || null,
        date: new Date(date),
      },
    });

    // 觸發當天快照更新，補登過去的出金時，之後每天的快照也要跟著重算
    await this.createOrUpdateSnapshot(userId, new Date(date));
    await this._rebuildSnapshotsFrom(userId, date);

    return this.getBalance(userId);
  }

  /**
   * 取得資金變動歷史
   */
  async getHistory(userId, { startDate, endDate, page = 1, limit = 20 } = {}) {
    const pageNum = Math.max(1, parseInt(page) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(limit) || 20));
    const skip = (pageNum - 1) * limitNum;

    const where = { userId };

    if (startDate || endDate) {
      where.date = {};
      if (startDate) where.date.gte = new Date(startDate);
      if (endDate) where.date.lte = new Date(endDate + 'T23:59:59.999Z');
    }

    const [transactions, total] = await Promise.all([
      prisma.accountTransaction.findMany({
        where,
        orderBy: { date: 'desc' },
        skip,
        take: limitNum,
      }),
      prisma.accountTransaction.count({ where }),
    ]);

    const totalPages = Math.ceil(total / limitNum);

    return {
      data: transactions.map(t => ({
        id: t.id,
        type: t.type,
        amount: t.amount,
        balance: t.balance,
        date: t.date,
        method: t.method,
        notes: t.notes,
      })),
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
        totalPages,
        hasNext: pageNum < totalPages,
        hasPrev: pageNum > 1,
      },
    };
  }

  /**
   * 建立或更新某天的資產快照
   *
   * 持倉以「該日收盤價 × 股數」評價（mark-to-market）。舊版用 Trade.totalValue，
   * 那其實是持倉成本，行情漲跌完全反映不到總資產上，導致總資產曲線是階梯狀、
   * 回撤永遠為 0。評價邏輯集中在 EquityService，避免各處算法分歧。
   */
  async createOrUpdateSnapshot(userId, date) {
    const isoDate = new Date(date).toISOString().slice(0, 10);
    const snapshotDate = new Date(`${isoDate}T00:00:00.000Z`);

    const valuation = await EquityService.getValuation(userId, isoDate);

    await prisma.balanceSnapshot.upsert({
      where: {
        userId_date: { userId, date: snapshotDate },
      },
      update: {
        cashBalance: valuation.cashBalance,
        positionValue: valuation.marketValue,
        totalAssets: valuation.totalAssets,
      },
      create: {
        userId,
        date: snapshotDate,
        cashBalance: valuation.cashBalance,
        positionValue: valuation.marketValue,
        totalAssets: valuation.totalAssets,
      },
    });
  }

  /**
   * 為所有活躍用戶建立每日快照（定時任務用）
   */
  async createDailySnapshotsForAllUsers() {
    const todayIso = todayTaipeiIso();
    const today = new Date(`${todayIso}T00:00:00.000Z`);

    // 休市日（或抓價 job 還沒寫入今天收盤價）不寫快照：
    // 寫了會變成一筆「今天沒有變動」的假紀錄，把資產曲線壓平
    const benchmark = await prisma.stockPrice.findUnique({
      where: {
        symbol_date: { symbol: DEFAULT_BENCHMARK, date: today },
      },
      select: { close: true },
    });
    if (!benchmark) {
      console.log(`[SnapshotJob] ${todayIso} 無 ${DEFAULT_BENCHMARK} 收盤價（休市或抓價未完成），跳過快照`);
      return;
    }

    // 找所有有出入金記錄或有交易的用戶
    const userIds = await prisma.$queryRaw`
      SELECT DISTINCT "userId" FROM (
        SELECT "userId" FROM "AccountTransaction"
        UNION
        SELECT "userId" FROM "Trade"
      ) AS active_users
    `;

    for (const { userId } of userIds) {
      try {
        await this.createOrUpdateSnapshot(userId, today);
      } catch (err) {
        console.error(`Failed to create snapshot for user ${userId}:`, err.message);
      }
    }

    console.log(`Daily snapshots created for ${userIds.length} users`);
  }

  /**
   * 取得用戶交易費率設定
   */
  async getTradeSettings(userId) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { brokerFeeDiscount: true },
    });

    return {
      buy_fee_rate: FEE_RATE,
      sell_fee_rate: FEE_RATE,
      sell_tax_rate: TAX_RATE,
      day_trade_tax_rate: DAY_TRADE_TAX_RATE,
      min_fee: MIN_FEE,
      broker_fee_discount: user?.brokerFeeDiscount ? Number(user.brokerFeeDiscount) : null,
    };
  }

  /**
   * 更新用戶交易費率設定
   */
  async updateTradeSettings(userId, { broker_fee_discount }) {
    if (broker_fee_discount != null) {
      const discount = Number(broker_fee_discount);
      if (isNaN(discount) || discount < 0.01 || discount > 1.0) {
        throw new AppError('broker_fee_discount must be between 0.01 and 1.0', 400);
      }
    }

    await prisma.user.update({
      where: { id: userId },
      data: {
        brokerFeeDiscount: broker_fee_discount != null ? broker_fee_discount : null,
      },
    });

    return this.getTradeSettings(userId);
  }

  /**
   * 設定現金餘額（帶日期的校準）
   *
   * 用戶輸入「某一天」券商帳上的實際現金，系統算出那天帳本上的現金，
   * 差額記成一筆從該日起生效的 adjust。舊版是反推一個沒有日期的補正值，
   * 等於假設那筆錢從第一天就存在，會改寫整段歷史。
   */
  async setCashBalance(userId, targetBalance, date = null) {
    if (targetBalance == null || isNaN(targetBalance)) {
      throw new AppError('balance is required and must be a number', 400);
    }

    const today = todayTaipeiIso();
    const iso = date ? String(date).slice(0, 10) : today;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || Number.isNaN(new Date(iso).getTime())) {
      throw new AppError('date must be YYYY-MM-DD', 400);
    }
    if (iso > today) {
      throw new AppError('date cannot be in the future', 400);
    }

    const target = Math.round(Number(targetBalance));
    const cashAtDate = await EquityService.computeCash(userId, iso);
    const delta = target - cashAtDate;

    // 帳本與實際一致就不需要校準，避免留下一筆 0 元紀錄
    if (delta !== 0) {
      await prisma.accountTransaction.create({
        data: {
          userId,
          type: 'adjust',
          amount: delta,
          balance: target,
          notes: '現金校準',
          date: new Date(iso),
        },
      });
      await this.createOrUpdateSnapshot(userId, new Date(iso));
      await this._rebuildSnapshotsFrom(userId, iso);
    }

    return this.getBalance(userId);
  }

  /**
   * 現金健檢：是否曾經變負、從哪天開始、建議補登多少入金
   */
  async getCashHealth(userId) {
    return EquityService.getCashHealth(userId);
  }

  /**
   * 從某天起重建快照。只有補登過去日期的資金異動才需要；
   * 重建失敗不應該讓入金本身失敗，記錄後略過。
   */
  async _rebuildSnapshotsFrom(userId, date) {
    const iso = new Date(date).toISOString().slice(0, 10);
    if (iso >= todayTaipeiIso()) return;
    try {
      await EquityService.rebuildSnapshots(userId, { from: iso });
    } catch (err) {
      console.error(`[AccountService] 重建快照失敗 user=${userId} from=${iso}:`, err.message);
    }
  }

  /**
   * 現金股利清單：系統依除息日前持股試算，含使用者覆寫（TD-138）
   */
  async getDividends(userId) {
    const rows = await EquityService.getDividends(userId);
    const total = rows.reduce((sum, r) => sum + r.amount, 0);
    return { total, items: [...rows].reverse() };
  }

  /**
   * 修改某筆股利的實際入帳金額；amount = null 代表恢復系統試算值，0 代表不入帳
   */
  async setDividendAmount(userId, { symbol, exDate, amount, notes }) {
    if (!symbol || !/^\d{4}-\d{2}-\d{2}$/.test(exDate || '')) {
      throw new AppError('symbol 與 exDate 為必填', 400);
    }
    const where = { userId_symbol_exDate: { userId, symbol, exDate: new Date(exDate) } };
    if (amount === null || amount === undefined || amount === '') {
      await prisma.dividendOverride.deleteMany({ where: { userId, symbol, exDate: new Date(exDate) } });
    } else {
      const n = Number(amount);
      if (!Number.isInteger(n) || n < 0) throw new AppError('金額必須是大於等於 0 的整數', 400);
      const items = await EquityService.getDividends(userId);
      if (!items.some((d) => d.symbol === symbol && d.exDate === exDate)) {
        throw new AppError('找不到這筆股利', 404);
      }
      await prisma.dividendOverride.upsert({
        where,
        create: { userId, symbol, exDate: new Date(exDate), amount: n, notes: notes || null },
        update: { amount: n, notes: notes || null },
      });
    }
    // 股利會影響之後每一天的現金，歷史快照要從除息日起重算
    await this._rebuildSnapshotsFrom(userId, exDate);
    return this.getDividends(userId);
  }

  /**
   * 動態計算現金餘額
   * cashBalance = cashAdjustment + 入金 - 出金 - 買入成本(含手續費) + 賣出收入(扣手續費和稅)
   */
  async _computeCashBalance(userId) {
    // 公式集中在 EquityService.computeCash，避免現金計算出現兩份會各自漂移的實作
    return EquityService.computeCash(userId);
  }
}

export default new AccountService();
