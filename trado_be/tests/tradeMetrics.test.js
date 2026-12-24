import test from 'node:test';
import assert from 'node:assert/strict';
import { computePositionMetrics } from '../utils/tradeMetrics.js';

const d = (s) => new Date(`${s}T00:00:00.000Z`);
const buy = (date, shares, price, fee = 0, tax = 0) => ({ action: 'buy', shares, price, fee, tax, timestamp: d(date) });
const sell = (date, shares, price, fee = 0, tax = 0) => ({ action: 'sell', shares, price, fee, tax, timestamp: d(date) });
const NOW = d('2026-02-01');

test('單筆買進：均價含手續費，尚未平倉所以沒有損益', () => {
  const m = computePositionMetrics([buy('2026-01-02', 1000, 100, 143)], { now: NOW });
  assert.equal(m.totalShares, 1000);
  assert.equal(m.avgPrice, 100.14); // (100,000 + 143) / 1000
  assert.equal(m.totalValue, 100140);
  assert.equal(m.shouldBeClosed, false);
  assert.equal(m.grossProfitLoss, null);
  assert.equal(m.netProfitLoss, null);
  assert.equal(m.entryCount, 1);
});

test('加碼：加權平均成本（含兩筆手續費）', () => {
  const m = computePositionMetrics(
    [buy('2026-01-02', 1000, 100, 143), buy('2026-01-05', 1000, 120, 171)],
    { now: NOW },
  );
  assert.equal(m.totalShares, 2000);
  // (100,143 + 120,171) / 2000 = 110.157
  assert.equal(m.avgPrice, 110.16);
  assert.equal(m.entryCount, 2);
});

test('全部賣出：毛損益 = 賣出總額 − 買進總額；淨損益再扣所有手續費與稅', () => {
  const m = computePositionMetrics(
    [buy('2026-01-02', 1000, 100, 143), sell('2026-01-10', 1000, 110, 157, 330)],
    { now: NOW },
  );
  assert.equal(m.totalShares, 0);
  assert.equal(m.shouldBeClosed, true);
  assert.equal(m.grossProfitLoss, 10000);
  assert.equal(m.netProfitLoss, 9370); // 10,000 − 143 − 157 − 330
  assert.equal(m.avgSellPrice, 110);
  assert.equal(m.avgPrice, null);
  assert.equal(m.totalFee, 300);
  assert.equal(m.totalTax, 330);
});

test('虧損出場：損益為負', () => {
  const m = computePositionMetrics(
    [buy('2026-01-02', 1000, 100, 143), sell('2026-01-10', 1000, 90, 128, 270)],
    { now: NOW },
  );
  assert.equal(m.grossProfitLoss, -10000);
  assert.equal(m.netProfitLoss, -10541); // −10,000 − 143 − 128 − 270
});

test('分批賣出：還有持股就不算平倉，也不計算損益', () => {
  const m = computePositionMetrics(
    [buy('2026-01-02', 1000, 100, 0), sell('2026-01-10', 400, 110, 0, 0)],
    { now: NOW },
  );
  assert.equal(m.totalShares, 600);
  assert.equal(m.shouldBeClosed, false);
  assert.equal(m.netProfitLoss, null);
  assert.equal(m.avgPrice, 100); // 沒有費用時，賣出不改變剩餘持股的平均成本
  assert.equal(m.avgSellPrice, 110);
});

test('分批賣出再全部出清：損益涵蓋所有買賣', () => {
  const m = computePositionMetrics(
    [buy('2026-01-02', 1000, 100), sell('2026-01-10', 400, 110), sell('2026-01-12', 600, 90)],
    { now: NOW },
  );
  assert.equal(m.shouldBeClosed, true);
  assert.equal(m.grossProfitLoss, -2000); // 賣出 44,000 + 54,000 − 買進 100,000
  assert.equal(m.avgSellPrice, 98); // (44,000 + 54,000) / 1000
});

