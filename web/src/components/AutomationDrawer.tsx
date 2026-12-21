import { useState } from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  History,
  Loader2,
  RefreshCw,
  Terminal,
  Wifi,
  WifiOff,
  X,
  XCircle,
} from 'lucide-react';
import type {
  AccountDTO,
  AutomationAuditLogDTO,
  AutomationTaskDTO,
  TotpCodeDTO,
} from '@shared/types';
import {
  AUTOMATION_ACTION_LABEL,
  AUTOMATION_STATUS_META,
  formatDateTime,
} from '@/utils/format';
import { ProviderBadgeIcon } from './BrandIcons';
import { PasswordPill } from './PasswordPill';
import { TotpPill } from './TotpPill';
import { useToast } from '@/hooks/useToast';

interface AutomationDrawerProps {
  open: boolean;
  tasks: AutomationTaskDTO[];
  logs: AutomationAuditLogDTO[];
  sseConnected: boolean;
  loading: boolean;
  accountsById: Map<string, AccountDTO>;
  totpMap: Record<string, TotpCodeDTO>;
  onClose: () => void;
  onRefresh: () => void;
  onContinueTask: (taskId: string) => Promise<AutomationTaskDTO>;
  onCancelTask: (taskId: string) => Promise<AutomationTaskDTO>;
}

