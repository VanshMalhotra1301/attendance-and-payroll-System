import type { OrgContext } from '@shared/kernel';
import { AppError } from '@shared/kernel';
import type { TransactionScope, UnitOfWork } from '@shared/persistence';
import type { ActivityLog } from '@modules/audit/domain/activity-log';
import type { NotificationOutbox } from '@modules/notification/domain/notification';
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
  Branch,
  Department,
  Designation,
  Holiday,
  HolidayCalendar,
  OrganisationSettings,
  WorkShift,
} from '@modules/company/domain/company';
import type {
  Employee,
  EmployeeDocument,
  EmployeeSalaryPackage,
} from '@modules/employee/domain/employee';
import type {
  AttendancePunch,
  AttendanceRecord,
  AttendanceRegularizationRequest,
  ShiftAssignment,
} from '@modules/attendance/domain/attendance';
import type { LeaveBalance, LeaveRequest, LeaveType } from '@modules/leave/domain/leave';
import type {
  AdvanceRepayment,
  EmployeeAdvance,
  PayrollEntry,
  PayrollPolicy,
  PayrollRun,
  Payslip,
  SalaryComponent,
  SalaryPayment,
  SalaryStructureTemplate,
} from '@modules/payroll/domain/payroll';

export interface InMemoryDatabaseSnapshot {
  organisationSettings: OrganisationSettings | null;
  users: Map<string, User>;
  userSessions: Map<string, UserSession>;
  inviteTokens: Map<string, InviteToken>;
  passwordResetTokens: Map<string, PasswordResetToken>;
  loginAttempts: LoginAttempt[];
  mfaConfigurations: Map<string, MfaConfiguration>;
  mfaRecoveryCodes: Map<string, MfaRecoveryCode>;
  branches: Map<string, Branch>;
  departments: Map<string, Department>;
  designations: Map<string, Designation>;
  workShifts: Map<string, WorkShift>;
  holidayCalendars: Map<string, HolidayCalendar>;
  holidays: Map<string, Holiday>;
  employees: Map<string, Employee>;
  employeeDocuments: Map<string, EmployeeDocument>;
  salaryPackages: Map<string, EmployeeSalaryPackage>;
  shiftAssignments: Map<string, ShiftAssignment>;
  attendanceRecords: Map<string, AttendanceRecord>;
  attendancePunches: Map<string, AttendancePunch>;
  regularizations: Map<string, AttendanceRegularizationRequest>;
  leaveTypes: Map<string, LeaveType>;
  leaveBalances: Map<string, LeaveBalance>;
  leaveRequests: Map<string, LeaveRequest>;
  payrollPolicies: Map<string, PayrollPolicy>;
  salaryComponents: Map<string, SalaryComponent>;
  salaryTemplates: Map<string, SalaryStructureTemplate>;
  payrollRuns: Map<string, PayrollRun>;
  payrollEntries: Map<string, PayrollEntry>;
  payslips: Map<string, Payslip>;
  salaryPayments: Map<string, SalaryPayment>;
  employeeAdvances: Map<string, EmployeeAdvance>;
  advanceRepayments: Map<string, AdvanceRepayment>;
  activityLogs: ActivityLog[];
  notifications: Map<string, NotificationOutbox>;
}

export function createEmptyInMemoryStore(): InMemoryDatabaseSnapshot {
  return {
    organisationSettings: null,
    users: new Map(),
    userSessions: new Map(),
    inviteTokens: new Map(),
    passwordResetTokens: new Map(),
    loginAttempts: [],
    mfaConfigurations: new Map(),
    mfaRecoveryCodes: new Map(),
    branches: new Map(),
    departments: new Map(),
    designations: new Map(),
    workShifts: new Map(),
    holidayCalendars: new Map(),
    holidays: new Map(),
    employees: new Map(),
    employeeDocuments: new Map(),
    salaryPackages: new Map(),
    shiftAssignments: new Map(),
    attendanceRecords: new Map(),
    attendancePunches: new Map(),
    regularizations: new Map(),
    leaveTypes: new Map(),
    leaveBalances: new Map(),
    leaveRequests: new Map(),
    payrollPolicies: new Map(),
    salaryComponents: new Map(),
    salaryTemplates: new Map(),
    payrollRuns: new Map(),
    payrollEntries: new Map(),
    payslips: new Map(),
    salaryPayments: new Map(),
    employeeAdvances: new Map(),
    advanceRepayments: new Map(),
    activityLogs: [],
    notifications: new Map(),
  };
}

export class InMemoryUnitOfWork implements UnitOfWork {
  private txCounter = 0;

  constructor(private store: InMemoryDatabaseSnapshot) {}

  async runInTransaction<T>(fn: (tx: TransactionScope) => Promise<T>): Promise<T> {
    const backup = structuredClone(this.store);
    const tx: TransactionScope = { txId: `mem_tx_${++this.txCounter}` };
    try {
      return await fn(tx);
    } catch (error) {
      this.restoreFrom(backup);
      throw error;
    }
  }

  async runInOrgTransaction<T>(_ctx: OrgContext, fn: (tx: TransactionScope) => Promise<T>): Promise<T> {
    return this.runInTransaction(fn);
  }

  private restoreFrom(backup: InMemoryDatabaseSnapshot): void {
    this.store.organisationSettings = backup.organisationSettings;
    this.store.users = backup.users;
    this.store.userSessions = backup.userSessions;
    this.store.inviteTokens = backup.inviteTokens;
    this.store.passwordResetTokens = backup.passwordResetTokens;
    this.store.loginAttempts = backup.loginAttempts;
    this.store.mfaConfigurations = backup.mfaConfigurations;
    this.store.mfaRecoveryCodes = backup.mfaRecoveryCodes;
    this.store.branches = backup.branches;
    this.store.departments = backup.departments;
    this.store.designations = backup.designations;
    this.store.workShifts = backup.workShifts;
    this.store.holidayCalendars = backup.holidayCalendars;
    this.store.holidays = backup.holidays;
    this.store.employees = backup.employees;
    this.store.employeeDocuments = backup.employeeDocuments;
    this.store.salaryPackages = backup.salaryPackages;
    this.store.shiftAssignments = backup.shiftAssignments;
    this.store.attendanceRecords = backup.attendanceRecords;
    this.store.attendancePunches = backup.attendancePunches;
    this.store.regularizations = backup.regularizations;
    this.store.leaveTypes = backup.leaveTypes;
    this.store.leaveBalances = backup.leaveBalances;
    this.store.leaveRequests = backup.leaveRequests;
    this.store.payrollPolicies = backup.payrollPolicies;
    this.store.salaryComponents = backup.salaryComponents;
    this.store.salaryTemplates = backup.salaryTemplates;
    this.store.payrollRuns = backup.payrollRuns;
    this.store.payrollEntries = backup.payrollEntries;
    this.store.payslips = backup.payslips;
    this.store.salaryPayments = backup.salaryPayments;
    this.store.employeeAdvances = backup.employeeAdvances;
    this.store.advanceRepayments = backup.advanceRepayments;
    this.store.activityLogs = backup.activityLogs;
    this.store.notifications = backup.notifications;
  }
}

export function assertExpectedVersion(
  existingVersion: number | undefined,
  expectedVersion: number | undefined,
  entityName: string,
): void {
  if (existingVersion !== undefined && expectedVersion !== undefined && existingVersion !== expectedVersion) {
    throw new AppError(
      'CONCURRENT_MODIFICATION',
      `${entityName} was modified concurrently (expected v${expectedVersion}, found v${existingVersion}).`,
    );
  }
}
