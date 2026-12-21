import type {
  AccountDTO,
  AccountListQuery,
  AutomationTaskDTO,
  AutomationTasksResponse,
  BackupPayloadDTO,
  BatchImportAccountsRequest,
  BatchImportAccountsResponse,
  BatchInviteRequest,
  BatchInviteResponse,
  CreateAccountInput,
  CreateSeatMemberInput,
  DashboardSummaryDTO,
  ExtensionCommandDTO,
  ExtensionHeartbeatDTO,
  ExtensionRecentSyncDTO,
  ExtensionStatusDTO,
  HealthResponse,
  ImportBackupResult,
  MemberListQuery,
  Provider,
  RevealPasswordResponse,
  SeatMemberDTO,
  SmartInviteCandidateDTO,
  TotpCodeDTO,
  UpdateAccountInput,
  UpdateSeatMemberInput,
} from '@shared/types';

export class ApiError extends Error {
  public readonly status: number;
  public readonly code?: string;
  public readonly details?: unknown;

  constructor(status: number, message: string, code?: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function buildQueryString(params: Record<string, string | number | boolean | undefined | null>): string {
  const sp = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      sp.set(key, String(value));
    }
  }
  const qs = sp.toString();
  return qs ? `?${qs}` : '';
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const response = await fetch(path, {
    ...init,
    headers,
  });

  if (response.status === 204) {
    return undefined as T;
  }

  const contentType = response.headers.get('content-type') ?? '';
  const text = await response.text();
  let parsed: unknown = undefined;

  if (text.length > 0 && contentType.includes('application/json')) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
  } else if (text.length > 0) {
    parsed = text;
  }

  if (!response.ok) {
    if (parsed && typeof parsed === 'object') {
      const errObj = parsed as { error?: string; message?: string; code?: string; details?: unknown };
      throw new ApiError(
        response.status,
        errObj.message || errObj.error || `请求失败 (HTTP ${response.status})`,
        errObj.code,
        errObj.details,
      );
    }
    throw new ApiError(
      response.status,
      typeof parsed === 'string' && parsed.trim() ? parsed : `请求失败 (HTTP ${response.status})`,
    );
  }

  return parsed as T;
}

// ==================== Health & Dashboard ====================

export function healthCheck(): Promise<HealthResponse> {
  return request<HealthResponse>('/api/health');
}

export function getDashboardSummary(): Promise<DashboardSummaryDTO> {
  return request<DashboardSummaryDTO>('/api/dashboard/summary');
}

// ==================== Accounts ====================

export function listAccounts(query: AccountListQuery = {}): Promise<AccountDTO[]> {
  const qs = buildQueryString({
    provider: query.provider,
    planType: query.planType,
    isSeatHost: query.isSeatHost,
    status: query.status,
    q: query.q,
  });
  return request<AccountDTO[]>(`/api/accounts${qs}`);
}

export function getAccount(id: string): Promise<AccountDTO> {
  return request<AccountDTO>(`/api/accounts/${encodeURIComponent(id)}`);
}

