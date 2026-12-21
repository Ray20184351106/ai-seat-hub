import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Loader2,
  XCircle,
} from 'lucide-react';
import type { AccountDTO, AutomationTaskDTO, TotpCodeDTO } from '@shared/types';
import { AUTOMATION_ACTION_LABEL } from '@/utils/format';
import { PasswordPill } from './PasswordPill';
import { TotpPill } from './TotpPill';
import { useToast } from '@/hooks/useToast';

interface HumanVerificationBannerProps {
  waitingTasks: AutomationTaskDTO[];
  accountsById: Map<string, AccountDTO>;
  totpMap: Record<string, TotpCodeDTO>;
  onContinueTask: (taskId: string) => Promise<AutomationTaskDTO>;
  onCancelTask: (taskId: string) => Promise<AutomationTaskDTO>;
  onOpenDrawer: () => void;
}

export function HumanVerificationBanner({
  waitingTasks,
  accountsById,
  totpMap,
  onContinueTask,
  onCancelTask,
  onOpenDrawer,
}: HumanVerificationBannerProps) {
  const toast = useToast();
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);

  if (waitingTasks.length === 0) return null;

  const task = waitingTasks[0];
  const account = accountsById.get(task.accountId);
  const totp = totpMap[task.accountId] ?? null;

  const handleContinue = async () => {
    setBusyTaskId(task.id);
    try {
      await onContinueTask(task.id);
      toast.success('已通知任务继续执行', `${task.accountAlias || task.accountEmail}`);
    } catch (err) {
      toast.error('继续执行失败', err instanceof Error ? err.message : '请稍后重试');
    } finally {
      setBusyTaskId(null);
    }
  };

  const handleCancel = async () => {
    setBusyTaskId(task.id);
    try {
      await onCancelTask(task.id);
      toast.info('已取消当前自动化任务');
    } catch (err) {
      toast.error('取消任务失败', err instanceof Error ? err.message : '请稍后重试');
    } finally {
      setBusyTaskId(null);
    }
  };

  return (
    <div className="border-b border-amber-200/90 bg-gradient-to-r from-amber-50 via-orange-50/80 to-amber-50 px-4 py-3 dark:border-amber-500/30 dark:from-amber-950/55 dark:via-orange-950/40 dark:to-amber-950/55 sm:px-6">
      <div className="mx-auto flex max-w-[1600px] flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <div className="relative mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-600 ring-1 ring-amber-500/30 dark:bg-amber-500/20 dark:text-amber-300">
            <AlertTriangle className="h-4.5 w-4.5" />
            <span className="absolute -top-1 -right-1 flex h-2.5 w-2.5">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-500 opacity-75" />
              <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-amber-500" />
            </span>
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[13px] font-semibold text-amber-950 dark:text-amber-100">
                等待人工协同验证
              </span>
              <span className="rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[11px] font-medium text-amber-800 dark:bg-amber-500/20 dark:text-amber-200">
                {AUTOMATION_ACTION_LABEL[task.action]}
              </span>
              <span className="truncate text-xs font-medium text-amber-900/80 dark:text-amber-200/90">
                {task.accountAlias ? `${task.accountAlias} · ` : ''}
                {task.accountEmail}
              </span>
              {waitingTasks.length > 1 && (
                <span className="rounded-full bg-amber-600 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                  共 {waitingTasks.length} 个待验证
                </span>
              )}
            </div>
            <p className="mt-1 text-xs leading-relaxed text-amber-900/85 dark:text-amber-200/85">
              {task.waitingReason || task.stepMessage || '请在弹出的 Google Chrome 窗口中完成登录或验证，然后点击右侧按钮继续。'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 lg:shrink-0">
          <PasswordPill
            accountId={task.accountId}
            hasPassword={account ? account.hasPassword : true}
            size="sm"
            label="密码"
          />
          <TotpPill
            totp={totp}
            hasTotp={account ? account.hasTotp : Boolean(totp)}
            size="sm"
            label="2FA"
          />
          <div className="mx-0.5 hidden h-5 w-px bg-amber-300/70 sm:block dark:bg-amber-500/30" />
          <button
            type="button"
            onClick={handleContinue}
            disabled={busyTaskId === task.id}
            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-emerald-700 disabled:opacity-60 dark:bg-emerald-500 dark:hover:bg-emerald-400 dark:text-slate-950"
          >
            {busyTaskId === task.id ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <CheckCircle2 className="h-3.5 w-3.5" />
            )}
            <span>我已完成验证，继续执行</span>
          </button>
          <button
            type="button"
            onClick={handleCancel}
            disabled={busyTaskId === task.id}
            className="inline-flex items-center gap-1 rounded-xl border border-amber-300/90 bg-white/85 px-2.5 py-1.5 text-xs font-medium text-amber-900 transition-colors hover:bg-white disabled:opacity-60 dark:border-amber-500/40 dark:bg-slate-900/80 dark:text-amber-200 dark:hover:bg-slate-900"
          >
            <XCircle className="h-3.5 w-3.5" />
            <span>取消任务</span>
          </button>
          <button
            type="button"
            onClick={onOpenDrawer}
            title="打开直达日志查看完整记录"
            className="inline-flex items-center gap-1 rounded-xl px-2 py-1.5 text-xs font-medium text-amber-800 transition-colors hover:bg-amber-500/15 dark:text-amber-300"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">详情</span>
          </button>
        </div>
      </div>
    </div>
  );
}
