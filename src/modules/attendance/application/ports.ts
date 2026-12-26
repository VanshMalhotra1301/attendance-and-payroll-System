import type { PunchType } from '../domain/attendance';

export type QrPunchAction = Extract<PunchType, 'CHECK_IN' | 'CHECK_OUT'>;

export interface QrTokenPayload {
  readonly tokenId: string;
  readonly branchId: string | null;
  readonly punchType: QrPunchAction | null;
  readonly issuedAtUtc: string;
  readonly expiresAtUtc: string;
}

export interface QrTokenPort {
  signToken(input: {
    branchId: string | null;
    punchType: QrPunchAction | null;
    ttlSeconds: number;
  }): Promise<{
    readonly token: string;
    readonly issuedAtUtc: string;
    readonly expiresAtUtc: string;
    readonly ttlSeconds: number;
  }>;
  verifyToken(token: string): Promise<QrTokenPayload>;
}
