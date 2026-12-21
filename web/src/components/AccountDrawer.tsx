import { useEffect, useState } from 'react';
import {
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Loader2,
  Plus,
  ShieldCheck,
  Tag,
  Users,
  X,
} from 'lucide-react';
import type {
  AccountDTO,
  AccountStatus,
  CreateAccountInput,
  PlanType,
  Provider,
  UpdateAccountInput,
} from '@shared/types';
import { api } from '@/lib/api';
import {
  ACCOUNT_STATUS_META,
  PLAN_META,
  PLANS_BY_PROVIDER,
  PROVIDER_META,
  addDaysToDateInput,
} from '@/utils/format';
import { ChatGptMark, GeminiMark } from './BrandIcons';
import { useToast } from '@/hooks/useToast';

export interface AccountDrawerPreset {
  provider?: Provider;
  planType?: PlanType;
  isSeatHost?: boolean;
  seatLimit?: number;
}

interface AccountDrawerProps {
  open: boolean;
  editingAccount: AccountDTO | null;
  preset?: AccountDrawerPreset | null;
  onClose: () => void;
  onSaved: (account: AccountDTO) => void;
}

export function AccountDrawer({
  open,
  editingAccount,
  preset,
  onClose,
  onSaved,
}: AccountDrawerProps) {
  const toast = useToast();
  const isEdit = Boolean(editingAccount);

  const [provider, setProvider] = useState<Provider>('chatgpt');
  const [planType, setPlanType] = useState<PlanType>('chatgpt_team');
  const [email, setEmail] = useState('');
  const [alias, setAlias] = useState('');
  const [status, setStatus] = useState<AccountStatus>('active');
  const [expireAt, setExpireAt] = useState('');
  const [recoveryEmail, setRecoveryEmail] = useState('');

  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [clearPassword, setClearPassword] = useState(false);

  const [totpSecret, setTotpSecret] = useState('');
  const [clearTotp, setClearTotp] = useState(false);

  const [isSeatHost, setIsSeatHost] = useState(true);
  const [seatLimit, setSeatLimit] = useState<number>(5);
  const [reservedSeats, setReservedSeats] = useState<number>(0);
  const [preventOverage, setPreventOverage] = useState(true);

  const [proxyUrl, setProxyUrl] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState('');
  const [notes, setNotes] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    setShowPassword(false);
    setClearPassword(false);
    setClearTotp(false);
    setPassword('');
    setTotpSecret('');
    setTagInput('');

    if (editingAccount) {
      setProvider(editingAccount.provider);
      setPlanType(editingAccount.planType);
      setEmail(editingAccount.email);
      setAlias(editingAccount.alias);
      setStatus(editingAccount.status);
      setExpireAt(editingAccount.expireAt ? editingAccount.expireAt.slice(0, 10) : '');
      setRecoveryEmail(editingAccount.recoveryEmail ?? '');
      setIsSeatHost(editingAccount.isSeatHost);
      setSeatLimit(editingAccount.seatLimit);
      setReservedSeats(Math.max(0, editingAccount.reservedSeats ?? 0));
      setPreventOverage(editingAccount.preventOverage);
      setProxyUrl(editingAccount.proxyUrl ?? '');
      setTags(editingAccount.tags ?? []);
      setNotes(editingAccount.notes ?? '');
    } else {
      const nextProvider = preset?.provider ?? 'chatgpt';
      const nextPlan =
        preset?.planType ?? (nextProvider === 'chatgpt' ? 'chatgpt_team' : 'google_one_family');
      const meta = PLAN_META[nextPlan];
      setProvider(nextProvider);
      setPlanType(nextPlan);
      setEmail('');
      setAlias('');
      setStatus('active');
      setExpireAt('');
      setRecoveryEmail('');
      setIsSeatHost(preset?.isSeatHost ?? meta.defaultIsSeatHost);
      setSeatLimit(preset?.seatLimit ?? meta.defaultSeatLimit);
      setReservedSeats(0);
      setPreventOverage(true);
      setProxyUrl('');
      setTags([]);
      setNotes('');
    }
  }, [open, editingAccount, preset]);

  if (!open) return null;

  const handleProviderChange = (next: Provider) => {
    setProvider(next);
    const validPlans = PLANS_BY_PROVIDER[next];
    if (!validPlans.includes(planType)) {
      const nextPlan = validPlans[0];
      setPlanType(nextPlan);
      if (!isEdit) {
        const meta = PLAN_META[nextPlan];
        setIsSeatHost(meta.defaultIsSeatHost);
        setSeatLimit(meta.defaultSeatLimit);
      }
    }
  };

  const handlePlanChange = (nextPlan: PlanType) => {
    setPlanType(nextPlan);
    if (!isEdit) {
      const meta = PLAN_META[nextPlan];
      setIsSeatHost(meta.defaultIsSeatHost);
      setSeatLimit(meta.defaultIsSeatHost ? Math.max(1, meta.defaultSeatLimit) : 0);
    }
  };

  const handleAddTag = () => {
    const pieces = tagInput
      .split(/[,，\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (pieces.length === 0) return;
    setTags((prev) => Array.from(new Set([...prev, ...pieces])));
    setTagInput('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setErrorMsg('请输入账号邮箱。');
      return;
    }

    const finalTags = tagInput.trim()
      ? Array.from(
          new Set([
            ...tags,
            ...tagInput
              .split(/[,，\s]+/)
              .map((s) => s.trim())
              .filter(Boolean),
          ]),
        )
      : tags;

    const normalizedSeatLimit = isSeatHost ? Math.max(1, Number(seatLimit) || 1) : 0;
    const normalizedReservedSeats = isSeatHost ? Math.max(0, Math.floor(Number(reservedSeats) || 0)) : 0;

    setSubmitting(true);
    try {
      let saved: AccountDTO;
      if (isEdit && editingAccount) {
        const payload: UpdateAccountInput = {
          provider,
          planType,
          isSeatHost,
          email: trimmedEmail,
          alias: alias.trim(),
          recoveryEmail: recoveryEmail.trim() || null,
          status,
          expireAt: expireAt.trim() || null,
          seatLimit: normalizedSeatLimit,
          reservedSeats: normalizedReservedSeats,
          preventOverage,
          proxyUrl: proxyUrl.trim() || null,
          tags: finalTags,
          notes: notes.trim(),
        };

        if (clearPassword) {
          payload.clearPassword = true;
          payload.password = null;
        } else if (password.length > 0) {
          payload.password = password;
        }

        if (clearTotp) {
          payload.clearTotp = true;
          payload.totpSecret = null;
        } else if (totpSecret.trim().length > 0) {
          payload.totpSecret = totpSecret.trim();
        }

        saved = await api.updateAccount(editingAccount.id, payload);
        toast.success('账号信息已更新', saved.alias || saved.email);
      } else {
        const payload: CreateAccountInput = {
          provider,
          planType,
          isSeatHost,
          email: trimmedEmail,
          alias: alias.trim(),
          password: password.length > 0 ? password : null,
          recoveryEmail: recoveryEmail.trim() || null,
          totpSecret: totpSecret.trim() || null,
          status,
          expireAt: expireAt.trim() || null,
          seatLimit: normalizedSeatLimit,
          reservedSeats: normalizedReservedSeats,
          preventOverage,
          proxyUrl: proxyUrl.trim() || null,
          tags: finalTags,
          notes: notes.trim(),
        };
        saved = await api.createAccount(payload);
        toast.success('新账号已入库', saved.alias || saved.email);
      }

      onSaved(saved);
      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '保存失败，请检查表单内容';
      setErrorMsg(msg);
      toast.error('保存账号失败', msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex justify-end bg-slate-950/40 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="animate-drawer-in flex h-full w-full max-w-xl flex-col border-l border-slate-200/90 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Drawer Header */}
        <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4 dark:border-slate-800">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {isEdit ? '编辑账号配置' : '新增纳管账号'}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              支持 ChatGPT Team 车队、Google 家庭组及各类独立号，密码与 2FA 均采用本地 AES-256 加密
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        {/* Scrollable Form */}
        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <div className="flex-1 space-y-6 overflow-y-auto px-6 py-5">
            {errorMsg && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700 dark:border-rose-500/35 dark:bg-rose-500/10 dark:text-rose-300">
                {errorMsg}
              </div>
            )}

            {/* Section 1: 基础信息 */}
            <section className="space-y-3.5">
              <h3 className="text-xs font-semibold tracking-wider text-slate-400 uppercase dark:text-slate-500">
                1. 基础信息与套餐类型
              </h3>

              {/* 平台双卡切换 */}
              <div className="grid grid-cols-2 gap-2.5">
                {(['chatgpt', 'gemini'] as Provider[]).map((item) => {
                  const selected = provider === item;
                  const isGpt = item === 'chatgpt';
                  return (
                    <button
                      key={item}
                      type="button"
                      onClick={() => handleProviderChange(item)}
                      className={`flex items-center gap-2.5 rounded-xl border px-3.5 py-2.5 text-left transition-all ${
                        selected
                          ? isGpt
                            ? 'border-emerald-500/70 bg-emerald-50/75 text-emerald-900 ring-1 ring-emerald-500/20 dark:border-emerald-500/60 dark:bg-emerald-500/12 dark:text-emerald-100'
                            : 'border-indigo-500/70 bg-indigo-50/75 text-indigo-900 ring-1 ring-indigo-500/20 dark:border-indigo-500/60 dark:bg-indigo-500/12 dark:text-indigo-100'
                          : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 dark:border-slate-700 dark:bg-slate-800/40 dark:text-slate-300'
                      }`}
                    >
                      <span
                        className={`flex h-8 w-8 items-center justify-center rounded-lg ${
                          isGpt
                            ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                            : 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-300'
                        }`}
                      >
                        {isGpt ? (
                          <ChatGptMark className="h-4 w-4" />
                        ) : (
                          <GeminiMark className="h-4 w-4" />
                        )}
                      </span>
                      <div className="min-w-0">
                        <div className="text-xs font-semibold">{PROVIDER_META[item].shortLabel}</div>
                        <div className="truncate text-[11px] opacity-70">
                          {isGpt ? 'Team / Plus / Pro / Free' : '家庭组 / Gemini / Workspace'}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    套餐类型
                  </label>
                  <select
                    value={planType}
                    onChange={(e) => handlePlanChange(e.target.value as PlanType)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none transition-colors focus:border-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:focus:border-slate-500"
                  >
                    {PLANS_BY_PROVIDER[provider].map((pt) => (
                      <option key={pt} value={pt}>
                        {PLAN_META[pt].label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    账号状态
                  </label>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as AccountStatus)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none transition-colors focus:border-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:focus:border-slate-500"
                  >
                    {(Object.keys(ACCOUNT_STATUS_META) as AccountStatus[]).map((st) => (
                      <option key={st} value={st}>
                        {ACCOUNT_STATUS_META[st].label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    账号邮箱 <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="owner@example.com"
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none transition-colors placeholder:text-slate-400 focus:border-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:placeholder:text-slate-500"
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    车号 / 账号别名
                  </label>
                  <input
                    type="text"
                    value={alias}
                    onChange={(e) => setAlias(e.target.value)}
                    placeholder={provider === 'chatgpt' ? '如：GPT-1号车' : '如：美区家庭组-A'}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none transition-colors placeholder:text-slate-400 focus:border-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:placeholder:text-slate-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      主号到期日
                    </label>
                    <div className="flex gap-1">
                      <button
                        type="button"
                        onClick={() => setExpireAt(addDaysToDateInput(30, expireAt || null))}
                        className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                      >
                        +30天
                      </button>
                      <button
                        type="button"
                        onClick={() => setExpireAt(addDaysToDateInput(365, expireAt || null))}
                        className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                      >
                        +1年
                      </button>
                    </div>
                  </div>
                  <input
                    type="date"
                    value={expireAt}
                    onChange={(e) => setExpireAt(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 tabular-nums outline-none transition-colors focus:border-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    恢复 / 辅助邮箱（选填）
                  </label>
                  <input
                    type="email"
                    value={recoveryEmail}
                    onChange={(e) => setRecoveryEmail(e.target.value)}
                    placeholder="recovery@example.com"
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none transition-colors placeholder:text-slate-400 focus:border-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:placeholder:text-slate-500"
                  />
                </div>
              </div>
            </section>

            {/* Section 2: 凭证与 2FA */}
            <section className="space-y-3.5 border-t border-slate-100 pt-5 dark:border-slate-800">
              <div className="flex items-center gap-1.5 text-xs font-semibold tracking-wider text-slate-400 uppercase dark:text-slate-500">
                <KeyRound className="h-3.5 w-3.5" />
                <span>2. 凭证与 2FA 动态码密钥</span>
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    登录密码
                  </label>
                  {isEdit && editingAccount?.hasPassword && (
                    <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-rose-600 dark:text-rose-400">
                      <input
                        type="checkbox"
                        checked={clearPassword}
                        onChange={(e) => {
                          setClearPassword(e.target.checked);
                          if (e.target.checked) setPassword('');
                        }}
                        className="rounded border-slate-300"
                      />
                      <span>清除已存密码</span>
                    </label>
                  )}
                </div>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    disabled={clearPassword}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={
                      isEdit && editingAccount?.hasPassword
                        ? '留空则保留当前已加密密码，输入新密码可覆盖'
                        : '输入登录密码（本地 AES-256 加密保存）'
                    }
                    className="w-full rounded-xl border border-slate-200 bg-white py-2 pr-10 pl-3 text-sm text-slate-900 outline-none transition-colors placeholder:text-slate-400 focus:border-slate-400 disabled:bg-slate-100 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:placeholder:text-slate-500 dark:disabled:bg-slate-800/50"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-md p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    2FA / TOTP 密钥
                  </label>
                  {isEdit && editingAccount?.hasTotp && (
                    <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-rose-600 dark:text-rose-400">
                      <input
                        type="checkbox"
                        checked={clearTotp}
                        onChange={(e) => {
                          setClearTotp(e.target.checked);
                          if (e.target.checked) setTotpSecret('');
                        }}
                        className="rounded border-slate-300"
                      />
                      <span>清除已存 2FA</span>
                    </label>
                  )}
                </div>
                <input
                  type="text"
                  disabled={clearTotp}
                  value={totpSecret}
                  onChange={(e) => setTotpSecret(e.target.value)}
                  placeholder={
                    isEdit && editingAccount?.hasTotp
                      ? '留空保留当前 2FA 密钥；也可粘贴新 Base32 或 otpauth:// 链接'
                      : '直接粘贴 Base32 密钥（如 JBSWY3DPEHPK3PXP）或 otpauth://totp/... 链接'
                  }
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 outline-none transition-colors placeholder:font-sans placeholder:text-slate-400 focus:border-slate-400 disabled:bg-slate-100 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:placeholder:text-slate-500"
                />
                <p className="mt-1.5 text-[11px] text-slate-400 dark:text-slate-500">
                  支持带空格的 Base32 密钥或直接粘贴二维码解析出的 <code className="font-mono">otpauth://</code> URI，保存后卡片将实时展示 6 位动态验证码。
                </p>
              </div>
            </section>

            {/* Section 3: 车队席位与防超发保护 */}
            <section className="space-y-3.5 border-t border-slate-100 pt-5 dark:border-slate-800">
              <div className="flex items-center gap-1.5 text-xs font-semibold tracking-wider text-slate-400 uppercase dark:text-slate-500">
                <Users className="h-3.5 w-3.5" />
                <span>3. 车队席位上限与防超发保护</span>
              </div>

              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-slate-200/80 bg-slate-50/70 px-3.5 py-3 dark:border-slate-800 dark:bg-slate-800/40">
                <div>
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    作为车队主号（开启席位槽位管理）
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                    开启后将显示在首页车队矩阵中，支持成员槽位可视化、智能选车邀请与独立 Chrome 直达核对
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={isSeatHost}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setIsSeatHost(checked);
                    if (checked && seatLimit <= 0) {
                      setSeatLimit(provider === 'gemini' ? 6 : 5);
                    }
                  }}
                  className="h-4 w-4 rounded border-slate-300 accent-emerald-600"
                />
              </label>

              {isSeatHost && (
                <div className="space-y-3 rounded-xl border border-slate-200/80 p-3.5 dark:border-slate-800">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        席位总上限（含车主本人席位）
                      </label>
                      <p className="text-[11px] text-slate-400 dark:text-slate-500">
                        ChatGPT Team 常用 5 席 / Google 家庭组固定上限 6 席
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {[5, 6, 10].map((presetNum) => (
                        <button
                          key={presetNum}
                          type="button"
                          onClick={() => setSeatLimit(presetNum)}
                          className={`rounded-lg px-2 py-1 text-xs font-medium tabular-nums transition-colors ${
                            seatLimit === presetNum
                              ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                              : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
                          }`}
                        >
                          {presetNum} 席
                        </button>
                      ))}
                      <input
                        type="number"
                        min={1}
                        max={200}
                        value={seatLimit}
                        onChange={(e) => setSeatLimit(Math.max(1, Number(e.target.value) || 1))}
                        className="w-16 rounded-lg border border-slate-200 bg-white px-2 py-1 text-center text-xs font-semibold tabular-nums text-slate-900 outline-none focus:border-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        暂留不可用席位
                      </label>
                      <p className="text-[11px] text-slate-400 dark:text-slate-500">
                        官方暂时保留中不可发车的席位，可由 Chrome 插件自动同步，也可手动调整
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        min={0}
                        max={500}
                        value={reservedSeats}
                        onChange={(e) =>
                          setReservedSeats(Math.max(0, Math.floor(Number(e.target.value) || 0)))
                        }
                        className="w-16 rounded-lg border border-slate-200 bg-white px-2 py-1 text-center text-xs font-semibold tabular-nums text-slate-900 outline-none focus:border-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                      />
                      <span className="text-xs text-slate-500 dark:text-slate-400">席</span>
                    </div>
                  </div>

                  <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-emerald-200/70 bg-emerald-50/50 px-3 py-2.5 dark:border-emerald-500/25 dark:bg-emerald-500/8">
                    <div className="flex items-start gap-2">
                      <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                      <div>
                        <div className="text-xs font-semibold text-emerald-950 dark:text-emerald-200">
                          开启防超发保护（强烈推荐）
                        </div>
                        <div className="text-[11px] text-emerald-800/80 dark:text-emerald-300/80">
                          已占 + 待接受达到上限时自动锁死并拦截邀请，避免 ChatGPT Team 超额按席自动扣费
                        </div>
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={preventOverage}
                      onChange={(e) => setPreventOverage(e.target.checked)}
                      className="h-4 w-4 shrink-0 rounded border-emerald-400 accent-emerald-600"
                    />
                  </label>
                </div>
              )}
            </section>

            {/* Section 4: 独立代理、标签与备注 */}
            <section className="space-y-3.5 border-t border-slate-100 pt-5 dark:border-slate-800">
              <div className="flex items-center gap-1.5 text-xs font-semibold tracking-wider text-slate-400 uppercase dark:text-slate-500">
                <Globe className="h-3.5 w-3.5" />
                <span>4. 独立代理与备注</span>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  独立代理地址（选填）
                </label>
                <input
                  type="text"
                  value={proxyUrl}
                  onChange={(e) => setProxyUrl(e.target.value)}
                  placeholder="http://user:pass@127.0.0.1:7890 或 socks5://host:port（留空继承系统代理）"
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 outline-none transition-colors placeholder:font-sans placeholder:text-slate-400 focus:border-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:placeholder:text-slate-500"
                />
              </div>

              <div>
                <label className="mb-1.5 flex items-center gap-1 text-xs font-medium text-slate-700 dark:text-slate-300">
                  <Tag className="h-3.5 w-3.5 text-slate-400" />
                  <span>标签</span>
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={tagInput}
                    onChange={(e) => setTagInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddTag();
                      }
                    }}
                    placeholder="输入标签后回车添加（如：美区、年付、主力）"
                    className="flex-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 outline-none placeholder:text-slate-400 focus:border-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:placeholder:text-slate-500"
                  />
                  <button
                    type="button"
                    onClick={handleAddTag}
                    className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>添加</span>
                  </button>
                </div>
                {tags.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {tags.map((t) => (
                      <span
                        key={t}
                        className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2 py-0.5 text-xs text-slate-700 dark:bg-slate-800 dark:text-slate-200"
                      >
                        <span>#{t}</span>
                        <button
                          type="button"
                          onClick={() => setTags((prev) => prev.filter((item) => item !== t))}
                          className="text-slate-400 hover:text-rose-500"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  备注
                </label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="记录绑卡信息、开票周期、风控注意事项等..."
                  className="w-full resize-none rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none placeholder:text-slate-400 focus:border-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:placeholder:text-slate-500"
                />
              </div>
            </section>
          </div>

          {/* Sticky Footer */}
          <div className="flex items-center justify-end gap-2.5 border-t border-slate-100 bg-slate-50/70 px-6 py-3.5 dark:border-slate-800 dark:bg-slate-900/95">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-5 py-2 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-slate-800 disabled:opacity-60 dark:bg-white dark:text-slate-900 dark:hover:bg-slate-200"
            >
              {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>{isEdit ? '保存更改' : '确认入库'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
