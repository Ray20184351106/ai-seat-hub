import type { FastifyPluginAsync } from 'fastify';
import type {
  BatchInviteItem,
  BatchInviteRequest,
  BatchInviteResponse,
  CreateSeatMemberInput,
  MemberListQuery,
  SeatMemberDTO,
  UpdateSeatMemberInput,
} from '../../shared/types.js';
import { automationService } from '../automation/index.js';
import {
  deleteSeatMember,
  getAccountById,
  getSeatMemberByAccountAndEmail,
  getSmartInviteCandidates,
  listAllMembers,
  updateSeatMember,
  upsertManualMember,
} from '../db/database.js';
import { enqueueExtensionCommand } from './extensionBridge.js';
import {
  HttpError,
  parseOptionalMemberExpiryFilter,
  parseOptionalProvider,
  parseOptionalSeatRole,
  parseOptionalSeatStatus,
  parseOptionalSourceMode,
  requireNonEmptyString,
} from './httpError.js';

interface MemberQueryParams {
  status?: string;
  expiryFilter?: string;
  provider?: string;
  q?: string;
  accountId?: string;
}

interface AccountIdParams {
  id: string;
}

interface MemberIdParams {
  memberId: string;
}

interface RecommendQueryParams {
  provider?: string;
  seats?: string;
  memberExpireAt?: string;
}

function deduplicateInvites(items: BatchInviteItem[]): BatchInviteItem[] {
  const seen = new Map<string, BatchInviteItem>();
  for (const raw of items) {
    if (!raw || typeof raw !== 'object' || typeof raw.email !== 'string') {
      continue;
    }
    const email = raw.email.trim();
    if (!email) {
      continue;
    }
    const key = email.toLowerCase();
    if (!seen.has(key)) {
      seen.set(key, {
        email,
        nickname: raw.nickname,
        contactInfo: raw.contactInfo,
        memberExpireAt: raw.memberExpireAt,
        feeNote: raw.feeNote,
      });
    }
  }
  return Array.from(seen.values());
}

function buildLedgerUpsertInput(
  item: BatchInviteItem,
  existing: SeatMemberDTO | null,
): CreateSeatMemberInput {
  const seatStatus = existing?.seatStatus === 'active' ? 'active' : 'pending';

  const input: CreateSeatMemberInput = {
    memberEmail: item.email,
    seatStatus,
    sourceMode: 'manual',
  };

  if (existing && existing.seatStatus === 'removed') {
    input.invitedAt = new Date().toISOString();
  }

  if (item.nickname !== undefined && (!existing || item.nickname.trim().length > 0)) {
    input.nickname = item.nickname.trim();
  }
  if (item.contactInfo !== undefined && (!existing || item.contactInfo.trim().length > 0)) {
    input.contactInfo = item.contactInfo.trim();
  }
  if (
    item.memberExpireAt !== undefined &&
    (!existing || (item.memberExpireAt !== null && item.memberExpireAt.trim().length > 0))
  ) {
    input.memberExpireAt = item.memberExpireAt;
  }
  if (item.feeNote !== undefined && (!existing || item.feeNote.trim().length > 0)) {
    input.feeNote = item.feeNote.trim();
  }

  return input;
}

