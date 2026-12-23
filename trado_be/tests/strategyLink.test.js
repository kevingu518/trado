import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTradeWhere } from '../utils/tradeFilter.js';

test('策略篩選只看 Trade.strategyId', () => {
  const where = buildTradeWhere('u1', { strategy: 's1' });
  assert.equal(where.strategyId, 's1');
  assert.equal(where.OR, undefined);
});

test('沒帶策略時不加條件', () => {
  const where = buildTradeWhere('u1');
  assert.equal('strategyId' in where, false);
});
