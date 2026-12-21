import { useCallback, useEffect, useRef, useState } from 'react';
import type { TotpCodeDTO } from '@shared/types';
import { api } from '@/lib/api';

interface TotpSnapshotEntry {
  dto: TotpCodeDTO;
  /** 本周期在本地时钟下的到期时间戳（毫秒） */
  expiresAtMs: number;
}

const DEFAULT_PERIOD_SECONDS = 30;
const TICK_INTERVAL_MS = 500;
const RETRY_COOLDOWN_MS = 1000;

function computeRemainingSeconds(entry: TotpSnapshotEntry, nowMs: number): number {
  const period = entry.dto.period > 0 ? entry.dto.period : DEFAULT_PERIOD_SECONDS;
  const diffMs = entry.expiresAtMs - nowMs;
  if (diffMs <= 0) return 0;
  return Math.min(period, Math.ceil(diffMs / 1000));
}

function buildDisplayMap(
  entries: Record<string, TotpSnapshotEntry>,
  nowMs: number,
): Record<string, TotpCodeDTO> {
  const next: Record<string, TotpCodeDTO> = {};
  for (const [accountId, entry] of Object.entries(entries)) {
    next[accountId] = {
      ...entry.dto,
      remainingSeconds: computeRemainingSeconds(entry, nowMs),
    };
  }
  return next;
}

/**
 * 全局实时 2FA 动态码 Hook：
 * 基于服务端返回周期计算绝对到期时间戳（expiresAtMs），避免 React 19 异步批处理 updater
 * 导致的倒计时归零卡死在 0s 问题，跨过 30s 周期边界后自动拉取新一轮 /api/totp/batch。
 */
export function useTotpCodes(refreshTrigger: number) {
  const [totpMap, setTotpMap] = useState<Record<string, TotpCodeDTO>>({});
  const entriesRef = useRef<Record<string, TotpSnapshotEntry>>({});
  const fetchingRef = useRef(false);
  const pendingRefetchRef = useRef(false);
  const lastFetchAttemptAtRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const fetchBatch = useCallback(async () => {
    if (fetchingRef.current) {
      pendingRefetchRef.current = true;
      return;
    }

    fetchingRef.current = true;
    pendingRefetchRef.current = false;
    const startedAtMs = Date.now();
    lastFetchAttemptAtRef.current = startedAtMs;

    try {
      const data = await api.getBatchTotp();
      if (!mountedRef.current) return;

      const completedAtMs = Date.now();
      const midMs = Math.floor((startedAtMs + completedAtMs) / 2);
      const baseSec = Math.floor(midMs / 1000);
      const nextEntries: Record<string, TotpSnapshotEntry> = {};

      for (const [accountId, dto] of Object.entries(data ?? {})) {
        const period = dto.period > 0 ? dto.period : DEFAULT_PERIOD_SECONDS;
        const remaining = Math.max(1, Math.min(period, Math.floor(dto.remainingSeconds)));
        // 服务端在 baseSec 时刻剩余 remaining 秒，到期边界对齐到整秒时间戳
        const expiresAtMs = (baseSec + remaining) * 1000;
        nextEntries[accountId] = { dto: { ...dto, period }, expiresAtMs };
      }

      entriesRef.current = nextEntries;
      setTotpMap(buildDisplayMap(nextEntries, completedAtMs));
    } catch {
      // 后端短暂不可用时静默等待下一次定时器重试
    } finally {
      fetchingRef.current = false;
      if (pendingRefetchRef.current && mountedRef.current) {
        pendingRefetchRef.current = false;
        void fetchBatch();
      }
    }
  }, []);

  useEffect(() => {
    void fetchBatch();
  }, [fetchBatch, refreshTrigger]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      const entries = entriesRef.current;
      const keys = Object.keys(entries);
      if (keys.length === 0) return;

      const nowMs = Date.now();
      let needsRefetch = false;

      for (const key of keys) {
        const entry = entries[key];
        const periodMs = (entry.dto.period > 0 ? entry.dto.period : DEFAULT_PERIOD_SECONDS) * 1000;
        const diffMs = entry.expiresAtMs - nowMs;
        // 跨过周期边界（<= 0）或系统时间回拨超过一个周期时均触发刷新
        if (diffMs <= 0 || diffMs > periodMs + 2000) {
          needsRefetch = true;
          break;
        }
      }

      setTotpMap((prev) => {
        let changed = Object.keys(prev).length !== keys.length;
        const next: Record<string, TotpCodeDTO> = {};
        for (const key of keys) {
          const entry = entries[key];
          const remainingSeconds = computeRemainingSeconds(entry, nowMs);
          const prevItem = prev[key];
          if (
            !prevItem ||
            prevItem.code !== entry.dto.code ||
            prevItem.remainingSeconds !== remainingSeconds ||
            prevItem.period !== entry.dto.period
          ) {
            changed = true;
          }
          next[key] = {
            ...entry.dto,
            remainingSeconds,
          };
        }
        return changed ? next : prev;
      });

      if (
        needsRefetch &&
        !fetchingRef.current &&
        nowMs - lastFetchAttemptAtRef.current >= RETRY_COOLDOWN_MS
      ) {
        void fetchBatch();
      }
    }, TICK_INTERVAL_MS);

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void fetchBatch();
      }
    };
    const handleFocus = () => {
      void fetchBatch();
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('focus', handleFocus);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('focus', handleFocus);
    };
  }, [fetchBatch]);

  return { totpMap, refreshTotp: fetchBatch };
}
