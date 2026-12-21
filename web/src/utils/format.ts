import type {
  AccountStatus,
  AutomationActionType,
  AutomationTaskStatus,
  PlanType,
  Provider,
  SeatRole,
  SeatStatus,
  SessionStatus,
} from '@shared/types';

export interface ProviderMeta {
  label: string;
  shortLabel: string;
  accentHex: string;
}

export const PROVIDER_META: Record<Provider, ProviderMeta> = {
  chatgpt: {
    label: 'ChatGPT / OpenAI',
    shortLabel: 'ChatGPT',
    accentHex: '#10A37F',
  },
  gemini: {
    label: 'Google / Gemini',
    shortLabel: 'Gemini',
    accentHex: '#4285F4',
  },
};

export interface PlanMeta {
  label: string;
  shortLabel: string;
  provider: Provider;
  defaultIsSeatHost: boolean;
  defaultSeatLimit: number;
  categoryLabel: string;
}

export const PLAN_META: Record<PlanType, PlanMeta> = {
  chatgpt_team: {
    label: 'ChatGPT Team',
    shortLabel: 'Team 车队',
    provider: 'chatgpt',
    defaultIsSeatHost: true,
    defaultSeatLimit: 5,
    categoryLabel: 'ChatGPT Team 主号',
  },
  google_one_family: {
    label: 'Google One 家庭组',
    shortLabel: 'Google 家庭组',
    provider: 'gemini',
    defaultIsSeatHost: true,
    defaultSeatLimit: 6,
    categoryLabel: 'Google 家庭组主号',
  },
  chatgpt_plus: {
    label: 'ChatGPT Plus',
    shortLabel: 'Plus 独立号',
    provider: 'chatgpt',
    defaultIsSeatHost: false,
    defaultSeatLimit: 0,
    categoryLabel: 'ChatGPT 独立号',
  },
  chatgpt_pro: {
    label: 'ChatGPT Pro',
    shortLabel: 'Pro 独立号',
    provider: 'chatgpt',
    defaultIsSeatHost: false,
    defaultSeatLimit: 0,
    categoryLabel: 'ChatGPT 独立号',
  },
  chatgpt_free: {
    label: 'ChatGPT Free',
    shortLabel: 'Free 独立号',
    provider: 'chatgpt',
    defaultIsSeatHost: false,
    defaultSeatLimit: 0,
    categoryLabel: 'ChatGPT 独立号',
  },
  gemini_standalone: {
    label: 'Gemini 独立号',
    shortLabel: 'Gemini 独立',
    provider: 'gemini',
    defaultIsSeatHost: false,
    defaultSeatLimit: 0,
    categoryLabel: 'Gemini 独立号',
  },
  google_workspace: {
    label: 'Google Workspace',
    shortLabel: 'Workspace',
    provider: 'gemini',
    defaultIsSeatHost: false,
    defaultSeatLimit: 5,
    categoryLabel: 'Workspace 号',
  },
};

export const PLANS_BY_PROVIDER: Record<Provider, PlanType[]> = {
  chatgpt: ['chatgpt_team', 'chatgpt_plus', 'chatgpt_pro', 'chatgpt_free'],
  gemini: ['google_one_family', 'gemini_standalone', 'google_workspace'],
};

export const ACCOUNT_STATUS_META: Record<
  AccountStatus,
  { label: string; dotClass: string; badgeClass: string }
> = {
  active: {
    label: '正常',
    dotClass: 'bg-emerald-500',
    badgeClass:
      'bg-emerald-50 text-emerald-700 border-emerald-200/80 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30',
  },
  expiring: {
    label: '即将到期',
    dotClass: 'bg-amber-500',
    badgeClass:
      'bg-amber-50 text-amber-700 border-amber-200/80 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30',
  },
  expired: {
    label: '已到期',
    dotClass: 'bg-rose-500',
    badgeClass:
      'bg-rose-50 text-rose-700 border-rose-200/80 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/30',
  },
  restricted: {
    label: '受限/异常',
    dotClass: 'bg-rose-500',
    badgeClass:
      'bg-rose-50 text-rose-700 border-rose-200/80 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/30',
  },
};

