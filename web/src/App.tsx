import { useEffect, useState } from 'react';
import type { DashboardSummaryDTO } from '@shared/types';
import { api } from './lib/api';

export default function App() {
  const [summary, setSummary] = useState<DashboardSummaryDTO | null>(null);

  useEffect(() => {
    api
      .getDashboardSummary()
      .then(setSummary)
      .catch(() => setSummary(null));
  }, []);

  return (
    <div className="flex min-h-screen items-center justify-center p-8">
      <div className="max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <h1 className="text-lg font-semibold">AI 席位管家</h1>
        <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
          前端基础脚手架已就绪，等待界面模块接入。
        </p>
        {summary && (
          <p className="mt-3 text-xs text-emerald-600 dark:text-emerald-400">
            已连接后端：共 {summary.totalAccounts} 个账号，剩余 {summary.totalFreeSeats} 个空位。
          </p>
        )}
      </div>
    </div>
  );
}
