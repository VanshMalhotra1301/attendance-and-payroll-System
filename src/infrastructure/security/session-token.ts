import type { OrgRole } from '@shared/kernel';

export interface SessionTokenClaims {
  readonly sid: string;
  readonly sub: string;
  readonly role: OrgRole;
  readonly ver: number;
  readonly tid: string;
  readonly iat: number;
  readonly exp: number;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i] ?? 0);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(input: string): Uint8Array {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (input.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  const enc = new TextEncoder();
  return crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
}

export async function signSessionToken(
  claims: SessionTokenClaims,
  secret: string,
): Promise<string> {
  const enc = new TextEncoder();
  const header = toBase64Url(enc.encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));
  const payload = toBase64Url(enc.encode(JSON.stringify(claims)));
  const signingInput = `${header}.${payload}`;
  const key = await importHmacKey(secret);
  const sigBuffer = await crypto.subtle.sign('HMAC', key, enc.encode(signingInput));
  const signature = toBase64Url(new Uint8Array(sigBuffer));
  return `${signingInput}.${signature}`;
}

export async function verifySessionToken(
  token: string,
  secret: string,
  nowEpochSeconds: number = Math.floor(Date.now() / 1000),
): Promise<SessionTokenClaims | null> {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [header, payload, sig] = parts;
    if (!header || !payload || !sig) return null;

    const enc = new TextEncoder();
    const key = await importHmacKey(secret);
    const sigBytes = fromBase64Url(sig);
    const sigBuffer = new ArrayBuffer(sigBytes.byteLength);
    new Uint8Array(sigBuffer).set(sigBytes);
    const valid = await crypto.subtle.verify(
      'HMAC',
      key,
      sigBuffer,
      enc.encode(`${header}.${payload}`),
    );
    if (!valid) return null;

    const decoded = JSON.parse(new TextDecoder().decode(fromBase64Url(payload))) as SessionTokenClaims;
    if (
      !decoded ||
      typeof decoded.sid !== 'string' ||
      typeof decoded.tid !== 'string' ||
      decoded.tid.length === 0 ||
      typeof decoded.exp !== 'number'
    ) {
      return null;
    }
    if (decoded.exp <= nowEpochSeconds) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}
