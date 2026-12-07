import DashboardService from '../services/DashboardService.js';
import DashboardOverviewService from '../services/DashboardOverviewService.js';
import { DEFAULT_BENCHMARK, isBenchmark } from '../utils/benchmarks.js';

const dashboardController = {
  async getDashboard(req, res) {
    const { from, benchmark } = req.query;
    // 只接受白名單裡的基準，避免把任意字串帶進查價
    const bench = isBenchmark(benchmark) ? benchmark : DEFAULT_BENCHMARK;
    const data = await DashboardService.getDashboardData(
      req.user.id,
      /^\d{4}-\d{2}-\d{2}$/.test(from) ? from : undefined,
      bench,
    );
    res.json({ success: true, data });
  },

  /** 首屏：今日資產 / 今日績效 / 風險總覽（TD-118） */
  async getOverview(req, res) {
    const { benchmark } = req.query;
    const bench = isBenchmark(benchmark) ? benchmark : DEFAULT_BENCHMARK;
    const data = await DashboardOverviewService.getOverview(req.user.id, { benchmark: bench });
    res.json({ success: true, data });
  },
};

export default dashboardController;
