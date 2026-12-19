import crypto from 'node:crypto';
import type { TotpCodeDTO } from '../../shared/types.js';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const BASE32_LOOKUP = new Map<string, number>(
  BASE32_ALPHABET.split('').map((ch, idx) => [ch, idx]),
);

export const DEFAULT_TOTP_PERIOD = 30;
export const DEFAULT_TOTP_DIGITS = 6;

export interface GenerateTotpOptions {
  timestampMs?: number;
  period?: number;
  digits?: number;
  algorithm?: 'sha1' | 'sha256' | 'sha512';
}

export interface GeneratedTotpResult {
  code: string;
  remainingSeconds: number;
  period: number;
}

/**
 * Decodes an RFC 4648 Base32 string into raw bytes.
 * Forgivingly ignores spaces, hyphens, lowercase characters, and trailing '=' padding.
 */
export function decodeBase32(input: string): Buffer {
  const cleaned = input.replace(/[\s-]+/g, '').replace(/=+$/g, '').toUpperCase();
  if (cleaned.length === 0) {
    throw new Error('TOTP 密钥不能为空');
  }

  let bits = 0;
  let value = 0;
  const output: number[] = [];

  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    const idx = BASE32_LOOKUP.get(ch);
    if (idx === undefined) {
      throw new Error(`TOTP 密钥包含无效 Base32 字符: "${ch}"`);
    }
    value = (value << 5) | idx;
    bits += 5;

    if (bits >= 8) {
      output.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }

  if (output.length === 0) {
    throw new Error('TOTP 密钥长度不足，无法解码');
  }

  return Buffer.from(output);
}

/**
 * Extracts and normalizes a Base32 TOTP secret from either a raw Base32 string
 * or an `otpauth://totp/...` URI. Validates Base32 decoding before returning.
 */
export function extractTotpSecret(input: string): string {
  const trimmed = input.trim();
  if (trimmed.length === 0) {
    throw new Error('TOTP 密钥不能为空');
  }

  let rawSecret = trimmed;

  if (/^otpauth:\/\//i.test(trimmed)) {
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      throw new Error('无效的 otpauth:// 链接格式');
    }

    const type = parsed.hostname.toLowerCase();
    if (type !== 'totp') {
      throw new Error(`仅支持 otpauth://totp/ 类型，收到: ${type || 'unknown'}`);
    }

    const secretParam = parsed.searchParams.get('secret');
    if (!secretParam || secretParam.trim().length === 0) {
      throw new Error('otpauth:// 链接中缺少 secret 参数');
    }
    rawSecret = secretParam;
  }

  const normalized = rawSecret.replace(/[\s-]+/g, '').replace(/=+$/g, '').toUpperCase();
  // Validate that it decodes cleanly into bytes
  decodeBase32(normalized);
  return normalized;
}

/**
 * Generates an RFC 6238 TOTP code (default: HMAC-SHA1, 6 digits, 30-second step).
 */
export function generateTotp(
  secretInput: string,
  options: GenerateTotpOptions = {},
): GeneratedTotpResult {
  const period = options.period ?? DEFAULT_TOTP_PERIOD;
  const digits = options.digits ?? DEFAULT_TOTP_DIGITS;
  const algorithm = options.algorithm ?? 'sha1';
  const timestampMs = options.timestampMs ?? Date.now();

  if (!Number.isInteger(period) || period <= 0) {
    throw new Error('TOTP period 必须为正整数');
  }
  if (!Number.isInteger(digits) || digits < 4 || digits > 10) {
    throw new Error('TOTP digits 必须在 4 到 10 之间');
  }

  const normalizedSecret = extractTotpSecret(secretInput);
  const key = decodeBase32(normalizedSecret);

  const epochSeconds = Math.floor(timestampMs / 1000);
  const counter = BigInt(Math.floor(epochSeconds / period));
  const elapsed = ((epochSeconds % period) + period) % period;
  const remainingSeconds = period - elapsed;

  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigUInt64BE(counter, 0);

  const hmac = crypto.createHmac(algorithm, key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);

  const modulo = 10 ** digits;
  const code = (binary % modulo).toString().padStart(digits, '0');

  return {
    code,
    remainingSeconds,
    period,
  };
}

/**
 * Convenience wrapper producing a `TotpCodeDTO` for a specific account.
 */
export function generateAccountTotpDTO(
  accountId: string,
  secretInput: string,
  options: GenerateTotpOptions = {},
): TotpCodeDTO {
  const result = generateTotp(secretInput, options);
  return {
    accountId,
    code: result.code,
    remainingSeconds: result.remainingSeconds,
    period: result.period,
  };
}