export const SESSION_STATUS_META: Record<
  SessionStatus,
  { label: string; hint: string; dotClass: string; badgeClass: string; pulse?: boolean }
> = {
  ready: {
    label: 'Chrome 已就绪',
    hint: '已建立该主号专属隔离 Chrome 配置目录，可一键直达官方登录或成员管理页',
    dotClass: 'bg-emerald-500',
    badgeClass:
      'bg-emerald-50/90 text-emerald-700 border-emerald-200/70 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30',
  },
  needs_auth: {
    label: '待重新登录',
    hint: '建议点击「打开 Chrome」在专属隔离窗口重新登录确认账号状态',
    dotClass: 'bg-amber-500',
    badgeClass:
      'bg-amber-50/90 text-amber-700 border-amber-200/70 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30',
    pulse: true,
  },
  unknown: {
    label: '未打开 Chrome',
    hint: '尚未启动过该主号的专属隔离 Chrome 窗口，点击「打开 Chrome」即可初始化独立登录态',
    dotClass: 'bg-slate-400 dark:bg-slate-500',
    badgeClass:
      'bg-slate-100/90 text-slate-600 border-slate-200/80 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
  },
};

export const SEAT_ROLE_LABEL: Record<SeatRole, string> = {
  owner: '车主',
  admin: '管理',
  member: '成员',
};

export const SEAT_STATUS_META: Record<
  SeatStatus,
  { label: string; badgeClass: string }
> = {
  active: {
    label: '已上车',
    badgeClass:
      'bg-emerald-50 text-emerald-700 border-emerald-200/80 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30',
  },
  pending: {
    label: '待接受',
    badgeClass:
      'bg-amber-50 text-amber-700 border-amber-200/80 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30',
  },
  removed: {
    label: '已下车',
    badgeClass:
      'bg-slate-100 text-slate-500 border-slate-200/80 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700',
  },
};

export const AUTOMATION_ACTION_LABEL: Record<AutomationActionType, string> = {
  open_login: '打开专属 Chrome',
  sync_seats: '直达官方成员页',
  invite_members: 'Chrome 直达发邀请',
  revoke_invite: 'Chrome 直达撤回邀请',
  remove_member: 'Chrome 直达移除成员',
};

export const AUTOMATION_STATUS_META: Record<
  AutomationTaskStatus,
  { label: string; badgeClass: string; dotClass: string }
> = {
  queued: {
    label: '排队中',
    badgeClass:
      'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
    dotClass: 'bg-slate-400',
  },
  running: {
    label: '执行中',
    badgeClass:
      'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-500/15 dark:text-blue-300 dark:border-blue-500/30',
    dotClass: 'bg-blue-500',
  },
  waiting_user: {
    label: '等待人工验证',
    badgeClass:
      'bg-amber-50 text-amber-700 border-amber-300 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/40',
    dotClass: 'bg-amber-500',
  },
  completed: {
    label: '已完成',
    badgeClass:
      'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30',
    dotClass: 'bg-emerald-500',
  },
  failed: {
    label: '执行失败',
    badgeClass:
      'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/30',
    dotClass: 'bg-rose-500',
  },
  cancelled: {
    label: '已取消',
    badgeClass:
      'bg-slate-100 text-slate-500 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700',
    dotClass: 'bg-slate-400',
  },
};

export function toLocalDateInput(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDaysToDateInput(days: number, base?: string | null): string {
  let dt = new Date();
  if (base) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(base.trim());
    if (m) {
      dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    }
  }
  dt.setDate(dt.getDate() + days);
  return toLocalDateInput(dt);
}

export function getDaysRemaining(dateStr: string | null | undefined): number | null {
  if (!dateStr) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr.trim());
  if (!match) return null;
  const target = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diffMs = target.getTime() - today.getTime();
  return Math.round(diffMs / 86_400_000);
}

export type ExpiryTone = 'overdue' | 'warning' | 'normal' | 'none';

export interface ExpiryBadgeInfo {
  label: string;
  shortLabel: string;
  tone: ExpiryTone;
  days: number | null;
}

