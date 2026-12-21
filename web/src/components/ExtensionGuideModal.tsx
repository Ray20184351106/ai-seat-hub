import { useState } from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
  Copy,
  FolderOpen,
  History,
  Loader2,
  Puzzle,
  RefreshCw,
  Sparkles,
  X,
  XCircle,
} from 'lucide-react';
import type {
  ExtensionCommandDTO,
  ExtensionCommandType,
  ExtensionStatusDTO,
} from '@shared/types';
import { copyToClipboard, formatDateTime } from '@/utils/format';
import { ProviderBadgeIcon } from './BrandIcons';
import { useToast } from '@/hooks/useToast';

interface ExtensionGuideModalProps {
  open: boolean;
  status: ExtensionStatusDTO | null;
  loading: boolean;
  onClose: () => void;
  onRefresh: () => void;
  onAckCommand: (commandId: string, nextStatus: 'completed' | 'dismissed') => Promise<void>;
}

const COMMAND_TYPE_META: Record<
  ExtensionCommandType,
  { label: string; badgeClass: string }
> = {
  invite_members: {
    label: '一键填表邀请',
    badgeClass:
      'border-emerald-200/80 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300',
  },
  revoke_invite: {
    label: '高亮定位撤回',
    badgeClass:
      'border-amber-200/80 bg-amber-50 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300',
  },
  remove_member: {
    label: '高亮定位移除',
    badgeClass:
      'border-rose-200/80 bg-rose-50 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300',
  },
};

