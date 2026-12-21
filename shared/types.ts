export type Provider = 'chatgpt' | 'gemini';

export type PlanType =
  | 'chatgpt_team'
  | 'chatgpt_plus'
  | 'chatgpt_pro'
  | 'chatgpt_free'
  | 'google_one_family'
  | 'gemini_standalone'
  | 'google_workspace';

export type AccountStatus = 'active' | 'expiring' | 'expired' | 'restricted';

export type SessionStatus = 'unknown' | 'ready' | 'needs_auth';

export type SeatRole = 'owner' | 'admin' | 'member';

export type SeatStatus = 'active' | 'pending' | 'removed';

export type SeatSourceMode = 'synced' | 'manual';

export interface SeatMemberDTO {
  id: string;
  accountId: string;
  memberEmail: string;
  role: SeatRole;
  seatStatus: SeatStatus;
  nickname: string;
  contactInfo: string;
  memberExpireAt: string | null;
  feeNote: string;
  invitedAt: string | null;
  joinedAt: string | null;
  sourceMode: SeatSourceMode;
  createdAt: string;
  updatedAt: string;
  // Optional parent account metadata populated on cross-fleet queries (/api/members)
  accountEmail?: string;
  accountAlias?: string;
  provider?: Provider;
  planType?: PlanType;
  accountExpireAt?: string | null;
}

export interface AccountDTO {
  id: string;
  provider: Provider;
  planType: PlanType;
  isSeatHost: boolean;
  email: string;
  alias: string;
  hasPassword: boolean;
  recoveryEmail: string | null;
  hasTotp: boolean;
  status: AccountStatus;
  expireAt: string | null;
  seatLimit: number;
  reservedSeats: number;
  preventOverage: boolean;
  proxyUrl: string | null;
  profileDir: string;
  sessionStatus: SessionStatus;
  lastSyncedAt: string | null;
  tags: string[];
  notes: string;
  createdAt: string;
  updatedAt: string;
  activeSeatCount: number;
  pendingSeatCount: number;
  freeSeatCount: number;
  members?: SeatMemberDTO[];
}

export interface CreateAccountInput {
  provider: Provider;
  planType: PlanType;
  isSeatHost?: boolean;
  email: string;
  alias?: string;
  password?: string | null;
  recoveryEmail?: string | null;
  totpSecret?: string | null;
  status?: AccountStatus;
  expireAt?: string | null;
  seatLimit?: number;
  reservedSeats?: number;
  preventOverage?: boolean;
  proxyUrl?: string | null;
  tags?: string[];
  notes?: string;
}

export interface UpdateAccountInput {
  provider?: Provider;
  planType?: PlanType;
  isSeatHost?: boolean;
  email?: string;
  alias?: string;
  /**
   * Leave undefined or empty string "" to preserve the existing stored password.
   * Pass null (or set clearPassword: true) to remove the stored password.
   */
  password?: string | null;
  clearPassword?: boolean;
  recoveryEmail?: string | null;
  /**
   * Leave undefined or empty string "" to preserve the existing stored TOTP secret.
   * Pass null (or set clearTotp: true) to remove the stored TOTP secret.
   */
  totpSecret?: string | null;
  clearTotp?: boolean;
  status?: AccountStatus;
  expireAt?: string | null;
  seatLimit?: number;
  reservedSeats?: number;
  preventOverage?: boolean;
  proxyUrl?: string | null;
  sessionStatus?: SessionStatus;
  lastSyncedAt?: string | null;
  tags?: string[];
  notes?: string;
}

export interface BatchAccountImportItemInput {
  email: string;
  password?: string | null;
  totpSecret?: string | null;
  recoveryEmail?: string | null;
  alias?: string | null;
  notes?: string | null;
  tags?: string[];
}

export interface BatchImportAccountsRequest {
  provider: Provider;
  planType: PlanType;
  seatLimit?: number;
  preventOverage?: boolean;
  expireAt?: string | null;
  proxyUrl?: string | null;
  tags?: string[];
  duplicateStrategy?: 'skip' | 'update';
  items: BatchAccountImportItemInput[];
}

export interface BatchImportAccountsResponse {
  createdCount: number;
  updatedCount: number;
  skippedCount: number;
  failedCount: number;
  errors: Array<{ index: number; email: string; reason: string }>;
}

