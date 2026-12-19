import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Eye, EyeOff, KeyRound, Loader2 } from 'lucide-react';
import { api } from '@/lib/api';
import { copyToClipboard } from '@/utils/format';
import { useToast } from '@/hooks/useToast';

interface PasswordPillProps {
  accountId: string;
  hasPassword: boolean;
  size?: 'sm' | 'md';
  label?: string;
}

export function PasswordPill({
  accountId,
  hasPassword,
  size = 'md',
  label,
}: PasswordPillProps) {
  const toast = useToast();
  const [revealed, setRevealed] = useState<string | null>(null);
  const [showPlain, setShowPlain] = useState(false);
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const hideTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (hideTimerRef.current) {
        window.clearTimeout(hideTimerRef.current);
      }
    };
  }, []);

  // Reset cached plaintext when accountId changes
  useEffect(() => {
    setRevealed(null);
    setShowPlain(false);
  }, [accountId]);

  if (!hasPassword) {
    return (
      <span
        className={`inline-flex items-center gap-1.5 rounded-lg border border-dashed border-slate-200 bg-slate-50/60 text-slate-400 dark:border-slate-700/80 dark:bg-slate-800/40 dark:text-slate-500 ${
          size === 'sm' ? 'px-2 py-1 text-[11px]' : 'px-2.5 py-1.5 text-xs'
        }`}
      >
        <KeyRound className="h-3.5 w-3.5 opacity-60" />
        <span>未存密码</span>
      </span>
    );
  }

  const fetchPassword = async (): Promise<string | null> => {
    if (revealed !== null) return revealed;
    setLoading(true);
    try {
      const res = await api.revealPassword(accountId);
      setRevealed(res.password);
      return res.password;
    } catch (err) {
      toast.error('读取密码失败', err instanceof Error ? err.message : '请稍后重试');
      return null;
    } finally {
      setLoading(false);
    }
  };

  const handleCopyPassword = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const pwd = await fetchPassword();
    if (!pwd) {
      toast.warning('该账号未存储密码');
      return;
    }
    const ok = await copyToClipboard(pwd);
    if (ok) {
      setCopied(true);
      toast.success('已复制登录密码');
      window.setTimeout(() => setCopied(false), 1500);
    } else {
      toast.error('复制失败', '请检查浏览器剪贴板权限');
    }
  };

  const handleToggleEye = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (showPlain) {
      setShowPlain(false);
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
      return;
    }
    const pwd = await fetchPassword();
    if (pwd) {
      setShowPlain(true);
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = window.setTimeout(() => {
        setShowPlain(false);
      }, 15_000);
    }
  };

  return (
    <div
      className={`inline-flex items-center overflow-hidden rounded-lg border transition-colors ${
        copied
          ? 'border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-500/50 dark:bg-emerald-500/15 dark:text-emerald-300'
          : 'border-slate-200/90 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
      }`}
    >
      <button
        type="button"
        onClick={handleCopyPassword}
        disabled={loading}
        title="点击解密并一键复制密码"
        className={`inline-flex items-center gap-1.5 transition-colors hover:bg-slate-50 dark:hover:bg-slate-800 ${
          size === 'sm' ? 'px-2 py-1 text-xs' : 'px-2.5 py-1.5 text-xs'
        }`}
      >
        {loading ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin text-slate-400" />
        ) : copied ? (
          <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
        ) : (
          <KeyRound className="h-3.5 w-3.5 text-slate-400" />
        )}
        {label && (
          <span className="text-[11px] text-slate-500 dark:text-slate-400">{label}</span>
        )}
        <span className="max-w-[120px] truncate font-mono tracking-tight">
          {showPlain && revealed ? revealed : '••••••••'}
        </span>
        {!copied && !loading && (
          <Copy className="h-3 w-3 text-slate-400 opacity-70" />
        )}
      </button>
      <button
        type="button"
        onClick={handleToggleEye}
        disabled={loading}
        title={showPlain ? '隐藏密码' : '临时明文查看（15秒后自动隐藏）'}
        className={`border-l border-slate-200/80 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:border-slate-700/80 dark:hover:bg-slate-800 dark:hover:text-slate-200 ${
          size === 'sm' ? 'px-1.5 py-1' : 'px-2 py-1.5'
        }`}
      >
        {showPlain ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
      </button>
    </div>
  );
}
