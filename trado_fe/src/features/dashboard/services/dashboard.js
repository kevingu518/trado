import { getDashboardApi, getDashboardOverviewApi } from '@api/api_dashboard';
import { transformDashboard, transformDashboardOverview } from './dashboardDTO';

export const dashboardService = {
  /**
   * 取得 Dashboard 所有資料（單一聚合 API）
   * @param {string} [from]    - 起始日 YYYY-MM-DD，未給則從帳號第一筆活動起
   * @param {string} benchmark - 比較基準：TAIEX（加權指數）| 0050（元大台灣50）
   */
  async fetchDashboard(from, benchmark) {
    const data = await getDashboardApi({ from, benchmark });
    return transformDashboard(data);
  },

  /**
   * 首屏：今日資產 / 今日績效 / 風險總覽（TD-118）
   * 只有 benchmark 會影響結果；期間切換不重打這支
   */
  async fetchOverview(benchmark) {
    const data = await getDashboardOverviewApi({ benchmark });
    return transformDashboardOverview(data);
  },
};
