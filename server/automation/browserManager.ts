import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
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
} from '../../shared/types.js';
import { getDb, type AppDatabase } from '../db/database.js';

export interface ProxyConfig {
  server: string;
  username?: string;
  password?: string;
  bypass?: string;
}

export interface BrowserExecutableInfo {
  kind: 'chrome' | 'edge';
  name: 'Google Chrome' | 'Microsoft Edge';
  executablePath: string;
}

export interface BrowserLaunchPlan {
  targetUrl: string;
  stepMessage: string;
  completedSummary: string;
  guidanceLog: string;
}

export interface ProviderDirectAdapter {
  readonly provider: Provider;
  buildOpenLoginPlan(account: AccountDTO, browser: BrowserExecutableInfo): BrowserLaunchPlan;
  buildSyncSeatsPlan(account: AccountDTO, browser: BrowserExecutableInfo): BrowserLaunchPlan;
  buildInviteMembersPlan(
    account: AccountDTO,
    invites: BatchInviteItem[],
    browser: BrowserExecutableInfo,
  ): BrowserLaunchPlan;
  buildRevokeInvitePlan(
    account: AccountDTO,
    memberEmail: string,
    browser: BrowserExecutableInfo,
  ): BrowserLaunchPlan;
  buildRemoveMemberPlan(
    account: AccountDTO,
    memberEmail: string,
    browser: BrowserExecutableInfo,
  ): BrowserLaunchPlan;
}

export interface DetachedLaunchRequest {
  browser: BrowserExecutableInfo;
  profileDir: string;
  targetUrl: string;
  args: string[];
  proxy?: ProxyConfig;
  account: AccountDTO;
}

export type BrowserProcessLauncher = (request: DetachedLaunchRequest) => Promise<void>;

export interface BrowserManagerOptions {
  db?: AppDatabase;
  /** Inter-task launch spacing in ms for batch operations. Defaults to 1200ms. */
  interTaskDelayMs?: number;
  browserExecutablePath?: string;
  extensionDir?: string;
  maxRetainedTasks?: number;
  processLauncher?: BrowserProcessLauncher;
  browserDetector?: (customPath?: string) => BrowserExecutableInfo | null;
  adapters?: Partial<Record<Provider, ProviderDirectAdapter>>;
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

const CHROME_REGISTRY_KEYS = [
  'HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\chrome.exe',
  'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\chrome.exe',
];

const DEFAULT_CHROME_SYSTEM_PATHS = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
];

const DEFAULT_EDGE_CANDIDATE_PATHS = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
];

const DEFAULT_INTER_TASK_DELAY_MS = 1200;
const MAX_LOGS_PER_TASK = 200;

function expandWindowsEnvVars(raw: string): string {
  return raw.replace(/%([^%]+)%/g, (_full, varName: string) => process.env[varName] ?? `%${varName}%`);
}

