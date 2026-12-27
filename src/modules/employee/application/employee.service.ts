import { createHash } from 'node:crypto';
import type {
  ArchiveEmployeeRequest,
  CreateEmployeeRequest,
  CreateSalaryRevisionRequest,
  EmployeeDocumentDto,
  EmployeeDto,
  SalaryPackageDto,
  ToggleEmployeeStatusRequest,
  UpdateEmployeeRequest,
  UpdateSelfProfileRequest,
  UploadEmployeeDocumentRequest,
} from '@shared/contracts';
import {
  AppError,
  asLocalDate,
  authorizeAnyPermission,
  authorizePermission,
  formatMoneyFromMinor,
  hasPermission,
  type Clock,
  type IdGenerator,
  type LocalDateString,
  type OrgContext,
} from '@shared/kernel';
import type { PaginatedResult, PaginationParams, TransactionScope, UnitOfWork } from '@shared/persistence';
import { validateSafeUpload } from '@shared/security/file-upload';
import type { AuditRecorder } from '@modules/audit/application/audit.service';
import type { CompanyStructureRepository } from '@modules/company/repository/company.repository';
import type { PasswordHasherPort, TokenUtilsPort } from '@modules/identity/application/ports';
import type { IdentityRepository } from '@modules/identity/repository/identity.repository';
import type { PayrollRepository } from '@modules/payroll/repository/payroll.repository';
import type { NotificationRepository } from '@modules/notification/repository/notification.repository';
import { evaluatePasswordStrength } from '@shared/security/password-policy';
import type {
  Employee,
  EmployeeDocument,
  EmployeeProfileDetails,
  EmployeeSalaryPackage,
  EmployeeSalaryPackageItem,
} from '../domain/employee';
import type { EmployeeFilter, EmployeeRepository } from '../repository/employee.repository';
import type { EmployeeProfileInfo } from '@shared/contracts';

function toDomainProfileInfo(
  info: EmployeeProfileInfo | null | undefined,
): EmployeeProfileDetails | null | undefined {
  if (info === undefined) return undefined;
  if (info === null) return null;
  return {
    ...info,
    dateOfBirth: info.dateOfBirth ? asLocalDate(info.dateOfBirth) : null,
  };
}

export interface CreateEmployeeResult {
  readonly employee: EmployeeDto;
  readonly inviteTokenPreview?: string;
  readonly temporaryPasswordOnce?: string;
  readonly linkedUserId?: string;
}

function dayBefore(dateStr: LocalDateString): LocalDateString {
  const dt = new Date(`${dateStr}T00:00:00.000Z`);
  dt.setUTCDate(dt.getUTCDate() - 1);
  return asLocalDate(dt.toISOString().slice(0, 10));
}

export class EmployeeService {
  constructor(
    private readonly employeeRepo: EmployeeRepository,
    private readonly companyRepo: CompanyStructureRepository,
    private readonly identityRepo: IdentityRepository,
    private readonly payrollRepo: PayrollRepository,
    private readonly uow: UnitOfWork,
    private readonly hasher: PasswordHasherPort,
    private readonly tokens: TokenUtilsPort,
    private readonly audit: AuditRecorder,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
    private readonly notificationRepo?: NotificationRepository,
  ) {}

  async listEmployees(
    ctx: OrgContext,
    filter: EmployeeFilter,
    pagination: PaginationParams,
  ): Promise<PaginatedResult<EmployeeDto>> {
    if (!hasPermission(ctx, 'employee:read_all')) {
      if (!ctx.employeeId) {
        return { items: [], totalItems: 0, page: 1, pageSize: pagination.pageSize, totalPages: 1 };
      }
      const own = await this.employeeRepo.findById(ctx, ctx.employeeId);
      const items = own ? [await this.toDto(ctx, own)] : [];
      return { items, totalItems: items.length, page: 1, pageSize: pagination.pageSize, totalPages: 1 };
    }

    const page = await this.employeeRepo.list(ctx, filter, pagination);
    if (page.items.length === 0) {
      return { ...page, items: [] };
    }
    const canSeeSalary = hasPermission(ctx, 'employee:salary:read_all');
    const todayLocal = asLocalDate(this.clock.now().toISOString().slice(0, 10));
    const empIds = page.items.map((e) => e.id);

    const [branches, depts, desigs, salaryPackagesMap] = await Promise.all([
      this.companyRepo.listBranches(ctx),
      this.companyRepo.listDepartments(ctx),
      this.companyRepo.listDesignations(ctx),
      canSeeSalary
        ? this.employeeRepo.listEffectiveSalaryPackagesMap(ctx, empIds, todayLocal)
        : Promise.resolve(new Map<string, EmployeeSalaryPackage>()),
    ]);

    const branchMap = new Map(branches.map((b) => [b.id, b.name]));
    const deptMap = new Map(depts.map((d) => [d.id, d.name]));
    const desigMap = new Map(desigs.map((d) => [d.id, d.title]));

    const items: EmployeeDto[] = page.items.map((e) => {
      const pkg = canSeeSalary ? (salaryPackagesMap.get(e.id) ?? null) : null;
      const salaryCurrency = pkg?.currency ?? ctx.orgCurrency;
      const monthlySalaryMinor = canSeeSalary && pkg ? Number(pkg.monthlyCtcMinor) : null;
      return {
        id: e.id,
        employeeCode: e.employeeCode,
        firstName: e.firstName,
        lastName: e.lastName,
        fullName: `${e.firstName} ${e.lastName}`,
        workEmail: e.workEmail,
        phone: e.phone,
        branchId: e.branchId,
        branchName: branchMap.get(e.branchId),
        departmentId: e.departmentId,
        departmentName: e.departmentId ? (deptMap.get(e.departmentId) ?? null) : null,
        designationId: e.designationId,
        designationTitle: e.designationId ? (desigMap.get(e.designationId) ?? null) : null,
        managerId: e.managerId,
        employmentType: e.employmentType,
        status: e.status,
        joiningDate: e.joiningDate,
        terminationDate: e.terminationDate,
        lastWorkingDate: e.lastWorkingDate ?? null,
        exitType: e.exitType ?? null,
        exitReason: e.exitReason ?? null,
        exitNotes: e.exitNotes ?? null,
        archivedAt: e.archivedAt ? e.archivedAt.toISOString() : null,
        monthlySalaryMinor,
        monthlySalaryFormatted:
          monthlySalaryMinor !== null ? formatMoneyFromMinor(monthlySalaryMinor, salaryCurrency) : null,
        currency: salaryCurrency,
        bankAccountMasked: canSeeSalary ? e.bankAccountMasked : null,
        bankIfscOrRouting: canSeeSalary ? e.bankIfscOrRouting : null,
        profileInfo: e.profileInfo ?? null,
        version: e.version,
      };
    });
    return { ...page, items };
  }

