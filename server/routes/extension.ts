import type { FastifyPluginAsync } from 'fastify';
import type {
  AccountDTO,
  AutomationTaskStatus,
  ExtensionCommandDTO,
  ExtensionCommandStatus,
  ExtensionCommandType,
  ExtensionStatusDTO,
  ExtensionSyncRequest,
  ExtensionSyncResponse,
  PlanType,
  Provider,
  SeatRole,
  SyncedSeatMemberInput,
} from '../../shared/types.js';
import {
  getAccountById,
  insertAutomationLog,
  listAccounts,
  mergeSyncedMembers,
  updateAccount,
  updateAccountSession,
} from '../db/database.js';
import {
  ackExtensionCommand,
  getExtensionStatus,
  listExtensionCommands,
  recordExtensionHeartbeat,
  recordExtensionSync,
} from './extensionBridge.js';
import {
  HttpError,
  parseOptionalBooleanQuery,
  parseOptionalProvider,
  parseProvider,
} from './httpError.js';

interface HeartbeatBody {
  version?: string | null;
  boundAccountId?: string | null;
  pageUrl?: string | null;
}

interface ExtensionAccountsQuery {
  all?: string;
  provider?: string;
}

interface ExtensionAccountSummary {
  id: string;
  provider: Provider;
  planType: PlanType;
  isSeatHost: boolean;
  email: string;
  alias: string;
  seatLimit: number;
  reservedSeats: number;
  activeSeatCount: number;
  pendingSeatCount: number;
  freeSeatCount: number;
  lastSyncedAt: string | null;
}

interface ExtensionCommandsQuery {
  accountId?: string;
  provider?: string;
  status?: string;
}

interface ExtensionCommandIdParams {
  id: string;
}

interface AckCommandBody {
  status: 'delivered' | 'completed' | 'dismissed';
  note?: string | null;
}

const VALID_COMMAND_STATUSES = new Set<ExtensionCommandStatus>([
  'pending',
  'delivered',
  'completed',
  'dismissed',
]);

const VALID_ACK_STATUSES = new Set<'delivered' | 'completed' | 'dismissed'>([
  'delivered',
  'completed',
  'dismissed',
]);

const VALID_ROLES = new Set<SeatRole>(['owner', 'admin', 'member']);

function normalizeSyncedMembers(rawMembers: unknown): SyncedSeatMemberInput[] {
  if (!Array.isArray(rawMembers)) {
    return [];
  }

  const normalized: SyncedSeatMemberInput[] = [];
  for (const item of rawMembers) {
    if (!item || typeof item !== 'object') {
      continue;
    }
    const candidate = item as Record<string, unknown>;
    const email = typeof candidate.email === 'string' ? candidate.email.trim() : '';
    if (!email) {
      continue;
    }
    const rawRole = typeof candidate.role === 'string' ? candidate.role.trim().toLowerCase() : 'member';
    const role: SeatRole = VALID_ROLES.has(rawRole as SeatRole) ? (rawRole as SeatRole) : 'member';
    const seatStatus: 'active' | 'pending' =
      candidate.seatStatus === 'pending' ? 'pending' : 'active';

    normalized.push({
      email,
      role,
      seatStatus,
      invitedAt: typeof candidate.invitedAt === 'string' ? candidate.invitedAt : null,
      joinedAt: typeof candidate.joinedAt === 'string' ? candidate.joinedAt : null,
    });
  }

  return normalized;
}

function resolveTargetAccountForSync(
  provider: Provider,
  requestedAccountId: string | null | undefined,
  detectedOwnerEmail: string | null | undefined,
  members: SyncedSeatMemberInput[],
): AccountDTO | null {
  if (typeof requestedAccountId === 'string' && requestedAccountId.trim().length > 0) {
    const direct = getAccountById(requestedAccountId.trim(), { includeMembers: false });
    if (direct) {
      return direct;
    }
  }

  const hostAccounts = listAccounts({ provider, isSeatHost: true }, { includeMembers: false });
  if (hostAccounts.length === 0) {
    return null;
  }

  const hostByEmail = new Map<string, AccountDTO>();
  for (const host of hostAccounts) {
    hostByEmail.set(host.email.trim().toLowerCase(), host);
  }

  if (typeof detectedOwnerEmail === 'string' && detectedOwnerEmail.trim().length > 0) {
    const byOwner = hostByEmail.get(detectedOwnerEmail.trim().toLowerCase());
    if (byOwner) {
      return byOwner;
    }
  }

  for (const member of members) {
    if (member.role === 'owner') {
      const matched = hostByEmail.get(member.email.trim().toLowerCase());
      if (matched) {
        return matched;
      }
    }
  }

  for (const member of members) {
    const matched = hostByEmail.get(member.email.trim().toLowerCase());
    if (matched) {
      return matched;
    }
  }

  return null;
}

