import { randomUUID } from 'node:crypto';
import type { Clock, IdGenerator, OrgContext } from '@shared/kernel';
import type { UnitOfWork } from '@shared/persistence';
import type { ActivityLogRepository } from '@modules/audit/repository/activity-log.repository';
import type { AttendanceRepository } from '@modules/attendance/repository/attendance.repository';
import type { CompanyStructureRepository } from '@modules/company/repository/company.repository';
import type { EmployeeRepository } from '@modules/employee/repository/employee.repository';
import type { IdentityRepository } from '@modules/identity/repository/identity.repository';
import type { LeaveRepository } from '@modules/leave/repository/leave.repository';
import type { NotificationRepository } from '@modules/notification/repository/notification.repository';
import type { PayrollRepository } from '@modules/payroll/repository/payroll.repository';
import { AttendanceService } from '@modules/attendance/application/attendance.service';
import { AuditService } from '@modules/audit/application/audit.service';
import { CompanySettingsService } from '@modules/company/application/company.service';
import { EmployeeService } from '@modules/employee/application/employee.service';
import { AuthService } from '@modules/identity/application/auth.service';
import type { TokenUtilsPort } from '@modules/identity/application/ports';
import { LeaveService } from '@modules/leave/application/leave.service';
import { NotificationService } from '@modules/notification/application/notification.service';
import { PayrollService } from '@modules/payroll/application/payroll.service';
import { ReportingService } from '@modules/reporting/application/reporting.service';
import { type AdapterMode, assertMockAuthAllowed, getRuntimeConfig } from './config/runtime';
import {
  MockEmailProvider,
  MockInAppNotificationProvider,
} from './notifications/mock-providers';
import {
  InMemoryAttendanceRepository,
  InMemoryLeaveRepository,
} from './persistence/memory/attendance-leave.memory-repo';
import {
  InMemoryActivityLogRepository,
  InMemoryNotificationRepository,
} from './persistence/memory/audit-notification.memory-repo';
import {
  InMemoryCompanyStructureRepository,
  InMemoryEmployeeRepository,
} from './persistence/memory/company-employee.memory-repo';
import { InMemoryIdentityRepository } from './persistence/memory/identity.memory-repo';
import {
  InMemoryUnitOfWork,
  type InMemoryDatabaseSnapshot,
} from './persistence/memory/memory-store';
import { InMemoryPayrollRepository } from './persistence/memory/payroll.memory-repo';
import { createSeededInMemoryStore } from './persistence/memory/seed';
import {
  PrismaAttendanceRepository,
  PrismaLeaveRepository,
} from './persistence/prisma/attendance-leave.prisma-repo';
import {
  PrismaActivityLogRepository,
  PrismaNotificationRepository,
} from './persistence/prisma/audit-notification.prisma-repo';
import {
  PrismaCompanyStructureRepository,
  PrismaEmployeeRepository,
} from './persistence/prisma/company-employee.prisma-repo';
import { PrismaIdentityRepository } from './persistence/prisma/identity.prisma-repo';
import { getPrismaClient } from './persistence/prisma/prisma-client';
import { PrismaUnitOfWork } from './persistence/prisma/prisma-unit-of-work';
import { PrismaPayrollRepository } from './persistence/prisma/payroll.prisma-repo';
import {
  generateOpaqueToken,
  generateTemporaryPassword,
  ScryptPasswordHasher,
  sha256Hex,
} from './security/password-hasher';
import { HmacQrTokenService } from './security/qr-token';
import { signSessionToken, verifySessionToken } from './security/session-token';
import { CryptoTotpService } from './security/totp';

export interface AppContainer {
  readonly adapterMode: AdapterMode;
  readonly store?: InMemoryDatabaseSnapshot;
  readonly clock: Clock;
  readonly services: {
    readonly auth: AuthService;
    readonly company: CompanySettingsService;
    readonly employee: EmployeeService;
    readonly attendance: AttendanceService;
    readonly leave: LeaveService;
    readonly payroll: PayrollService;
    readonly notification: NotificationService;
    readonly reporting: ReportingService;
    readonly audit: AuditService;
  };
  readonly providers: {
    readonly email: MockEmailProvider;
    readonly inAppNotification: MockInAppNotificationProvider;
  };
  readonly repositories: {
    readonly identity: IdentityRepository;
    readonly company: CompanyStructureRepository;
    readonly employee: EmployeeRepository;
    readonly attendance: AttendanceRepository;
    readonly leave: LeaveRepository;
    readonly payroll: PayrollRepository;
    readonly notification: NotificationRepository;
    readonly activity: ActivityLogRepository;
  };
}

