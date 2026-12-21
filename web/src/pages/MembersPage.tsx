import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  Check,
  Clock,
  Copy,
  ExternalLink,
  FileEdit,
  Loader2,
  Pencil,
  Plus,
  Search,
  Undo2,
  UserMinus,
  Users,
} from 'lucide-react';
import type {
  AccountDTO,
  MemberExpiryFilter,
  Provider,
  SeatMemberDTO,
} from '@shared/types';
import { api } from '@/lib/api';
import {
  SEAT_ROLE_LABEL,
  SEAT_STATUS_META,
  copyToClipboard,
  formatExpiryBadge,
  getDaysRemaining,
  getDisplayInitials,
  getEmailPrefix,
} from '@/utils/format';
import { ProviderBadgeIcon } from '@/components/BrandIcons';
import { useToast } from '@/hooks/useToast';

interface MembersPageProps {
  initialTab?: MemberExpiryFilter;
  refreshVersion: number;
  accountsById: Map<string, AccountDTO>;
  onAddManualMember: () => void;
  onEditMember: (member: SeatMemberDTO) => void;
  onDataChanged: () => void;
  onAutomationTriggered: () => void;
}

export function MembersPage({
  initialTab = 'overdue',
  refreshVersion,
  accountsById,
  onAddManualMember,
  onEditMember,
  onDataChanged,
  onAutomationTriggered,
}: MembersPageProps) {
  const toast = useToast();

  const [activeTab, setActiveTab] = useState<MemberExpiryFilter>(initialTab);
  const [providerFilter, setProviderFilter] = useState<'all' | Provider>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const [members, setMembers] = useState<SeatMemberDTO[]>([]);
  const [allMembersSnapshot, setAllMembersSnapshot] = useState<SeatMemberDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // 快速移除/撤回操作选择弹窗状态
  const [quickActionMember, setQuickActionMember] = useState<SeatMemberDTO | null>(null);
  const [actionBusy, setActionBusy] = useState<string | null>(null);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  // 拉取全量成员快照用于各分区准确角标计数
  const loadSnapshot = useCallback(async () => {
    try {
      const list = await api.listMembers({ expiryFilter: 'all' });
      setAllMembersSnapshot(list);
    } catch {
      // Ignore
    }
  }, []);

  // 按筛选条件拉取当前 Tab 列表
  const loadFiltered = useCallback(async () => {
    setLoading(true);
    try {
      const list = await api.listMembers({
        expiryFilter: activeTab,
        provider: providerFilter === 'all' ? undefined : providerFilter,
        q: searchQuery.trim() || undefined,
      });
      setMembers(list);
    } catch (err) {
      toast.error('加载成员列表失败', err instanceof Error ? err.message : '请稍后重试');
    } finally {
      setLoading(false);
    }
  }, [activeTab, providerFilter, searchQuery, toast]);

  useEffect(() => {
    void loadSnapshot();
  }, [loadSnapshot, refreshVersion]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadFiltered();
    }, searchQuery ? 160 : 0);
    return () => window.clearTimeout(timer);
  }, [loadFiltered, refreshVersion, searchQuery]);

  // 与后端 database.ts 完全一致的各分区角标统计
  const tabCounts = useMemo(() => {
    let overdue = 0;
    let expiring7d = 0;
    let pending = 0;
    let active = 0;
    for (const m of allMembersSnapshot) {
      if (m.seatStatus === 'active') active += 1;
      if (m.seatStatus === 'pending') pending += 1;
      if (m.seatStatus === 'active' || m.seatStatus === 'pending') {
        const days = getDaysRemaining(m.memberExpireAt);
        if (days !== null && days < 0) {
          overdue += 1;
        } else if (days !== null && days >= 0 && days <= 7) {
          expiring7d += 1;
        }
      }
    }
    return {
      overdue,
      expiring7d,
      pending,
      active,
      all: allMembersSnapshot.length,
    };
  }, [allMembersSnapshot]);

  const handleCopyEmail = async (m: SeatMemberDTO) => {
    const ok = await copyToClipboard(m.memberEmail);
    if (ok) {
      setCopiedId(m.id);
      toast.success('已复制成员邮箱', m.memberEmail);
      window.setTimeout(() => setCopiedId(null), 1500);
    }
  };

  const handleQuickAction = async (
    member: SeatMemberDTO,
    kind: 'auto_remove' | 'local_remove' | 'auto_revoke' | 'local_revoke',
  ) => {
    setActionBusy(kind);
    try {
      if (kind === 'auto_remove') {
        const copied = await copyToClipboard(member.memberEmail);
        await api.removeMember(member.accountId, member.memberEmail);
        toast.success(
          copied ? '已复制邮箱并打开专属 Chrome' : '已打开专属 Chrome',
          `请在官方成员页确认移除 ${member.memberEmail}，本地台账已同步标记已下车`,
        );
        onAutomationTriggered();
      } else if (kind === 'local_remove') {
        await api.updateMember(member.id, { seatStatus: 'removed' });
        toast.success('已仅更新本地台账', `${member.memberEmail} 已标记为已下车并释放空位`);
      } else if (kind === 'auto_revoke') {
        const copied = await copyToClipboard(member.memberEmail);
        await api.revokeInvite(member.accountId, member.memberEmail);
        toast.success(
          copied ? '已复制邮箱并打开专属 Chrome' : '已打开专属 Chrome',
          `请在官方成员页确认撤回 ${member.memberEmail}，本地台账已同步释放空位`,
        );
        onAutomationTriggered();
      } else if (kind === 'local_revoke') {
        await api.deleteMember(member.id);
        toast.success('已仅更新本地台账', `${member.memberEmail} 已撤回并释放空位`);
      }
      setQuickActionMember(null);
      onDataChanged();
      void loadSnapshot();
      void loadFiltered();
    } catch (err) {
      toast.error('操作失败', err instanceof Error ? err.message : '请稍后重试');
    } finally {
      setActionBusy(null);
    }
  };

  const tabs: {
    key: MemberExpiryFilter;
    label: string;
    count: number;
    tone: 'rose' | 'amber' | 'neutral';
  }[] = [
    { key: 'overdue', label: '已超期未下车', count: tabCounts.overdue, tone: 'rose' },
    { key: 'expiring7d', label: '7 天内到期', count: tabCounts.expiring7d, tone: 'amber' },
    { key: 'pending', label: '邀请待接受', count: tabCounts.pending, tone: 'amber' },
    { key: 'active', label: '已上车成员', count: tabCounts.active, tone: 'neutral' },
    { key: 'all', label: '全部成员', count: tabCounts.all, tone: 'neutral' },
  ];

  return (
    <div className="space-y-4">
      {/* 顶部检索与分区筛选条 */}
      <section className="space-y-3 rounded-2xl border border-slate-200/80 bg-white p-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.02)] dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
          {/* 跨车队客户快速检索 */}
          <div className="relative flex-1 lg:max-w-md">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="输入成员邮箱、客户昵称、微信/来源或车号，秒查在哪辆车..."
              className="w-full rounded-xl border border-slate-200 bg-slate-50/70 py-2 pr-3 pl-9 text-xs text-slate-900 outline-none placeholder:text-slate-400 focus:border-slate-400 focus:bg-white dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-100 dark:focus:bg-slate-800"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-xl bg-slate-100/90 p-0.5 dark:bg-slate-800">
              {(
                [
                  { key: 'all', label: '全部平台' },
                  { key: 'chatgpt', label: 'ChatGPT' },
                  { key: 'gemini', label: 'Google' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setProviderFilter(opt.key)}
                  className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition-all ${
                    providerFilter === opt.key
                      ? 'bg-white text-slate-900 shadow-2xs dark:bg-slate-700 dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={onAddManualMember}
              className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-slate-800 dark:bg-white dark:text-slate-900 dark:hover:bg-slate-200"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>手动补录成员</span>
            </button>
          </div>
        </div>

        {/* 分区 Tab（带实时数字角标） */}
        <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-3 dark:border-slate-800">
          {tabs.map((tab) => {
            const active = activeTab === tab.key;
            const hasAlert = tab.count > 0 && tab.tone !== 'neutral';

            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setActiveTab(tab.key)}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition-all ${
                  active
                    ? tab.key === 'overdue'
                      ? 'bg-rose-600 text-white shadow-xs'
                      : tab.key === 'expiring7d' || tab.key === 'pending'
                        ? 'bg-amber-600 text-white shadow-xs'
                        : 'bg-slate-900 text-white shadow-xs dark:bg-white dark:text-slate-900'
                    : hasAlert && tab.tone === 'rose'
                      ? 'bg-rose-50 text-rose-700 hover:bg-rose-100 dark:bg-rose-500/12 dark:text-rose-300 dark:hover:bg-rose-500/20'
                      : hasAlert && tab.tone === 'amber'
                        ? 'bg-amber-50 text-amber-800 hover:bg-amber-100 dark:bg-amber-500/12 dark:text-amber-300 dark:hover:bg-amber-500/20'
                        : 'bg-slate-100/85 text-slate-600 hover:bg-slate-200/75 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`rounded-full px-1.5 py-0.2 text-[10px] font-semibold tabular-nums ${
                    active
                      ? 'bg-white/20 text-current'
                      : hasAlert && tab.tone === 'rose'
                        ? 'bg-rose-600 text-white'
                        : hasAlert && tab.tone === 'amber'
                          ? 'bg-amber-500 text-white'
                          : 'bg-white text-slate-500 dark:bg-slate-900 dark:text-slate-400'
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* 成员列表 */}
      <section className="overflow-hidden rounded-2xl border border-slate-200/85 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800 dark:bg-slate-900">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-14 text-xs text-slate-500 dark:text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>正在加载成员台账...</span>
          </div>
        ) : members.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
            <Users className="h-8 w-8 text-slate-300 dark:text-slate-700" />
            <p className="mt-3 text-sm font-medium text-slate-600 dark:text-slate-300">
              {activeTab === 'overdue'
                ? '太棒了！当前没有超期未下车的成员'
                : activeTab === 'expiring7d'
                  ? '未来 7 天内暂无到期成员'
                  : activeTab === 'pending'
                    ? '当前没有待接受的邀请'
                    : '暂无匹配的成员记录'}
            </p>
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="mt-3 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                清除搜索词
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[960px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-100 bg-slate-50/80 text-[11px] font-semibold text-slate-500 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-400">
                  <th className="px-4 py-3">客户 / 成员邮箱</th>
                  <th className="px-3 py-3">所在车队</th>
                  <th className="px-3 py-3">状态 / 角色</th>
                  <th className="px-3 py-3">拼车到期日</th>
                  <th className="px-3 py-3">微信 / 费用备注</th>
                  <th className="px-4 py-3 text-right">快捷操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {members.map((m) => {
                  const expiry = formatExpiryBadge(m.memberExpireAt);
                  const isOverdue =
                    (m.seatStatus === 'active' || m.seatStatus === 'pending') &&
                    expiry.tone === 'overdue';
                  const isWarning =
                    (m.seatStatus === 'active' || m.seatStatus === 'pending') &&
                    expiry.tone === 'warning';
                  const statusMeta = SEAT_STATUS_META[m.seatStatus];
                  const parentAcc = accountsById.get(m.accountId);
                  const provider = m.provider ?? parentAcc?.provider ?? 'chatgpt';
                  const carAlias = m.accountAlias || parentAcc?.alias || m.accountEmail || '未知车队';
                  const carEmail = m.accountEmail || parentAcc?.email || '';

                  return (
                    <tr
                      key={m.id}
                      className={`transition-colors ${
                        isOverdue
                          ? 'bg-rose-50/40 hover:bg-rose-50/75 dark:bg-rose-500/6 dark:hover:bg-rose-500/12'
                          : isWarning
                            ? 'bg-amber-50/30 hover:bg-amber-50/60 dark:bg-amber-500/5 dark:hover:bg-amber-500/10'
                            : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2.5">
                          <div
                            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-xs font-semibold ${
                              isOverdue
                                ? 'bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300'
                                : m.seatStatus === 'pending'
                                  ? 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300'
                                  : provider === 'chatgpt'
                                    ? 'bg-emerald-500/12 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300'
                                    : 'bg-indigo-500/12 text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300'
                            }`}
                          >
                            {getDisplayInitials(m.nickname, m.memberEmail)}
                          </div>
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-900 dark:text-slate-100">
                              {m.nickname.trim() || getEmailPrefix(m.memberEmail)}
                            </div>
                            <button
                              type="button"
                              onClick={() => void handleCopyEmail(m)}
                              title={`点击复制邮箱：${m.memberEmail}`}
                              className="mt-0.5 inline-flex max-w-[230px] items-center gap-1 text-left text-[11px] text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
                            >
                              <span className="truncate">{m.memberEmail}</span>
                              {copiedId === m.id ? (
                                <Check className="h-3 w-3 shrink-0 text-emerald-500" />
                              ) : (
                                <Copy className="h-2.5 w-2.5 shrink-0 opacity-55" />
                              )}
                            </button>
                          </div>
                        </div>
                      </td>

                      <td className="px-3 py-3">
                        <div className="flex items-center gap-2">
                          <ProviderBadgeIcon provider={provider} size="sm" />
                          <div className="min-w-0">
                            <div className="font-medium text-slate-900 dark:text-slate-100">
                              {carAlias}
                            </div>
                            {carEmail && (
                              <div className="truncate text-[11px] text-slate-400 dark:text-slate-500">
                                {carEmail}
                              </div>
                            )}
                          </div>
                        </div>
                      </td>

                      <td className="px-3 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${statusMeta.badgeClass}`}
                          >
                            {statusMeta.label}
                          </span>
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                            {SEAT_ROLE_LABEL[m.role]}
                          </span>
                        </div>
                      </td>

                      <td className="px-3 py-3">
                        {m.memberExpireAt ? (
                          <div className="flex flex-col items-start gap-0.5 tabular-nums">
                            <span className="text-slate-700 dark:text-slate-200">
                              {m.memberExpireAt.slice(0, 10)}
                            </span>
                            <span
                              className={`inline-flex items-center gap-1 rounded px-1.5 py-0.2 text-[10px] font-semibold ${
                                isOverdue
                                  ? 'bg-rose-100 text-rose-700 dark:bg-rose-500/25 dark:text-rose-200'
                                  : isWarning
                                    ? 'bg-amber-100 text-amber-800 dark:bg-amber-500/25 dark:text-amber-200'
                                    : 'text-slate-400 dark:text-slate-500'
                              }`}
                            >
                              {isOverdue ? (
                                <AlertTriangle className="h-2.5 w-2.5" />
                              ) : isWarning ? (
                                <Clock className="h-2.5 w-2.5" />
                              ) : (
                                <CalendarClock className="h-2.5 w-2.5" />
                              )}
                              <span>{expiry.label}</span>
                            </span>
                          </div>
                        ) : (
                          <span className="text-slate-400 dark:text-slate-500">未设到期</span>
                        )}
                      </td>

                      <td className="max-w-[220px] px-3 py-3">
                        <div className="truncate font-medium text-slate-700 dark:text-slate-200">
                          {m.contactInfo || <span className="font-normal text-slate-300 dark:text-slate-600">—</span>}
                        </div>
                        {m.feeNote && (
                          <div
                            title={m.feeNote}
                            className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400"
                          >
                            {m.feeNote}
                          </div>
                        )}
                      </td>

                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onEditMember(m)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                          >
                            <Pencil className="h-3 w-3" />
                            <span>{isWarning ? '续期/编辑' : '编辑'}</span>
                          </button>

                          {m.seatStatus === 'active' && (
                            <button
                              type="button"
                              onClick={() => setQuickActionMember(m)}
                              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                                isOverdue
                                  ? 'bg-rose-600 text-white hover:bg-rose-700'
                                  : 'bg-rose-50 text-rose-700 hover:bg-rose-100 dark:bg-rose-500/15 dark:text-rose-300 dark:hover:bg-rose-500/25'
                              }`}
                            >
                              <UserMinus className="h-3 w-3" />
                              <span>移除下车</span>
                            </button>
                          )}

                          {m.seatStatus === 'pending' && (
                            <button
                              type="button"
                              onClick={() => setQuickActionMember(m)}
                              className="inline-flex items-center gap-1 rounded-lg bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-800 transition-colors hover:bg-amber-100 dark:bg-amber-500/15 dark:text-amber-300 dark:hover:bg-amber-500/25"
                            >
                              <Undo2 className="h-3 w-3" />
                              <span>撤回邀请</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* 快速移除 / 撤回双模式确认弹窗 */}
      {quickActionMember && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-[2px]"
          onClick={() => setQuickActionMember(null)}
        >
          <div
            className="animate-modal-in w-full max-w-md rounded-2xl border border-slate-200/90 bg-white p-5 shadow-2xl dark:border-slate-800 dark:bg-slate-900"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-[15px] font-semibold text-slate-900 dark:text-slate-100">
              {quickActionMember.seatStatus === 'pending' ? '选择撤回邀请方式' : '选择移除下车方式'}
            </h3>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              目标成员：<strong className="text-slate-800 dark:text-slate-200">{quickActionMember.nickname || quickActionMember.memberEmail}</strong>（{quickActionMember.memberEmail}）
            </p>

            <div className="mt-4 space-y-2.5">
              {quickActionMember.seatStatus === 'pending' ? (
                <>
                  <button
                    type="button"
                    disabled={Boolean(actionBusy)}
                    onClick={() => void handleQuickAction(quickActionMember, 'auto_revoke')}
                    className="flex w-full items-center gap-3 rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-3 text-left transition-colors hover:bg-amber-50 disabled:opacity-60 dark:border-amber-500/35 dark:bg-amber-500/10 dark:hover:bg-amber-500/20"
                  >
                    {actionBusy === 'auto_revoke' ? (
                      <Loader2 className="h-4 w-4 shrink-0 animate-spin text-amber-600" />
                    ) : (
                      <ExternalLink className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                    )}
                    <div>
                      <div className="text-xs font-semibold text-amber-950 dark:text-amber-200">
                        复制邮箱 + 打开专属 Chrome 操作（同步更新台账）
                      </div>
                      <div className="text-[11px] text-amber-800/80 dark:text-amber-300/80">
                        自动复制成员邮箱并打开该主号专属 Chrome 直达官方成员页撤回，同时释放本地空位
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    disabled={Boolean(actionBusy)}
                    onClick={() => void handleQuickAction(quickActionMember, 'local_revoke')}
                    className="flex w-full items-center gap-3 rounded-xl border border-slate-200 bg-white px-3.5 py-3 text-left transition-colors hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800/60 dark:hover:bg-slate-800"
                  >
                    {actionBusy === 'local_revoke' ? (
                      <Loader2 className="h-4 w-4 shrink-0 animate-spin text-slate-500" />
                    ) : (
                      <FileEdit className="h-4 w-4 shrink-0 text-slate-500" />
                    )}
                    <div>
                      <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        仅更新本地台账
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        不打开浏览器，直接删除本地待接受记录并释放空位
                      </div>
                    </div>
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={Boolean(actionBusy)}
                    onClick={() => void handleQuickAction(quickActionMember, 'auto_remove')}
                    className="flex w-full items-center gap-3 rounded-xl border border-rose-200 bg-rose-50/70 px-3.5 py-3 text-left transition-colors hover:bg-rose-50 disabled:opacity-60 dark:border-rose-500/35 dark:bg-rose-500/10 dark:hover:bg-rose-500/20"
                  >
                    {actionBusy === 'auto_remove' ? (
                      <Loader2 className="h-4 w-4 shrink-0 animate-spin text-rose-600" />
                    ) : (
                      <ExternalLink className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
                    )}
                    <div>
                      <div className="text-xs font-semibold text-rose-950 dark:text-rose-200">
                        复制邮箱 + 打开专属 Chrome 操作（同步更新台账）
                      </div>
                      <div className="text-[11px] text-rose-800/80 dark:text-rose-300/80">
                        自动复制成员邮箱并打开该主号专属 Chrome 直达官方成员页移除，同时标记本地已下车
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    disabled={Boolean(actionBusy)}
                    onClick={() => void handleQuickAction(quickActionMember, 'local_remove')}
                    className="flex w-full items-center gap-3 rounded-xl border border-slate-200 bg-white px-3.5 py-3 text-left transition-colors hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800/60 dark:hover:bg-slate-800"
                  >
                    {actionBusy === 'local_remove' ? (
                      <Loader2 className="h-4 w-4 shrink-0 animate-spin text-slate-500" />
                    ) : (
                      <FileEdit className="h-4 w-4 shrink-0 text-slate-500" />
                    )}
                    <div>
                      <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        仅更新本地台账
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        不打开浏览器，仅在本地标记已下车、释放空位并保留历史台账
                      </div>
                    </div>
                  </button>
                </>
              )}
            </div>

            <div className="mt-4 flex justify-end">
              <button
                type="button"
                onClick={() => setQuickActionMember(null)}
                className="rounded-xl border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
              >
                取消
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
