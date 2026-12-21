import { useEffect, useRef, useState } from 'react';
import {
  CalendarClock,
  ExternalLink,
  FileEdit,
  Loader2,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import type {
  AccountDTO,
  SeatMemberDTO,
  SeatRole,
  SeatStatus,
} from '@shared/types';
import { api } from '@/lib/api';
import {
  SEAT_ROLE_LABEL,
  SEAT_STATUS_META,
  addDaysToDateInput,
  copyToClipboard,
  formatExpiryBadge,
} from '@/utils/format';
import { ProviderBadgeIcon } from './BrandIcons';
import { useToast } from '@/hooks/useToast';

interface MemberDetailModalProps {
  open: boolean;
  member: SeatMemberDTO | null;
  account?: AccountDTO | null;
  seatHostAccounts: AccountDTO[];
  defaultAccountId?: string;
  onClose: () => void;
  onSaved: () => void;
  onAutomationTriggered?: () => void;
}

export function MemberDetailModal({
  open,
  member,
  account,
  seatHostAccounts,
  defaultAccountId,
  onClose,
  onSaved,
  onAutomationTriggered,
}: MemberDetailModalProps) {
  const toast = useToast();
  const isEdit = Boolean(member);

  const [selectedAccountId, setSelectedAccountId] = useState('');
  const [memberEmail, setMemberEmail] = useState('');
  const [role, setRole] = useState<SeatRole>('member');
  const [seatStatus, setSeatStatus] = useState<SeatStatus>('active');
  const [nickname, setNickname] = useState('');
  const [contactInfo, setContactInfo] = useState('');
  const [memberExpireAt, setMemberExpireAt] = useState('');
  const [feeNote, setFeeNote] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const seatHostAccountsRef = useRef(seatHostAccounts);
  seatHostAccountsRef.current = seatHostAccounts;

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    setActionLoading(null);

    if (member) {
      setSelectedAccountId(member.accountId);
      setMemberEmail(member.memberEmail);
      setRole(member.role);
      setSeatStatus(member.seatStatus);
      setNickname(member.nickname ?? '');
      setContactInfo(member.contactInfo ?? '');
      setMemberExpireAt(member.memberExpireAt ? member.memberExpireAt.slice(0, 10) : '');
      setFeeNote(member.feeNote ?? '');
    } else {
      setSelectedAccountId(defaultAccountId || seatHostAccountsRef.current[0]?.id || '');
      setMemberEmail('');
      setRole('member');
      setSeatStatus('active');
      setNickname('');
      setContactInfo('');
      setMemberExpireAt(addDaysToDateInput(30));
      setFeeNote('');
    }
  }, [open, member, defaultAccountId]);

  // 仅在新增模式且尚未选中车队时自动补选首项，绝不因后台刷新覆盖已填内容
  useEffect(() => {
    if (!open || member) return;
    if (!selectedAccountId && seatHostAccounts.length > 0) {
      setSelectedAccountId(defaultAccountId || seatHostAccounts[0].id);
    }
  }, [open, member, defaultAccountId, selectedAccountId, seatHostAccounts]);

  if (!open) return null;

  const targetAccount =
    account ?? seatHostAccounts.find((a) => a.id === selectedAccountId) ?? null;

  const expiryInfo = formatExpiryBadge(memberExpireAt || null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!isEdit && !selectedAccountId) {
      setErrorMsg('请先选择所属车队主号。');
      return;
    }

    const emailTrimmed = memberEmail.trim();
    if (!emailTrimmed) {
      setErrorMsg('请输入成员邮箱。');
      return;
    }

    setSubmitting(true);
    try {
      if (isEdit && member) {
        await api.updateMember(member.id, {
          role,
          seatStatus,
          nickname: nickname.trim(),
          contactInfo: contactInfo.trim(),
          memberExpireAt: memberExpireAt.trim() || null,
          feeNote: feeNote.trim(),
        });
        toast.success('客户台账已更新', nickname.trim() || member.memberEmail);
      } else {
        await api.upsertAccountMember(selectedAccountId, {
          memberEmail: emailTrimmed,
          role,
          seatStatus,
          nickname: nickname.trim(),
          contactInfo: contactInfo.trim(),
          memberExpireAt: memberExpireAt.trim() || null,
          feeNote: feeNote.trim(),
          sourceMode: 'manual',
        });
        toast.success('成员台账已录入', emailTrimmed);
      }
      onSaved();
      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '保存成员失败';
      setErrorMsg(msg);
      toast.error('保存失败', msg);
    } finally {
      setSubmitting(false);
    }
  };

  const handleAutoRemove = async () => {
    if (!member) return;
    setActionLoading('auto_remove');
    try {
      const copied = await copyToClipboard(member.memberEmail);
      await api.removeMember(member.accountId, member.memberEmail);
      toast.success(
        copied ? '已复制邮箱并打开专属 Chrome' : '已打开专属 Chrome',
        `请在官方成员页确认移除 ${member.memberEmail}，本地台账已同步标记已下车`,
      );
      onSaved();
      onAutomationTriggered?.();
      onClose();
    } catch (err) {
      toast.error('打开 Chrome 移除失败', err instanceof Error ? err.message : '请稍后重试');
    } finally {
      setActionLoading(null);
    }
  };

  const handleLocalMarkRemoved = async () => {
    if (!member) return;
    setActionLoading('local_remove');
    try {
      await api.updateMember(member.id, { seatStatus: 'removed' });
      toast.success('已仅更新本地台账', `${member.memberEmail} 已标记为已下车并释放空位`);
      onSaved();
      onClose();
    } catch (err) {
      toast.error('标记移除失败', err instanceof Error ? err.message : '请稍后重试');
    } finally {
      setActionLoading(null);
    }
  };

  const handleAutoRevoke = async () => {
    if (!member) return;
    setActionLoading('auto_revoke');
    try {
      const copied = await copyToClipboard(member.memberEmail);
      await api.revokeInvite(member.accountId, member.memberEmail);
      toast.success(
        copied ? '已复制邮箱并打开专属 Chrome' : '已打开专属 Chrome',
        `请在官方成员页确认撤回 ${member.memberEmail}，本地台账已同步释放空位`,
      );
      onSaved();
      onAutomationTriggered?.();
      onClose();
    } catch (err) {
      toast.error('打开 Chrome 撤回失败', err instanceof Error ? err.message : '请稍后重试');
    } finally {
      setActionLoading(null);
    }
  };

  const handleLocalDelete = async () => {
    if (!member) return;
    setActionLoading('local_delete');
    try {
      await api.deleteMember(member.id);
      toast.success(
        member.seatStatus === 'pending' ? '已仅更新本地台账' : '已删除该成员记录',
        member.seatStatus === 'pending'
          ? `${member.memberEmail} 已撤回并释放空位`
          : member.memberEmail,
      );
      onSaved();
      onClose();
    } catch (err) {
      toast.error('删除记录失败', err instanceof Error ? err.message : '请稍后重试');
    } finally {
      setActionLoading(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[65] flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="animate-modal-in flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4 dark:border-slate-800">
          <div className="flex min-w-0 items-center gap-2.5">
            {targetAccount && <ProviderBadgeIcon provider={targetAccount.provider} size="sm" />}
            <div className="min-w-0">
              <h2 className="truncate text-[15px] font-semibold text-slate-900 dark:text-slate-100">
                {isEdit ? '编辑客户拼车台账' : '手动补录席位成员'}
              </h2>
              <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                {targetAccount
                  ? `所属车队：${targetAccount.alias || targetAccount.email}`
                  : '同步官方席位时将永久保留以下本地备注与到期日'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
            {errorMsg && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-500/35 dark:bg-rose-500/10 dark:text-rose-300">
                {errorMsg}
              </div>
            )}

            {!isEdit && (
              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  所属车队主号 <span className="text-rose-500">*</span>
                </label>
                <select
                  required
                  value={selectedAccountId}
                  onChange={(e) => setSelectedAccountId(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  {seatHostAccounts.length === 0 ? (
                    <option value="">暂无车队主号，请先新增车队</option>
                  ) : (
                    seatHostAccounts.map((host) => (
                      <option key={host.id} value={host.id}>
                        {host.alias || host.email}（空 {host.freeSeatCount} / 上限 {host.seatLimit} 席）
                      </option>
                    ))
                  )}
                </select>
              </div>
            )}

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                成员邮箱 {!isEdit && <span className="text-rose-500">*</span>}
              </label>
              <input
                type="email"
                required
                disabled={isEdit}
                value={memberEmail}
                onChange={(e) => setMemberEmail(e.target.value)}
                placeholder="customer@gmail.com"
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none placeholder:text-slate-400 focus:border-slate-400 disabled:bg-slate-50 disabled:text-slate-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:disabled:bg-slate-800/50 dark:disabled:text-slate-400"
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  客户昵称
                </label>
                <input
                  type="text"
                  value={nickname}
                  onChange={(e) => setNickname(e.target.value)}
                  placeholder="如：王总 / 小林"
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none placeholder:text-slate-400 focus:border-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  微信 / 联系方式 / 来源
                </label>
                <input
                  type="text"
                  value={contactInfo}
                  onChange={(e) => setContactInfo(e.target.value)}
                  placeholder="如：微信号 wx_xxx / 闲鱼"
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none placeholder:text-slate-400 focus:border-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
            </div>

            <div>
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                <label className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 dark:text-slate-300">
                  <CalendarClock className="h-3.5 w-3.5 text-slate-400" />
                  <span>个人拼车到期日</span>
                  {memberExpireAt && (
                    <span
                      className={`ml-1 rounded px-1.5 py-0.5 text-[10px] font-medium tabular-nums ${
                        expiryInfo.tone === 'overdue'
                          ? 'bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300'
                          : expiryInfo.tone === 'warning'
                            ? 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-200'
                            : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                      }`}
                    >
                      {expiryInfo.label}
                    </span>
                  )}
                </label>
                <div className="flex items-center gap-1">
                  {[
                    { label: '+30天', days: 30 },
                    { label: '+90天', days: 90 },
                    { label: '+1年', days: 365 },
                  ].map((btn) => (
                    <button
                      key={btn.label}
                      type="button"
                      onClick={() =>
                        setMemberExpireAt(addDaysToDateInput(btn.days, memberExpireAt || null))
                      }
                      className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 transition-colors hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                    >
                      {btn.label}
                    </button>
                  ))}
                  {memberExpireAt && (
                    <button
                      type="button"
                      onClick={() => setMemberExpireAt('')}
                      className="rounded-md px-1.5 py-0.5 text-[10px] text-slate-400 hover:text-rose-500"
                    >
                      清空
                    </button>
                  )}
                </div>
              </div>
              <input
                type="date"
                value={memberExpireAt}
                onChange={(e) => setMemberExpireAt(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 tabular-nums outline-none focus:border-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                费用 / 拼车备注
              </label>
              <input
                type="text"
                value={feeNote}
                onChange={(e) => setFeeNote(e.target.value)}
                placeholder="如：季付 ¥120 已收 / 朋友自用"
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none placeholder:text-slate-400 focus:border-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  角色
                </label>
                <select
                  value={role}
                  onChange={(e) => setRole(e.target.value as SeatRole)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  {(Object.keys(SEAT_ROLE_LABEL) as SeatRole[]).map((r) => (
                    <option key={r} value={r}>
                      {SEAT_ROLE_LABEL[r]}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  席位状态
                </label>
                <select
                  value={seatStatus}
                  onChange={(e) => setSeatStatus(e.target.value as SeatStatus)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  {(Object.keys(SEAT_STATUS_META) as SeatStatus[]).map((st) => (
                    <option key={st} value={st}>
                      {SEAT_STATUS_META[st].label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* 席位移除 / 撤回操作区 */}
            {isEdit && member && (
              <div className="rounded-2xl border border-slate-200/80 bg-slate-50/75 p-3.5 dark:border-slate-800 dark:bg-slate-800/40">
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  {member.seatStatus === 'pending'
                    ? '撤回待接受邀请'
                    : member.seatStatus === 'active'
                      ? '移除成员下车'
                      : '清理历史记录'}
                </div>
                <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                  {member.seatStatus === 'pending'
                    ? '可自动复制邮箱并打开该主号专属 Chrome 直达官方成员页撤回（同步更新台账），或仅更新本地台账。'
                    : member.seatStatus === 'active'
                      ? '可自动复制邮箱并打开该主号专属 Chrome 直达官方成员页移除（同步更新台账），或仅更新本地台账。'
                      : '该成员已处于已下车状态，可彻底删除本地历史记录。'}
                </p>

                <div className="mt-3 flex flex-wrap gap-2">
                  {member.seatStatus === 'pending' && (
                    <>
                      <button
                        type="button"
                        onClick={handleAutoRevoke}
                        disabled={Boolean(actionLoading)}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-amber-700 disabled:opacity-60"
                      >
                        {actionLoading === 'auto_revoke' ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <ExternalLink className="h-3.5 w-3.5" />
                        )}
                        <span>复制邮箱 + 打开专属 Chrome 操作（同步更新台账）</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleLocalDelete}
                        disabled={Boolean(actionLoading)}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-rose-500/40 dark:hover:bg-rose-500/10 dark:hover:text-rose-300"
                      >
                        {actionLoading === 'local_delete' ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Undo2 className="h-3.5 w-3.5" />
                        )}
                        <span>仅更新本地台账</span>
                      </button>
                    </>
                  )}

                  {member.seatStatus === 'active' && (
                    <>
                      <button
                        type="button"
                        onClick={handleAutoRemove}
                        disabled={Boolean(actionLoading)}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-rose-700 disabled:opacity-60"
                      >
                        {actionLoading === 'auto_remove' ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <ExternalLink className="h-3.5 w-3.5" />
                        )}
                        <span>复制邮箱 + 打开专属 Chrome 操作（同步更新台账）</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleLocalMarkRemoved}
                        disabled={Boolean(actionLoading)}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-rose-500/40 dark:hover:bg-rose-500/10 dark:hover:text-rose-300"
                      >
                        {actionLoading === 'local_remove' ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <FileEdit className="h-3.5 w-3.5" />
                        )}
                        <span>仅更新本地台账</span>
                      </button>
                    </>
                  )}

                  {member.seatStatus === 'removed' && (
                    <button
                      type="button"
                      onClick={handleLocalDelete}
                      disabled={Boolean(actionLoading)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-medium text-rose-700 transition-colors hover:bg-rose-100 disabled:opacity-60 dark:border-rose-500/35 dark:bg-rose-500/10 dark:text-rose-300"
                    >
                      {actionLoading === 'local_delete' ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="h-3.5 w-3.5" />
                      )}
                      <span>删除本地记录</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-slate-100 bg-slate-50/70 px-5 py-3.5 dark:border-slate-800 dark:bg-slate-900/95">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60 dark:bg-white dark:text-slate-900 dark:hover:bg-slate-200"
            >
              {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>{isEdit ? '保存台账' : '确认录入'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