function formatHeartbeatAgo(isoStr: string | null | undefined): string {
  if (!isoStr) return '暂无心跳';
  const dt = new Date(isoStr);
  if (Number.isNaN(dt.getTime())) return isoStr;
  const diffSec = Math.max(0, Math.floor((Date.now() - dt.getTime()) / 1000));
  if (diffSec < 5) return '刚刚';
  if (diffSec < 60) return `${diffSec} 秒前`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`;
  return formatDateTime(isoStr);
}

export function ExtensionGuideModal({
  open,
  status,
  loading,
  onClose,
  onRefresh,
  onAckCommand,
}: ExtensionGuideModalProps) {
  const toast = useToast();
  const [dirCopied, setDirCopied] = useState(false);
  const [urlCopied, setUrlCopied] = useState(false);
  const [busyCommandId, setBusyCommandId] = useState<string | null>(null);

  if (!open) return null;

  const connected = status?.connected ?? false;
  const extensionDir = status?.extensionDir ?? '';
  const pendingCommands: ExtensionCommandDTO[] = status?.pendingCommands ?? [];
  const recentSyncs = status?.recentSyncs ?? [];

  const handleCopyDir = async () => {
    if (!extensionDir) return;
    const ok = await copyToClipboard(extensionDir);
    if (ok) {
      setDirCopied(true);
      toast.success('已复制插件目录路径', extensionDir);
      window.setTimeout(() => setDirCopied(false), 1600);
    } else {
      toast.error('复制失败', '请手动选中上方路径复制');
    }
  };

  const handleCopyExtensionsUrl = async () => {
    const ok = await copyToClipboard('chrome://extensions');
    if (ok) {
      setUrlCopied(true);
      toast.success('已复制扩展管理页地址', 'chrome://extensions');
      window.setTimeout(() => setUrlCopied(false), 1600);
    }
  };

  const handleAck = async (cmd: ExtensionCommandDTO, nextStatus: 'completed' | 'dismissed') => {
    setBusyCommandId(cmd.id);
    try {
      await onAckCommand(cmd.id, nextStatus);
    } finally {
      setBusyCommandId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[65] flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="animate-modal-in flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-500 to-indigo-600 text-white shadow-sm">
              <Puzzle className="h-4.5 w-4.5" />
            </div>
            <div>
              <h2 className="text-[15px] font-semibold text-slate-900 dark:text-slate-100">
                Chrome 同步插件与安装引导
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                在普通 Chrome 成员页实现无损席位同步、一键填表邀请与待移除成员高亮定位
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              title="刷新插件在线状态与同步记录"
              className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50 dark:hover:bg-slate-800 dark:hover:text-slate-200"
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

        {/* Scrollable Body */}
        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          {/* 1. 连接状态卡片 */}
          <section
            className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-4 ${
              connected
                ? 'border-emerald-200/90 bg-emerald-50/60 dark:border-emerald-500/35 dark:bg-emerald-500/10'
                : 'border-slate-200/85 bg-slate-50/80 dark:border-slate-800 dark:bg-slate-800/45'
            }`}
          >
            <div className="flex items-center gap-3">
              <span className="relative flex h-3 w-3 shrink-0">
                {connected && (
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                )}
                <span
                  className={`relative inline-flex h-3 w-3 rounded-full ${
                    connected ? 'bg-emerald-500' : 'bg-slate-400 dark:bg-slate-500'
                  }`}
                />
              </span>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`text-sm font-semibold ${
                      connected
                        ? 'text-emerald-950 dark:text-emerald-200'
                        : 'text-slate-800 dark:text-slate-200'
                    }`}
                  >
                    {connected ? '插件已连接' : '未检测到插件连接'}
                  </span>
                  {connected && status?.extensionVersion && (
                    <span className="rounded-md bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[11px] font-medium text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300">
                      v{status.extensionVersion}
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                  {connected
                    ? `最近心跳：${formatHeartbeatAgo(status?.lastHeartbeatAt)} · 成员页变更将实时推送至本平台`
                    : '按下方 3 步加载扩展程序后，打开任意车队成员页即自动上线连接'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 text-xs tabular-nums">
              <span className="rounded-lg border border-slate-200/80 bg-white/90 px-2.5 py-1 font-medium text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
                待执行指令 {pendingCommands.length}
              </span>
            </div>
          </section>

          {/* 2. 本地插件目录一键复制区 */}
          <section className="rounded-2xl border border-slate-200/85 bg-white p-4 dark:border-slate-800 dark:bg-slate-900/80">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
              <FolderOpen className="h-3.5 w-3.5 text-indigo-500" />
              <span>本地插件解压目录</span>
            </div>
            <div className="mt-2.5 flex flex-col gap-2 sm:flex-row sm:items-center">
              <div
                title={extensionDir}
                className="min-w-0 flex-1 truncate rounded-xl border border-slate-200/90 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-700 select-all dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200"
              >
                {extensionDir || '正在读取插件目录路径...'}
              </div>
              <button
                type="button"
                onClick={() => void handleCopyDir()}
                disabled={!extensionDir}
                className="inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-50 dark:bg-white dark:text-slate-900 dark:hover:bg-slate-200"
              >
                {dirCopied ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-400 dark:text-emerald-600" />
                    <span>已复制路径</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    <span>一键复制目录路径</span>
                  </>
                )}
              </button>
            </div>
          </section>

          {/* 3. 三步安装引导卡片 */}
          <section className="space-y-2.5">
            <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-200">
              3 步完成 Chrome 加载（每套独立 Chrome 配置仅需加载一次）
            </h3>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <div className="rounded-xl border border-slate-200/80 bg-slate-50/60 p-3.5 dark:border-slate-800 dark:bg-slate-800/40">
                <div className="flex items-center justify-between">
                  <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-slate-900 text-xs font-bold text-white dark:bg-white dark:text-slate-900">
                    1
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopyExtensionsUrl()}
                    className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-medium text-indigo-600 hover:bg-indigo-50 dark:text-indigo-300 dark:hover:bg-indigo-500/15"
                  >
                    {urlCopied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                    <span>复制地址</span>
                  </button>
                </div>
                <div className="mt-2.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                  打开扩展管理页
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                  在独立 Chrome 地址栏输入 <code className="rounded bg-slate-200/70 px-1 font-mono text-[10px] text-slate-800 dark:bg-slate-700 dark:text-slate-200">chrome://extensions</code> 并开启右上角<strong>「开发者模式」</strong>。
                </p>
              </div>

              <div className="rounded-xl border border-slate-200/80 bg-slate-50/60 p-3.5 dark:border-slate-800 dark:bg-slate-800/40">
                <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-slate-900 text-xs font-bold text-white dark:bg-white dark:text-slate-900">
                  2
                </span>
                <div className="mt-2.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                  加载已解压扩展程序
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                  点击左上角<strong>「加载已解压的扩展程序」</strong>，粘贴上方复制的本地目录路径并确认选择即可。
                </p>
              </div>

              <div className="rounded-xl border border-slate-200/80 bg-slate-50/60 p-3.5 dark:border-slate-800 dark:bg-slate-800/40">
                <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-emerald-600 text-xs font-bold text-white">
                  3
                </span>
                <div className="mt-2.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                  成员页自动浮现助手
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                  打开 ChatGPT Team 或 Google 家庭组成员页，右下角自动弹出悬浮助手，支持<strong>无损同步席位</strong>、<strong>一键填表邀请</strong>与<strong>高亮定位</strong>。
                </p>
              </div>
            </div>
          </section>

          {/* 4. 当前待浏览器执行的指令列表 */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
                <Sparkles className="h-3.5 w-3.5 text-amber-500" />
                <span>待浏览器执行的指令</span>
                <span className="rounded-full bg-slate-100 px-1.5 py-0.2 text-[10px] tabular-nums text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                  {pendingCommands.length}
                </span>
              </div>
              <span className="text-[11px] text-slate-400 dark:text-slate-500">
                打开对应车队 Chrome 成员页时由插件自动拉取
              </span>
            </div>

            {pendingCommands.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 px-4 py-5 text-center text-xs text-slate-400 dark:border-slate-800 dark:text-slate-500">
                当前没有待浏览器执行的指令
              </div>
            ) : (
              <div className="space-y-2">
                {pendingCommands.map((cmd) => {
                  const meta = COMMAND_TYPE_META[cmd.type];
                  const isBusy = busyCommandId === cmd.id;
                  return (
                    <div
                      key={cmd.id}
                      className="flex flex-col gap-2.5 rounded-xl border border-slate-200/85 bg-white p-3 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800 dark:bg-slate-900"
                    >
                      <div className="flex min-w-0 items-start gap-2.5">
                        <ProviderBadgeIcon provider={cmd.provider} size="sm" />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`inline-flex items-center whitespace-nowrap rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${meta.badgeClass}`}
                            >
                              {meta.label}
                            </span>
                            <span className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                              {cmd.accountAlias || cmd.accountEmail}
                            </span>
                            <span className="text-[10px] tabular-nums text-slate-400">
                              {formatDateTime(cmd.createdAt)}
                            </span>
                          </div>
                          {cmd.targetEmails.length > 0 && (
                            <div className="mt-1.5 flex flex-wrap gap-1">
                              {cmd.targetEmails.map((em) => (
                                <span
                                  key={em}
                                  className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                                >
                                  {em}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleAck(cmd, 'completed')}
                          className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg bg-emerald-50 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-700 transition-colors hover:bg-emerald-100 disabled:opacity-50 dark:bg-emerald-500/15 dark:text-emerald-300 dark:hover:bg-emerald-500/25"
                        >
                          {isBusy ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <CheckCircle2 className="h-3 w-3" />
                          )}
                          <span>完成</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleAck(cmd, 'dismissed')}
                          className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-600 transition-colors hover:bg-slate-50 hover:text-rose-600 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:text-rose-400"
                        >
                          <XCircle className="h-3 w-3" />
                          <span>忽略</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* 5. 最近插件同步记录 */}
          <section className="space-y-2.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
              <History className="h-3.5 w-3.5 text-slate-400" />
              <span>最近插件同步记录</span>
              <span className="rounded-full bg-slate-100 px-1.5 py-0.2 text-[10px] tabular-nums text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                {recentSyncs.length}
              </span>
            </div>

            {recentSyncs.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 px-4 py-5 text-center text-xs text-slate-400 dark:border-slate-800 dark:text-slate-500">
                尚未收到来自 Chrome 插件的席位同步记录
              </div>
            ) : (
              <div className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200/85 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
                {recentSyncs.slice(0, 8).map((item, idx) => (
                  <div
                    key={`${item.accountId}-${item.syncedAt}-${idx}`}
                    className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <ProviderBadgeIcon provider={item.provider} size="sm" />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate font-semibold text-slate-900 dark:text-slate-100">
                            {item.accountAlias}
                          </span>
                          <span className="rounded bg-slate-100 px-1.5 py-0.2 text-[10px] text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                            {item.source === 'auto' ? '自动同步' : '手动同步'}
                          </span>
                        </div>
                        <div className="mt-0.5 text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                          已上车 <strong className="text-slate-800 dark:text-slate-200">{item.activeCount}</strong> 人 · 待接受{' '}
                          <strong className="text-amber-600 dark:text-amber-400">{item.pendingCount}</strong> 人
                          {item.removedCount > 0 ? ` · 标移除 ${item.removedCount} 人` : ''}
                          {item.seatLimitUpdated === true && typeof item.seatLimit === 'number' ? (
                            <span className="font-medium text-emerald-600 dark:text-emerald-400">
                              {` · 上限同步为 ${item.seatLimit} 席`}
                            </span>
                          ) : null}
                          {(item.reservedSeatsUpdated === true ||
                            (typeof item.reservedSeats === 'number' && item.reservedSeats > 0)) &&
                          typeof item.reservedSeats === 'number' ? (
                            <span className="font-medium text-slate-600 dark:text-slate-300">
                              {` · 暂留 ${item.reservedSeats} 席(不可用)`}
                            </span>
                          ) : null}
                        </div>
                      </div>
                    </div>

                    <span className="inline-flex shrink-0 items-center gap-1 text-[11px] tabular-nums text-slate-400 dark:text-slate-500">
                      <Clock className="h-3 w-3" />
                      <span>{formatDateTime(item.syncedAt)}</span>
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end border-t border-slate-100 bg-slate-50/70 px-6 py-3 dark:border-slate-800 dark:bg-slate-900/95">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-slate-200 bg-white px-4 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            关闭
          </button>
        </div>
      </div>
    </div>
  );
}