export function formatExpiryBadge(dateStr: string | null | undefined): ExpiryBadgeInfo {
  const days = getDaysRemaining(dateStr);
  if (days === null) {
    return { label: '长期/未设', shortLabel: '未设到期', tone: 'none', days: null };
  }
  if (days < 0) {
    const abs = Math.abs(days);
    return {
      label: `已超期 ${abs} 天`,
      shortLabel: `超期 ${abs} 天`,
      tone: 'overdue',
      days,
    };
  }
  if (days === 0) {
    return {
      label: '今天到期',
      shortLabel: '今天到期',
      tone: 'warning',
      days: 0,
    };
  }
  if (days <= 7) {
    return {
      label: `剩 ${days} 天`,
      shortLabel: `剩 ${days} 天`,
      tone: 'warning',
      days,
    };
  }
  return {
    label: `剩 ${days} 天`,
    shortLabel: `剩 ${days} 天`,
    tone: 'normal',
    days,
  };
}

export function formatRelativeTime(isoStr: string | null | undefined): string {
  if (!isoStr) return '尚未核对';
  const dt = new Date(isoStr);
  if (Number.isNaN(dt.getTime())) return isoStr;
  const diffSec = Math.floor((Date.now() - dt.getTime()) / 1000);
  if (diffSec < 60) return '刚刚';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`;
  if (diffSec < 86_400) return `${Math.floor(diffSec / 3600)} 小时前`;
  if (diffSec < 86_400 * 7) return `${Math.floor(diffSec / 86_400)} 天前`;
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${m}-${d}`;
}

export function formatDateTime(isoStr: string | null | undefined): string {
  if (!isoStr) return '—';
  const dt = new Date(isoStr);
  if (Number.isNaN(dt.getTime())) return isoStr;
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  const hh = String(dt.getHours()).padStart(2, '0');
  const mm = String(dt.getMinutes()).padStart(2, '0');
  const ss = String(dt.getSeconds()).padStart(2, '0');
  return `${m}-${d} ${hh}:${mm}:${ss}`;
}

export function formatTotpCode(code: string): string {
  const clean = code.replace(/\s+/g, '');
  if (clean.length === 6) {
    return `${clean.slice(0, 3)} ${clean.slice(3)}`;
  }
  return clean;
}

export function getDisplayInitials(nickname: string | undefined, email: string): string {
  const name = (nickname ?? '').trim();
  if (name) {
    const first = name.charAt(0);
    // For CJK or non-ASCII, 1 character looks best
    if (first.charCodeAt(0) > 127) {
      return first;
    }
    const parts = name.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      return (parts[0][0] + parts[1][0]).toUpperCase();
    }
    return name.slice(0, 2).toUpperCase();
  }
  const prefix = email.split('@')[0] || email;
  return prefix.slice(0, 2).toUpperCase() || '?';
}

export function getEmailPrefix(email: string): string {
  const idx = email.indexOf('@');
  return idx > 0 ? email.slice(0, idx) : email;
}

export function formatProxyLabel(proxyUrl: string | null | undefined): string | null {
  if (!proxyUrl || !proxyUrl.trim()) return null;
  try {
    const u = new URL(proxyUrl.trim());
    return `${u.protocol.replace(':', '')}://${u.host}`;
  } catch {
    return proxyUrl.trim().slice(0, 28);
  }
}

export interface ParsedEmailBatch {
  valid: string[];
  invalid: string[];
  duplicatesRemoved: number;
}

const SIMPLE_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function parseEmailBatch(raw: string): ParsedEmailBatch {
  const tokens = raw
    .split(/[\n\r,;，；\t\s]+/)
    .map((item) => item.trim())
    .filter(Boolean);

  const seen = new Set<string>();
  const valid: string[] = [];
  const invalid: string[] = [];
  let duplicatesRemoved = 0;

  for (const token of tokens) {
    const lower = token.toLowerCase();
    if (!SIMPLE_EMAIL_RE.test(lower)) {
      if (!invalid.includes(token)) {
        invalid.push(token);
      }
      continue;
    }
    if (seen.has(lower)) {
      duplicatesRemoved += 1;
      continue;
    }
    seen.add(lower);
    valid.push(lower);
  }

  return { valid, invalid, duplicatesRemoved };
}

export async function copyToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    textarea.style.pointerEvents = 'none';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}
