import cron from 'node-cron';
import AccountService from '../services/AccountService.js';

// 每週一至週五 16:30（收盤價 job 後）為所有活躍用戶建立每日快照。
// 原本 14:30 跑在 16:00 抓價之前，快照其實是用前一天的收盤價估的。
// 休市日與抓價失敗時由 createDailySnapshotsForAllUsers 內部檢查跳過。
cron.schedule('30 16 * * 1-5', async () => {
  console.log('[SnapshotJob] Running daily snapshot job...');
  try {
    await AccountService.createDailySnapshotsForAllUsers();
  } catch (err) {
    console.error('[SnapshotJob] Failed:', err.message);
  }
}, {
  timezone: 'Asia/Taipei',
});

console.log('[SnapshotJob] Scheduled: weekdays at 16:30 (Asia/Taipei)');
