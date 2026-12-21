import type { FastifyPluginAsync } from 'fastify';
import type {
  AutomationSseEvent,
  AutomationTaskDTO,
  AutomationTasksResponse,
} from '../../shared/types.js';
import { automationService } from '../automation/index.js';
import {
  deleteSeatMember,
  getAccountById,
  getSeatMemberByAccountAndEmail,
  listAutomationLogs,
  updateSeatMember,
} from '../db/database.js';
import {
  enqueueExtensionCommand,
  subscribeExtensionEvents,
} from './extensionBridge.js';
import { HttpError, requireNonEmptyString } from './httpError.js';

interface AutomationTasksQuery {
  accountId?: string;
  limit?: string;
}

interface OpenLoginBody {
  accountId: string;
}

interface SyncSeatsBody {
  accountIds?: string[];
  accountId?: string;
}

interface MemberActionBody {
  accountId: string;
  memberEmail: string;
  updateLocalLedger?: boolean;
}

interface TaskIdParams {
  taskId: string;
}

export const automationRoutes: FastifyPluginAsync = async (app) => {
  const activeSseClosers = new Set<() => void>();

  app.addHook('onClose', async () => {
    for (const closeConn of Array.from(activeSseClosers)) {
      closeConn();
    }
    activeSseClosers.clear();
  });

  // List live in-memory tasks + persisted SQLite audit logs
  app.get<{ Querystring: AutomationTasksQuery }>(
    '/api/automation/tasks',
    async (request): Promise<AutomationTasksResponse> => {
      const accountId =
        typeof request.query.accountId === 'string' && request.query.accountId.trim()
          ? request.query.accountId.trim()
          : undefined;

      let limit: number | undefined;
      if (request.query.limit !== undefined && request.query.limit !== '') {
        const parsed = Number(request.query.limit);
        if (Number.isFinite(parsed) && parsed > 0) {
          limit = Math.floor(parsed);
        }
      }

      return {
        tasks: automationService.getTasks(),
        logs: listAutomationLogs({ accountId, limit }),
      };
    },
  );

  // Server-Sent Events stream for real-time automation task updates
  app.get('/api/automation/events', async (request, reply) => {
    reply.hijack();

    const origin = request.headers.origin;
    const headers: Record<string, string> = {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    };
    if (typeof origin === 'string' && origin.length > 0) {
      headers['Access-Control-Allow-Origin'] = origin;
    }

    reply.raw.writeHead(200, headers);
    reply.raw.flushHeaders?.();

    let closed = false;
    let initialSnapshotSent = false;

    const writeSseEvent = (eventName: string, payload: unknown): void => {
      if (closed || reply.raw.writableEnded || reply.raw.destroyed) {
        return;
      }
      reply.raw.write(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);
    };

    const forwardSseEvent = (event: AutomationSseEvent): void => {
      if (event.type === 'snapshot') {
        initialSnapshotSent = true;
        writeSseEvent('snapshot', event);
      } else if (event.type === 'task_update') {
        writeSseEvent('task_update', event);
      } else if (event.type === 'extension_sync') {
        writeSseEvent('extension_sync', event);
      } else if (event.type === 'extension_command') {
        writeSseEvent('extension_command', event);
      } else if (event.type === 'extension_heartbeat') {
        writeSseEvent('extension_heartbeat', event);
      }
    };

    const unsubscribeAutomation = automationService.subscribe(forwardSseEvent);
    const unsubscribeExtension = subscribeExtensionEvents(forwardSseEvent);

    if (!initialSnapshotSent) {
      const snapshotEvent: AutomationSseEvent = {
        type: 'snapshot',
        tasks: automationService.getTasks(),
      };
      writeSseEvent('snapshot', snapshotEvent);
      initialSnapshotSent = true;
    }

    const cleanup = (): void => {
      if (closed) {
        return;
      }
      closed = true;
      clearInterval(heartbeat);
      unsubscribeAutomation();
      unsubscribeExtension();
      activeSseClosers.delete(closeGracefully);
    };

    const closeGracefully = (): void => {
      cleanup();
      if (!reply.raw.writableEnded && !reply.raw.destroyed) {
        reply.raw.end();
      }
    };

    const heartbeat = setInterval(() => {
      if (closed || reply.raw.writableEnded || reply.raw.destroyed) {
        cleanup();
        return;
      }
      reply.raw.write(': keepalive\n\n');
    }, 20_000);
    heartbeat.unref?.();

    activeSseClosers.add(closeGracefully);
    request.raw.on('close', cleanup);
    reply.raw.on('close', cleanup);
    reply.raw.on('error', cleanup);
  });

  // Open dedicated Google Chrome window for login / account access
  app.post<{ Body: OpenLoginBody }>(
    '/api/automation/open-login',
    async (request): Promise<AutomationTaskDTO> => {
      const body = request.body;
      if (!body || typeof body !== 'object') {
        throw new HttpError(400, '请求体不能为空', 'INVALID_BODY');
      }

      const accountId = requireNonEmptyString(body.accountId, '账号 ID');
      const account = getAccountById(accountId, { includeMembers: false });
      if (!account) {
        throw new HttpError(404, '未找到指定账号', 'ACCOUNT_NOT_FOUND');
      }

      return automationService.enqueueOpenLogin(accountId);
    },
  );

  // Open official members pages sequentially in dedicated Google Chrome profiles
  app.post<{ Body: SyncSeatsBody }>(
    '/api/automation/sync',
    async (request): Promise<{ tasks: AutomationTaskDTO[] }> => {
      const body = request.body;
      if (!body || typeof body !== 'object') {
        throw new HttpError(400, '请求体不能为空', 'INVALID_BODY');
      }

      const rawIds: string[] = [];
      if (Array.isArray(body.accountIds)) {
        for (const id of body.accountIds) {
          if (typeof id === 'string' && id.trim().length > 0) {
            rawIds.push(id.trim());
          }
        }
      } else if (typeof body.accountId === 'string' && body.accountId.trim().length > 0) {
        rawIds.push(body.accountId.trim());
      }

      const uniqueIds = Array.from(new Set(rawIds));
      if (uniqueIds.length === 0) {
        throw new HttpError(400, '请至少选择一个要打开独立 Chrome 核对的账号', 'EMPTY_ACCOUNT_IDS');
      }

      for (const accountId of uniqueIds) {
        const account = getAccountById(accountId, { includeMembers: false });
        if (!account) {
          throw new HttpError(404, `未找到指定账号: ${accountId}`, 'ACCOUNT_NOT_FOUND');
        }
      }

      const tasks = automationService.enqueueSyncSeats(uniqueIds);
      return { tasks };
    },
  );

  // Launch dedicated Chrome to official members page for revoking a pending invite, optionally updating local ledger
  app.post<{ Body: MemberActionBody }>(
    '/api/automation/revoke-invite',
    async (request): Promise<AutomationTaskDTO> => {
      const body = request.body;
      if (!body || typeof body !== 'object') {
        throw new HttpError(400, '请求体不能为空', 'INVALID_BODY');
      }

      const accountId = requireNonEmptyString(body.accountId, '主号 ID');
      const memberEmail = requireNonEmptyString(body.memberEmail, '成员邮箱');
      const account = getAccountById(accountId, { includeMembers: false });
      if (!account) {
        throw new HttpError(404, '未找到指定主号', 'ACCOUNT_NOT_FOUND');
      }

      const task = automationService.enqueueRevokeInvite(accountId, memberEmail);

      if (body.updateLocalLedger !== false) {
        const existing = getSeatMemberByAccountAndEmail(accountId, memberEmail);
        if (existing && existing.seatStatus === 'pending') {
          deleteSeatMember(existing.id);
        }
      }

      enqueueExtensionCommand({
        accountId: account.id,
        accountEmail: account.email,
        accountAlias: account.alias,
        provider: account.provider,
        type: 'revoke_invite',
        targetEmails: [memberEmail],
        note: '平台发起撤回邀请，可在 Chrome 成员页一键高亮定位目标行',
      });

      return task;
    },
  );

  // Launch dedicated Chrome to official members page for removing a member, optionally updating local ledger
  app.post<{ Body: MemberActionBody }>(
    '/api/automation/remove-member',
    async (request): Promise<AutomationTaskDTO> => {
      const body = request.body;
      if (!body || typeof body !== 'object') {
        throw new HttpError(400, '请求体不能为空', 'INVALID_BODY');
      }

      const accountId = requireNonEmptyString(body.accountId, '主号 ID');
      const memberEmail = requireNonEmptyString(body.memberEmail, '成员邮箱');
      const account = getAccountById(accountId, { includeMembers: false });
      if (!account) {
        throw new HttpError(404, '未找到指定主号', 'ACCOUNT_NOT_FOUND');
      }

      const task = automationService.enqueueRemoveMember(accountId, memberEmail);

      if (body.updateLocalLedger !== false) {
        const existing = getSeatMemberByAccountAndEmail(accountId, memberEmail);
        if (existing && existing.seatStatus !== 'removed') {
          updateSeatMember(existing.id, { seatStatus: 'removed' });
        }
      }

      enqueueExtensionCommand({
        accountId: account.id,
        accountEmail: account.email,
        accountAlias: account.alias,
        provider: account.provider,
        type: 'remove_member',
        targetEmails: [memberEmail],
        note: '平台发起移除成员，可在 Chrome 成员页一键高亮定位目标行',
      });

      return task;
    },
  );

  // Continue a waiting task (kept for backward compatibility)
  app.post<{ Params: TaskIdParams }>(
    '/api/automation/tasks/:taskId/continue',
    async (request): Promise<AutomationTaskDTO> => {
      const { taskId } = request.params;
      const existing = automationService.getTask(taskId);
      if (!existing) {
        throw new HttpError(404, '未找到指定 Chrome 直达任务', 'TASK_NOT_FOUND');
      }

      const ok = automationService.continueTask(taskId);
      if (!ok) {
        throw new HttpError(
          409,
          '当前任务未处于等待确认状态，无法执行继续操作',
          'TASK_NOT_WAITING',
        );
      }

      return automationService.getTask(taskId) ?? existing;
    },
  );

  // Cancel a queued or active task
  app.post<{ Params: TaskIdParams }>(
    '/api/automation/tasks/:taskId/cancel',
    async (request): Promise<AutomationTaskDTO> => {
      const { taskId } = request.params;
      const existing = automationService.getTask(taskId);
      if (!existing) {
        throw new HttpError(404, '未找到指定 Chrome 直达任务', 'TASK_NOT_FOUND');
      }

      const ok = automationService.cancelTask(taskId);
      if (!ok) {
        throw new HttpError(409, '当前任务已结束，无法取消', 'TASK_CANNOT_CANCEL');
      }

      return automationService.getTask(taskId) ?? existing;
    },
  );
};
