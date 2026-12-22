import test from 'node:test';
import assert from 'node:assert/strict';
import { computeCashHealth, signedCashAmount } from '../services/EquityService.js';

const buy = (date, shares, price, fee = 0) => ({ date, action: 'buy', shares, price, fee, tax: 0 });
const sell = (date, shares, price, fee = 0, tax = 0) => ({ date, action: 'sell', shares, price, fee, tax });

test('signedCashAmount: 入金為正、出金為負、校準帶自己的正負號', () => {
  assert.equal(signedCashAmount({ type: 'deposit', amount: 100 }), 100);
  assert.equal(signedCashAmount({ type: 'withdraw', amount: 100 }), -100);
  assert.equal(signedCashAmount({ type: 'adjust', amount: 100 }), 100);
  assert.equal(signedCashAmount({ type: 'adjust', amount: -100 }), -100);
});

test('現金一直為正：沒有問題', () => {
  const r = computeCashHealth({
    cashAdjustment: 1000,
    fills: [buy('2026-01-05', 10, 50)],
    txns: [],
  });
  assert.equal(r.hasIssue, false);
  assert.equal(r.currentCash, 500);
  assert.equal(r.suggestedDeposit, 0);
  assert.equal(r.firstNegativeDate, null);
});

test('買超過現金：找出首次變負日與建議補登金額', () => {
  const r = computeCashHealth({
    cashAdjustment: 1000,
    fills: [buy('2026-01-05', 10, 50), buy('2026-01-06', 10, 60), buy('2026-01-07', 10, 20)],
    txns: [],
  });
  // 1/5 剩 500；1/6 剩 -100；1/7 剩 -300
  assert.equal(r.hasIssue, true);
  assert.equal(r.firstNegativeDate, '2026-01-06');
  assert.equal(r.minCash, -300);
  assert.equal(r.minCashDate, '2026-01-07');
  assert.equal(r.suggestedDeposit, 300);
  assert.equal(r.suggestedDate, '2026-01-06');
  assert.equal(r.negativeDays, 2);
});

test('補登建議金額之後，最低現金剛好為 0', () => {
  const base = {
    cashAdjustment: 0,
    fills: [buy('2026-01-05', 10, 50), sell('2026-01-08', 5, 60, 1, 1)],
  };
  const first = computeCashHealth({ ...base, txns: [] });
  assert.equal(first.hasIssue, true);
  const fixed = computeCashHealth({
    ...base,
    txns: [{ date: first.suggestedDate, type: 'deposit', amount: first.suggestedDeposit }],
  });
  assert.equal(fixed.hasIssue, false);
  assert.equal(fixed.minCash, 0);
});

test('同一天：入金先於成交，所以當天入金可以支付當天買進', () => {
  const r = computeCashHealth({
    cashAdjustment: 0,
    fills: [buy('2026-02-01', 10, 100)],
    txns: [{ date: '2026-02-01', type: 'deposit', amount: 1000 }],
  });
  assert.equal(r.hasIssue, false);
  assert.equal(r.currentCash, 0);
});

test('校準 adjust 參與計算，可以把負的現金校回來', () => {
  const r = computeCashHealth({
    cashAdjustment: 0,
    fills: [buy('2026-01-05', 10, 50)],
    txns: [{ date: '2026-01-05', type: 'adjust', amount: 600 }],
  });
  assert.equal(r.hasIssue, false);
  assert.equal(r.currentCash, 100);
});

test('出金會拉低現金，賣出所得扣掉手續費與稅', () => {
  const r = computeCashHealth({
    cashAdjustment: 1000,
    fills: [sell('2026-03-01', 10, 100, 5, 3)],
    txns: [{ date: '2026-03-02', type: 'withdraw', amount: 1500 }],
  });
  // 1000 + (1000 - 5 - 3) = 1992，再出金 1500 = 492
  assert.equal(r.currentCash, 492);
  assert.equal(r.hasIssue, false);
});

test('沒有任何紀錄：不報錯', () => {
  const r = computeCashHealth({ cashAdjustment: 0, fills: [], txns: [] });
  assert.equal(r.hasIssue, false);
  assert.equal(r.currentCash, 0);
});
