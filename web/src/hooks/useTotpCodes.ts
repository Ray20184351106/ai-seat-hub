import { useCallback, useEffect, useRef, useState } from 'react';
import type { TotpCodeDTO } from '@shared/types';
import { api } from '@/lib/api';

/**
 * 全局 1 秒倒计时 + 周期自动刷新 /api/totp/batch，驱动全部卡片、表格与人工验证横幅中的实时 2FA 动态码。
 */
export function useTotpCodes(refreshTrigger: number) {
  const [totpMap, setTotpMap] = useState<Record<string, TotpCodeDTO>>({});
  const fetchingRef = useRef(false);

  const fetchBatch = useCallback(async () => {
    if (fetchingRef.current) return;
    fetchingRef.current = true;
    try {
      const data = await api.getBatchTotp();
      setTotpMap(data ?? {});
    } catch {
      // 后端短暂不可用时静默等待下一次周期刷新
    } finally {
      fetchingRef.current = false;
    }
  }, []);

  useEffect(() => {
    void fetchBatch();
  }, [fetchBatch, refreshTrigger]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      let shouldRefetch = false;
      setTotpMap((prev) => {
        const entries = Object.entries(prev);
        if (entries.length === 0) return prev;
        const next: Record<string, TotpCodeDTO> = {};
        for (const [accountId, item] of entries) {
          const nextRemaining = item.remainingSeconds - 1;
          if (nextRemaining <= 0) {
            shouldRefetch = true;
            next[accountId] = { ...item, remainingSeconds: 0 };
          } else {
            next[accountId] = { ...item, remainingSeconds: nextRemaining };
          }
        }
        return next;
      });
      if (shouldRefetch) {
        void fetchBatch();
      }
    }, 1000);

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void fetchBatch();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [fetchBatch]);

  return { totpMap, refreshTotp: fetchBatch };
}
