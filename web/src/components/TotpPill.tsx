import { useState } from 'react';
import { Check, Copy, ShieldCheck } from 'lucide-react';
import type { TotpCodeDTO } from '@shared/types';
import { copyToClipboard, formatTotpCode } from '@/utils/format';
import { useToast } from '@/hooks/useToast';

interface TotpPillProps {
  totp?: TotpCodeDTO | null;
  hasTotp?: boolean;
  size?: 'sm' | 'md';
  label?: string;
}

export function TotpPill({ totp, hasTotp = true, size = 'md', label }: TotpPillProps) {
  const toast = useToast();
  const [copied, setCopied] = useState(false);

  if (!hasTotp && !totp) {
    return (
      <span
        className={`inline-flex items-center gap-1.5 rounded-lg border border-dashed border-slate-200 bg-slate-50/60 text-slate-400 dark:border-slate-700/80 dark:bg-slate-800/40 dark:text-slate-500 ${
          size === 'sm' ? 'px-2 py-1 text-[11px]' : 'px-2.5 py-1.5 text-xs'
        }`}
      >
        <ShieldCheck className="h-3.5 w-3.5 opacity-60" />
        <span>未配 2FA</span>
      </span>
    );
  }

  if (!totp) {
    return (
      <span
        className={`inline-flex items-center gap-1.5 rounded-lg border border-slate-200/80 bg-white text-slate-400 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-400 ${
          size === 'sm' ? 'px-2 py-1 text-[11px]' : 'px-2.5 py-1.5 text-xs'
        }`}
      >
        <span className="h-3.5 w-3.5 animate-pulse rounded-full bg-slate-200 dark:bg-slate-700" />
        <span className="font-mono tabular-nums">--- ---</span>
      </span>
    );
  }

  const period = totp.period > 0 ? totp.period : 30;
  const remaining = Math.max(0, Math.min(period, totp.remainingSeconds));
  const progress = remaining / period;

  const radius = size === 'sm' ? 6.5 : 7.5;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - progress);

  const isUrgent = remaining <= 4;
  const isWarning = remaining > 4 && remaining <= 8;

  const ringStrokeClass = isUrgent
    ? 'stroke-rose-500'
    : isWarning
      ? 'stroke-amber-500'
      : 'stroke-emerald-500 dark:stroke-emerald-400';

  const handleCopy = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const ok = await copyToClipboard(totp.code);
    if (ok) {
      setCopied(true);
      toast.success('已复制 2FA 动态码', `${formatTotpCode(totp.code)}（剩余 ${remaining}s）`);
      window.setTimeout(() => setCopied(false), 1500);
    } else {
      toast.error('复制失败', '请检查浏览器剪贴板权限');
    }
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      title={`点击复制实时 2FA 验证码（剩余 ${remaining} 秒）`}
      className={`group inline-flex items-center gap-1.5 rounded-lg border transition-all ${
        copied
          ? 'border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-500/50 dark:bg-emerald-500/15 dark:text-emerald-300'
          : isUrgent
            ? 'border-rose-200/90 bg-rose-50/70 text-rose-700 hover:border-rose-300 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-300'
            : 'border-slate-200/90 bg-white text-slate-800 hover:border-slate-300 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:border-slate-600 dark:hover:bg-slate-800'
      } ${size === 'sm' ? 'px-2 py-1 text-xs' : 'px-2.5 py-1.5 text-[13px]'}`}
    >
      <span className="relative flex shrink-0 items-center justify-center">
        <svg
          width={size === 'sm' ? 16 : 18}
          height={size === 'sm' ? 16 : 18}
          viewBox="0 0 20 20"
          className="-rotate-90"
          aria-hidden="true"
        >
          <circle
            cx="10"
            cy="10"
            r={radius}
            fill="none"
            strokeWidth="2.2"
            className="stroke-slate-200 dark:stroke-slate-700"
          />
          <circle
            cx="10"
            cy="10"
            r={radius}
            fill="none"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
            className={`transition-[stroke-dashoffset] duration-700 ease-linear ${ringStrokeClass}`}
          />
        </svg>
      </span>
      {label && (
        <span className="text-[11px] font-normal text-slate-500 dark:text-slate-400">
          {label}
        </span>
      )}
      <span className="font-mono font-semibold tracking-wider tabular-nums">
        {formatTotpCode(totp.code)}
      </span>
      <span className="text-[10px] font-medium text-slate-400 tabular-nums dark:text-slate-500">
        {remaining}s
      </span>
      {copied ? (
        <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
      ) : (
        <Copy className="h-3 w-3 text-slate-400 opacity-70 transition-opacity group-hover:opacity-100" />
      )}
    </button>
  );
}
