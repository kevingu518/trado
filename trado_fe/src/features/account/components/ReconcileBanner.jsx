import React from 'react';
import { Alert, Button } from 'antd';

/**
 * 久未記錄提示：距離最後一筆記錄超過門檻天數且還有持股時顯示，
 * 券商端發生的賣出、配息、入金系統不會知道，數字可能已經偏離實際。
 */
const ReconcileBanner = ({ status, onReconcile, style }) => {
  if (!status?.isStale) return null;
  const gaps = status.priceGaps || [];
  return (
    <Alert
      type="warning"
      showIcon
      style={style}
      message={`已 ${status.daysSinceActivity} 天沒有新記錄（最後一筆：${status.lastActivityDate}）`}
      description={
        <span>
          這段期間券商端的賣出、配息、入金系統不會自動知道，持股與現金可能已和實際不同。
          建議用券商庫存對帳一次。
          {gaps.length > 0 && ` 另外有 ${gaps.length} 檔持股缺收盤價（最多缺 ${Math.max(...gaps.map((g) => g.missingDays))} 個交易日），績效曲線會用最後成交價估算。`}
        </span>
      }
      action={onReconcile ? <Button size="small" type="primary" onClick={onReconcile}>去對帳</Button> : null}
    />
  );
};

export default ReconcileBanner;
