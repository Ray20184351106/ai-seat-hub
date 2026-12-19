import type {
  AccountStatus,
  MemberExpiryFilter,
  PlanType,
  Provider,
  SeatRole,
  SeatSourceMode,
  SeatStatus,
  SessionStatus,
} from '../../shared/types.js';

export class HttpError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(statusCode: number, message: string, code: string, details?: unknown) {
    super(message);
    this.name = 'HttpError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

const VALID_PROVIDERS = new Set<Provider>(['chatgpt', 'gemini']);

const VALID_PLAN_TYPES = new Set<PlanType>([
  'chatgpt_team',
  'chatgpt_plus',
  'chatgpt_pro',
  'chatgpt_free',
  'google_one_family',
  'gemini_standalone',
  'google_workspace',
]);

const VALID_ACCOUNT_STATUSES = new Set<AccountStatus>([
  'active',
  'expiring',
  'expired',
  'restricted',
]);

const VALID_SESSION_STATUSES = new Set<SessionStatus>(['unknown', 'ready', 'needs_auth']);

const VALID_SEAT_ROLES = new Set<SeatRole>(['owner', 'admin', 'member']);

const VALID_SEAT_STATUSES = new Set<SeatStatus>(['active', 'pending', 'removed']);

const VALID_SOURCE_MODES = new Set<SeatSourceMode>(['synced', 'manual']);

const VALID_MEMBER_EXPIRY_FILTERS = new Set<MemberExpiryFilter>([
  'overdue',
  'expiring7d',
  'pending',
  'active',
  'all',
]);

export function parseProvider(value: unknown, fieldName = 'provider'): Provider {
  if (typeof value === 'string' && VALID_PROVIDERS.has(value as Provider)) {
    return value as Provider;
  }
  throw new HttpError(
    400,
    `无效的 ${fieldName} 参数，仅支持 chatgpt 或 gemini`,
    'INVALID_PROVIDER',
  );
}

export function parseOptionalProvider(value: unknown): Provider | undefined {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  return parseProvider(value);
}

export function parsePlanType(value: unknown): PlanType {
  if (typeof value === 'string' && VALID_PLAN_TYPES.has(value as PlanType)) {
    return value as PlanType;
  }
  throw new HttpError(400, '无效的套餐类型（planType）', 'INVALID_PLAN_TYPE');
}

export function parseOptionalPlanType(value: unknown): PlanType | undefined {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  return parsePlanType(value);
}

export function parseOptionalAccountStatus(value: unknown): AccountStatus | undefined {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  if (typeof value === 'string' && VALID_ACCOUNT_STATUSES.has(value as AccountStatus)) {
    return value as AccountStatus;
  }
  throw new HttpError(400, '无效的账号状态（status）', 'INVALID_ACCOUNT_STATUS');
}

export function parseOptionalSessionStatus(value: unknown): SessionStatus | undefined {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  if (typeof value === 'string' && VALID_SESSION_STATUSES.has(value as SessionStatus)) {
    return value as SessionStatus;
  }
  throw new HttpError(400, '无效的会话状态（sessionStatus）', 'INVALID_SESSION_STATUS');
}

export function parseOptionalSeatRole(value: unknown): SeatRole | undefined {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  if (typeof value === 'string' && VALID_SEAT_ROLES.has(value as SeatRole)) {
    return value as SeatRole;
  }
  throw new HttpError(400, '无效的成员角色（role）', 'INVALID_SEAT_ROLE');
}

export function parseOptionalSeatStatus(value: unknown): SeatStatus | undefined {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  if (typeof value === 'string' && VALID_SEAT_STATUSES.has(value as SeatStatus)) {
    return value as SeatStatus;
  }
  throw new HttpError(400, '无效的席位状态（seatStatus）', 'INVALID_SEAT_STATUS');
}

export function parseOptionalSourceMode(value: unknown): SeatSourceMode | undefined {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  if (typeof value === 'string' && VALID_SOURCE_MODES.has(value as SeatSourceMode)) {
    return value as SeatSourceMode;
  }
  throw new HttpError(400, '无效的数据来源（sourceMode）', 'INVALID_SOURCE_MODE');
}

export function parseOptionalMemberExpiryFilter(value: unknown): MemberExpiryFilter | undefined {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  if (typeof value === 'string' && VALID_MEMBER_EXPIRY_FILTERS.has(value as MemberExpiryFilter)) {
    return value as MemberExpiryFilter;
  }
  throw new HttpError(400, '无效的到期筛选条件（expiryFilter）', 'INVALID_EXPIRY_FILTER');
}

export function parseOptionalBooleanQuery(value: unknown): boolean | undefined {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  if (typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'string') {
    const lower = value.trim().toLowerCase();
    if (lower === 'true' || lower === '1') {
      return true;
    }
    if (lower === 'false' || lower === '0') {
      return false;
    }
  }
  throw new HttpError(400, '布尔查询参数格式无效，仅支持 true 或 false', 'INVALID_BOOLEAN');
}

export function requireNonEmptyString(value: unknown, label: string, code = 'VALIDATION_ERROR'): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new HttpError(400, `${label}不能为空`, code);
  }
  return value.trim();
}
