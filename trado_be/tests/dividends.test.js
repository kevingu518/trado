import test from 'node:test';
import assert from 'node:assert/strict';
import { computeDividends, isCashOnlyEvent } from '../utils/dividends.js';
import { signedCashAmount, isExternalFlow } from '../services/EquityService.js';

const buy = (date, shares, symbol = '2330') => ({ date, action: 'buy', shares, symbol, direction: 'long' });
const sell = (date, shares, symbol = '2330') => ({ date, action: 'sell', shares, symbol, direction: 'long' });
const act = (exDate, cashDividend, extra = {}) => ({ symbol: '2330', exDate, kind: '息', cashDividend, stockRatio: null, ...extra });

test('股利 = 除息日前一天持股 × 每股現金股利，小數捨去', () => {
  const [d] = computeDividends({
    fills: [buy('2026-01-02', 1000), sell('2026-03-01', 300)],
    actions: [act('2026-06-15', 4.5)],
    today: '2026-12-01',
  });
  assert.equal(d.shares, 700);
  assert.equal(d.amount, 3150);
});

test('除息日當天才買進的不算；已賣光的不算', () => {
  assert.equal(computeDividends({ fills: [buy('2026-06-15', 1000)], actions: [act('2026-06-15', 4)], today: '2026-12-01' }).length, 0);
  assert.equal(computeDividends({ fills: [buy('2026-01-02', 1000), sell('2026-06-14', 1000)], actions: [act('2026-06-15', 4)], today: '2026-12-01' }).length, 0);
});

test('除息日在未來不入帳', () => {
  assert.equal(computeDividends({ fills: [buy('2026-01-02', 1000)], actions: [act('2026-12-28', 4)], today: '2026-12-24' }).length, 0);
});

test('權息、配股、無現金股利的事件不處理', () => {
  assert.equal(isCashOnlyEvent({ kind: '權息', cashDividend: 3, stockRatio: 0.1 }), false);
  assert.equal(isCashOnlyEvent({ kind: '息', cashDividend: 3, stockRatio: 0.1 }), false);
  assert.equal(isCashOnlyEvent({ kind: '息', cashDividend: null, stockRatio: null }), false);
  assert.equal(isCashOnlyEvent({ kind: '息', cashDividend: 3, stockRatio: null }), true);
});

test('空單與其他股票不產生股利', () => {
  const fills = [{ date: '2026-01-02', action: 'sell', shares: 1000, symbol: '2330', direction: 'short' }, buy('2026-01-02', 500, '2317')];
  assert.equal(computeDividends({ fills, actions: [act('2026-06-15', 4)], today: '2026-12-01' }).length, 0);
});

test('使用者覆寫優先於試算值；0 代表不入帳', () => {
  const base = { fills: [buy('2026-01-02', 1000)], actions: [act('2026-06-15', 4)], today: '2026-12-01' };
  const [a] = computeDividends({ ...base, overrides: [{ symbol: '2330', exDate: '2026-06-15', amount: 3915 }] });
  assert.equal(a.expected, 4000);
  assert.equal(a.amount, 3915);
  assert.equal(a.overridden, true);
  const [b] = computeDividends({ ...base, overrides: [{ symbol: '2330', exDate: '2026-06-15', amount: 0 }] });
  assert.equal(b.amount, 0);
});

test('股利增加現金，但不算外部資金進出', () => {
  assert.equal(signedCashAmount({ type: 'dividend', amount: 500 }), 500);
  assert.equal(isExternalFlow({ type: 'dividend' }), false);
  assert.equal(isExternalFlow({ type: 'deposit' }), true);
});
