import type {
  Branch as PrismaBranch,
  Department as PrismaDepartment,
  Designation as PrismaDesignation,
  Employee as PrismaEmployee,
  EmployeeDocument as PrismaEmployeeDocument,
  EmployeeSalaryPackage as PrismaEmployeeSalaryPackage,
  EmployeeSalaryPackageItem as PrismaEmployeeSalaryPackageItem,
  Holiday as PrismaHoliday,
  HolidayCalendar as PrismaHolidayCalendar,
  OrganisationSettings as PrismaOrganisationSettings,
  Prisma,
  WorkShift as PrismaWorkShift,
} from '@prisma/client';
import { AppError, type LocalDateString, type OrgContext } from '@shared/kernel';
import {
  buildPaginatedResult,
  type PaginatedResult,
  type PaginationParams,
  type TransactionScope,
} from '@shared/persistence';
import type {
  Branch,
  Department,
  Designation,
  Holiday,
  HolidayCalendar,
  OrganisationSettings,
  WorkShift,
} from '@modules/company/domain/company';
import type { CompanyStructureRepository } from '@modules/company/repository/company.repository';
import type {
  Employee,
  EmployeeDocument,
  EmployeeSalaryPackage,
} from '@modules/employee/domain/employee';
import type { EmployeeFilter, EmployeeRepository } from '@modules/employee/repository/employee.repository';
import {
  fromUtcDate,
  fromUtcDateOrNull,
  mapPrismaConflictError,
  toJsonSafe,
  toNullableJsonSafe,
  toUtcDate,
  toUtcDateOrNull,
} from './prisma-helpers';
import type { PrismaUnitOfWork } from './prisma-unit-of-work';

function mapOrganisationSettings(row: PrismaOrganisationSettings): OrganisationSettings {
  return {
    id: row.id,
    businessName: row.businessName,
    legalName: row.legalName,
    logoUrl: row.logoUrl,
    address: row.address,
    phone: row.phone,
    officialEmail: row.officialEmail,
    contactPersonName: row.contactPersonName,
    website: row.website,
    gstin: row.gstin,
    currency: row.currency,
    timezone: row.timezone,
    dateFormat: row.dateFormat,
    timeFormat: row.timeFormat as OrganisationSettings['timeFormat'],
    fiscalYearStartMonth: row.fiscalYearStartMonth,
    workingDays: Array.isArray(row.workingDaysJson) ? (row.workingDaysJson as number[]) : [1, 2, 3, 4, 5, 6],
    weeklyOffDays: Array.isArray(row.weeklyOffDaysJson) ? (row.weeklyOffDaysJson as number[]) : [0],
    standardWorkingHoursPerDay: row.standardWorkingHoursPerDay,
    attendanceGeoFenceEnabled: row.attendanceGeoFenceEnabled,
    attendanceIpCheckEnabled: row.attendanceIpCheckEnabled,
    allowedIpCidrs: Array.isArray(row.allowedIpCidrsJson) ? (row.allowedIpCidrsJson as string[]) : [],
    payslipPrefix: row.payslipPrefix,
    maxFailedLoginAttempts: row.maxFailedLoginAttempts,
    lockoutDurationMinutes: row.lockoutDurationMinutes,
    sessionMaxAgeMinutes: row.sessionMaxAgeMinutes,
    rememberMeDays: row.rememberMeDays,
    minPasswordLength: row.minPasswordLength,
    enforcePasswordReuseCount: row.enforcePasswordReuseCount,
    requireMfaForOwner: row.requireMfaForOwner,
    bootstrapCompletedAt: row.bootstrapCompletedAt,
    updatedAt: row.updatedAt,
    createdAt: row.createdAt,
  };
}

