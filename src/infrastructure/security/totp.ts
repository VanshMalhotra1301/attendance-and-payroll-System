import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from 'node:crypto';
import QRCode from 'qrcode';
import { sha256Hex } from './password-hasher';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function encodeBase32(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31] ?? 'A';
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31] ?? 'A';
  }
  return output;
}

function decodeBase32(input: string): Buffer {
  const cleaned = input.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of cleaned) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

function deriveAesKey(signingSecret: string): Buffer {
  return createHash('sha256').update(`mfa-aes:${signingSecret}`).digest();
}

export class CryptoTotpService {
  constructor(private readonly signingSecret: string) {}

  generateSecret(): string {
    return encodeBase32(randomBytes(20));
  }

  encryptSecret(secret: string): string {
    const iv = randomBytes(12);
    const key = deriveAesKey(this.signingSecret);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
  }

  decryptSecret(payload: string): string {
    const parts = payload.split('.');
    if (parts.length !== 3) {
      throw new Error('Malformed encrypted MFA secret.');
    }
    const [ivB64, tagB64, dataB64] = parts;
    const key = deriveAesKey(this.signingSecret);
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64!, 'base64url'));
    decipher.setAuthTag(Buffer.from(tagB64!, 'base64url'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(dataB64!, 'base64url')),
      decipher.final(),
    ]);
    return decrypted.toString('utf8');
  }

  buildOtpAuthUri(email: string, secret: string, issuer = 'Bhawani Auto Parts'): string {
    const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(email)}`;
    const params = new URLSearchParams({
      secret,
      issuer,
      algorithm: 'SHA1',
      digits: '6',
      period: '30',
    });
    return `otpauth://totp/${label}?${params.toString()}`;
  }

  async renderQrSvg(otpAuthUri: string): Promise<string> {
    return QRCode.toString(otpAuthUri, {
      type: 'svg',
      width: 196,
      margin: 1,
    });
  }

  computeStepCode(secret: string, stepCounter: number): string {
    const key = decodeBase32(secret);
    const buf = Buffer.alloc(8);
    buf.writeUInt32BE(Math.floor(stepCounter / 0x100000000), 0);
    buf.writeUInt32BE(stepCounter >>> 0, 4);
    const hmac = createHmac('sha1', key).update(buf).digest();
    const offset = hmac[hmac.length - 1]! & 0x0f;
    const binary =
      ((hmac[offset]! & 0x7f) << 24) |
      ((hmac[offset + 1]! & 0xff) << 16) |
      ((hmac[offset + 2]! & 0xff) << 8) |
      (hmac[offset + 3]! & 0xff);
    return String(binary % 1_000_000).padStart(6, '0');
  }

  verifyCode(
    secret: string,
    rawCode: string,
    nowMs = Date.now(),
    lastVerifiedStep: number | null = null,
    windowSteps = 1,
  ): { valid: boolean; matchedStep: number | null } {
    const code = rawCode.replace(/\s+/g, '');
    if (!/^\d{6}$/.test(code)) {
      return { valid: false, matchedStep: null };
    }
    const currentStep = Math.floor(nowMs / 1000 / 30);
    const expectedBuf = Buffer.from(code, 'utf8');

    for (let delta = -windowSteps; delta <= windowSteps; delta++) {
      const step = currentStep + delta;
      if (lastVerifiedStep !== null && step <= lastVerifiedStep) {
        continue;
      }
      const candidate = this.computeStepCode(secret, step);
      const candidateBuf = Buffer.from(candidate, 'utf8');
      if (candidateBuf.length === expectedBuf.length && timingSafeEqual(candidateBuf, expectedBuf)) {
        return { valid: true, matchedStep: step };
      }
    }
    return { valid: false, matchedStep: null };
  }

  generateRecoveryCodes(count = 10): Array<{ raw: string; hash: string }> {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const results: Array<{ raw: string; hash: string }> = [];
    for (let i = 0; i < count; i++) {
      let partA = '';
      let partB = '';
      for (let j = 0; j < 4; j++) {
        partA += chars[randomInt(chars.length)]!;
        partB += chars[randomInt(chars.length)]!;
      }
      const raw = `${partA}-${partB}`;
      results.push({ raw, hash: sha256Hex(raw.toUpperCase()) });
    }
    return results;
  }

  hashRecoveryCode(rawCode: string): string {
    const normalized = rawCode.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
    return sha256Hex(normalized);
  }

  signChallengeToken(payload: {
    userId: string;
    rememberMe: boolean;
    ver: number;
    exp: number;
  }): string {
    const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sig = createHmac('sha256', this.signingSecret)
      .update(`mfa-challenge:${encoded}`)
      .digest('base64url');
    return `${encoded}.${sig}`;
  }

  verifyChallengeToken(
    token: string,
    nowEpochSeconds = Math.floor(Date.now() / 1000),
  ): { userId: string; rememberMe: boolean; ver: number } | null {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [encoded, sig] = parts;
    if (!encoded || !sig) return null;
    const expectedSig = createHmac('sha256', this.signingSecret)
      .update(`mfa-challenge:${encoded}`)
      .digest('base64url');
    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      return null;
    }
    try {
      const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as {
        userId?: string;
        rememberMe?: boolean;
        ver?: number;
        exp?: number;
      };
      if (
        !parsed.userId ||
        typeof parsed.ver !== 'number' ||
        typeof parsed.exp !== 'number' ||
        parsed.exp <= nowEpochSeconds
      ) {
        return null;
      }
      return {
        userId: parsed.userId,
        rememberMe: Boolean(parsed.rememberMe),
        ver: parsed.ver,
      };
    } catch {
      return null;
    }
  }
}