function queryWindowsRegistryDefaultValue(registryKey: string): string | null {
  if (process.platform !== 'win32') {
    return null;
  }
  try {
    const output = execFileSync('reg.exe', ['query', registryKey, '/ve'], {
      encoding: 'utf8',
      timeout: 2000,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const match = /REG_(?:EXPAND_SZ|SZ)\s+(.+)$/m.exec(output);
    if (!match || !match[1]) {
      return null;
    }
    const cleaned = match[1].trim().replace(/^"(.*)"$/, '$1');
    return cleaned ? expandWindowsEnvVars(cleaned) : null;
  } catch {
    return null;
  }
}

function fileExistsSafe(filePath: string | null | undefined): filePath is string {
  if (!filePath || filePath.trim().length === 0) {
    return false;
  }
  try {
    return fs.existsSync(filePath.trim());
  } catch {
    return false;
  }
}

function inferBrowserInfoFromPath(executablePath: string): BrowserExecutableInfo {
  const base = path.basename(executablePath).toLowerCase();
  if (base.includes('msedge')) {
    return {
      kind: 'edge',
      name: 'Microsoft Edge',
      executablePath,
    };
  }
  return {
    kind: 'chrome',
    name: 'Google Chrome',
    executablePath,
  };
}

/**
 * Detects installed Google Chrome executable path on Windows.
 * Priority:
 *   1. customPath / CHROME_EXECUTABLE_PATH / BROWSER_EXECUTABLE_PATH (when not msedge)
 *   2. Windows Registry HKCU / HKLM App Paths\chrome.exe
 *   3. %LOCALAPPDATA%\Google\Chrome\Bin\chrome.exe, Application\chrome.exe, Program Files paths
 */
export function detectChromeExecutablePath(customPath?: string): string | null {
  const envCandidates: Array<string | undefined> = [
    customPath,
    process.env.CHROME_EXECUTABLE_PATH,
    process.env.BROWSER_EXECUTABLE_PATH,
  ];
  for (const candidate of envCandidates) {
    if (
      fileExistsSafe(candidate) &&
      !path.basename(candidate.trim()).toLowerCase().includes('msedge')
    ) {
      return candidate.trim();
    }
  }

  for (const regKey of CHROME_REGISTRY_KEYS) {
    const regPath = queryWindowsRegistryDefaultValue(regKey);
    if (fileExistsSafe(regPath)) {
      return regPath.trim();
    }
  }

  const fileCandidates: string[] = [];
  if (process.env.LOCALAPPDATA) {
    fileCandidates.push(
      path.join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'Bin', 'chrome.exe'),
      path.join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    );
  }
  fileCandidates.push(...DEFAULT_CHROME_SYSTEM_PATHS);

  for (const candidate of fileCandidates) {
    if (fileExistsSafe(candidate)) {
      return candidate;
    }
  }

  return null;
}

export function isChromeAvailable(customPath?: string): boolean {
  return detectChromeExecutablePath(customPath) !== null;
}

/**
 * Detects Microsoft Edge executable path on Windows (fallback & backward compatibility).
 */
export function detectEdgeExecutablePath(customPath?: string): string | null {
  const candidates: Array<string | undefined> = [
    customPath,
    process.env.EDGE_EXECUTABLE_PATH,
    ...DEFAULT_EDGE_CANDIDATE_PATHS,
    process.env.LOCALAPPDATA
      ? path.join(process.env.LOCALAPPDATA, 'Microsoft', 'Edge', 'Application', 'msedge.exe')
      : undefined,
  ];

  for (const candidate of candidates) {
    if (fileExistsSafe(candidate)) {
      return candidate.trim();
    }
  }
  return null;
}

export function isEdgeAvailable(customPath?: string): boolean {
  return detectEdgeExecutablePath(customPath) !== null;
}

/**
 * Detects the best available user desktop browser (Google Chrome first, Microsoft Edge fallback).
 */
export function detectBrowserExecutable(customPath?: string): BrowserExecutableInfo | null {
  if (fileExistsSafe(customPath)) {
    return inferBrowserInfoFromPath(customPath.trim());
  }
  if (fileExistsSafe(process.env.CHROME_EXECUTABLE_PATH)) {
    return inferBrowserInfoFromPath(process.env.CHROME_EXECUTABLE_PATH.trim());
  }
  if (fileExistsSafe(process.env.BROWSER_EXECUTABLE_PATH)) {
    return inferBrowserInfoFromPath(process.env.BROWSER_EXECUTABLE_PATH.trim());
  }

  const chromePath = detectChromeExecutablePath();
  if (chromePath) {
    return {
      kind: 'chrome',
      name: 'Google Chrome',
      executablePath: chromePath,
    };
  }

  const edgePath = detectEdgeExecutablePath();
  if (edgePath) {
    return {
      kind: 'edge',
      name: 'Microsoft Edge',
      executablePath: edgePath,
    };
  }

  return null;
}

/**
 * Parses an account-level proxy URL into a normalized ProxyConfig.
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
 * Resolves an account's isolated browser user-data directory.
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
 * Resolves the local unpacked Chrome extension directory (`<projectRoot>/extension`)
 * by walking upward from `import.meta.url` to find `package.json`, independent of `process.cwd()`.
 */
export function resolveExtensionDir(): string {
  let current = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 8; i += 1) {
    if (fs.existsSync(path.join(current, 'package.json'))) {
      return path.join(current, 'extension');
    }
    const parent = path.dirname(current);
    if (parent === current) {
      break;
    }
    current = parent;
  }
  return path.resolve(process.cwd(), 'extension');
}

