import { AppError } from '@shared/kernel';
import { buildPaginatedResult, type PaginatedResult, type PaginationParams } from '@shared/persistence';
import type {
  InviteToken,
  LoginAttempt,
  MfaConfiguration,
  MfaRecoveryCode,
  PasswordResetToken,
  User,
  UserSession,
} from '@modules/identity/domain/identity';
import type {
  IdentityRepository,
  LoginAttemptFilter,
  UserDirectoryEntry,
} from '@modules/identity/repository/identity.repository';
import type { InMemoryDatabaseSnapshot } from './memory-store';

export class InMemoryIdentityRepository implements IdentityRepository {
  constructor(private readonly store: InMemoryDatabaseSnapshot) {}

  async listUsers(): Promise<readonly User[]> {
    return Array.from(this.store.users.values())
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .map((u) => structuredClone(u));
  }

  async findUserById(userId: string): Promise<User | null> {
    const found = this.store.users.get(userId);
    return found ? structuredClone(found) : null;
  }

  async findUserByEmail(email: string): Promise<User | null> {
    const normalized = email.trim().toLowerCase();
    const found = Array.from(this.store.users.values()).find((u) => u.email === normalized);
    return found ? structuredClone(found) : null;
  }

  async findUserByEmployeeId(employeeId: string): Promise<User | null> {
    const found = Array.from(this.store.users.values()).find((u) => u.employeeId === employeeId);
    return found ? structuredClone(found) : null;
  }

  async countActiveOwners(): Promise<number> {
    return Array.from(this.store.users.values()).filter(
      (u) => u.role === 'OWNER' && u.status === 'ACTIVE',
    ).length;
  }

  async saveUser(user: User): Promise<void> {
    const dup = Array.from(this.store.users.values()).find(
      (u) => u.email === user.email && u.id !== user.id,
    );
    if (dup) {
      throw new AppError('CONFLICT', `User email "${user.email}" already exists.`);
    }
    this.store.users.set(user.id, structuredClone(user));
  }

  async createSession(session: UserSession): Promise<void> {
    this.store.userSessions.set(session.id, structuredClone(session));
  }

  async findSessionById(sessionId: string): Promise<UserSession | null> {
    const found = this.store.userSessions.get(sessionId);
    return found ? structuredClone(found) : null;
  }

  async findSessionWithUserById(
    sessionId: string,
  ): Promise<{ readonly session: UserSession; readonly user: User } | null> {
    const session = this.store.userSessions.get(sessionId);
    if (!session) return null;
    const user = this.store.users.get(session.userId);
    if (!user) return null;
    return {
      session: structuredClone(session),
      user: structuredClone(user),
    };
  }

  async listSessionsForUser(userId: string, includeRevoked = false): Promise<readonly UserSession[]> {
    return Array.from(this.store.userSessions.values())
      .filter((s) => s.userId === userId)
      .filter((s) => (includeRevoked ? true : s.revokedAt === null))
      .sort((a, b) => b.lastSeenAt.getTime() - a.lastSeenAt.getTime())
      .map((s) => structuredClone(s));
  }

  async updateSession(session: UserSession): Promise<void> {
    this.store.userSessions.set(session.id, structuredClone(session));
  }

  async touchSessionActivity(
    sessionId: string,
    lastSeenAt: Date,
    ipAddress: string | null,
    expiresAt?: Date,
  ): Promise<void> {
    const existing = this.store.userSessions.get(sessionId);
    if (existing && existing.revokedAt === null) {
      this.store.userSessions.set(sessionId, {
        ...existing,
        lastSeenAt,
        ipAddress: ipAddress ?? existing.ipAddress,
        ...(expiresAt ? { expiresAt } : {}),
      });
    }
  }

  async setSessionClosingGrace(sessionId: string, graceExpiresAt: Date): Promise<void> {
    const existing = this.store.userSessions.get(sessionId);
    if (existing && existing.revokedAt === null && existing.expiresAt > graceExpiresAt) {
      this.store.userSessions.set(sessionId, {
        ...existing,
        expiresAt: graceExpiresAt,
      });
    }
  }

  async revokeSessionById(sessionId: string, revokedAt: Date): Promise<void> {
    const existing = this.store.userSessions.get(sessionId);
    if (existing && existing.revokedAt === null) {
      this.store.userSessions.set(sessionId, { ...existing, revokedAt });
    }
  }

  async revokeUserSessions(userId: string, revokedAt: Date): Promise<void> {
    for (const [id, session] of this.store.userSessions.entries()) {
      if (session.userId === userId && session.revokedAt === null) {
        this.store.userSessions.set(id, { ...session, revokedAt });
      }
    }
  }

  async revokeOtherUserSessions(
    userId: string,
    keepSessionId: string,
    revokedAt: Date,
  ): Promise<number> {
    let count = 0;
    for (const [id, session] of this.store.userSessions.entries()) {
      if (session.userId === userId && session.id !== keepSessionId && session.revokedAt === null) {
        this.store.userSessions.set(id, { ...session, revokedAt });
        count += 1;
      }
    }
    return count;
  }

  async createInviteToken(invite: InviteToken): Promise<void> {
    this.store.inviteTokens.set(invite.id, structuredClone(invite));
  }

  async findInviteByTokenHash(tokenHash: string): Promise<InviteToken | null> {
    const found = Array.from(this.store.inviteTokens.values()).find((i) => i.tokenHash === tokenHash);
    return found ? structuredClone(found) : null;
  }

