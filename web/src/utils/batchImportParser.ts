import type { BatchAccountImportItemInput } from '@shared/types';

export type ParsedTotpStatus = 'valid_base32' | 'valid_uri' | 'none' | 'invalid';

export interface ParsedBatchAccountRow {
  lineNumber: number;
  rawLine: string;
  email: string;
  password: string | null;
  totpSecret: string | null;
  totpStatus: ParsedTotpStatus;
  totpError: string | null;
  recoveryEmail: string | null;
  alias: string;
  notes: string;
  valid: boolean;
  error: string | null;
  isDuplicateInBatch: boolean;
  payload: BatchAccountImportItemInput | null;
}

export interface ParsedBatchResult {
  rows: ParsedBatchAccountRow[];
  validRows: ParsedBatchAccountRow[];
  invalidRows: ParsedBatchAccountRow[];
}

const EMAIL_RE = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+$/;
const BASE32_CLEAN_RE = /^[A-Z2-7]+$/;
const PREFIX_UUID_RE =
  /^(.+?)\s+([0-9a-f]{8})-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PURE_UUID_RE =
  /^([0-9a-f]{8})-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidEmailText(value: string): boolean {
  const trimmed = value.trim();
  if (/^otpauth:\/\//i.test(trimmed) || trimmed.includes('://')) {
    return false;
  }
  return EMAIL_RE.test(trimmed);
}

export function validateTotpInput(raw: string): {
  status: ParsedTotpStatus;
  normalized: string | null;
  error: string | null;
} {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { status: 'none', normalized: null, error: null };
  }

  let candidateSecret = trimmed;
  let isUri = false;

  if (/^otpauth:\/\//i.test(trimmed)) {
    isUri = true;
    try {
      const parsed = new URL(trimmed);
      if (parsed.hostname.toLowerCase() !== 'totp') {
        return {
          status: 'invalid',
          normalized: null,
          error: '仅支持 otpauth://totp/ 类型链接',
        };
      }
      const secretParam = parsed.searchParams.get('secret');
      if (!secretParam || !secretParam.trim()) {
        return {
          status: 'invalid',
          normalized: null,
          error: 'otpauth:// 链接缺少 secret 参数',
        };
      }
      candidateSecret = secretParam.trim();
    } catch {
      return {
        status: 'invalid',
        normalized: null,
        error: 'otpauth:// 链接格式无效',
      };
    }
  }

  const cleaned = candidateSecret.replace(/[\s-]+/g, '').replace(/=+$/g, '').toUpperCase();
  if (cleaned.length < 8) {
    return {
      status: 'invalid',
      normalized: null,
      error: '2FA 密钥长度不足（至少 8 位 Base32 字符）',
    };
  }
  if (!BASE32_CLEAN_RE.test(cleaned)) {
    return {
      status: 'invalid',
      normalized: null,
      error: '2FA 密钥包含非 Base32 字符（仅允许 A-Z 与 2-7）',
    };
  }

  return {
    status: isUri ? 'valid_uri' : 'valid_base32',
    normalized: trimmed,
    error: null,
  };
}

function deriveAliasFromPrefix(prefix: string): string {
  const trimmed = prefix.trim();
  if (!trimmed) return '';

  const withUuid = PREFIX_UUID_RE.exec(trimmed);
  if (withUuid) {
    const label = withUuid[1].trim();
    const shortUuid = withUuid[2].toLowerCase();
    const combined = `${label}-${shortUuid}`;
    return combined.length > 24 ? combined.slice(0, 24) : combined;
  }

  const pureUuid = PURE_UUID_RE.exec(trimmed);
  if (pureUuid) {
    return pureUuid[1].toLowerCase();
  }

  return trimmed.length > 24 ? trimmed.slice(0, 24) : trimmed;
}

/**
 * 智能解析 `----` 分隔的多行批量账号文本：
 * 兼容：
 * - `<标识>----<邮箱>----<密码>----<2FA密钥>`
 * - `<邮箱>----<密码>----<2FA密钥>`
 * - `<标识>----<邮箱>----<密码>`
 * - `<邮箱>----<密码>`
 * - 以及额外附带辅助邮箱或备注的 4/5 段变体
 */
