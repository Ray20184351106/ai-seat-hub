import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ExternalLink,
  FileEdit,
  Loader2,
  ShieldAlert,
  Sparkles,
  Target,
  Users,
  X,
  Zap,
} from 'lucide-react';
import type {
  AccountDTO,
  Provider,
  SmartInviteCandidateDTO,
} from '@shared/types';
import { ApiError, api } from '@/lib/api';
import {
  PLAN_META,
  SESSION_STATUS_META,
  addDaysToDateInput,
  copyToClipboard,
  formatExpiryBadge,
  parseEmailBatch,
} from '@/utils/format';
import { ProviderBadgeIcon } from './BrandIcons';
import { useToast } from '@/hooks/useToast';

export interface InviteModalInitialState {
  mode?: 'smart' | 'direct';
  accountId?: string;
  provider?: Provider;
  forceOverageNotice?: boolean;
}

interface InviteModalProps {
  open: boolean;
  initialState?: InviteModalInitialState | null;
  seatHostAccounts: AccountDTO[];
  onClose: () => void;
  onSuccess: (options: { mode: 'automation' | 'manual' }) => void;
}

export function InviteModal({
  open,
  initialState,
  seatHostAccounts,
  onClose,
  onSuccess,
}: InviteModalProps) {
  const toast = useToast();

  const [tab, setTab] = useState<'smart' | 'direct'>('smart');
  const [providerFilter, setProviderFilter] = useState<Provider | 'all'>('chatgpt');
  const [desiredSeats, setDesiredSeats] = useState<number>(1);
  const [memberExpireAt, setMemberExpireAt] = useState<string>('');

  const [candidates, setCandidates] = useState<SmartInviteCandidateDTO[]>([]);
  const [loadingRec, setLoadingRec] = useState(false);

  const [selectedAccountId, setSelectedAccountId] = useState<string>('');
  const [emailsRaw, setEmailsRaw] = useState('');
  const [nickname, setNickname] = useState('');
  const [contactInfo, setContactInfo] = useState('');
  const [feeNote, setFeeNote] = useState('');
  const [execMode, setExecMode] = useState<'automation' | 'manual'>('automation');

  const [submitting, setSubmitting] = useState(false);
  const [overageConflictMsg, setOverageConflictMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const seatHostAccountsRef = useRef(seatHostAccounts);
  seatHostAccountsRef.current = seatHostAccounts;
  const overageAlertRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!overageConflictMsg) return;
    const rafId = window.requestAnimationFrame(() => {
      overageAlertRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [overageConflictMsg]);

  const parsedEmails = useMemo(() => parseEmailBatch(emailsRaw), [emailsRaw]);

  // 自动联动人数：如果用户输入了多个邮箱，人数跟随有效邮箱数量
  const effectiveSeats = parsedEmails.valid.length > 0 ? parsedEmails.valid.length : desiredSeats;

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    setOverageConflictMsg(null);
    setEmailsRaw('');
    setNickname('');
    setContactInfo('');
    setFeeNote('');
    setDesiredSeats(1);
    setMemberExpireAt(addDaysToDateInput(30));
    setExecMode('automation');

    if (initialState?.accountId) {
      setTab(initialState.mode ?? 'direct');
      setSelectedAccountId(initialState.accountId);
      const found = seatHostAccountsRef.current.find((a) => a.id === initialState.accountId);
      if (found) {
        setProviderFilter(found.provider);
      } else if (initialState.provider) {
        setProviderFilter(initialState.provider);
      }
    } else {
      setTab(initialState?.mode ?? 'smart');
      setProviderFilter(initialState?.provider ?? 'chatgpt');
      setSelectedAccountId('');
    }
  }, [open, initialState]);

  // 仅在指定车队模式下尚未选中车队且列表就绪时补选首项，绝不重置已填表单
  useEffect(() => {
    if (!open || tab !== 'direct') return;
    if (!selectedAccountId && seatHostAccounts.length > 0) {
      setSelectedAccountId(seatHostAccounts[0].id);
    }
  }, [open, tab, selectedAccountId, seatHostAccounts]);

  // 拉取智能推荐车队
  useEffect(() => {
    if (!open || tab !== 'smart') return;
    let cancelled = false;
    setLoadingRec(true);

    api
      .getInviteRecommendations({
        provider: providerFilter === 'all' ? undefined : providerFilter,
        seats: Math.max(1, effectiveSeats),
        memberExpireAt: memberExpireAt.trim() || null,
      })
      .then((list) => {
        if (cancelled) return;
        setCandidates(list);
        // 若尚未选车，或当前所选不在推荐列表中，自动选中首位推荐车
        setSelectedAccountId((prev) => {
          if (prev && list.some((c) => c.accountId === prev)) {
            return prev;
          }
          const best = list.find((c) => c.recommended) ?? list[0];
          return best ? best.accountId : '';
        });
      })
      .catch(() => {
        if (!cancelled) setCandidates([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingRec(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, tab, providerFilter, effectiveSeats, memberExpireAt]);

  if (!open) return null;

  const selectedAccount =
    seatHostAccounts.find((a) => a.id === selectedAccountId) ?? null;

  const submitInvite = async (allowOverageOverride: boolean) => {
    setErrorMsg(null);
    if (!allowOverageOverride) {
      setOverageConflictMsg(null);
    }

    if (!selectedAccountId) {
      setErrorMsg('请先选择目标车队主号。');
      return;
    }

    if (parsedEmails.valid.length === 0) {
      setErrorMsg('请输入至少 1 个有效的受邀邮箱。');
      return;
    }

    if (parsedEmails.invalid.length > 0) {
      setErrorMsg(`检测到 ${parsedEmails.invalid.length} 个格式有误的邮箱，请先修正：${parsedEmails.invalid.slice(0, 3).join('、')}`);
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.sendBatchInvites({
        accountId: selectedAccountId,
        mode: execMode,
        allowOverageOverride,
        invites: parsedEmails.valid.map((email) => ({
          email,
          nickname: nickname.trim() || undefined,
          contactInfo: contactInfo.trim() || undefined,
          memberExpireAt: memberExpireAt.trim() || null,
          feeNote: feeNote.trim() || undefined,
        })),
      });

      if (res.mode === 'automation') {
        const emailText = parsedEmails.valid.join('\n');
        const copied = await copyToClipboard(emailText);
        toast.success(
          copied
            ? `已复制 ${parsedEmails.valid.length} 个受邀邮箱并打开专属 Google Chrome`
            : `已打开专属 Google Chrome（共 ${parsedEmails.valid.length} 个受邀邮箱）`,
          '请在官方成员页粘贴发送邀请，本地待接受台账已同步登记',
        );
      } else {
        toast.success(
          '已登记至本地席位台账',
          `${res.account.alias || res.account.email} 新增 ${parsedEmails.valid.length} 位待接受成员`,
        );
      }

      onSuccess({ mode: res.mode });
      onClose();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setOverageConflictMsg(err.message);
        return;
      }
      const msg = err instanceof Error ? err.message : '发起邀请失败，请稍后重试';
      setErrorMsg(msg);
      toast.error('发起邀请失败', msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[65] flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="animate-modal-in flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-500 to-indigo-600 text-white shadow-sm">
              <Zap className="h-4.5 w-4.5" />
            </div>
            <div>
              <h2 className="text-[15px] font-semibold text-slate-900 dark:text-slate-100">
                智能选车与批量邀请
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                自动匹配最合适的空余车队，支持单人/批量导入与防超发安全拦截
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        {/* Mode Switcher */}
        <div className="border-b border-slate-100 bg-slate-50/70 px-6 py-2.5 dark:border-slate-800 dark:bg-slate-900/60">
          <div className="inline-flex rounded-xl bg-slate-200/70 p-1 dark:bg-slate-800">
            <button
              type="button"
              onClick={() => {
                setTab('smart');
                setOverageConflictMsg(null);
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all ${
                tab === 'smart'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5 text-amber-500" />
              <span>智能选车推荐</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('direct');
                setOverageConflictMsg(null);
                if (!selectedAccountId && seatHostAccounts[0]) {
                  setSelectedAccountId(seatHostAccounts[0].id);
                }
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all ${
                tab === 'direct'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <Target className="h-3.5 w-3.5 text-indigo-500" />
              <span>指定车队邀请</span>
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          {/* 1. 目标车队选择 */}
          {tab === 'smart' ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { key: 'chatgpt', label: 'ChatGPT Team' },
                      { key: 'gemini', label: 'Google 家庭组' },
                      { key: 'all', label: '不限平台' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => {
                        setProviderFilter(opt.key);
                        setOverageConflictMsg(null);
                      }}
                      className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                        providerFilter === opt.key
                          ? opt.key === 'chatgpt'
                            ? 'border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-300'
                            : opt.key === 'gemini'
                              ? 'border-indigo-300 bg-indigo-50 text-indigo-700 dark:border-indigo-500/40 dark:bg-indigo-500/15 dark:text-indigo-300'
                              : 'border-slate-300 bg-slate-900 text-white dark:border-slate-600 dark:bg-white dark:text-slate-900'
                          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-2 text-xs">
                  <span className="text-slate-500 dark:text-slate-400">预计上车</span>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    value={effectiveSeats}
                    disabled={parsedEmails.valid.length > 0}
                    onChange={(e) => setDesiredSeats(Math.max(1, Number(e.target.value) || 1))}
                    className="w-14 rounded-lg border border-slate-200 bg-white px-2 py-1 text-center font-semibold tabular-nums text-slate-900 outline-none disabled:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  />
                  <span className="text-slate-500 dark:text-slate-400">席</span>
                </div>
              </div>

              {loadingRec ? (
                <div className="flex items-center justify-center gap-2 rounded-xl border border-slate-200/80 bg-slate-50/70 py-6 text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-800/40 dark:text-slate-400">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>正在计算最优车队匹配方案...</span>
                </div>
              ) : candidates.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-4 py-5 text-center text-xs text-slate-500 dark:border-slate-700 dark:bg-slate-800/40 dark:text-slate-400">
                  当前筛选条件下暂无可用车队主号，请切换平台或先新增车队主号。
                </div>
              ) : (
                <div className="grid max-h-[210px] grid-cols-1 gap-2 overflow-y-auto p-0.5 sm:grid-cols-2">
                  {candidates.map((item) => {
                    const isSelected = selectedAccountId === item.accountId;
                    const sessionMeta = SESSION_STATUS_META[item.sessionStatus];
                    const expiry = formatExpiryBadge(item.expireAt);
                    const isGpt = item.provider === 'chatgpt';
                    const isFull = item.freeSeats <= 0;
                    const isRecommended = item.recommended && !isFull;

                    return (
                      <button
                        key={item.accountId}
                        type="button"
                        onClick={() => {
                          setSelectedAccountId(item.accountId);
                          setOverageConflictMsg(null);
                        }}
                        className={`relative flex flex-col rounded-xl border p-3 text-left transition-all ${
                          isSelected
                            ? isGpt
                              ? 'border-emerald-500 bg-emerald-50/60 ring-1 ring-emerald-500/25 dark:border-emerald-500/70 dark:bg-emerald-500/12'
                              : 'border-indigo-500 bg-indigo-50/60 ring-1 ring-indigo-500/25 dark:border-indigo-500/70 dark:bg-indigo-500/12'
                            : isFull
                              ? 'border-slate-200/75 bg-slate-50/70 opacity-80 hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900/60 dark:hover:border-slate-700'
                              : 'border-slate-200/85 bg-white hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-2">
                            <ProviderBadgeIcon provider={item.provider} size="sm" />
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                                  {item.alias || item.email}
                                </span>
                                {isRecommended && (
                                  <span className="shrink-0 whitespace-nowrap rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-500/20 dark:text-amber-300">
                                    推荐
                                  </span>
                                )}
                                {isFull && (
                                  <span className="shrink-0 whitespace-nowrap rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700 dark:bg-rose-500/20 dark:text-rose-300">
                                    满载
                                  </span>
                                )}
                              </div>
                              <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                                {item.email}
                              </p>
                            </div>
                          </div>
                          <span
                            className={`flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-full border ${
                              isSelected
                                ? 'border-emerald-600 bg-emerald-600 text-white'
                                : 'border-slate-300 dark:border-slate-600'
                            }`}
                          >
                            {isSelected && <Check className="h-3 w-3" />}
                          </span>
                        </div>

                        <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px] tabular-nums">
                          <span
                            className={`whitespace-nowrap rounded-md px-1.5 py-0.5 font-semibold ${
                              item.freeSeats >= effectiveSeats
                                ? 'bg-emerald-100/80 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300'
                                : 'bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300'
                            }`}
                          >
                            {isFull ? `已满 · 0 / ${item.seatLimit} 席` : `空 ${item.freeSeats} / ${item.seatLimit} 席`}
                          </span>
                          {item.reservedSeats > 0 && (
                            <span
                              title="官方暂时保留中，不可用、不可发车"
                              className="whitespace-nowrap rounded-md bg-slate-200/80 px-1.5 py-0.5 font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                            >
                              暂留 {item.reservedSeats} 席
                            </span>
                          )}
                          <span className="whitespace-nowrap rounded-md bg-slate-100 px-1.5 py-0.5 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                            {sessionMeta.label}
                          </span>
                          {item.expireAt && (
                            <span className="whitespace-nowrap text-slate-400 dark:text-slate-500">
                              主号{expiry.label}
                            </span>
                          )}
                        </div>

                        {item.reason && (
                          <p className="mt-1.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                            {item.reason}
                          </p>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                选择目标车队主号 <span className="text-rose-500">*</span>
              </label>
              <select
                value={selectedAccountId}
                onChange={(e) => {
                  setSelectedAccountId(e.target.value);
                  setOverageConflictMsg(null);
                }}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              >
                <option value="">请选择车队主号...</option>
                {seatHostAccounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    [{PLAN_META[acc.planType]?.shortLabel ?? acc.planType}] {acc.alias || acc.email} — 空{' '}
                    {acc.freeSeatCount} 席（已占 {acc.activeSeatCount} · 待接受 {acc.pendingSeatCount}
                    {acc.reservedSeats > 0 ? ` · 暂留 ${acc.reservedSeats}` : ''} / 上限{' '}
                    {acc.seatLimit}）
                  </option>
                ))}
              </select>
              {selectedAccount && (
                <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <span>主号：{selectedAccount.email}</span>
                  <span>·</span>
                  <span
                    className={
                      selectedAccount.freeSeatCount > 0
                        ? 'font-semibold text-emerald-600 dark:text-emerald-400'
                        : 'font-semibold text-rose-600 dark:text-rose-400'
                    }
                  >
                    {selectedAccount.freeSeatCount > 0
                      ? `当前可用 ${selectedAccount.freeSeatCount} 席`
                      : '当前可用 0 席（已满载）'}
                  </span>
                  {selectedAccount.reservedSeats > 0 && (
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                      暂留 {selectedAccount.reservedSeats} 席（不可用）
                    </span>
                  )}
                  {selectedAccount.preventOverage && (
                    <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                      防超发保护已开启
                    </span>
                  )}
                </div>
              )}
            </div>
          )}

          {/* 2. 受邀邮箱输入 */}
          <div>
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                <Users className="h-3.5 w-3.5 text-slate-400" />
                <span>受邀成员邮箱（支持单人或批量粘贴）</span>
                <span className="text-rose-500">*</span>
              </label>
              <div className="flex items-center gap-2 text-[11px] tabular-nums">
                {parsedEmails.valid.length > 0 && (
                  <span className="rounded-full bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                    已识别 {parsedEmails.valid.length} 个邮箱
                  </span>
                )}
                {parsedEmails.duplicatesRemoved > 0 && (
                  <span className="text-slate-400">
                    已自动去重 {parsedEmails.duplicatesRemoved} 个
                  </span>
                )}
              </div>
            </div>
            <textarea
              rows={3}
              value={emailsRaw}
              onChange={(e) => {
                setEmailsRaw(e.target.value);
                setOverageConflictMsg(null);
              }}
              placeholder="输入 1 个或多个客户邮箱，支持换行、逗号或分号分隔，例如：&#10;alice@gmail.com&#10;bob@outlook.com"
              className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 font-mono text-xs leading-relaxed text-slate-900 outline-none placeholder:font-sans placeholder:text-slate-400 focus:border-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:placeholder:text-slate-500"
            />
            {parsedEmails.invalid.length > 0 && (
              <p className="mt-1.5 text-xs text-rose-600 dark:text-rose-400">
                格式无效：{parsedEmails.invalid.join('、')}
              </p>
            )}
          </div>

          {/* 3. 客户拼车台账（可选） */}
          <div className="rounded-2xl border border-slate-200/80 bg-slate-50/60 p-4 dark:border-slate-800 dark:bg-slate-800/35">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                客户拼车台账（选填，将随邀请一并保存）
              </span>
              <div className="flex items-center gap-1">
                {[
                  { label: '+30天', days: 30 },
                  { label: '+90天', days: 90 },
                  { label: '+1年', days: 365 },
                ].map((btn) => (
                  <button
                    key={btn.label}
                    type="button"
                    onClick={() => setMemberExpireAt(addDaysToDateInput(btn.days))}
                    className="rounded-md bg-white px-2 py-0.5 text-[10px] font-medium text-slate-600 shadow-2xs ring-1 ring-slate-200/80 hover:bg-slate-100 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700"
                  >
                    {btn.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <input
                type="text"
                value={nickname}
                onChange={(e) => setNickname(e.target.value)}
                placeholder="客户昵称（如：张先生）"
                className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 outline-none placeholder:text-slate-400 focus:border-slate-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
              <input
                type="text"
                value={contactInfo}
                onChange={(e) => setContactInfo(e.target.value)}
                placeholder="微信 / 来源（如：闲鱼/微信名）"
                className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 outline-none placeholder:text-slate-400 focus:border-slate-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
              <input
                type="date"
                value={memberExpireAt}
                onChange={(e) => setMemberExpireAt(e.target.value)}
                className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 tabular-nums outline-none focus:border-slate-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
              <input
                type="text"
                value={feeNote}
                onChange={(e) => setFeeNote(e.target.value)}
                placeholder="金额备注（如：月付 ¥45 已收）"
                className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 outline-none placeholder:text-slate-400 focus:border-slate-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          {/* 4. 执行方式切换 */}
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => setExecMode('automation')}
              className={`flex items-start gap-2.5 rounded-xl border p-3 text-left transition-all ${
                execMode === 'automation'
                  ? 'border-emerald-500/80 bg-emerald-50/60 ring-1 ring-emerald-500/20 dark:border-emerald-500/60 dark:bg-emerald-500/12'
                  : 'border-slate-200 bg-white hover:border-slate-300 dark:border-slate-700 dark:bg-slate-800/40'
              }`}
            >
              <ExternalLink className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <div>
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  复制邮箱 + 打开专属 Chrome 直达
                </div>
                <p className="mt-0.5 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                  登记待接受台账、自动复制受邀邮箱并拉起该主号专属独立 Chrome 直达官方成员页，粘贴即可发送
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setExecMode('manual')}
              className={`flex items-start gap-2.5 rounded-xl border p-3 text-left transition-all ${
                execMode === 'manual'
                  ? 'border-indigo-500/80 bg-indigo-50/60 ring-1 ring-indigo-500/20 dark:border-indigo-500/60 dark:bg-indigo-500/12'
                  : 'border-slate-200 bg-white hover:border-slate-300 dark:border-slate-700 dark:bg-slate-800/40'
              }`}
            >
              <FileEdit className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400" />
              <div>
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  仅登记本地台账
                </div>
                <p className="mt-0.5 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                  不打开浏览器，仅在平台记录待接受席位与客户拼车到期信息
                </p>
              </div>
            </button>
          </div>

          {/* 常规错误提示 */}
          {errorMsg && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700 dark:border-rose-500/35 dark:bg-rose-500/10 dark:text-rose-300">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* HTTP 409 防超发拦截高危二次确认区 */}
          {overageConflictMsg && (
            <div
              ref={overageAlertRef}
              className="rounded-2xl border border-rose-300 bg-rose-50/90 p-4 dark:border-rose-500/50 dark:bg-rose-950/45"
            >
              <div className="flex items-start gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-rose-100 text-rose-600 dark:bg-rose-500/20 dark:text-rose-300">
                  <ShieldAlert className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <h4 className="text-xs font-bold text-rose-900 dark:text-rose-200">
                    防超发保护已拦截本次邀请
                  </h4>
                  <p className="mt-1 text-xs leading-relaxed text-rose-800 dark:text-rose-200/90">
                    {overageConflictMsg}
                  </p>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setOverageConflictMsg(null)}
                      disabled={submitting}
                      className="rounded-xl border border-rose-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-rose-500/30 dark:bg-slate-900 dark:text-slate-200"
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      onClick={() => void submitInvite(true)}
                      disabled={submitting}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-rose-700 disabled:opacity-60"
                    >
                      {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      <span>我已知晓额外扣费风险，仍继续发送</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-slate-100 bg-slate-50/70 px-6 py-3.5 dark:border-slate-800 dark:bg-slate-900/95">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {selectedAccount ? (
              <span>
                已选：<strong className="font-semibold text-slate-800 dark:text-slate-100">{selectedAccount.alias || selectedAccount.email}</strong>
              </span>
            ) : (
              <span>尚未选择目标车队</span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              取消
            </button>
            <button
              type="button"
              onClick={() => void submitInvite(false)}
              disabled={submitting || !selectedAccountId || parsedEmails.valid.length === 0}
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 px-5 py-2 text-xs font-semibold text-white shadow-sm transition-all hover:from-emerald-500 hover:to-teal-500 disabled:opacity-50"
            >
              {submitting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5" />
              )}
              <span>
                {execMode === 'automation'
                  ? `复制邮箱并打开 Chrome${parsedEmails.valid.length > 0 ? ` (${parsedEmails.valid.length})` : ''}`
                  : `登记本地台账${parsedEmails.valid.length > 0 ? ` (${parsedEmails.valid.length})` : ''}`}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
