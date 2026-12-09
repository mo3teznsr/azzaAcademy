import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

/** Encrypts small secrets (provider API keys) at rest. */
export interface SecretBox {
  /** False when no key is configured; `seal`/`open` then throw. */
  readonly enabled: boolean;
  seal(plain: string): string;
  open(sealed: string): string;
}

const VERSION = 'v1';
const b64 = (b: Buffer) => b.toString('base64url');

/** AES-256-GCM. Output: `v1.<iv>.<tag>.<ciphertext>`, all base64url; a fresh 12-byte IV per value. */
export class AesGcmSecretBox implements SecretBox {
  readonly enabled = true;

  constructor(private readonly key: Buffer) {
    if (key.length !== 32) throw new Error('SecretBox key must be 32 bytes');
  }

  seal(plain: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    return [VERSION, b64(iv), b64(cipher.getAuthTag()), b64(data)].join('.');
  }

  open(sealed: string): string {
    const [version, iv, tag, data] = sealed.split('.');
    if (version !== VERSION || !iv || !tag || data === undefined) throw new Error('Unreadable sealed secret');
    const decipher = createDecipheriv('aes-256-gcm', this.key, Buffer.from(iv, 'base64url'));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8');
  }
}

export const disabledSecretBox: SecretBox = {
  enabled: false,
  seal() {
    throw new Error('AI_KEYS_ENCRYPTION_KEY is not set');
  },
  open() {
    throw new Error('AI_KEYS_ENCRYPTION_KEY is not set');
  },
};

/**
 * The 32-byte key: `AI_KEYS_ENCRYPTION_KEY` (base64 or 64 hex chars). Outside production, when unset, a key derived from
 * BETTER_AUTH_SECRET is used so local setups work without extra config; in production an unset key disables saving keys.
 * Throws on a key of the wrong length (a typo should stop the boot, not silently disable encryption).
 */
export function resolveSecretBoxKey(env: { AI_KEYS_ENCRYPTION_KEY?: string; BETTER_AUTH_SECRET: string; NODE_ENV: string }): Buffer | null {
  const raw = env.AI_KEYS_ENCRYPTION_KEY?.trim();
  if (raw) {
    const key = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64');
    if (key.length !== 32) throw new Error('Invalid environment:\n  AI_KEYS_ENCRYPTION_KEY must be 32 bytes (base64, or 64 hex characters)');
    return key;
  }
  if (env.NODE_ENV === 'production') return null;
  return createHash('sha256').update(`azza-ai-keys:${env.BETTER_AUTH_SECRET}`).digest();
}

export function createSecretBox(env: Parameters<typeof resolveSecretBoxKey>[0]): SecretBox {
  const key = resolveSecretBoxKey(env);
  return key ? new AesGcmSecretBox(key) : disabledSecretBox;
}
