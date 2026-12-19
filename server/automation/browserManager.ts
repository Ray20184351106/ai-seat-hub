import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { chromium, type BrowserContext, type Page } from 'playwright-core';
import type {
  AccountDTO,
  AutomationActionType,
  AutomationLogEntry,
  AutomationLogLevel,
  AutomationSseEvent,
  AutomationTaskDTO,
  AutomationTaskStatus,
  BatchInviteItem,
  Provider,
  SessionStatus,
} from '../../shared/types.js';
import {
  getDb,
  type AccountSecrets,
  type AppDatabase,
} from '../db/database.js';

export interface ProxyConfig {
  server: string;
  username?: string;
  password?: string;
  bypass?: string;
}

export interface AdapterActionResult {
  summary: string;
  sessionStatus?: SessionStatus;
  syncedAt?: string | null;
  details?: string;
}

export interface TaskExecutionContext {
  readonly taskId: string;
  readonly account: AccountDTO;
  readonly secrets: AccountSecrets | null;
  readonly db: AppDatabase;
  readonly context: BrowserContext;
  getPage(): Promise<Page>;
  isCancelled(): boolean;
  throwIfCancelled(): void;
  log(level: AutomationLogLevel, message: string): void;
  setStep(stepMessage: string, level?: AutomationLogLevel): void;
  waitForUser(reason: string, options?: { markNeedsAuth?: boolean }): Promise<void>;
  sleep(ms: number): Promise<void>;
}

export interface ProviderAdapter {
  readonly provider: Provider;
  openLogin(ctx: TaskExecutionContext): Promise<AdapterActionResult>;
  syncSeats(ctx: TaskExecutionContext): Promise<AdapterActionResult>;
  inviteMembers(ctx: TaskExecutionContext, invites: BatchInviteItem[]): Promise<AdapterActionResult>;
  revokeInvite(ctx: TaskExecutionContext, memberEmail: string): Promise<AdapterActionResult>;
  removeMember(ctx: TaskExecutionContext, memberEmail: string): Promise<AdapterActionResult>;
}

export interface BrowserSession {
  readonly context: BrowserContext;
  getPage(): Promise<Page>;
  onUnexpectedClose(listener: () => void): () => void;
  close(): Promise<void>;
}

export type BrowserSessionLauncher = (
  account: AccountDTO,
  profileDir: string,
  proxy?: ProxyConfig,
) => Promise<BrowserSession>;

export interface BrowserManagerOptions {
  db?: AppDatabase;
  /** Fixed inter-task cooldown in ms. Omit to use randomized 2000~3000ms anti-risk interval. */
  interTaskDelayMs?: number;
  edgeExecutablePath?: string;
  maxRetainedTasks?: number;
  sessionLauncher?: BrowserSessionLauncher;
  adapters?: Partial<Record<Provider, ProviderAdapter>>;
}

export class TaskCancelledError extends Error {
  constructor(message = '任务已由用户取消') {
    super(message);
    this.name = 'TaskCancelledError';
  }
}

export class AuthRequiredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AuthRequiredError';
  }
}

export class PlatformOperationError extends Error {
  public readonly rawPlatformError?: string;

  constructor(message: string, rawPlatformError?: string) {
    super(message);
    this.name = 'PlatformOperationError';
    this.rawPlatformError = rawPlatformError;
  }
}

const SUPPORTED_PROXY_PROTOCOLS = new Set([
  'http:',
  'https:',
  'socks4:',
  'socks4a:',
  'socks5:',
  'socks5h:',
]);

const DEFAULT_EDGE_CANDIDATE_PATHS = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
];

const MAX_LOGS_PER_TASK = 200;
const BROWSER_CLOSE_TIMEOUT_MS = 10_000;

/**
 * Detects Microsoft Edge executable path on Windows.
 */
export function detectEdgeExecutablePath(customPath?: string): string | null {
  const candidates: string[] = [];
  if (customPath && customPath.trim().length > 0) {
    candidates.push(customPath.trim());
  }
  if (process.env.EDGE_EXECUTABLE_PATH && process.env.EDGE_EXECUTABLE_PATH.trim().length > 0) {
    candidates.push(process.env.EDGE_EXECUTABLE_PATH.trim());
  }
  candidates.push(...DEFAULT_EDGE_CANDIDATE_PATHS);
  if (process.env.LOCALAPPDATA) {
    candidates.push(
      path.join(process.env.LOCALAPPDATA, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    );
  }

  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    } catch {
      // Ignore inaccessible path
    }
  }
  return null;
}

export function isEdgeAvailable(customPath?: string): boolean {
  return detectEdgeExecutablePath(customPath) !== null;
}

