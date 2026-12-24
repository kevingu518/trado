import prisma from '../config/database.js';
import { ValidationError } from '../errors/index.js';
import { RISK_THRESHOLDS } from './RiskExposureService.js';

/**
 * 風險預算（TD-116）
 *
 * 儀表板、風險中心、下單前檢查都只透過 getBudget(userId) 拿門檻。
 * 使用者設定存在 RiskRule；欄位為 null 代表沿用系統預設。
 *
 * getBudget 回傳跟 RISK_THRESHOLDS 同一個介面，另外帶 source：
 *   default = 全部沿用系統預設
 *   user    = 至少一項是使用者自訂
 */

export const RULE_FIELDS = [
  'singlePositionMax',
  'singleSectorMax',
  'cashMin',
  'betaLow',
  'betaHigh',
  'stopRiskMax',
  'nearStopPct',
];

const BETA_FIELDS = ['betaLow', 'betaHigh'];

/**
 * 驗證並整理輸入。只處理有出現的欄位；null / '' 代表恢復預設。
 * 比例欄位須在 (0, 1]，beta 須在 (0, 5]，且 betaLow < betaHigh（含預設值互相比對）。
 * @returns {Object} 要寫入的欄位（值為 number 或 null）
 */
export const validateRules = (input, current = {}) => {
  const out = {};
  for (const key of RULE_FIELDS) {
    if (!(key in input)) continue;
    const raw = input[key];
    if (raw === null || raw === '') {
      out[key] = null;
      continue;
    }
    const v = Number(raw);
    if (!Number.isFinite(v)) throw new ValidationError(`${key} 必須是數字`);
    if (BETA_FIELDS.includes(key)) {
      if (!(v > 0 && v <= 5)) throw new ValidationError('Beta 須介於 0 到 5');
    } else if (!(v > 0 && v <= 1)) {
      throw new ValidationError(`${key} 須介於 0 到 1（例如 20% 請傳 0.2）`);
    }
    out[key] = v;
  }

  const eff = (key) =>
    key in out ? (out[key] ?? RISK_THRESHOLDS[key]) : (current[key] ?? RISK_THRESHOLDS[key]);
  if (!(eff('betaLow') < eff('betaHigh'))) {
    throw new ValidationError('Beta 下限必須小於上限');
  }
  return out;
};

/** 把 RiskRule 列（可能不存在）合併到預設值上 */
export const mergeRules = (row) => {
  const merged = { ...RISK_THRESHOLDS };
  let custom = false;
  for (const key of RULE_FIELDS) {
    if (row && row[key] != null) {
      merged[key] = row[key];
      custom = true;
    }
  }
  return { ...merged, source: custom ? 'user' : 'default' };
};

class RiskBudgetService {
  async getBudget(userId) {
    const row = userId ? await prisma.riskRule.findUnique({ where: { userId } }) : null;
    return mergeRules(row);
  }

  /** 設定頁用：目前生效值、各項是否自訂、系統預設 */
  async getRules(userId) {
    const row = await prisma.riskRule.findUnique({ where: { userId } });
    const budget = mergeRules(row);
    const custom = {};
    const defaults = {};
    const values = {};
    for (const key of RULE_FIELDS) {
      values[key] = budget[key];
      defaults[key] = RISK_THRESHOLDS[key];
      custom[key] = row?.[key] != null;
    }
    return { values, defaults, custom, source: budget.source };
  }

  async updateRules(userId, input) {
    const current = await prisma.riskRule.findUnique({ where: { userId } });
    const data = validateRules(input, current || {});
    await prisma.riskRule.upsert({
      where: { userId },
      create: { userId, ...data },
      update: data,
    });
    return this.getRules(userId);
  }
}

export default new RiskBudgetService();
