import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  AutomationSseEvent,
  ExtensionCommandDTO,
  ExtensionCommandStatus,
  ExtensionCommandType,
  ExtensionRecentSyncDTO,
  ExtensionStatusDTO,
  Provider,
} from '../../shared/types.js';

const HEARTBEAT_TTL_MS = 45_000;
const MAX_COMMANDS = 50;
const MAX_RECENT_SYNCS = 20;
const COMMAND_TTL_MS = 24 * 60 * 60 * 1000;

export interface EnqueueExtensionCommandInput {
  accountId: string;
  accountEmail: string;
  accountAlias: string;
  provider: Provider;
  type: ExtensionCommandType;
  targetEmails: string[];
  note?: string | null;
}

export interface ExtensionCommandFilters {
  accountId?: string;
  provider?: Provider;
  status?: ExtensionCommandStatus | 'all';
}

export interface HeartbeatInput {
  version?: string | null;
  boundAccountId?: string | null;
  pageUrl?: string | null;
}

function resolveExtensionDir(): string {
  let current = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 8; i += 1) {
    if (fs.existsSync(path.join(current, 'package.json'))) {
      return path.resolve(current, 'extension');
    }
    const parent = path.dirname(current);
    if (parent === current) {
      break;
    }
    current = parent;
  }
  return path.resolve(process.cwd(), 'extension');
}

function cloneCommand(cmd: ExtensionCommandDTO): ExtensionCommandDTO {
  return {
    ...cmd,
    targetEmails: [...cmd.targetEmails],
  };
}

function cloneRecentSync(entry: ExtensionRecentSyncDTO): ExtensionRecentSyncDTO {
  return { ...entry };
}

function deduplicateEmails(emails: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of emails) {
    if (typeof raw !== 'string') {
      continue;
    }
    const trimmed = raw.trim();
    if (!trimmed) {
      continue;
    }
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(trimmed);
    }
  }
  return result;
}

const extensionDir = resolveExtensionDir();
let lastHeartbeatAt: string | null = null;
let lastHeartbeatMs: number | null = null;
let extensionVersion: string | null = null;

const commands: ExtensionCommandDTO[] = [];
const recentSyncs: ExtensionRecentSyncDTO[] = [];
const listeners = new Set<(event: AutomationSseEvent) => void>();

function emitExtensionEvent(event: AutomationSseEvent): void {
  for (const listener of Array.from(listeners)) {
    try {
      listener(event);
    } catch {
      // Ignore faulty listener so other SSE clients stay unaffected
    }
  }
}

function pruneCommands(nowMs: number = Date.now()): void {
  const cutoffMs = nowMs - COMMAND_TTL_MS;
  for (let i = commands.length - 1; i >= 0; i -= 1) {
    const createdMs = Date.parse(commands[i].createdAt);
    if (Number.isFinite(createdMs) && createdMs < cutoffMs) {
      commands.splice(i, 1);
    }
  }
  if (commands.length > MAX_COMMANDS) {
    commands.length = MAX_COMMANDS;
  }
}

export function getExtensionDir(): string {
  return extensionDir;
}

export function isExtensionConnected(nowMs: number = Date.now()): boolean {
  return lastHeartbeatMs !== null && nowMs - lastHeartbeatMs <= HEARTBEAT_TTL_MS;
}

export function recordExtensionHeartbeat(input: HeartbeatInput = {}): {
  serverTime: string;
  pendingCommandsCount: number;
} {
  const nowMs = Date.now();
  const serverTime = new Date(nowMs).toISOString();
  lastHeartbeatMs = nowMs;
  lastHeartbeatAt = serverTime;

  if (typeof input.version === 'string' && input.version.trim().length > 0) {
    extensionVersion = input.version.trim();
  }

  pruneCommands(nowMs);
  const pendingCommandsCount = commands.filter((cmd) => cmd.status === 'pending').length;

  emitExtensionEvent({
    type: 'extension_heartbeat',
    payload: {
      connected: true,
      lastHeartbeatAt: serverTime,
      extensionVersion,
    },
  });

  return {
    serverTime,
    pendingCommandsCount,
  };
}

export function enqueueExtensionCommand(input: EnqueueExtensionCommandInput): ExtensionCommandDTO {
  const nowMs = Date.now();
  const now = new Date(nowMs).toISOString();
  pruneCommands(nowMs);

  const cmd: ExtensionCommandDTO = {
    id: crypto.randomUUID(),
    accountId: input.accountId,
    accountEmail: input.accountEmail,
    accountAlias: input.accountAlias,
    provider: input.provider,
    type: input.type,
    targetEmails: deduplicateEmails(input.targetEmails),
    status: 'pending',
    note:
      typeof input.note === 'string' && input.note.trim().length > 0 ? input.note.trim() : null,
    createdAt: now,
    updatedAt: now,
  };

  commands.unshift(cmd);
  if (commands.length > MAX_COMMANDS) {
    commands.length = MAX_COMMANDS;
  }

  const snapshot = cloneCommand(cmd);
  emitExtensionEvent({ type: 'extension_command', payload: snapshot });
  return snapshot;
}

export function listExtensionCommands(
  filters: ExtensionCommandFilters = {},
): ExtensionCommandDTO[] {
  pruneCommands();
  const statusFilter = filters.status ?? 'pending';

  return commands
    .filter((cmd) => {
      if (filters.accountId && cmd.accountId !== filters.accountId) {
        return false;
      }
      if (filters.provider && cmd.provider !== filters.provider) {
        return false;
      }
      if (statusFilter !== 'all' && cmd.status !== statusFilter) {
        return false;
      }
      return true;
    })
    .map(cloneCommand);
}

export function ackExtensionCommand(
  commandId: string,
  status: 'delivered' | 'completed' | 'dismissed',
  note?: string | null,
): ExtensionCommandDTO | null {
  pruneCommands();
  const target = commands.find((cmd) => cmd.id === commandId);
  if (!target) {
    return null;
  }

  target.status = status;
  target.updatedAt = new Date().toISOString();
  if (note !== undefined) {
    target.note = typeof note === 'string' && note.trim().length > 0 ? note.trim() : null;
  }

  const snapshot = cloneCommand(target);
  emitExtensionEvent({ type: 'extension_command', payload: snapshot });
  return snapshot;
}

export function recordExtensionSync(entry: ExtensionRecentSyncDTO): ExtensionRecentSyncDTO {
  const copy = cloneRecentSync(entry);
  recentSyncs.unshift(copy);
  if (recentSyncs.length > MAX_RECENT_SYNCS) {
    recentSyncs.length = MAX_RECENT_SYNCS;
  }

  emitExtensionEvent({ type: 'extension_sync', payload: cloneRecentSync(copy) });
  return cloneRecentSync(copy);
}

export function getExtensionStatus(): ExtensionStatusDTO {
  const nowMs = Date.now();
  pruneCommands(nowMs);

  const pendingCommands = commands
    .filter((cmd) => cmd.status === 'pending')
    .map(cloneCommand);

  return {
    extensionDir,
    connected: isExtensionConnected(nowMs),
    lastHeartbeatAt,
    extensionVersion,
    pendingCommandsCount: pendingCommands.length,
    pendingCommands,
    recentSyncs: recentSyncs.map(cloneRecentSync),
  };
}

export function subscribeExtensionEvents(
  listener: (event: AutomationSseEvent) => void,
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
