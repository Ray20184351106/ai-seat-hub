import type { FastifyPluginAsync } from 'fastify';
import type {
  AccountDTO,
  AccountListQuery,
  BatchImportAccountsRequest,
  BatchImportAccountsResponse,
  CreateAccountInput,
  PlanType,
  RevealPasswordResponse,
  TotpCodeDTO,
  UpdateAccountInput,
} from '../../shared/types.js';
import {
  createAccount,
  deleteAccount,
  getAccountById,
  getAccountSecretsById,
  getDashboardSummary,
  listAccountTotpSecrets,
  listAccounts,
  updateAccount,
} from '../db/database.js';
import { extractTotpSecret, generateAccountTotpDTO } from '../security/totp.js';
import {
  HttpError,
  parseOptionalAccountStatus,
  parseOptionalBooleanQuery,
  parseOptionalPlanType,
  parseOptionalProvider,
  parseOptionalSessionStatus,
  parsePlanType,
  parseProvider,
  requireNonEmptyString,
} from './httpError.js';

interface AccountQueryParams {
  provider?: string;
  planType?: string;
  isSeatHost?: string;
  status?: string;
  q?: string;
}

interface AccountIdParams {
  id: string;
}

const SEAT_HOST_PLANS = new Set<PlanType>([
  'chatgpt_team',
  'google_one_family',
  'google_workspace',
]);

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function normalizeTagList(tags?: string[]): string[] {
  if (!Array.isArray(tags) || tags.length === 0) {
    return [];
  }
  const seen = new Set<string>();
  const result: string[] = [];
  for (const tag of tags) {
    if (typeof tag !== 'string') {
      continue;
    }
    const trimmed = tag.trim();
    if (trimmed.length > 0 && !seen.has(trimmed)) {
      seen.add(trimmed);
      result.push(trimmed);
    }
  }
  return result;
}