function mapBranch(row: PrismaBranch): Branch {
  return {
    id: row.id,
    name: row.name,
    code: row.code,
    timezone: row.timezone,
    address: row.address,
    geoLatitude: row.geoLatitude,
    geoLongitude: row.geoLongitude,
    geoRadiusM: row.geoRadiusM,
    isHeadquarters: row.isHeadquarters,
    isActive: row.isActive,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapDepartment(row: PrismaDepartment): Department {
  return {
    id: row.id,
    name: row.name,
    code: row.code,
    isActive: row.isActive,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapDesignation(row: PrismaDesignation): Designation {
  return {
    id: row.id,
    title: row.title,
    code: row.code,
    isActive: row.isActive,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapWorkShift(row: PrismaWorkShift): WorkShift {
  return {
    id: row.id,
    name: row.name,
    code: row.code,
    startTimeMinutes: row.startTimeMinutes,
    endTimeMinutes: row.endTimeMinutes,
    isOvernight: row.isOvernight,
    breakMinutes: row.breakMinutes,
    graceLateMinutes: row.graceLateMinutes,
    halfDayThresholdMinutes: row.halfDayThresholdMinutes,
    fullDayThresholdMinutes: row.fullDayThresholdMinutes,
    overtimeEligible: row.overtimeEligible,
    overtimeThresholdMinutes: row.overtimeThresholdMinutes,
    weeklyOffDays: Array.isArray(row.weeklyOffDaysJson) ? (row.weeklyOffDaysJson as number[]) : [0],
    isDefault: row.isDefault,
    isActive: row.isActive,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapHolidayCalendar(row: PrismaHolidayCalendar): HolidayCalendar {
  return {
    id: row.id,
    branchId: row.branchId,
    year: row.year,
    name: row.name,
    isDefault: row.isDefault,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapHoliday(row: PrismaHoliday): Holiday {
  return {
    id: row.id,
    calendarId: row.calendarId,
    holidayDate: fromUtcDate(row.holidayDate),
    name: row.name,
    isOptional: row.isOptional,
    createdAt: row.createdAt,
  };
}

function mapEmployee(row: PrismaEmployee): Employee {
  return {
    id: row.id,
    employeeCode: row.employeeCode,
    firstName: row.firstName,
    lastName: row.lastName,
    workEmail: row.workEmail,
    phone: row.phone,
    branchId: row.branchId,
    departmentId: row.departmentId,
    designationId: row.designationId,
    defaultShiftId: row.defaultShiftId,
    managerId: row.managerId,
    employmentType: row.employmentType,
    status: row.status,
    joiningDate: fromUtcDate(row.joiningDate),
    terminationDate: fromUtcDateOrNull(row.terminationDate),
    lastWorkingDate: fromUtcDateOrNull(row.lastWorkingDate),
    exitType: row.exitType,
    exitReason: row.exitReason,
    exitNotes: row.exitNotes,
    archivedAt: row.archivedAt,
    bankAccountMasked: row.bankAccountMasked,
    bankIfscOrRouting: row.bankIfscOrRouting,
    taxProfileJson: (row.taxProfileJson as Record<string, unknown> | null) ?? null,
    profileInfo: (row.profileInfoJson as Employee['profileInfo']) ?? null,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapSalaryPackage(
  row: PrismaEmployeeSalaryPackage & { items: PrismaEmployeeSalaryPackageItem[] },
): EmployeeSalaryPackage {
  return {
    id: row.id,
    employeeId: row.employeeId,
    templateId: row.templateId,
    currency: row.currency,
    monthlyCtcMinor: row.monthlyCtcMinor,
    effectiveFrom: fromUtcDate(row.effectiveFrom),
    effectiveTo: fromUtcDateOrNull(row.effectiveTo),
    reason: row.reason,
    items: row.items.map((item) => ({
      id: item.id,
      packageId: item.packageId,
      componentId: item.componentId,
      calcType: item.calcType,
      amountMinor: item.amountMinor,
      basisPoints: item.basisPoints,
    })),
    version: row.version,
    createdByUserId: row.createdByUserId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapEmployeeDocument(row: PrismaEmployeeDocument): EmployeeDocument {
  return {
    id: row.id,
    employeeId: row.employeeId,
    title: row.title,
    category: row.category,
    fileName: row.fileName,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    checksumSha256: row.checksumSha256,
    dataUrl: row.storageDataOrUrl,
    uploadedByUserId: row.uploadedByUserId,
    uploadedAt: row.uploadedAt,
  };
}

export class PrismaCompanyStructureRepository implements CompanyStructureRepository {
  private settingsCache: {
    readonly value: OrganisationSettings | null;
    readonly expiresAtMs: number;
  } | null = null;
  private static readonly SETTINGS_CACHE_TTL_MS = 10_000;

  constructor(private readonly uow: PrismaUnitOfWork) {}

  async getOrganisationSettings(): Promise<OrganisationSettings | null> {
    const nowMs = Date.now();
    if (this.settingsCache && nowMs < this.settingsCache.expiresAtMs) {
      return this.settingsCache.value ? structuredClone(this.settingsCache.value) : null;
    }
    const db = this.uow.resolveExecutor();
    const row = await db.organisationSettings.findFirst({ orderBy: { createdAt: 'asc' } });
    const mapped = row ? mapOrganisationSettings(row) : null;
    this.settingsCache = {
      value: mapped ? structuredClone(mapped) : null,
      expiresAtMs: nowMs + PrismaCompanyStructureRepository.SETTINGS_CACHE_TTL_MS,
    };
    return mapped;
  }

  async saveOrganisationSettings(
    _ctx: OrgContext,
    settings: OrganisationSettings,
    tx?: TransactionScope,
  ): Promise<void> {
    const db = this.uow.resolveExecutor(tx);
    const payload = {
      businessName: settings.businessName,
      legalName: settings.legalName,
      logoUrl: settings.logoUrl,
      address: settings.address,
      phone: settings.phone,
      officialEmail: settings.officialEmail,
      contactPersonName: settings.contactPersonName,
      website: settings.website,
      gstin: settings.gstin,
      currency: settings.currency,
      timezone: settings.timezone,
      dateFormat: settings.dateFormat,
      timeFormat: settings.timeFormat,
      fiscalYearStartMonth: settings.fiscalYearStartMonth,
      workingDaysJson: toJsonSafe(settings.workingDays),
      weeklyOffDaysJson: toJsonSafe(settings.weeklyOffDays),
      standardWorkingHoursPerDay: settings.standardWorkingHoursPerDay,
      attendanceGeoFenceEnabled: settings.attendanceGeoFenceEnabled,
      attendanceIpCheckEnabled: settings.attendanceIpCheckEnabled,
      allowedIpCidrsJson: toJsonSafe(settings.allowedIpCidrs),
      payslipPrefix: settings.payslipPrefix,
      maxFailedLoginAttempts: settings.maxFailedLoginAttempts,
      lockoutDurationMinutes: settings.lockoutDurationMinutes,
      sessionMaxAgeMinutes: settings.sessionMaxAgeMinutes,
      rememberMeDays: settings.rememberMeDays,
      minPasswordLength: settings.minPasswordLength,
      enforcePasswordReuseCount: settings.enforcePasswordReuseCount,
      requireMfaForOwner: settings.requireMfaForOwner,
      bootstrapCompletedAt: settings.bootstrapCompletedAt,
      updatedAt: settings.updatedAt,
    };

    this.settingsCache = null;
    await db.organisationSettings.upsert({
      where: { id: settings.id },
      create: { id: settings.id, createdAt: settings.createdAt, ...payload },
      update: payload,
    });
    this.settingsCache = null;
  }

  async listBranches(_ctx: OrgContext): Promise<readonly Branch[]> {
    const db = this.uow.resolveExecutor();
    const rows = await db.branch.findMany({ orderBy: { createdAt: 'asc' } });
    return rows.map(mapBranch);
  }

  async findBranchById(_ctx: OrgContext, branchId: string): Promise<Branch | null> {
    const db = this.uow.resolveExecutor();
    const row = await db.branch.findUnique({ where: { id: branchId } });
    return row ? mapBranch(row) : null;
  }

  async saveBranch(_ctx: OrgContext, branch: Branch, tx?: TransactionScope): Promise<void> {
    const db = this.uow.resolveExecutor(tx);
    const payload = {
      name: branch.name,
      code: branch.code,
      timezone: branch.timezone,
      address: branch.address,
      geoLatitude: branch.geoLatitude,
      geoLongitude: branch.geoLongitude,
      geoRadiusM: branch.geoRadiusM,
      isHeadquarters: branch.isHeadquarters,
      isActive: branch.isActive,
      updatedAt: branch.updatedAt,
    };
    try {
      await db.branch.upsert({
        where: { id: branch.id },
        create: { id: branch.id, createdAt: branch.createdAt, ...payload },
        update: payload,
      });
    } catch (error) {
      mapPrismaConflictError(error, `Branch code "${branch.code}" already exists.`);
    }
  }

  async listDepartments(_ctx: OrgContext): Promise<readonly Department[]> {
    const db = this.uow.resolveExecutor();
    const rows = await db.department.findMany({ orderBy: { name: 'asc' } });
    return rows.map(mapDepartment);
  }

  async findDepartmentById(_ctx: OrgContext, departmentId: string): Promise<Department | null> {
    const db = this.uow.resolveExecutor();
    const row = await db.department.findUnique({ where: { id: departmentId } });
    return row ? mapDepartment(row) : null;
  }

  async saveDepartment(_ctx: OrgContext, dept: Department, tx?: TransactionScope): Promise<void> {
    const db = this.uow.resolveExecutor(tx);
    const payload = {
      name: dept.name,
      code: dept.code,
      isActive: dept.isActive,
      updatedAt: dept.updatedAt,
    };
    try {
      await db.department.upsert({
        where: { id: dept.id },
        create: { id: dept.id, createdAt: dept.createdAt, ...payload },
        update: payload,
      });
    } catch (error) {
      mapPrismaConflictError(error, `Department code "${dept.code}" already exists.`);
    }
  }

  async listDesignations(_ctx: OrgContext): Promise<readonly Designation[]> {
    const db = this.uow.resolveExecutor();
    const rows = await db.designation.findMany({ orderBy: { title: 'asc' } });
    return rows.map(mapDesignation);
  }

  async findDesignationById(_ctx: OrgContext, designationId: string): Promise<Designation | null> {
    const db = this.uow.resolveExecutor();
    const row = await db.designation.findUnique({ where: { id: designationId } });
    return row ? mapDesignation(row) : null;
  }

  async saveDesignation(_ctx: OrgContext, desig: Designation, tx?: TransactionScope): Promise<void> {
    const db = this.uow.resolveExecutor(tx);
    const payload = {
      title: desig.title,
      code: desig.code,
      isActive: desig.isActive,
      updatedAt: desig.updatedAt,
    };
    try {
      await db.designation.upsert({
        where: { id: desig.id },
        create: { id: desig.id, createdAt: desig.createdAt, ...payload },
        update: payload,
      });
    } catch (error) {
      mapPrismaConflictError(error, `Designation code "${desig.code}" already exists.`);
    }
  }

  async listWorkShifts(_ctx: OrgContext): Promise<readonly WorkShift[]> {
    const db = this.uow.resolveExecutor();
    const rows = await db.workShift.findMany({ orderBy: { createdAt: 'asc' } });
    return rows.map(mapWorkShift);
  }

  async findWorkShiftById(_ctx: OrgContext, shiftId: string): Promise<WorkShift | null> {
    const db = this.uow.resolveExecutor();
    const row = await db.workShift.findUnique({ where: { id: shiftId } });
    return row ? mapWorkShift(row) : null;
  }

  async findDefaultWorkShift(_ctx: OrgContext): Promise<WorkShift | null> {
    const db = this.uow.resolveExecutor();
    const row = await db.workShift.findFirst({ where: { isDefault: true, isActive: true } });
    return row ? mapWorkShift(row) : null;
  }

  async saveWorkShift(_ctx: OrgContext, shift: WorkShift, tx?: TransactionScope): Promise<void> {
    const db = this.uow.resolveExecutor(tx);
    const payload = {
      name: shift.name,
      code: shift.code,
      startTimeMinutes: shift.startTimeMinutes,
      endTimeMinutes: shift.endTimeMinutes,
      isOvernight: shift.isOvernight,
      breakMinutes: shift.breakMinutes,
      graceLateMinutes: shift.graceLateMinutes,
      halfDayThresholdMinutes: shift.halfDayThresholdMinutes,
      fullDayThresholdMinutes: shift.fullDayThresholdMinutes,
      overtimeEligible: shift.overtimeEligible,
      overtimeThresholdMinutes: shift.overtimeThresholdMinutes,
      weeklyOffDaysJson: toJsonSafe(shift.weeklyOffDays),
      isDefault: shift.isDefault,
      isActive: shift.isActive,
      updatedAt: shift.updatedAt,
    };
    try {
      await db.workShift.upsert({
        where: { id: shift.id },
        create: { id: shift.id, createdAt: shift.createdAt, ...payload },
        update: payload,
      });
    } catch (error) {
      mapPrismaConflictError(error, `Work shift code "${shift.code}" already exists.`);
    }
  }

  async listHolidayCalendars(_ctx: OrgContext, year?: number): Promise<readonly HolidayCalendar[]> {
    const db = this.uow.resolveExecutor();
    const rows = await db.holidayCalendar.findMany({
      where: year ? { year } : undefined,
      orderBy: [{ year: 'desc' }, { name: 'asc' }],
    });
    return rows.map(mapHolidayCalendar);
  }

  async saveHolidayCalendar(
    _ctx: OrgContext,
    calendar: HolidayCalendar,
    tx?: TransactionScope,
  ): Promise<void> {
    const db = this.uow.resolveExecutor(tx);
    const payload = {
      branchId: calendar.branchId,
      year: calendar.year,
      name: calendar.name,
      isDefault: calendar.isDefault,
      updatedAt: calendar.updatedAt,
    };
    await db.holidayCalendar.upsert({
      where: { id: calendar.id },
      create: { id: calendar.id, createdAt: calendar.createdAt, ...payload },
      update: payload,
    });
  }

  async listHolidaysInRange(
    _ctx: OrgContext,
    from: LocalDateString,
    to: LocalDateString,
  ): Promise<readonly Holiday[]> {
    const db = this.uow.resolveExecutor();
    const rows = await db.holiday.findMany({
      where: {
        holidayDate: {
          gte: toUtcDate(from),
          lte: toUtcDate(to),
        },
      },
      orderBy: { holidayDate: 'asc' },
    });
    return rows.map(mapHoliday);
  }

  async saveHoliday(_ctx: OrgContext, holiday: Holiday, tx?: TransactionScope): Promise<void> {
    const db = this.uow.resolveExecutor(tx);
    const payload = {
      calendarId: holiday.calendarId,
      holidayDate: toUtcDate(holiday.holidayDate),
      name: holiday.name,
      isOptional: holiday.isOptional,
    };
    await db.holiday.upsert({
      where: { id: holiday.id },
      create: { id: holiday.id, createdAt: holiday.createdAt, ...payload },
      update: payload,
    });
  }
}

export class PrismaEmployeeRepository implements EmployeeRepository {
  constructor(private readonly uow: PrismaUnitOfWork) {}

  async list(
    _ctx: OrgContext,
    filter: EmployeeFilter,
    pagination: PaginationParams,
  ): Promise<PaginatedResult<Employee>> {
    const db = this.uow.resolveExecutor();
    const where: Prisma.EmployeeWhereInput = {};

    if (filter.status) {
      where.status = filter.status;
    } else if (!filter.includeArchived) {
      where.archivedAt = null;
      where.status = { not: 'TERMINATED' };
    }

    if (filter.branchId) where.branchId = filter.branchId;
    if (filter.departmentId) where.departmentId = filter.departmentId;
    if (filter.designationId) where.designationId = filter.designationId;

    if (filter.search?.trim()) {
      const q = filter.search.trim();
      const parts = q.split(/\s+/).filter(Boolean);
      const orClauses: Prisma.EmployeeWhereInput[] = [
        { employeeCode: { contains: q, mode: 'insensitive' } },
        { firstName: { contains: q, mode: 'insensitive' } },
        { lastName: { contains: q, mode: 'insensitive' } },
        { workEmail: { contains: q, mode: 'insensitive' } },
        { phone: { contains: q, mode: 'insensitive' } },
      ];
      if (parts.length >= 2) {
        orClauses.push({
          AND: [
            { firstName: { contains: parts[0]!, mode: 'insensitive' } },
            { lastName: { contains: parts.slice(1).join(' '), mode: 'insensitive' } },
          ],
        });
      }
      where.OR = orClauses;
    }

    const dir: Prisma.SortOrder = pagination.sortOrder === 'desc' ? 'desc' : 'asc';
    const orderBy: Prisma.EmployeeOrderByWithRelationInput[] =
      pagination.sortBy === 'fullName'
        ? [{ firstName: dir }, { lastName: dir }]
        : pagination.sortBy === 'joiningDate'
          ? [{ joiningDate: dir }]
          : pagination.sortBy === 'status'
            ? [{ status: dir }]
            : [{ employeeCode: dir }];

    const skip = (pagination.page - 1) * pagination.pageSize;
    const [total, rows] = await Promise.all([
      db.employee.count({ where }),
      db.employee.findMany({
        where,
        orderBy,
        skip,
        take: pagination.pageSize,
      }),
    ]);

    return buildPaginatedResult(rows.map(mapEmployee), total, pagination.page, pagination.pageSize);
  }

  async listAllActive(_ctx: OrgContext): Promise<readonly Employee[]> {
    const db = this.uow.resolveExecutor();
    const rows = await db.employee.findMany({
      where: { archivedAt: null, status: { not: 'TERMINATED' } },
      orderBy: { employeeCode: 'asc' },
    });
    return rows.map(mapEmployee);
  }

  async findById(_ctx: OrgContext, employeeId: string): Promise<Employee | null> {
    const db = this.uow.resolveExecutor();
    const row = await db.employee.findUnique({ where: { id: employeeId } });
    return row ? mapEmployee(row) : null;
  }

  async findByCode(_ctx: OrgContext, employeeCode: string): Promise<Employee | null> {
    const db = this.uow.resolveExecutor();
    const row = await db.employee.findUnique({ where: { employeeCode: employeeCode.toUpperCase() } });
    return row ? mapEmployee(row) : null;
  }

  async findByEmail(_ctx: OrgContext, workEmail: string): Promise<Employee | null> {
    const db = this.uow.resolveExecutor();
    const row = await db.employee.findUnique({ where: { workEmail: workEmail.toLowerCase() } });
    return row ? mapEmployee(row) : null;
  }

  async countActive(_ctx: OrgContext): Promise<number> {
    const db = this.uow.resolveExecutor();
    return db.employee.count({
      where: { archivedAt: null, status: { not: 'TERMINATED' } },
    });
  }

  async save(
    _ctx: OrgContext,
    employee: Employee,
    expectedVersion?: number,
    tx?: TransactionScope,
  ): Promise<void> {
    const db = this.uow.resolveExecutor(tx);
    const data = {
      employeeCode: employee.employeeCode.toUpperCase(),
      firstName: employee.firstName,
      lastName: employee.lastName,
      workEmail: employee.workEmail.toLowerCase(),
      phone: employee.phone,
      branchId: employee.branchId,
      departmentId: employee.departmentId,
      designationId: employee.designationId,
      defaultShiftId: employee.defaultShiftId,
      managerId: employee.managerId,
      employmentType: employee.employmentType,
      status: employee.status,
      joiningDate: toUtcDate(employee.joiningDate),
      terminationDate: toUtcDateOrNull(employee.terminationDate),
      lastWorkingDate: toUtcDateOrNull(employee.lastWorkingDate ?? null),
      exitType: employee.exitType ?? null,
      exitReason: employee.exitReason ?? null,
      exitNotes: employee.exitNotes ?? null,
      archivedAt: employee.archivedAt,
      bankAccountMasked: employee.bankAccountMasked,
      bankIfscOrRouting: employee.bankIfscOrRouting,
      personalEmail: employee.profileInfo?.personalEmail ?? null,
      dateOfBirth: toUtcDateOrNull(employee.profileInfo?.dateOfBirth ?? null),
      gender: employee.profileInfo?.gender ?? null,
      bloodGroup: employee.profileInfo?.bloodGroup ?? null,
      emergencyContactName: employee.profileInfo?.emergencyContactName ?? null,
      emergencyContactPhone: employee.profileInfo?.emergencyContactPhone ?? null,
      emergencyContactRelation: employee.profileInfo?.emergencyContactRelation ?? null,
      taxProfileJson: toNullableJsonSafe(employee.taxProfileJson),
      profileInfoJson: toNullableJsonSafe(employee.profileInfo),
      version: employee.version,
      updatedAt: employee.updatedAt,
    };

    try {
      const existing = await db.employee.findUnique({
        where: { id: employee.id },
        select: { id: true, version: true },
      });

      if (!existing) {
        await db.employee.create({
          data: { id: employee.id, createdAt: employee.createdAt, ...data },
        });
        return;
      }

      if (expectedVersion !== undefined) {
        if (existing.version !== expectedVersion) {
          throw new AppError(
            'CONCURRENT_MODIFICATION',
            `Employee was modified concurrently (expected v${expectedVersion}, found v${existing.version}).`,
          );
        }
        const updated = await db.employee.updateMany({
          where: { id: employee.id, version: expectedVersion },
          data,
        });
        if (updated.count === 0) {
          throw new AppError(
            'CONCURRENT_MODIFICATION',
            `Employee was modified concurrently while saving.`,
          );
        }
        return;
      }

      await db.employee.update({ where: { id: employee.id }, data });
    } catch (error) {
      mapPrismaConflictError(
        error,
        `Employee code "${employee.employeeCode}" or work email "${employee.workEmail}" already exists.`,
      );
    }
  }

  async findEffectiveSalaryPackage(
    _ctx: OrgContext,
    employeeId: string,
    asOfDate: LocalDateString,
  ): Promise<EmployeeSalaryPackage | null> {
    const db = this.uow.resolveExecutor();
    const target = toUtcDate(asOfDate);
    const row = await db.employeeSalaryPackage.findFirst({
      where: {
        employeeId,
        effectiveFrom: { lte: target },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: target } }],
      },
      include: { items: true },
      orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
    });
    return row ? mapSalaryPackage(row) : null;
  }

  async listEffectiveSalaryPackagesMap(
    _ctx: OrgContext,
    employeeIds: readonly string[],
    asOfDate: LocalDateString,
  ): Promise<ReadonlyMap<string, EmployeeSalaryPackage>> {
    if (employeeIds.length === 0) return new Map();
    const db = this.uow.resolveExecutor();
    const target = toUtcDate(asOfDate);
    const rows = await db.employeeSalaryPackage.findMany({
      where: {
        employeeId: { in: [...employeeIds] },
        effectiveFrom: { lte: target },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: target } }],
      },
      include: { items: true },
      orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
    });
    const map = new Map<string, EmployeeSalaryPackage>();
    for (const row of rows) {
      if (!map.has(row.employeeId)) {
        map.set(row.employeeId, mapSalaryPackage(row));
      }
    }
    return map;
  }

  async listSalaryPackages(
    _ctx: OrgContext,
    employeeId: string,
  ): Promise<readonly EmployeeSalaryPackage[]> {
    const db = this.uow.resolveExecutor();
    const rows = await db.employeeSalaryPackage.findMany({
      where: { employeeId },
      include: { items: true },
      orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
    });
    return rows.map(mapSalaryPackage);
  }

  async saveSalaryPackage(
    ctx: OrgContext,
    pkg: EmployeeSalaryPackage,
    tx?: TransactionScope,
  ): Promise<void> {
    const execute = async (scope: TransactionScope) => {
      const db = this.uow.resolveExecutor(scope);
      await db.employeeSalaryPackage.upsert({
        where: { id: pkg.id },
        create: {
          id: pkg.id,
          employeeId: pkg.employeeId,
          templateId: pkg.templateId,
          currency: pkg.currency,
          monthlyCtcMinor: pkg.monthlyCtcMinor,
          effectiveFrom: toUtcDate(pkg.effectiveFrom),
          effectiveTo: toUtcDateOrNull(pkg.effectiveTo),
          reason: pkg.reason ?? null,
          version: pkg.version,
          createdByUserId: pkg.createdByUserId,
          createdAt: pkg.createdAt,
          updatedAt: pkg.updatedAt,
        },
        update: {
          templateId: pkg.templateId,
          currency: pkg.currency,
          monthlyCtcMinor: pkg.monthlyCtcMinor,
          effectiveFrom: toUtcDate(pkg.effectiveFrom),
          effectiveTo: toUtcDateOrNull(pkg.effectiveTo),
          reason: pkg.reason ?? null,
          version: pkg.version,
          updatedAt: pkg.updatedAt,
        },
      });
      await db.employeeSalaryPackageItem.deleteMany({ where: { packageId: pkg.id } });
      if (pkg.items.length > 0) {
        await db.employeeSalaryPackageItem.createMany({
          data: pkg.items.map((item) => ({
            id: item.id,
            packageId: pkg.id,
            componentId: item.componentId,
            calcType: item.calcType,
            amountMinor: item.amountMinor,
            basisPoints: item.basisPoints,
          })),
        });
      }
    };

    if (tx) {
      await execute(tx);
    } else {
      await this.uow.runInOrgTransaction(ctx, execute);
    }
  }

  async listDocuments(_ctx: OrgContext, employeeId: string): Promise<readonly EmployeeDocument[]> {
    const db = this.uow.resolveExecutor();
    const rows = await db.employeeDocument.findMany({
      where: { employeeId },
      orderBy: { uploadedAt: 'desc' },
    });
    return rows.map(mapEmployeeDocument);
  }

  async findDocumentById(_ctx: OrgContext, documentId: string): Promise<EmployeeDocument | null> {
    const db = this.uow.resolveExecutor();
    const row = await db.employeeDocument.findUnique({ where: { id: documentId } });
    return row ? mapEmployeeDocument(row) : null;
  }

  async saveDocument(
    _ctx: OrgContext,
    doc: EmployeeDocument,
    tx?: TransactionScope,
  ): Promise<void> {
    const db = this.uow.resolveExecutor(tx);
    await db.employeeDocument.upsert({
      where: { id: doc.id },
      create: {
        id: doc.id,
        employeeId: doc.employeeId,
        title: doc.title,
        category: doc.category,
        fileName: doc.fileName,
        mimeType: doc.mimeType,
        sizeBytes: doc.sizeBytes,
        checksumSha256: doc.checksumSha256,
        storageDataOrUrl: doc.dataUrl,
        uploadedByUserId: doc.uploadedByUserId,
        uploadedAt: doc.uploadedAt,
      },
      update: {
        title: doc.title,
        category: doc.category,
        fileName: doc.fileName,
        mimeType: doc.mimeType,
        sizeBytes: doc.sizeBytes,
        checksumSha256: doc.checksumSha256,
        storageDataOrUrl: doc.dataUrl,
      },
    });
  }

  async deleteDocument(
    _ctx: OrgContext,
    documentId: string,
    tx?: TransactionScope,
  ): Promise<void> {
    const db = this.uow.resolveExecutor(tx);
    await db.employeeDocument.deleteMany({ where: { id: documentId } });
  }
}
