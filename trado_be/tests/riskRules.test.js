import test from 'node:test';
import assert from 'node:assert/strict';
import { validateRules, mergeRules } from '../services/RiskBudgetService.js';
import { RISK_THRESHOLDS } from '../services/RiskExposureService.js';

test('沒有設定時全部用預設值', () => {
  const m = mergeRules(null);
  assert.equal(m.source, 'default');
  assert.equal(m.singlePositionMax, RISK_THRESHOLDS.singlePositionMax);
});

test('只覆蓋有設定的欄位', () => {
  const m = mergeRules({ singlePositionMax: 0.1, cashMin: null });
  assert.equal(m.source, 'user');
  assert.equal(m.singlePositionMax, 0.1);
  assert.equal(m.cashMin, RISK_THRESHOLDS.cashMin);
});

test('null 代表恢復預設', () => {
  assert.deepEqual(validateRules({ cashMin: null }), { cashMin: null });
});

test('比例超出範圍會被拒絕', () => {
  assert.throws(() => validateRules({ cashMin: 0 }), /0 到 1/);
  assert.throws(() => validateRules({ stopRiskMax: 1.5 }), /0 到 1/);
  assert.throws(() => validateRules({ nearStopPct: 'abc' }), /數字/);
});

test('beta 下限必須小於上限，含與預設值比較', () => {
  assert.throws(() => validateRules({ betaLow: 1.5 }), /下限必須小於上限/);
  assert.throws(() => validateRules({ betaLow: 1, betaHigh: 0.9 }), /下限必須小於上限/);
  assert.deepEqual(validateRules({ betaLow: 0.5, betaHigh: 1.1 }), { betaLow: 0.5, betaHigh: 1.1 });
});

test('未出現的欄位不會被動到', () => {
  assert.deepEqual(validateRules({}), {});
});