export const accountRoutes: FastifyPluginAsync = async (app) => {
  // Dashboard aggregate metrics
  app.get('/api/dashboard/summary', async () => {
    return getDashboardSummary();
  });

  // List accounts with filters, each carrying members and live seat counts
  app.get<{ Querystring: AccountQueryParams }>('/api/accounts', async (request) => {
    const query: AccountListQuery = {
      provider: parseOptionalProvider(request.query.provider),
      planType: parseOptionalPlanType(request.query.planType),
      isSeatHost: parseOptionalBooleanQuery(request.query.isSeatHost),
      status: parseOptionalAccountStatus(request.query.status),
      q: typeof request.query.q === 'string' && request.query.q.trim() ? request.query.q.trim() : undefined,
    };

    return listAccounts(query, { includeMembers: true });
  });

  // Get single account with members
  app.get<{ Params: AccountIdParams }>('/api/accounts/:id', async (request) => {
    const account = getAccountById(request.params.id, { includeMembers: true });
    if (!account) {
      throw new HttpError(404, '未找到指定账号', 'ACCOUNT_NOT_FOUND');
    }
    return account;
  });

  // Create account (validates TOTP secret via extractTotpSecret; encrypts password & TOTP in DB)
  app.post<{ Body: CreateAccountInput }>('/api/accounts', async (request, reply) => {
    const body = request.body;
    if (!body || typeof body !== 'object') {
      throw new HttpError(400, '请求体不能为空', 'INVALID_BODY');
    }

    const provider = parseProvider(body.provider);
    const planType = parsePlanType(body.planType);
    const email = requireNonEmptyString(body.email, '账号邮箱');
    const status = parseOptionalAccountStatus(body.status);

    let seatLimit: number | undefined;
    if (body.seatLimit !== undefined && body.seatLimit !== null) {
      const parsedLimit = Number(body.seatLimit);
      if (!Number.isFinite(parsedLimit) || parsedLimit < 0) {
        throw new HttpError(400, '席位上限（seatLimit）必须为大于等于 0 的整数', 'INVALID_SEAT_LIMIT');
      }
      seatLimit = Math.floor(parsedLimit);
    }

    let reservedSeats: number | undefined;
    if (body.reservedSeats !== undefined && body.reservedSeats !== null) {
      const parsedReserved = Number(body.reservedSeats);
      if (!Number.isFinite(parsedReserved) || !Number.isInteger(parsedReserved) || parsedReserved < 0) {
        throw new HttpError(
          400,
          '暂留不可用席位（reservedSeats）必须为大于等于 0 的整数',
          'INVALID_RESERVED_SEATS',
        );
      }
      reservedSeats = parsedReserved;
    }

    let normalizedTotp: string | null | undefined = body.totpSecret;
    if (typeof body.totpSecret === 'string' && body.totpSecret.trim().length > 0) {
      try {
        normalizedTotp = extractTotpSecret(body.totpSecret);
      } catch (err) {
        throw new HttpError(
          400,
          err instanceof Error ? err.message : 'TOTP 密钥格式无效',
          'INVALID_TOTP_SECRET',
        );
      }
    }

    const created = createAccount({
      ...body,
      provider,
      planType,
      email,
      status,
      seatLimit,
      reservedSeats: reservedSeats ?? 0,
      totpSecret: normalizedTotp,
    });

    return reply.code(201).send(created);
  });

  // Batch import accounts from parsed text entries (per-item error isolation, AES-256-GCM encrypted)
  app.post<{ Body: BatchImportAccountsRequest }>(
    '/api/accounts/batch-import',
    async (request): Promise<BatchImportAccountsResponse> => {
      const body = request.body;
      if (!body || typeof body !== 'object') {
        throw new HttpError(400, '请求体不能为空', 'INVALID_BODY');
      }

      const provider = parseProvider(body.provider);
      const planType = parsePlanType(body.planType);

      let seatLimit: number | undefined;
      if (body.seatLimit !== undefined && body.seatLimit !== null) {
        const parsedLimit = Number(body.seatLimit);
        if (!Number.isFinite(parsedLimit) || parsedLimit < 0) {
          throw new HttpError(
            400,
            '席位上限（seatLimit）必须为大于等于 0 的整数',
            'INVALID_SEAT_LIMIT',
          );
        }
        seatLimit = Math.floor(parsedLimit);
      }

      const duplicateStrategy = body.duplicateStrategy ?? 'skip';
      if (duplicateStrategy !== 'skip' && duplicateStrategy !== 'update') {
        throw new HttpError(
          400,
          '无效的重复邮箱处理策略（duplicateStrategy），仅支持 skip 或 update',
          'INVALID_DUPLICATE_STRATEGY',
        );
      }

      if (!Array.isArray(body.items) || body.items.length === 0) {
        throw new HttpError(400, '批量导入列表（items）不能为空', 'EMPTY_IMPORT_ITEMS');
      }

      const batchTags = normalizeTagList(body.tags);
      const existingAccounts = listAccounts({ provider }, { includeMembers: false });
      const existingByEmail = new Map<string, AccountDTO>();
      for (const acc of existingAccounts) {
        existingByEmail.set(acc.email.trim().toLowerCase(), acc);
      }

      let createdCount = 0;
      let updatedCount = 0;
      let skippedCount = 0;
      let failedCount = 0;
      const errors: Array<{ index: number; email: string; reason: string }> = [];

      for (let index = 0; index < body.items.length; index += 1) {
        const item = body.items[index];
        const rawEmail =
          item && typeof item === 'object' && typeof item.email === 'string'
            ? item.email.trim()
            : '';

        try {
          if (!item || typeof item !== 'object') {
            throw new Error('条目数据格式无效');
          }

          if (!rawEmail || !EMAIL_PATTERN.test(rawEmail)) {
            throw new Error('邮箱格式无效');
          }

          let normalizedTotp: string | undefined;
          if (typeof item.totpSecret === 'string' && item.totpSecret.trim().length > 0) {
            normalizedTotp = extractTotpSecret(item.totpSecret);
          }

          const itemTags = normalizeTagList(item.tags);
          const mergedTags = normalizeTagList([...batchTags, ...itemTags]);
          const emailKey = rawEmail.toLowerCase();
          const existing = existingByEmail.get(emailKey);

          if (existing) {
            if (duplicateStrategy === 'skip') {
              skippedCount += 1;
              continue;
            }

            const updatePayload: UpdateAccountInput = {
              planType,
              ...(planType !== existing.planType
                ? { isSeatHost: SEAT_HOST_PLANS.has(planType) }
                : {}),
              ...(seatLimit !== undefined ? { seatLimit } : {}),
              ...(body.preventOverage !== undefined
                ? { preventOverage: body.preventOverage }
                : {}),
              ...(typeof body.expireAt === 'string' && body.expireAt.trim().length > 0
                ? { expireAt: body.expireAt.trim() }
                : {}),
              ...(typeof body.proxyUrl === 'string' && body.proxyUrl.trim().length > 0
                ? { proxyUrl: body.proxyUrl.trim() }
                : {}),
              ...(typeof item.password === 'string' && item.password.length > 0
                ? { password: item.password }
                : {}),
              ...(normalizedTotp !== undefined ? { totpSecret: normalizedTotp } : {}),
              ...(typeof item.recoveryEmail === 'string' && item.recoveryEmail.trim().length > 0
                ? { recoveryEmail: item.recoveryEmail.trim() }
                : {}),
              ...(typeof item.alias === 'string' && item.alias.trim().length > 0
                ? { alias: item.alias.trim() }
                : {}),
              ...(typeof item.notes === 'string' && item.notes.trim().length > 0
                ? { notes: item.notes.trim() }
                : {}),
              ...(mergedTags.length > 0
                ? { tags: normalizeTagList([...existing.tags, ...mergedTags]) }
                : {}),
            };

            const updated = updateAccount(existing.id, updatePayload);
            if (!updated) {
              throw new Error('更新已存在账号失败');
            }
            existingByEmail.set(emailKey, updated);
            updatedCount += 1;
          } else {
            const createPayload: CreateAccountInput = {
              provider,
              planType,
              email: rawEmail,
              alias:
                typeof item.alias === 'string' && item.alias.trim().length > 0
                  ? item.alias.trim()
                  : undefined,
              password:
                typeof item.password === 'string' && item.password.length > 0
                  ? item.password
                  : undefined,
              recoveryEmail:
                typeof item.recoveryEmail === 'string' && item.recoveryEmail.trim().length > 0
                  ? item.recoveryEmail.trim()
                  : undefined,
              totpSecret: normalizedTotp,
              expireAt: body.expireAt ?? undefined,
              seatLimit,
              preventOverage: body.preventOverage,
              proxyUrl: body.proxyUrl ?? undefined,
              tags: mergedTags,
              notes: typeof item.notes === 'string' ? item.notes.trim() : '',
            };

            const created = createAccount(createPayload);
            existingByEmail.set(emailKey, created);
            createdCount += 1;
          }
        } catch (err) {
          failedCount += 1;
          errors.push({
            index,
            email: rawEmail,
            reason: err instanceof Error ? err.message : '导入该条账号失败',
          });
        }
      }

      return {
        createdCount,
        updatedCount,
        skippedCount,
        failedCount,
        errors,
      };
    },
  );

  // Update account
  app.patch<{ Params: AccountIdParams; Body: UpdateAccountInput }>(
    '/api/accounts/:id',
    async (request) => {
      const body = request.body;
      if (!body || typeof body !== 'object') {
        throw new HttpError(400, '请求体不能为空', 'INVALID_BODY');
      }

      const provider = parseOptionalProvider(body.provider);
      const planType = parseOptionalPlanType(body.planType);
      const status = parseOptionalAccountStatus(body.status);
      const sessionStatus = parseOptionalSessionStatus(body.sessionStatus);

      if (body.email !== undefined) {
        requireNonEmptyString(body.email, '账号邮箱');
      }

      let seatLimit: number | undefined;
      if (body.seatLimit !== undefined && body.seatLimit !== null) {
        const parsedLimit = Number(body.seatLimit);
        if (!Number.isFinite(parsedLimit) || parsedLimit < 0) {
          throw new HttpError(
            400,
            '席位上限（seatLimit）必须为大于等于 0 的整数',
            'INVALID_SEAT_LIMIT',
          );
        }
        seatLimit = Math.floor(parsedLimit);
      }

      let reservedSeats: number | undefined;
      if (body.reservedSeats !== undefined && body.reservedSeats !== null) {
        const parsedReserved = Number(body.reservedSeats);
        if (!Number.isFinite(parsedReserved) || !Number.isInteger(parsedReserved) || parsedReserved < 0) {
          throw new HttpError(
            400,
            '暂留不可用席位（reservedSeats）必须为大于等于 0 的整数',
            'INVALID_RESERVED_SEATS',
          );
        }
        reservedSeats = parsedReserved;
      }

      let normalizedTotp: string | null | undefined = body.totpSecret;
      if (
        body.clearTotp !== true &&
        typeof body.totpSecret === 'string' &&
        body.totpSecret.trim().length > 0
      ) {
        try {
          normalizedTotp = extractTotpSecret(body.totpSecret);
        } catch (err) {
          throw new HttpError(
            400,
            err instanceof Error ? err.message : 'TOTP 密钥格式无效',
            'INVALID_TOTP_SECRET',
          );
        }
      }

      const updated = updateAccount(request.params.id, {
        ...body,
        ...(provider !== undefined ? { provider } : {}),
        ...(planType !== undefined ? { planType } : {}),
        ...(status !== undefined ? { status } : {}),
        ...(sessionStatus !== undefined ? { sessionStatus } : {}),
        ...(seatLimit !== undefined ? { seatLimit } : {}),
        reservedSeats,
        ...(body.totpSecret !== undefined ? { totpSecret: normalizedTotp } : {}),
      });

      if (!updated) {
        throw new HttpError(404, '未找到指定账号', 'ACCOUNT_NOT_FOUND');
      }
      return updated;
    },
  );

  // Delete account
  app.delete<{ Params: AccountIdParams }>('/api/accounts/:id', async (request) => {
    const deleted = deleteAccount(request.params.id);
    if (!deleted) {
      throw new HttpError(404, '未找到指定账号', 'ACCOUNT_NOT_FOUND');
    }
    return { deleted: true };
  });

  // On-demand decrypt account password
  app.post<{ Params: AccountIdParams }>(
    '/api/accounts/:id/reveal-password',
    async (request, reply): Promise<RevealPasswordResponse> => {
      const secrets = getAccountSecretsById(request.params.id);
      if (!secrets) {
        throw new HttpError(404, '未找到指定账号', 'ACCOUNT_NOT_FOUND');
      }
      reply.header('Cache-Control', 'no-store');
      return { password: secrets.password };
    },
  );

  // Real-time 6-digit TOTP for a single account
  app.get<{ Params: AccountIdParams }>('/api/accounts/:id/totp', async (request, reply) => {
    const secrets = getAccountSecretsById(request.params.id);
    if (!secrets) {
      throw new HttpError(404, '未找到指定账号', 'ACCOUNT_NOT_FOUND');
    }

    reply.header('Cache-Control', 'no-store');
    if (!secrets.totpSecret) {
      return reply.code(200).type('application/json; charset=utf-8').send('null');
    }

    return generateAccountTotpDTO(secrets.id, secrets.totpSecret);
  });

  // Batch real-time TOTP map for all accounts with 2FA configured
  app.get('/api/totp/batch', async (_request, reply): Promise<Record<string, TotpCodeDTO>> => {
    reply.header('Cache-Control', 'no-store');
    const records = listAccountTotpSecrets();
    const timestampMs = Date.now();
    const result: Record<string, TotpCodeDTO> = {};

    for (const record of records) {
      try {
        result[record.id] = generateAccountTotpDTO(record.id, record.totpSecret, { timestampMs });
      } catch (err) {
        app.log.warn(
          { accountId: record.id, err },
          '生成账号 TOTP 动态码失败，已跳过该账号',
        );
      }
    }

    return result;
  });
};
