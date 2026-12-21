import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AutomationAuditLogDTO,
  AutomationTaskDTO,
  ExtensionCommandDTO,
  ExtensionHeartbeatDTO,
  ExtensionRecentSyncDTO,
} from '@shared/types';
import { api } from '@/lib/api';

function sortTasks(tasks: AutomationTaskDTO[]): AutomationTaskDTO[] {
  const rank: Record<AutomationTaskDTO['status'], number> = {
    waiting_user: 0,
    running: 1,
    queued: 2,
    failed: 3,
    completed: 4,
    cancelled: 5,
  };
  return [...tasks].sort((a, b) => {
    const diff = rank[a.status] - rank[b.status];
    if (diff !== 0) return diff;
    return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
  });
}

const TERMINAL_STATUSES = new Set<AutomationTaskDTO['status']>([
  'completed',
  'failed',
  'cancelled',
]);

export function useAutomation(options: {
  onTaskSettled?: (task: AutomationTaskDTO) => void;
  onTaskWaiting?: (task: AutomationTaskDTO) => void;
  onExtensionSync?: (payload: ExtensionRecentSyncDTO) => void;
  onExtensionCommand?: (payload: ExtensionCommandDTO) => void;
  onExtensionHeartbeat?: (payload: ExtensionHeartbeatDTO) => void;
}) {
  const [tasks, setTasks] = useState<AutomationTaskDTO[]>([]);
  const [logs, setLogs] = useState<AutomationAuditLogDTO[]>([]);
  const [sseConnected, setSseConnected] = useState(false);
  const [loading, setLoading] = useState(false);

  const prevStatusRef = useRef<Map<string, AutomationTaskDTO['status']>>(new Map());
  const onTaskSettledRef = useRef(options.onTaskSettled);
  const onTaskWaitingRef = useRef(options.onTaskWaiting);
  const onExtensionSyncRef = useRef(options.onExtensionSync);
  const onExtensionCommandRef = useRef(options.onExtensionCommand);
  const onExtensionHeartbeatRef = useRef(options.onExtensionHeartbeat);

  useEffect(() => {
    onTaskSettledRef.current = options.onTaskSettled;
    onTaskWaitingRef.current = options.onTaskWaiting;
    onExtensionSyncRef.current = options.onExtensionSync;
    onExtensionCommandRef.current = options.onExtensionCommand;
    onExtensionHeartbeatRef.current = options.onExtensionHeartbeat;
  }, [
    options.onTaskSettled,
    options.onTaskWaiting,
    options.onExtensionSync,
    options.onExtensionCommand,
    options.onExtensionHeartbeat,
  ]);

  const refreshAutomation = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.listAutomationTasks();
      setTasks(sortTasks(res.tasks ?? []));
      setLogs(res.logs ?? []);
      const statusMap = new Map<string, AutomationTaskDTO['status']>();
      for (const task of res.tasks ?? []) {
        statusMap.set(task.id, task.status);
      }
      prevStatusRef.current = statusMap;
    } catch {
      // Ignore transient startup failure
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshAutomation();

    const unsubscribe = api.subscribeAutomationEvents({
      onOpen: () => setSseConnected(true),
      onError: () => setSseConnected(false),
      onSnapshot: (incomingTasks) => {
        setSseConnected(true);
        setTasks(sortTasks(incomingTasks));
        const statusMap = new Map<string, AutomationTaskDTO['status']>();
        for (const t of incomingTasks) {
          statusMap.set(t.id, t.status);
        }
        prevStatusRef.current = statusMap;
      },
      onTaskUpdate: (task) => {
        setSseConnected(true);
        const prevStatus = prevStatusRef.current.get(task.id);
        prevStatusRef.current.set(task.id, task.status);

        setTasks((prev) => {
          const exists = prev.some((item) => item.id === task.id);
          const next = exists
            ? prev.map((item) => (item.id === task.id ? task : item))
            : [task, ...prev];
          return sortTasks(next);
        });

        if (task.status === 'waiting_user' && prevStatus !== 'waiting_user') {
          onTaskWaitingRef.current?.(task);
        }

        if (TERMINAL_STATUSES.has(task.status) && prevStatus !== task.status) {
          onTaskSettledRef.current?.(task);
          // 同步刷新审计日志列表
          api
            .listAutomationTasks()
            .then((res) => setLogs(res.logs ?? []))
            .catch(() => {});
        }
      },
      onExtensionSync: (payload) => {
        setSseConnected(true);
        onExtensionSyncRef.current?.(payload);
        api
          .listAutomationTasks()
          .then((res) => setLogs(res.logs ?? []))
          .catch(() => {});
      },
      onExtensionCommand: (payload) => {
        setSseConnected(true);
        onExtensionCommandRef.current?.(payload);
      },
      onExtensionHeartbeat: (payload) => {
        setSseConnected(true);
        onExtensionHeartbeatRef.current?.(payload);
      },
    });

    return () => {
      unsubscribe();
    };
  }, [refreshAutomation]);

  const waitingTasks = useMemo(
    () => tasks.filter((t) => t.status === 'waiting_user'),
    [tasks],
  );

  const activeTasks = useMemo(
    () => tasks.filter((t) => t.status === 'queued' || t.status === 'running' || t.status === 'waiting_user'),
    [tasks],
  );

  const continueTask = useCallback(async (taskId: string) => {
    const updated = await api.continueAutomationTask(taskId);
    setTasks((prev) =>
      sortTasks(prev.map((item) => (item.id === updated.id ? updated : item))),
    );
    return updated;
  }, []);

  const cancelTask = useCallback(async (taskId: string) => {
    const updated = await api.cancelAutomationTask(taskId);
    setTasks((prev) =>
      sortTasks(prev.map((item) => (item.id === updated.id ? updated : item))),
    );
    return updated;
  }, []);

  return {
    tasks,
    logs,
    sseConnected,
    loading,
    waitingTasks,
    activeTasks,
    refreshAutomation,
    continueTask,
    cancelTask,
  };
}
