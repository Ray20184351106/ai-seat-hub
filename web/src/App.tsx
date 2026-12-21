import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Database,
  ExternalLink,
  LayoutDashboard,
  Menu,
  Moon,
  Puzzle,
  ScrollText,
  Sun,
  Users,
  X,
  Zap,
} from 'lucide-react';
import type {
  AccountDTO,
  AutomationTaskDTO,
  DashboardSummaryDTO,
  ExtensionCommandDTO,
  ExtensionHeartbeatDTO,
  ExtensionRecentSyncDTO,
  ExtensionStatusDTO,
  MemberExpiryFilter,
  SeatMemberDTO,
} from '@shared/types';
import { api } from '@/lib/api';
import { useTheme } from '@/hooks/useTheme';
import { ToastProvider, useToast } from '@/hooks/useToast';
import { useTotpCodes } from '@/hooks/useTotpCodes';
import { useAutomation } from '@/hooks/useAutomation';
import { AUTOMATION_ACTION_LABEL, copyToClipboard } from '@/utils/format';
import { AppLogoMark } from '@/components/BrandIcons';
import { ToastViewport } from '@/components/ToastViewport';
import { HumanVerificationBanner } from '@/components/HumanVerificationBanner';
import { AccountDrawer, type AccountDrawerPreset } from '@/components/AccountDrawer';
import { MemberDetailModal } from '@/components/MemberDetailModal';
import { InviteModal, type InviteModalInitialState } from '@/components/InviteModal';
import { AutomationDrawer } from '@/components/AutomationDrawer';
import { BackupModal } from '@/components/BackupModal';
import { BatchImportAccountsModal } from '@/components/BatchImportAccountsModal';
import { ConfirmModal } from '@/components/ConfirmModal';
import { ExtensionGuideModal } from '@/components/ExtensionGuideModal';
import { DashboardPage } from '@/pages/DashboardPage';
import { AccountsPage } from '@/pages/AccountsPage';
import { MembersPage } from '@/pages/MembersPage';

type NavTab = 'dashboard' | 'accounts' | 'members';

const PAGE_META: Record<NavTab, { title: string; subtitle: string }> = {
  dashboard: {
    title: '总览与车队席位',
    subtitle: '可视化查看所有 ChatGPT Team 与 Google 家庭组空位、实时 2FA 与成员槽位',
  },
  accounts: {
    title: '全部账号库',
    subtitle: '统一管理车队主号与独立账号凭证、2FA 动态码、到期日与独立代理',
  },
  members: {
    title: '成员与到期管理',
    subtitle: '跨车队秒查客户位置，集中处理超期未下车、即将到期与待接受邀请',
  },
};