  async getEmployeeById(ctx: OrgContext, employeeId: string): Promise<EmployeeDto> {
    if (!hasPermission(ctx, 'employee:read_all') && ctx.employeeId !== employeeId) {
      throw new AppError('FORBIDDEN', 'Employees may only view their own profile.');
    }
    const found = await this.employeeRepo.findById(ctx, employeeId);
    if (!found) {
      throw new AppError('NOT_FOUND', 'Employee not found.');
    }
    return this.toDto(ctx, found);
  }

  async getSelfProfile(ctx: OrgContext): Promise<EmployeeDto> {
    if (!ctx.employeeId) {
      throw new AppError('FORBIDDEN', 'No employee profile is linked to this account.');
    }
    return this.getEmployeeById(ctx, ctx.employeeId);
  }

  async updateSelfProfile(
    ctx: OrgContext,
    input: UpdateSelfProfileRequest,
  ): Promise<EmployeeDto> {
    if (!ctx.employeeId) {
      throw new AppError('FORBIDDEN', 'No employee profile is linked to this account.');
    }

    const existing = await this.employeeRepo.findById(ctx, ctx.employeeId);
    if (!existing) {
      throw new AppError('NOT_FOUND', 'Linked employee profile not found.');
    }
    if (existing.archivedAt || existing.status === 'TERMINATED') {
      throw new AppError('BUSINESS_RULE_VIOLATION', 'Terminated profiles cannot be modified.');
    }

    const now = this.clock.now();
    const updated: Employee = {
      ...existing,
      phone: input.phone !== undefined ? input.phone : existing.phone,
      bankAccountMasked:
        input.bankAccountMasked !== undefined ? input.bankAccountMasked : existing.bankAccountMasked,
      bankIfscOrRouting:
        input.bankIfscOrRouting !== undefined ? input.bankIfscOrRouting : existing.bankIfscOrRouting,
      profileInfo:
        input.profileInfo !== undefined ? toDomainProfileInfo(input.profileInfo) : existing.profileInfo,
      version: existing.version + 1,
      updatedAt: now,
    };

    await this.uow.runInOrgTransaction(ctx, async (tx) => {
      await this.employeeRepo.save(ctx, updated, input.expectedVersion, tx);
      await this.audit.record(
        ctx,
        {
          module: 'EMPLOYEES',
          action: 'EMPLOYEE_SELF_PROFILE_UPDATED',
          entityType: 'Employee',
          entityId: existing.id,
          beforeJson: {
            phone: existing.phone,
            profileInfo: existing.profileInfo ?? null,
          },
          afterJson: {
            phone: updated.phone,
            profileInfo: updated.profileInfo ?? null,
          },
        },
        tx,
      );
    });

    return this.toDto(ctx, updated);
  }