/**
 * Parses an account-level proxy URL into Playwright's ProxyConfig.
 * Supports `http://`, `https://`, `socks4://`, `socks5://` (with optional `user:pass@`),
 * as well as bare `host:port`. Returns undefined when blank (inheriting system proxy / TUN).
 */
export function parseProxyConfig(proxyUrl: string | null | undefined): ProxyConfig | undefined {
  if (!proxyUrl || proxyUrl.trim().length === 0) {
    return undefined;
  }

  const trimmed = proxyUrl.trim();
  const withScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)
    ? trimmed
    : `http://${trimmed}`;

  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    throw new Error('代理地址格式无效，请使用如 http://host:port 或 socks5://user:pass@host:port');
  }

  const protocol = parsed.protocol.toLowerCase();
  if (!SUPPORTED_PROXY_PROTOCOLS.has(protocol)) {
    throw new Error(`不支持的代理协议 "${protocol}"，仅支持 http / https / socks4 / socks5`);
  }

  if (!parsed.hostname) {
    throw new Error('代理地址缺少有效主机名');
  }

  const normalizedProtocol =
    protocol === 'socks5h:' ? 'socks5:' : protocol === 'socks4a:' ? 'socks4:' : protocol;

  const config: ProxyConfig = {
    server: `${normalizedProtocol}//${parsed.host}`,
  };

  if (parsed.username.length > 0) {
    config.username = decodeURIComponent(parsed.username);
  }
  if (parsed.password.length > 0) {
    config.password = decodeURIComponent(parsed.password);
  }

  return config;
}

/**
 * Masks credentials in a proxy URL so secrets are never leaked into task or audit logs.
 */
export function maskProxyUrl(proxyUrl: string | null | undefined): string | null {
  if (!proxyUrl || proxyUrl.trim().length === 0) {
    return null;
  }
  try {
    const config = parseProxyConfig(proxyUrl);
    if (!config) {
      return null;
    }
    if (config.username || config.password) {
      const parsed = new URL(config.server);
      return `${parsed.protocol}//***@${parsed.host}`;
    }
    return config.server;
  } catch {
    return '[无效代理配置]';
  }
}

/**
 * Resolves an account's isolated Edge profile directory.
 * Handles both relative folder names and already-absolute paths stored by AppDatabase.
 */
export function resolveProfileDir(
  account: Pick<AccountDTO, 'id' | 'provider' | 'profileDir'>,
  profilesDir: string,
): string {
  const raw = account.profileDir ? account.profileDir.trim() : '';
  if (raw.length === 0) {
    return path.join(profilesDir, `${account.provider}-${account.id}`);
  }
  if (path.isAbsolute(raw)) {
    return path.normalize(raw);
  }
  return path.join(profilesDir, raw);
}

/**
 * Launches a visible, isolated Microsoft Edge persistent browser context via playwright-core.
 */
export async function launchEdgePersistentSession(
  profileDir: string,
  proxy?: ProxyConfig,
  customExecutablePath?: string,
): Promise<BrowserSession> {
  fs.mkdirSync(profileDir, { recursive: true });

  const baseOptions: Parameters<typeof chromium.launchPersistentContext>[1] = {
    headless: false,
    viewport: { width: 1280, height: 860 },
    args: ['--no-first-run', '--no-default-browser-check'],
    ...(proxy ? { proxy } : {}),
  };

  let context: BrowserContext;
  if (customExecutablePath && customExecutablePath.trim().length > 0) {
    context = await chromium.launchPersistentContext(profileDir, {
      ...baseOptions,
      executablePath: customExecutablePath.trim(),
    });
  } else {
    try {
      context = await chromium.launchPersistentContext(profileDir, {
        ...baseOptions,
        channel: 'msedge',
      });
    } catch (err) {
      const detectedPath = detectEdgeExecutablePath();
      if (!detectedPath) {
        const message = err instanceof Error ? err.message : String(err);
        throw new Error(
          `未能启动本机 Microsoft Edge 浏览器（请确认已安装 Edge）：${message}`,
        );
      }
      context = await chromium.launchPersistentContext(profileDir, {
        ...baseOptions,
        executablePath: detectedPath,
      });
    }
  }

  let closed = false;
  let intentionalClose = false;
  let closePromise: Promise<void> | null = null;
  let currentPage: Page | null = context.pages()[0] ?? null;
  const closeListeners = new Set<() => void>();

  context.on('close', () => {
    closed = true;
    currentPage = null;
    if (!intentionalClose) {
      for (const listener of closeListeners) {
        try {
          listener();
        } catch {
          // Ignore listener failure
        }
      }
    }
  });

  const getPage = async (): Promise<Page> => {
    if (closed) {
      throw new Error('Edge 浏览器窗口已关闭');
    }
    if (currentPage && !currentPage.isClosed()) {
      return currentPage;
    }
    const openPages = context.pages().filter((p) => !p.isClosed());
    if (openPages.length > 0) {
      currentPage = openPages[openPages.length - 1];
      return currentPage;
    }
    currentPage = await context.newPage();
    return currentPage;
  };

  const onUnexpectedClose = (listener: () => void): (() => void) => {
    closeListeners.add(listener);
    return () => {
      closeListeners.delete(listener);
    };
  };

  const close = async (): Promise<void> => {
    if (closePromise) {
      return closePromise;
    }
    if (closed) {
      return;
    }
    intentionalClose = true;
    closePromise = (async () => {
      let timer: ReturnType<typeof setTimeout> | null = null;
      try {
        await Promise.race([
          context.close(),
          new Promise<void>((resolve) => {
            timer = setTimeout(resolve, BROWSER_CLOSE_TIMEOUT_MS);
          }),
        ]);
      } catch {
        // Ignore errors when closing an already terminated browser context
      } finally {
        closed = true;
        if (timer) {
          clearTimeout(timer);
        }
      }
    })();
    return closePromise;
  };

  return {
    context,
    getPage,
    onUnexpectedClose,
    close,
  };
}

