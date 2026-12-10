import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

const VERSION = 'v1';
// Used only outside production when BP_SECRET_KEY is unset. Production config requires a real key.
const DEV_SECRET = 'bigpicture-development-only-secret-key-not-for-production';

/** Derives the 32-byte AES key from the configured secret. */
export function deriveSecretKey(secret: string | undefined): Buffer {
  return Buffer.from(
    hkdfSync('sha256', secret ?? DEV_SECRET, 'bigpicture', 'secrets-at-rest-v1', 32),
  );
}

/**
 * AES-256-GCM. `context` (for example "companyId:provider") is authenticated but not stored,
 * so a ciphertext copied to another row fails to decrypt.
 */
export function encryptSecret(key: Buffer, plaintext: string, context: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(context));
  const data = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return [
    VERSION,
    iv.toString('base64url'),
    cipher.getAuthTag().toString('base64url'),
    data.toString('base64url'),
  ].join('.');
}

export function decryptSecret(key: Buffer, payload: string, context: string): string {
  const [version, iv, tag, data] = payload.split('.');
  if (version !== VERSION || !iv || !tag || !data) throw new Error('Unsupported secret format');
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
  decipher.setAAD(Buffer.from(context));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([
    decipher.update(Buffer.from(data, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
}

/** Short hint such as "…a1b2" so users can recognise a stored key without revealing it. */
export function keyHint(secret: string): string {
  return secret.length > 8 ? `…${secret.slice(-4)}` : '…';
}