  async createEmployee(ctx: OrgContext, input: CreateEmployeeRequest): Promise<CreateEmployeeResult> {
    authorizePermission(ctx, 'employee:manage', 'You do not have permission to add employees.');

    if (input.monthlySalaryMinor !== undefined && input.monthlySalaryMinor > 0) {
      authorizeAnyPermission(
        ctx,
        ['employee:salary:write', 'employee:manage'],
        'Not authorised to assign compensation.',
      );
    }

    const branch = await this.companyRepo.findBranchById(ctx, input.branchId);
    if (!branch) throw new AppError('NOT_FOUND', 'Branch not found.');

    if (input.departmentId) {
      const dept = await this.companyRepo.findDepartmentById(ctx, input.departmentId);
      if (!dept) throw new AppError('NOT_FOUND', 'Department not found.');
    }
    if (input.designationId) {
      const desig = await this.companyRepo.findDesignationById(ctx, input.designationId);
      if (!desig) throw new AppError('NOT_FOUND', 'Designation not found.');
    }
    if (input.managerId) {
      const mgr = await this.employeeRepo.findById(ctx, input.managerId);
      if (!mgr) throw new AppError('NOT_FOUND', 'Reporting manager not found.');
    }

    const suppliedPassword = input.password ?? input.temporaryPassword;
    const shouldDirectCreateUser =
      Boolean(input.createUserAccount) ||
      Boolean(suppliedPassword) ||
      Boolean(input.generateTemporaryPassword);
    const assignedRole = input.userRole ?? 'EMPLOYEE';

    if (shouldDirectCreateUser || input.sendInvite) {
      if (assignedRole === 'OWNER' && !hasPermission(ctx, 'users:manage')) {
        throw new AppError(
          'FORBIDDEN',
          'Only the Organisation Owner may assign the OWNER role during employee creation.',
        );
      }
      if (
        assignedRole !== 'EMPLOYEE' &&
        !hasPermission(ctx, 'users:manage') &&
        !hasPermission(ctx, 'users:employees:manage')
      ) {
        throw new AppError(
          'FORBIDDEN',
          `Only Owner or Admin may create accounts with role "${assignedRole}".`,
        );
      }
    }

    const existingEmail = await this.employeeRepo.findByEmail(ctx, input.workEmail);
    if (existingEmail) {
      throw new AppError('CONFLICT', `Work email "${input.workEmail}" already belongs to an employee.`);
    }

    const settings = await this.companyRepo.getOrganisationSettings();
    let temporaryPasswordOnce: string | undefined;
    let resolvedPasswordHash: string | undefined;
    if (shouldDirectCreateUser) {
      if (input.generateTemporaryPassword) {
        temporaryPasswordOnce = this.tokens.generateTemporaryPassword();
        resolvedPasswordHash = this.hasher.hash(temporaryPasswordOnce);
      } else if (suppliedPassword) {
        const strength = evaluatePasswordStrength(
          suppliedPassword,
          settings?.minPasswordLength ?? 10,
        );
        if (!strength.meetsMinimum) {
          throw new AppError(
            'VALIDATION_ERROR',
            `Password does not meet complexity policy: ${strength.issues.join(', ')}.`,
          );
        }
        resolvedPasswordHash = this.hasher.hash(suppliedPassword);
      } else {
        throw new AppError(
          'VALIDATION_ERROR',
          'Password (minimum 10 characters) is required when creating a user login.',
        );
      }
    }

    const now = this.clock.now();
    const accountStatus = input.accountStatus ?? 'ACTIVE';
    const employeeStatus =
      shouldDirectCreateUser
        ? accountStatus === 'SUSPENDED'
          ? 'SUSPENDED'
          : 'ACTIVE'
        : input.sendInvite
          ? 'INVITED'
          : accountStatus === 'SUSPENDED'
            ? 'SUSPENDED'
            : 'ACTIVE';

    const employee: Employee = {
      id: this.ids.nextId(),
      employeeCode: input.employeeCode,
      firstName: input.firstName,
      lastName: input.lastName,
      workEmail: input.workEmail,
      phone: input.phone ?? null,
      branchId: input.branchId,
      departmentId: input.departmentId ?? null,
      designationId: input.designationId ?? null,
      managerId: input.managerId ?? null,
      employmentType: input.employmentType,
      status: employeeStatus,
      joiningDate: asLocalDate(input.joiningDate),
      terminationDate: null,
      lastWorkingDate: null,
      exitType: null,
      exitReason: null,
      exitNotes: null,
      archivedAt: null,
      bankAccountMasked: input.bankAccountMasked ?? null,
      bankIfscOrRouting: input.bankIfscOrRouting ?? null,
      taxProfileJson: null,
      profileInfo: toDomainProfileInfo(input.profileInfo) ?? null,
      version: 1,
      createdAt: now,
      updatedAt: now,
    };

    let inviteTokenPreview: string | undefined;
    let linkedUserId: string | undefined;

    await this.uow.runInOrgTransaction(ctx, async (tx) => {
      await this.employeeRepo.save(ctx, employee, undefined, tx);

      if (input.monthlySalaryMinor && input.monthlySalaryMinor > 0) {
        await this.createSalaryPackageInternal(
          ctx,
          employee.id,
          {
            currency: ctx.orgCurrency,
            monthlyCtcMinor: input.monthlySalaryMinor,
            effectiveFrom: employee.joiningDate,
            reason: 'Initial joining compensation',
          },
          now,
          tx,
        );
      }

      if (shouldDirectCreateUser) {
        const existingUser = await this.identityRepo.findUserByEmail(employee.workEmail);
        if (existingUser) {
          throw new AppError(
            'CONFLICT',
            `A login user account with email "${employee.workEmail}" already exists.`,
          );
        }
        const userId = this.ids.nextId();
        linkedUserId = userId;
        await this.identityRepo.saveUser(
          {
            id: userId,
            email: employee.workEmail,
            passwordHash: resolvedPasswordHash!,
            fullName: `${employee.firstName} ${employee.lastName}`,
            profileImageUrl: null,
            role: assignedRole,
            employeeId: employee.id,
            grantedPermissions: [],
            revokedPermissions: [],
            status: accountStatus,
            mustChangePassword: input.requirePasswordChange ?? Boolean(temporaryPasswordOnce),
            passwordChangedAt: now,
            previousPasswordHashes: [],
            failedLoginCount: 0,
            lockedUntil: null,
            lastFailedLoginAt: null,
            mfaEnabled: false,
            sessionVersion: 1,
            lastLoginAt: null,
            createdAt: now,
            updatedAt: now,
          },
          tx,
        );

        if (input.sendNotificationEmail && this.notificationRepo) {
          await this.notificationRepo.enqueue(
            {
              id: this.ids.nextId(),
              recipientUserId: userId,
              recipientEmail: employee.workEmail,
              channel: 'EMAIL',
              templateKey: 'ACCOUNT_CREATED_NO_VERIFICATION',
              title: 'Your Bhawani Auto Parts Portal Account Is Ready',
              body: `Hello ${employee.firstName}, your internal portal account has been activated. Sign in with your work email (${employee.workEmail}) and use the temporary password provided by your administrator.`,
              payloadJson: { employeeCode: employee.employeeCode, role: assignedRole },
              status: 'SENT',
              readAt: null,
              attempts: 1,
              sentAt: now,
              createdAt: now,
            },
            tx,
          );
        }
      } else if (input.sendInvite) {
        let user = await this.identityRepo.findUserByEmail(employee.workEmail);
        if (user && user.employeeId && user.employeeId !== employee.id) {
          throw new AppError('CONFLICT', 'User email is already linked to another employee profile.');
        }
        if (!user) {
          user = {
            id: this.ids.nextId(),
            email: employee.workEmail,
            passwordHash: this.hasher.hash(this.tokens.generateOpaqueToken().raw),
            fullName: `${employee.firstName} ${employee.lastName}`,
            profileImageUrl: null,
            role: assignedRole,
            employeeId: employee.id,
            grantedPermissions: [],
            revokedPermissions: [],
            status: 'ACTIVE',
            mustChangePassword: false,
            passwordChangedAt: now,
            previousPasswordHashes: [],
            failedLoginCount: 0,
            lockedUntil: null,
            lastFailedLoginAt: null,
            mfaEnabled: false,
            sessionVersion: 1,
            lastLoginAt: null,
            createdAt: now,
            updatedAt: now,
          };
          await this.identityRepo.saveUser(user, tx);
        } else if (!user.employeeId) {
          await this.identityRepo.saveUser({ ...user, employeeId: employee.id, updatedAt: now }, tx);
        }
        linkedUserId = user.id;

        const pair = this.tokens.generateOpaqueToken();
        await this.identityRepo.createInviteToken(
          {
            id: this.ids.nextId(),
            userId: user.id,
            employeeId: employee.id,
            role: user.role,
            email: employee.workEmail,
            tokenHash: pair.hash,
            expiresAt: new Date(now.getTime() + 48 * 60 * 60 * 1000),
            usedAt: null,
            revokedAt: null,
            createdByUserId: ctx.actorUserId,
            createdAt: now,
          },
          tx,
        );
        inviteTokenPreview = pair.raw;
      }

      await this.audit.record(
        ctx,
        {
          module: 'EMPLOYEES',
          action: 'EMPLOYEE_CREATED',
          entityType: 'Employee',
          entityId: employee.id,
          afterJson: {
            employeeCode: employee.employeeCode,
            workEmail: employee.workEmail,
            monthlySalaryMinor: input.monthlySalaryMinor ?? null,
            invited: Boolean(input.sendInvite && !shouldDirectCreateUser),
            directUserCreated: shouldDirectCreateUser,
            userRole: assignedRole,
            accountStatus: employeeStatus,
            tempPasswordGenerated: Boolean(temporaryPasswordOnce),
          },
        },
        tx,
      );
    });

    return {
      employee: await this.toDto(ctx, employee),
      inviteTokenPreview,
      temporaryPasswordOnce,
      linkedUserId,
    };
  }

