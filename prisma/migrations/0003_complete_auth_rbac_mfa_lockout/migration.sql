-- AlterTable
ALTER TABLE "organisation_settings" ADD COLUMN     "bootstrapCompletedAt" TIMESTAMPTZ(6),
ADD COLUMN     "enforcePasswordReuseCount" INTEGER NOT NULL DEFAULT 3,
ADD COLUMN     "lockoutDurationMinutes" INTEGER NOT NULL DEFAULT 15,
ADD COLUMN     "maxFailedLoginAttempts" INTEGER NOT NULL DEFAULT 5,
ADD COLUMN     "minPasswordLength" INTEGER NOT NULL DEFAULT 10,
ADD COLUMN     "rememberMeDays" INTEGER NOT NULL DEFAULT 30,
ADD COLUMN     "requireMfaForOwner" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "sessionMaxAgeMinutes" INTEGER NOT NULL DEFAULT 10080;

-- AlterTable
ALTER TABLE "user_sessions" ADD COLUMN     "browserName" VARCHAR(80),
ADD COLUMN     "deviceLabel" VARCHAR(160),
ADD COLUMN     "rememberMe" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "failedLoginCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "lastFailedLoginAt" TIMESTAMPTZ(6),
ADD COLUMN     "lockedUntil" TIMESTAMPTZ(6),
ADD COLUMN     "mfaEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "mustChangePassword" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "passwordChangedAt" TIMESTAMPTZ(6),
ADD COLUMN     "previousPasswordHashesJson" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "profileImageUrl" TEXT;

-- CreateTable
CREATE TABLE "login_attempts" (
    "id" UUID NOT NULL,
    "email" VARCHAR(320) NOT NULL,
    "userId" UUID,
    "outcome" VARCHAR(40) NOT NULL,
    "failureReason" VARCHAR(160),
    "ipAddress" VARCHAR(64),
    "userAgent" VARCHAR(512),
    "occurredAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "login_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mfa_configurations" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "encryptedSecret" TEXT NOT NULL,
    "pendingSecretEncrypted" TEXT,
    "isEnabled" BOOLEAN NOT NULL DEFAULT false,
    "enabledAt" TIMESTAMPTZ(6),
    "lastVerifiedStep" INTEGER,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "mfa_configurations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mfa_recovery_codes" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "codeHash" CHAR(64) NOT NULL,
    "usedAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mfa_recovery_codes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "login_attempts_email_occurredAt_idx" ON "login_attempts"("email", "occurredAt" DESC);

-- CreateIndex
CREATE INDEX "login_attempts_userId_occurredAt_idx" ON "login_attempts"("userId", "occurredAt" DESC);

-- CreateIndex
CREATE INDEX "login_attempts_occurredAt_idx" ON "login_attempts"("occurredAt" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "mfa_configurations_userId_key" ON "mfa_configurations"("userId");

-- CreateIndex
CREATE INDEX "mfa_recovery_codes_userId_usedAt_idx" ON "mfa_recovery_codes"("userId", "usedAt");

-- CreateIndex
CREATE UNIQUE INDEX "mfa_recovery_codes_userId_codeHash_key" ON "mfa_recovery_codes"("userId", "codeHash");

-- CreateIndex
CREATE INDEX "users_lockedUntil_idx" ON "users"("lockedUntil");

-- AddForeignKey
ALTER TABLE "login_attempts" ADD CONSTRAINT "login_attempts_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mfa_configurations" ADD CONSTRAINT "mfa_configurations_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mfa_recovery_codes" ADD CONSTRAINT "mfa_recovery_codes_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Enable Row Level Security on new authentication tables (PostgREST lockdown)
ALTER TABLE "login_attempts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mfa_configurations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mfa_recovery_codes" ENABLE ROW LEVEL SECURITY;