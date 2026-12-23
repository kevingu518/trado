import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluatePrice } from '../services/PriceSanityService.js';

const row = { low: 371, high: 393, close: 377 };

test('價格落在當日高低區間內：不提醒', () => {
  assert.equal(evaluatePrice({ price: 380, dateIso: '2026-12-18', dayRow: row }), null);
});

test('價格打錯（1000 vs 當日 371~393）：提醒不在區間', () => {
  const r = evaluatePrice({ price: 1000, dateIso: '2026-12-18', dayRow: row });
  assert.equal(r.code, 'out_of_range');
  assert.equal(r.low, 371);
  assert.equal(r.high, 393);
});

test('略超出高低點但在容差內：不提醒', () => {
  assert.equal(evaluatePrice({ price: 393.9, dateIso: '2026-12-18', dayRow: row }), null);
});

test('週末：提醒非交易日（優先於價格判斷）', () => {
  const r = evaluatePrice({ price: 1000, dateIso: '2026-12-19', dayRow: null, refClose: { date: '2026-12-18', close: 377 } });
  assert.equal(r.code, 'non_trading_day');
});

test('平日休市：提醒非交易日', () => {
  const r = evaluatePrice({ price: 380, dateIso: '2026-10-10', holiday: true });
  assert.equal(r.code, 'non_trading_day');
});

test('當天還沒有行情：與最近收盤相差超過 10% 才提醒', () => {
  const refClose = { date: '2026-12-22', close: 378.5 };
  assert.equal(evaluatePrice({ price: 400, dateIso: '2026-12-23', refClose }), null); // +5.7%
  const r = evaluatePrice({ price: 1000, dateIso: '2026-12-23', refClose });
  assert.equal(r.code, 'far_from_close');
  assert.equal(r.refClose, 378.5);
});

test('完全沒有行情可比對：不出聲', () => {
  assert.equal(evaluatePrice({ price: 1000, dateIso: '2026-12-23' }), null);
});
