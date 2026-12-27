import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeHoldings, compareHoldings } from '../utils/reconcile.js';

const m = (o) => new Map(Object.entries(o));

test('庫存一致：全部 match', () => {
  const r = compareHoldings(m({ 2330: 1000, 2317: 500 }), m({ 2330: 1000, 2317: 500 }));
  assert.ok(r.every((i) => i.status === 'match' && i.diff === 0));
});

test('四種差異各有對應狀態與建議', () => {
  const r = Object.fromEntries(compareHoldings(
    m({ A: 1000, B: 1000, C: 500 }),
    m({ A: 700, B: 1300, D: 200 }),
  ).map((i) => [i.symbol, i]));
  assert.equal(r.A.status, 'system_more');
  assert.equal(r.A.diff, -300);
  assert.match(r.A.suggestion, /賣出 300/);
  assert.equal(r.B.status, 'broker_more');
  assert.equal(r.C.status, 'system_only');
  assert.equal(r.D.status, 'broker_only');
});

test('輸入整理：代號轉大寫、重複加總、無效列丟錯', () => {
  const map = normalizeHoldings([{ symbol: ' 00878 ', shares: '1000' }, { symbol: '00878', shares: 500 }, { symbol: 'abc', shares: 10 }]);
  assert.equal(map.get('00878'), 1500);
  assert.equal(map.get('ABC'), 10);
  assert.throws(() => normalizeHoldings([{ symbol: '2330', shares: 1.5 }]));
  assert.throws(() => normalizeHoldings([{ symbol: '', shares: 100 }]));
  assert.throws(() => normalizeHoldings([{ symbol: '2330', shares: 0 }]));
});
