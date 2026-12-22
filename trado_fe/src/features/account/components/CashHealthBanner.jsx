import React from 'react';
import { Alert, Button } from 'antd';
import { usePrivacy } from '@/contexts/PrivacyContext';

const fmt = (n) => Number(n).toLocaleString();

/**
 * 現金曾經變負的提示。
 * 沒有融資卻出現負現金，最常見的原因是買進資金的入金沒有登記，
 * 這會讓總資產被壓低、報酬與回撤被放大，所以在資金與儀表板頁都提醒。
 */
const CashHealthBanner = ({ health, onFix, style }) => {
  const { mask } = usePrivacy();
  if (!health?.hasIssue) return null;

  return (
    <Alert
      type="warning"
      showIcon
      style={style}
      message={`現金自 ${health.firstNegativeDate} 起出現負數，最低 NT$ ${mask(fmt(health.minCash))}`}
      description={
        <span>
          如果沒有使用融資，通常是買進資金的入金沒有登記，總資產、報酬與最大回撤都會因此失真。
          建議在 {health.suggestedDate} 補登入金 NT$ {mask(fmt(health.suggestedDeposit))}，
          補完後最低現金會剛好為 0；實際金額請以券商轉帳紀錄為準。
        </span>
      }
      action={
        onFix ? (
          <Button size="small" type="primary" onClick={onFix} style={{ borderRadius: 4 }}>
            補登入金
          </Button>
        ) : null
      }
    />
  );
};

export default CashHealthBanner;