export interface CreateSeatMemberInput {
  memberEmail: string;
  role?: SeatRole;
  seatStatus?: SeatStatus;
  nickname?: string;
  contactInfo?: string;
  memberExpireAt?: string | null;
  feeNote?: string;
  invitedAt?: string | null;
  joinedAt?: string | null;
  sourceMode?: SeatSourceMode;
}

export interface UpdateSeatMemberInput {
  role?: SeatRole;
  seatStatus?: SeatStatus;
  nickname?: string;
  contactInfo?: string;
  memberExpireAt?: string | null;
  feeNote?: string;
  invitedAt?: string | null;
  joinedAt?: string | null;
  sourceMode?: SeatSourceMode;
}

export interface SyncedSeatMemberInput {
  email: string;
  role: SeatRole;
  seatStatus: 'active' | 'pending';
  invitedAt?: string | null;
  joinedAt?: string | null;
}

export interface MergeSyncedMembersResult {
  added: number;
  updated: number;
  removed: number;
  members: SeatMemberDTO[];
}

export interface TotpCodeDTO {
  accountId: string;
  code: string;
  remainingSeconds: number;
  period: number;
}

export interface DashboardSummaryDTO {
  totalAccounts: number;
  gptAccounts: number;
  geminiAccounts: number;
  totalSeatHosts: number;
  totalFreeSeats: number;
  teamFreeSeats: number;
  familyFreeSeats: number;
  expiringMembers7d: number;
  overdueMembers: number;
  expiringHosts7d: number;
  pendingInvites: number;
}

export interface SmartInviteCandidateDTO {
  accountId: string;
  alias: string;
  email: string;
  provider: Provider;
  planType: PlanType;
  seatLimit: number;
  reservedSeats: number;
  usedSeats: number;
  pendingSeats: number;
  freeSeats: number;
  preventOverage: boolean;
  expireAt: string | null;
  sessionStatus: SessionStatus;
  recommended: boolean;
  reason: string;
}

export interface BatchInviteItem {
  email: string;
  nickname?: string;
  contactInfo?: string;
  memberExpireAt?: string | null;
  feeNote?: string;
}

export interface BatchInviteRequest {
  accountId: string;
  mode: 'automation' | 'manual';
  invites: BatchInviteItem[];
  allowOverageOverride?: boolean;
}

export interface BatchInviteResponse {
  mode: 'automation' | 'manual';
  account: AccountDTO;
  members: SeatMemberDTO[];
  task?: AutomationTaskDTO;
  overageWarning?: string;
}

export type AutomationActionType =
  | 'open_login'
  | 'sync_seats'
  | 'invite_members'
  | 'revoke_invite'
  | 'remove_member';

export type AutomationTaskStatus =
  | 'queued'
  | 'running'
  | 'waiting_user'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type AutomationLogLevel = 'info' | 'warn' | 'error' | 'success';

export interface AutomationLogEntry {
  timestamp: string;
  level: AutomationLogLevel;
  message: string;
}

