import { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Globe,
  Pencil,
  Plus,
  Search,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import type {
  AccountDTO,
  AccountStatus,
  Provider,
  TotpCodeDTO,
} from '@shared/types';
import {
  ACCOUNT_STATUS_META,
  PLAN_META,
  copyToClipboard,
  formatExpiryBadge,
  formatProxyLabel,
  getEmailPrefix,
} from '@/utils/format';
import { ProviderBadgeIcon } from '@/components/BrandIcons';
import { PasswordPill } from '@/components/PasswordPill';
import { TotpPill } from '@/components/TotpPill';
import { useToast } from '@/hooks/useToast';

interface AccountsPageProps {
  accounts: AccountDTO[];
  totpMap: Record<string, TotpCodeDTO>;
  syncingAccountIds: Set<string>;
  onAddAccount: () => void;
  onBatchImport: () => void;
  onEditAccount: (account: AccountDTO) => void;
  onDeleteAccount: (account: AccountDTO) => void;
  onSyncAccount: (account: AccountDTO) => void;
  onOpenLogin: (account: AccountDTO) => void;
}

export function AccountsPage({
  accounts,
  totpMap,
  syncingAccountIds,
  onAddAccount,
  onBatchImport,
  onEditAccount,
  onDeleteAccount,
  onSyncAccount,
  onOpenLogin,
}: AccountsPageProps) {
  const toast = useToast();

  const [providerFilter, setProviderFilter] = useState<'all' | Provider>('all');
  const [hostFilter, setHostFilter] = useState<'all' | 'host' | 'standalone'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | AccountStatus>('all');
  const [query, setQuery] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const filteredAccounts = useMemo(() => {
    const q = query.trim().toLowerCase();
    return accounts.filter((acc) => {
      if (providerFilter !== 'all' && acc.provider !== providerFilter) return false;
      if (hostFilter === 'host' && !acc.isSeatHost) return false;
      if (hostFilter === 'standalone' && acc.isSeatHost) return false;
      if (statusFilter !== 'all' && acc.status !== statusFilter) return false;
      if (!q) return true;
      return (
        acc.email.toLowerCase().includes(q) ||
        acc.alias.toLowerCase().includes(q) ||
        (acc.recoveryEmail ?? '').toLowerCase().includes(q) ||
        acc.notes.toLowerCase().includes(q) ||
        acc.tags.some((t) => t.toLowerCase().includes(q)) ||
        (PLAN_META[acc.planType]?.label ?? '').toLowerCase().includes(q)
      );
    });
  }, [accounts, providerFilter, hostFilter, statusFilter, query]);

  const handleCopyEmail = async (acc: AccountDTO) => {
    const ok = await copyToClipboard(acc.email);
    if (ok) {
      setCopiedId(acc.id);
      toast.success('已复制账号邮箱', acc.email);
      window.setTimeout(() => setCopiedId(null), 1500);
    }
  };

  return (
    <div className="space-y-4">
      {/* 多维筛选控制栏 */}
      <section className="flex flex-col gap-3 rounded-2xl border border-slate-200/80 bg-white p-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.02)] dark:border-slate-800 dark:bg-slate-900 xl:flex-row xl:items-center xl:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          {/* 平台筛选 */}
          <div className="inline-flex rounded-xl bg-slate-100/90 p-0.5 dark:bg-slate-800">
            {(
              [
                { key: 'all', label: '全部平台' },
                { key: 'chatgpt', label: 'ChatGPT' },
                { key: 'gemini', label: 'Google / Gemini' },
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

          {/* 车队主号 / 独立号 */}
          <div className="inline-flex rounded-xl bg-slate-100/90 p-0.5 dark:bg-slate-800">
            {(
              [
                { key: 'all', label: '全部类型' },
                { key: 'host', label: '车队主号' },
                { key: 'standalone', label: '独立号' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => setHostFilter(opt.key)}
                className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition-all ${
                  hostFilter === opt.key
                    ? 'bg-white text-slate-900 shadow-2xs dark:bg-slate-700 dark:text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* 状态下拉 */}
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | AccountStatus)}
            className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 outline-none focus:border-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <option value="all">全部状态</option>
            {(Object.keys(ACCOUNT_STATUS_META) as AccountStatus[]).map((st) => (
              <option key={st} value={st}>
                {ACCOUNT_STATUS_META[st].label}
              </option>
            ))}
          </select>
        </div>

        {/* 右侧搜索 + 新增按钮 */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] flex-1 sm:w-64 sm:flex-initial">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜邮箱、车号别名、标签、备注..."
              className="w-full rounded-xl border border-slate-200 bg-slate-50/70 py-1.5 pr-3 pl-8.5 text-xs text-slate-900 outline-none placeholder:text-slate-400 focus:border-slate-400 focus:bg-white dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-100 dark:focus:bg-slate-800"
            />
          </div>

          <button
            type="button"
            onClick={onBatchImport}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <Upload className="h-3.5 w-3.5" />
            <span>批量导入</span>
          </button>

          <button
            type="button"
            onClick={onAddAccount}
            className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-slate-800 dark:bg-white dark:text-slate-900 dark:hover:bg-slate-200"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>新增账号</span>
          </button>
        </div>
      </section>

      {/* 账号库主表 */}
      <section className="overflow-hidden rounded-2xl border border-slate-200/85 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800 dark:bg-slate-900">
        {filteredAccounts.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <p className="text-sm font-medium text-slate-600 dark:text-slate-300">
              {accounts.length === 0 ? '账号库为空，点击右上角「新增账号」开始录入' : '没有符合条件的账号'}
            </p>
            {accounts.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setProviderFilter('all');
                  setHostFilter('all');
                  setStatusFilter('all');
                  setQuery('');
                }}
                className="mt-3 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                清空筛选条件
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1000px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-100 bg-slate-50/80 text-[11px] font-semibold text-slate-500 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-400">
                  <th className="whitespace-nowrap px-3.5 py-3">账号 / 别名</th>
                  <th className="whitespace-nowrap px-2.5 py-3">套餐与类型</th>
                  <th className="whitespace-nowrap px-2.5 py-3">密码与实时 2FA</th>
                  <th className="whitespace-nowrap px-2.5 py-3">状态 / 到期日</th>
                  <th className="whitespace-nowrap px-2.5 py-3">标签与备注</th>
                  <th className="whitespace-nowrap px-3.5 py-3 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {filteredAccounts.map((acc) => {
                  const isGpt = acc.provider === 'chatgpt';
                  const planMeta = PLAN_META[acc.planType];
                  const statusMeta = ACCOUNT_STATUS_META[acc.status];
                  const expiry = formatExpiryBadge(acc.expireAt);
                  const proxyLabel = formatProxyLabel(acc.proxyUrl);
                  const syncing = syncingAccountIds.has(acc.id);

                  return (
                    <tr
                      key={acc.id}
                      className="transition-colors hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                    >
                      <td className="px-3.5 py-3">
                        <div className="flex items-start gap-2">
                          <ProviderBadgeIcon provider={acc.provider} size="sm" />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span
                                title={acc.alias || getEmailPrefix(acc.email)}
                                className="max-w-[160px] truncate font-semibold text-slate-900 dark:text-slate-100"
                              >
                                {acc.alias || getEmailPrefix(acc.email)}
                              </span>
                              {proxyLabel && (
                                <span
                                  title={`独立代理：${acc.proxyUrl}`}
                                  className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded bg-slate-100 px-1.5 py-0.2 text-[10px] text-slate-500 dark:bg-slate-800 dark:text-slate-400"
                                >
                                  <Globe className="h-2.5 w-2.5 shrink-0" />
                                  代理
                                </span>
                              )}
                            </div>
                            <button
                              type="button"
                              onClick={() => void handleCopyEmail(acc)}
                              title={`点击复制邮箱：${acc.email}`}
                              className="mt-0.5 inline-flex max-w-[190px] items-center gap-1 text-left text-[11px] text-slate-500 transition-colors hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
                            >
                              <span className="truncate">{acc.email}</span>
                              {copiedId === acc.id ? (
                                <Check className="h-3 w-3 shrink-0 text-emerald-500" />
                              ) : (
                                <Copy className="h-2.5 w-2.5 shrink-0 opacity-55" />
                              )}
                            </button>
                            {acc.recoveryEmail && (
                              <div className="mt-0.5 max-w-[190px] truncate text-[10px] text-slate-400 dark:text-slate-500">
                                辅助：{acc.recoveryEmail}
                              </div>
                            )}
                          </div>
                        </div>
                      </td>

                      <td className="px-2.5 py-3">
                        <div className="flex flex-col items-start gap-1">
                          <span
                            className={`inline-flex items-center whitespace-nowrap rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                              isGpt
                                ? 'border-emerald-200/80 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300'
                                : 'border-indigo-200/80 bg-indigo-50 text-indigo-700 dark:border-indigo-500/30 dark:bg-indigo-500/15 dark:text-indigo-300'
                            }`}
                          >
                            {planMeta?.label ?? acc.planType}
                          </span>
                          {acc.isSeatHost ? (
                            <span className="whitespace-nowrap text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                              车队主号 · 占 {acc.activeSeatCount}
                              {acc.pendingSeatCount > 0 ? `+${acc.pendingSeatCount}` : ''}
                              {acc.reservedSeats > 0 ? ` · 暂留 ${acc.reservedSeats}` : ''} / {acc.seatLimit} 席
                            </span>
                          ) : (
                            <span className="whitespace-nowrap text-[11px] text-slate-400 dark:text-slate-500">
                              独立账号
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="px-2.5 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <PasswordPill accountId={acc.id} hasPassword={acc.hasPassword} size="sm" />
                          <TotpPill totp={totpMap[acc.id] ?? null} hasTotp={acc.hasTotp} size="sm" />
                        </div>
                      </td>

                      <td className="px-2.5 py-3">
                        <div className="flex flex-col items-start gap-1">
                          <span
                            className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-medium ${statusMeta.badgeClass}`}
                          >
                            <span className={`h-1.5 w-1.5 rounded-full ${statusMeta.dotClass}`} />
                            {statusMeta.label}
                          </span>
                          {acc.expireAt ? (
                            <div className="flex items-center gap-1.5 whitespace-nowrap text-[11px] tabular-nums">
                              <span className="text-slate-600 dark:text-slate-300">
                                {acc.expireAt.slice(0, 10)}
                              </span>
                              <span
                                className={`rounded px-1.5 py-0.2 text-[10px] font-semibold ${
                                  expiry.tone === 'overdue'
                                    ? 'bg-rose-100 text-rose-700 dark:bg-rose-500/25 dark:text-rose-200'
                                    : expiry.tone === 'warning'
                                      ? 'bg-amber-100 text-amber-800 dark:bg-amber-500/25 dark:text-amber-200'
                                      : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
                                }`}
                              >
                                {expiry.label}
                              </span>
                            </div>
                          ) : (
                            <span className="whitespace-nowrap text-[11px] text-slate-400 dark:text-slate-500">
                              未设到期日
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="max-w-[150px] px-2.5 py-3">
                        <div className="flex flex-wrap gap-1">
                          {acc.tags.slice(0, 3).map((tag) => (
                            <span
                              key={tag}
                              className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                            >
                              #{tag}
                            </span>
                          ))}
                        </div>
                        {acc.notes && (
                          <p
                            title={acc.notes}
                            className="mt-1 truncate text-[11px] text-slate-500 dark:text-slate-400"
                          >
                            {acc.notes}
                          </p>
                        )}
                        {acc.tags.length === 0 && !acc.notes && (
                          <span className="text-slate-300 dark:text-slate-700">—</span>
                        )}
                      </td>

                      <td className="whitespace-nowrap px-3.5 py-3 text-right">
                        <div className="inline-flex items-center gap-0.5">
                          <button
                            type="button"
                            onClick={() => onOpenLogin(acc)}
                            title="打开该主号专属独立 Chrome 窗口"
                            className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg px-1.5 py-1.5 text-[11px] font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                            <span>打开 Chrome</span>
                          </button>
                          {acc.isSeatHost && (
                            <button
                              type="button"
                              onClick={() => onSyncAccount(acc)}
                              disabled={syncing}
                              title="打开该主号专属独立 Chrome 窗口直达官方成员页核对"
                              className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg px-1.5 py-1.5 text-[11px] font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 disabled:opacity-50 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white"
                            >
                              <Users
                                className={`h-3.5 w-3.5 ${syncing ? 'animate-pulse text-blue-500' : ''}`}
                              />
                              <span>成员页</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onEditAccount(acc)}
                            title="编辑账号"
                            className="rounded-lg p-1.5 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteAccount(acc)}
                            title="删除账号"
                            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-500/15 dark:hover:text-rose-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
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
    </div>
  );
}
