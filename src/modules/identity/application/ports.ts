import type { OrgRole } from '@shared/kernel';

export interface PasswordHasherPort {
  hash(plainText: string): string;
  verify(plainText: string, storedHash: string): boolean;
}

export interface TokenUtilsPort {
  generateOpaqueToken(): { raw: string; hash: string };
  generateTemporaryPassword(): string;
  sha256Hex(raw: string): string;
  signSessionToken(claims: {
    sid: string;
    sub: string;
    role: OrgRole;
    ver: number;
    iat: number;
    exp: number;
  }): Promise<string>;
  verifySessionToken(token: string): Promise<{
    sid: string;
    sub: string;
    role: OrgRole;
    ver: number;
    iat: number;
    exp: number;
  } | null>;
}

export interface TotpServicePort {
  generateSecret(): string;
  encryptSecret(secret: string): string;
  decryptSecret(payload: string): string;
  buildOtpAuthUri(email: string, secret: string, issuer?: string): string;
  renderQrSvg(otpAuthUri: string): Promise<string>;
  verifyCode(
    secret: string,
    rawCode: string,
    nowMs?: number,
    lastVerifiedStep?: number | null,
    windowSteps?: number,
  ): { valid: boolean; matchedStep: number | null };
  generateRecoveryCodes(count?: number): Array<{ raw: string; hash: string }>;
  hashRecoveryCode(rawCode: string): string;
  signChallengeToken(payload: {
    userId: string;
    rememberMe: boolean;
    ver: number;
    exp: number;
  }): string;
  verifyChallengeToken(
    token: string,
    nowEpochSeconds?: number,
  ): { userId: string; rememberMe: boolean; ver: number } | null;
}
