import { createHash, randomBytes, randomInt, scryptSync, timingSafeEqual } from 'node:crypto';

export interface PasswordHasher {
  hash(plainText: string): string;
  verify(plainText: string, storedHash: string): boolean;
}

const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 } as const;

export class ScryptPasswordHasher implements PasswordHasher {
  hash(plainText: string): string {
    const salt = randomBytes(16).toString('hex');
    const derived = scryptSync(plainText, salt, 64, SCRYPT_PARAMS).toString('hex');
    return `scrypt$16384$8$1$${salt}$${derived}`;
  }

  verify(plainText: string, storedHash: string): boolean {
    const parts = storedHash.split('$');
    if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
    const salt = parts[4];
    const expectedHex = parts[5];
    if (!salt || !expectedHex) return false;
    const expectedBuf = Buffer.from(expectedHex, 'hex');
    const actualBuf = scryptSync(plainText, salt, expectedBuf.length, SCRYPT_PARAMS);
    if (actualBuf.length !== expectedBuf.length) return false;
    return timingSafeEqual(actualBuf, expectedBuf);
  }
}

export function sha256Hex(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex');
}

export function generateOpaqueToken(): { raw: string; hash: string } {
  const raw = randomBytes(32).toString('base64url');
  return { raw, hash: sha256Hex(raw) };
}

/**
 * Generates a high-entropy readable temporary password meeting all strength rules
 * (uppercase, lowercase, digit, symbol) without ambiguous O/0/l/1 characters.
 */
export function generateTemporaryPassword(length = 14): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnpqrstuvwxyz';
  const digits = '23456789';
  const symbols = '@#$%&*!';
  const all = upper + lower + digits + symbols;

  const picked: string[] = [
    upper[randomInt(upper.length)]!,
    lower[randomInt(lower.length)]!,
    digits[randomInt(digits.length)]!,
    symbols[randomInt(symbols.length)]!,
  ];

  for (let i = picked.length; i < length; i++) {
    picked.push(all[randomInt(all.length)]!);
  }

  // Fisher-Yates shuffle using crypto randomInt
  for (let i = picked.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    const tmp = picked[i]!;
    picked[i] = picked[j]!;
    picked[j] = tmp;
  }

  return picked.join('');
}
