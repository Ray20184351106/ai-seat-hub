import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Armchair,
  CalendarClock,
  Check,
  Copy,
  ExternalLink,
  Layers,
  LayoutGrid,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  Table2,
  Upload,
  UserPlus,
  Users,
} from 'lucide-react';
import type {
  AccountDTO,
  DashboardSummaryDTO,
  MemberExpiryFilter,
  SeatMemberDTO,
  TotpCodeDTO,
} from '@shared/types';
import {
  PLAN_META,
  SESSION_STATUS_META,
  copyToClipboard,
  formatExpiryBadge,
  formatProxyLabel,
  getEmailPrefix,
} from '@/utils/format';
import { ProviderBadgeIcon } from '@/components/BrandIcons';
import { FleetSeatCard } from '@/components/FleetSeatCard';
import { EmptyStateGuide } from '@/components/EmptyStateGuide';
import { PasswordPill } from '@/components/PasswordPill';
import { TotpPill } from '@/components/TotpPill';
import { useToast } from '@/hooks/useToast';

type FleetFilter = 'all' | 'chatgpt_team' | 'google_one_family' | 'has_free';
type FleetViewMode = 'cards' | 'table';

const VIEW_STORAGE_KEY = 'ai-seat-hub-fleet-view';

function readInitialView(): FleetViewMode {
  try {
    const saved = localStorage.getItem(VIEW_STORAGE_KEY);
    if (saved === 'table' || saved === 'cards') return saved;
  } catch {
    // Ignore
  }
  return 'cards';
}

interface DashboardPageProps {
  summary: DashboardSummaryDTO | null;
  accounts: AccountDTO[];
  totpMap: Record<string, TotpCodeDTO>;
  syncingAccountIds: Set<string>;
  loading: boolean;
  onNavigateAccounts: () => void;
  onNavigateMembers: (tab?: MemberExpiryFilter) => void;
  onOpenNewAccount: (preset?: { provider: 'chatgpt' | 'gemini'; planType: 'chatgpt_team' | 'google_one_family' }) => void;
  onBatchImport: () => void;
  onEditAccount: (account: AccountDTO) => void;
  onOpenBackup: () => void;
  onInviteForAccount: (account: AccountDTO, options?: { overageWarning?: boolean }) => void;
  onSyncAccount: (account: AccountDTO) => void;
  onOpenLogin: (account: AccountDTO) => void;
  onSelectMember: (member: SeatMemberDTO, account: AccountDTO) => void;
  onQuickRevokePending: (member: SeatMemberDTO, account: AccountDTO) => void;
  onFullLockClick: (account: AccountDTO) => void;
}

