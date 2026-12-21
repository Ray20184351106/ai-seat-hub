import { ArrowRight, FileSpreadsheet, Lock, ShieldCheck, Upload, Zap } from 'lucide-react';
import { AppLogoMark, ChatGptMark, GeminiMark } from './BrandIcons';

interface EmptyStateGuideProps {
  onAddChatGptTeam: () => void;
  onAddGoogleFamily: () => void;
  onBatchImport: () => void;
  onOpenBackup: () => void;
}

export function EmptyStateGuide({
  onAddChatGptTeam,
  onAddGoogleFamily,
  onBatchImport,
  onOpenBackup,
}: EmptyStateGuideProps) {
  return (
    <div className="mx-auto my-6 max-w-3xl rounded-3xl border border-slate-200/85 bg-white p-8 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:p-10">
      <div className="flex flex-col items-center text-center">
        <AppLogoMark className="h-14 w-14 shadow-md" />
        <h2 className="mt-5 text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100 sm:text-2xl">
          欢迎使用 AI 席位管家
        </h2>
        <p className="mt-2 max-w-xl text-sm leading-relaxed text-slate-500 dark:text-slate-400">
          一站式纳管 ChatGPT Team 车队、Google 家庭组与独立账号。本地 AES-256 加密存储密码与实时 2FA，独立 Google Chrome 一键直达防串号，搭配席位可视化与防超发台账，添加你的第一个主号即可开始调度。
        </p>

        <div className="mt-6 flex flex-wrap items-center justify-center gap-4 text-xs text-slate-500 dark:text-slate-400">
          <span className="inline-flex items-center gap-1.5">
            <Lock className="h-3.5 w-3.5 text-emerald-500" />
            <span>本地加密凭证 + 实时 2FA</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="h-3.5 w-3.5 text-indigo-500" />
            <span>独立 Google Chrome 一键直达</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Zap className="h-3.5 w-3.5 text-amber-500" />
            <span>席位可视化与防超发台账</span>
          </span>
        </div>
      </div>

      <div className="mt-8 grid grid-cols-1 gap-3.5 sm:grid-cols-3">
        <button
          type="button"
          onClick={onAddChatGptTeam}
          className="group flex flex-col items-start rounded-2xl border border-emerald-200/80 bg-emerald-50/45 p-4 text-left transition-all hover:-translate-y-0.5 hover:border-emerald-300 hover:bg-emerald-50 hover:shadow-sm dark:border-emerald-500/25 dark:bg-emerald-500/8 dark:hover:border-emerald-500/45 dark:hover:bg-emerald-500/15"
        >
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-600 dark:bg-emerald-500/20 dark:text-emerald-300">
            <ChatGptMark className="h-5 w-5" />
          </div>
          <h3 className="mt-3.5 text-sm font-semibold text-slate-900 dark:text-slate-100">
            添加 ChatGPT Team
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            默认 5 席位上限 + 防超发保护，可视化管理车队成员
          </p>
          <span className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
            <span>立即创建</span>
            <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
          </span>
        </button>

        <button
          type="button"
          onClick={onAddGoogleFamily}
          className="group flex flex-col items-start rounded-2xl border border-indigo-200/80 bg-indigo-50/45 p-4 text-left transition-all hover:-translate-y-0.5 hover:border-indigo-300 hover:bg-indigo-50 hover:shadow-sm dark:border-indigo-500/25 dark:bg-indigo-500/8 dark:hover:border-indigo-500/45 dark:hover:bg-indigo-500/15"
        >
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-600 dark:bg-indigo-500/20 dark:text-indigo-300">
            <GeminiMark className="h-5 w-5" />
          </div>
          <h3 className="mt-3.5 text-sm font-semibold text-slate-900 dark:text-slate-100">
            添加 Google 家庭组
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            默认 6 席位上限，独立 Chrome 隔离目录与自定义代理
          </p>
          <span className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-indigo-700 dark:text-indigo-300">
            <span>立即创建</span>
            <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
          </span>
        </button>

        <button
          type="button"
          onClick={onOpenBackup}
          className="group flex flex-col items-start rounded-2xl border border-slate-200/90 bg-slate-50/70 p-4 text-left transition-all hover:-translate-y-0.5 hover:border-slate-300 hover:bg-slate-50 hover:shadow-sm dark:border-slate-700/80 dark:bg-slate-800/50 dark:hover:border-slate-600 dark:hover:bg-slate-800"
        >
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-200/80 text-slate-700 dark:bg-slate-700 dark:text-slate-200">
            <Upload className="h-5 w-5" />
          </div>
          <h3 className="mt-3.5 text-sm font-semibold text-slate-900 dark:text-slate-100">
            导入 JSON 备份
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            从已有备份文件一键恢复全部主号、密码、2FA 与成员台账
          </p>
          <span className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-slate-700 dark:text-slate-200">
            <span>选择备份文件</span>
            <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
          </span>
        </button>
      </div>
      <div className="mt-5 flex justify-center">
        <button
          type="button"
          onClick={onBatchImport}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200/90 bg-slate-50/80 px-4 py-2 text-xs font-medium text-slate-600 transition-colors hover:border-slate-300 hover:bg-slate-100 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white"
        >
          <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
          <span>已有 ---- 格式多行账号文本？点击批量粘贴导入</span>
          <ArrowRight className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