export function AutomationDrawer({
  open,
  tasks,
  logs,
  sseConnected,
  loading,
  accountsById,
  totpMap,
  onClose,
  onRefresh,
  onContinueTask,
  onCancelTask,
}: AutomationDrawerProps) {
  const toast = useToast();
  const [activeTab, setActiveTab] = useState<'queue' | 'history'>('queue');
  const [expandedTaskIds, setExpandedTaskIds] = useState<Record<string, boolean>>({});
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);

  if (!open) return null;

  const activeCount = tasks.filter(
    (t) => t.status === 'queued' || t.status === 'running' || t.status === 'waiting_user',
  ).length;

  const isExpanded = (task: AutomationTaskDTO) => {
    if (expandedTaskIds[task.id] !== undefined) return expandedTaskIds[task.id];
    return task.status === 'running' || task.status === 'waiting_user' || task.status === 'failed';
  };

  const toggleExpand = (taskId: string, current: boolean) => {
    setExpandedTaskIds((prev) => ({ ...prev, [taskId]: !current }));
  };

  const handleContinue = async (task: AutomationTaskDTO) => {
    setBusyTaskId(task.id);
    try {
      await onContinueTask(task.id);
      toast.success('已继续执行任务', task.accountAlias || task.accountEmail);
    } catch (err) {
      toast.error('继续执行失败', err instanceof Error ? err.message : '请稍后重试');
    } finally {
      setBusyTaskId(null);
    }
  };

  const handleCancel = async (task: AutomationTaskDTO) => {
    setBusyTaskId(task.id);
    try {
      await onCancelTask(task.id);
      toast.info('已取消任务', task.accountAlias || task.accountEmail);
    } catch (err) {
      toast.error('取消任务失败', err instanceof Error ? err.message : '请稍后重试');
    } finally {
      setBusyTaskId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[65] flex justify-end bg-slate-950/40 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="animate-drawer-in flex h-full w-full max-w-xl flex-col border-l border-slate-200/90 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-900 text-white dark:bg-slate-800 dark:text-slate-100">
              <Bot className="h-4.5 w-4.5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-[15px] font-semibold text-slate-900 dark:text-slate-100">
                  Chrome 直达与操作日志
                </h2>
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                    sseConnected
                      ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
                      : 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300'
                  }`}
                >
                  {sseConnected ? (
                    <Wifi className="h-2.5 w-2.5" />
                  ) : (
                    <WifiOff className="h-2.5 w-2.5" />
                  )}
                  <span>{sseConnected ? '实时推流中' : '重连中'}</span>
                </span>
              </div>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                每个主号使用独立 Google Chrome 配置目录隔离防串号，一键直达官方成员页并留存审计记录
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              title="刷新任务与历史日志"
              className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            >
              <X className="h-4.5 w-4.5" />
            </button>
          </div>
        </div>

        {/* Tab Bar */}
        <div className="flex items-center gap-1 border-b border-slate-100 px-5 pt-2.5 dark:border-slate-800">
          <button
            type="button"
            onClick={() => setActiveTab('queue')}
            className={`inline-flex items-center gap-1.5 border-b-2 px-3 pb-2.5 text-xs font-semibold transition-colors ${
              activeTab === 'queue'
                ? 'border-slate-900 text-slate-900 dark:border-white dark:text-white'
                : 'border-transparent text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <Terminal className="h-3.5 w-3.5" />
            <span>本次直达记录</span>
            <span className="rounded-full bg-slate-100 px-1.5 py-0.2 text-[10px] tabular-nums text-slate-600 dark:bg-slate-800 dark:text-slate-300">
              {activeCount > 0 ? `${activeCount} 进行中 / ${tasks.length}` : tasks.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('history')}
            className={`inline-flex items-center gap-1.5 border-b-2 px-3 pb-2.5 text-xs font-semibold transition-colors ${
              activeTab === 'history'
                ? 'border-slate-900 text-slate-900 dark:border-white dark:text-white'
                : 'border-transparent text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <History className="h-3.5 w-3.5" />
            <span>历史审计日志</span>
            <span className="rounded-full bg-slate-100 px-1.5 py-0.2 text-[10px] tabular-nums text-slate-600 dark:bg-slate-800 dark:text-slate-300">
              {logs.length}
            </span>
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-5">
          {activeTab === 'queue' ? (
            tasks.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-200 py-14 text-center dark:border-slate-800">
                <Bot className="h-8 w-8 text-slate-300 dark:text-slate-600" />
                <p className="mt-3 text-sm font-medium text-slate-600 dark:text-slate-300">
                  本次会话暂无 Chrome 直达记录
                </p>
                <p className="mt-1 text-xs text-slate-400 dark:text-slate-500">
                  点击卡片上的「打开 Chrome」「成员页」或「智能选车邀请」后会在此展示步骤日志
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {tasks.map((task) => {
                  const statusMeta = AUTOMATION_STATUS_META[task.status];
                  const expanded = isExpanded(task);
                  const account = accountsById.get(task.accountId);
                  const totp = totpMap[task.accountId] ?? null;
                  const canCancel =
                    task.status === 'queued' ||
                    task.status === 'running' ||
                    task.status === 'waiting_user';

                  return (
                    <div
                      key={task.id}
                      className={`overflow-hidden rounded-2xl border transition-colors ${
                        task.status === 'waiting_user'
                          ? 'border-amber-300 bg-amber-50/40 dark:border-amber-500/45 dark:bg-amber-950/20'
                          : 'border-slate-200/85 bg-white dark:border-slate-800 dark:bg-slate-900'
                      }`}
                    >
                      <div className="p-3.5">
                        <div className="flex items-start justify-between gap-2.5">
                          <div className="flex min-w-0 items-start gap-2.5">
                            <ProviderBadgeIcon provider={task.provider} size="sm" />
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                                  {AUTOMATION_ACTION_LABEL[task.action]}
                                </span>
                                <span
                                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${statusMeta.badgeClass}`}
                                >
                                  {task.status === 'running' && (
                                    <Loader2 className="h-2.5 w-2.5 animate-spin" />
                                  )}
                                  <span>{statusMeta.label}</span>
                                </span>
                              </div>
                              <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
                                {task.accountAlias ? `${task.accountAlias} · ` : ''}
                                {task.accountEmail}
                              </p>
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-1">
                            {canCancel && (
                              <button
                                type="button"
                                onClick={() => void handleCancel(task)}
                                disabled={busyTaskId === task.id}
                                className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 transition-colors hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                              >
                                取消
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => toggleExpand(task.id, expanded)}
                              className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                            >
                              {expanded ? (
                                <ChevronUp className="h-4 w-4" />
                              ) : (
                                <ChevronDown className="h-4 w-4" />
                              )}
                            </button>
                          </div>
                        </div>

                        <p className="mt-2 text-xs text-slate-700 dark:text-slate-300">
                          {task.stepMessage}
                        </p>

                        {task.targetEmails.length > 0 && (
                          <div className="mt-2 flex flex-wrap gap-1">
                            {task.targetEmails.map((em) => (
                              <span
                                key={em}
                                className="rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                              >
                                {em}
                              </span>
                            ))}
                          </div>
                        )}

                        {/* 等待人工验证内嵌协同卡片 */}
                        {task.status === 'waiting_user' && (
                          <div className="mt-3 rounded-xl border border-amber-200/90 bg-white/90 p-3 dark:border-amber-500/35 dark:bg-slate-900/90">
                            <div className="flex items-start gap-2 text-xs text-amber-900 dark:text-amber-200">
                              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
                              <span>
                                {task.waitingReason || '请在弹出的 Google Chrome 窗口完成操作后点击继续。'}
                              </span>
                            </div>

                            <div className="mt-2.5 flex flex-wrap items-center gap-2">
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
                            </div>

                            <div className="mt-3 flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                onClick={() => void handleContinue(task)}
                                disabled={busyTaskId === task.id}
                                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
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
                                onClick={() => void handleCancel(task)}
                                disabled={busyTaskId === task.id}
                                className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                              >
                                <XCircle className="h-3.5 w-3.5" />
                                <span>取消任务</span>
                              </button>
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Live Logs */}
                      {expanded && (
                        <div className="border-t border-slate-100 bg-slate-950 px-3.5 py-2.5 font-mono text-[11px] leading-relaxed text-slate-300 dark:border-slate-800">
                          {task.logs.length === 0 ? (
                            <div className="text-slate-500">等待日志输出...</div>
                          ) : (
                            <div className="max-h-48 space-y-1 overflow-y-auto">
                              {task.logs.map((entry, idx) => (
                                <div key={`${entry.timestamp}-${idx}`} className="flex gap-2">
                                  <span className="shrink-0 text-slate-500 tabular-nums">
                                    {formatDateTime(entry.timestamp).slice(6)}
                                  </span>
                                  <span
                                    className={
                                      entry.level === 'error'
                                        ? 'text-rose-400'
                                        : entry.level === 'warn'
                                          ? 'text-amber-300'
                                          : entry.level === 'success'
                                            ? 'text-emerald-400'
                                            : 'text-slate-200'
                                    }
                                  >
                                    {entry.message}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )
          ) : logs.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-200 py-14 text-center dark:border-slate-800">
              <History className="h-8 w-8 text-slate-300 dark:text-slate-600" />
              <p className="mt-3 text-sm font-medium text-slate-600 dark:text-slate-300">
                暂无历史审计记录
              </p>
              <p className="mt-1 text-xs text-slate-400 dark:text-slate-500">
                每次打开专属 Chrome、发邀请、撤回或移除操作都会持久归档于此
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {logs.map((log) => {
                const statusMeta = AUTOMATION_STATUS_META[log.status];
                return (
                  <div
                    key={log.id}
                    className="rounded-xl border border-slate-200/80 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {AUTOMATION_ACTION_LABEL[log.action]}
                        </span>
                        <span
                          className={`rounded-full border px-1.5 py-0.2 text-[10px] font-medium ${statusMeta.badgeClass}`}
                        >
                          {statusMeta.label}
                        </span>
                        {(log.accountAlias || log.accountEmail) && (
                          <span className="text-xs text-slate-500 dark:text-slate-400">
                            {log.accountAlias || log.accountEmail}
                          </span>
                        )}
                      </div>
                      <span className="shrink-0 text-[11px] text-slate-400 tabular-nums">
                        {formatDateTime(log.createdAt)}
                      </span>
                    </div>
                    <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-300">
                      {log.summary}
                    </p>
                    {log.targetEmails.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1">
                        {log.targetEmails.map((em) => (
                          <span
                            key={em}
                            className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                          >
                            {em}
                          </span>
                        ))}
                      </div>
                    )}
                    {log.details && (
                      <p className="mt-1.5 rounded-lg bg-slate-50 px-2.5 py-1.5 text-[11px] leading-relaxed text-slate-500 dark:bg-slate-800/60 dark:text-slate-400">
                        {log.details}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
