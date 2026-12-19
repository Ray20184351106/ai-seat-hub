import type {
  AutomationSseEvent,
  AutomationTaskDTO,
  BatchInviteItem,
} from '../../shared/types.js';
import {
  AuthRequiredError,
  BrowserAutomationManager,
  PlatformOperationError,
  TaskCancelledError,
  detectEdgeExecutablePath,
  isEdgeAvailable,
  launchEdgePersistentSession,
  maskProxyUrl,
  parseProxyConfig,
  resolveProfileDir,
  type AdapterActionResult,
  type BrowserManagerOptions,
  type BrowserSession,
  type BrowserSessionLauncher,
  type ProviderAdapter,
  type ProxyConfig,
  type TaskExecutionContext,
} from './browserManager.js';
import { chatgptTeamAdapter } from './chatgptTeamAdapter.js';
import { googleFamilyAdapter } from './googleFamilyAdapter.js';

export interface AutomationService {
  getTasks(): AutomationTaskDTO[];
  getTask(taskId: string): AutomationTaskDTO | undefined;
  subscribe(listener: (event: AutomationSseEvent) => void): () => void;
  enqueueOpenLogin(accountId: string): AutomationTaskDTO;
  enqueueSyncSeats(accountIds: string[]): AutomationTaskDTO[];
  enqueueInviteMembers(
    accountId: string,
    invites: BatchInviteItem[],
  ): AutomationTaskDTO;
  enqueueRevokeInvite(accountId: string, memberEmail: string): AutomationTaskDTO;
  enqueueRemoveMember(accountId: string, memberEmail: string): AutomationTaskDTO;
  continueTask(taskId: string): boolean;
  cancelTask(taskId: string): boolean;
  shutdown(): Promise<void>;
}

const defaultManager = new BrowserAutomationManager({
  adapters: {
    chatgpt: chatgptTeamAdapter,
    gemini: googleFamilyAdapter,
  },
});

export const automationService: AutomationService = {
  getTasks: () => defaultManager.getTasks(),
  getTask: (taskId: string) => defaultManager.getTask(taskId),
  subscribe: (listener: (event: AutomationSseEvent) => void) =>
    defaultManager.subscribe(listener),
  enqueueOpenLogin: (accountId: string) => defaultManager.enqueueOpenLogin(accountId),
  enqueueSyncSeats: (accountIds: string[]) => defaultManager.enqueueSyncSeats(accountIds),
  enqueueInviteMembers: (accountId: string, invites: BatchInviteItem[]) =>
    defaultManager.enqueueInviteMembers(accountId, invites),
  enqueueRevokeInvite: (accountId: string, memberEmail: string) =>
    defaultManager.enqueueRevokeInvite(accountId, memberEmail),
  enqueueRemoveMember: (accountId: string, memberEmail: string) =>
    defaultManager.enqueueRemoveMember(accountId, memberEmail),
  continueTask: (taskId: string) => defaultManager.continueTask(taskId),
  cancelTask: (taskId: string) => defaultManager.cancelTask(taskId),
  shutdown: () => defaultManager.shutdown(),
};

export {
  AuthRequiredError,
  BrowserAutomationManager,
  PlatformOperationError,
  TaskCancelledError,
  chatgptTeamAdapter,
  detectEdgeExecutablePath,
  googleFamilyAdapter,
  isEdgeAvailable,
  launchEdgePersistentSession,
  maskProxyUrl,
  parseProxyConfig,
  resolveProfileDir,
};

export type {
  AdapterActionResult,
  AutomationSseEvent,
  AutomationTaskDTO,
  BatchInviteItem,
  BrowserManagerOptions,
  BrowserSession,
  BrowserSessionLauncher,
  ProviderAdapter,
  ProxyConfig,
  TaskExecutionContext,
};