  async listInvitesForEmployee(employeeId: string): Promise<readonly InviteToken[]> {
    return Array.from(this.store.inviteTokens.values())
      .filter((i) => i.employeeId === employeeId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((i) => structuredClone(i));
  }

  async saveInviteToken(invite: InviteToken): Promise<void> {
    this.store.inviteTokens.set(invite.id, structuredClone(invite));
  }

  async createPasswordResetToken(token: PasswordResetToken): Promise<void> {
    this.store.passwordResetTokens.set(token.id, structuredClone(token));
  }

  async findPasswordResetByHash(tokenHash: string): Promise<PasswordResetToken | null> {
    const found = Array.from(this.store.passwordResetTokens.values()).find(
      (t) => t.tokenHash === tokenHash,
    );
    return found ? structuredClone(found) : null;
  }

  async savePasswordResetToken(token: PasswordResetToken): Promise<void> {
    this.store.passwordResetTokens.set(token.id, structuredClone(token));
  }

  async createLoginAttempt(attempt: LoginAttempt): Promise<void> {
    this.store.loginAttempts.push(structuredClone(attempt));
  }

  async listLoginAttempts(
    filter: LoginAttemptFilter,
    pagination: PaginationParams,
  ): Promise<PaginatedResult<LoginAttempt>> {
    const filtered = this.store.loginAttempts
      .filter((a) => (filter.userId ? a.userId === filter.userId : true))
      .filter((a) => (filter.email ? a.email.includes(filter.email.trim().toLowerCase()) : true))
      .filter((a) => (filter.outcome ? a.outcome === filter.outcome : true))
      .filter((a) => (filter.fromDate ? a.occurredAt.toISOString().slice(0, 10) >= filter.fromDate : true))
      .filter((a) => (filter.toDate ? a.occurredAt.toISOString().slice(0, 10) <= filter.toDate : true))
      .sort((a, b) => b.occurredAt.getTime() - a.occurredAt.getTime());

    const start = (pagination.page - 1) * pagination.pageSize;
    return buildPaginatedResult(
      filtered.slice(start, start + pagination.pageSize).map((item) => structuredClone(item)),
      filtered.length,
      pagination.page,
      pagination.pageSize,
    );
  }

  async findMfaByUserId(userId: string): Promise<MfaConfiguration | null> {
    const found = Array.from(this.store.mfaConfigurations.values()).find((m) => m.userId === userId);
    return found ? structuredClone(found) : null;
  }

  async saveMfaConfiguration(config: MfaConfiguration): Promise<void> {
    this.store.mfaConfigurations.set(config.id, structuredClone(config));
  }

  async listRecoveryCodes(userId: string): Promise<readonly MfaRecoveryCode[]> {
    return Array.from(this.store.mfaRecoveryCodes.values())
      .filter((c) => c.userId === userId)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .map((c) => structuredClone(c));
  }

  async replaceRecoveryCodes(userId: string, codes: readonly MfaRecoveryCode[]): Promise<void> {
    for (const [id, existing] of this.store.mfaRecoveryCodes.entries()) {
      if (existing.userId === userId) {
        this.store.mfaRecoveryCodes.delete(id);
      }
    }
    for (const code of codes) {
      this.store.mfaRecoveryCodes.set(code.id, structuredClone(code));
    }
  }

  async markRecoveryCodeUsed(codeId: string, usedAt: Date): Promise<void> {
    const existing = this.store.mfaRecoveryCodes.get(codeId);
    if (existing) {
      this.store.mfaRecoveryCodes.set(codeId, { ...existing, usedAt });
    }
  }

  async listUserDirectory(): Promise<readonly UserDirectoryEntry[]> {
    return Array.from(this.store.users.values())
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .map((u) => ({
        id: u.id,
        fullName: u.fullName,
        email: u.email,
        role: u.role,
      }));
  }

  async deleteUser(userId: string): Promise<void> {
    this.store.users.delete(userId);
    for (const [id, session] of this.store.userSessions.entries()) {
      if (session.userId === userId) {
        this.store.userSessions.delete(id);
      }
    }
    for (const [id, invite] of this.store.inviteTokens.entries()) {
      if (invite.userId === userId) {
        this.store.inviteTokens.delete(id);
      }
    }
    for (const [id, reset] of this.store.passwordResetTokens.entries()) {
      if (reset.userId === userId) {
        this.store.passwordResetTokens.delete(id);
      }
    }
    for (const [id, mfa] of this.store.mfaConfigurations.entries()) {
      if (mfa.userId === userId) {
        this.store.mfaConfigurations.delete(id);
      }
    }
    for (const [id, code] of this.store.mfaRecoveryCodes.entries()) {
      if (code.userId === userId) {
        this.store.mfaRecoveryCodes.delete(id);
      }
    }
    for (let i = 0; i < this.store.loginAttempts.length; i++) {
      const attempt = this.store.loginAttempts[i];
      if (attempt && attempt.userId === userId) {
        this.store.loginAttempts[i] = { ...attempt, userId: null };
      }
    }
    for (const [id, notif] of this.store.notifications.entries()) {
      if (notif.recipientUserId === userId) {
        this.store.notifications.set(id, { ...notif, recipientUserId: null });
      }
    }
  }
}
