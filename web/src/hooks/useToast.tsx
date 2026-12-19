import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

export type ToastVariant = 'success' | 'error' | 'warning' | 'info';

export interface ToastItem {
  id: string;
  variant: ToastVariant;
  title: string;
  description?: string;
}

export interface ToastActions {
  pushToast: (toast: Omit<ToastItem, 'id'>, durationMs?: number) => void;
  dismissToast: (id: string) => void;
  success: (title: string, description?: string) => void;
  error: (title: string, description?: string) => void;
  warning: (title: string, description?: string) => void;
  info: (title: string, description?: string) => void;
}

const ToastActionsContext = createContext<ToastActions | null>(null);
const ToastListContext = createContext<ToastItem[] | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const counterRef = useRef(0);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const pushToast = useCallback(
    (toast: Omit<ToastItem, 'id'>, durationMs?: number) => {
      counterRef.current += 1;
      const id = `toast-${Date.now()}-${counterRef.current}`;
      setToasts((prev) => [...prev.slice(-4), { ...toast, id }]);
      const delay = durationMs ?? (toast.variant === 'error' ? 5000 : 3200);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((item) => item.id !== id));
      }, delay);
    },
    [],
  );

  // 操作方法对象引用永久稳定，Toast 弹出或消失绝不触发业务页面与回调重渲染
  const actions = useMemo<ToastActions>(
    () => ({
      pushToast,
      dismissToast,
      success: (title, description) => pushToast({ variant: 'success', title, description }),
      error: (title, description) => pushToast({ variant: 'error', title, description }, 5500),
      warning: (title, description) => pushToast({ variant: 'warning', title, description }, 4500),
      info: (title, description) => pushToast({ variant: 'info', title, description }),
    }),
    [pushToast, dismissToast],
  );

  return (
    <ToastActionsContext.Provider value={actions}>
      <ToastListContext.Provider value={toasts}>{children}</ToastListContext.Provider>
    </ToastActionsContext.Provider>
  );
}

export function useToast(): ToastActions {
  const ctx = useContext(ToastActionsContext);
  if (!ctx) {
    throw new Error('useToast must be used within ToastProvider');
  }
  return ctx;
}

export function useToastList(): ToastItem[] {
  const ctx = useContext(ToastListContext);
  if (!ctx) {
    throw new Error('useToastList must be used within ToastProvider');
  }
  return ctx;
}
