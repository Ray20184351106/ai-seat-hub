import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type {
  AccountDTO,
  AccountListQuery,
  AccountStatus,
  AutomationActionType,
  AutomationAuditLogDTO,
  AutomationTaskStatus,
  BackupAccountEntry,
  BackupPayloadDTO,
  BackupSeatMemberEntry,
  CreateAccountInput,
  CreateAutomationAuditLogInput,
  CreateSeatMemberInput,
  DashboardSummaryDTO,
  ImportBackupResult,
  MemberListQuery,
  MergeSyncedMembersResult,
  PlanType,
  Provider,
  SeatMemberDTO,
  SeatRole,
  SeatSourceMode,
  SeatStatus,
  SessionStatus,
  SmartInviteCandidateDTO,
  SyncedSeatMemberInput,
  UpdateAccountInput,
  UpdateSeatMemberInput,
} from '../../shared/types.js';
import { decryptNullable, encryptNullable, getDataDir } from '../security/crypto.js';
import { extractTotpSecret } from '../security/totp.js';

export interface AccountSecrets {
  id: string;
  provider: Provider;
  planType: PlanType;
  email: string;
  alias: string;
  password: string | null;
  recoveryEmail: string | null;
  totpSecret: string | null;
  proxyUrl: string | null;
  profileDir: string;
}

export interface AccountTotpSecretRecord {
  id: string;
  totpSecret: string;
}

export interface AppDatabaseOptions {
  dataDir?: string;
  dbPath?: string;
}

type RawRow = Record<string, unknown>;

const SEAT_HOST_PLANS = new Set<PlanType>([
  'chatgpt_team',
  'google_one_family',
  'google_workspace',
]);

const ROLE_PRIORITY: Record<SeatRole, number> = {
  owner: 3,
  admin: 2,
  member: 1,
};

function defaultIsSeatHost(planType: PlanType): boolean {
  return SEAT_HOST_PLANS.has(planType);
}

function defaultSeatLimit(planType: PlanType, isSeatHost: boolean): number {
  if (!isSeatHost) {
    return 0;
  }
  if (planType === 'google_one_family') {
    return 6;
  }
  if (planType === 'chatgpt_team' || planType === 'google_workspace') {
    return 5;
  }
  return 5;
}

function toLocalDateString(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function addDaysLocalDate(baseDateStr: string, days: number): string {
  const [y, m, d] = baseDateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + days);
  return toLocalDateString(dt);
}

function normalizeDateString(value: string | null | undefined): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return null;
  }
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(trimmed);
  return match ? match[1] : trimmed;
}

function extractComparableDate(value: string | null | undefined): string | null {
  if (!value) {
    return null;
  }
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(value.trim());
  return match ? match[1] : null;
}

function normalizeOptionalString(value: string | null | undefined): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function safeParseStringArray(raw: unknown): string[] {
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter((item): item is string => typeof item === 'string');
    }
  } catch {
    // Ignore malformed legacy JSON
  }
  return [];
}

function normalizeTags(tags: string[] | undefined): string[] {
  if (!tags || tags.length === 0) {
    return [];
  }
  const seen = new Set<string>();
  const result: string[] = [];
  for (const tag of tags) {
    const trimmed = tag.trim();
    if (trimmed.length > 0 && !seen.has(trimmed)) {
      seen.add(trimmed);
      result.push(trimmed);
    }
  }
  return result;
}

function mapSeatMemberRow(row: RawRow): SeatMemberDTO {
  const dto: SeatMemberDTO = {
    id: String(row.id),
    accountId: String(row.account_id),
    memberEmail: String(row.member_email),
    role: String(row.role) as SeatRole,
    seatStatus: String(row.seat_status) as SeatStatus,
    nickname: row.nickname === null || row.nickname === undefined ? '' : String(row.nickname),
    contactInfo:
      row.contact_info === null || row.contact_info === undefined ? '' : String(row.contact_info),
    memberExpireAt:
      row.member_expire_at === null || row.member_expire_at === undefined
        ? null
        : String(row.member_expire_at),
    feeNote: row.fee_note === null || row.fee_note === undefined ? '' : String(row.fee_note),
    invitedAt:
      row.invited_at === null || row.invited_at === undefined ? null : String(row.invited_at),
    joinedAt:
      row.joined_at === null || row.joined_at === undefined ? null : String(row.joined_at),
    sourceMode: String(row.source_mode) as SeatSourceMode,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };

  if (row.account_email !== undefined && row.account_email !== null) {
    dto.accountEmail = String(row.account_email);
  }
  if (row.account_alias !== undefined && row.account_alias !== null) {
    dto.accountAlias = String(row.account_alias);
  }
  if (row.account_provider !== undefined && row.account_provider !== null) {
    dto.provider = String(row.account_provider) as Provider;
  }
  if (row.account_plan_type !== undefined && row.account_plan_type !== null) {
    dto.planType = String(row.account_plan_type) as PlanType;
  }
  if ('account_expire_at' in row) {
    dto.accountExpireAt =
      row.account_expire_at === null || row.account_expire_at === undefined
        ? null
        : String(row.account_expire_at);
  }

  return dto;
}

function mapAccountRow(
  row: RawRow,
  activeSeatCount: number,
  pendingSeatCount: number,
  members?: SeatMemberDTO[],
): AccountDTO {
  const isSeatHost = Number(row.is_seat_host) === 1;
  const seatLimit = Math.max(0, Math.floor(Number(row.seat_limit ?? 0)));
  const reservedSeats = Math.max(0, Math.floor(Number(row.reserved_seats ?? 0)));
  const freeSeatCount = isSeatHost
    ? Math.max(0, seatLimit - activeSeatCount - pendingSeatCount - reservedSeats)
    : 0;

  const dto: AccountDTO = {
    id: String(row.id),
    provider: String(row.provider) as Provider,
    planType: String(row.plan_type) as PlanType,
    isSeatHost,
    email: String(row.email),
    alias: String(row.alias ?? ''),
    hasPassword: typeof row.password_enc === 'string' && row.password_enc.length > 0,
    recoveryEmail:
      row.recovery_email === null || row.recovery_email === undefined
        ? null
        : String(row.recovery_email),
    hasTotp: typeof row.totp_secret_enc === 'string' && row.totp_secret_enc.length > 0,
    status: String(row.status) as AccountStatus,
    expireAt:
      row.expire_at === null || row.expire_at === undefined ? null : String(row.expire_at),
    seatLimit,
    reservedSeats,
    preventOverage: Number(row.prevent_overage) !== 0,
    proxyUrl:
      row.proxy_url === null || row.proxy_url === undefined ? null : String(row.proxy_url),
    profileDir: String(row.profile_dir),
    sessionStatus: String(row.session_status) as SessionStatus,
    lastSyncedAt:
      row.last_synced_at === null || row.last_synced_at === undefined
        ? null
        : String(row.last_synced_at),
    tags: safeParseStringArray(row.tags_json),
    notes: row.notes === null || row.notes === undefined ? '' : String(row.notes),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    activeSeatCount,
    pendingSeatCount,
    freeSeatCount,
  };

  if (members !== undefined) {
    dto.members = members;
  }

  return dto;
}

function mapAutomationLogRow(row: RawRow): AutomationAuditLogDTO {
  return {
    id: String(row.id),
    taskId: row.task_id === null || row.task_id === undefined ? null : String(row.task_id),
    accountId:
      row.account_id === null || row.account_id === undefined ? null : String(row.account_id),
    accountAlias:
      row.account_alias === null || row.account_alias === undefined
        ? null
        : String(row.account_alias),
    accountEmail:
      row.account_email === null || row.account_email === undefined
        ? null
        : String(row.account_email),
    provider:
      row.provider === null || row.provider === undefined
        ? null
        : (String(row.provider) as Provider),
    action: String(row.action) as AutomationActionType,
    status: String(row.status) as AutomationTaskStatus,
    summary: String(row.summary),
    targetEmails: safeParseStringArray(row.target_emails_json),
    details: row.details === null || row.details === undefined ? null : String(row.details),
    createdAt: String(row.created_at),
  };
}

