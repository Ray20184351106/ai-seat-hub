import { useState } from 'react';
import {
  CalendarClock,
  Check,
  Clock,
  Copy,
  ExternalLink,
  Globe,
  Lock,
  Pencil,
  Plus,
  ShieldCheck,
  Undo2,
  UserPlus,
  Users,
} from 'lucide-react';
import type { AccountDTO, SeatMemberDTO, TotpCodeDTO } from '@shared/types';
import {
  PLAN_META,
  SEAT_ROLE_LABEL,
  SESSION_STATUS_META,
  copyToClipboard,
  formatExpiryBadge,
  formatProxyLabel,
  formatRelativeTime,
  getDisplayInitials,
  getEmailPrefix,
} from '@/utils/format';
import { ProviderBadgeIcon } from './BrandIcons';
import { PasswordPill } from './PasswordPill';
import { TotpPill } from './TotpPill';
import { useToast } from '@/hooks/useToast';

interface FleetSeatCardProps {
  account: AccountDTO;
  totp?: TotpCodeDTO | null;
  isSyncing?: boolean;
  onInvite: (account: AccountDTO, options?: { overageWarning?: boolean }) => void;
  onSync: (account: AccountDTO) => void;
  onOpenLogin: (account: AccountDTO) => void;
  onEditAccount: (account: AccountDTO) => void;
  onSelectMember: (member: SeatMemberDTO, account: AccountDTO) => void;
  onQuickRevokePending: (member: SeatMemberDTO, account: AccountDTO) => void;
  onFullLockClick: (account: AccountDTO) => void;
}