export function DashboardPage({
  summary,
  accounts,
  totpMap,
  syncingAccountIds,
  loading,
  onNavigateAccounts,
  onNavigateMembers,
  onOpenNewAccount,
  onBatchImport,
  onEditAccount,
  onOpenBackup,
  onInviteForAccount,
  onSyncAccount,
  onOpenLogin,
  onSelectMember,
  onQuickRevokePending,
  onFullLockClick,
}: DashboardPageProps) {
  const toast = useToast();
  const [fleetFilter, setFleetFilter] = useState<FleetFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [viewMode, setViewMode] = useState<FleetViewMode>(readInitialView);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleChangeView = (next: FleetViewMode) => {
    setViewMode(next);
    try {
      localStorage.setItem(VIEW_STORAGE_KEY, next);
    } catch {
      // Ignore
    }
  };

  const seatHosts = useMemo(
    () => accounts.filter((acc) => acc.isSeatHost),
    [accounts],
  );

  const filterCounts = useMemo(() => {
    let gpt = 0;
    let family = 0;
    let hasFree = 0;
    for (const acc of seatHosts) {
      if (acc.provider === 'chatgpt') gpt += 1;
      if (acc.provider === 'gemini') family += 1;
      if (acc.freeSeatCount > 0) hasFree += 1;
    }
    return { all: seatHosts.length, gpt, family, hasFree };
  }, [seatHosts]);

  const filteredFleets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return seatHosts.filter((acc) => {
      if (fleetFilter === 'chatgpt_team' && acc.provider !== 'chatgpt') return false;
      if (fleetFilter === 'google_one_family' && acc.provider !== 'gemini') return false;
      if (fleetFilter === 'has_free' && acc.freeSeatCount <= 0) return false;

      if (!q) return true;
      if (
        acc.alias.toLowerCase().includes(q) ||
        acc.email.toLowerCase().includes(q) ||
        acc.notes.toLowerCase().includes(q) ||
        acc.tags.some((t) => t.toLowerCase().includes(q))
      ) {
        return true;
      }
      if (
        (acc.members ?? []).some(
          (m) =>
            m.memberEmail.toLowerCase().includes(q) ||
            m.nickname.toLowerCase().includes(q) ||
            m.contactInfo.toLowerCase().includes(q),
        )
      ) {
        return true;
      }
      return false;
    });
  }, [seatHosts, fleetFilter, searchQuery]);

  const handleCopyEmail = async (acc: AccountDTO) => {
    const ok = await copyToClipboard(acc.email);
    if (ok) {
      setCopiedId(acc.id);
      toast.success('已复制主号邮箱', acc.email);
      window.setTimeout(() => setCopiedId(null), 1500);
    }
  };

  if (!loading && accounts.length === 0) {
    return (
      <EmptyStateGuide
        onAddChatGptTeam={() =>
          onOpenNewAccount({ provider: 'chatgpt', planType: 'chatgpt_team' })
        }
        onAddGoogleFamily={() =>
          onOpenNewAccount({ provider: 'gemini', planType: 'google_one_family' })
        }
        onBatchImport={onBatchImport}
        onOpenBackup={onOpenBackup}
      />
    );
  }

  const totalAccounts = summary?.totalAccounts ?? accounts.length;
  const gptAccounts =
    summary?.gptAccounts ?? accounts.filter((a) => a.provider === 'chatgpt').length;
  const geminiAccounts =
    summary?.geminiAccounts ?? accounts.filter((a) => a.provider === 'gemini').length;

  const totalFreeSeats =
    summary?.totalFreeSeats ?? seatHosts.reduce((s, a) => s + a.freeSeatCount, 0);
  const teamFreeSeats =
    summary?.teamFreeSeats ??
    seatHosts.filter((a) => a.provider === 'chatgpt').reduce((s, a) => s + a.freeSeatCount, 0);
  const familyFreeSeats =
    summary?.familyFreeSeats ??
    seatHosts.filter((a) => a.provider === 'gemini').reduce((s, a) => s + a.freeSeatCount, 0);

  const overdueMembers = summary?.overdueMembers ?? 0;
  const expiringMembers7d = summary?.expiringMembers7d ?? 0;
  const memberAlertTotal = overdueMembers + expiringMembers7d;
  const expiringHosts7d = summary?.expiringHosts7d ?? 0;
  const pendingInvites = summary?.pendingInvites ?? 0;

  return (
    <div className="space-y-5">
      {/* 顶部 4 张 KPI 卡片 */}
      <section className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        {/* KPI 1: 纳管总账号 */}
        <button
          type="button"
          onClick={onNavigateAccounts}
          className="group flex flex-col justify-between rounded-2xl border border-slate-200/80 bg-white p-4 text-left shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-all hover:border-slate-300 hover:shadow-sm dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              纳管总账号
            </span>
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-slate-100 text-slate-600 transition-colors group-hover:bg-slate-900 group-hover:text-white dark:bg-slate-800 dark:text-slate-300 dark:group-hover:bg-white dark:group-hover:text-slate-900">
              <Layers className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-2.5 flex items-baseline gap-2">
            <span className="text-2xl font-bold tracking-tight tabular-nums text-slate-900 dark:text-white">
              {totalAccounts}
            </span>
            <span className="text-xs text-slate-400">个账号</span>
          </div>
          <div className="mt-2 flex items-center gap-2 text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              GPT {gptAccounts}
            </span>
            <span className="text-slate-300 dark:text-slate-700">·</span>
            <span className="inline-flex items-center gap-1">
              <span className="h-1.5 w-1.5 rounded-full bg-indigo-500" />
              Gemini {geminiAccounts}
            </span>
          </div>
        </button>

        {/* KPI 2: 空余可售席位 */}
        <button
          type="button"
          onClick={() => setFleetFilter((prev) => (prev === 'has_free' ? 'all' : 'has_free'))}
          className="group flex flex-col justify-between rounded-2xl border border-slate-200/80 bg-white p-4 text-left shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-all hover:border-emerald-300/80 hover:shadow-sm dark:border-slate-800 dark:bg-slate-900 dark:hover:border-emerald-500/40"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              空余可售席位
            </span>
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400">
              <Armchair className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-2.5 flex items-baseline gap-2">
            <span className="text-2xl font-bold tracking-tight tabular-nums text-emerald-600 dark:text-emerald-400">
              {totalFreeSeats}
            </span>
            <span className="text-xs text-slate-400">席可发车</span>
          </div>
          <div className="mt-2 flex items-center gap-2 text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
            <span>Team 空 {teamFreeSeats}</span>
            <span className="text-slate-300 dark:text-slate-700">·</span>
            <span>家庭组空 {familyFreeSeats}</span>
          </div>
        </button>

        {/* KPI 3: 7 天内到期 / 已逾期成员 */}
        <button
          type="button"
          onClick={() => onNavigateMembers(overdueMembers > 0 ? 'overdue' : 'expiring7d')}
          className={`group flex flex-col justify-between rounded-2xl border p-4 text-left shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-all hover:shadow-sm ${
            overdueMembers > 0
              ? 'border-rose-200/90 bg-rose-50/35 hover:border-rose-300 dark:border-rose-500/35 dark:bg-rose-500/8'
              : memberAlertTotal > 0
                ? 'border-amber-200/90 bg-amber-50/35 hover:border-amber-300 dark:border-amber-500/35 dark:bg-amber-500/8'
                : 'border-slate-200/80 bg-white hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
              到期 / 逾期成员
            </span>
            <span
              className={`flex h-8 w-8 items-center justify-center rounded-xl ${
                overdueMembers > 0
                  ? 'bg-rose-100 text-rose-600 dark:bg-rose-500/20 dark:text-rose-300'
                  : memberAlertTotal > 0
                    ? 'bg-amber-100 text-amber-600 dark:bg-amber-500/20 dark:text-amber-300'
                    : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
              }`}
            >
              <AlertTriangle className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-2.5 flex items-baseline gap-2">
            <span
              className={`text-2xl font-bold tracking-tight tabular-nums ${
                overdueMembers > 0
                  ? 'text-rose-600 dark:text-rose-400'
                  : memberAlertTotal > 0
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-slate-900 dark:text-white'
              }`}
            >
              {memberAlertTotal}
            </span>
            <span className="text-xs text-slate-400">人需处理</span>
          </div>
          <div className="mt-2 flex items-center gap-2 text-[11px] tabular-nums">
            <span
              className={
                overdueMembers > 0
                  ? 'font-semibold text-rose-600 dark:text-rose-400'
                  : 'text-slate-500 dark:text-slate-400'
              }
            >
              已逾期 {overdueMembers}
            </span>
            <span className="text-slate-300 dark:text-slate-700">·</span>
            <span
              className={
                expiringMembers7d > 0
                  ? 'font-semibold text-amber-600 dark:text-amber-400'
                  : 'text-slate-500 dark:text-slate-400'
              }
            >
              7 天内 {expiringMembers7d}
            </span>
          </div>
        </button>

        {/* KPI 4: 7 天内到期主号 */}
        <button
          type="button"
          onClick={onNavigateAccounts}
          className="group flex flex-col justify-between rounded-2xl border border-slate-200/80 bg-white p-4 text-left shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-all hover:border-indigo-300/80 hover:shadow-sm dark:border-slate-800 dark:bg-slate-900 dark:hover:border-indigo-500/40"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              7 天内到期主号
            </span>
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-300">
              <CalendarClock className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-2.5 flex items-baseline gap-2">
            <span
              className={`text-2xl font-bold tracking-tight tabular-nums ${
                expiringHosts7d > 0
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-slate-900 dark:text-white'
              }`}
            >
              {expiringHosts7d}
            </span>
            <span className="text-xs text-slate-400">个主号将续费</span>
          </div>
          <div className="mt-2 flex items-center gap-2 text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
            <span>车队主号 {seatHosts.length} 辆</span>
            <span className="text-slate-300 dark:text-slate-700">·</span>
            <span>待接受邀请 {pendingInvites}</span>
          </div>
        </button>
      </section>

      {/* 车队控制条 */}
      <section className="flex flex-col gap-3 rounded-2xl border border-slate-200/80 bg-white p-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.02)] dark:border-slate-800 dark:bg-slate-900 lg:flex-row lg:items-center lg:justify-between">
        {/* 左侧分类筛选胶囊 */}
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { key: 'all', label: '全部车队', count: filterCounts.all },
              { key: 'chatgpt_team', label: 'ChatGPT Team', count: filterCounts.gpt },
              { key: 'google_one_family', label: 'Google 家庭组', count: filterCounts.family },
              { key: 'has_free', label: '仅看有空位', count: filterCounts.hasFree },
            ] as { key: FleetFilter; label: string; count: number }[]
          ).map((pill) => {
            const active = fleetFilter === pill.key;
            return (
              <button
                key={pill.key}
                type="button"
                onClick={() => setFleetFilter(pill.key)}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition-all ${
                  active
                    ? pill.key === 'chatgpt_team'
                      ? 'bg-emerald-600 text-white shadow-xs'
                      : pill.key === 'google_one_family'
                        ? 'bg-indigo-600 text-white shadow-xs'
                        : 'bg-slate-900 text-white shadow-xs dark:bg-white dark:text-slate-900'
                    : 'bg-slate-100/85 text-slate-600 hover:bg-slate-200/75 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                }`}
              >
                <span>{pill.label}</span>
                <span
                  className={`rounded-full px-1.5 py-0.2 text-[10px] tabular-nums ${
                    active
                      ? 'bg-white/20 text-current'
                      : 'bg-white text-slate-500 dark:bg-slate-900 dark:text-slate-400'
                  }`}
                >
                  {pill.count}
                </span>
              </button>
            );
          })}
        </div>

        {/* 右侧搜索框 + 视图切换 + 快速新增 */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[210px] flex-1 sm:w-64 sm:flex-initial">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="搜车号、主号邮箱、客户昵称..."
              className="w-full rounded-xl border border-slate-200 bg-slate-50/70 py-1.5 pr-3 pl-8.5 text-xs text-slate-900 outline-none transition-colors placeholder:text-slate-400 focus:border-slate-400 focus:bg-white dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:bg-slate-800"
            />
          </div>

          <div className="inline-flex rounded-xl border border-slate-200/90 bg-slate-50/80 p-0.5 dark:border-slate-700 dark:bg-slate-800">
            <button
              type="button"
              onClick={() => handleChangeView('cards')}
              title="卡片矩阵视图"
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium transition-all ${
                viewMode === 'cards'
                  ? 'bg-white text-slate-900 shadow-2xs dark:bg-slate-700 dark:text-white'
                  : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">卡片</span>
            </button>
            <button
              type="button"
              onClick={() => handleChangeView('table')}
              title="紧凑表格视图"
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium transition-all ${
                viewMode === 'table'
                  ? 'bg-white text-slate-900 shadow-2xs dark:bg-slate-700 dark:text-white'
                  : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <Table2 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">紧凑表</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onBatchImport}
            className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <Upload className="h-3.5 w-3.5" />
            <span>批量导入</span>
          </button>

          <button
            type="button"
            onClick={() => onOpenNewAccount()}
            className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>新增车队</span>
          </button>
        </div>
      </section>

      {/* 车队内容区 */}
      {seatHosts.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-200 bg-white px-6 py-12 text-center dark:border-slate-800 dark:bg-slate-900">
          <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
            当前账号库中暂无车队主号（仅有 {accounts.length} 个独立账号）
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            你可以添加 ChatGPT Team 或 Google 家庭组主号，或者前往「全部账号库」管理现有独立号。
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <button
              type="button"
              onClick={() =>
                onOpenNewAccount({ provider: 'chatgpt', planType: 'chatgpt_team' })
              }
              className="rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
            >
              + 添加 ChatGPT Team 主号
            </button>
            <button
              type="button"
              onClick={() =>
                onOpenNewAccount({ provider: 'gemini', planType: 'google_one_family' })
              }
              className="rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
            >
              + 添加 Google 家庭组主号
            </button>
            <button
              type="button"
              onClick={onNavigateAccounts}
              className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              查看全部账号库
            </button>
          </div>
        </div>
      ) : filteredFleets.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-200 bg-white px-6 py-12 text-center dark:border-slate-800 dark:bg-slate-900">
          <p className="text-sm font-medium text-slate-600 dark:text-slate-300">
            没有符合当前筛选条件的车队
          </p>
          <button
            type="button"
            onClick={() => {
              setFleetFilter('all');
              setSearchQuery('');
            }}
            className="mt-3 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            重置筛选条件
          </button>
        </div>
      ) : viewMode === 'cards' ? (
        /* 卡片矩阵视图 */
        <section className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          {filteredFleets.map((acc) => (
            <FleetSeatCard
              key={acc.id}
              account={acc}
              totp={totpMap[acc.id] ?? null}
              isSyncing={syncingAccountIds.has(acc.id)}
              onInvite={onInviteForAccount}
              onSync={onSyncAccount}
              onOpenLogin={onOpenLogin}
              onEditAccount={onEditAccount}
              onSelectMember={onSelectMember}
              onQuickRevokePending={onQuickRevokePending}
              onFullLockClick={onFullLockClick}
            />
          ))}
        </section>
      ) : (
        /* 高密度紧凑表格视图 */
        <section className="overflow-hidden rounded-2xl border border-slate-200/85 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800 dark:bg-slate-900">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1040px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-100 bg-slate-50/80 text-[11px] font-semibold text-slate-500 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-400">
                  <th className="px-4 py-3">车队主号</th>
                  <th className="px-3 py-3">席位占用</th>
                  <th className="px-3 py-3">凭证与实时 2FA</th>
                  <th className="px-3 py-3">会话 / 到期</th>
                  <th className="px-4 py-3 text-right">快捷操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {filteredFleets.map((acc) => {
                  const isGpt = acc.provider === 'chatgpt';
                  const sessionMeta = SESSION_STATUS_META[acc.sessionStatus];
                  const expiry = formatExpiryBadge(acc.expireAt);
                  const proxyLabel = formatProxyLabel(acc.proxyUrl);
                  const reservedCount = Math.max(0, acc.reservedSeats ?? 0);
                  const activePct =
                    acc.seatLimit > 0
                      ? Math.min(100, (acc.activeSeatCount / acc.seatLimit) * 100)
                      : 0;
                  const pendingPct =
                    acc.seatLimit > 0
                      ? Math.min(100 - activePct, (acc.pendingSeatCount / acc.seatLimit) * 100)
                      : 0;
                  const reservedPct =
                    acc.seatLimit > 0
                      ? Math.min(
                          100 - activePct - pendingPct,
                          (reservedCount / acc.seatLimit) * 100,
                        )
                      : 0;
                  const syncing = syncingAccountIds.has(acc.id);

                  return (
                    <tr
                      key={acc.id}
                      className="transition-colors hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                    >
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2.5">
                          <ProviderBadgeIcon provider={acc.provider} size="sm" />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span
                                title={acc.alias || getEmailPrefix(acc.email)}
                                className="max-w-[165px] truncate font-semibold text-slate-900 dark:text-slate-100"
                              >
                                {acc.alias || getEmailPrefix(acc.email)}
                              </span>
                              <span
                                className={`shrink-0 whitespace-nowrap rounded px-1.5 py-0.2 text-[10px] font-medium ${
                                  isGpt
                                    ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
                                    : 'bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300'
                                }`}
                              >
                                {PLAN_META[acc.planType]?.shortLabel ?? acc.planType}
                              </span>
                              {proxyLabel && (
                                <span
                                  title={acc.proxyUrl ?? ''}
                                  className="shrink-0 whitespace-nowrap rounded bg-slate-100 px-1.5 py-0.2 text-[10px] text-slate-500 dark:bg-slate-800 dark:text-slate-400"
                                >
                                  代理
                                </span>
                              )}
                            </div>
                            <button
                              type="button"
                              onClick={() => void handleCopyEmail(acc)}
                              title={`点击复制邮箱：${acc.email}`}
                              className="mt-0.5 inline-flex max-w-[240px] items-center gap-1 text-left text-[11px] text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
                            >
                              <span className="truncate">{acc.email}</span>
                              {copiedId === acc.id ? (
                                <Check className="h-3 w-3 shrink-0 text-emerald-500" />
                              ) : (
                                <Copy className="h-2.5 w-2.5 shrink-0 opacity-50" />
                              )}
                            </button>
                          </div>
                        </div>
                      </td>

                      <td className="px-3 py-3">
                        <div className="w-44">
                          <div className="flex items-center justify-between gap-1.5 whitespace-nowrap text-[11px] tabular-nums">
                            <span className="font-medium text-slate-700 dark:text-slate-200">
                              占 {acc.activeSeatCount}
                              {acc.pendingSeatCount > 0 ? ` · 待 ${acc.pendingSeatCount}` : ''}
                              {reservedCount > 0 ? ` · 暂留 ${reservedCount}` : ''} / {acc.seatLimit}
                            </span>
                            <span
                              className={
                                acc.freeSeatCount > 0
                                  ? 'font-semibold text-emerald-600 dark:text-emerald-400'
                                  : 'font-semibold text-rose-600 dark:text-rose-400'
                              }
                            >
                              {acc.freeSeatCount > 0 ? `空 ${acc.freeSeatCount}` : '已满'}
                            </span>
                          </div>
                          <div className="mt-1.5 flex h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                            <div
                              style={{ width: `${activePct}%` }}
                              className={`h-full transition-all duration-300 ${
                                isGpt
                                  ? 'bg-emerald-500 dark:bg-emerald-400'
                                  : 'bg-gradient-to-r from-blue-500 to-indigo-500 dark:from-blue-400 dark:to-indigo-400'
                              }`}
                            />
                            {pendingPct > 0 && (
                              <div
                                style={{ width: `${pendingPct}%` }}
                                title={`待接受 ${acc.pendingSeatCount} 席`}
                                className="h-full bg-amber-400 transition-all duration-300 dark:bg-amber-400/90"
                              />
                            )}
                            {reservedPct > 0 && (
                              <div
                                style={{ width: `${reservedPct}%` }}
                                title={`官方暂时保留 ${reservedCount} 席（不可用）`}
                                className="bg-reserved-stripes h-full transition-all duration-300"
                              />
                            )}
                          </div>
                          {acc.preventOverage && (
                            <span className="mt-1 inline-flex items-center gap-0.5 text-[10px] text-slate-400">
                              <ShieldCheck className="h-3 w-3 text-emerald-500" />
                              防超发
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="px-3 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <PasswordPill accountId={acc.id} hasPassword={acc.hasPassword} size="sm" />
                          <TotpPill totp={totpMap[acc.id] ?? null} hasTotp={acc.hasTotp} size="sm" />
                        </div>
                      </td>

                      <td className="px-3 py-3">
                        <div className="flex flex-col items-start gap-1">
                          <span
                            className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-medium ${sessionMeta.badgeClass}`}
                          >
                            <span className={`h-1.5 w-1.5 rounded-full ${sessionMeta.dotClass}`} />
                            {sessionMeta.label}
                          </span>
                          <span
                            className={`whitespace-nowrap text-[11px] tabular-nums ${
                              expiry.tone === 'overdue'
                                ? 'font-semibold text-rose-600 dark:text-rose-400'
                                : expiry.tone === 'warning'
                                  ? 'font-semibold text-amber-600 dark:text-amber-400'
                                  : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {acc.expireAt ? `${acc.expireAt} (${expiry.label})` : '未设到期'}
                          </span>
                        </div>
                      </td>

                      <td className="whitespace-nowrap px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() =>
                              acc.freeSeatCount === 0 && acc.preventOverage
                                ? onFullLockClick(acc)
                                : onInviteForAccount(acc)
                            }
                            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
                              isGpt
                                ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-500/15 dark:text-emerald-300'
                                : 'bg-indigo-50 text-indigo-700 hover:bg-indigo-100 dark:bg-indigo-500/15 dark:text-indigo-300'
                            }`}
                          >
                            <UserPlus className="h-3.5 w-3.5" />
                            <span>邀请</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onSyncAccount(acc)}
                            disabled={syncing}
                            title="打开该主号专属独立 Chrome 窗口直达官方成员页核对"
                            className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1.5 text-[11px] font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 disabled:opacity-50 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white"
                          >
                            <Users className={`h-3.5 w-3.5 ${syncing ? 'animate-pulse text-blue-500' : ''}`} />
                            <span>成员页</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onOpenLogin(acc)}
                            title="打开该主号专属独立 Chrome 窗口"
                            className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1.5 text-[11px] font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                            <span>打开 Chrome</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onEditAccount(acc)}
                            title="编辑主号"
                            className="rounded-lg p-1.5 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