export function parseBatchAccountLines(rawText: string): ParsedBatchResult {
  const rawLines = rawText.split(/\r?\n/);
  const rows: ParsedBatchAccountRow[] = [];
  const seenEmails = new Set<string>();

  for (let i = 0; i < rawLines.length; i += 1) {
    const rawLine = rawLines[i].trim();
    if (!rawLine) continue;

    const lineNumber = i + 1;
    const parts = rawLine.split('----').map((seg) => seg.trim());
    const emailIdx = parts.findIndex((seg) => isValidEmailText(seg));

    if (emailIdx === -1) {
      rows.push({
        lineNumber,
        rawLine,
        email: '',
        password: null,
        totpSecret: null,
        totpStatus: 'none',
        totpError: null,
        recoveryEmail: null,
        alias: '',
        notes: '',
        valid: false,
        error: '未识别到有效邮箱（请确认各字段以 ---- 分隔）',
        isDuplicateInBatch: false,
        payload: null,
      });
      continue;
    }

    const email = parts[emailIdx];
    const emailKey = email.toLowerCase();
    const isDuplicateInBatch = seenEmails.has(emailKey);
    seenEmails.add(emailKey);

    const prefix = emailIdx > 0 ? parts.slice(0, emailIdx).filter(Boolean).join(' / ') : '';
    const alias = prefix ? deriveAliasFromPrefix(prefix) : '';
    const noteParts: string[] = [];
    if (prefix) {
      noteParts.push(`来源标识: ${prefix}`);
    }

    const tail = parts.slice(emailIdx + 1);
    const password = tail[0] ? tail[0] : null;
    const extraSegments = tail.slice(1).filter((seg) => seg.length > 0);

    let totpSecret: string | null = null;
    let totpStatus: ParsedTotpStatus = 'none';
    let totpError: string | null = null;
    let recoveryEmail: string | null = null;

    if (extraSegments.length === 1) {
      const seg = extraSegments[0];
      if (isValidEmailText(seg)) {
        recoveryEmail = seg;
      } else {
        const checked = validateTotpInput(seg);
        totpStatus = checked.status;
        totpSecret = checked.normalized;
        totpError = checked.error;
      }
    } else if (extraSegments.length >= 2) {
      // 优先检查常规位置（extraSegments[0]），若非 2FA 则再向后识别 2FA / 辅助邮箱 / 备注
      const firstCheck = validateTotpInput(extraSegments[0]);
      let totpMatchedIndex = -1;

      if (firstCheck.status === 'valid_base32' || firstCheck.status === 'valid_uri') {
        totpMatchedIndex = 0;
        totpStatus = firstCheck.status;
        totpSecret = firstCheck.normalized;
      } else {
        for (let idx = 1; idx < extraSegments.length; idx += 1) {
          const check = validateTotpInput(extraSegments[idx]);
          if (check.status === 'valid_base32' || check.status === 'valid_uri') {
            totpMatchedIndex = idx;
            totpStatus = check.status;
            totpSecret = check.normalized;
            break;
          }
        }
      }

      for (let idx = 0; idx < extraSegments.length; idx += 1) {
        if (idx === totpMatchedIndex) continue;
        const seg = extraSegments[idx];
        if (!recoveryEmail && isValidEmailText(seg)) {
          recoveryEmail = seg;
        } else {
          noteParts.push(seg);
        }
      }
    }

    const notes = noteParts.join('；');
    let error: string | null = null;

    if (isDuplicateInBatch) {
      error = '本次粘贴中存在重复邮箱，已跳过重复行';
    } else if (totpStatus === 'invalid') {
      error = totpError || '2FA 密钥格式无效';
    }

    const valid = error === null;
    rows.push({
      lineNumber,
      rawLine,
      email,
      password,
      totpSecret,
      totpStatus,
      totpError,
      recoveryEmail,
      alias,
      notes,
      valid,
      error,
      isDuplicateInBatch,
      payload: valid
        ? {
            email,
            password,
            totpSecret,
            recoveryEmail,
            alias: alias || null,
            notes: notes || null,
          }
        : null,
    });
  }

  return {
    rows,
    validRows: rows.filter((r) => r.valid),
    invalidRows: rows.filter((r) => !r.valid),
  };
}