type TaskPayload =
  | { action: 'open_login' }
  | { action: 'sync_seats' }
  | { action: 'invite_members'; invites: BatchInviteItem[] }
  | { action: 'revoke_invite'; memberEmail: string }
  | { action: 'remove_member'; memberEmail: string };

interface InternalTask {
  dto: AutomationTaskDTO;
  payload: TaskPayload;
  cancelled: boolean;
  auditLogged: boolean;
}

type UserWaitOutcome = 'continue' | 'cancel' | 'browser_closed';

interface ActiveExecution {
  taskId: string;
  accountId: string;
  session: BrowserSession | null;
  resolveUserWait: ((outcome: UserWaitOutcome) => void) | null;
  abortSleeps: Set<() => void>;
}

function cloneTaskDto(dto: AutomationTaskDTO): AutomationTaskDTO {
  return {
    ...dto,
    logs: dto.logs.map((entry) => ({ ...entry })),
    targetEmails: [...dto.targetEmails],
  };
}

function formatLogsAsDetails(logs: AutomationLogEntry[]): string {
  return logs
    .map((entry) => `[${entry.timestamp}] [${entry.level.toUpperCase()}] ${entry.message}`)
    .join('\n');
}

function normalizeInviteItems(invites: BatchInviteItem[]): BatchInviteItem[] {
  const seen = new Set<string>();
  const normalized: BatchInviteItem[] = [];

  for (const item of invites) {
    const email = typeof item.email === 'string' ? item.email.trim() : '';
    if (!email) {
      continue;
    }
    const key = email.toLowerCase();
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    normalized.push({
      email,
      ...(item.nickname !== undefined ? { nickname: item.nickname } : {}),
      ...(item.contactInfo !== undefined ? { contactInfo: item.contactInfo } : {}),
      ...(item.memberExpireAt !== undefined ? { memberExpireAt: item.memberExpireAt } : {}),
      ...(item.feeNote !== undefined ? { feeNote: item.feeNote } : {}),
    });
  }

  return normalized;
}

export class BrowserAutomationManager {
  private readonly customDb?: AppDatabase;
  private readonly interTaskDelayMs?: number;
  private readonly edgeExecutablePath?: string;
  private readonly maxRetainedTasks: number;
  private readonly sessionLauncher?: BrowserSessionLauncher;
  private readonly adapters = new Map<Provider, ProviderAdapter>();

  private readonly tasks = new Map<string, InternalTask>();
  private readonly taskOrder: string[] = [];
  private readonly queue: string[] = [];
  private readonly activeAccountIds = new Set<string>();
  private readonly listeners = new Set<(event: AutomationSseEvent) => void>();

  private activeExecution: ActiveExecution | null = null;
  private queueLoopPromise: Promise<void> | null = null;
  private lastBrowserClosedAt = 0;
  private shuttingDown = false;
  private cooldownAbort: (() => void) | null = null;

  constructor(options: BrowserManagerOptions = {}) {
    this.customDb = options.db;
    this.interTaskDelayMs = options.interTaskDelayMs;
    this.edgeExecutablePath = options.edgeExecutablePath;
    this.maxRetainedTasks = Math.max(20, options.maxRetainedTasks ?? 100);
    this.sessionLauncher = options.sessionLauncher;

    if (options.adapters) {
      for (const [provider, adapter] of Object.entries(options.adapters)) {
        if (adapter) {
          this.adapters.set(provider as Provider, adapter);
        }
      }
    }
  }

