import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateFee, calculateTax, FEE_RATE, MIN_FEE, TAX_RATE, DAY_TRADE_TAX_RATE } from '../utils/feeCalculator.js';

test('費率常數：手續費 0.1425%、最低 20 元、證交稅 0.3%、當沖 0.15%', () => {
  assert.equal(FEE_RATE, 0.001425);
  assert.equal(MIN_FEE, 20);
  assert.equal(TAX_RATE, 0.003);
  assert.equal(DAY_TRADE_TAX_RATE, 0.0015);
});

test('手續費：成交金額 × 0.1425%，四捨五入到整數', () => {
  assert.equal(calculateFee(1000, 100), 143); // 100,000 × 0.001425 = 142.5 → 143
  assert.equal(calculateFee(2000, 377), 1074); // 754,000 × 0.001425 = 1074.45
});

test('手續費：低於 20 元一律收 20（零股、小額）', () => {
  assert.equal(calculateFee(100, 50), 20); // 5,000 × 0.001425 = 7.125
  assert.equal(calculateFee(1, 10), 20);
});

test('手續費：折扣率乘在費率上，折扣後仍要套最低 20 元', () => {
  assert.equal(calculateFee(1000, 100, 0.6), 86); // 142.5 × 0.6 = 85.5 → 86
  assert.equal(calculateFee(100, 100, 0.28), 20); // 14.25 × 0.28 = 3.99 → 最低 20
});

test('手續費：價格可以是字串（資料庫 Decimal 轉出來的）', () => {
  assert.equal(calculateFee(1000, '100'), 143);
});

test('證交稅：賣出金額 × 0.3%；當沖減半 0.15%', () => {
  assert.equal(calculateTax(1000, 100), 300);
  assert.equal(calculateTax(1000, 100, true), 150);
});

test('證交稅：沒有最低金額，小額會算成 0', () => {
  assert.equal(calculateTax(1, 10), 0); // 10 × 0.003 = 0.03 → 0
});