function AppShell() {
  const { theme, toggleTheme } = useTheme();
  const toast = useToast();

  // 导航状态
  const [activeNav, setActiveNav] = useState<NavTab>('dashboard');
  const [membersTab, setMembersTab] = useState<MemberExpiryFilter>('overdue');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // 核心业务数据
  const [summary, setSummary] = useState<DashboardSummaryDTO | null>(null);
  const [accounts, setAccounts] = useState<AccountDTO[]>([]);
  const [loadingData, setLoadingData] = useState(true);
  const [backendConnected, setBackendConnected] = useState<boolean | null>(null);
  const [refreshVersion, setRefreshVersion] = useState(0);

  // 弹窗与抽屉状态
  const [accountDrawerOpen, setAccountDrawerOpen] = useState(false);
  const [editingAccount, setEditingAccount] = useState<AccountDTO | null>(null);
  const [accountPreset, setAccountPreset] = useState<AccountDrawerPreset | null>(null);

  const [memberModalOpen, setMemberModalOpen] = useState(false);
  const [editingMember, setEditingMember] = useState<SeatMemberDTO | null>(null);
  const [editingMemberAccount, setEditingMemberAccount] = useState<AccountDTO | null>(null);

  const [inviteModalOpen, setInviteModalOpen] = useState(false);
  const [inviteInitialState, setInviteInitialState] = useState<InviteModalInitialState | null>(
    null,
  );

  const [automationDrawerOpen, setAutomationDrawerOpen] = useState(false);
  const [backupModalOpen, setBackupModalOpen] = useState(false);
  const [batchImportModalOpen, setBatchImportModalOpen] = useState(false);
  const [extensionModalOpen, setExtensionModalOpen] = useState(false);
  const [extensionStatus, setExtensionStatus] = useState<ExtensionStatusDTO | null>(null);
  const [extensionLoading, setExtensionLoading] = useState(false);

  // 二次确认弹窗状态
  const [deletingAccount, setDeletingAccount] = useState<AccountDTO | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);

  const [lockedAccountWarning, setLockedAccountWarning] = useState<AccountDTO | null>(null);
  const [quickRevokeTarget, setQuickRevokeTarget] = useState<{
    member: SeatMemberDTO;
    account: AccountDTO;
  } | null>(null);
  const [quickRevokeBusy, setQuickRevokeBusy] = useState(false);

  const [batchSyncing, setBatchSyncing] = useState(false);

  // 数据拉取
  const loadCoreData = useCallback(async (silent = false) => {
    if (!silent) setLoadingData(true);
    try {
      const [summaryRes, accountsRes] = await Promise.all([
        api.getDashboardSummary(),
        api.listAccounts(),
      ]);
      setSummary(summaryRes);
      setAccounts(accountsRes);
      setBackendConnected(true);
    } catch (err) {
      setBackendConnected(false);
      if (!silent) {
        toast.error(
          '无法连接本地服务',
          err instanceof Error ? err.message : '请确认后端服务已在 3845 端口运行',
        );
      }
    } finally {
      if (!silent) setLoadingData(false);
    }
  }, [toast]);

  const triggerGlobalRefresh = useCallback(() => {
    setRefreshVersion((v) => v + 1);
    void loadCoreData(true);
  }, [loadCoreData]);

  const loadExtensionStatus = useCallback(async (showSpinner = false) => {
    if (showSpinner) setExtensionLoading(true);
    try {
      const res = await api.getExtensionStatus();
      setExtensionStatus(res);
    } catch {
      // Ignore transient startup failure
    } finally {
      if (showSpinner) setExtensionLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCoreData(false);
    void loadExtensionStatus(false);
  }, [loadCoreData, loadExtensionStatus]);

  // 轻量 30s 刷新插件心跳在线状态 + 切回标签页/窗口立即同步
  useEffect(() => {
    const timer = window.setInterval(() => {
      void loadExtensionStatus(false);
    }, 30_000);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void loadExtensionStatus(false);
      }
    };
    const handleFocus = () => {
      void loadExtensionStatus(false);
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('focus', handleFocus);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('focus', handleFocus);
    };
  }, [loadExtensionStatus]);

  useEffect(() => {
    if (extensionModalOpen) {
      void loadExtensionStatus(true);
    }
  }, [extensionModalOpen, loadExtensionStatus]);

  // 实时 2FA 动态码
  const { totpMap, refreshTotp } = useTotpCodes(refreshVersion);

  // 实时 Chrome 直达日志 SSE
  const handleTaskSettled = useCallback(
    (task: AutomationTaskDTO) => {
      const label = `${task.accountAlias || task.accountEmail} · ${AUTOMATION_ACTION_LABEL[task.action]}`;
      if (task.status === 'failed') {
        toast.error('打开专属 Chrome 失败', task.stepMessage || label);
      }
      triggerGlobalRefresh();
    },
    [toast, triggerGlobalRefresh],
  );

  const handleTaskWaiting = useCallback(
    (task: AutomationTaskDTO) => {
      toast.warning(
        '需要人工协助确认',
        `${task.accountAlias || task.accountEmail}：${task.waitingReason || '请在弹出的 Google Chrome 窗口完成操作后点击继续'}`,
      );
    },
    [toast],
  );

  const handleExtensionSync = useCallback(
    (payload: ExtensionRecentSyncDTO) => {
      triggerGlobalRefresh();
      setExtensionStatus((prev) =>
        prev
          ? {
              ...prev,
              connected: true,
              lastHeartbeatAt: payload.syncedAt,
              recentSyncs: [payload, ...prev.recentSyncs].slice(0, 20),
            }
          : prev,
      );
      void loadExtensionStatus(false);

      const label = payload.accountAlias || '目标车队';
      const limitSuffix =
        payload.seatLimitUpdated === true && typeof payload.seatLimit === 'number'
          ? ` · 上限已同步为 ${payload.seatLimit} 席`
          : '';
      const reservedSuffix =
        (payload.reservedSeatsUpdated === true ||
          (typeof payload.reservedSeats === 'number' && payload.reservedSeats > 0)) &&
        typeof payload.reservedSeats === 'number'
          ? ` · 暂留 ${payload.reservedSeats} 席(不可用)`
          : '';
      toast.success(
        `插件已同步「${label}」`,
        `已上车 ${payload.activeCount} 人、待接受 ${payload.pendingCount} 人${
          payload.removedCount > 0 ? `、标记移除 ${payload.removedCount} 人` : ''
        }${limitSuffix}${reservedSuffix}`,
      );
    },
    [triggerGlobalRefresh, loadExtensionStatus, toast],
  );

  const handleExtensionCommand = useCallback(
    (cmd: ExtensionCommandDTO) => {
      setExtensionStatus((prev) => {
        if (!prev) return prev;
        const isPending = cmd.status === 'pending' || cmd.status === 'delivered';
        const filtered = prev.pendingCommands.filter((item) => item.id !== cmd.id);
        const nextCommands = isPending ? [cmd, ...filtered] : filtered;
        return {
          ...prev,
          pendingCommands: nextCommands,
          pendingCommandsCount: nextCommands.length,
        };
      });
      void loadExtensionStatus(false);
    },
    [loadExtensionStatus],
  );

  const handleExtensionHeartbeat = useCallback(
    (payload: ExtensionHeartbeatDTO) => {
      setExtensionStatus((prev) =>
        prev
          ? {
              ...prev,
              connected: payload.connected,
              lastHeartbeatAt: payload.lastHeartbeatAt,
              extensionVersion: payload.extensionVersion ?? prev.extensionVersion,
            }
          : {
              extensionDir: '',
              connected: payload.connected,
              lastHeartbeatAt: payload.lastHeartbeatAt,
              extensionVersion: payload.extensionVersion,
              pendingCommandsCount: 0,
              pendingCommands: [],
              recentSyncs: [],
            },
      );
      void loadExtensionStatus(false);
    },
    [loadExtensionStatus],
  );

  const {
    tasks,
    logs,
    sseConnected,
    loading: automationLoading,
    waitingTasks,
    activeTasks,
    refreshAutomation,
    continueTask,
    cancelTask,
  } = useAutomation({
    onTaskSettled: handleTaskSettled,
    onTaskWaiting: handleTaskWaiting,
    onExtensionSync: handleExtensionSync,
    onExtensionCommand: handleExtensionCommand,
    onExtensionHeartbeat: handleExtensionHeartbeat,
  });

  const handleAckExtensionCommand = async (
    commandId: string,
    nextStatus: 'completed' | 'dismissed',
  ) => {
    try {
      await api.ackExtensionCommand(commandId, nextStatus);
      toast.success(nextStatus === 'completed' ? '指令已标记完成' : '已忽略该指令');
      await loadExtensionStatus(false);
    } catch (err) {
      toast.error('更新指令状态失败', err instanceof Error ? err.message : '请稍后重试');
    }
  };

  // 派生集合
  const accountsById = useMemo(() => {
    const map = new Map<string, AccountDTO>();
    for (const acc of accounts) {
      map.set(acc.id, acc);
    }
    return map;
  }, [accounts]);

  const seatHostAccounts = useMemo(
    () => accounts.filter((acc) => acc.isSeatHost),
    [accounts],
  );

  const syncingAccountIds = useMemo(() => {
    const set = new Set<string>();
    for (const t of activeTasks) {
      if (t.action === 'sync_seats') {
        set.add(t.accountId);
      }
    }
    return set;
  }, [activeTasks]);

  // 操作处理器
  const handleOpenNewAccount = (preset?: AccountDrawerPreset) => {
    setEditingAccount(null);
    setAccountPreset(preset ?? null);
    setAccountDrawerOpen(true);
  };

  const handleEditAccount = (account: AccountDTO) => {
    setEditingAccount(account);
    setAccountPreset(null);
    setAccountDrawerOpen(true);
  };

  const handleConfirmDeleteAccount = async () => {
    if (!deletingAccount) return;
    setDeletingBusy(true);
    try {
      await api.deleteAccount(deletingAccount.id);
      toast.success('账号已删除', deletingAccount.alias || deletingAccount.email);
      setDeletingAccount(null);
      triggerGlobalRefresh();
    } catch (err) {
      toast.error('删除账号失败', err instanceof Error ? err.message : '请稍后重试');
    } finally {
      setDeletingBusy(false);
    }
  };

  const notifyChromeLaunch = async (
    launchedTasks: AutomationTaskDTO[],
    defaultTitle: string,
    defaultDescription: string,
  ) => {
    const setupTask = launchedTasks.find((t) => t.needsExtensionSetup === true);
    const extDir =
      setupTask?.extensionDir?.trim() || extensionStatus?.extensionDir?.trim() || '';
    if (setupTask && extDir) {
      const copied = await copyToClipboard(extDir);
      toast.success(
        copied
          ? '已打开专属 Chrome 与 chrome://extensions，并自动复制插件路径（粘贴加载一次后该号永久生效）'
          : '已打开专属 Chrome 与 chrome://extensions（请在同步插件页复制路径加载）',
        extDir,
      );
      return;
    }
    toast.success(defaultTitle, defaultDescription);
  };

  const handleOpenLogin = async (account: AccountDTO) => {
    try {
      const task = await api.openAccountLogin(account.id);
      await notifyChromeLaunch(
        [task],
        '已打开专属 Google Chrome',
        `${account.alias || account.email} · 独立配置目录防串号`,
      );
    } catch (err) {
      toast.error('打开专属 Chrome 失败', err instanceof Error ? err.message : '请稍后重试');
    }
  };

  const handleSyncSingleAccount = async (account: AccountDTO) => {
    try {
      const res = await api.syncAccountSeats([account.id]);
      await notifyChromeLaunch(
        res.tasks ?? [],
        '已打开专属 Chrome 直达官方成员页',
        `${account.alias || account.email} · 请核对成员与席位状态`,
      );
    } catch (err) {
      toast.error('打开官方成员页失败', err instanceof Error ? err.message : '请稍后重试');
    }
  };

  const handleBatchSyncAllFleets = async () => {
    if (seatHostAccounts.length === 0) {
      toast.warning('暂无可打开核对的车队主号', '请先添加 ChatGPT Team 或 Google 家庭组主号');
      return;
    }
    setBatchSyncing(true);
    try {
      const ids = seatHostAccounts.map((a) => a.id);
      const res = await api.syncAccountSeats(ids);
      await notifyChromeLaunch(
        res.tasks ?? [],
        `已依次启动 ${ids.length} 辆车队专属 Chrome`,
        '将逐个打开对应官方成员页核对，详见右上角「直达日志」',
      );
    } catch (err) {
      toast.error('批量打开核对失败', err instanceof Error ? err.message : '请稍后重试');
    } finally {
      setBatchSyncing(false);
    }
  };

  const handleOpenSmartInvite = () => {
    setInviteInitialState({ mode: 'smart' });
    setInviteModalOpen(true);
  };

  const handleInviteForAccount = (account: AccountDTO) => {
    setInviteInitialState({
      mode: 'direct',
      accountId: account.id,
      provider: account.provider,
    });
    setInviteModalOpen(true);
  };

  const handleSelectMember = (member: SeatMemberDTO, account?: AccountDTO) => {
    setEditingMember(member);
    setEditingMemberAccount(account ?? accountsById.get(member.accountId) ?? null);
    setMemberModalOpen(true);
  };

  const handleAddManualMember = () => {
    setEditingMember(null);
    setEditingMemberAccount(null);
    setMemberModalOpen(true);
  };

  const handleQuickRevokeAuto = async () => {
    if (!quickRevokeTarget) return;
    setQuickRevokeBusy(true);
    try {
      const copied = await copyToClipboard(quickRevokeTarget.member.memberEmail);
      await api.revokeInvite(quickRevokeTarget.account.id, quickRevokeTarget.member.memberEmail);
      toast.success(
        copied ? '已复制邮箱并打开专属 Chrome' : '已打开专属 Chrome',
        `请在官方成员页确认撤回 ${quickRevokeTarget.member.memberEmail}，本地台账已同步释放空位`,
      );
      setQuickRevokeTarget(null);
      triggerGlobalRefresh();
    } catch (err) {
      toast.error('打开专属 Chrome 失败', err instanceof Error ? err.message : '请稍后重试');
    } finally {
      setQuickRevokeBusy(false);
    }
  };

  const handleQuickRevokeLocal = async () => {
    if (!quickRevokeTarget) return;
    setQuickRevokeBusy(true);
    try {
      await api.deleteMember(quickRevokeTarget.member.id);
      toast.success(
        '已仅更新本地台账',
        `${quickRevokeTarget.member.memberEmail} 已撤回并释放空位`,
      );
      setQuickRevokeTarget(null);
      triggerGlobalRefresh();
    } catch (err) {
      toast.error('更新本地台账失败', err instanceof Error ? err.message : '请稍后重试');
    } finally {
      setQuickRevokeBusy(false);
    }
  };

  const overdueCount = summary?.overdueMembers ?? 0;
  const expiringCount = summary?.expiringMembers7d ?? 0;

  const navItems: {
    id: NavTab;
    label: string;
    icon: typeof LayoutDashboard;
    badge?: { text: string; tone: 'rose' | 'amber' | 'slate' };
  }[] = [
    {
      id: 'dashboard',
      label: '总览与车队席位',
      icon: LayoutDashboard,
      badge:
        seatHostAccounts.length > 0
          ? { text: String(seatHostAccounts.length), tone: 'slate' }
          : undefined,
    },
    {
      id: 'accounts',
      label: '全部账号库',
      icon: Database,
      badge:
        accounts.length > 0
          ? { text: String(accounts.length), tone: 'slate' }
          : undefined,
    },
    {
      id: 'members',
      label: '成员与到期管理',
      icon: Users,
      badge:
        overdueCount > 0
          ? { text: `${overdueCount} 超期`, tone: 'rose' }
          : expiringCount > 0
            ? { text: `${expiringCount} 临期`, tone: 'amber' }
            : undefined,
    },
  ];

  const renderSidebarContent = () => (
    <div className="flex h-full flex-col">
      {/* Logo */}
      <div className="flex h-16 items-center justify-between border-b border-slate-200/70 px-4 dark:border-slate-800/80">
        <div className="flex items-center gap-2.5">
          <AppLogoMark className="h-9 w-9" />
          <div className="min-w-0">
            <div className="truncate text-[15px] font-bold tracking-tight text-slate-900 dark:text-white">
              AI 席位管家
            </div>
            <div className="truncate text-[11px] text-slate-400 dark:text-slate-500">
              GPT &amp; Gemini 调度台
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 lg:hidden dark:hover:bg-slate-800 dark:hover:text-slate-200"
        >
          <X className="h-4.5 w-4.5" />
        </button>
      </div>

      {/* 3 Core Navs */}
      <nav className="flex-1 space-y-1 px-3 py-4">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = activeNav === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setActiveNav(item.id);
                setMobileMenuOpen(false);
              }}
              className={`group flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-[13px] font-medium transition-all ${
                active
                  ? 'bg-slate-900 text-white shadow-xs dark:bg-white dark:text-slate-900'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/70 dark:hover:text-slate-100'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <Icon
                  className={`h-4 w-4 ${
                    active
                      ? 'text-current'
                      : 'text-slate-400 group-hover:text-slate-700 dark:group-hover:text-slate-200'
                  }`}
                />
                <span>{item.label}</span>
              </span>
              {item.badge && (
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${
                    item.badge.tone === 'rose'
                      ? active
                        ? 'bg-rose-500 text-white'
                        : 'bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300'
                      : item.badge.tone === 'amber'
                        ? active
                          ? 'bg-amber-500 text-white'
                          : 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300'
                        : active
                          ? 'bg-white/20 text-current dark:bg-slate-900/15'
                          : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
                  }`}
                >
                  {item.badge.text}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* 底部预警角标卡片与服务状态 */}
      <div className="space-y-2.5 border-t border-slate-200/70 p-3 dark:border-slate-800/80">
        {overdueCount > 0 || expiringCount > 0 ? (
          <button
            type="button"
            onClick={() => {
              setMembersTab(overdueCount > 0 ? 'overdue' : 'expiring7d');
              setActiveNav('members');
              setMobileMenuOpen(false);
            }}
            className={`w-full rounded-xl border p-3 text-left transition-colors ${
              overdueCount > 0
                ? 'border-rose-200/90 bg-rose-50/80 hover:bg-rose-50 dark:border-rose-500/35 dark:bg-rose-500/10 dark:hover:bg-rose-500/15'
                : 'border-amber-200/90 bg-amber-50/80 hover:bg-amber-50 dark:border-amber-500/35 dark:bg-amber-500/10 dark:hover:bg-amber-500/15'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span
                className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                  overdueCount > 0
                    ? 'text-rose-700 dark:text-rose-300'
                    : 'text-amber-800 dark:text-amber-300'
                }`}
              >
                <AlertTriangle className="h-3.5 w-3.5" />
                <span>待处理到期预警</span>
              </span>
              <span
                className={`rounded-full px-1.5 py-0.2 text-[10px] font-bold text-white tabular-nums ${
                  overdueCount > 0 ? 'bg-rose-600' : 'bg-amber-500'
                }`}
              >
                {overdueCount + expiringCount}
              </span>
            </div>
            <p className="mt-1 text-[11px] text-slate-600 tabular-nums dark:text-slate-300">
              {overdueCount > 0 ? `已超期 ${overdueCount} 人` : ''}
              {overdueCount > 0 && expiringCount > 0 ? ' · ' : ''}
              {expiringCount > 0 ? `7 天内到期 ${expiringCount} 人` : ''}
            </p>
          </button>
        ) : (
          <div className="flex items-center gap-2 rounded-xl border border-slate-200/70 bg-slate-50/80 px-3 py-2.5 text-[11px] text-slate-500 dark:border-slate-800 dark:bg-slate-800/40 dark:text-slate-400">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
            <span>暂无超期或临期成员</span>
          </div>
        )}

        <div className="flex items-center justify-between px-1 text-[11px] text-slate-400 dark:text-slate-500">
          <span className="inline-flex items-center gap-1.5">
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                backendConnected === false
                  ? 'bg-rose-500'
                  : backendConnected === true
                    ? 'bg-emerald-500'
                    : 'bg-slate-400'
              }`}
            />
            <span>
              {backendConnected === false ? '本地服务未连接' : '本地加密服务在线'}
            </span>
          </span>
          <span className="tabular-nums">v1.0</span>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* 桌面端固定左侧导航栏 */}
      <aside className="hidden w-60 shrink-0 border-r border-slate-200/80 bg-white lg:fixed lg:inset-y-0 lg:left-0 lg:block dark:border-slate-800/80 dark:bg-slate-900">
        {renderSidebarContent()}
      </aside>

      {/* 移动端折叠导航抽屉 */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-50 flex bg-slate-950/45 backdrop-blur-[2px] lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        >
          <aside
            className="h-full w-64 bg-white shadow-2xl dark:bg-slate-900"
            onClick={(e) => e.stopPropagation()}
          >
            {renderSidebarContent()}
          </aside>
        </div>
      )}

      {/* 右侧主区域 */}
      <div className="flex min-w-0 flex-1 flex-col lg:pl-60">
        {/* 顶部操作栏 */}
        <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/85 backdrop-blur-md dark:border-slate-800/80 dark:bg-slate-900/85">
          <div className="mx-auto flex h-16 max-w-[1600px] items-center justify-between gap-3 px-4 sm:px-6">
            <div className="flex min-w-0 items-center gap-3">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="打开菜单"
                className="rounded-xl border border-slate-200 bg-white p-2 text-slate-600 hover:bg-slate-50 lg:hidden dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <Menu className="h-4.5 w-4.5" />
              </button>
              <div className="min-w-0">
                <h1 className="truncate text-base font-semibold tracking-tight text-slate-900 dark:text-white">
                  {PAGE_META[activeNav].title}
                </h1>
                <p className="hidden truncate text-xs text-slate-500 xl:block dark:text-slate-400">
                  {PAGE_META[activeNav].subtitle}
                </p>
              </div>
            </div>

            {/* 全局快捷操作按钮组 */}
            <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
              <button
                type="button"
                onClick={handleOpenSmartInvite}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl bg-gradient-to-r from-emerald-600 via-teal-600 to-indigo-600 px-3 py-2 text-xs font-semibold text-white shadow-sm shadow-emerald-600/20 transition-all hover:brightness-110 sm:px-3.5"
              >
                <Zap className="h-3.5 w-3.5 shrink-0" />
                <span>智能选车邀请</span>
              </button>

              <button
                type="button"
                onClick={() => void handleBatchSyncAllFleets()}
                disabled={batchSyncing}
                title="依次打开全部车队主号专属独立 Chrome 窗口直达官方成员页核对"
                className="hidden items-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-200/90 bg-white px-2.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-60 sm:inline-flex xl:px-3 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                <ExternalLink className={`h-3.5 w-3.5 shrink-0 ${batchSyncing ? 'animate-pulse text-blue-500' : ''}`} />
                <span className="hidden xl:inline">批量打开核对</span>
              </button>

              <button
                type="button"
                onClick={() => setExtensionModalOpen(true)}
                title={
                  extensionStatus?.connected
                    ? `Chrome 同步插件已连接（v${extensionStatus.extensionVersion || '1.0.0'}）`
                    : '查看 Chrome 同步插件安装引导与待执行指令'
                }
                className={`relative inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl border px-2.5 py-2 text-xs font-medium transition-colors xl:px-3 ${
                  extensionStatus?.connected
                    ? 'border-emerald-200/90 bg-emerald-50/75 text-emerald-800 hover:bg-emerald-50 dark:border-emerald-500/35 dark:bg-emerald-500/12 dark:text-emerald-200 dark:hover:bg-emerald-500/20'
                    : 'border-slate-200/90 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                <span
                  className={`h-2 w-2 shrink-0 rounded-full ${
                    extensionStatus?.connected
                      ? 'bg-emerald-500'
                      : 'bg-slate-300 dark:bg-slate-600'
                  }`}
                />
                <Puzzle className="h-3.5 w-3.5 shrink-0" />
                <span className="hidden md:inline">同步插件</span>
                {(extensionStatus?.pendingCommandsCount ?? 0) > 0 && (
                  <span className="rounded-full bg-amber-500 px-1.5 py-0.2 text-[10px] font-bold tabular-nums text-white">
                    {extensionStatus?.pendingCommandsCount}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => setAutomationDrawerOpen(true)}
                title="打开 Chrome 直达与操作审计日志"
                className={`relative inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl border px-2.5 py-2 text-xs font-medium transition-colors xl:px-3 ${
                  waitingTasks.length > 0
                    ? 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 dark:border-amber-500/45 dark:bg-amber-500/15 dark:text-amber-200'
                    : activeTasks.length > 0
                      ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-200'
                      : 'border-slate-200/90 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                <ScrollText className="h-3.5 w-3.5 shrink-0" />
                <span className="hidden md:inline">直达日志</span>
                {(waitingTasks.length > 0 || activeTasks.length > 0) && (
                  <>
                    <span className="rounded-full bg-current/15 px-1.5 py-0.2 text-[10px] font-bold tabular-nums">
                      {waitingTasks.length > 0 ? waitingTasks.length : activeTasks.length}
                    </span>
                    <span className="absolute -top-1 -right-1 flex h-2.5 w-2.5">
                      <span
                        className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-75 ${
                          waitingTasks.length > 0 ? 'bg-rose-500' : 'bg-emerald-500'
                        }`}
                      />
                      <span
                        className={`relative inline-flex h-2.5 w-2.5 rounded-full ${
                          waitingTasks.length > 0 ? 'bg-rose-500' : 'bg-emerald-500'
                        }`}
                      />
                    </span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => setBackupModalOpen(true)}
                title="备份导出 / 导入"
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200/90 bg-white px-2.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                <Archive className="h-3.5 w-3.5" />
                <span className="hidden xl:inline">备份</span>
              </button>

              <button
                type="button"
                onClick={toggleTheme}
                title={theme === 'dark' ? '切换为清爽浅色模式' : '切换为深色护眼模式'}
                className="inline-flex h-8.5 w-8.5 items-center justify-center rounded-xl border border-slate-200/90 bg-white text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700 dark:hover:text-white"
              >
                {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </button>
            </div>
          </div>
        </header>

        {/* 人机协同验证高亮横幅 */}
        <HumanVerificationBanner
          waitingTasks={waitingTasks}
          accountsById={accountsById}
          totpMap={totpMap}
          onContinueTask={continueTask}
          onCancelTask={cancelTask}
          onOpenDrawer={() => setAutomationDrawerOpen(true)}
        />

        {/* 主内容区域 */}
        <main className="mx-auto w-full max-w-[1600px] flex-1 px-4 py-5 sm:px-6 sm:py-6">
          {activeNav === 'dashboard' && (
            <DashboardPage
              summary={summary}
              accounts={accounts}
              totpMap={totpMap}
              syncingAccountIds={syncingAccountIds}
              loading={loadingData}
              onNavigateAccounts={() => setActiveNav('accounts')}
              onNavigateMembers={(tab) => {
                if (tab) setMembersTab(tab);
                setActiveNav('members');
              }}
              onOpenNewAccount={(preset) => handleOpenNewAccount(preset)}
              onBatchImport={() => setBatchImportModalOpen(true)}
              onEditAccount={handleEditAccount}
              onOpenBackup={() => setBackupModalOpen(true)}
              onInviteForAccount={handleInviteForAccount}
              onSyncAccount={(acc) => void handleSyncSingleAccount(acc)}
              onOpenLogin={(acc) => void handleOpenLogin(acc)}
              onSelectMember={(member, account) => handleSelectMember(member, account)}
              onQuickRevokePending={(member, account) =>
                setQuickRevokeTarget({ member, account })
              }
              onFullLockClick={(account) => setLockedAccountWarning(account)}
            />
          )}

          {activeNav === 'accounts' && (
            <AccountsPage
              accounts={accounts}
              totpMap={totpMap}
              syncingAccountIds={syncingAccountIds}
              onAddAccount={() => handleOpenNewAccount()}
              onBatchImport={() => setBatchImportModalOpen(true)}
              onEditAccount={handleEditAccount}
              onDeleteAccount={(acc) => setDeletingAccount(acc)}
              onSyncAccount={(acc) => void handleSyncSingleAccount(acc)}
              onOpenLogin={(acc) => void handleOpenLogin(acc)}
            />
          )}

          {activeNav === 'members' && (
            <MembersPage
              initialTab={membersTab}
              refreshVersion={refreshVersion}
              accountsById={accountsById}
              onAddManualMember={handleAddManualMember}
              onEditMember={(member) => handleSelectMember(member)}
              onDataChanged={triggerGlobalRefresh}
              onAutomationTriggered={triggerGlobalRefresh}
            />
          )}
        </main>
      </div>

      {/* 全局抽屉与弹窗 */}
      <AccountDrawer
        open={accountDrawerOpen}
        editingAccount={editingAccount}
        preset={accountPreset}
        onClose={() => setAccountDrawerOpen(false)}
        onSaved={() => {
          triggerGlobalRefresh();
          void refreshTotp();
        }}
      />

      <MemberDetailModal
        open={memberModalOpen}
        member={editingMember}
        account={editingMemberAccount}
        seatHostAccounts={seatHostAccounts}
        onClose={() => setMemberModalOpen(false)}
        onSaved={triggerGlobalRefresh}
      />

      <InviteModal
        open={inviteModalOpen}
        initialState={inviteInitialState}
        seatHostAccounts={seatHostAccounts}
        onClose={() => setInviteModalOpen(false)}
        onSuccess={() => {
          triggerGlobalRefresh();
        }}
      />

      <AutomationDrawer
        open={automationDrawerOpen}
        tasks={tasks}
        logs={logs}
        sseConnected={sseConnected}
        loading={automationLoading}
        accountsById={accountsById}
        totpMap={totpMap}
        onClose={() => setAutomationDrawerOpen(false)}
        onRefresh={() => void refreshAutomation()}
        onContinueTask={continueTask}
        onCancelTask={cancelTask}
      />

      <BackupModal
        open={backupModalOpen}
        onClose={() => setBackupModalOpen(false)}
        onImported={() => {
          triggerGlobalRefresh();
          void refreshTotp();
        }}
      />

      <BatchImportAccountsModal
        open={batchImportModalOpen}
        onClose={() => setBatchImportModalOpen(false)}
        onImported={() => {
          triggerGlobalRefresh();
          void refreshTotp();
        }}
      />

      <ExtensionGuideModal
        open={extensionModalOpen}
        status={extensionStatus}
        loading={extensionLoading}
        onClose={() => setExtensionModalOpen(false)}
        onRefresh={() => void loadExtensionStatus(true)}
        onAckCommand={handleAckExtensionCommand}
      />

      {/* 删除账号二次确认 */}
      <ConfirmModal
        open={Boolean(deletingAccount)}
        title="确认删除此账号？"
        description={
          deletingAccount
            ? `即将永久删除账号「${deletingAccount.alias || deletingAccount.email}」（${deletingAccount.email}）及其关联的本地席位成员台账。此操作不可撤销（不影响官方远端账号，也不会自动删除已导出备份）。`
            : ''
        }
        confirmLabel="确认删除"
        tone="danger"
        loading={deletingBusy}
        onClose={() => setDeletingAccount(null)}
        onConfirm={() => void handleConfirmDeleteAccount()}
      />

      {/* 满载防超发保护锁态提醒 */}
      <ConfirmModal
        open={Boolean(lockedAccountWarning)}
        title="防超发保护已锁定该车队"
        description={
          lockedAccountWarning
            ? `车队「${lockedAccountWarning.alias || lockedAccountWarning.email}」当前已占 ${lockedAccountWarning.activeSeatCount} 席、待接受 ${lockedAccountWarning.pendingSeatCount} 席${
                lockedAccountWarning.reservedSeats > 0
                  ? `、官方暂留不可用 ${lockedAccountWarning.reservedSeats} 席`
                  : ''
              }，已达到设定上限 ${lockedAccountWarning.seatLimit} 席（实际可用 0 席）。\n\n继续强行发送邀请可能会触发官方按额外席位自动扣费（如 ChatGPT Team 超额计费）。建议先移除超期成员、等待暂留释放或主动调高席位上限。`
            : ''
        }
        tone="warning"
        cancelLabel="暂不操作"
        secondaryAction={
          lockedAccountWarning
            ? {
                label: '去调整席位上限',
                onClick: () => {
                  const acc = lockedAccountWarning;
                  setLockedAccountWarning(null);
                  handleEditAccount(acc);
                },
              }
            : undefined
        }
        confirmLabel="知晓风险，强制进入邀请"
        onClose={() => setLockedAccountWarning(null)}
        onConfirm={() => {
          if (!lockedAccountWarning) return;
          const acc = lockedAccountWarning;
          setLockedAccountWarning(null);
          handleInviteForAccount(acc);
        }}
      />

      {/* 卡片待接受槽位快捷撤回双模式选择 */}
      <ConfirmModal
        open={Boolean(quickRevokeTarget)}
        title="撤回待接受邀请"
        description={
          quickRevokeTarget
            ? `车队「${quickRevokeTarget.account.alias || quickRevokeTarget.account.email}」中的待接受邮箱：${quickRevokeTarget.member.memberEmail}。\n\n你可以自动复制邮箱并打开该主号专属独立 Chrome 直达官方成员页撤回（同时释放本地空位），或仅更新本地台账。`
            : ''
        }
        tone="warning"
        loading={quickRevokeBusy}
        cancelLabel="取消"
        secondaryAction={{
          label: '仅更新本地台账',
          onClick: () => void handleQuickRevokeLocal(),
        }}
        confirmLabel="复制邮箱 + 打开专属 Chrome（同步更新台账）"
        onClose={() => setQuickRevokeTarget(null)}
        onConfirm={() => void handleQuickRevokeAuto()}
      />

      {/* 全局 Toast 提示容器 */}
      <ToastViewport />
    </div>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <AppShell />
    </ToastProvider>
  );
}