export const memberRoutes: FastifyPluginAsync = async (app) => {
  // Cross-fleet members list
  app.get<{ Querystring: MemberQueryParams }>('/api/members', async (request) => {
    const query: MemberListQuery = {
      status: parseOptionalSeatStatus(request.query.status),
      expiryFilter: parseOptionalMemberExpiryFilter(request.query.expiryFilter),
      provider: parseOptionalProvider(request.query.provider),
      q: typeof request.query.q === 'string' && request.query.q.trim() ? request.query.q.trim() : undefined,
      accountId:
        typeof request.query.accountId === 'string' && request.query.accountId.trim()
          ? request.query.accountId.trim()
          : undefined,
    };

    return listAllMembers(query);
  });

  // Manual upsert member under a specific account
  app.post<{ Params: AccountIdParams; Body: CreateSeatMemberInput }>(
    '/api/accounts/:id/members',
    async (request, reply) => {
      const accountId = request.params.id;
      const account = getAccountById(accountId, { includeMembers: false });
      if (!account) {
        throw new HttpError(404, '未找到指定主号', 'ACCOUNT_NOT_FOUND');
      }

      const body = request.body;
      if (!body || typeof body !== 'object') {
        throw new HttpError(400, '请求体不能为空', 'INVALID_BODY');
      }

      const memberEmail = requireNonEmptyString(body.memberEmail, '成员邮箱');
      const role = parseOptionalSeatRole(body.role);
      const seatStatus = parseOptionalSeatStatus(body.seatStatus);
      const sourceMode = parseOptionalSourceMode(body.sourceMode);

      const existed = getSeatMemberByAccountAndEmail(accountId, memberEmail) !== null;
      const member = upsertManualMember(accountId, {
        ...body,
        memberEmail,
        role,
        seatStatus,
        sourceMode,
      });

      return reply.code(existed ? 200 : 201).send(member);
    },
  );

  // Edit member customer ledger or status/role
  app.patch<{ Params: MemberIdParams; Body: UpdateSeatMemberInput }>(
    '/api/members/:memberId',
    async (request) => {
      const body = request.body;
      if (!body || typeof body !== 'object') {
        throw new HttpError(400, '请求体不能为空', 'INVALID_BODY');
      }

      const role = parseOptionalSeatRole(body.role);
      const seatStatus = parseOptionalSeatStatus(body.seatStatus);
      const sourceMode = parseOptionalSourceMode(body.sourceMode);

      const updated = updateSeatMember(request.params.memberId, {
        ...body,
        ...(role !== undefined ? { role } : {}),
        ...(seatStatus !== undefined ? { seatStatus } : {}),
        ...(sourceMode !== undefined ? { sourceMode } : {}),
      });

      if (!updated) {
        throw new HttpError(404, '未找到指定成员记录', 'MEMBER_NOT_FOUND');
      }

      return updated;
    },
  );

  // Delete member record locally
  app.delete<{ Params: MemberIdParams }>('/api/members/:memberId', async (request) => {
    const deleted = deleteSeatMember(request.params.memberId);
    if (!deleted) {
      throw new HttpError(404, '未找到指定成员记录', 'MEMBER_NOT_FOUND');
    }
    return { deleted: true };
  });

  // Smart fleet recommendation for invites
  app.get<{ Querystring: RecommendQueryParams }>('/api/invites/recommend', async (request) => {
    const provider = parseOptionalProvider(request.query.provider);
    let seats = 1;
    if (request.query.seats !== undefined && request.query.seats !== '') {
      const parsed = Number(request.query.seats);
      if (!Number.isFinite(parsed) || parsed < 1) {
        throw new HttpError(400, '所需席位数（seats）必须为大于等于 1 的数字', 'INVALID_SEATS');
      }
      seats = Math.floor(parsed);
    }

    const memberExpireAt =
      typeof request.query.memberExpireAt === 'string' && request.query.memberExpireAt.trim()
        ? request.query.memberExpireAt.trim()
        : undefined;

    return getSmartInviteCandidates(provider, seats, memberExpireAt);
  });

  // Single / batch invite with strict preventOverage protection
  app.post<{ Body: BatchInviteRequest }>(
    '/api/invites/send',
    async (request): Promise<BatchInviteResponse> => {
      const body = request.body;
      if (!body || typeof body !== 'object') {
        throw new HttpError(400, '请求体不能为空', 'INVALID_BODY');
      }

      const accountId = requireNonEmptyString(body.accountId, '主号 ID');
      if (body.mode !== 'automation' && body.mode !== 'manual') {
        throw new HttpError(
          400,
          '邀请模式（mode）无效，仅支持 automation 或 manual',
          'INVALID_INVITE_MODE',
        );
      }

      if (!Array.isArray(body.invites) || body.invites.length === 0) {
        throw new HttpError(400, '请至少提供一个受邀邮箱', 'EMPTY_INVITES');
      }

      const dedupedInvites = deduplicateInvites(body.invites);
      if (dedupedInvites.length === 0) {
        throw new HttpError(400, '请至少提供一个有效的受邀邮箱', 'EMPTY_INVITES');
      }

      const account = getAccountById(accountId, { includeMembers: true });
      if (!account) {
        throw new HttpError(404, '未找到指定主号', 'ACCOUNT_NOT_FOUND');
      }

      // Compute net new seat occupancy against active + pending members
      const occupiedEmails = new Set<string>();
      for (const m of account.members ?? []) {
        if (m.seatStatus === 'active' || m.seatStatus === 'pending') {
          occupiedEmails.add(m.memberEmail.trim().toLowerCase());
        }
      }

      const netNewCount = dedupedInvites.filter(
        (item) => !occupiedEmails.has(item.email.toLowerCase()),
      ).length;

      const currentActive = account.activeSeatCount;
      const currentPending = account.pendingSeatCount;
      const currentReserved = Math.max(0, account.reservedSeats ?? 0);
      const occupiedBefore = currentActive + currentPending + currentReserved;
      const realFreeSeats = Math.max(0, account.seatLimit - occupiedBefore);
      const projectedTotal = occupiedBefore + netNewCount;
      const exceedsLimit = netNewCount > 0 && projectedTotal > account.seatLimit;

      let overageWarning: string | undefined;
      if (exceedsLimit) {
        const overageBy = projectedTotal - account.seatLimit;
        const reservedSegment =
          currentReserved > 0
            ? `、含暂留不可用 ${currentReserved} 席，当前实际可用 ${realFreeSeats} 席`
            : `，当前实际可用 ${realFreeSeats} 席`;
        if (account.preventOverage && body.allowOverageOverride !== true) {
          throw new HttpError(
            409,
            `席位防超发保护已拦截：主号「${account.alias}」当前已占 ${currentActive} 席、待接受 ${currentPending} 席${reservedSegment}，席位上限 ${account.seatLimit} 席，本次拟新增邀请 ${netNewCount} 人（共 ${dedupedInvites.length} 个邮箱），合计将达 ${projectedTotal} 席（超出上限 ${overageBy} 席）。为避免产生额外席位扣费，已阻止发送；如确认承担超额费用，请勾选强制超额继续。`,
            'SEAT_LIMIT_EXCEEDED',
            {
              accountId: account.id,
              accountAlias: account.alias,
              seatLimit: account.seatLimit,
              activeSeatCount: currentActive,
              pendingSeatCount: currentPending,
              reservedSeats: currentReserved,
              realFreeSeats,
              requestedCount: dedupedInvites.length,
              netNewCount,
              projectedTotal,
              overageBy,
            },
          );
        }

        const reservedWarn = currentReserved > 0 ? `（含暂留不可用 ${currentReserved} 席）` : '';
        overageWarning = `主号「${account.alias}」席位上限 ${account.seatLimit} 席，本次操作后预计占用 ${projectedTotal} 席${reservedWarn}（超出 ${overageBy} 席），请注意可能产生的额外席位费用。`;
      }

      // Persist/merge customer ledger entries into seat_members as pending (sourceMode: 'manual')
      const upsertedMembers: SeatMemberDTO[] = [];
      for (const item of dedupedInvites) {
        const existing = getSeatMemberByAccountAndEmail(accountId, item.email);
        const upsertInput = buildLedgerUpsertInput(item, existing);
        upsertedMembers.push(upsertManualMember(accountId, upsertInput));
      }

      if (body.mode === 'manual') {
        const updatedAccount = getAccountById(accountId, { includeMembers: true }) ?? account;
        return {
          mode: 'manual',
          account: updatedAccount,
          members: upsertedMembers,
          ...(overageWarning ? { overageWarning } : {}),
        };
      }

      // mode === 'automation': ledger is already safely saved; now launch dedicated Chrome directly to official members page
      const automationInvites = dedupedInvites.map((item) => ({
        email: item.email,
        ...(item.nickname !== undefined ? { nickname: item.nickname } : {}),
        ...(item.contactInfo !== undefined ? { contactInfo: item.contactInfo } : {}),
        ...(item.memberExpireAt ? { memberExpireAt: item.memberExpireAt } : {}),
        ...(item.feeNote !== undefined ? { feeNote: item.feeNote } : {}),
      }));

      const task = automationService.enqueueInviteMembers(accountId, automationInvites);
      const updatedAccount = getAccountById(accountId, { includeMembers: true }) ?? account;

      enqueueExtensionCommand({
        accountId: updatedAccount.id,
        accountEmail: updatedAccount.email,
        accountAlias: updatedAccount.alias,
        provider: updatedAccount.provider,
        type: 'invite_members',
        targetEmails: dedupedInvites.map((item) => item.email),
        note: `平台发起邀请（共 ${dedupedInvites.length} 个邮箱），可在 Chrome 成员页一键填表`,
      });

      return {
        mode: 'automation',
        account: updatedAccount,
        members: upsertedMembers,
        task,
        ...(overageWarning ? { overageWarning } : {}),
      };
    },
  );
};