interface ContainerWiringInput {
  readonly adapterMode: AdapterMode;
  readonly store?: InMemoryDatabaseSnapshot;
  readonly clock: Clock;
  readonly uow: UnitOfWork;
  readonly assertAuthAllowed: () => void;
  readonly repositories: {
    readonly identity: IdentityRepository;
    readonly company: CompanyStructureRepository;
    readonly employee: EmployeeRepository;
    readonly attendance: AttendanceRepository;
    readonly leave: LeaveRepository;
    readonly payroll: PayrollRepository;
    readonly notification: NotificationRepository;
    readonly activity: ActivityLogRepository;
  };
}

function assembleAppContainer(input: ContainerWiringInput): AppContainer {
  const config = getRuntimeConfig();
  const ids: IdGenerator = {
    nextId: () => randomUUID(),
  };

  const hasher = new ScryptPasswordHasher();
  const qrTokens = new HmacQrTokenService(config.sessionSigningSecret, input.clock, ids);
  const totp = new CryptoTotpService(config.sessionSigningSecret);
  const tokens: TokenUtilsPort = {
    generateOpaqueToken,
    generateTemporaryPassword,
    sha256Hex,
    signSessionToken: (claims) => signSessionToken(claims, config.sessionSigningSecret),
    verifySessionToken: (token) =>
      verifySessionToken(
        token,
        config.sessionSigningSecret,
        Math.floor(input.clock.now().getTime() / 1000),
      ),
  };

  const emailProvider = new MockEmailProvider(input.clock, ids);
  const inAppProvider = new MockInAppNotificationProvider(input.clock);

  const {
    activity: activityRepo,
    notification: notificationRepo,
    identity: identityRepo,
    company: companyRepo,
    employee: employeeRepo,
    attendance: attendanceRepo,
    leave: leaveRepo,
    payroll: payrollRepo,
  } = input.repositories;

  const audit = new AuditService(activityRepo, input.clock, ids, identityRepo);

  const notification = new NotificationService(
    notificationRepo,
    identityRepo,
    employeeRepo,
    attendanceRepo,
    inAppProvider,
    emailProvider,
    input.uow,
    audit,
    input.clock,
    ids,
  );

  const auth = new AuthService(
    identityRepo,
    companyRepo,
    employeeRepo,
    input.uow,
    hasher,
    tokens,
    totp,
    audit,
    input.clock,
    ids,
    config.sessionTtlSeconds,
    input.assertAuthAllowed,
  );

  const company = new CompanySettingsService(
    companyRepo,
    (ctx: OrgContext) => employeeRepo.countActive(ctx),
    input.uow,
    audit,
    input.clock,
    ids,
  );

  const employee = new EmployeeService(
    employeeRepo,
    companyRepo,
    identityRepo,
    payrollRepo,
    input.uow,
    hasher,
    tokens,
    audit,
    input.clock,
    ids,
    notificationRepo,
  );

  const attendance = new AttendanceService(
    attendanceRepo,
    employeeRepo,
    companyRepo,
    payrollRepo,
    qrTokens,
    input.uow,
    audit,
    input.clock,
    ids,
    notification,
  );

  const leave = new LeaveService(
    leaveRepo,
    employeeRepo,
    companyRepo,
    attendanceRepo,
    payrollRepo,
    input.uow,
    audit,
    input.clock,
    ids,
    notification,
  );

  const payroll = new PayrollService(
    payrollRepo,
    employeeRepo,
    companyRepo,
    attendanceRepo,
    leaveRepo,
    input.uow,
    audit,
    input.clock,
    ids,
    notification,
  );

  const reporting = new ReportingService(
    companyRepo,
    employeeRepo,
    attendanceRepo,
    leaveRepo,
    payrollRepo,
    activityRepo,
    audit,
    input.clock,
  );

  return {
    adapterMode: input.adapterMode,
    store: input.store,
    clock: input.clock,
    services: {
      auth,
      company,
      employee,
      attendance,
      leave,
      payroll,
      notification,
      reporting,
      audit,
    },
    providers: {
      email: emailProvider,
      inAppNotification: inAppProvider,
    },
    repositories: input.repositories,
  };
}