export function FleetSeatCard({
  account,
  totp,
  isSyncing = false,
  onInvite,
  onSync,
  onOpenLogin,
  onEditAccount,
  onSelectMember,
  onQuickRevokePending,
  onFullLockClick,
}: FleetSeatCardProps) {
  const toast = useToast();
  const [emailCopied, setEmailCopied] = useState(false);

  const isChatGpt = account.provider === 'chatgpt';
  const planMeta = PLAN_META[account.planType];
  const sessionMeta = SESSION_STATUS_META[account.sessionStatus];
  const expiryInfo = formatExpiryBadge(account.expireAt);
  const proxyLabel = formatProxyLabel(account.proxyUrl);

  const members = account.members ?? [];
  const activeMembers = members.filter((m) => m.seatStatus === 'active');
  const pendingMembers = members.filter((m) => m.seatStatus === 'pending');

  const seatLimit = Math.max(0, account.seatLimit);
  const usedCount = account.activeSeatCount;
  const pendingCount = account.pendingSeatCount;
  const reservedCount = Math.max(0, account.reservedSeats ?? 0);
  const freeCount = account.freeSeatCount;
  const totalOccupied = usedCount + pendingCount + reservedCount;

  const activePct = seatLimit > 0 ? Math.min(100, (usedCount / seatLimit) * 100) : 0;
  const pendingPct =
    seatLimit > 0 ? Math.min(100 - activePct, (pendingCount / seatLimit) * 100) : 0;
  const reservedPct =
    seatLimit > 0
      ? Math.min(100 - activePct - pendingPct, (reservedCount / seatLimit) * 100)
      : 0;

  // 展示暂留与空位槽位数量（超大配额自动折叠合并，防止卡片过度拉伸）
  const reservedSlotRenderCount = reservedCount <= 4 ? reservedCount : 2;
  const collapsedReservedSlots =
    reservedCount > 4 ? reservedCount - reservedSlotRenderCount : 0;

  const freeSlotRenderCount = freeCount <= 6 ? freeCount : 3;
  const collapsedFreeSlots = freeCount > 6 ? freeCount - freeSlotRenderCount : 0;

  const handleCopyEmail = async () => {
    const ok = await copyToClipboard(account.email);
    if (ok) {
      setEmailCopied(true);
      toast.success('已复制主号邮箱', account.email);
      window.setTimeout(() => setEmailCopied(false), 1500);
    }
  };

  return (
    <article
      className={`group relative flex flex-col overflow-hidden rounded-2xl border bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition-all hover:shadow-[0_6px_20px_rgba(15,23,42,0.06)] dark:bg-slate-900 dark:shadow-none ${
        isChatGpt
          ? 'border-slate-200/85 hover:border-emerald-300/70 dark:border-slate-800 dark:hover:border-emerald-500/35'
          : 'border-slate-200/85 hover:border-indigo-300/70 dark:border-slate-800 dark:hover:border-indigo-500/35'
      }`}
    >
      {/* 顶部细微品牌色识别条 */}
      <div
        className={`h-[3px] w-full ${
          isChatGpt
            ? 'bg-gradient-to-r from-emerald-500 via-teal-500 to-emerald-400'
            : 'bg-gradient-to-r from-blue-500 via-indigo-500 to-violet-500'
        }`}
      />

      <div className="flex flex-1 flex-col p-4 sm:p-5">
        {/* 头部信息行 */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-3">
            <ProviderBadgeIcon provider={account.provider} size="md" />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <h3 className="truncate text-[15px] font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                  {account.alias || getEmailPrefix(account.email)}
                </h3>
                <span
                  className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[11px] font-medium ${
                    isChatGpt
                      ? 'border-emerald-200/80 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300'
                      : 'border-indigo-200/80 bg-indigo-50 text-indigo-700 dark:border-indigo-500/30 dark:bg-indigo-500/15 dark:text-indigo-300'
                  }`}
                >
                  {planMeta?.shortLabel ?? account.planType}
                </span>
                {proxyLabel && (
                  <span
                    title={`独立代理：${account.proxyUrl}`}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-200/80 bg-slate-50 px-1.5 py-0.5 text-[11px] text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                  >
                    <Globe className="h-3 w-3 text-slate-400" />
                    <span className="max-w-[95px] truncate">{proxyLabel}</span>
                  </span>
                )}
              </div>

              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                <button
                  type="button"
                  onClick={handleCopyEmail}
                  title="点击复制主号邮箱"
                  className="inline-flex max-w-full items-center gap-1 truncate transition-colors hover:text-slate-900 dark:hover:text-slate-100"
                >
                  <span className="truncate">{account.email}</span>
                  {emailCopied ? (
                    <Check className="h-3 w-3 shrink-0 text-emerald-500" />
                  ) : (
                    <Copy className="h-3 w-3 shrink-0 opacity-50" />
                  )}
                </button>
                <span
                  className="inline-flex items-center gap-1 text-[11px] text-slate-400 dark:text-slate-500"
                  title={account.lastSyncedAt ? `上次打开核对：${account.lastSyncedAt}` : '尚未打开专属 Chrome 核对'}
                >
                  <Clock className="h-3 w-3" />
                  <span>{formatRelativeTime(account.lastSyncedAt)}</span>
                </span>
              </div>
            </div>
          </div>

          {/* 右侧会话状态与主号到期倒计时 */}
          <div className="flex shrink-0 flex-col items-end gap-1.5">
            <span
              title={sessionMeta.hint}
              className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium ${sessionMeta.badgeClass}`}
            >
              <span className="relative flex h-1.5 w-1.5">
                {sessionMeta.pulse && (
                  <span
                    className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-75 ${sessionMeta.dotClass}`}
                  />
                )}
                <span
                  className={`relative inline-flex h-1.5 w-1.5 rounded-full ${sessionMeta.dotClass}`}
                />
              </span>
              <span>{sessionMeta.label}</span>
            </span>

            {account.expireAt && (
              <span
                title={`主号到期日：${account.expireAt}`}
                className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium tabular-nums ${
                  expiryInfo.tone === 'overdue'
                    ? 'bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300'
                    : expiryInfo.tone === 'warning'
                      ? 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300'
                      : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <CalendarClock className="h-3 w-3" />
                <span>主号{expiryInfo.label}</span>
              </span>
            )}
          </div>
        </div>

        {/* 快捷凭证与操作条 */}
        <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/70 bg-slate-50/75 px-3 py-2 dark:border-slate-800 dark:bg-slate-800/45">
          <div className="flex flex-wrap items-center gap-2">
            <PasswordPill accountId={account.id} hasPassword={account.hasPassword} size="sm" />
            <TotpPill totp={totp} hasTotp={account.hasTotp} size="sm" />
          </div>

          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={() => onOpenLogin(account)}
              title="打开该主号专属独立 Google Chrome 窗口（独立配置目录防串号）"
              className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1 text-xs font-medium text-slate-600 transition-colors hover:bg-white hover:text-slate-900 hover:shadow-xs dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              <span>打开 Chrome</span>
            </button>
            <button
              type="button"
              onClick={() => onSync(account)}
              disabled={isSyncing}
              title="打开该主号专属独立 Chrome 窗口直达官方成员页核对"
              className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1 text-xs font-medium text-slate-600 transition-colors hover:bg-white hover:text-slate-900 hover:shadow-xs disabled:opacity-60 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white"
            >
              <Users className={`h-3.5 w-3.5 ${isSyncing ? 'animate-pulse text-blue-500' : ''}`} />
              <span>成员页</span>
            </button>
            <button
              type="button"
              onClick={() => onEditAccount(account)}
              title="编辑车队主号配置、凭证、席位上限与代理"
              className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1 text-xs font-medium text-slate-600 transition-colors hover:bg-white hover:text-slate-900 hover:shadow-xs dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white"
            >
              <Pencil className="h-3.5 w-3.5" />
              <span>编辑</span>
            </button>
          </div>
        </div>

        {/* 席位占用进度条与容量统计 */}
        <div className="mt-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-1.5 tabular-nums">
              <span className="font-medium text-slate-700 dark:text-slate-200">
                已占 <strong className="font-semibold text-slate-900 dark:text-white">{usedCount}</strong>
              </span>
              {pendingCount > 0 && (
                <>
                  <span className="text-slate-300 dark:text-slate-700">·</span>
                  <span className="font-medium text-amber-600 dark:text-amber-400">
                    待接受 {pendingCount}
                  </span>
                </>
              )}
              {reservedCount > 0 && (
                <>
                  <span className="text-slate-300 dark:text-slate-700">·</span>
                  <span
                    title="官方暂时保留中，当前不可用、不可发车"
                    className="inline-flex items-center gap-1 whitespace-nowrap rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                  >
                    <Lock className="h-2.5 w-2.5 text-slate-400" />
                    <span>暂留 {reservedCount}</span>
                  </span>
                </>
              )}
              <span className="text-slate-300 dark:text-slate-700">/</span>
              <span className="text-slate-500 dark:text-slate-400">
                上限 {seatLimit} 席
              </span>
              {freeCount > 0 ? (
                <span
                  className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                    isChatGpt
                      ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
                      : 'bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300'
                  }`}
                >
                  空 {freeCount} 席
                </span>
              ) : (
                <span className="whitespace-nowrap rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-600 dark:bg-rose-500/15 dark:text-rose-300">
                  {reservedCount > 0 ? '已满 · 0 可用' : '已满载'}
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              {account.preventOverage && (
                <span
                  title="已开启防超发保护：满员后自动拦截邀请以防止官方额外扣费"
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 dark:text-slate-400"
                >
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
                  <span>防超发</span>
                </span>
              )}
              {freeCount > 0 && (
                <button
                  type="button"
                  onClick={() => onInvite(account)}
                  className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold transition-colors ${
                    isChatGpt
                      ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-500/15 dark:text-emerald-300 dark:hover:bg-emerald-500/25'
                      : 'bg-indigo-50 text-indigo-700 hover:bg-indigo-100 dark:bg-indigo-500/15 dark:text-indigo-300 dark:hover:bg-indigo-500/25'
                  }`}
                >
                  <UserPlus className="h-3 w-3" />
                  <span>邀请上车</span>
                </button>
              )}
            </div>
          </div>

          <div className="mt-2 flex h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
            <div
              style={{ width: `${activePct}%` }}
              className={`h-full transition-all duration-300 ${
                isChatGpt
                  ? 'bg-emerald-500 dark:bg-emerald-400'
                  : 'bg-gradient-to-r from-blue-500 to-indigo-500 dark:from-blue-400 dark:to-indigo-400'
              }`}
            />
            {pendingPct > 0 && (
              <div
                style={{ width: `${pendingPct}%` }}
                title={`待接受邀请 ${pendingCount} 席`}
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
        </div>

        {/* 可视化席位槽位网格（Slot Grid） */}
        <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {/* 1. 已上车成员槽位 */}
          {activeMembers.map((member) => {
            const memberExpiry = formatExpiryBadge(member.memberExpireAt);
            const isOverdue = memberExpiry.tone === 'overdue';
            const isWarning = memberExpiry.tone === 'warning';
            const displayName = member.nickname.trim() || getEmailPrefix(member.memberEmail);

            return (
              <button
                key={member.id}
                type="button"
                onClick={() => onSelectMember(member, account)}
                className={`group/slot flex items-start gap-2.5 rounded-xl border p-2.5 text-left transition-all ${
                  isOverdue
                    ? 'border-rose-200/90 bg-rose-50/45 hover:border-rose-300 hover:bg-rose-50/80 dark:border-rose-500/35 dark:bg-rose-500/8 dark:hover:border-rose-500/55'
                    : isWarning
                      ? 'border-amber-200/90 bg-amber-50/40 hover:border-amber-300 hover:bg-amber-50/75 dark:border-amber-500/35 dark:bg-amber-500/8 dark:hover:border-amber-500/55'
                      : 'border-slate-200/80 bg-white hover:border-slate-300 hover:bg-slate-50/70 dark:border-slate-800 dark:bg-slate-900/80 dark:hover:border-slate-700 dark:hover:bg-slate-800/70'
                }`}
              >
                <div
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-xs font-semibold ${
                    isOverdue
                      ? 'bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300'
                      : isChatGpt
                        ? 'bg-emerald-500/12 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300'
                        : 'bg-indigo-500/12 text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300'
                  }`}
                >
                  {getDisplayInitials(member.nickname, member.memberEmail)}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1">
                    <span className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {displayName}
                    </span>
                    {member.role !== 'member' && (
                      <span className="shrink-0 rounded bg-slate-100 px-1 py-0.2 text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                        {SEAT_ROLE_LABEL[member.role]}
                      </span>
                    )}
                  </div>
                  <p
                    title={member.memberEmail}
                    className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400"
                  >
                    {member.memberEmail}
                  </p>
                  <div className="mt-1.5 flex items-center justify-between gap-1.5">
                    {member.memberExpireAt ? (
                      <span
                        className={`inline-flex shrink-0 items-center whitespace-nowrap rounded px-1.5 py-0.5 text-[10px] font-medium tabular-nums ${
                          isOverdue
                            ? 'bg-rose-100 text-rose-700 dark:bg-rose-500/25 dark:text-rose-200'
                            : isWarning
                              ? 'bg-amber-100 text-amber-800 dark:bg-amber-500/25 dark:text-amber-200'
                              : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                        }`}
                      >
                        {memberExpiry.label}
                      </span>
                    ) : (
                      <span className="min-w-0 truncate text-[10px] text-slate-400 dark:text-slate-500">
                        {member.contactInfo ? member.contactInfo : '长期有效'}
                      </span>
                    )}
                    {member.feeNote && (
                      <span
                        title={member.feeNote}
                        className="min-w-0 truncate text-right text-[10px] text-slate-400 dark:text-slate-500"
                      >
                        {member.feeNote}
                      </span>
                    )}
                  </div>
                </div>
              </button>
            );
          })}

          {/* 2. 待接受邀请槽位（琥珀虚线） */}
          {pendingMembers.map((member) => {
            const displayName = member.nickname.trim() || getEmailPrefix(member.memberEmail);
            return (
              <div
                key={member.id}
                onClick={() => onSelectMember(member, account)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectMember(member, account);
                  }
                }}
                className="group/pending flex items-start gap-2.5 rounded-xl border border-dashed border-amber-300/90 bg-amber-50/50 p-2.5 text-left transition-all hover:border-amber-400 hover:bg-amber-50/90 dark:border-amber-500/45 dark:bg-amber-500/8 dark:hover:border-amber-400/70"
              >
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-xs font-semibold text-amber-700 dark:bg-amber-500/20 dark:text-amber-300">
                  {getDisplayInitials(member.nickname, member.memberEmail)}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-1">
                    <span className="truncate text-xs font-semibold text-amber-950 dark:text-amber-100">
                      {displayName}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onQuickRevokePending(member, account);
                      }}
                      title="撤回此待接受邀请"
                      className="inline-flex shrink-0 items-center gap-0.5 rounded-md border border-amber-300/80 bg-white/90 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 transition-colors hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700 dark:border-amber-500/35 dark:bg-slate-900/90 dark:text-amber-200 dark:hover:border-rose-500/40 dark:hover:bg-rose-500/15 dark:hover:text-rose-300"
                    >
                      <Undo2 className="h-2.5 w-2.5" />
                      <span>撤回</span>
                    </button>
                  </div>
                  <p
                    title={member.memberEmail}
                    className="mt-0.5 truncate text-[11px] text-amber-800/75 dark:text-amber-200/75"
                  >
                    {member.memberEmail}
                  </p>
                  <div className="mt-1.5 flex items-center gap-1.5">
                    <span className="inline-flex items-center rounded bg-amber-100/90 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 dark:bg-amber-500/20 dark:text-amber-200">
                      待接受邀请
                    </span>
                  </div>
                </div>
              </div>
            );
          })}

          {/* 3. 官方暂时保留（不可用）锁定槽位 */}
          {Array.from({ length: reservedSlotRenderCount }).map((_, idx) => (
            <div
              key={`reserved-${idx}`}
              title="官方暂时保留中，当前不可用、不可发车（待官方释放后自动恢复可用）"
              className="flex min-h-[76px] cursor-not-allowed select-none flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-slate-300/90 bg-slate-100/80 p-2.5 text-center text-slate-500 dark:border-slate-700 dark:bg-slate-800/55 dark:text-slate-400"
            >
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-slate-200/85 text-slate-500 dark:bg-slate-700/90 dark:text-slate-300">
                <Lock className="h-3 w-3" />
              </span>
              <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                {collapsedReservedSlots > 0 && idx === reservedSlotRenderCount - 1
                  ? `还有 ${collapsedReservedSlots + 1} 个暂时保留`
                  : '暂时保留'}
              </span>
              <span className="text-[10px] text-slate-400 dark:text-slate-500">
                官方锁定 · 不可发车
              </span>
            </div>
          ))}

          {/* 4. 空余可售槽位 */}
          {Array.from({ length: freeSlotRenderCount }).map((_, idx) => (
            <button
              key={`free-${idx}`}
              type="button"
              onClick={() => onInvite(account)}
              className={`group/free flex min-h-[76px] flex-col items-center justify-center gap-1 rounded-xl border border-dashed p-2.5 text-center transition-all ${
                isChatGpt
                  ? 'border-slate-200/90 bg-slate-50/40 text-slate-400 hover:border-emerald-400/80 hover:bg-emerald-50/50 hover:text-emerald-700 dark:border-slate-700/80 dark:bg-slate-800/25 dark:text-slate-500 dark:hover:border-emerald-500/50 dark:hover:bg-emerald-500/10 dark:hover:text-emerald-300'
                  : 'border-slate-200/90 bg-slate-50/40 text-slate-400 hover:border-indigo-400/80 hover:bg-indigo-50/50 hover:text-indigo-700 dark:border-slate-700/80 dark:bg-slate-800/25 dark:text-slate-500 dark:hover:border-indigo-500/50 dark:hover:bg-indigo-500/10 dark:hover:text-indigo-300'
              }`}
            >
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-white shadow-xs ring-1 ring-slate-200/80 transition-transform group-hover/free:scale-105 dark:bg-slate-800 dark:ring-slate-700">
                <Plus className="h-3.5 w-3.5" />
              </span>
              <span className="text-[11px] font-medium">
                {collapsedFreeSlots > 0 && idx === freeSlotRenderCount - 1
                  ? `还有 ${collapsedFreeSlots + 1} 个空位 · 邀请`
                  : '空位 · 邀请上车'}
              </span>
            </button>
          ))}
        </div>

        {/* 4. 满载防超发保护锁态条 */}
        {freeCount === 0 && (
          <button
            type="button"
            onClick={() =>
              account.preventOverage
                ? onFullLockClick(account)
                : onInvite(account, { overageWarning: true })
            }
            className={`mt-3 flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-xs transition-colors ${
              account.preventOverage
                ? 'border-rose-200/90 bg-rose-50/65 text-rose-700 hover:bg-rose-50 dark:border-rose-500/35 dark:bg-rose-500/10 dark:text-rose-300 dark:hover:bg-rose-500/15'
                : 'border-dashed border-slate-200 bg-slate-50/70 text-slate-600 hover:border-slate-300 hover:bg-slate-100/70 dark:border-slate-700 dark:bg-slate-800/40 dark:text-slate-300'
            }`}
          >
            <span className="inline-flex items-center gap-2 font-medium">
              <Lock className="h-3.5 w-3.5 shrink-0" />
              <span>
                {account.preventOverage
                  ? `已达席位上限（${totalOccupied}/${seatLimit}${reservedCount > 0 ? `，含暂留 ${reservedCount} 席` : ''}）· 防超发保护已锁定`
                  : `已满载（${totalOccupied}/${seatLimit}${reservedCount > 0 ? `，含暂留 ${reservedCount} 席` : ''}）· 点击仍可继续邀请`}
              </span>
            </span>
            <span className="shrink-0 text-[11px] underline decoration-current/40 underline-offset-2">
              {account.preventOverage ? '扩容 / 强制邀请' : '继续邀请'}
            </span>
          </button>
        )}

        {/* 底部标签与备注微行（仅在有内容时呈现，保持卡片呼吸感） */}
        {(account.tags.length > 0 || account.notes.trim()) && (
          <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-2.5 dark:border-slate-800/80">
            {account.tags.slice(0, 4).map((tag) => (
              <span
                key={tag}
                className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300"
              >
                #{tag}
              </span>
            ))}
            {account.notes.trim() && (
              <span
                title={account.notes}
                className="truncate text-[11px] text-slate-400 dark:text-slate-500"
              >
                {account.notes}
              </span>
            )}
          </div>
        )}
      </div>
    </article>
  );
}