function formatCommandTypeLabel(type: ExtensionCommandType): string {
  switch (type) {
    case 'invite_members':
      return '邀请成员';
    case 'revoke_invite':
      return '撤回邀请';
    case 'remove_member':
      return '移除成员';
  }
}

function formatAckStatusLabel(status: 'delivered' | 'completed' | 'dismissed'): string {
  switch (status) {
    case 'delivered':
      return '已投递到插件';
    case 'completed':
      return '已完成';
    case 'dismissed':
      return '已忽略';
  }
}

function mapAckStatusToAuditStatus(
  status: 'delivered' | 'completed' | 'dismissed',
): AutomationTaskStatus {
  switch (status) {
    case 'completed':
      return 'completed';
    case 'dismissed':
      return 'cancelled';
    case 'delivered':
      return 'running';
  }
}

export const extensionRoutes: FastifyPluginAsync = async (app) => {
  // Extension bridge status (used by platform UI modal & topbar indicator)
  app.get('/api/extension/status', async (): Promise<ExtensionStatusDTO> => {
    return getExtensionStatus();
  });

  // Heartbeat sent by Chrome extension background service worker
  app.post<{ Body: HeartbeatBody }>('/api/extension/heartbeat', async (request) => {
    const body = request.body && typeof request.body === 'object' ? request.body : {};
    const { serverTime, pendingCommandsCount } = recordExtensionHeartbeat({
      version: body.version,
      boundAccountId: body.boundAccountId,
      pageUrl: body.pageUrl,
    });

    const accountsCount = listAccounts({ isSeatHost: true }, { includeMembers: false }).length;

    return {
      ok: true as const,
      serverTime,
      accountsCount,
      pendingCommandsCount,
    };
  });

  // Lightweight seat-host account list for Chrome extension binding (never exposes secrets)
  app.get<{ Querystring: ExtensionAccountsQuery }>(
    '/api/extension/accounts',
    async (request): Promise<ExtensionAccountSummary[]> => {
      const includeAll = parseOptionalBooleanQuery(request.query.all) === true;
      const provider = parseOptionalProvider(request.query.provider);

      const accounts = listAccounts(
        {
          provider,
          ...(includeAll ? {} : { isSeatHost: true }),
        },
        { includeMembers: false },
      );

      return accounts.map((acc) => ({
        id: acc.id,
        provider: acc.provider,
        planType: acc.planType,
        isSeatHost: acc.isSeatHost,
        email: acc.email,
        alias: acc.alias,
        seatLimit: acc.seatLimit,
        reservedSeats: acc.reservedSeats,
        activeSeatCount: acc.activeSeatCount,
        pendingSeatCount: acc.pendingSeatCount,
        freeSeatCount: acc.freeSeatCount,
        lastSyncedAt: acc.lastSyncedAt,
      }));
    },
  );

  // Non-destructive seat sync pushed from Chrome extension content script
  app.post<{ Body: ExtensionSyncRequest }>(
    '/api/extension/sync',
    async (request): Promise<ExtensionSyncResponse> => {
      const body = request.body;
      if (!body || typeof body !== 'object') {
        throw new HttpError(400, '请求体不能为空', 'INVALID_BODY');
      }

      const provider = parseProvider(body.provider);
      const normalizedMembers = normalizeSyncedMembers(body.members);

      // Empty-list protection to avoid wiping local seats on unrendered / unexpected pages
      if (normalizedMembers.length === 0) {
        throw new HttpError(
          422,
          '当前页面未解析到任何成员，已跳过同步以防误清空本地席位',
          'EMPTY_SYNC_MEMBERS',
        );
      }

      const targetAccount = resolveTargetAccountForSync(
        provider,
        body.accountId,
        body.detectedOwnerEmail,
        normalizedMembers,
      );

      if (!targetAccount) {
        throw new HttpError(
          404,
          '未匹配到对应车队主号，请在 Chrome 插件弹窗中手动选择绑定主号',
          'EXTENSION_ACCOUNT_NOT_FOUND',
        );
      }

      const source: 'auto' | 'manual' = body.source === 'manual' ? 'manual' : 'auto';
      const mergeResult = mergeSyncedMembers(targetAccount.id, normalizedMembers);
      const syncedAt = new Date().toISOString();
      updateAccountSession(targetAccount.id, 'ready', syncedAt);

      let activeCount = 0;
      let pendingCount = 0;
      for (const member of mergeResult.members) {
        if (member.seatStatus === 'active') {
          activeCount += 1;
        } else if (member.seatStatus === 'pending') {
          pendingCount += 1;
        }
      }
      const removedCount = mergeResult.removed;

      // Dynamically sync seatLimit from real official page quota when valid and >= activeCount
      let seatLimit = targetAccount.seatLimit;
      let seatLimitUpdated = false;
      let previousSeatLimit: number | null = null;
      if (
        typeof body.seatLimitHint === 'number' &&
        Number.isInteger(body.seatLimitHint) &&
        body.seatLimitHint >= 1 &&
        body.seatLimitHint <= 500 &&
        body.seatLimitHint >= activeCount
      ) {
        if (body.seatLimitHint !== targetAccount.seatLimit) {
          previousSeatLimit = targetAccount.seatLimit;
          seatLimit = body.seatLimitHint;
          seatLimitUpdated = true;
        }
      }

      // Dynamically sync reservedSeats (temporarily held / unavailable seats)
      let reservedSeats = targetAccount.reservedSeats;
      let reservedSeatsUpdated = false;
      if (
        typeof body.reservedSeatsHint === 'number' &&
        Number.isInteger(body.reservedSeatsHint) &&
        body.reservedSeatsHint >= 0 &&
        body.reservedSeatsHint <= 500
      ) {
        const maxAllowedReserved = Math.max(0, seatLimit - activeCount);
        const safeReserved =
          seatLimit > 0
            ? Math.min(body.reservedSeatsHint, maxAllowedReserved)
            : body.reservedSeatsHint;
        if (safeReserved !== targetAccount.reservedSeats) {
          reservedSeats = safeReserved;
          reservedSeatsUpdated = true;
        }
      }

      if (seatLimitUpdated || reservedSeatsUpdated) {
        updateAccount(targetAccount.id, {
          ...(seatLimitUpdated ? { seatLimit } : {}),
          ...(reservedSeatsUpdated ? { reservedSeats } : {}),
        });
      }

      const sourceLabel = source === 'manual' ? '手动' : '自动';
      const reservedSuffix =
        reservedSeats > 0 || reservedSeatsUpdated ? `、暂留不可用 ${reservedSeats} 席` : '';
      const seatLimitSuffix = seatLimitUpdated
        ? `，席位上限已同步为 ${seatLimit} 席（原 ${previousSeatLimit} 席）`
        : '';
      const message = `已通过 Chrome 插件${sourceLabel}同步「${targetAccount.alias}」：已上车 ${activeCount} 人、待接受 ${pendingCount} 人${reservedSuffix}${removedCount > 0 ? `、标记移除 ${removedCount} 人` : ''}${seatLimitSuffix}`;

      insertAutomationLog({
        accountId: targetAccount.id,
        accountAlias: targetAccount.alias,
        accountEmail: targetAccount.email,
        provider: targetAccount.provider,
        action: 'sync_seats',
        status: 'completed',
        summary: message,
        targetEmails: normalizedMembers.map((m) => m.email),
        details: JSON.stringify({
          channel: 'chrome_extension',
          source,
          pageUrl: typeof body.pageUrl === 'string' ? body.pageUrl : '',
          added: mergeResult.added,
          updated: mergeResult.updated,
          removed: mergeResult.removed,
          seatLimit,
          seatLimitUpdated,
          previousSeatLimit,
          reservedSeats,
          reservedSeatsUpdated,
          ...(typeof body.seatLimitHint === 'number'
            ? { seatLimitHint: body.seatLimitHint }
            : {}),
          ...(typeof body.reservedSeatsHint === 'number'
            ? { reservedSeatsHint: body.reservedSeatsHint }
            : {}),
          ...(typeof body.availableSeatsHint === 'number'
            ? { availableSeatsHint: body.availableSeatsHint }
            : {}),
        }),
      });

      recordExtensionSync({
        accountId: targetAccount.id,
        accountAlias: targetAccount.alias,
        provider: targetAccount.provider,
        activeCount,
        pendingCount,
        removedCount,
        seatLimit,
        seatLimitUpdated,
        previousSeatLimit,
        reservedSeats,
        reservedSeatsUpdated,
        syncedAt,
        source,
      });

      return {
        ok: true,
        accountId: targetAccount.id,
        accountAlias: targetAccount.alias,
        accountEmail: targetAccount.email,
        activeCount,
        pendingCount,
        removedCount,
        seatLimit,
        seatLimitUpdated,
        previousSeatLimit,
        reservedSeats,
        reservedSeatsUpdated,
        lastSyncedAt: syncedAt,
        message,
      };
    },
  );

  // Query pending (or filtered) platform commands for Chrome extension
  app.get<{ Querystring: ExtensionCommandsQuery }>(
    '/api/extension/commands',
    async (request): Promise<{ commands: ExtensionCommandDTO[] }> => {
      const accountId =
        typeof request.query.accountId === 'string' && request.query.accountId.trim().length > 0
          ? request.query.accountId.trim()
          : undefined;
      const provider = parseOptionalProvider(request.query.provider);

      let status: ExtensionCommandStatus | 'all' = 'pending';
      if (typeof request.query.status === 'string' && request.query.status.trim().length > 0) {
        const rawStatus = request.query.status.trim();
        if (rawStatus === 'all') {
          status = 'all';
        } else if (VALID_COMMAND_STATUSES.has(rawStatus as ExtensionCommandStatus)) {
          status = rawStatus as ExtensionCommandStatus;
        } else {
          throw new HttpError(400, '无效的指令状态筛选参数（status）', 'INVALID_COMMAND_STATUS');
        }
      }

      return {
        commands: listExtensionCommands({ accountId, provider, status }),
      };
    },
  );

  // Acknowledge / complete / dismiss a command from Chrome extension or platform UI
  app.post<{ Params: ExtensionCommandIdParams; Body: AckCommandBody }>(
    '/api/extension/commands/:id/ack',
    async (request): Promise<ExtensionCommandDTO> => {
      const body = request.body;
      if (!body || typeof body !== 'object') {
        throw new HttpError(400, '请求体不能为空', 'INVALID_BODY');
      }

      if (
        typeof body.status !== 'string' ||
        !VALID_ACK_STATUSES.has(body.status as 'delivered' | 'completed' | 'dismissed')
      ) {
        throw new HttpError(
          400,
          '无效的指令确认状态，仅支持 delivered、completed 或 dismissed',
          'INVALID_ACK_STATUS',
        );
      }

      const updated = ackExtensionCommand(request.params.id, body.status, body.note);
      if (!updated) {
        throw new HttpError(404, '未找到指定的插件指令', 'EXTENSION_COMMAND_NOT_FOUND');
      }

      const typeLabel = formatCommandTypeLabel(updated.type);
      const statusLabel = formatAckStatusLabel(body.status);

      insertAutomationLog({
        taskId: updated.id,
        accountId: updated.accountId,
        accountAlias: updated.accountAlias,
        accountEmail: updated.accountEmail,
        provider: updated.provider,
        action: updated.type,
        status: mapAckStatusToAuditStatus(body.status),
        summary: `Chrome 插件指令「${typeLabel}」${statusLabel}${updated.note ? `（${updated.note}）` : ''}`,
        targetEmails: updated.targetEmails,
        details: JSON.stringify({
          channel: 'chrome_extension',
          commandId: updated.id,
          commandStatus: updated.status,
          note: updated.note,
        }),
      });

      return updated;
    },
  );
};