  async updateEmployee(
    ctx: OrgContext,
    employeeId: string,
    input: UpdateEmployeeRequest,
  ): Promise<EmployeeDto> {
    authorizePermission(ctx, 'employee:manage', 'You do not have permission to edit employees.');

    const existing = await this.employeeRepo.findById(ctx, employeeId);
    if (!existing) {
      throw new AppError('NOT_FOUND', 'Employee not found.');
    }
    if (existing.archivedAt || existing.status === 'TERMINATED') {
      throw new AppError('BUSINESS_RULE_VIOLATION', 'Exited or terminated employees cannot be edited.');
    }

    if (input.branchId) {
      const branch = await this.companyRepo.findBranchById(ctx, input.branchId);
      if (!branch) throw new AppError('NOT_FOUND', 'Branch not found.');
    }
    if (input.departmentId) {
      const dept = await this.companyRepo.findDepartmentById(ctx, input.departmentId);
      if (!dept) throw new AppError('NOT_FOUND', 'Department not found.');
    }
    if (input.designationId) {
      const desig = await this.companyRepo.findDesignationById(ctx, input.designationId);
      if (!desig) throw new AppError('NOT_FOUND', 'Designation not found.');
    }
    if (input.managerId) {
      if (input.managerId === employeeId) {
        throw new AppError('VALIDATION_ERROR', 'An employee cannot report to themselves.');
      }
      const mgr = await this.employeeRepo.findById(ctx, input.managerId);
      if (!mgr) throw new AppError('NOT_FOUND', 'Reporting manager not found.');
    }

    const now = this.clock.now();
    const updated: Employee = {
      ...existing,
      employeeCode: input.employeeCode ?? existing.employeeCode,
      firstName: input.firstName ?? existing.firstName,
      lastName: input.lastName ?? existing.lastName,
      workEmail: input.workEmail ?? existing.workEmail,
      phone: input.phone !== undefined ? input.phone : existing.phone,
      branchId: input.branchId ?? existing.branchId,
      departmentId: input.departmentId !== undefined ? input.departmentId : existing.departmentId,
      designationId: input.designationId !== undefined ? input.designationId : existing.designationId,
      managerId: input.managerId !== undefined ? input.managerId : existing.managerId,
      employmentType: input.employmentType ?? existing.employmentType,
      joiningDate: input.joiningDate ? asLocalDate(input.joiningDate) : existing.joiningDate,
      bankAccountMasked:
        input.bankAccountMasked !== undefined ? input.bankAccountMasked : existing.bankAccountMasked,
      bankIfscOrRouting:
        input.bankIfscOrRouting !== undefined ? input.bankIfscOrRouting : existing.bankIfscOrRouting,
      profileInfo:
        input.profileInfo !== undefined ? toDomainProfileInfo(input.profileInfo) : existing.profileInfo,
      version: existing.version + 1,
      updatedAt: now,
    };

    await this.uow.runInOrgTransaction(ctx, async (tx) => {
      await this.employeeRepo.save(ctx, updated, input.expectedVersion, tx);
      await this.audit.record(
        ctx,
        {
          module: 'EMPLOYEES',
          action: 'EMPLOYEE_UPDATED',
          entityType: 'Employee',
          entityId: employeeId,
          beforeJson: {
            employeeCode: existing.employeeCode,
            firstName: existing.firstName,
            lastName: existing.lastName,
            workEmail: existing.workEmail,
            departmentId: existing.departmentId,
            designationId: existing.designationId,
          },
          afterJson: {
            employeeCode: updated.employeeCode,
            firstName: updated.firstName,
            lastName: updated.lastName,
            workEmail: updated.workEmail,
            departmentId: updated.departmentId,
            designationId: updated.designationId,
          },
        },
        tx,
      );
    });

    return this.toDto(ctx, updated);
  }

