import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { useToast, useToastList, type ToastVariant } from '@/hooks/useToast';

const VARIANT_STYLES: Record<
  ToastVariant,
  { icon: typeof CheckCircle2; iconClass: string; borderClass: string }
> = {
  success: {
    icon: CheckCircle2,
    iconClass: 'text-emerald-600 dark:text-emerald-400',
    borderClass: 'border-emerald-200/90 dark:border-emerald-500/30',
  },
  error: {
    icon: XCircle,
    iconClass: 'text-rose-600 dark:text-rose-400',
    borderClass: 'border-rose-200/90 dark:border-rose-500/35',
  },
  warning: {
    icon: AlertTriangle,
    iconClass: 'text-amber-600 dark:text-amber-400',
    borderClass: 'border-amber-200/90 dark:border-amber-500/35',
  },
  info: {
    icon: Info,
    iconClass: 'text-blue-600 dark:text-blue-400',
    borderClass: 'border-blue-200/90 dark:border-blue-500/30',
  },
};

export function ToastViewport() {
  const toasts = useToastList();
  const { dismissToast } = useToast();

  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed top-4 right-4 z-[80] flex w-[340px] max-w-[calc(100vw-2rem)] flex-col gap-2"
    >
      {toasts.map((item) => {
        const cfg = VARIANT_STYLES[item.variant];
        const Icon = cfg.icon;
        return (
          <div
            key={item.id}
            className={`animate-toast-in pointer-events-auto flex items-start gap-2.5 rounded-xl border bg-white/95 px-3.5 py-3 shadow-lg shadow-slate-900/8 backdrop-blur-md dark:bg-slate-900/95 dark:shadow-black/40 ${cfg.borderClass}`}
          >
            <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${cfg.iconClass}`} />
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-medium text-slate-900 dark:text-slate-100">
                {item.title}
              </p>
              {item.description && (
                <p className="mt-0.5 break-words text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                  {item.description}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => dismissToast(item.id)}
              aria-label="关闭提示"
              className="rounded-md p-0.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
