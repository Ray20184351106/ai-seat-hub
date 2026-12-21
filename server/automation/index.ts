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
  buildBrowserLaunchArgs,
  detectBrowserExecutable,
  detectChromeExecutablePath,
  detectEdgeExecutablePath,
  isChromeAvailable,
  isEdgeAvailable,
  isSyncExtensionInstalledInProfile,
  launchDetachedBrowser,
  maskProxyUrl,
  parseProxyConfig,
  resolveExtensionDir,
  resolveProfileDir,
  type BrowserExecutableInfo,
  type BrowserLaunchPlan,
  type BrowserManagerOptions,
  type BrowserProcessLauncher,
  type DetachedLaunchRequest,
  type ProviderDirectAdapter,
  type ProxyConfig,
} from './browserManager.js';
import {
  CHATGPT_ADMIN_MEMBERS_URL,
  CHATGPT_HOME_URL,
  chatgptTeamAdapter,
  resolveChatGptTargetUrl,
} from './chatgptTeamAdapter.js';
import {
  GOOGLE_ACCOUNT_HOME_URL,
  GOOGLE_FAMILY_DETAILS_URL,
  googleFamilyAdapter,
  resolveGoogleTargetUrl,
} from './googleFamilyAdapter.js';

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
  CHATGPT_ADMIN_MEMBERS_URL,
  CHATGPT_HOME_URL,
  GOOGLE_ACCOUNT_HOME_URL,
  GOOGLE_FAMILY_DETAILS_URL,
  PlatformOperationError,
  TaskCancelledError,
  buildBrowserLaunchArgs,
  chatgptTeamAdapter,
  detectBrowserExecutable,
  detectChromeExecutablePath,
  detectEdgeExecutablePath,
  googleFamilyAdapter,
  isChromeAvailable,
  isEdgeAvailable,
  isSyncExtensionInstalledInProfile,
  launchDetachedBrowser,
  maskProxyUrl,
  parseProxyConfig,
  resolveChatGptTargetUrl,
  resolveExtensionDir,
  resolveGoogleTargetUrl,
  resolveProfileDir,
};

export type {
  AutomationSseEvent,
  AutomationTaskDTO,
  BatchInviteItem,
  BrowserExecutableInfo,
  BrowserLaunchPlan,
  BrowserManagerOptions,
  BrowserProcessLauncher,
  DetachedLaunchRequest,
  ProviderDirectAdapter,
  ProxyConfig,
};
