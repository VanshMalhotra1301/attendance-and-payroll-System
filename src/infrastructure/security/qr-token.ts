import type { QrPunchAction, QrTokenPayload, QrTokenPort } from '@modules/attendance/application/ports';
import { AppError, type Clock, type IdGenerator } from '@shared/kernel';

interface WireQrPayload {
  typ: 'ATTENDANCE_QR';
  org: 'BHAWANI_AUTO_PARTS';
  jti: string;
  bid: string | null;
  act: QrPunchAction | null;
  iat: number;
  exp: number;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(b64u: string): Uint8Array {
  const padded = b64u.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64u.length % 4)) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function hmacSha256(secret: string, message: string): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return new Uint8Array(sig);
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i]! ^ b[i]!;
  }
  return diff === 0;
}

export class HmacQrTokenService implements QrTokenPort {
  constructor(
    private readonly secret: string,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  async signToken(input: {
    branchId: string | null;
    punchType: QrPunchAction | null;
    ttlSeconds: number;
  }): Promise<{
    readonly token: string;
    readonly issuedAtUtc: string;
    readonly expiresAtUtc: string;
    readonly ttlSeconds: number;
  }> {
    const issuedAtMs = this.clock.now().getTime();
    const ttlSeconds = Math.max(30, Math.min(900, Math.trunc(input.ttlSeconds)));
    const expiresAtMs = issuedAtMs + ttlSeconds * 1000;

    const payload: WireQrPayload = {
      typ: 'ATTENDANCE_QR',
      org: 'BHAWANI_AUTO_PARTS',
      jti: this.ids.nextId(),
      bid: input.branchId,
      act: input.punchType,
      iat: issuedAtMs,
      exp: expiresAtMs,
    };

    const payloadBytes = new TextEncoder().encode(JSON.stringify(payload));
    const payloadB64 = bytesToBase64Url(payloadBytes);
    const signature = await hmacSha256(this.secret, `qr:${payloadB64}`);
    const sigB64 = bytesToBase64Url(signature);

    return {
      token: `${payloadB64}.${sigB64}`,
      issuedAtUtc: new Date(issuedAtMs).toISOString(),
      expiresAtUtc: new Date(expiresAtMs).toISOString(),
      ttlSeconds,
    };
  }

  async verifyToken(token: string): Promise<QrTokenPayload> {
    const parts = token.trim().split('.');
    if (parts.length !== 2 || !parts[0] || !parts[1]) {
      throw new AppError('UNAUTHORIZED', 'Invalid QR attendance token format.');
    }

    const [payloadB64, sigB64] = parts;
    let decodedBytes: Uint8Array;
    let providedSig: Uint8Array;
    try {
      decodedBytes = base64UrlToBytes(payloadB64);
      providedSig = base64UrlToBytes(sigB64);
    } catch {
      throw new AppError('UNAUTHORIZED', 'Malformed QR attendance token encoding.');
    }

    const expectedSig = await hmacSha256(this.secret, `qr:${payloadB64}`);
    if (!constantTimeEqual(providedSig, expectedSig)) {
      throw new AppError('UNAUTHORIZED', 'QR attendance token signature verification failed.');
    }

    let parsed: WireQrPayload;
    try {
      parsed = JSON.parse(new TextDecoder().decode(decodedBytes)) as WireQrPayload;
    } catch {
      throw new AppError('UNAUTHORIZED', 'Invalid QR attendance token payload.');
    }

    if (
      parsed.typ !== 'ATTENDANCE_QR' ||
      parsed.org !== 'BHAWANI_AUTO_PARTS' ||
      typeof parsed.exp !== 'number'
    ) {
      throw new AppError('UNAUTHORIZED', 'Invalid QR attendance token claims.');
    }

    if (this.clock.now().getTime() > parsed.exp) {
      throw new AppError(
        'UNAUTHORIZED',
        'This QR attendance code has expired. Please scan a newly generated code.',
      );
    }

    return {
      tokenId: parsed.jti,
      branchId: parsed.bid ?? null,
      punchType: parsed.act ?? null,
      issuedAtUtc: new Date(parsed.iat).toISOString(),
      expiresAtUtc: new Date(parsed.exp).toISOString(),
    };
  }
}
