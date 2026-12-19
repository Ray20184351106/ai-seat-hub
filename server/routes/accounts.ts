import type { FastifyPluginAsync } from 'fastify';
import type {
  AccountListQuery,
  CreateAccountInput,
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
      totpSecret: normalizedTotp,
    });

    return reply.code(201).send(created);
  });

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