function defaultClock(customClock?: Clock): Clock {
  return (
    customClock ?? {
      now: () => new Date(),
      nowIso: () => new Date().toISOString(),
    }
  );
}

/**
 * Creates an isolated in-memory application container (development & automated tests only).
 * Explicitly throws SECURITY_VIOLATION if called in production.
 */
export function createAppContainer(
  customStore?: InMemoryDatabaseSnapshot,
  customClock?: Clock,
): AppContainer {
  assertMockAuthAllowed();
  const store = customStore ?? createSeededInMemoryStore();
  const clock = defaultClock(customClock);
  const uow = new InMemoryUnitOfWork(store);

  return assembleAppContainer({
    adapterMode: 'memory',
    store,
    clock,
    uow,
    assertAuthAllowed: assertMockAuthAllowed,
    repositories: {
      identity: new InMemoryIdentityRepository(store),
      company: new InMemoryCompanyStructureRepository(store),
      employee: new InMemoryEmployeeRepository(store),
      attendance: new InMemoryAttendanceRepository(store),
      leave: new InMemoryLeaveRepository(store),
      payroll: new InMemoryPayrollRepository(store),
      notification: new InMemoryNotificationRepository(store),
      activity: new InMemoryActivityLogRepository(store),
    },
  });
}

/**
 * Creates a PostgreSQL / Supabase-backed application container via Prisma repositories.
 */
export function createPrismaAppContainer(customClock?: Clock): AppContainer {
  const clock = defaultClock(customClock);
  const prisma = getPrismaClient();
  const uow = new PrismaUnitOfWork(prisma);

  return assembleAppContainer({
    adapterMode: 'prisma',
    clock,
    uow,
    assertAuthAllowed: () => {
      if (getRuntimeConfig().adapterMode !== 'prisma') {
        assertMockAuthAllowed();
      }
    },
    repositories: {
      identity: new PrismaIdentityRepository(uow),
      company: new PrismaCompanyStructureRepository(uow),
      employee: new PrismaEmployeeRepository(uow),
      attendance: new PrismaAttendanceRepository(uow),
      leave: new PrismaLeaveRepository(uow),
      payroll: new PrismaPayrollRepository(uow),
      notification: new PrismaNotificationRepository(uow),
      activity: new PrismaActivityLogRepository(uow),
    },
  });
}

const globalForContainer = globalThis as typeof globalThis & {
  __bhawaniContainer?: AppContainer;
  __bhawaniAdapterMode?: AdapterMode;
  __bhawaniSigningSecret?: string;
};

export function getAppContainer(): AppContainer {
  const config = getRuntimeConfig();
  if (
    !globalForContainer.__bhawaniContainer ||
    globalForContainer.__bhawaniAdapterMode !== config.adapterMode ||
    globalForContainer.__bhawaniSigningSecret !== config.sessionSigningSecret
  ) {
    globalForContainer.__bhawaniContainer =
      config.adapterMode === 'prisma' ? createPrismaAppContainer() : createAppContainer();
    globalForContainer.__bhawaniAdapterMode = config.adapterMode;
    globalForContainer.__bhawaniSigningSecret = config.sessionSigningSecret;
  }
  return globalForContainer.__bhawaniContainer;
}

export const getContainer = getAppContainer;

export function resetAppContainerForTests(
  customStore?: InMemoryDatabaseSnapshot,
  customClock?: Clock,
): AppContainer {
  const config = getRuntimeConfig();
  globalForContainer.__bhawaniContainer = createAppContainer(customStore, customClock);
  globalForContainer.__bhawaniAdapterMode = 'memory';
  globalForContainer.__bhawaniSigningSecret = config.sessionSigningSecret;
  return globalForContainer.__bhawaniContainer;
}

export const resetContainerForTests = resetAppContainerForTests;