  async toggleEmployeeStatus(
    ctx: OrgContext,
    employeeId: string,
    input: ToggleEmployeeStatusRequest,
  ): Promise<EmployeeDto> {
    authorizePermission(ctx, 'employee:manage', 'You do not have permission to change employee status.');

    const existing = await this.employeeRepo.findById(ctx, employeeId);
    if (!existing) {
      throw new AppError('NOT_FOUND', 'Employee not found.');
    }
    if (existing.archivedAt || existing.status === 'TERMINATED') {
      throw new AppError(
        'BUSINESS_RULE_VIOLATION',
        'Exited employees cannot be reactivated directly.',
      );
    }
    if (ctx.employeeId === employeeId && input.status === 'SUSPENDED') {
      throw new AppError('BUSINESS_RULE_VIOLATION', 'You cannot deactivate your own active profile.');
    }

    const now = this.clock.now();
    const updated: Employee = {
      ...existing,
      status: input.status,
      version: existing.version + 1,
      updatedAt: now,
    };

    await this.uow.runInOrgTransaction(ctx, async (tx) => {
      await this.employeeRepo.save(ctx, updated, input.expectedVersion, tx);

      const user = await this.identityRepo.findUserByEmployeeId(employeeId);
      if (user) {
        if (input.status === 'SUSPENDED') {
          await this.identityRepo.saveUser(
            { ...user, status: 'SUSPENDED', sessionVersion: user.sessionVersion + 1, updatedAt: now },
            tx,
          );
          await this.identityRepo.revokeUserSessions(user.id, now, tx);
        } else if (input.status === 'ACTIVE' && user.status === 'SUSPENDED') {
          await this.identityRepo.saveUser(
            { ...user, status: 'ACTIVE', updatedAt: now },
            tx,
          );
        }
      }

      await this.audit.record(
        ctx,
        {
          module: 'EMPLOYEES',
          action: input.status === 'SUSPENDED' ? 'EMPLOYEE_DEACTIVATED' : 'EMPLOYEE_ACTIVATED',
          entityType: 'Employee',
          entityId: employeeId,
          beforeJson: { status: existing.status },
          afterJson: { status: updated.status, reason: input.reason ?? null },
        },
        tx,
      );
    });

    return this.toDto(ctx, updated);
  }

  async archiveEmployee(
    ctx: OrgContext,
    employeeId: string,
    input: ArchiveEmployeeRequest,
  ): Promise<EmployeeDto> {
    authorizePermission(ctx, 'employee:manage', 'You do not have permission to process employee exit.');

    const existing = await this.employeeRepo.findById(ctx, employeeId);
    if (!existing) {
      throw new AppError('NOT_FOUND', 'Employee not found.');
    }
    if (ctx.employeeId === employeeId) {
      throw new AppError('BUSINESS_RULE_VIOLATION', 'You cannot archive your own active profile.');
    }
    if (existing.archivedAt || existing.status === 'TERMINATED') {
      throw new AppError('CONFLICT', 'Employee is already exited/archived.');
    }

    const now = this.clock.now();
    const updated: Employee = {
      ...existing,
      status: 'TERMINATED',
      terminationDate: asLocalDate(input.terminationDate),
      lastWorkingDate: asLocalDate(input.lastWorkingDate ?? input.terminationDate),
      exitType: input.exitType ?? 'RESIGNATION',
      exitReason: input.reason,
      exitNotes: input.exitNotes ?? null,
      archivedAt: now,
      version: existing.version + 1,
      updatedAt: now,
    };

    await this.uow.runInOrgTransaction(ctx, async (tx) => {
      await this.employeeRepo.save(ctx, updated, input.expectedVersion, tx);

      const user = await this.identityRepo.findUserByEmployeeId(employeeId);
      if (user) {
        await this.identityRepo.saveUser(
          { ...user, status: 'SUSPENDED', sessionVersion: user.sessionVersion + 1, updatedAt: now },
          tx,
        );
        await this.identityRepo.revokeUserSessions(user.id, now, tx);
      }

      await this.audit.record(
        ctx,
        {
          module: 'EMPLOYEES',
          action: 'EMPLOYEE_EXITED_ARCHIVED',
          entityType: 'Employee',
          entityId: employeeId,
          beforeJson: { status: existing.status, archivedAt: null },
          afterJson: {
            status: updated.status,
            terminationDate: updated.terminationDate,
            lastWorkingDate: updated.lastWorkingDate,
            exitType: updated.exitType,
            reason: input.reason,
          },
        },
        tx,
      );
    });

    return this.toDto(ctx, updated);
  }