function normalizePathForCompare(rawPath: string): string {
  return path.resolve(rawPath).replace(/[\\/]+$/, '').toLowerCase();
}

/**
 * Read-only check determining whether the local unpacked sync extension (`extensionDir`)
 * is already installed and enabled in a given Chrome/Edge profile directory.
 * Inspects `Default/Secure Preferences` first, falling back to `Default/Preferences`.
 */
export function isSyncExtensionInstalledInProfile(
  profileDir: string,
  extensionDir: string = resolveExtensionDir(),
): boolean {
  if (!profileDir || !extensionDir) {
    return false;
  }
  const targetNormalized = normalizePathForCompare(extensionDir);
  const candidateFiles = [
    path.join(profileDir, 'Default', 'Secure Preferences'),
    path.join(profileDir, 'Default', 'Preferences'),
  ];

  for (const prefPath of candidateFiles) {
    try {
      if (!fs.existsSync(prefPath)) {
        continue;
      }
      const raw = fs.readFileSync(prefPath, 'utf8');
      const parsed = JSON.parse(raw) as {
        extensions?: {
          settings?: Record<string, { path?: unknown; state?: unknown }>;
        };
      };
      const settings = parsed?.extensions?.settings;
      if (!settings || typeof settings !== 'object') {
        continue;
      }

      for (const entry of Object.values(settings)) {
        if (!entry || typeof entry !== 'object' || typeof entry.path !== 'string') {
          continue;
        }
        const entryPath = entry.path.trim();
        if (!entryPath) {
          continue;
        }
        if (normalizePathForCompare(entryPath) === targetNormalized) {
          // Chrome stores `state: 0` for explicitly disabled extensions and `1` for enabled.
          return entry.state !== 0;
        }
      }
    } catch {
      // Missing file or unreadable/malformed JSON safely falls through
    }
  }

  return false;
}

/**
 * Builds clean, standard user-mode browser CLI arguments:
 * - Zero automation flags (`--enable-automation`), zero `--no-sandbox`, zero remote debugging port.
 * - Strict per-account `--user-data-dir` profile isolation.
 * - Optional `--proxy-server` (without embedding credentials) or system proxy/TUN inheritance.
 * - Optional `extraUrls` opened as additional tabs alongside `targetUrl` (e.g. `chrome://extensions`).
 */
export function buildBrowserLaunchArgs(
  profileDir: string,
  targetUrl: string,
  proxy?: ProxyConfig,
  extraUrls?: string[],
): string[] {
  const args: string[] = [
    `--user-data-dir=${profileDir}`,
    '--no-first-run',
    '--no-default-browser-check',
  ];

  if (proxy?.server) {
    args.push(`--proxy-server=${proxy.server}`);
  }

  args.push(targetUrl);
  if (Array.isArray(extraUrls)) {
    for (const extra of extraUrls) {
      const trimmed = typeof extra === 'string' ? extra.trim() : '';
      if (trimmed) {
        args.push(trimmed);
      }
    }
  }
  return args;
}

/**
 * Spawns a normal detached user browser window with isolated profile directory.
 */