  public registerAdapter(adapter: ProviderAdapter): void {
    this.adapters.set(adapter.provider, adapter);
  }

  private getDatabase(): AppDatabase {
    return this.customDb ?? getDb();
  }

  public getTasks(): AutomationTaskDTO[] {
    const result: AutomationTaskDTO[] = [];
    for (let i = this.taskOrder.length - 1; i >= 0; i -= 1) {
      const task = this.tasks.get(this.taskOrder[i]);
      if (task) {
        result.push(cloneTaskDto(task.dto));
      }
    }
    return result;
  }

  public getTask(taskId: string): AutomationTaskDTO | undefined {
    const task = this.tasks.get(taskId);
    return task ? cloneTaskDto(task.dto) : undefined;
  }

  public subscribe(listener: (event: AutomationSseEvent) => void): () => void {
    this.listeners.add(listener);
    try {
      listener({ type: 'snapshot', tasks: this.getTasks() });
    } catch {
      // Ignore subscriber errors during initial snapshot delivery
    }
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(event: AutomationSseEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        // Never allow a faulty SSE subscriber to break the automation engine
      }
    }
  }

  private emitTaskUpdate(task: InternalTask): void {
    this.emit({
      type: 'task_update',
      task: cloneTaskDto(task.dto),
    });
  }

  private appendLog(task: InternalTask, level: AutomationLogLevel, message: string): void {
    const now = new Date().toISOString();
    task.dto.logs.push({
      timestamp: now,
      level,
      message,
    });
    if (task.dto.logs.length > MAX_LOGS_PER_TASK) {
      task.dto.logs.splice(0, task.dto.logs.length - MAX_LOGS_PER_TASK);
    }
    task.dto.updatedAt = now;
  }

  private setTaskState(
    task: InternalTask,
    updates: {
      status?: AutomationTaskStatus;
      stepMessage?: string;
      waitingReason?: string | null;
      logLevel?: AutomationLogLevel;
      logMessage?: string;
    },
  ): void {
    if (updates.status !== undefined) {
      task.dto.status = updates.status;
    }
    if (updates.stepMessage !== undefined) {
      task.dto.stepMessage = updates.stepMessage;
    }
    if (updates.waitingReason !== undefined) {
      task.dto.waitingReason = updates.waitingReason;
    }
    if (updates.logMessage !== undefined) {
      this.appendLog(task, updates.logLevel ?? 'info', updates.logMessage);
    } else {
      task.dto.updatedAt = new Date().toISOString();
    }
    this.emitTaskUpdate(task);
  }

  private pruneOldTasks(): void {
    if (this.taskOrder.length <= this.maxRetainedTasks) {
      return;
    }
    for (let i = 0; i < this.taskOrder.length && this.taskOrder.length > this.maxRetainedTasks; ) {
      const id = this.taskOrder[i];
      const task = this.tasks.get(id);
      if (
        !task ||
        task.dto.status === 'completed' ||
        task.dto.status === 'failed' ||
        task.dto.status === 'cancelled'
      ) {
        this.taskOrder.splice(i, 1);
        this.tasks.delete(id);
      } else {
        i += 1;
      }
    }
  }

  private persistAuditLog(task: InternalTask, customDetails?: string): void {
    if (task.auditLogged) {
      return;
    }
    task.auditLogged = true;

    const db = this.getDatabase();
    const details = customDetails ?? formatLogsAsDetails(task.dto.logs);
    const input = {
      taskId: task.dto.id,
      accountId: task.dto.accountId,
      accountAlias: task.dto.accountAlias,
      accountEmail: task.dto.accountEmail,
      provider: task.dto.provider,
      action: task.dto.action,
      status: task.dto.status,
      summary: task.dto.stepMessage,
      targetEmails: [...task.dto.targetEmails],
      details,
    };

    try {
      db.insertAutomationLog(input);
    } catch {
      // Fallback with null accountId if account was deleted concurrently
      try {
        db.insertAutomationLog({
          ...input,
          accountId: null,
        });
      } catch {
        // Ignore if database has already closed during shutdown
      }
    }
  }

  private createAndEnqueueTask(
    accountId: string,
    payload: TaskPayload,
    targetEmails: string[],
    initialStep: string,
  ): AutomationTaskDTO {
    if (this.shuttingDown) {
      throw new Error('自动化引擎正在关闭，无法提交新任务');
    }

    const db = this.getDatabase();
    const account = db.getAccountById(accountId, { includeMembers: false });
    if (!account) {
      throw new Error(`账号不存在: ${accountId}`);
    }

    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    const dto: AutomationTaskDTO = {
      id,
      accountId: account.id,
      accountAlias: account.alias || account.email,
      accountEmail: account.email,
      provider: account.provider,
      action: payload.action,
      status: 'queued',
      stepMessage: initialStep,
      waitingReason: null,
      logs: [
        {
          timestamp: now,
          level: 'info',
          message: `${initialStep}（队列位置：${this.queue.length + (this.activeExecution ? 2 : 1)}）`,
        },
      ],
      targetEmails: [...targetEmails],
      createdAt: now,
      updatedAt: now,
    };

    const internal: InternalTask = {
      dto,
      payload,
      cancelled: false,
      auditLogged: false,
    };

    this.tasks.set(id, internal);
    this.taskOrder.push(id);
    this.queue.push(id);
    this.pruneOldTasks();
    this.emitTaskUpdate(internal);
    this.ensureQueueRunning();

    return cloneTaskDto(dto);
  }

  // ==================== Public AutomationService Methods ====================

  public enqueueOpenLogin(accountId: string): AutomationTaskDTO {
    return this.createAndEnqueueTask(
      accountId,
      { action: 'open_login' },
      [],
      '已入队：准备打开独立 Edge 窗口进行登录与会话保存',
    );
  }

  public enqueueSyncSeats(accountIds: string[]): AutomationTaskDTO[] {
    const uniqueIds: string[] = [];
    const seen = new Set<string>();
    for (const rawId of accountIds) {
      const id = typeof rawId === 'string' ? rawId.trim() : '';
      if (id && !seen.has(id)) {
        seen.add(id);
        uniqueIds.push(id);
      }
    }

    if (uniqueIds.length === 0) {
      throw new Error('请至少选择一个需要同步席位的账号');
    }

    const db = this.getDatabase();
    for (const id of uniqueIds) {
      if (!db.getAccountById(id, { includeMembers: false })) {
        throw new Error(`账号不存在: ${id}`);
      }
    }

    return uniqueIds.map((id) =>
      this.createAndEnqueueTask(
        id,
        { action: 'sync_seats' },
        [],
        '已入队：等待顺序同步车队席位成员',
      ),
    );
  }

  public enqueueInviteMembers(
    accountId: string,
    invites: BatchInviteItem[],
  ): AutomationTaskDTO {
    const normalized = normalizeInviteItems(invites);
    if (normalized.length === 0) {
      throw new Error('邀请邮箱列表不能为空');
    }

    const emails = normalized.map((item) => item.email);
    return this.createAndEnqueueTask(
      accountId,
      { action: 'invite_members', invites: normalized },
      emails,
      `已入队：准备向 ${emails.length} 个邮箱发送车队邀请`,
    );
  }

  public enqueueRevokeInvite(accountId: string, memberEmail: string): AutomationTaskDTO {
    const trimmedEmail = memberEmail.trim();
    if (!trimmedEmail) {
      throw new Error('目标成员邮箱不能为空');
    }

    return this.createAndEnqueueTask(
      accountId,
      { action: 'revoke_invite', memberEmail: trimmedEmail },
      [trimmedEmail],
      `已入队：准备撤回 ${trimmedEmail} 的待接受邀请`,
    );
  }

  public enqueueRemoveMember(accountId: string, memberEmail: string): AutomationTaskDTO {
    const trimmedEmail = memberEmail.trim();
    if (!trimmedEmail) {
      throw new Error('目标成员邮箱不能为空');
    }

    return this.createAndEnqueueTask(
      accountId,
      { action: 'remove_member', memberEmail: trimmedEmail },
      [trimmedEmail],
      `已入队：准备将 ${trimmedEmail} 移出车队席位`,
    );
  }

  public continueTask(taskId: string): boolean {
    const task = this.tasks.get(taskId);
    if (!task || task.dto.status !== 'waiting_user') {
      return false;
    }

    const active = this.activeExecution;
    if (!active || active.taskId !== taskId || !active.resolveUserWait) {
      return false;
    }

    const resolveWait = active.resolveUserWait;
    active.resolveUserWait = null;

    this.setTaskState(task, {
      status: 'running',
      waitingReason: null,
      stepMessage: '用户已确认完成验证，正在继续执行...',
      logLevel: 'info',
      logMessage: '收到用户继续指令，恢复自动化执行。',
    });

    resolveWait('continue');
    return true;
  }

  public cancelTask(taskId: string): boolean {
    const task = this.tasks.get(taskId);
    if (!task) {
      return false;
    }

    if (
      task.dto.status === 'completed' ||
      task.dto.status === 'failed' ||
      task.dto.status === 'cancelled'
    ) {
      return false;
    }

    task.cancelled = true;

    if (task.dto.status === 'queued') {
      const queueIdx = this.queue.indexOf(taskId);
      if (queueIdx >= 0) {
        this.queue.splice(queueIdx, 1);
      }
      this.setTaskState(task, {
        status: 'cancelled',
        waitingReason: null,
        stepMessage: '任务已由用户在排队阶段取消',
        logLevel: 'warn',
        logMessage: '任务在排队等待时被取消。',
      });
      this.persistAuditLog(task);
      return true;
    }

    // Task is currently active (running or waiting_user)
    this.setTaskState(task, {
      status: 'cancelled',
      waitingReason: null,
      stepMessage: '任务已由用户取消',
      logLevel: 'warn',
      logMessage: '收到取消指令，正在终止任务并关闭 Edge 窗口...',
    });

    const active = this.activeExecution;
    if (active && active.taskId === taskId) {
      if (this.cooldownAbort) {
        this.cooldownAbort();
      }
      if (active.resolveUserWait) {
        const resolveWait = active.resolveUserWait;
        active.resolveUserWait = null;
        resolveWait('cancel');
      }
      for (const abortSleep of [...active.abortSleeps]) {
        abortSleep();
      }
      if (active.session) {
        void active.session.close();
      }
    }

    return true;
  }

  public async shutdown(): Promise<void> {
    this.shuttingDown = true;

    if (this.cooldownAbort) {
      this.cooldownAbort();
    }

    // Cancel every queued task immediately
    const queuedIds = [...this.queue];
    this.queue.length = 0;
    for (const id of queuedIds) {
      const task = this.tasks.get(id);
      if (task && !task.cancelled && task.dto.status === 'queued') {
        task.cancelled = true;
        this.setTaskState(task, {
          status: 'cancelled',
          waitingReason: null,
          stepMessage: '服务关闭，排队任务已终止',
          logLevel: 'warn',
          logMessage: '服务正在关闭，自动取消排队中的任务。',
        });
        this.persistAuditLog(task);
      }
    }

    // Cancel currently executing task if any
    if (this.activeExecution) {
      this.cancelTask(this.activeExecution.taskId);
    }

    if (this.queueLoopPromise) {
      let timer: ReturnType<typeof setTimeout> | null = null;
      await Promise.race([
        this.queueLoopPromise,
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, BROWSER_CLOSE_TIMEOUT_MS + 2000);
        }),
      ]);
      if (timer) {
        clearTimeout(timer);
      }
    }

    this.listeners.clear();
  }

  // ==================== Serial Queue Execution Engine ====================

  private ensureQueueRunning(): void {
    if (this.queueLoopPromise) {
      return;
    }
    this.queueLoopPromise = this.processQueue().finally(() => {
      this.queueLoopPromise = null;
      if (!this.shuttingDown && this.queue.length > 0) {
        this.ensureQueueRunning();
      }
    });
  }

  private getCooldownDurationMs(): number {
    if (this.interTaskDelayMs !== undefined) {
      return Math.max(0, this.interTaskDelayMs);
    }
    return 2000 + Math.floor(Math.random() * 1001);
  }

  private async waitInterTaskCooldown(task: InternalTask): Promise<void> {
    if (this.lastBrowserClosedAt <= 0) {
      return;
    }
    const targetDelay = this.getCooldownDurationMs();
    const elapsed = Date.now() - this.lastBrowserClosedAt;
    const remaining = targetDelay - elapsed;
    if (remaining <= 0) {
      return;
    }

    this.setTaskState(task, {
      stepMessage: `防风控间隔等待 ${(remaining / 1000).toFixed(1)} 秒后启动下一个 Edge 实例...`,
      logLevel: 'info',
      logMessage: `上一个浏览器刚关闭，等待 ${(remaining / 1000).toFixed(1)} 秒缓冲间隔以防并发风控。`,
    });

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.cooldownAbort = null;
        resolve();
      }, remaining);

      this.cooldownAbort = () => {
        clearTimeout(timer);
        this.cooldownAbort = null;
        reject(new TaskCancelledError());
      };
    });
  }

  private async processQueue(): Promise<void> {
    while (!this.shuttingDown && this.queue.length > 0) {
      const nextTaskId = this.queue.shift();
      if (!nextTaskId) {
        continue;
      }
      const task = this.tasks.get(nextTaskId);
      if (!task || task.cancelled || task.dto.status === 'cancelled') {
        continue;
      }

      await this.executeTask(task);
    }
  }

  private async executeTask(task: InternalTask): Promise<void> {
    const db = this.getDatabase();
    const account = db.getAccountById(task.dto.accountId, { includeMembers: true });
    if (!account) {
      this.setTaskState(task, {
        status: 'failed',
        waitingReason: null,
        stepMessage: '目标账号已被删除，无法执行任务',
        logLevel: 'error',
        logMessage: `执行前检查失败：账号 ${task.dto.accountId} 不存在。`,
      });
      this.persistAuditLog(task);
      return;
    }

    // Refresh display metadata in case account alias/email changed while queued
    task.dto.accountAlias = account.alias || account.email;
    task.dto.accountEmail = account.email;
    task.dto.provider = account.provider;

    const adapter = this.adapters.get(account.provider);
    if (!adapter) {
      this.setTaskState(task, {
        status: 'failed',
        waitingReason: null,
        stepMessage: `未注册平台适配器: ${account.provider}`,
        logLevel: 'error',
        logMessage: `缺少 provider="${account.provider}" 的自动化适配器。`,
      });
      this.persistAuditLog(task);
      return;
    }

    if (this.activeAccountIds.has(account.id)) {
      this.setTaskState(task, {
        status: 'failed',
        waitingReason: null,
        stepMessage: '同一账号已存在运行中的 Edge 实例，已拒绝并发启动',
        logLevel: 'error',
        logMessage: `并发锁保护触发：账号 ${account.email} 正在运行其他浏览器任务。`,
      });
      this.persistAuditLog(task);
      return;
    }

    const active: ActiveExecution = {
      taskId: task.dto.id,
      accountId: account.id,
      session: null,
      resolveUserWait: null,
      abortSleeps: new Set(),
    };

    this.activeAccountIds.add(account.id);
    this.activeExecution = active;

    let sessionOpened = false;
    let detachUnexpectedClose: (() => void) | null = null;

    try {
      this.setTaskState(task, {
        status: 'running',
        waitingReason: null,
        stepMessage: '准备启动隔离 Edge 浏览器环境...',
        logLevel: 'info',
        logMessage: `开始执行任务（${account.provider} / ${account.email}）。`,
      });

      if (task.cancelled || this.shuttingDown) {
        throw new TaskCancelledError();
      }

      // Enforce 2~3s cooldown between consecutive browser launches
      await this.waitInterTaskCooldown(task);

      if (task.cancelled || this.shuttingDown) {
        throw new TaskCancelledError();
      }

      const proxy = parseProxyConfig(account.proxyUrl);
      const maskedProxy = maskProxyUrl(account.proxyUrl);
      const profileDir = resolveProfileDir(account, db.profilesDir);

      this.setTaskState(task, {
        stepMessage: '正在启动专属隔离 Microsoft Edge 窗口...',
        logLevel: 'info',
        logMessage: maskedProxy
          ? `隔离目录：${profileDir}；独立代理：${maskedProxy}`
          : `隔离目录：${profileDir}；网络：继承系统代理/TUN`,
      });

      const session = this.sessionLauncher
        ? await this.sessionLauncher(account, profileDir, proxy)
        : await launchEdgePersistentSession(profileDir, proxy, this.edgeExecutablePath);

      active.session = session;
      sessionOpened = true;

      if (task.cancelled || this.shuttingDown) {
        throw new TaskCancelledError();
      }

      detachUnexpectedClose = session.onUnexpectedClose(() => {
        if (active.resolveUserWait) {
          const resolveWait = active.resolveUserWait;
          active.resolveUserWait = null;
          resolveWait('browser_closed');
        }
        for (const abortSleep of [...active.abortSleeps]) {
          abortSleep();
        }
      });

      const secrets = db.getAccountSecretsById(account.id);
      const ctx = this.createExecutionContext(task, account, secrets, db, session, active);

      let result: AdapterActionResult;
      switch (task.payload.action) {
        case 'open_login':
          result = await adapter.openLogin(ctx);
          break;
        case 'sync_seats':
          result = await adapter.syncSeats(ctx);
          break;
        case 'invite_members':
          result = await adapter.inviteMembers(ctx, task.payload.invites);
          break;
        case 'revoke_invite':
          result = await adapter.revokeInvite(ctx, task.payload.memberEmail);
          break;
        case 'remove_member':
          result = await adapter.removeMember(ctx, task.payload.memberEmail);
          break;
      }

      if (task.cancelled || this.shuttingDown) {
        throw new TaskCancelledError();
      }

      if (result.sessionStatus !== undefined) {
        try {
          db.updateAccountSession(account.id, result.sessionStatus, result.syncedAt);
        } catch {
          // Account might have been removed concurrently
        }
      }

      this.setTaskState(task, {
        status: 'completed',
        waitingReason: null,
        stepMessage: result.summary,
        logLevel: 'success',
        logMessage: result.summary,
      });
      this.persistAuditLog(task, result.details);
    } catch (err) {
      if (task.cancelled || err instanceof TaskCancelledError) {
        const cancelMsg =
          err instanceof TaskCancelledError && err.message ? err.message : '任务已由用户取消';
        this.setTaskState(task, {
          status: 'cancelled',
          waitingReason: null,
          stepMessage: cancelMsg,
          logLevel: 'warn',
          logMessage: cancelMsg,
        });
        this.persistAuditLog(task);
      } else {
        const errorMessage = err instanceof Error ? err.message : String(err);
        if (err instanceof AuthRequiredError) {
          try {
            db.updateAccountSession(account.id, 'needs_auth');
          } catch {
            // Ignore DB update error
          }
        }
        const extraDetails =
          err instanceof PlatformOperationError && err.rawPlatformError
            ? `官方错误原文：${err.rawPlatformError}\n\n${formatLogsAsDetails(task.dto.logs)}`
            : undefined;

        this.setTaskState(task, {
          status: 'failed',
          waitingReason: null,
          stepMessage: errorMessage,
          logLevel: 'error',
          logMessage: `任务失败：${errorMessage}`,
        });
        this.persistAuditLog(task, extraDetails);
      }
    } finally {
      if (detachUnexpectedClose) {
        detachUnexpectedClose();
      }
      if (active.session) {
        await active.session.close();
      }
      if (sessionOpened) {
        this.lastBrowserClosedAt = Date.now();
      }
      this.activeAccountIds.delete(account.id);
      if (this.activeExecution === active) {
        this.activeExecution = null;
      }
    }
  }

  private createExecutionContext(
    task: InternalTask,
    account: AccountDTO,
    secrets: AccountSecrets | null,
    db: AppDatabase,
    session: BrowserSession,
    active: ActiveExecution,
  ): TaskExecutionContext {
    const isCancelled = () => task.cancelled || this.shuttingDown;

    const throwIfCancelled = () => {
      if (isCancelled()) {
        throw new TaskCancelledError();
      }
    };

    const log = (level: AutomationLogLevel, message: string) => {
      this.appendLog(task, level, message);
      this.emitTaskUpdate(task);
    };

    const setStep = (stepMessage: string, level: AutomationLogLevel = 'info') => {
      if (isCancelled()) {
        return;
      }
      this.setTaskState(task, {
        stepMessage,
        logLevel: level,
        logMessage: stepMessage,
      });
    };

    const sleep = async (ms: number): Promise<void> => {
      throwIfCancelled();
      if (ms <= 0) {
        return;
      }
      await new Promise<void>((resolve, reject) => {
        const abort = () => {
          clearTimeout(timer);
          active.abortSleeps.delete(abort);
          reject(new TaskCancelledError());
        };
        const timer = setTimeout(() => {
          active.abortSleeps.delete(abort);
          resolve();
        }, ms);
        active.abortSleeps.add(abort);
      });
      throwIfCancelled();
    };

    const waitForUser = async (
      reason: string,
      options: { markNeedsAuth?: boolean } = {},
    ): Promise<void> => {
      throwIfCancelled();

      if (options.markNeedsAuth) {
        try {
          db.updateAccountSession(account.id, 'needs_auth');
        } catch {
          // Ignore DB update errors
        }
      }

      try {
        const livePage = await session.getPage();
        await livePage.bringToFront();
      } catch {
        // Best-effort bringToFront
      }

      this.setTaskState(task, {
        status: 'waiting_user',
        waitingReason: reason,
        stepMessage: reason,
        logLevel: 'warn',
        logMessage: `等待人工操作：${reason}`,
      });

      const outcome = await new Promise<UserWaitOutcome>((resolve) => {
        if (isCancelled()) {
          resolve('cancel');
          return;
        }
        active.resolveUserWait = resolve;
      });

      active.resolveUserWait = null;

      if (outcome === 'cancel' || isCancelled()) {
        throw new TaskCancelledError('任务已由用户取消');
      }
      if (outcome === 'browser_closed') {
        throw new TaskCancelledError('Edge 浏览器窗口已被手动关闭，任务终止');
      }
    };

    return {
      taskId: task.dto.id,
      account,
      secrets,
      db,
      context: session.context,
      getPage: () => session.getPage(),
      isCancelled,
      throwIfCancelled,
      log,
      setStep,
      waitForUser,
      sleep,
    };
  }
}
