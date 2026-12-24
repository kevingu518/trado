/**
 * 依成交紀錄重算每筆 Trade 的統計欄位（持股、均價、損益…），並列出與資料庫儲存值的差異（TD-143）
 *
 * 用法：
 *   node prisma/scripts/recomputeTradeStats.js                  只列出差異，不寫入
 *   node prisma/scripts/recomputeTradeStats.js --apply          先把舊值備份成 JSON，再寫入
 *   node prisma/scripts/recomputeTradeStats.js --user=<userId>  只處理單一使用者
 *
 * 只更新統計欄位，不改 status / closedAt；狀態與計算結果不一致的交易只會列出提醒。
 */
import 'dotenv/config';
import fs from 'node:fs';
import prisma from '../../config/database.js';
import { computePositionMetrics } from '../../utils/tradeMetrics.js';

const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? null;
const apply = process.argv.includes('--apply');

const num = (v) => (v === null || v === undefined ? null : Number(v));
const FIELDS = ['totalShares', 'avgPrice', 'avgSellPrice', 'totalValue', 'totalFee', 'totalTax', 'entryCount', 'holdingDuration', 'grossProfitLoss', 'netProfitLoss'];

const where = { ...(arg('user') && { userId: arg('user') }) };
const trades = await prisma.trade.findMany({ where, orderBy: { createdAt: 'asc' } });

const changes = [];
const statusWarnings = [];
for (const t of trades) {
  const adjustments = await prisma.positionAdjustment.findMany({
    where: { tradeId: t.id, deletedAt: null },
    orderBy: { timestamp: 'asc' },
  });
  if (adjustments.length === 0) continue;

  const m = computePositionMetrics(adjustments, { direction: t.direction, closedAt: t.closedAt });
  const next = {
    totalShares: m.totalShares > 0 ? m.totalShares : null,
    avgPrice: m.avgPrice || null,
    avgSellPrice: m.avgSellPrice,
    totalValue: m.totalValue || null,
    totalFee: m.totalFee > 0 ? m.totalFee : null,
    totalTax: m.totalTax > 0 ? m.totalTax : null,
    entryCount: m.entryCount,
    holdingDuration: m.holdingDuration,
    grossProfitLoss: m.grossProfitLoss,
    netProfitLoss: m.netProfitLoss,
  };
  const diff = {};
  for (const f of FIELDS) {
    // 持有天數對仍持有中的交易會隨「現在」變動，不算差異
    if (f === 'holdingDuration' && t.status !== 'closed') continue;
    if (num(t[f]) !== num(next[f])) diff[f] = { before: num(t[f]), after: num(next[f]) };
  }
  if (m.shouldBeClosed !== (t.status === 'closed')) {
    statusWarnings.push(`${t.symbol ?? t.id} (${t.id}) status=${t.status} 但計算結果 ${m.shouldBeClosed ? '應已平倉' : '仍有持股'}`);
  }
  if (Object.keys(diff).length) changes.push({ id: t.id, symbol: t.symbol ?? '', status: t.status, diff, before: Object.fromEntries(FIELDS.map((f) => [f, t[f]])), next });
}

console.log(`共 ${trades.length} 筆交易，${changes.length} 筆統計值需要更新`);
for (const c of changes) {
  console.log(`\n${c.symbol} [${c.status}] ${c.id}`);
  for (const [f, v] of Object.entries(c.diff)) console.log(`  ${f}: ${v.before} → ${v.after}`);
}
if (statusWarnings.length) {
  console.log('\n狀態與計算結果不一致（不會被這支腳本修改）：');
  statusWarnings.forEach((w) => console.log(`  ${w}`));
}

if (!apply) {
  console.log('\n（未寫入。確認後加 --apply 執行）');
} else if (changes.length) {
  const file = `${process.env.BACKUP_DIR || '/private/tmp'}/trade_stats_backup_${Date.now()}.json`;
  fs.writeFileSync(file, JSON.stringify(changes.map((c) => ({ id: c.id, before: c.before })), null, 2));
  console.log(`\n舊值已備份：${file}`);
  for (const c of changes) await prisma.trade.update({ where: { id: c.id }, data: c.next });
  console.log(`已更新 ${changes.length} 筆`);
}
await prisma.$disconnect();