  async listSalaryHistory(ctx: OrgContext, employeeId: string): Promise<readonly SalaryPackageDto[]> {
    const canReadAll = hasPermission(ctx, 'employee:salary:read_all');
    if (!canReadAll && ctx.employeeId !== employeeId) {
      throw new AppError(
        'FORBIDDEN',
        'You do not have permission to view another employee\'s salary structure.',
      );
    }

    const employee = await this.employeeRepo.findById(ctx, employeeId);
    if (!employee) {
      throw new AppError('NOT_FOUND', 'Employee not found.');
    }

    const [packages, components] = await Promise.all([
      this.employeeRepo.listSalaryPackages(ctx, employeeId),
      this.payrollRepo.listSalaryComponents(ctx),
    ]);
    const compMap = new Map(components.map((c) => [c.id, c]));

    return packages.map((pkg) => ({
      id: pkg.id,
      employeeId: pkg.employeeId,
      currency: pkg.currency,
      monthlyCtcMinor: Number(pkg.monthlyCtcMinor),
      monthlyCtcFormatted: formatMoneyFromMinor(pkg.monthlyCtcMinor, pkg.currency),
      effectiveFrom: pkg.effectiveFrom,
      effectiveTo: pkg.effectiveTo,
      reason: pkg.reason ?? null,
      items: pkg.items.map((item) => {
        const comp = compMap.get(item.componentId);
        return {
          id: item.id,
          componentId: item.componentId,
          componentCode: comp?.code ?? 'BASIC',
          componentName: comp?.name ?? 'Basic Salary',
          category: comp?.category ?? 'EARNING',
          calcType: item.calcType,
          amountMinor: item.amountMinor !== null ? Number(item.amountMinor) : null,
          basisPoints: item.basisPoints,
        };
      }),
      version: pkg.version,
      createdAt: pkg.createdAt.toISOString(),
    }));
  }

  async reviseSalaryPackage(
    ctx: OrgContext,
    employeeId: string,
    input: CreateSalaryRevisionRequest,
  ): Promise<readonly SalaryPackageDto[]> {
    authorizePermission(
      ctx,
      'employee:salary:write',
      'Only Owner or Accounts Manager (or explicitly granted roles) may modify salary packages.',
    );

    const employee = await this.employeeRepo.findById(ctx, employeeId);
    if (!employee) {
      throw new AppError('NOT_FOUND', 'Employee not found.');
    }
    if (employee.archivedAt || employee.status === 'TERMINATED') {
      throw new AppError('BUSINESS_RULE_VIOLATION', 'Cannot revise salary for an archived employee.');
    }
    if (input.effectiveFrom < employee.joiningDate) {
      throw new AppError(
        'VALIDATION_ERROR',
        `Effective date (${input.effectiveFrom}) cannot precede joining date (${employee.joiningDate}).`,
      );
    }

    const now = this.clock.now();
    await this.uow.runInOrgTransaction(ctx, async (tx) => {
      await this.createSalaryPackageInternal(ctx, employeeId, input, now, tx);
      await this.audit.record(
        ctx,
        {
          module: 'EMPLOYEES',
          action: 'SALARY_PACKAGE_REVISED',
          entityType: 'EmployeeSalaryPackage',
          entityId: employeeId,
          afterJson: {
            employeeCode: employee.employeeCode,
            monthlyCtcMinor: input.monthlyCtcMinor,
            effectiveFrom: input.effectiveFrom,
            reason: input.reason ?? null,
          },
        },
        tx,
      );
    });

    return this.listSalaryHistory(ctx, employeeId);
  }

  async listDocuments(ctx: OrgContext, employeeId: string): Promise<readonly EmployeeDocumentDto[]> {
    if (!hasPermission(ctx, 'employee:read_all') && ctx.employeeId !== employeeId) {
      throw new AppError('FORBIDDEN', 'You cannot access another employee\'s documents.');
    }
    const employee = await this.employeeRepo.findById(ctx, employeeId);
    if (!employee) {
      throw new AppError('NOT_FOUND', 'Employee not found.');
    }
    const docs = await this.employeeRepo.listDocuments(ctx, employeeId);
    return docs.map((d) => this.toDocumentDto(d));
  }

