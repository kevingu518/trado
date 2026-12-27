import { useCallback, useEffect, useState } from 'react';
import { accountAPI } from '../api';

/** 對帳狀態：久未記錄天數、已對帳到哪天、股價缺漏 */
export const useReconciliationStatus = () => {
  const [status, setStatus] = useState(null);

  const refresh = useCallback(async () => {
    try {
      setStatus(await accountAPI.getReconciliationStatus());
    } catch {
      setStatus(null); // 對帳提示是輔助資訊，失敗時不打擾使用者
    }
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  return { status, refresh };
};
