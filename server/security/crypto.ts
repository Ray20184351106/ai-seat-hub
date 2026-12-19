import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ALGORITHM = 'aes-256-gcm';
const FORMAT_VERSION = 'v1';
const KEY_LENGTH_BYTES = 32;
const IV_LENGTH_BYTES = 12;
const AUTH_TAG_LENGTH_BYTES = 16;

const keyCache = new Map<string, Buffer>();

/**
 * Walks upward from this module to locate the project root (the directory holding package.json).
 * Works consistently both when running via `tsx server/...` and compiled `node dist/server/...`.
 */
export function resolveProjectRoot(): string {
  let current = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 8; i += 1) {
    if (fs.existsSync(path.join(current, 'package.json'))) {
      return current;
    }
    const parent = path.dirname(current);
    if (parent === current) {
      break;
    }
    current = parent;
  }
  return process.cwd();
}

/**
 * Returns the active data directory.
 * Respects `process.env.DATA_DIR` for isolated testing; defaults to `<projectRoot>/data`.
 */
export function getDataDir(customDataDir?: string): string {
  if (customDataDir && customDataDir.trim().length > 0) {
    return path.resolve(customDataDir);
  }
  const envDir = process.env.DATA_DIR;
  if (envDir && envDir.trim().length > 0) {
    return path.resolve(envDir);
  }
  return path.join(resolveProjectRoot(), 'data');
}

function parseKeyFileContent(raw: Buffer): Buffer {
  const asUtf8 = raw.toString('utf8').trim();
  if (/^[0-9a-fA-F]{64}$/.test(asUtf8)) {
    return Buffer.from(asUtf8, 'hex');
  }
  if (raw.length === KEY_LENGTH_BYTES) {
    return Buffer.from(raw);
  }
  throw new Error(
    `Invalid master key file: expected 64 hex characters or ${KEY_LENGTH_BYTES} raw bytes.`,
  );
}

/**
 * Loads or generates the local 32-byte AES-256 master key stored at `<dataDir>/secret.key`.
 */
export function getOrCreateMasterKey(dataDir?: string): Buffer {
  const resolvedDir = getDataDir(dataDir);
  const keyPath = path.join(resolvedDir, 'secret.key');

  const cached = keyCache.get(keyPath);
  if (cached && fs.existsSync(keyPath)) {
    return cached;
  }

  fs.mkdirSync(resolvedDir, { recursive: true });

  if (fs.existsSync(keyPath)) {
    const key = parseKeyFileContent(fs.readFileSync(keyPath));
    keyCache.set(keyPath, key);
    return key;
  }

  const generatedKey = crypto.randomBytes(KEY_LENGTH_BYTES);
  try {
    fs.writeFileSync(keyPath, `${generatedKey.toString('hex')}\n`, {
      encoding: 'utf8',
      mode: 0o600,
      flag: 'wx',
    });
    keyCache.set(keyPath, generatedKey);
    return generatedKey;
  } catch (err) {
    const nodeErr = err as NodeJS.ErrnoException;
    if (nodeErr.code === 'EEXIST' && fs.existsSync(keyPath)) {
      const existing = parseKeyFileContent(fs.readFileSync(keyPath));
      keyCache.set(keyPath, existing);
      return existing;
    }
    throw err;
  }
}

/**
 * Clears in-memory key cache (primarily useful for tests rotating DATA_DIR).
 */
export function clearMasterKeyCache(): void {
  keyCache.clear();
}

/**
 * Encrypts a UTF-8 string using AES-256-GCM.
 * Output format: `v1:<ivHex>:<authTagHex>:<ciphertextHex>`
 */
export function encryptSecret(plaintext: string, dataDir?: string): string {
  const key = getOrCreateMasterKey(dataDir);
  const iv = crypto.randomBytes(IV_LENGTH_BYTES);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv, {
    authTagLength: AUTH_TAG_LENGTH_BYTES,
  });
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${FORMAT_VERSION}:${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

/**
 * Decrypts a payload produced by `encryptSecret`.
 */
export function decryptSecret(payload: string, dataDir?: string): string {
  const parts = payload.split(':');
  if (parts.length !== 4 || parts[0] !== FORMAT_VERSION) {
    throw new Error('Unsupported or malformed encrypted payload format.');
  }

  const [, ivHex, authTagHex, ciphertextHex] = parts;
  const iv = Buffer.from(ivHex, 'hex');
  const authTag = Buffer.from(authTagHex, 'hex');
  const ciphertext = Buffer.from(ciphertextHex, 'hex');

  if (iv.length !== IV_LENGTH_BYTES || authTag.length !== AUTH_TAG_LENGTH_BYTES) {
    throw new Error('Malformed encrypted payload: invalid IV or auth tag length.');
  }

  const key = getOrCreateMasterKey(dataDir);
  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv, {
    authTagLength: AUTH_TAG_LENGTH_BYTES,
  });
  decipher.setAuthTag(authTag);

  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString('utf8');
}

export function encryptNullable(
  plaintext: string | null | undefined,
  dataDir?: string,
): string | null {
  if (plaintext === null || plaintext === undefined || plaintext === '') {
    return null;
  }
  return encryptSecret(plaintext, dataDir);
}

export function decryptNullable(
  payload: string | null | undefined,
  dataDir?: string,
): string | null {
  if (payload === null || payload === undefined || payload === '') {
    return null;
  }
  return decryptSecret(payload, dataDir);
}