test('賣超過持股：只沖銷現有持股，不會變成負數', () => {
  const m = computePositionMetrics([buy('2026-01-02', 100, 50), sell('2026-01-03', 300, 60)], { now: NOW });
  assert.equal(m.totalShares, 0);
  assert.equal(m.shouldBeClosed, true);
});

test('持有天數：平倉用平倉日，未平倉用現在；最小為 0', () => {
  const adj = [buy('2026-01-01', 10, 10)];
  assert.equal(computePositionMetrics(adj, { closedAt: d('2026-01-11'), now: NOW }).holdingDuration, 10);
  assert.equal(computePositionMetrics(adj, { now: d('2026-01-04') }).holdingDuration, 3);
  assert.equal(computePositionMetrics(adj, { now: d('2025-12-01') }).holdingDuration, 0);
});

test('沒有任何成交：不會誤判成已平倉損益', () => {
  const m = computePositionMetrics([], { now: NOW });
  assert.equal(m.grossProfitLoss, null);
  assert.equal(m.entryCount, 0);
  assert.equal(m.holdingDuration, null);
});

// ── 空單（舊版把空單當多單算，開倉就被判成已平倉並顯示虛假獲利）──

test('空單開倉：賣出是建倉，仍在持倉中、沒有損益', () => {
  const m = computePositionMetrics([sell('2026-01-02', 300, 124, 53, 112)], { direction: 'short', now: NOW });
  assert.equal(m.totalShares, 300);
  assert.equal(m.avgPrice, 124);
  assert.equal(m.shouldBeClosed, false);
  assert.equal(m.grossProfitLoss, null);
  assert.equal(m.entryCount, 1);
});

test('空單回補獲利：放空價 124、回補價 110，賺 (124−110)×300', () => {
  const m = computePositionMetrics(
    [sell('2026-01-02', 300, 124, 53, 112), buy('2026-01-05', 300, 110, 47, 0)],
    { direction: 'short', now: NOW },
  );
  assert.equal(m.totalShares, 0);
  assert.equal(m.shouldBeClosed, true);
  assert.equal(m.grossProfitLoss, 4200);
  assert.equal(m.netProfitLoss, 3988); // 4,200 − 53 − 47 − 112
});

test('空單回補虧損：回補價高於放空價', () => {
  const m = computePositionMetrics(
    [sell('2026-01-02', 100, 50), buy('2026-01-05', 100, 60)],
    { direction: 'short', now: NOW },
  );
  assert.equal(m.grossProfitLoss, -1000);
});

test('空單部分回補：剩下的空單股數與放空均價不變', () => {
  const m = computePositionMetrics(
    [sell('2026-01-02', 300, 124), sell('2026-01-03', 100, 130), buy('2026-01-05', 100, 110)],
    { direction: 'short', now: NOW },
  );
  assert.equal(m.totalShares, 300);
  assert.equal(m.avgPrice, 125.5); // (300×124 + 100×130) / 400
  assert.equal(m.shouldBeClosed, false);
  assert.equal(m.entryCount, 2);
});

test('賣出手續費不影響剩餘持股的平均成本（TD-142）', () => {
  const m = computePositionMetrics(
    [buy('2026-01-02', 1000, 100, 0), sell('2026-01-10', 500, 110, 100)],
    { now: NOW },
  );
  assert.equal(m.totalShares, 500);
  assert.equal(m.avgPrice, 100);
  assert.equal(m.totalFee, 100);
});

test('分批賣出後全部平倉：淨損益仍扣掉全部手續費', () => {
  const m = computePositionMetrics(
    [buy('2026-01-02', 1000, 100, 0), sell('2026-01-10', 500, 110, 100), sell('2026-01-12', 500, 120, 100)],
    { now: NOW },
  );
  assert.equal(m.shouldBeClosed, true);
  assert.equal(m.grossProfitLoss, 15000);
  assert.equal(m.netProfitLoss, 14800);
});