export async function launchDetachedBrowser(request: DetachedLaunchRequest): Promise<void> {
  fs.mkdirSync(request.profileDir, { recursive: true });

  await new Promise<void>((resolve, reject) => {
    const child = spawn(request.browser.executablePath, request.args, {
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
    });

    let settled = false;
    const cleanup = () => {
      child.off('error', onError);
      child.off('spawn', onSpawn);
    };
    const onError = (err: Error) => {
      if (!settled) {
        settled = true;
        cleanup();
        reject(new Error(`启动 ${request.browser.name} 失败：${err.message}`));
      }
    };
    const onSpawn = () => {
      if (!settled) {
        settled = true;
        cleanup();
        child.unref();
        resolve();
      }
    };

    child.once('error', onError);
    child.once('spawn', onSpawn);
  });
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
  private readonly interTaskDelayMs: number;
  private readonly browserExecutablePath?: string;
  private readonly customExtensionDir?: string;
  private readonly maxRetainedTasks: number;
  private readonly processLauncher: BrowserProcessLauncher;
  private readonly browserDetector: (customPath?: string) => BrowserExecutableInfo | null;
  private readonly adapters = new Map<Provider, ProviderDirectAdapter>();

  private readonly tasks = new Map<string, InternalTask>();
  private readonly taskOrder: string[] = [];
  private readonly queue: string[] = [];
  private readonly listeners = new Set<(event: AutomationSseEvent) => void>();

  private activeTaskId: string | null = null;
  private queueLoopPromise: Promise<void> | null = null;
  private lastLaunchedAt = 0;
  private shuttingDown = false;
  private cooldownAbort: (() => void) | null = null;

  constructor(options: BrowserManagerOptions = {}) {
    this.customDb = options.db;
    this.interTaskDelayMs = Math.max(0, options.interTaskDelayMs ?? DEFAULT_INTER_TASK_DELAY_MS);
    this.browserExecutablePath = options.browserExecutablePath;
    this.customExtensionDir = options.extensionDir;
    this.maxRetainedTasks = Math.max(20, options.maxRetainedTasks ?? 100);
    this.processLauncher = options.processLauncher ?? launchDetachedBrowser;
    this.browserDetector = options.browserDetector ?? detectBrowserExecutable;

    if (options.adapters) {
      for (const [provider, adapter] of Object.entries(options.adapters)) {
        if (adapter) {
          this.adapters.set(provider as Provider, adapter);
        }
      }
    }
  }

  public registerAdapter(adapter: ProviderDirectAdapter): void {
    this.adapters.set(adapter.provider, adapter);
  }

  private getDatabase(): AppDatabase {
    return this.customDb ?? getDb();
  }

  private getExtensionDir(): string {
    return this.customExtensionDir ? path.resolve(this.customExtensionDir) : resolveExtensionDir();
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
        // Never allow a faulty SSE subscriber to break the launcher queue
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
      throw new Error('浏览器直达服务正在关闭，无法提交新任务');
    }

    const db = this.getDatabase();
    const account = db.getAccountById(accountId, { includeMembers: false });
    if (!account) {
      throw new Error(`账号不存在: ${accountId}`);
    }

    const profileDir = resolveProfileDir(account, db.profilesDir);
    const extensionDir = this.getExtensionDir();
    const needsExtensionSetup = !isSyncExtensionInstalledInProfile(profileDir, extensionDir);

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
          message: `${initialStep}（队列位置：${this.queue.length + (this.activeTaskId ? 2 : 1)}）`,
        },
      ],
      targetEmails: [...targetEmails],
      needsExtensionSetup,
      extensionDir,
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
      '已入队：准备打开专属独立 Chrome 窗口直达官网首页',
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
      throw new Error('请至少选择一个需要打开核对的账号');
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
        '已入队：准备顺序打开专属独立 Chrome 直达官方成员页核对',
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
      `已入队：准备打开专属独立 Chrome 直达成员页邀请 ${emails.length} 个邮箱`,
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
      `已入队：准备打开专属独立 Chrome 直达成员页撤回 ${trimmedEmail} 的邀请`,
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
      `已入队：准备打开专属独立 Chrome 直达成员页移除 ${trimmedEmail}`,
    );
  }

  public continueTask(_taskId: string): boolean {
    // Plain Chrome direct-launch mode completes immediately without waiting_user suspension.
    return false;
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
        logMessage: '任务在排队等待启动前已被取消。',
      });
      this.persistAuditLog(task);
      return true;
    }

    this.setTaskState(task, {
      status: 'cancelled',
      waitingReason: null,
      stepMessage: '任务已由用户取消',
      logLevel: 'warn',
      logMessage: '收到取消指令，终止本次窗口直达任务。',
    });

    if (this.activeTaskId === taskId && this.cooldownAbort) {
      this.cooldownAbort();
    }

    return true;
  }

  public async shutdown(): Promise<void> {
    this.shuttingDown = true;

    if (this.cooldownAbort) {
      this.cooldownAbort();
    }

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
          logMessage: '服务正在关闭，自动取消排队中的直达任务。',
        });
        this.persistAuditLog(task);
      }
    }

    if (this.activeTaskId) {
      this.cancelTask(this.activeTaskId);
    }

    if (this.queueLoopPromise) {
      let timer: ReturnType<typeof setTimeout> | null = null;
      await Promise.race([
        this.queueLoopPromise,
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, 3000);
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

  private async waitInterTaskSpacing(task: InternalTask): Promise<void> {
    if (this.lastLaunchedAt <= 0 || this.interTaskDelayMs <= 0) {
      return;
    }
    const elapsed = Date.now() - this.lastLaunchedAt;
    const remaining = this.interTaskDelayMs - elapsed;
    if (remaining <= 0) {
      return;
    }

    this.setTaskState(task, {
      stepMessage: `间隔等待 ${(remaining / 1000).toFixed(1)} 秒后打开下一个独立浏览器窗口...`,
      logLevel: 'info',
      logMessage: `批量直达缓冲：等待 ${(remaining / 1000).toFixed(1)} 秒避免同时弹出过多窗口。`,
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

  private resolveLaunchPlan(
    adapter: ProviderDirectAdapter,
    account: AccountDTO,
    payload: TaskPayload,
    browser: BrowserExecutableInfo,
  ): BrowserLaunchPlan {
    switch (payload.action) {
      case 'open_login':
        return adapter.buildOpenLoginPlan(account, browser);
      case 'sync_seats':
        return adapter.buildSyncSeatsPlan(account, browser);
      case 'invite_members':
        return adapter.buildInviteMembersPlan(account, payload.invites, browser);
      case 'revoke_invite':
        return adapter.buildRevokeInvitePlan(account, payload.memberEmail, browser);
      case 'remove_member':
        return adapter.buildRemoveMemberPlan(account, payload.memberEmail, browser);
    }
  }

  private async executeTask(task: InternalTask): Promise<void> {
    const db = this.getDatabase();
    const account = db.getAccountById(task.dto.accountId, { includeMembers: false });
    if (!account) {
      this.setTaskState(task, {
        status: 'failed',
        waitingReason: null,
        stepMessage: '目标账号已被删除，无法打开专属浏览器窗口',
        logLevel: 'error',
        logMessage: `执行前检查失败：账号 ${task.dto.accountId} 不存在。`,
      });
      this.persistAuditLog(task);
      return;
    }

    task.dto.accountAlias = account.alias || account.email;
    task.dto.accountEmail = account.email;
    task.dto.provider = account.provider;

    const adapter = this.adapters.get(account.provider);
    if (!adapter) {
      this.setTaskState(task, {
        status: 'failed',
        waitingReason: null,
        stepMessage: `未注册平台直达适配器: ${account.provider}`,
        logLevel: 'error',
        logMessage: `缺少 provider="${account.provider}" 的直达 URL 映射适配器。`,
      });
      this.persistAuditLog(task);
      return;
    }

    this.activeTaskId = task.dto.id;

    try {
      this.setTaskState(task, {
        status: 'running',
        waitingReason: null,
        stepMessage: '正在检测本机独立 Google Chrome 环境...',
        logLevel: 'info',
        logMessage: `开始处理直达任务（${account.provider} / ${account.email}）。`,
      });

      if (task.cancelled || this.shuttingDown) {
        throw new TaskCancelledError();
      }

      await this.waitInterTaskSpacing(task);

      if (task.cancelled || this.shuttingDown) {
        throw new TaskCancelledError();
      }

      const browser = this.browserDetector(this.browserExecutablePath);
      if (!browser) {
        throw new Error(
          '未在本机检测到可用的 Google Chrome 或 Microsoft Edge，请先安装 Google Chrome 或配置 CHROME_EXECUTABLE_PATH 环境变量。',
        );
      }

      const proxy = parseProxyConfig(account.proxyUrl);
      const maskedProxy = maskProxyUrl(account.proxyUrl);
      const profileDir = resolveProfileDir(account, db.profilesDir);
      const extensionDir = this.getExtensionDir();
      const needsExtensionSetup = !isSyncExtensionInstalledInProfile(profileDir, extensionDir);
      task.dto.needsExtensionSetup = needsExtensionSetup;
      task.dto.extensionDir = extensionDir;

      const plan = this.resolveLaunchPlan(adapter, account, task.payload, browser);
      const extensionsPageUrl =
        browser.kind === 'edge' ? 'edge://extensions' : 'chrome://extensions';
      const extraUrls = needsExtensionSetup ? [extensionsPageUrl] : undefined;
      const launchArgs = buildBrowserLaunchArgs(profileDir, plan.targetUrl, proxy, extraUrls);

      const proxySummary = maskedProxy ? `独立代理 ${maskedProxy}` : '继承系统代理/TUN';
      this.appendLog(
        task,
        'info',
        `浏览器：${browser.name}（${browser.executablePath}）；隔离目录：${profileDir}；网络：${proxySummary}；目标网址：${plan.targetUrl}`,
      );

      if (needsExtensionSetup) {
        this.appendLog(
          task,
          'info',
          `检测到该账号独立目录尚未加载同步插件，已同屏打开 ${extensionsPageUrl}，粘贴路径（${extensionDir}）加载一次后该号永久生效`,
        );
      }

      if (proxy && (proxy.username || proxy.password)) {
        this.appendLog(
          task,
          'warn',
          'Chrome 命令行代理不支持自动填充认证密码，首次访问时请在弹窗输入或改用本机无认证本地代理端口',
        );
      }

      this.setTaskState(task, {
        stepMessage: plan.stepMessage,
      });

      await this.processLauncher({
        browser,
        profileDir,
        targetUrl: plan.targetUrl,
        args: launchArgs,
        proxy,
        account,
      });

      this.lastLaunchedAt = Date.now();

      if (task.cancelled || this.shuttingDown) {
        throw new TaskCancelledError();
      }

      const now = new Date().toISOString();
      try {
        db.updateAccountSession(account.id, 'ready', now);
      } catch {
        // Account might have been removed concurrently
      }

      this.appendLog(task, 'info', plan.guidanceLog);
      this.setTaskState(task, {
        status: 'completed',
        waitingReason: null,
        stepMessage: plan.completedSummary,
        logLevel: 'success',
        logMessage: plan.completedSummary,
      });
      this.persistAuditLog(task);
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
        this.setTaskState(task, {
          status: 'failed',
          waitingReason: null,
          stepMessage: errorMessage,
          logLevel: 'error',
          logMessage: `启动独立浏览器失败：${errorMessage}`,
        });
        this.persistAuditLog(task);
      }
    } finally {
      if (this.activeTaskId === task.dto.id) {
        this.activeTaskId = null;
      }
    }
  }
}