  async uploadDocument(
    ctx: OrgContext,
    employeeId: string,
    input: UploadEmployeeDocumentRequest,
  ): Promise<EmployeeDocumentDto> {
    authorizePermission(ctx, 'employee:manage', 'Only authorised HR/Admin users may upload employee documents.');
    const employee = await this.employeeRepo.findById(ctx, employeeId);
    if (!employee) {
      throw new AppError('NOT_FOUND', 'Employee not found.');
    }

    const validated = validateSafeUpload({
      kind: 'EMPLOYEE_DOCUMENT',
      fileName: input.fileName,
      dataUrl: input.dataUrl,
    });
    const checksumSha256 = createHash('sha256').update(validated.bytes).digest('hex');

    const doc: EmployeeDocument = {
      id: this.ids.nextId(),
      employeeId,
      title: input.title,
      category: input.category,
      fileName: validated.sanitizedFileName,
      mimeType: validated.mimeType,
      sizeBytes: validated.sizeBytes,
      checksumSha256,
      dataUrl: validated.dataUrl,
      uploadedByUserId: ctx.actorUserId,
      uploadedAt: this.clock.now(),
    };

    await this.uow.runInOrgTransaction(ctx, async (tx) => {
      await this.employeeRepo.saveDocument(ctx, doc, tx);
      await this.audit.record(
        ctx,
        {
          module: 'EMPLOYEES',
          action: 'EMPLOYEE_DOCUMENT_UPLOADED',
          entityType: 'EmployeeDocument',
          entityId: doc.id,
          afterJson: {
            employeeId,
            title: doc.title,
            category: doc.category,
            fileName: doc.fileName,
            mimeType: doc.mimeType,
            sizeBytes: doc.sizeBytes,
          },
        },
        tx,
      );
    });

    return this.toDocumentDto(doc);
  }

  async deleteDocument(ctx: OrgContext, employeeId: string, documentId: string): Promise<void> {
    authorizePermission(ctx, 'employee:manage', 'Only authorised HR/Admin users may remove documents.');
    const existing = await this.employeeRepo.findDocumentById(ctx, documentId);
    if (!existing || existing.employeeId !== employeeId) {
      throw new AppError('NOT_FOUND', 'Employee document not found.');
    }
    await this.uow.runInOrgTransaction(ctx, async (tx) => {
      await this.employeeRepo.deleteDocument(ctx, documentId, tx);
      await this.audit.record(
        ctx,
        {
          module: 'EMPLOYEES',
          action: 'EMPLOYEE_DOCUMENT_REMOVED',
          entityType: 'EmployeeDocument',
          entityId: documentId,
          beforeJson: { employeeId, title: existing.title, fileName: existing.fileName },
        },
        tx,
      );
    });
  }

  async issueInviteForEmployee(
    ctx: OrgContext,
    employeeId: string,
  ): Promise<{ employeeId: string; email: string; inviteTokenPreview: string }> {
    authorizePermission(ctx, 'employee:manage', 'Only authorised HR/Admin users may issue employee invites.');

    const employee = await this.employeeRepo.findById(ctx, employeeId);
    if (!employee) {
      throw new AppError('NOT_FOUND', 'Employee not found.');
    }
    if (employee.archivedAt || employee.status === 'TERMINATED') {
      throw new AppError('BUSINESS_RULE_VIOLATION', 'Cannot invite an exited or terminated employee.');
    }

    const now = this.clock.now();
    const pair = this.tokens.generateOpaqueToken();

    await this.uow.runInOrgTransaction(ctx, async (tx) => {
      let user = await this.identityRepo.findUserByEmail(employee.workEmail);
      if (user && user.employeeId && user.employeeId !== employee.id) {
        throw new AppError('CONFLICT', 'User email is already linked to another employee profile.');
      }
      if (!user) {
        user = {
          id: this.ids.nextId(),
          email: employee.workEmail,
          passwordHash: this.hasher.hash(this.tokens.generateOpaqueToken().raw),
          fullName: `${employee.firstName} ${employee.lastName}`,
          profileImageUrl: null,
          role: 'EMPLOYEE',
          employeeId: employee.id,
          grantedPermissions: [],
          revokedPermissions: [],
          status: 'ACTIVE',
          mustChangePassword: false,
          passwordChangedAt: now,
          previousPasswordHashes: [],
          failedLoginCount: 0,
          lockedUntil: null,
          lastFailedLoginAt: null,
          mfaEnabled: false,
          sessionVersion: 1,
          lastLoginAt: null,
          createdAt: now,
          updatedAt: now,
        };
        await this.identityRepo.saveUser(user, tx);
      } else if (!user.employeeId) {
        await this.identityRepo.saveUser({ ...user, employeeId: employee.id, updatedAt: now }, tx);
      }

      await this.identityRepo.createInviteToken(
        {
          id: this.ids.nextId(),
          userId: user.id,
          employeeId: employee.id,
          role: user.role,
          email: employee.workEmail,
          tokenHash: pair.hash,
          expiresAt: new Date(now.getTime() + 48 * 60 * 60 * 1000),
          usedAt: null,
          revokedAt: null,
          createdByUserId: ctx.actorUserId,
          createdAt: now,
        },
        tx,
      );

      await this.audit.record(
        ctx,
        {
          module: 'EMPLOYEES',
          action: 'EMPLOYEE_INVITE_ISSUED',
          entityType: 'Employee',
          entityId: employee.id,
          afterJson: { email: employee.workEmail, userId: user.id },
        },
        tx,
      );
    });

    return {
      employeeId: employee.id,
      email: employee.workEmail,
      inviteTokenPreview: pair.raw,
    };
  }