export interface AutomationTaskDTO {
  id: string;
  accountId: string;
  accountAlias: string;
  accountEmail: string;
  provider: Provider;
  action: AutomationActionType;
  status: AutomationTaskStatus;
  stepMessage: string;
  waitingReason: string | null;
  logs: AutomationLogEntry[];
  targetEmails: string[];
  needsExtensionSetup?: boolean;
  extensionDir?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AutomationAuditLogDTO {
  id: string;
  taskId: string | null;
  accountId: string | null;
  accountAlias: string | null;
  accountEmail: string | null;
  provider: Provider | null;
  action: AutomationActionType;
  status: AutomationTaskStatus;
  summary: string;
  targetEmails: string[];
  details: string | null;
  createdAt: string;
}

export interface CreateAutomationAuditLogInput {
  taskId?: string | null;
  accountId?: string | null;
  accountAlias?: string | null;
  accountEmail?: string | null;
  provider?: Provider | null;
  action: AutomationActionType;
  status: AutomationTaskStatus;
  summary: string;
  targetEmails?: string[];
  details?: string | null;
}

export interface BackupSeatMemberEntry {
  id: string;
  memberEmail: string;
  role: SeatRole;
  seatStatus: SeatStatus;
  nickname: string;
  contactInfo: string;
  memberExpireAt: string | null;
  feeNote: string;
  invitedAt: string | null;
  joinedAt: string | null;
  sourceMode: SeatSourceMode;
  createdAt: string;
  updatedAt: string;
}

export interface BackupAccountEntry {
  id: string;
  provider: Provider;
  planType: PlanType;
  isSeatHost: boolean;
  email: string;
  alias: string;
  password: string | null;
  recoveryEmail: string | null;
  totpSecret: string | null;
  status: AccountStatus;
  expireAt: string | null;
  seatLimit: number;
  reservedSeats?: number;
  preventOverage: boolean;
  proxyUrl: string | null;
  tags: string[];
  notes: string;
  createdAt: string;
  updatedAt: string;
  members: BackupSeatMemberEntry[];
}

export interface BackupPayloadDTO {
  version: 1;
  exportedAt: string;
  accounts: BackupAccountEntry[];
}

export interface ImportBackupResult {
  importedAccounts: number;
  importedMembers: number;
}

export interface AccountListQuery {
  provider?: Provider;
  planType?: PlanType;
  isSeatHost?: boolean;
  status?: AccountStatus;
  q?: string;
}

export type MemberExpiryFilter = 'overdue' | 'expiring7d' | 'pending' | 'active' | 'all';

export interface MemberListQuery {
  status?: SeatStatus;
  expiryFilter?: MemberExpiryFilter;
  provider?: Provider;
  q?: string;
  accountId?: string;
}

export interface HealthResponse {
  ok: true;
  status: 'ok';
  version: string;
  timestamp: string;
  dbReady: boolean;
  browserName?: string;
  chromeAvailable?: boolean;
  edgeAvailable?: boolean;
}

export interface RevealPasswordResponse {
  password: string | null;
}

export interface AutomationTasksResponse {
  tasks: AutomationTaskDTO[];
  logs: AutomationAuditLogDTO[];
}

export type ExtensionCommandType = 'invite_members' | 'revoke_invite' | 'remove_member';

export type ExtensionCommandStatus = 'pending' | 'delivered' | 'completed' | 'dismissed';

export interface ExtensionCommandDTO {
  id: string;
  accountId: string;
  accountEmail: string;
  accountAlias: string;
  provider: Provider;
  type: ExtensionCommandType;
  targetEmails: string[];
  status: ExtensionCommandStatus;
  note: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ExtensionSyncRequest {
  accountId?: string | null;
  provider: Provider;
  pageUrl: string;
  detectedOwnerEmail?: string | null;
  members: SyncedSeatMemberInput[];
  seatLimitHint?: number | null;
  reservedSeatsHint?: number | null;
  availableSeatsHint?: number | null;
  source?: 'auto' | 'manual';
}

export interface ExtensionSyncResponse {
  ok: true;
  accountId: string;
  accountAlias: string;
  accountEmail: string;
  activeCount: number;
  pendingCount: number;
  removedCount: number;
  seatLimit?: number;
  seatLimitUpdated?: boolean;
  previousSeatLimit?: number | null;
  reservedSeats?: number;
  reservedSeatsUpdated?: boolean;
  lastSyncedAt: string;
  message: string;
}

export interface ExtensionRecentSyncDTO {
  accountId: string;
  accountAlias: string;
  provider: Provider;
  activeCount: number;
  pendingCount: number;
  removedCount: number;
  seatLimit?: number;
  seatLimitUpdated?: boolean;
  previousSeatLimit?: number | null;
  reservedSeats?: number;
  reservedSeatsUpdated?: boolean;
  syncedAt: string;
  source: 'auto' | 'manual';
}

export interface ExtensionStatusDTO {
  extensionDir: string;
  connected: boolean;
  lastHeartbeatAt: string | null;
  extensionVersion: string | null;
  pendingCommandsCount: number;
  pendingCommands: ExtensionCommandDTO[];
  recentSyncs: ExtensionRecentSyncDTO[];
}

export interface ExtensionHeartbeatDTO {
  connected: boolean;
  lastHeartbeatAt: string;
  extensionVersion: string | null;
}

export type AutomationSseEvent =
  | { type: 'snapshot'; tasks: AutomationTaskDTO[] }
  | { type: 'task_update'; task: AutomationTaskDTO }
  | { type: 'extension_sync'; payload: ExtensionRecentSyncDTO }
  | { type: 'extension_command'; payload: ExtensionCommandDTO }
  | { type: 'extension_heartbeat'; payload: ExtensionHeartbeatDTO };
