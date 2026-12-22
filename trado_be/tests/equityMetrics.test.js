import test from 'node:test';
import assert from 'node:assert/strict';
import EquityService, { MIN_OBSERVATIONS, MIN_ANNUALIZED_OBSERVATIONS } from '../services/EquityService.js';

// 由日報酬序列建出每日淨值（twrIndex 與 totalAssets 同步成長，沒有出入金）
const makeDays = (returns, benchReturns = null) => {
  const days = [{ date: 'd0', twrIndex: 1, totalAssets: 1_000_000, benchmarkClose: benchReturns ? 100 : null }];
  returns.forEach((r, i) => {
    const prev = days[i];
    days.push({
      date: `d${i + 1}`,
      twrIndex: prev.twrIndex * (1 + r),
      totalAssets: prev.totalAssets * (1 + r),
      benchmarkClose: benchReturns ? prev.benchmarkClose * (1 + benchReturns[i]) : null,
    });
  });
  return days;
};

const alternating = (n, up, down) => Array.from({ length: n }, (_, i) => (i % 2 === 0 ? up : down));

test('區間報酬：逐日複利（+10% 再 −10% = −1%，不是 0）', () => {
  const m = EquityService.computeMetrics(makeDays([0.1, -0.1]));
  assert.equal(m.totalReturn, -0.01);
});

test('最大回撤：從高點到之後最低點', () => {
  // 指數 1 → 1.2 → 0.9 → 1.0，最大回撤 = 0.9 / 1.2 − 1 = −25%
  const days = makeDays([0.2, -0.25, 1 / 9]);
  const m = EquityService.computeMetrics(days);
  assert.equal(m.maxDrawdown, -0.25);
});

test('一路上漲：最大回撤為 0', () => {
  const m = EquityService.computeMetrics(makeDays([0.01, 0.01, 0.01]));
  assert.equal(m.maxDrawdown, 0);
});

test('樣本不足 20 個交易日：不輸出波動、Sharpe、Sortino', () => {
  const m = EquityService.computeMetrics(makeDays(alternating(MIN_OBSERVATIONS - 1, 0.01, -0.005)));
  assert.equal(m.sampleSufficient, false);
  assert.equal(m.volatility, null);
  assert.equal(m.sharpe, null);
  assert.equal(m.sortino, null);
});

test('樣本不足 60 個交易日：不輸出年化報酬、Calmar、Alpha', () => {
  const m = EquityService.computeMetrics(makeDays(alternating(MIN_ANNUALIZED_OBSERVATIONS - 1, 0.01, -0.005)));
  assert.equal(m.sampleSufficient, true);
  assert.equal(m.annualizationSufficient, false);
  assert.equal(m.annualizedReturn, null);
  assert.equal(m.calmar, null);
});

test('Sharpe：與手算公式一致（樣本標準差、年化 √252、扣日化無風險利率）', () => {
  const returns = alternating(40, 0.01, -0.004);
  const m = EquityService.computeMetrics(makeDays(returns), { riskFreeRate: 0.0252, periodsPerYear: 252 });
  const rf = 0.0252 / 252;
  const mean = returns.reduce((s, x) => s + x, 0) / returns.length;
  const sd = Math.sqrt(returns.reduce((s, x) => s + (x - mean) ** 2, 0) / (returns.length - 1));
  const expected = ((mean - rf) / sd) * Math.sqrt(252);
  assert.equal(m.sharpe, Number(expected.toFixed(2)));
  assert.equal(m.volatility, Number((sd * Math.sqrt(252)).toFixed(4)));
});

test('每天報酬完全一樣：波動為 0 時 Sharpe 不輸出（不是無限大）', () => {
  const m = EquityService.computeMetrics(makeDays(new Array(30).fill(0.001)));
  assert.equal(m.sharpe, null);
});

test('Beta：組合漲跌是基準的 2 倍時 Beta = 2；與基準相同時 = 1', () => {
  const bench = alternating(40, 0.01, -0.006);
  const twice = EquityService.computeMetrics(makeDays(bench.map((r) => r * 2), bench));
  assert.equal(twice.beta, 2);
  const same = EquityService.computeMetrics(makeDays(bench, bench));
  assert.equal(same.beta, 1);
});

test('基準報酬與超額報酬：只看區間首尾', () => {
  const bench = alternating(30, 0.01, -0.005);
  const days = makeDays(alternating(30, 0.02, -0.005), bench);
  const m = EquityService.computeMetrics(days);
  const expectedMarket = days[days.length - 1].benchmarkClose / days[0].benchmarkClose - 1;
  assert.equal(m.marketReturn, Number(expectedMarket.toFixed(4)));
  assert.equal(m.excessReturn, Number((m.totalReturn - m.marketReturn).toFixed(4)));
});

test('少於兩天資料：回傳空指標而不是報錯', () => {
  const m = EquityService.computeMetrics([{ date: 'd0', twrIndex: 1, totalAssets: 1 }]);
  assert.equal(m.totalReturn ?? null, null);
});