export class AppDatabase {
  public readonly dataDir: string;
  public readonly profilesDir: string;
  public readonly dbPath: string;
  private readonly db: DatabaseSync;

  constructor(options: AppDatabaseOptions = {}) {
    this.dataDir = getDataDir(options.dataDir);
    this.profilesDir = path.join(this.dataDir, 'profiles');
    this.dbPath = options.dbPath
      ? path.resolve(options.dbPath)
      : path.join(this.dataDir, 'ai-seat-hub.db');

    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.mkdirSync(this.profilesDir, { recursive: true });
    fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });

    this.db = new DatabaseSync(this.dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec('PRAGMA busy_timeout = 5000;');

    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS accounts (
        id TEXT PRIMARY KEY,
        provider TEXT NOT NULL CHECK(provider IN ('chatgpt', 'gemini')),
        plan_type TEXT NOT NULL,
        is_seat_host INTEGER NOT NULL DEFAULT 0,
        email TEXT NOT NULL,
        alias TEXT NOT NULL DEFAULT '',
        password_enc TEXT,
        recovery_email TEXT,
        totp_secret_enc TEXT,
        status TEXT NOT NULL DEFAULT 'active',
        expire_at TEXT,
        seat_limit INTEGER NOT NULL DEFAULT 0,
        reserved_seats INTEGER NOT NULL DEFAULT 0,
        prevent_overage INTEGER NOT NULL DEFAULT 1,
        proxy_url TEXT,
        profile_dir TEXT NOT NULL,
        session_status TEXT NOT NULL DEFAULT 'unknown',
        last_synced_at TEXT,
        tags_json TEXT NOT NULL DEFAULT '[]',
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_accounts_provider ON accounts(provider);
      CREATE INDEX IF NOT EXISTS idx_accounts_host ON accounts(is_seat_host);
      CREATE INDEX IF NOT EXISTS idx_accounts_email ON accounts(email COLLATE NOCASE);

      CREATE TABLE IF NOT EXISTS seat_members (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        member_email TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'member',
        seat_status TEXT NOT NULL DEFAULT 'pending',
        nickname TEXT NOT NULL DEFAULT '',
        contact_info TEXT NOT NULL DEFAULT '',
        member_expire_at TEXT,
        fee_note TEXT NOT NULL DEFAULT '',
        invited_at TEXT,
        joined_at TEXT,
        source_mode TEXT NOT NULL DEFAULT 'manual',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(account_id, member_email COLLATE NOCASE),
        FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_seat_members_account ON seat_members(account_id);
      CREATE INDEX IF NOT EXISTS idx_seat_members_status ON seat_members(seat_status);
      CREATE INDEX IF NOT EXISTS idx_seat_members_expire ON seat_members(member_expire_at);

      CREATE TABLE IF NOT EXISTS automation_logs (
        id TEXT PRIMARY KEY,
        task_id TEXT,
        account_id TEXT,
        account_alias TEXT,
        account_email TEXT,
        provider TEXT,
        action TEXT NOT NULL,
        status TEXT NOT NULL,
        summary TEXT NOT NULL,
        target_emails_json TEXT NOT NULL DEFAULT '[]',
        details TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE SET NULL
      );

      CREATE INDEX IF NOT EXISTS idx_automation_logs_created ON automation_logs(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_automation_logs_account ON automation_logs(account_id);
    `);

    this.ensureMigrations();
  }

  private ensureMigrations(): void {
    const columns = this.db.prepare('PRAGMA table_info(accounts)').all() as RawRow[];
    const hasReservedSeats = columns.some((col) => String(col.name) === 'reserved_seats');
    if (!hasReservedSeats) {
      this.db.exec('ALTER TABLE accounts ADD COLUMN reserved_seats INTEGER NOT NULL DEFAULT 0;');
    }
  }

  public close(): void {
    this.db.close();
  }

  private runInTransaction<T>(fn: () => T): T {
    this.db.exec('BEGIN');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // Ignore rollback failure if connection already rolled back
      }
      throw err;
    }
  }

  private getSeatCountMap(): Map<string, { active: number; pending: number }> {
    const rows = this.db
      .prepare(
        `
        SELECT
          account_id,
          SUM(CASE WHEN seat_status = 'active' THEN 1 ELSE 0 END) AS active_count,
          SUM(CASE WHEN seat_status = 'pending' THEN 1 ELSE 0 END) AS pending_count
        FROM seat_members
        GROUP BY account_id
      `,
      )
      .all() as RawRow[];

    const counts = new Map<string, { active: number; pending: number }>();
    for (const row of rows) {
      counts.set(String(row.account_id), {
        active: Number(row.active_count ?? 0),
        pending: Number(row.pending_count ?? 0),
      });
    }
    return counts;
  }

  private buildProfileDir(provider: Provider, id: string): string {
    return path.join(this.profilesDir, `${provider}-${id}`);
  }

  // ==================== Accounts CRUD ====================

  public listAccounts(
    query: AccountListQuery = {},
    options: { includeMembers?: boolean } = {},
  ): AccountDTO[] {
    const where: string[] = [];
    const params: SQLInputValue[] = [];

    if (query.provider) {
      where.push('a.provider = ?');
      params.push(query.provider);
    }
    if (query.planType) {
      where.push('a.plan_type = ?');
      params.push(query.planType);
    }
    if (query.isSeatHost !== undefined) {
      where.push('a.is_seat_host = ?');
      params.push(query.isSeatHost ? 1 : 0);
    }
    if (query.status) {
      where.push('a.status = ?');
      params.push(query.status);
    }
    if (query.q && query.q.trim().length > 0) {
      const pattern = `%${query.q.trim()}%`;
      where.push(`(
        a.email LIKE ? COLLATE NOCASE
        OR a.alias LIKE ? COLLATE NOCASE
        OR COALESCE(a.recovery_email, '') LIKE ? COLLATE NOCASE
        OR a.notes LIKE ? COLLATE NOCASE
        OR a.tags_json LIKE ? COLLATE NOCASE
        OR EXISTS (
          SELECT 1 FROM seat_members m
          WHERE m.account_id = a.id
            AND (
              m.member_email LIKE ? COLLATE NOCASE
              OR m.nickname LIKE ? COLLATE NOCASE
              OR m.contact_info LIKE ? COLLATE NOCASE
            )
        )
      )`);
      params.push(pattern, pattern, pattern, pattern, pattern, pattern, pattern, pattern);
    }

    const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const rows = this.db
      .prepare(
        `
        SELECT a.*
        FROM accounts a
        ${whereClause}
        ORDER BY a.is_seat_host DESC, a.created_at DESC
      `,
      )
      .all(...params) as RawRow[];

    const seatCounts = this.getSeatCountMap();
    const membersByAccount = options.includeMembers ? this.groupAllMembersByAccount() : null;

    return rows.map((row) => {
      const id = String(row.id);
      const count = seatCounts.get(id) ?? { active: 0, pending: 0 };
      const members = membersByAccount ? (membersByAccount.get(id) ?? []) : undefined;
      return mapAccountRow(row, count.active, count.pending, members);
    });
  }

  private groupAllMembersByAccount(): Map<string, SeatMemberDTO[]> {
    const rows = this.db
      .prepare(
        `
        SELECT *
        FROM seat_members
        ORDER BY
          CASE role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END ASC,
          CASE seat_status WHEN 'active' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END ASC,
          member_email COLLATE NOCASE ASC
      `,
      )
      .all() as RawRow[];

    const grouped = new Map<string, SeatMemberDTO[]>();
    for (const row of rows) {
      const member = mapSeatMemberRow(row);
      const list = grouped.get(member.accountId);
      if (list) {
        list.push(member);
      } else {
        grouped.set(member.accountId, [member]);
      }
    }
    return grouped;
  }

  public getAccountById(
    id: string,
    options: { includeMembers?: boolean } = { includeMembers: true },
  ): AccountDTO | null {
    const row = this.db.prepare('SELECT * FROM accounts WHERE id = ?').get(id) as
      | RawRow
      | undefined;
    if (!row) {
      return null;
    }

    const members = this.listMembersByAccount(id);
    let activeSeatCount = 0;
    let pendingSeatCount = 0;
    for (const m of members) {
      if (m.seatStatus === 'active') {
        activeSeatCount += 1;
      } else if (m.seatStatus === 'pending') {
        pendingSeatCount += 1;
      }
    }

    return mapAccountRow(
      row,
      activeSeatCount,
      pendingSeatCount,
      options.includeMembers === false ? undefined : members,
    );
  }

  public getAccountSecretsById(id: string): AccountSecrets | null {
    const row = this.db
      .prepare(
        `
        SELECT id, provider, plan_type, email, alias, password_enc, recovery_email,
               totp_secret_enc, proxy_url, profile_dir
        FROM accounts
        WHERE id = ?
      `,
      )
      .get(id) as RawRow | undefined;

    if (!row) {
      return null;
    }

    return {
      id: String(row.id),
      provider: String(row.provider) as Provider,
      planType: String(row.plan_type) as PlanType,
      email: String(row.email),
      alias: String(row.alias ?? ''),
      password: decryptNullable(
        row.password_enc === null ? null : String(row.password_enc),
        this.dataDir,
      ),
      recoveryEmail:
        row.recovery_email === null || row.recovery_email === undefined
          ? null
          : String(row.recovery_email),
      totpSecret: decryptNullable(
        row.totp_secret_enc === null ? null : String(row.totp_secret_enc),
        this.dataDir,
      ),
      proxyUrl:
        row.proxy_url === null || row.proxy_url === undefined ? null : String(row.proxy_url),
      profileDir: String(row.profile_dir),
    };
  }

  public listAccountTotpSecrets(): AccountTotpSecretRecord[] {
    const rows = this.db
      .prepare(
        `
        SELECT id, totp_secret_enc
        FROM accounts
        WHERE totp_secret_enc IS NOT NULL AND totp_secret_enc != ''
      `,
      )
      .all() as RawRow[];

    const result: AccountTotpSecretRecord[] = [];
    for (const row of rows) {
      const decrypted = decryptNullable(String(row.totp_secret_enc), this.dataDir);
      if (decrypted) {
        result.push({
          id: String(row.id),
          totpSecret: decrypted,
        });
      }
    }
    return result;
  }

  public createAccount(input: CreateAccountInput): AccountDTO {
    const email = input.email.trim();
    if (!email) {
      throw new Error('账号邮箱不能为空');
    }

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const isSeatHost =
      input.isSeatHost !== undefined ? input.isSeatHost : defaultIsSeatHost(input.planType);
    const seatLimit =
      input.seatLimit !== undefined
        ? Math.max(0, Math.floor(input.seatLimit))
        : defaultSeatLimit(input.planType, isSeatHost);
    const reservedSeats =
      input.reservedSeats !== undefined ? Math.max(0, Math.floor(input.reservedSeats)) : 0;
    const alias = input.alias && input.alias.trim().length > 0 ? input.alias.trim() : email;
    const status: AccountStatus = input.status ?? 'active';
    const preventOverage = input.preventOverage !== undefined ? input.preventOverage : true;
    const profileDir = this.buildProfileDir(input.provider, id);

    const passwordEnc = encryptNullable(input.password, this.dataDir);
    let totpSecretEnc: string | null = null;
    if (input.totpSecret && input.totpSecret.trim().length > 0) {
      const normalizedSecret = extractTotpSecret(input.totpSecret);
      totpSecretEnc = encryptNullable(normalizedSecret, this.dataDir);
    }

    const tagsJson = JSON.stringify(normalizeTags(input.tags));

    this.db
      .prepare(
        `
        INSERT INTO accounts (
          id, provider, plan_type, is_seat_host, email, alias,
          password_enc, recovery_email, totp_secret_enc, status, expire_at,
          seat_limit, reserved_seats, prevent_overage, proxy_url, profile_dir,
          session_status, last_synced_at, tags_json, notes, created_at, updated_at
        ) VALUES (
          ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?,
          'unknown', NULL, ?, ?, ?, ?
        )
      `,
      )
      .run(
        id,
        input.provider,
        input.planType,
        isSeatHost ? 1 : 0,
        email,
        alias,
        passwordEnc,
        normalizeOptionalString(input.recoveryEmail),
        totpSecretEnc,
        status,
        normalizeDateString(input.expireAt),
        seatLimit,
        reservedSeats,
        preventOverage ? 1 : 0,
        normalizeOptionalString(input.proxyUrl),
        profileDir,
        tagsJson,
        input.notes ?? '',
        now,
        now,
      );

    const created = this.getAccountById(id);
    if (!created) {
      throw new Error('创建账号后读取失败');
    }
    return created;
  }

  public updateAccount(id: string, input: UpdateAccountInput): AccountDTO | null {
    const existing = this.db.prepare('SELECT * FROM accounts WHERE id = ?').get(id) as
      | RawRow
      | undefined;
    if (!existing) {
      return null;
    }

    const now = new Date().toISOString();
    const provider = input.provider ?? (String(existing.provider) as Provider);
    const planType = input.planType ?? (String(existing.plan_type) as PlanType);
    const isSeatHost =
      input.isSeatHost !== undefined ? input.isSeatHost : Number(existing.is_seat_host) === 1;
    const email = input.email !== undefined ? input.email.trim() : String(existing.email);
    if (!email) {
      throw new Error('账号邮箱不能为空');
    }
    const alias =
      input.alias !== undefined
        ? input.alias.trim() || email
        : String(existing.alias ?? email);

    let passwordEnc: string | null =
      existing.password_enc === null || existing.password_enc === undefined
        ? null
        : String(existing.password_enc);
    if (input.clearPassword === true || input.password === null) {
      passwordEnc = null;
    } else if (typeof input.password === 'string' && input.password.length > 0) {
      passwordEnc = encryptNullable(input.password, this.dataDir);
    }

    let totpSecretEnc: string | null =
      existing.totp_secret_enc === null || existing.totp_secret_enc === undefined
        ? null
        : String(existing.totp_secret_enc);
    if (input.clearTotp === true || input.totpSecret === null) {
      totpSecretEnc = null;
    } else if (typeof input.totpSecret === 'string' && input.totpSecret.trim().length > 0) {
      const normalizedSecret = extractTotpSecret(input.totpSecret);
      totpSecretEnc = encryptNullable(normalizedSecret, this.dataDir);
    }

    const recoveryEmail =
      input.recoveryEmail !== undefined
        ? normalizeOptionalString(input.recoveryEmail)
        : existing.recovery_email === null || existing.recovery_email === undefined
          ? null
          : String(existing.recovery_email);

    const status = input.status ?? (String(existing.status) as AccountStatus);
    const expireAt =
      input.expireAt !== undefined
        ? normalizeDateString(input.expireAt)
        : existing.expire_at === null || existing.expire_at === undefined
          ? null
          : String(existing.expire_at);

    const seatLimit =
      input.seatLimit !== undefined
        ? Math.max(0, Math.floor(input.seatLimit))
        : Math.max(0, Math.floor(Number(existing.seat_limit ?? 0)));

    const reservedSeats =
      input.reservedSeats !== undefined
        ? Math.max(0, Math.floor(input.reservedSeats))
        : Math.max(0, Math.floor(Number(existing.reserved_seats ?? 0)));

    const preventOverage =
      input.preventOverage !== undefined
        ? input.preventOverage
        : Number(existing.prevent_overage) !== 0;

    const proxyUrl =
      input.proxyUrl !== undefined
        ? normalizeOptionalString(input.proxyUrl)
        : existing.proxy_url === null || existing.proxy_url === undefined
          ? null
          : String(existing.proxy_url);

    const sessionStatus =
      input.sessionStatus ?? (String(existing.session_status) as SessionStatus);

    const lastSyncedAt =
      input.lastSyncedAt !== undefined
        ? input.lastSyncedAt
        : existing.last_synced_at === null || existing.last_synced_at === undefined
          ? null
          : String(existing.last_synced_at);

    const tagsJson =
      input.tags !== undefined
        ? JSON.stringify(normalizeTags(input.tags))
        : String(existing.tags_json ?? '[]');

    const notes = input.notes !== undefined ? input.notes : String(existing.notes ?? '');

    this.db
      .prepare(
        `
        UPDATE accounts
        SET provider = ?,
            plan_type = ?,
            is_seat_host = ?,
            email = ?,
            alias = ?,
            password_enc = ?,
            recovery_email = ?,
            totp_secret_enc = ?,
            status = ?,
            expire_at = ?,
            seat_limit = ?,
            reserved_seats = ?,
            prevent_overage = ?,
            proxy_url = ?,
            session_status = ?,
            last_synced_at = ?,
            tags_json = ?,
            notes = ?,
            updated_at = ?
        WHERE id = ?
      `,
      )
      .run(
        provider,
        planType,
        isSeatHost ? 1 : 0,
        email,
        alias,
        passwordEnc,
        recoveryEmail,
        totpSecretEnc,
        status,
        expireAt,
        seatLimit,
        reservedSeats,
        preventOverage ? 1 : 0,
        proxyUrl,
        sessionStatus,
        lastSyncedAt,
        tagsJson,
        notes,
        now,
        id,
      );

    return this.getAccountById(id);
  }

  public deleteAccount(id: string): boolean {
    const result = this.db.prepare('DELETE FROM accounts WHERE id = ?').run(id);
    return Number(result.changes) > 0;
  }

  public updateAccountSession(
    id: string,
    sessionStatus: SessionStatus,
    lastSyncedAt?: string | null,
  ): AccountDTO | null {
    const existing = this.db.prepare('SELECT id, last_synced_at FROM accounts WHERE id = ?').get(id) as
      | RawRow
      | undefined;
    if (!existing) {
      return null;
    }

    const now = new Date().toISOString();
    const nextSyncedAt =
      lastSyncedAt !== undefined
        ? lastSyncedAt
        : existing.last_synced_at === null || existing.last_synced_at === undefined
          ? null
          : String(existing.last_synced_at);

    this.db
      .prepare(
        `
        UPDATE accounts
        SET session_status = ?,
            last_synced_at = ?,
            updated_at = ?
        WHERE id = ?
      `,
      )
      .run(sessionStatus, nextSyncedAt, now, id);

    return this.getAccountById(id);
  }

  // ==================== Seat Members CRUD & Sync Merge ====================

  public listMembersByAccount(accountId: string): SeatMemberDTO[] {
    const rows = this.db
      .prepare(
        `
        SELECT m.*,
               a.email AS account_email,
               a.alias AS account_alias,
               a.provider AS account_provider,
               a.plan_type AS account_plan_type,
               a.expire_at AS account_expire_at
        FROM seat_members m
        JOIN accounts a ON a.id = m.account_id
        WHERE m.account_id = ?
        ORDER BY
          CASE m.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END ASC,
          CASE m.seat_status WHEN 'active' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END ASC,
          m.member_email COLLATE NOCASE ASC
      `,
      )
      .all(accountId) as RawRow[];

    return rows.map(mapSeatMemberRow);
  }

  public listAllMembers(query: MemberListQuery = {}): SeatMemberDTO[] {
    const where: string[] = [];
    const params: SQLInputValue[] = [];
    const today = toLocalDateString();
    const in7Days = addDaysLocalDate(today, 7);

    if (query.accountId) {
      where.push('m.account_id = ?');
      params.push(query.accountId);
    }
    if (query.provider) {
      where.push('a.provider = ?');
      params.push(query.provider);
    }
    if (query.status) {
      where.push('m.seat_status = ?');
      params.push(query.status);
    }

    if (query.expiryFilter && query.expiryFilter !== 'all') {
      if (query.expiryFilter === 'overdue') {
        where.push(
          "m.seat_status IN ('active', 'pending') AND m.member_expire_at IS NOT NULL AND substr(m.member_expire_at, 1, 10) < ?",
        );
        params.push(today);
      } else if (query.expiryFilter === 'expiring7d') {
        where.push(
          "m.seat_status IN ('active', 'pending') AND m.member_expire_at IS NOT NULL AND substr(m.member_expire_at, 1, 10) >= ? AND substr(m.member_expire_at, 1, 10) <= ?",
        );
        params.push(today, in7Days);
      } else if (query.expiryFilter === 'pending') {
        where.push("m.seat_status = 'pending'");
      } else if (query.expiryFilter === 'active') {
        where.push("m.seat_status = 'active'");
      }
    }

    if (query.q && query.q.trim().length > 0) {
      const pattern = `%${query.q.trim()}%`;
      where.push(`(
        m.member_email LIKE ? COLLATE NOCASE
        OR m.nickname LIKE ? COLLATE NOCASE
        OR m.contact_info LIKE ? COLLATE NOCASE
        OR m.fee_note LIKE ? COLLATE NOCASE
        OR a.email LIKE ? COLLATE NOCASE
        OR a.alias LIKE ? COLLATE NOCASE
      )`);
      params.push(pattern, pattern, pattern, pattern, pattern, pattern);
    }

    const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const rows = this.db
      .prepare(
        `
        SELECT m.*,
               a.email AS account_email,
               a.alias AS account_alias,
               a.provider AS account_provider,
               a.plan_type AS account_plan_type,
               a.expire_at AS account_expire_at
        FROM seat_members m
        JOIN accounts a ON a.id = m.account_id
        ${whereClause}
        ORDER BY
          CASE WHEN m.seat_status = 'removed' THEN 1 ELSE 0 END ASC,
          CASE WHEN m.member_expire_at IS NULL OR m.member_expire_at = '' THEN 1 ELSE 0 END ASC,
          substr(COALESCE(m.member_expire_at, '9999-12-31'), 1, 10) ASC,
          m.updated_at DESC
      `,
      )
      .all(...params) as RawRow[];

    return rows.map(mapSeatMemberRow);
  }

  public getSeatMemberById(memberId: string): SeatMemberDTO | null {
    const row = this.db
      .prepare(
        `
        SELECT m.*,
               a.email AS account_email,
               a.alias AS account_alias,
               a.provider AS account_provider,
               a.plan_type AS account_plan_type,
               a.expire_at AS account_expire_at
        FROM seat_members m
        JOIN accounts a ON a.id = m.account_id
        WHERE m.id = ?
      `,
      )
      .get(memberId) as RawRow | undefined;

    return row ? mapSeatMemberRow(row) : null;
  }

  public getSeatMemberByAccountAndEmail(accountId: string, email: string): SeatMemberDTO | null {
    const normalizedEmail = email.trim();
    if (!normalizedEmail) {
      return null;
    }
    const row = this.db
      .prepare(
        `
        SELECT m.*,
               a.email AS account_email,
               a.alias AS account_alias,
               a.provider AS account_provider,
               a.plan_type AS account_plan_type,
               a.expire_at AS account_expire_at
        FROM seat_members m
        JOIN accounts a ON a.id = m.account_id
        WHERE m.account_id = ? AND m.member_email = ? COLLATE NOCASE
      `,
      )
      .get(accountId, normalizedEmail) as RawRow | undefined;

    return row ? mapSeatMemberRow(row) : null;
  }

  public upsertManualMember(accountId: string, input: CreateSeatMemberInput): SeatMemberDTO {
    const accountExists = this.db.prepare('SELECT id FROM accounts WHERE id = ?').get(accountId);
    if (!accountExists) {
      throw new Error(`主号不存在: ${accountId}`);
    }

    const memberEmail = input.memberEmail.trim();
    if (!memberEmail) {
      throw new Error('成员邮箱不能为空');
    }

    const now = new Date().toISOString();
    const existing = this.db
      .prepare(
        `
        SELECT * FROM seat_members
        WHERE account_id = ? AND member_email = ? COLLATE NOCASE
      `,
      )
      .get(accountId, memberEmail) as RawRow | undefined;

    if (existing) {
      const id = String(existing.id);
      const role = input.role ?? (String(existing.role) as SeatRole);
      const seatStatus = input.seatStatus ?? (String(existing.seat_status) as SeatStatus);
      const nickname =
        input.nickname !== undefined ? input.nickname : String(existing.nickname ?? '');
      const contactInfo =
        input.contactInfo !== undefined ? input.contactInfo : String(existing.contact_info ?? '');
      const memberExpireAt =
        input.memberExpireAt !== undefined
          ? normalizeDateString(input.memberExpireAt)
          : existing.member_expire_at === null || existing.member_expire_at === undefined
            ? null
            : String(existing.member_expire_at);
      const feeNote = input.feeNote !== undefined ? input.feeNote : String(existing.fee_note ?? '');
      const sourceMode = input.sourceMode ?? 'manual';

      const existingInvitedAt =
        existing.invited_at === null || existing.invited_at === undefined
          ? null
          : String(existing.invited_at);
      const existingJoinedAt =
        existing.joined_at === null || existing.joined_at === undefined
          ? null
          : String(existing.joined_at);

      const invitedAt =
        input.invitedAt !== undefined
          ? input.invitedAt
          : seatStatus === 'pending' && !existingInvitedAt
            ? now
            : existingInvitedAt;
      const joinedAt =
        input.joinedAt !== undefined
          ? input.joinedAt
          : seatStatus === 'active' && !existingJoinedAt
            ? now
            : existingJoinedAt;

      this.db
        .prepare(
          `
          UPDATE seat_members
          SET role = ?,
              seat_status = ?,
              nickname = ?,
              contact_info = ?,
              member_expire_at = ?,
              fee_note = ?,
              invited_at = ?,
              joined_at = ?,
              source_mode = ?,
              updated_at = ?
          WHERE id = ?
        `,
        )
        .run(
          role,
          seatStatus,
          nickname,
          contactInfo,
          memberExpireAt,
          feeNote,
          invitedAt,
          joinedAt,
          sourceMode,
          now,
          id,
        );

      const updated = this.getSeatMemberById(id);
      if (!updated) {
        throw new Error('更新成员后读取失败');
      }
      return updated;
    }

    const id = crypto.randomUUID();
    const role: SeatRole = input.role ?? 'member';
    const seatStatus: SeatStatus = input.seatStatus ?? 'pending';
    const sourceMode: SeatSourceMode = input.sourceMode ?? 'manual';
    const invitedAt =
      input.invitedAt !== undefined ? input.invitedAt : seatStatus === 'pending' ? now : null;
    const joinedAt =
      input.joinedAt !== undefined ? input.joinedAt : seatStatus === 'active' ? now : null;

    this.db
      .prepare(
        `
        INSERT INTO seat_members (
          id, account_id, member_email, role, seat_status,
          nickname, contact_info, member_expire_at, fee_note,
          invited_at, joined_at, source_mode, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      )
      .run(
        id,
        accountId,
        memberEmail,
        role,
        seatStatus,
        input.nickname ?? '',
        input.contactInfo ?? '',
        normalizeDateString(input.memberExpireAt),
        input.feeNote ?? '',
        invitedAt,
        joinedAt,
        sourceMode,
        now,
        now,
      );

    const inserted = this.getSeatMemberById(id);
    if (!inserted) {
      throw new Error('新增成员后读取失败');
    }
    return inserted;
  }

  public updateSeatMember(memberId: string, input: UpdateSeatMemberInput): SeatMemberDTO | null {
    const existing = this.db.prepare('SELECT * FROM seat_members WHERE id = ?').get(memberId) as
      | RawRow
      | undefined;
    if (!existing) {
      return null;
    }

    const now = new Date().toISOString();
    const role = input.role ?? (String(existing.role) as SeatRole);
    const seatStatus = input.seatStatus ?? (String(existing.seat_status) as SeatStatus);
    const nickname =
      input.nickname !== undefined ? input.nickname : String(existing.nickname ?? '');
    const contactInfo =
      input.contactInfo !== undefined ? input.contactInfo : String(existing.contact_info ?? '');
    const memberExpireAt =
      input.memberExpireAt !== undefined
        ? normalizeDateString(input.memberExpireAt)
        : existing.member_expire_at === null || existing.member_expire_at === undefined
          ? null
          : String(existing.member_expire_at);
    const feeNote = input.feeNote !== undefined ? input.feeNote : String(existing.fee_note ?? '');
    const sourceMode = input.sourceMode ?? (String(existing.source_mode) as SeatSourceMode);

    const existingInvitedAt =
      existing.invited_at === null || existing.invited_at === undefined
        ? null
        : String(existing.invited_at);
    const existingJoinedAt =
      existing.joined_at === null || existing.joined_at === undefined
        ? null
        : String(existing.joined_at);

    const invitedAt =
      input.invitedAt !== undefined
        ? input.invitedAt
        : seatStatus === 'pending' && !existingInvitedAt
          ? now
          : existingInvitedAt;
    const joinedAt =
      input.joinedAt !== undefined
        ? input.joinedAt
        : seatStatus === 'active' && !existingJoinedAt
          ? now
          : existingJoinedAt;

    this.db
      .prepare(
        `
        UPDATE seat_members
        SET role = ?,
            seat_status = ?,
            nickname = ?,
            contact_info = ?,
            member_expire_at = ?,
            fee_note = ?,
            invited_at = ?,
            joined_at = ?,
            source_mode = ?,
            updated_at = ?
        WHERE id = ?
      `,
      )
      .run(
        role,
        seatStatus,
        nickname,
        contactInfo,
        memberExpireAt,
        feeNote,
        invitedAt,
        joinedAt,
        sourceMode,
        now,
        memberId,
      );

    return this.getSeatMemberById(memberId);
  }

  public deleteSeatMember(memberId: string): boolean {
    const result = this.db.prepare('DELETE FROM seat_members WHERE id = ?').run(memberId);
    return Number(result.changes) > 0;
  }

  /**
   * Non-destructively merges official browser-synced member states into `seat_members`.
   * Matches `member_email` case-insensitively, updates official seat status/role/timestamps,
   * marks previously active/pending rows absent from `synced` as `removed`, and STRICTLY
   * PRESERVES local user-edited `nickname`, `contact_info`, `member_expire_at`, and `fee_note`.
   */
  public mergeSyncedMembers(
    accountId: string,
    synced: SyncedSeatMemberInput[],
  ): MergeSyncedMembersResult {
    const accountExists = this.db.prepare('SELECT id FROM accounts WHERE id = ?').get(accountId);
    if (!accountExists) {
      throw new Error(`主号不存在: ${accountId}`);
    }

    // Deduplicate incoming scraped entries case-insensitively
    const deduped = new Map<string, SyncedSeatMemberInput>();
    for (const item of synced) {
      const trimmedEmail = item.email.trim();
      if (!trimmedEmail) {
        continue;
      }
      const key = trimmedEmail.toLowerCase();
      const prev = deduped.get(key);
      if (!prev) {
        deduped.set(key, { ...item, email: trimmedEmail });
      } else {
        const seatStatus: 'active' | 'pending' =
          prev.seatStatus === 'active' || item.seatStatus === 'active' ? 'active' : 'pending';
        const role: SeatRole =
          ROLE_PRIORITY[item.role] > ROLE_PRIORITY[prev.role] ? item.role : prev.role;
        deduped.set(key, {
          email: prev.email,
          role,
          seatStatus,
          invitedAt: prev.invitedAt ?? item.invitedAt ?? null,
          joinedAt: prev.joinedAt ?? item.joinedAt ?? null,
        });
      }
    }

    const now = new Date().toISOString();
    let added = 0;
    let updated = 0;
    let removed = 0;

    this.runInTransaction(() => {
      const existingRows = this.db
        .prepare('SELECT * FROM seat_members WHERE account_id = ?')
        .all(accountId) as RawRow[];

      const existingByEmail = new Map<string, RawRow>();
      for (const row of existingRows) {
        existingByEmail.set(String(row.member_email).trim().toLowerCase(), row);
      }

      const updateExistingStmt = this.db.prepare(`
        UPDATE seat_members
        SET role = ?,
            seat_status = ?,
            source_mode = 'synced',
            invited_at = ?,
            joined_at = ?,
            updated_at = ?
        WHERE id = ?
      `);

      const insertNewStmt = this.db.prepare(`
        INSERT INTO seat_members (
          id, account_id, member_email, role, seat_status,
          nickname, contact_info, member_expire_at, fee_note,
          invited_at, joined_at, source_mode, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, '', '', NULL, '', ?, ?, 'synced', ?, ?)
      `);

      for (const [emailKey, incoming] of deduped.entries()) {
        const existing = existingByEmail.get(emailKey);
        if (existing) {
          const existingInvitedAt =
            existing.invited_at === null || existing.invited_at === undefined
              ? null
              : String(existing.invited_at);
          const existingJoinedAt =
            existing.joined_at === null || existing.joined_at === undefined
              ? null
              : String(existing.joined_at);

          const nextInvitedAt =
            existingInvitedAt ??
            (incoming.seatStatus === 'pending' ? (incoming.invitedAt ?? now) : (incoming.invitedAt ?? null));
          const nextJoinedAt =
            incoming.seatStatus === 'active'
              ? (existingJoinedAt ?? incoming.joinedAt ?? now)
              : existingJoinedAt;

          updateExistingStmt.run(
            incoming.role,
            incoming.seatStatus,
            nextInvitedAt,
            nextJoinedAt,
            now,
            String(existing.id),
          );
          updated += 1;
        } else {
          const id = crypto.randomUUID();
          const invitedAt =
            incoming.seatStatus === 'pending'
              ? (incoming.invitedAt ?? now)
              : (incoming.invitedAt ?? null);
          const joinedAt =
            incoming.seatStatus === 'active' ? (incoming.joinedAt ?? now) : null;

          insertNewStmt.run(
            id,
            accountId,
            incoming.email,
            incoming.role,
            incoming.seatStatus,
            invitedAt,
            joinedAt,
            now,
            now,
          );
          added += 1;
        }
      }

      const markRemovedStmt = this.db.prepare(`
        UPDATE seat_members
        SET seat_status = 'removed',
            source_mode = 'synced',
            updated_at = ?
        WHERE id = ?
      `);

      for (const [emailKey, existing] of existingByEmail.entries()) {
        if (!deduped.has(emailKey)) {
          const currentStatus = String(existing.seat_status);
          if (currentStatus === 'active' || currentStatus === 'pending') {
            markRemovedStmt.run(now, String(existing.id));
            removed += 1;
          }
        }
      }

      this.db
        .prepare(
          `
          UPDATE accounts
          SET last_synced_at = ?,
              session_status = 'ready',
              updated_at = ?
          WHERE id = ?
        `,
        )
        .run(now, now, accountId);
    });

    return {
      added,
      updated,
      removed,
      members: this.listMembersByAccount(accountId),
    };
  }

  // ==================== Automation Audit Logs ====================

  public insertAutomationLog(input: CreateAutomationAuditLogInput): AutomationAuditLogDTO {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const targetEmailsJson = JSON.stringify(input.targetEmails ?? []);

    this.db
      .prepare(
        `
        INSERT INTO automation_logs (
          id, task_id, account_id, account_alias, account_email,
          provider, action, status, summary, target_emails_json, details, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      )
      .run(
        id,
        input.taskId ?? null,
        input.accountId ?? null,
        input.accountAlias ?? null,
        input.accountEmail ?? null,
        input.provider ?? null,
        input.action,
        input.status,
        input.summary,
        targetEmailsJson,
        input.details ?? null,
        now,
      );

    const row = this.db.prepare('SELECT * FROM automation_logs WHERE id = ?').get(id) as RawRow;
    return mapAutomationLogRow(row);
  }

  public listAutomationLogs(
    options: { accountId?: string; limit?: number } = {},
  ): AutomationAuditLogDTO[] {
    const limit = Math.max(1, Math.min(500, options.limit ?? 100));
    if (options.accountId) {
      const rows = this.db
        .prepare(
          `
          SELECT * FROM automation_logs
          WHERE account_id = ?
          ORDER BY created_at DESC
          LIMIT ?
        `,
        )
        .all(options.accountId, limit) as RawRow[];
      return rows.map(mapAutomationLogRow);
    }

    const rows = this.db
      .prepare(
        `
        SELECT * FROM automation_logs
        ORDER BY created_at DESC
        LIMIT ?
      `,
      )
      .all(limit) as RawRow[];
    return rows.map(mapAutomationLogRow);
  }

  // ==================== Dashboard & Smart Recommendations ====================

  public getDashboardSummary(): DashboardSummaryDTO {
    const today = toLocalDateString();
    const in7Days = addDaysLocalDate(today, 7);

    const accounts = this.listAccounts();
    let gptAccounts = 0;
    let geminiAccounts = 0;
    let totalSeatHosts = 0;
    let teamFreeSeats = 0;
    let familyFreeSeats = 0;
    let expiringHosts7d = 0;

    for (const acc of accounts) {
      if (acc.provider === 'chatgpt') {
        gptAccounts += 1;
      } else if (acc.provider === 'gemini') {
        geminiAccounts += 1;
      }

      if (acc.isSeatHost) {
        totalSeatHosts += 1;
        const usable = acc.status !== 'expired' && acc.status !== 'restricted';
        if (usable) {
          if (acc.provider === 'chatgpt') {
            teamFreeSeats += acc.freeSeatCount;
          } else {
            familyFreeSeats += acc.freeSeatCount;
          }
        }

        const expireDate = extractComparableDate(acc.expireAt);
        if (
          acc.status !== 'expired' &&
          expireDate !== null &&
          expireDate >= today &&
          expireDate <= in7Days
        ) {
          expiringHosts7d += 1;
        }
      }
    }

    const memberStats = this.db
      .prepare(
        `
        SELECT
          SUM(CASE
            WHEN seat_status IN ('active', 'pending')
              AND member_expire_at IS NOT NULL
              AND substr(member_expire_at, 1, 10) >= ?
              AND substr(member_expire_at, 1, 10) <= ?
            THEN 1 ELSE 0 END) AS expiring_7d,
          SUM(CASE
            WHEN seat_status IN ('active', 'pending')
              AND member_expire_at IS NOT NULL
              AND substr(member_expire_at, 1, 10) < ?
            THEN 1 ELSE 0 END) AS overdue,
          SUM(CASE WHEN seat_status = 'pending' THEN 1 ELSE 0 END) AS pending_invites
        FROM seat_members
      `,
      )
      .get(today, in7Days, today) as RawRow;

    return {
      totalAccounts: accounts.length,
      gptAccounts,
      geminiAccounts,
      totalSeatHosts,
      totalFreeSeats: teamFreeSeats + familyFreeSeats,
      teamFreeSeats,
      familyFreeSeats,
      expiringMembers7d: Number(memberStats.expiring_7d ?? 0),
      overdueMembers: Number(memberStats.overdue ?? 0),
      expiringHosts7d,
      pendingInvites: Number(memberStats.pending_invites ?? 0),
    };
  }

  public getSmartInviteCandidates(
    provider: Provider | undefined,
    neededSeats: number,
    desiredExpireAt?: string | null,
  ): SmartInviteCandidateDTO[] {
    const seatsNeeded = Math.max(1, Math.floor(neededSeats || 1));
    const targetExpire = extractComparableDate(desiredExpireAt);
    const hosts = this.listAccounts({
      provider,
      isSeatHost: true,
    });

    interface ScoredCandidate {
      dto: SmartInviteCandidateDTO;
      eligible: boolean;
      expireCovers: boolean;
      sessionRank: number;
      statusRank: number;
      expireSortValue: string;
    }

    const scored: ScoredCandidate[] = hosts.map((acc) => {
      const usedSeats = acc.activeSeatCount;
      const pendingSeats = acc.pendingSeatCount;
      const reservedSeats = acc.reservedSeats;
      const freeSeats = acc.freeSeatCount;
      const hostExpire = extractComparableDate(acc.expireAt);

      const isBlockedStatus = acc.status === 'expired' || acc.status === 'restricted';
      const hasEnoughSeats = freeSeats >= seatsNeeded;
      const expireCovers =
        !targetExpire || !hostExpire ? true : hostExpire >= targetExpire;

      const eligible = !isBlockedStatus && hasEnoughSeats;
      const reservedNote = reservedSeats > 0 ? `，含暂留不可用 ${reservedSeats} 席` : '';

      let reason = '';
      if (acc.status === 'expired') {
        reason = '主号已过期，不建议分配';
      } else if (acc.status === 'restricted') {
        reason = '主号处于受限状态，暂不可分配';
      } else if (!hasEnoughSeats) {
        reason = acc.preventOverage
          ? `剩余空位不足（需 ${seatsNeeded} 席，仅剩 ${freeSeats} 席${reservedNote}，已开启防超额）`
          : `剩余空位不足（需 ${seatsNeeded} 席，仅剩 ${freeSeats} 席${reservedNote}，继续将超额）`;
      } else if (!expireCovers && hostExpire && targetExpire) {
        reason = `剩余 ${freeSeats} 席可用${reservedNote}，但主号到期日（${hostExpire}）早于目标到期日（${targetExpire}）`;
      } else {
        const sessionLabel =
          acc.sessionStatus === 'ready'
            ? '会话已就绪'
            : acc.sessionStatus === 'needs_auth'
              ? '需重新登录'
              : '未检测会话';
        const expireLabel = hostExpire ? `主号至 ${hostExpire}` : '未设到期日';
        reason = `剩余 ${freeSeats} 席可容纳${reservedNote}，${sessionLabel}，${expireLabel}`;
      }

      const sessionRank =
        acc.sessionStatus === 'ready' ? 0 : acc.sessionStatus === 'unknown' ? 1 : 2;
      const statusRank = acc.status === 'active' ? 0 : acc.status === 'expiring' ? 1 : 2;

      return {
        dto: {
          accountId: acc.id,
          alias: acc.alias,
          email: acc.email,
          provider: acc.provider,
          planType: acc.planType,
          seatLimit: acc.seatLimit,
          reservedSeats,
          usedSeats,
          pendingSeats,
          freeSeats,
          preventOverage: acc.preventOverage,
          expireAt: acc.expireAt,
          sessionStatus: acc.sessionStatus,
          recommended: false,
          reason,
        },
        eligible,
        expireCovers,
        sessionRank,
        statusRank,
        expireSortValue: hostExpire ?? '9999-12-31',
      };
    });

    scored.sort((a, b) => {
      if (a.eligible !== b.eligible) {
        return a.eligible ? -1 : 1;
      }
      if (a.expireCovers !== b.expireCovers) {
        return a.expireCovers ? -1 : 1;
      }
      if (a.sessionRank !== b.sessionRank) {
        return a.sessionRank - b.sessionRank;
      }
      if (a.statusRank !== b.statusRank) {
        return a.statusRank - b.statusRank;
      }
      // Best-fit bin packing: prefer hosts with smaller sufficient freeSeats first so teams fill cleanly
      if (a.eligible && b.eligible && a.dto.freeSeats !== b.dto.freeSeats) {
        return a.dto.freeSeats - b.dto.freeSeats;
      }
      // When targetExpire is given, prefer earliest host expiry that still covers it; otherwise prefer longer validity
      if (a.expireSortValue !== b.expireSortValue) {
        return targetExpire
          ? a.expireSortValue.localeCompare(b.expireSortValue)
          : b.expireSortValue.localeCompare(a.expireSortValue);
      }
      return a.dto.alias.localeCompare(b.dto.alias);
    });

    const topCandidate = scored.find((item) => item.eligible && item.expireCovers)
      ?? scored.find((item) => item.eligible);

    if (topCandidate) {
      topCandidate.dto.recommended = true;
      topCandidate.dto.reason = `最佳推荐：${topCandidate.dto.reason}`;
    }

    return scored.map((item) => item.dto);
  }

  // ==================== Backup Export & Import ====================

  public exportBackup(): BackupPayloadDTO {
    const accountRows = this.db
      .prepare('SELECT * FROM accounts ORDER BY created_at ASC')
      .all() as RawRow[];
    const membersByAccount = this.groupAllMembersByAccount();

    const accounts: BackupAccountEntry[] = accountRows.map((row) => {
      const id = String(row.id);
      const members = (membersByAccount.get(id) ?? []).map<BackupSeatMemberEntry>((m) => ({
        id: m.id,
        memberEmail: m.memberEmail,
        role: m.role,
        seatStatus: m.seatStatus,
        nickname: m.nickname,
        contactInfo: m.contactInfo,
        memberExpireAt: m.memberExpireAt,
        feeNote: m.feeNote,
        invitedAt: m.invitedAt,
        joinedAt: m.joinedAt,
        sourceMode: m.sourceMode,
        createdAt: m.createdAt,
        updatedAt: m.updatedAt,
      }));

      return {
        id,
        provider: String(row.provider) as Provider,
        planType: String(row.plan_type) as PlanType,
        isSeatHost: Number(row.is_seat_host) === 1,
        email: String(row.email),
        alias: String(row.alias ?? ''),
        password: decryptNullable(
          row.password_enc === null ? null : String(row.password_enc),
          this.dataDir,
        ),
        recoveryEmail:
          row.recovery_email === null || row.recovery_email === undefined
            ? null
            : String(row.recovery_email),
        totpSecret: decryptNullable(
          row.totp_secret_enc === null ? null : String(row.totp_secret_enc),
          this.dataDir,
        ),
        status: String(row.status) as AccountStatus,
        expireAt:
          row.expire_at === null || row.expire_at === undefined ? null : String(row.expire_at),
        seatLimit: Math.max(0, Math.floor(Number(row.seat_limit ?? 0))),
        reservedSeats: Math.max(0, Math.floor(Number(row.reserved_seats ?? 0))),
        preventOverage: Number(row.prevent_overage) !== 0,
        proxyUrl:
          row.proxy_url === null || row.proxy_url === undefined ? null : String(row.proxy_url),
        tags: safeParseStringArray(row.tags_json),
        notes: row.notes === null || row.notes === undefined ? '' : String(row.notes),
        createdAt: String(row.created_at),
        updatedAt: String(row.updated_at),
        members,
      };
    });

    return {
      version: 1,
      exportedAt: new Date().toISOString(),
      accounts,
    };
  }

  public importBackup(payload: BackupPayloadDTO): ImportBackupResult {
    if (!payload || typeof payload !== 'object' || !Array.isArray(payload.accounts)) {
      throw new Error('备份格式无效：缺少 accounts 数组');
    }

    const now = new Date().toISOString();
    let importedAccounts = 0;
    let importedMembers = 0;

    this.runInTransaction(() => {
      for (const entry of payload.accounts) {
        const email = typeof entry.email === 'string' ? entry.email.trim() : '';
        if (!email) {
          continue;
        }

        const existingById = entry.id
          ? (this.db.prepare('SELECT id, profile_dir FROM accounts WHERE id = ?').get(entry.id) as
              | RawRow
              | undefined)
          : undefined;
        const existingByEmail = existingById
          ? undefined
          : (this.db
              .prepare(
                'SELECT id, profile_dir FROM accounts WHERE provider = ? AND email = ? COLLATE NOCASE',
              )
              .get(entry.provider, email) as RawRow | undefined);

        const existing = existingById ?? existingByEmail;
        const accountId = existing ? String(existing.id) : entry.id || crypto.randomUUID();
        const profileDir = existing
          ? String(existing.profile_dir)
          : this.buildProfileDir(entry.provider, accountId);

        const passwordEnc = encryptNullable(entry.password, this.dataDir);
        let totpSecretEnc: string | null = null;
        if (entry.totpSecret && entry.totpSecret.trim().length > 0) {
          const normalized = extractTotpSecret(entry.totpSecret);
          totpSecretEnc = encryptNullable(normalized, this.dataDir);
        }

        const isSeatHost =
          entry.isSeatHost !== undefined ? entry.isSeatHost : defaultIsSeatHost(entry.planType);
        const seatLimit =
          entry.seatLimit !== undefined
            ? Math.max(0, Math.floor(entry.seatLimit))
            : defaultSeatLimit(entry.planType, isSeatHost);
        const reservedSeats =
          entry.reservedSeats !== undefined ? Math.max(0, Math.floor(entry.reservedSeats)) : 0;
        const alias = entry.alias?.trim() || email;
        const tagsJson = JSON.stringify(normalizeTags(entry.tags));

        if (existing) {
          this.db
            .prepare(
              `
              UPDATE accounts
              SET provider = ?,
                  plan_type = ?,
                  is_seat_host = ?,
                  email = ?,
                  alias = ?,
                  password_enc = ?,
                  recovery_email = ?,
                  totp_secret_enc = ?,
                  status = ?,
                  expire_at = ?,
                  seat_limit = ?,
                  reserved_seats = ?,
                  prevent_overage = ?,
                  proxy_url = ?,
                  tags_json = ?,
                  notes = ?,
                  updated_at = ?
              WHERE id = ?
            `,
            )
            .run(
              entry.provider,
              entry.planType,
              isSeatHost ? 1 : 0,
              email,
              alias,
              passwordEnc,
              normalizeOptionalString(entry.recoveryEmail),
              totpSecretEnc,
              entry.status ?? 'active',
              normalizeDateString(entry.expireAt),
              seatLimit,
              reservedSeats,
              entry.preventOverage !== false ? 1 : 0,
              normalizeOptionalString(entry.proxyUrl),
              tagsJson,
              entry.notes ?? '',
              now,
              accountId,
            );
        } else {
          this.db
            .prepare(
              `
              INSERT INTO accounts (
                id, provider, plan_type, is_seat_host, email, alias,
                password_enc, recovery_email, totp_secret_enc, status, expire_at,
                seat_limit, reserved_seats, prevent_overage, proxy_url, profile_dir,
                session_status, last_synced_at, tags_json, notes, created_at, updated_at
              ) VALUES (
                ?, ?, ?, ?, ?, ?,
                ?, ?, ?, ?, ?,
                ?, ?, ?, ?, ?,
                'unknown', NULL, ?, ?, ?, ?
              )
            `,
            )
            .run(
              accountId,
              entry.provider,
              entry.planType,
              isSeatHost ? 1 : 0,
              email,
              alias,
              passwordEnc,
              normalizeOptionalString(entry.recoveryEmail),
              totpSecretEnc,
              entry.status ?? 'active',
              normalizeDateString(entry.expireAt),
              seatLimit,
              reservedSeats,
              entry.preventOverage !== false ? 1 : 0,
              normalizeOptionalString(entry.proxyUrl),
              profileDir,
              tagsJson,
              entry.notes ?? '',
              entry.createdAt || now,
              now,
            );
        }
        importedAccounts += 1;

        if (Array.isArray(entry.members)) {
          for (const member of entry.members) {
            const memberEmail =
              typeof member.memberEmail === 'string' ? member.memberEmail.trim() : '';
            if (!memberEmail) {
              continue;
            }
            const existingMember = this.db
              .prepare(
                `
                SELECT id FROM seat_members
                WHERE account_id = ? AND member_email = ? COLLATE NOCASE
              `,
              )
              .get(accountId, memberEmail) as RawRow | undefined;

            if (existingMember) {
              this.db
                .prepare(
                  `
                  UPDATE seat_members
                  SET role = ?,
                      seat_status = ?,
                      nickname = ?,
                      contact_info = ?,
                      member_expire_at = ?,
                      fee_note = ?,
                      invited_at = ?,
                      joined_at = ?,
                      source_mode = ?,
                      updated_at = ?
                  WHERE id = ?
                `,
                )
                .run(
                  member.role ?? 'member',
                  member.seatStatus ?? 'pending',
                  member.nickname ?? '',
                  member.contactInfo ?? '',
                  normalizeDateString(member.memberExpireAt),
                  member.feeNote ?? '',
                  member.invitedAt ?? null,
                  member.joinedAt ?? null,
                  member.sourceMode ?? 'manual',
                  now,
                  String(existingMember.id),
                );
            } else {
              const memberId = member.id || crypto.randomUUID();
              this.db
                .prepare(
                  `
                  INSERT INTO seat_members (
                    id, account_id, member_email, role, seat_status,
                    nickname, contact_info, member_expire_at, fee_note,
                    invited_at, joined_at, source_mode, created_at, updated_at
                  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                `,
                )
                .run(
                  memberId,
                  accountId,
                  memberEmail,
                  member.role ?? 'member',
                  member.seatStatus ?? 'pending',
                  member.nickname ?? '',
                  member.contactInfo ?? '',
                  normalizeDateString(member.memberExpireAt),
                  member.feeNote ?? '',
                  member.invitedAt ?? null,
                  member.joinedAt ?? null,
                  member.sourceMode ?? 'manual',
                  member.createdAt || now,
                  now,
                );
            }
            importedMembers += 1;
          }
        }
      }
    });

    return { importedAccounts, importedMembers };
  }
}

// ==================== Default Singleton Facade ====================

let singletonDb: AppDatabase | null = null;
let singletonDataDir: string | null = null;

export function getDb(): AppDatabase {
  const currentDir = getDataDir();
  if (!singletonDb || singletonDataDir !== currentDir) {
    if (singletonDb) {
      singletonDb.close();
    }
    singletonDb = new AppDatabase({ dataDir: currentDir });
    singletonDataDir = currentDir;
  }
  return singletonDb;
}

export function closeDb(): void {
  if (singletonDb) {
    singletonDb.close();
    singletonDb = null;
    singletonDataDir = null;
  }
}

export function listAccounts(
  query?: AccountListQuery,
  options?: { includeMembers?: boolean },
): AccountDTO[] {
  return getDb().listAccounts(query, options);
}

export function getAccountById(
  id: string,
  options?: { includeMembers?: boolean },
): AccountDTO | null {
  return getDb().getAccountById(id, options);
}

export function getAccountSecretsById(id: string): AccountSecrets | null {
  return getDb().getAccountSecretsById(id);
}

export function listAccountTotpSecrets(): AccountTotpSecretRecord[] {
  return getDb().listAccountTotpSecrets();
}

export function createAccount(input: CreateAccountInput): AccountDTO {
  return getDb().createAccount(input);
}

export function updateAccount(id: string, input: UpdateAccountInput): AccountDTO | null {
  return getDb().updateAccount(id, input);
}

export function deleteAccount(id: string): boolean {
  return getDb().deleteAccount(id);
}

export function updateAccountSession(
  id: string,
  sessionStatus: SessionStatus,
  lastSyncedAt?: string | null,
): AccountDTO | null {
  return getDb().updateAccountSession(id, sessionStatus, lastSyncedAt);
}

export function listMembersByAccount(accountId: string): SeatMemberDTO[] {
  return getDb().listMembersByAccount(accountId);
}

export function listAllMembers(query?: MemberListQuery): SeatMemberDTO[] {
  return getDb().listAllMembers(query);
}

export function getSeatMemberById(memberId: string): SeatMemberDTO | null {
  return getDb().getSeatMemberById(memberId);
}

export function getSeatMemberByAccountAndEmail(
  accountId: string,
  email: string,
): SeatMemberDTO | null {
  return getDb().getSeatMemberByAccountAndEmail(accountId, email);
}

export function upsertManualMember(
  accountId: string,
  input: CreateSeatMemberInput,
): SeatMemberDTO {
  return getDb().upsertManualMember(accountId, input);
}

export function updateSeatMember(
  memberId: string,
  input: UpdateSeatMemberInput,
): SeatMemberDTO | null {
  return getDb().updateSeatMember(memberId, input);
}

export function deleteSeatMember(memberId: string): boolean {
  return getDb().deleteSeatMember(memberId);
}

export function mergeSyncedMembers(
  accountId: string,
  synced: SyncedSeatMemberInput[],
): MergeSyncedMembersResult {
  return getDb().mergeSyncedMembers(accountId, synced);
}

export function insertAutomationLog(input: CreateAutomationAuditLogInput): AutomationAuditLogDTO {
  return getDb().insertAutomationLog(input);
}

export function listAutomationLogs(options?: {
  accountId?: string;
  limit?: number;
}): AutomationAuditLogDTO[] {
  return getDb().listAutomationLogs(options);
}

export function getDashboardSummary(): DashboardSummaryDTO {
  return getDb().getDashboardSummary();
}

export function getSmartInviteCandidates(
  provider: Provider | undefined,
  neededSeats: number,
  desiredExpireAt?: string | null,
): SmartInviteCandidateDTO[] {
  return getDb().getSmartInviteCandidates(provider, neededSeats, desiredExpireAt);
}

export function exportBackup(): BackupPayloadDTO {
  return getDb().exportBackup();
}

export function importBackup(payload: BackupPayloadDTO): ImportBackupResult {
  return getDb().importBackup(payload);
}
