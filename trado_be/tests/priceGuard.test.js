import test from 'node:test';
import assert from 'node:assert/strict';
import { dropInvalidPrices } from '../services/EquityService.js';

test('收盤價為 0、負數、NaN 的列會被丟掉（暫停交易日不能把持股市值歸零）', () => {
  const rows = [
    { date: '2026-06-09', close: 2155 },
    { date: '2026-06-10', close: 0 },
    { date: '2026-06-11', close: -1 },
    { date: '2026-06-12', close: Number.NaN },
    { date: '2026-06-15', close: 2160 },
  ];
  assert.deepEqual(dropInvalidPrices(rows).map((r) => r.date), ['2026-06-09', '2026-06-15']);
});
