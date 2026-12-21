import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Loader2,
  ShieldCheck,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import type {
  BatchImportAccountsResponse,
  PlanType,
  Provider,
} from '@shared/types';
import { api } from '@/lib/api';
import {
  PLAN_META,
  PLANS_BY_PROVIDER,
  PROVIDER_META,
  addDaysToDateInput,
} from '@/utils/format';
import { parseBatchAccountLines } from '@/utils/batchImportParser';
import { ChatGptMark, GeminiMark } from './BrandIcons';
import { useToast } from '@/hooks/useToast';

interface BatchImportAccountsModalProps {
  open: boolean;
  onClose: () => void;
  onImported: () => void;
}

const FICTIONAL_PLACEHOLDER = [
  '所有者 00000000-0000-0000-0000-000000000001----demo01@example.com----DemoPass123----JBSWY3DPEHPK3PXP',
  'demo02@example.com----DemoPass456----otpauth://totp/Example:demo02@example.com?secret=JBSWY3DPEHPK3PXP',
  'demo03@example.com----DemoPass789',
].join('\n');

export function BatchImportAccountsModal({
  open,
  onClose,
  onImported,
}: BatchImportAccountsModalProps) {
  const toast = useToast();

  const [provider, setProvider] = useState<Provider>('chatgpt');
  const [planType, setPlanType] = useState<PlanType>('chatgpt_team');
  const [seatLimit, setSeatLimit] = useState<number>(5);
  const [preventOverage, setPreventOverage] = useState<boolean>(true);
  const [expireAt, setExpireAt] = useState<string>('');
  const [proxyUrl, setProxyUrl] = useState<string>('');
  const [tagsRaw, setTagsRaw] = useState<string>('');
  const [duplicateStrategy, setDuplicateStrategy] = useState<'skip' | 'update'>('skip');

  const [rawText, setRawText] = useState<string>('');
  const [showPasswords, setShowPasswords] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [submitResult, setSubmitResult] = useState<BatchImportAccountsResponse | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    setSubmitResult(null);
    setShowPasswords(false);
  }, [open]);

  const parsed = useMemo(() => parseBatchAccountLines(rawText), [rawText]);
  const planMeta = PLAN_META[planType];
  const isSeatHostPlan = planMeta.defaultIsSeatHost || planType === 'google_workspace';

  if (!open) return null;

  const handleProviderChange = (next: Provider) => {
    setProvider(next);
    const plans = PLANS_BY_PROVIDER[next];
    if (!plans.includes(planType)) {
      const nextPlan = plans[0];
      setPlanType(nextPlan);
      const nextMeta = PLAN_META[nextPlan];
      setSeatLimit(nextMeta.defaultSeatLimit);
    }
  };

  const handlePlanChange = (nextPlan: PlanType) => {
    setPlanType(nextPlan);
    const meta = PLAN_META[nextPlan];
    setSeatLimit(meta.defaultSeatLimit);
  };

  const handleResetAndClose = () => {
    setRawText('');
    setSubmitResult(null);
    setErrorMsg(null);
    onClose();
  };

  const handleSubmit = async () => {
    setErrorMsg(null);
    setSubmitResult(null);

    if (parsed.validRows.length === 0) {
      setErrorMsg('请先粘贴至少 1 条可解析的有效账号记录。');
      return;
    }

    const tags = Array.from(
      new Set(
        tagsRaw
          .split(/[,，\s]+/)
          .map((t) => t.trim())
          .filter(Boolean),
      ),
    );

    setSubmitting(true);
    try {
      const items = parsed.validRows
        .map((row) => row.payload)
        .filter((item): item is NonNullable<typeof item> => item !== null);

      const res = await api.batchImportAccounts({
        provider,
        planType,
        seatLimit: isSeatHostPlan ? Math.max(1, Number(seatLimit) || 5) : 0,
        preventOverage,
        expireAt: expireAt.trim() || undefined,
        proxyUrl: proxyUrl.trim() || undefined,
        tags: tags.length > 0 ? tags : undefined,
        duplicateStrategy,
        items,
      });

      const summaryText = `新增 ${res.createdCount} · 更新 ${res.updatedCount} · 跳过 ${res.skippedCount}${
        res.failedCount > 0 ? ` · 失败 ${res.failedCount}` : ''
      }`;

      if (res.failedCount > 0) {
        toast.warning('批量导入部分完成', summaryText);
        setSubmitResult(res);
        onImported();
      } else {
        toast.success('批量导入已完成', summaryText);
        onImported();
        handleResetAndClose();
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '批量导入请求失败，请稍后重试';
      setErrorMsg(msg);
      toast.error('批量导入失败', msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[65] flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-[2px]"
      onClick={handleResetAndClose}
    >
      <div
        className="animate-modal-in flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-500 to-indigo-600 text-white shadow-sm">
              <FileSpreadsheet className="h-4.5 w-4.5" />
            </div>
            <div>
              <h2 className="text-[15px] font-semibold text-slate-900 dark:text-slate-100">
                批量导入账号（支持 ---- 分隔文本）
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                直接粘贴多行账号文本，自动识别标识别名、邮箱、密码与 2FA 密钥并加密入库
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleResetAndClose}
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 space-y-4 overflow-y-auto px-6 py-4">
          {/* 1. 批量默认配置区 */}
          <section className="rounded-2xl border border-slate-200/80 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-800/35">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                1. 批量默认配置（统一应用至本次导入的账号）
              </span>

              {/* 重复邮箱策略 */}
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  重复邮箱策略：
                </span>
                <div className="inline-flex rounded-lg bg-slate-200/75 p-0.5 dark:bg-slate-800">
                  <button
                    type="button"
                    onClick={() => setDuplicateStrategy('skip')}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-all ${
                      duplicateStrategy === 'skip'
                        ? 'bg-white text-slate-900 shadow-2xs dark:bg-slate-700 dark:text-white'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
                    }`}
                  >
                    跳过已存在
                  </button>
                  <button
                    type="button"
                    onClick={() => setDuplicateStrategy('update')}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-all ${
                      duplicateStrategy === 'update'
                        ? 'bg-white text-slate-900 shadow-2xs dark:bg-slate-700 dark:text-white'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
                    }`}
                  >
                    覆盖更新凭证
                  </button>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {/* 平台 */}
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                  目标平台
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  {(['chatgpt', 'gemini'] as Provider[]).map((p) => {
                    const selected = provider === p;
                    const isGpt = p === 'chatgpt';
                    return (
                      <button
                        key={p}
                        type="button"
                        onClick={() => handleProviderChange(p)}
                        className={`inline-flex items-center justify-center gap-1 rounded-xl border px-2 py-1.5 text-xs font-medium transition-all ${
                          selected
                            ? isGpt
                              ? 'border-emerald-500 bg-emerald-50 text-emerald-700 dark:border-emerald-500/70 dark:bg-emerald-500/15 dark:text-emerald-300'
                              : 'border-indigo-500 bg-indigo-50 text-indigo-700 dark:border-indigo-500/70 dark:bg-indigo-500/15 dark:text-indigo-300'
                            : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                        }`}
                      >
                        {isGpt ? (
                          <ChatGptMark className="h-3.5 w-3.5" />
                        ) : (
                          <GeminiMark className="h-3.5 w-3.5" />
                        )}
                        <span>{PROVIDER_META[p].shortLabel}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 套餐 */}
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                  套餐类型
                </label>
                <select
                  value={planType}
                  onChange={(e) => handlePlanChange(e.target.value as PlanType)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 outline-none focus:border-slate-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                >
                  {PLANS_BY_PROVIDER[provider].map((pt) => (
                    <option key={pt} value={pt}>
                      {PLAN_META[pt].label}
                    </option>
                  ))}
                </select>
              </div>

              {/* 默认席位上限 + 防超发 */}
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                  {isSeatHostPlan ? '默认席位上限 / 防超发' : '席位设置'}
                </label>
                {isSeatHostPlan ? (
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={1}
                      max={200}
                      value={seatLimit}
                      onChange={(e) => setSeatLimit(Math.max(1, Number(e.target.value) || 1))}
                      className="w-16 rounded-xl border border-slate-200 bg-white px-2 py-1.5 text-center text-xs font-semibold tabular-nums text-slate-900 outline-none focus:border-slate-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-emerald-200/80 bg-emerald-50/70 px-2.5 py-1.5 text-[11px] font-medium text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300">
                      <input
                        type="checkbox"
                        checked={preventOverage}
                        onChange={(e) => setPreventOverage(e.target.checked)}
                        className="h-3.5 w-3.5 rounded accent-emerald-600"
                      />
                      <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                      <span className="whitespace-nowrap">防超发</span>
                    </label>
                  </div>
                ) : (
                  <div className="rounded-xl border border-dashed border-slate-200 bg-white/70 px-3 py-1.5 text-[11px] text-slate-400 dark:border-slate-700 dark:bg-slate-900/50 dark:text-slate-500">
                    独立账号（无需配置席位）
                  </div>
                )}
              </div>

              {/* 统一到期日 */}
              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                    统一到期日（选填）
                  </label>
                  <div className="flex gap-1">
                    <button
                      type="button"
                      onClick={() => setExpireAt(addDaysToDateInput(30))}
                      className="rounded bg-white px-1.5 py-0.2 text-[10px] font-medium text-slate-600 ring-1 ring-slate-200/80 hover:bg-slate-100 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700"
                    >
                      +30天
                    </button>
                    <button
                      type="button"
                      onClick={() => setExpireAt(addDaysToDateInput(365))}
                      className="rounded bg-white px-1.5 py-0.2 text-[10px] font-medium text-slate-600 ring-1 ring-slate-200/80 hover:bg-slate-100 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700"
                    >
                      +1年
                    </button>
                  </div>
                </div>
                <input
                  type="date"
                  value={expireAt}
                  onChange={(e) => setExpireAt(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs tabular-nums text-slate-900 outline-none focus:border-slate-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <input
                type="text"
                value={tagsRaw}
                onChange={(e) => setTagsRaw(e.target.value)}
                placeholder="统一标签（选填，逗号或空格分隔，如：美区, 批次A）"
                className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 outline-none placeholder:text-slate-400 focus:border-slate-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
              <input
                type="text"
                value={proxyUrl}
                onChange={(e) => setProxyUrl(e.target.value)}
                placeholder="统一独立代理（选填，如 http://127.0.0.1:7890，留空继承系统代理）"
                className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 outline-none placeholder:font-sans placeholder:text-slate-400 focus:border-slate-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
            </div>
          </section>

          {/* 2. 多行粘贴区 */}
          <section>
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  2. 粘贴批量账号文本（每行一条）
                </label>
                <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[10px] text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                  支持 标识----邮箱----密码----2FA / 邮箱----密码----2FA / 邮箱----密码
                </span>
              </div>

              <div className="flex items-center gap-2 text-[11px] tabular-nums">
                {parsed.rows.length > 0 && (
                  <>
                    <span className="rounded-full bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                      可导入 {parsed.validRows.length} 条
                    </span>
                    {parsed.invalidRows.length > 0 && (
                      <span className="rounded-full bg-rose-50 px-2 py-0.5 font-semibold text-rose-700 dark:bg-rose-500/15 dark:text-rose-300">
                        异常 {parsed.invalidRows.length} 条
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setRawText('');
                        setSubmitResult(null);
                        setErrorMsg(null);
                      }}
                      className="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-slate-400 hover:bg-slate-100 hover:text-rose-600 dark:hover:bg-slate-800 dark:hover:text-rose-400"
                    >
                      <Trash2 className="h-3 w-3" />
                      <span>清空</span>
                    </button>
                  </>
                )}
              </div>
            </div>

            <textarea
              rows={5}
              value={rawText}
              onChange={(e) => {
                setRawText(e.target.value);
                setErrorMsg(null);
                setSubmitResult(null);
              }}
              placeholder={FICTIONAL_PLACEHOLDER}
              className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 font-mono text-xs leading-relaxed text-slate-900 outline-none placeholder:text-slate-400 focus:border-slate-400 dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100 dark:placeholder:text-slate-500"
            />
          </section>

          {/* 3. 实时解析预览表 */}
          <section className="overflow-hidden rounded-2xl border border-slate-200/85 bg-white dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50/80 px-4 py-2.5 dark:border-slate-800 dark:bg-slate-800/50">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                3. 实时解析预览（共 {parsed.rows.length} 行）
              </span>
              {parsed.rows.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowPasswords((prev) => !prev)}
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-slate-500 transition-colors hover:bg-white hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                >
                  {showPasswords ? (
                    <>
                      <EyeOff className="h-3.5 w-3.5" />
                      <span>隐藏密码</span>
                    </>
                  ) : (
                    <>
                      <Eye className="h-3.5 w-3.5" />
                      <span>明文核对密码</span>
                    </>
                  )}
                </button>
              )}
            </div>

            {parsed.rows.length === 0 ? (
              <div className="px-4 py-8 text-center text-xs text-slate-400 dark:text-slate-500">
                在上方粘贴 `----` 分隔文本后，此处将逐行实时展示解析结果与 2FA 合法性校验
              </div>
            ) : (
              <div className="max-h-[230px] overflow-y-auto overflow-x-auto">
                <table className="w-full min-w-[660px] table-fixed border-collapse text-left text-xs">
                  <thead className="sticky top-0 z-10 border-b border-slate-100 bg-slate-50 text-[11px] font-semibold text-slate-500 dark:border-slate-800 dark:bg-slate-800 dark:text-slate-400">
                    <tr>
                      <th className="w-[5%] whitespace-nowrap px-2.5 py-2">#</th>
                      <th className="w-[13%] whitespace-nowrap px-2.5 py-2">别名</th>
                      <th className="w-[22%] whitespace-nowrap px-2.5 py-2">邮箱</th>
                      <th className="w-[10%] whitespace-nowrap px-2.5 py-2">密码</th>
                      <th className="w-[13%] whitespace-nowrap px-2.5 py-2">2FA 校验</th>
                      <th className="w-[18%] whitespace-nowrap px-2.5 py-2">备注</th>
                      <th className="w-[19%] whitespace-nowrap px-2.5 py-2 text-right">状态</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {parsed.rows.map((row) => (
                      <tr
                        key={`${row.lineNumber}-${row.email}`}
                        className={
                          row.valid
                            ? 'hover:bg-slate-50/70 dark:hover:bg-slate-800/40'
                            : 'bg-rose-50/45 dark:bg-rose-500/8'
                        }
                      >
                        <td className="px-2.5 py-2 font-mono text-[11px] tabular-nums text-slate-400">
                          {row.lineNumber}
                        </td>
                        <td
                          title={row.alias || undefined}
                          className="truncate px-2.5 py-2 font-medium text-slate-800 dark:text-slate-200"
                        >
                          {row.alias || <span className="text-slate-300 dark:text-slate-600">—</span>}
                        </td>
                        <td
                          title={row.email || undefined}
                          className="truncate px-2.5 py-2 font-mono text-[11px] text-slate-700 dark:text-slate-200"
                        >
                          {row.email || <span className="font-sans text-rose-500">未识别</span>}
                        </td>
                        <td
                          title={row.password && showPasswords ? row.password : undefined}
                          className="truncate px-2.5 py-2 font-mono text-[11px] text-slate-600 dark:text-slate-300"
                        >
                          {row.password ? (
                            showPasswords ? (
                              row.password
                            ) : (
                              '••••••••'
                            )
                          ) : (
                            <span className="font-sans text-slate-300 dark:text-slate-600">未提供</span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-2.5 py-2">
                          {row.totpStatus === 'valid_base32' && (
                            <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-md bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                              <CheckCircle2 className="h-3 w-3 shrink-0" />
                              有效 Base32
                            </span>
                          )}
                          {row.totpStatus === 'valid_uri' && (
                            <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-md bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                              <CheckCircle2 className="h-3 w-3 shrink-0" />
                              有效 URI
                            </span>
                          )}
                          {row.totpStatus === 'none' && (
                            <span className="whitespace-nowrap rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                              未配 2FA
                            </span>
                          )}
                          {row.totpStatus === 'invalid' && (
                            <span
                              title={row.totpError ?? '2FA 格式无效'}
                              className="inline-flex items-center gap-1 whitespace-nowrap rounded-md bg-rose-100 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700 dark:bg-rose-500/20 dark:text-rose-300"
                            >
                              <XCircle className="h-3 w-3 shrink-0" />
                              格式无效
                            </span>
                          )}
                        </td>
                        <td
                          title={
                            [row.recoveryEmail ? `辅助: ${row.recoveryEmail}` : '', row.notes]
                              .filter(Boolean)
                              .join(' · ')
                          }
                          className="truncate px-2.5 py-2 text-[11px] text-slate-500 dark:text-slate-400"
                        >
                          {row.notes || row.recoveryEmail || (
                            <span className="text-slate-300 dark:text-slate-600">—</span>
                          )}
                        </td>
                        <td className="px-2.5 py-2 text-right">
                          {row.valid ? (
                            <span className="inline-flex items-center whitespace-nowrap rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                              可导入
                            </span>
                          ) : (
                            <span
                              title={row.error ?? ''}
                              className="inline-block max-w-full truncate rounded-full bg-rose-100 px-2 py-0.5 align-middle text-[10px] font-semibold text-rose-700 dark:bg-rose-500/20 dark:text-rose-300"
                            >
                              {row.error}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* 错误与后端部分失败明细 */}
          {errorMsg && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700 dark:border-rose-500/35 dark:bg-rose-500/10 dark:text-rose-300">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {submitResult && submitResult.errors.length > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50/80 p-3.5 text-xs text-amber-900 dark:border-amber-500/35 dark:bg-amber-500/10 dark:text-amber-200">
              <div className="font-semibold">
                导入结果：新增 {submitResult.createdCount} · 更新 {submitResult.updatedCount} · 跳过{' '}
                {submitResult.skippedCount} · 失败 {submitResult.failedCount}
              </div>
              <ul className="mt-2 max-h-28 space-y-1 overflow-y-auto text-[11px]">
                {submitResult.errors.map((err, idx) => (
                  <li key={`${err.index}-${idx}`}>
                    第 {err.index + 1} 条（{err.email || '未知邮箱'}）：{err.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/70 px-6 py-3.5 dark:border-slate-800 dark:bg-slate-900/95">
          <div className="text-xs text-slate-500 tabular-nums dark:text-slate-400">
            {parsed.validRows.length > 0 ? (
              <span>
                准备提交 <strong className="font-semibold text-slate-900 dark:text-white">{parsed.validRows.length}</strong> 条有效账号
                {parsed.invalidRows.length > 0 ? `（自动忽略 ${parsed.invalidRows.length} 条异常行）` : ''}
              </span>
            ) : (
              <span>支持一次粘贴几十条账号快速入库，全部密码与 2FA 本地 AES-256 加密</span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleResetAndClose}
              disabled={submitting}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              取消
            </button>
            <button
              type="button"
              onClick={() => void handleSubmit()}
              disabled={submitting || parsed.validRows.length === 0}
              className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-5 py-2 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-slate-800 disabled:opacity-50 dark:bg-white dark:text-slate-900 dark:hover:bg-slate-200"
            >
              {submitting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Upload className="h-3.5 w-3.5" />
              )}
              <span>
                确认批量导入{parsed.validRows.length > 0 ? ` (${parsed.validRows.length})` : ''}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