export function createAccount(input: CreateAccountInput): Promise<AccountDTO> {
  return request<AccountDTO>('/api/accounts', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function batchImportAccounts(
  input: BatchImportAccountsRequest,
): Promise<BatchImportAccountsResponse> {
  return request<BatchImportAccountsResponse>('/api/accounts/batch-import', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function updateAccount(id: string, input: UpdateAccountInput): Promise<AccountDTO> {
  return request<AccountDTO>(`/api/accounts/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

export function deleteAccount(id: string): Promise<{ deleted: boolean }> {
  return request<{ deleted: boolean }>(`/api/accounts/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function revealPassword(id: string): Promise<RevealPasswordResponse> {
  return request<RevealPasswordResponse>(
    `/api/accounts/${encodeURIComponent(id)}/reveal-password`,
    {
      method: 'POST',
      body: JSON.stringify({}),
    },
  );
}

export function getAccountTotp(id: string): Promise<TotpCodeDTO | null> {
  return request<TotpCodeDTO | null>(`/api/accounts/${encodeURIComponent(id)}/totp`);
}

export function getBatchTotp(): Promise<Record<string, TotpCodeDTO>> {
  return request<Record<string, TotpCodeDTO>>('/api/totp/batch');
}

// ==================== Seat Members ====================

export function listMembers(query: MemberListQuery = {}): Promise<SeatMemberDTO[]> {
  const qs = buildQueryString({
    status: query.status,
    expiryFilter: query.expiryFilter,
    provider: query.provider,
    q: query.q,
    accountId: query.accountId,
  });
  return request<SeatMemberDTO[]>(`/api/members${qs}`);
}

export function upsertAccountMember(
  accountId: string,
  input: CreateSeatMemberInput,
): Promise<SeatMemberDTO> {
  return request<SeatMemberDTO>(`/api/accounts/${encodeURIComponent(accountId)}/members`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function updateMember(
  memberId: string,
  input: UpdateSeatMemberInput,
): Promise<SeatMemberDTO> {
  return request<SeatMemberDTO>(`/api/members/${encodeURIComponent(memberId)}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

export function deleteMember(memberId: string): Promise<{ deleted: boolean }> {
  return request<{ deleted: boolean }>(`/api/members/${encodeURIComponent(memberId)}`, {
    method: 'DELETE',
  });
}

// ==================== Smart Invites ====================

export function getInviteRecommendations(params: {
  provider?: Provider;
  seats: number;
  memberExpireAt?: string | null;
}): Promise<SmartInviteCandidateDTO[]> {
  const qs = buildQueryString({
    provider: params.provider,
    seats: params.seats,
    memberExpireAt: params.memberExpireAt,
  });
  return request<SmartInviteCandidateDTO[]>(`/api/invites/recommend${qs}`);
}

export function sendBatchInvites(payload: BatchInviteRequest): Promise<BatchInviteResponse> {
  return request<BatchInviteResponse>('/api/invites/send', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

// ==================== Automation & SSE ====================

export function listAutomationTasks(): Promise<AutomationTasksResponse> {
  return request<AutomationTasksResponse>('/api/automation/tasks');
}

export function openAccountLogin(accountId: string): Promise<AutomationTaskDTO> {
  return request<AutomationTaskDTO>('/api/automation/open-login', {
    method: 'POST',
    body: JSON.stringify({ accountId }),
  });
}

export function syncAccountSeats(
  accountIds: string[],
): Promise<{ tasks: AutomationTaskDTO[] }> {
  return request<{ tasks: AutomationTaskDTO[] }>('/api/automation/sync', {
    method: 'POST',
    body: JSON.stringify({ accountIds }),
  });
}

export function revokeInvite(
  accountId: string,
  memberEmail: string,
  options?: { updateLocalLedger?: boolean },
): Promise<AutomationTaskDTO> {
  return request<AutomationTaskDTO>('/api/automation/revoke-invite', {
    method: 'POST',
    body: JSON.stringify({
      accountId,
      memberEmail,
      ...(options?.updateLocalLedger !== undefined
        ? { updateLocalLedger: options.updateLocalLedger }
        : {}),
    }),
  });
}

export function removeMember(
  accountId: string,
  memberEmail: string,
  options?: { updateLocalLedger?: boolean },
): Promise<AutomationTaskDTO> {
  return request<AutomationTaskDTO>('/api/automation/remove-member', {
    method: 'POST',
    body: JSON.stringify({
      accountId,
      memberEmail,
      ...(options?.updateLocalLedger !== undefined
        ? { updateLocalLedger: options.updateLocalLedger }
        : {}),
    }),
  });
}

export function continueAutomationTask(taskId: string): Promise<AutomationTaskDTO> {
  return request<AutomationTaskDTO>(
    `/api/automation/tasks/${encodeURIComponent(taskId)}/continue`,
    {
      method: 'POST',
      body: JSON.stringify({}),
    },
  );
}

export function cancelAutomationTask(taskId: string): Promise<AutomationTaskDTO> {
  return request<AutomationTaskDTO>(
    `/api/automation/tasks/${encodeURIComponent(taskId)}/cancel`,
    {
      method: 'POST',
      body: JSON.stringify({}),
    },
  );
}

export interface AutomationSseHandlers {
  onSnapshot?: (tasks: AutomationTaskDTO[]) => void;
  onTaskUpdate?: (task: AutomationTaskDTO) => void;
  onExtensionSync?: (payload: ExtensionRecentSyncDTO) => void;
  onExtensionCommand?: (payload: ExtensionCommandDTO) => void;
  onExtensionHeartbeat?: (payload: ExtensionHeartbeatDTO) => void;
  onOpen?: () => void;
  onError?: (event: Event) => void;
}

/**
 * Subscribes to `/api/automation/events` SSE stream and returns an unsubscribe cleanup function.
 */
export function subscribeAutomationEvents(handlers: AutomationSseHandlers): () => void {
  const source = new EventSource('/api/automation/events');

  const handleSnapshotPayload = (raw: string) => {
    try {
      const parsed = JSON.parse(raw) as
        | AutomationTaskDTO[]
        | { tasks?: AutomationTaskDTO[] };
      if (Array.isArray(parsed)) {
        handlers.onSnapshot?.(parsed);
      } else if (parsed && Array.isArray(parsed.tasks)) {
        handlers.onSnapshot?.(parsed.tasks);
      }
    } catch {
      // Ignore malformed SSE frame
    }
  };

  const handleTaskUpdatePayload = (raw: string) => {
    try {
      const parsed = JSON.parse(raw) as
        | AutomationTaskDTO
        | { task?: AutomationTaskDTO };
      if (parsed && 'task' in parsed && parsed.task) {
        handlers.onTaskUpdate?.(parsed.task);
      } else if (parsed && 'id' in parsed) {
        handlers.onTaskUpdate?.(parsed as AutomationTaskDTO);
      }
    } catch {
      // Ignore malformed SSE frame
    }
  };

  const handleExtensionSyncPayload = (raw: string) => {
    try {
      const parsed = JSON.parse(raw) as
        | ExtensionRecentSyncDTO
        | { payload?: ExtensionRecentSyncDTO };
      if (parsed && 'payload' in parsed && parsed.payload) {
        handlers.onExtensionSync?.(parsed.payload);
      } else if (parsed && 'accountId' in parsed) {
        handlers.onExtensionSync?.(parsed as ExtensionRecentSyncDTO);
      }
    } catch {
      // Ignore malformed SSE frame
    }
  };

  const handleExtensionCommandPayload = (raw: string) => {
    try {
      const parsed = JSON.parse(raw) as
        | ExtensionCommandDTO
        | { payload?: ExtensionCommandDTO };
      if (parsed && 'payload' in parsed && parsed.payload) {
        handlers.onExtensionCommand?.(parsed.payload);
      } else if (parsed && 'id' in parsed) {
        handlers.onExtensionCommand?.(parsed as ExtensionCommandDTO);
      }
    } catch {
      // Ignore malformed SSE frame
    }
  };

  const handleExtensionHeartbeatPayload = (raw: string) => {
    try {
      const parsed = JSON.parse(raw) as
        | ExtensionHeartbeatDTO
        | { payload?: ExtensionHeartbeatDTO };
      if (parsed && 'payload' in parsed && parsed.payload) {
        handlers.onExtensionHeartbeat?.(parsed.payload);
      } else if (parsed && 'lastHeartbeatAt' in parsed) {
        handlers.onExtensionHeartbeat?.(parsed as ExtensionHeartbeatDTO);
      }
    } catch {
      // Ignore malformed SSE frame
    }
  };

  source.addEventListener('snapshot', (ev) => {
    handleSnapshotPayload((ev as MessageEvent<string>).data);
  });

  source.addEventListener('task_update', (ev) => {
    handleTaskUpdatePayload((ev as MessageEvent<string>).data);
  });

  source.addEventListener('extension_sync', (ev) => {
    handleExtensionSyncPayload((ev as MessageEvent<string>).data);
  });

  source.addEventListener('extension_command', (ev) => {
    handleExtensionCommandPayload((ev as MessageEvent<string>).data);
  });

  source.addEventListener('extension_heartbeat', (ev) => {
    handleExtensionHeartbeatPayload((ev as MessageEvent<string>).data);
  });

  source.onmessage = (ev) => {
    try {
      const parsed = JSON.parse(ev.data) as {
        type?: string;
        tasks?: AutomationTaskDTO[];
        task?: AutomationTaskDTO;
        payload?: ExtensionRecentSyncDTO | ExtensionCommandDTO | ExtensionHeartbeatDTO;
      };
      if (parsed.type === 'snapshot' && Array.isArray(parsed.tasks)) {
        handlers.onSnapshot?.(parsed.tasks);
      } else if (parsed.type === 'task_update' && parsed.task) {
        handlers.onTaskUpdate?.(parsed.task);
      } else if (parsed.type === 'extension_sync' && parsed.payload) {
        handlers.onExtensionSync?.(parsed.payload as ExtensionRecentSyncDTO);
      } else if (parsed.type === 'extension_command' && parsed.payload) {
        handlers.onExtensionCommand?.(parsed.payload as ExtensionCommandDTO);
      } else if (parsed.type === 'extension_heartbeat' && parsed.payload) {
        handlers.onExtensionHeartbeat?.(parsed.payload as ExtensionHeartbeatDTO);
      }
    } catch {
      // Ignore non-JSON keepalive comments/messages
    }
  };

  source.onopen = () => {
    handlers.onOpen?.();
  };

  source.onerror = (ev) => {
    handlers.onError?.(ev);
  };

  return () => {
    source.close();
  };
}

// ==================== Chrome Extension Bridge ====================

export function getExtensionStatus(): Promise<ExtensionStatusDTO> {
  return request<ExtensionStatusDTO>('/api/extension/status');
}

export function ackExtensionCommand(
  commandId: string,
  status: 'completed' | 'dismissed',
  note?: string,
): Promise<ExtensionCommandDTO> {
  return request<ExtensionCommandDTO>(
    `/api/extension/commands/${encodeURIComponent(commandId)}/ack`,
    {
      method: 'POST',
      body: JSON.stringify({
        status,
        ...(note !== undefined ? { note } : {}),
      }),
    },
  );
}

// ==================== Backup ====================

export function exportBackup(): Promise<BackupPayloadDTO> {
  return request<BackupPayloadDTO>('/api/backup/export');
}

export function importBackup(payload: BackupPayloadDTO): Promise<ImportBackupResult> {
  return request<ImportBackupResult>('/api/backup/import', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export const api = {
  healthCheck,
  getDashboardSummary,
  listAccounts,
  getAccount,
  createAccount,
  batchImportAccounts,
  updateAccount,
  deleteAccount,
  revealPassword,
  getAccountTotp,
  getBatchTotp,
  listMembers,
  upsertAccountMember,
  updateMember,
  deleteMember,
  getInviteRecommendations,
  sendBatchInvites,
  listAutomationTasks,
  openAccountLogin,
  syncAccountSeats,
  revokeInvite,
  removeMember,
  continueAutomationTask,
  cancelAutomationTask,
  subscribeAutomationEvents,
  getExtensionStatus,
  ackExtensionCommand,
  exportBackup,
  importBackup,
};