  private async createSalaryPackageInternal(
    ctx: OrgContext,
    employeeId: string,
    input: CreateSalaryRevisionRequest,
    now: Date,
    tx: TransactionScope,
  ): Promise<void> {
    const existingPackages = await this.employeeRepo.listSalaryPackages(ctx, employeeId);
    const effectiveFrom = asLocalDate(input.effectiveFrom);

    for (const prev of existingPackages) {
      if (prev.effectiveFrom === effectiveFrom && prev.effectiveTo === null) {
        throw new AppError(
          'CONFLICT',
          `A salary package already starts on ${effectiveFrom}. Choose a later effective date.`,
        );
      }
      if (prev.effectiveFrom < effectiveFrom && (prev.effectiveTo === null || prev.effectiveTo >= effectiveFrom)) {
        await this.employeeRepo.saveSalaryPackage(
          ctx,
          {
            ...prev,
            effectiveTo: dayBefore(effectiveFrom),
            version: prev.version + 1,
            updatedAt: now,
          },
          tx,
        );
      }
    }

    const packageId = this.ids.nextId();
    let items: EmployeeSalaryPackageItem[] = [];

    if (input.items && input.items.length > 0) {
      items = input.items.map((item) => ({
        id: this.ids.nextId(),
        packageId,
        componentId: item.componentId,
        calcType: item.calcType,
        amountMinor: item.amountMinor !== undefined ? BigInt(item.amountMinor) : null,
        basisPoints: item.basisPoints ?? null,
      }));
    } else {
      const components = await this.payrollRepo.listSalaryComponents(ctx);
      let basic = components.find((c) => c.code === 'BASIC' || c.category === 'EARNING');
      if (!basic) {
        basic = {
          id: this.ids.nextId(),
          code: 'BASIC',
          name: 'Basic Salary',
          category: 'EARNING',
          calcType: 'FIXED',
          defaultBasisPoints: null,
          isProrated: true,
          isTaxable: true,
          displayOrder: 1,
          isActive: true,
          createdAt: now,
          updatedAt: now,
        };
        await this.payrollRepo.saveSalaryComponent(ctx, basic, tx);
      }
      items = [
        {
          id: this.ids.nextId(),
          packageId,
          componentId: basic.id,
          calcType: 'FIXED',
          amountMinor: BigInt(input.monthlyCtcMinor),
          basisPoints: null,
        },
      ];
    }

    const pkg: EmployeeSalaryPackage = {
      id: packageId,
      employeeId,
      templateId: null,
      currency: input.currency ?? ctx.orgCurrency,
      monthlyCtcMinor: BigInt(input.monthlyCtcMinor),
      effectiveFrom,
      effectiveTo: null,
      reason: input.reason ?? null,
      items,
      version: 1,
      createdByUserId: ctx.actorUserId,
      createdAt: now,
      updatedAt: now,
    };

    await this.employeeRepo.saveSalaryPackage(ctx, pkg, tx);
  }

  private toDocumentDto(d: EmployeeDocument): EmployeeDocumentDto {
    return {
      id: d.id,
      employeeId: d.employeeId,
      title: d.title,
      category: d.category,
      fileName: d.fileName,
      mimeType: d.mimeType,
      sizeBytes: d.sizeBytes,
      checksumSha256: d.checksumSha256,
      dataUrl: d.dataUrl,
      uploadedByUserId: d.uploadedByUserId,
      uploadedAt: d.uploadedAt.toISOString(),
    };
  }

  private async toDto(ctx: OrgContext, e: Employee): Promise<EmployeeDto> {
    const todayLocal = asLocalDate(this.clock.now().toISOString().slice(0, 10));
    const canSeeSalary = hasPermission(ctx, 'employee:salary:read_all') || ctx.employeeId === e.id;

    const [branch, dept, desig, effectivePkg, docs] = await Promise.all([
      this.companyRepo.findBranchById(ctx, e.branchId),
      e.departmentId ? this.companyRepo.findDepartmentById(ctx, e.departmentId) : Promise.resolve(null),
      e.designationId ? this.companyRepo.findDesignationById(ctx, e.designationId) : Promise.resolve(null),
      canSeeSalary ? this.employeeRepo.findEffectiveSalaryPackage(ctx, e.id, todayLocal) : Promise.resolve(null),
      this.employeeRepo.listDocuments(ctx, e.id),
    ]);

    const salaryCurrency = effectivePkg?.currency ?? ctx.orgCurrency;
    const monthlySalaryMinor = canSeeSalary && effectivePkg ? Number(effectivePkg.monthlyCtcMinor) : null;

    return {
      id: e.id,
      employeeCode: e.employeeCode,
      firstName: e.firstName,
      lastName: e.lastName,
      fullName: `${e.firstName} ${e.lastName}`,
      workEmail: e.workEmail,
      phone: e.phone,
      branchId: e.branchId,
      branchName: branch?.name,
      departmentId: e.departmentId,
      departmentName: dept?.name ?? null,
      designationId: e.designationId,
      designationTitle: desig?.title ?? null,
      managerId: e.managerId,
      employmentType: e.employmentType,
      status: e.status,
      joiningDate: e.joiningDate,
      terminationDate: e.terminationDate,
      lastWorkingDate: e.lastWorkingDate ?? null,
      exitType: e.exitType ?? null,
      exitReason: e.exitReason ?? null,
      exitNotes: e.exitNotes ?? null,
      archivedAt: e.archivedAt ? e.archivedAt.toISOString() : null,
      monthlySalaryMinor,
      monthlySalaryFormatted:
        monthlySalaryMinor !== null ? formatMoneyFromMinor(monthlySalaryMinor, salaryCurrency) : null,
      currency: salaryCurrency,
      bankAccountMasked: canSeeSalary ? e.bankAccountMasked : null,
      bankIfscOrRouting: canSeeSalary ? e.bankIfscOrRouting : null,
      profileInfo: e.profileInfo ?? null,
      documentsCount: docs.length,
      version: e.version,
    };
  }
}
