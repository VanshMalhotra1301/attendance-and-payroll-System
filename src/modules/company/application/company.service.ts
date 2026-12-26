import type {
  BranchDto,
  CreateBranchRequest,
  CreateHolidayRequest,
  CreateWorkShiftRequest,
  HolidayCalendarDto,
  HolidayDto,
  OrganisationSettingsDto,
  UpdateOrganisationSettingsRequest,
  WorkShiftDto,
} from '@shared/contracts';
import {
  AppError,
  asLocalDate,
  authorizePermission,
  type Clock,
  type IdGenerator,
  type OrgContext,
} from '@shared/kernel';
import type { UnitOfWork } from '@shared/persistence';
import { validateSafeUpload } from '@shared/security/file-upload';
import type { AuditRecorder } from '@modules/audit/application/audit.service';
import type {
  Department,
  Designation,
  Holiday,
  HolidayCalendar,
  OrganisationSettings,
  WorkShift,
} from '../domain/company';
import type { CompanyStructureRepository } from '../repository/company.repository';

export class CompanySettingsService {
  constructor(
    private readonly companyRepo: CompanyStructureRepository,
    private readonly countActiveEmployees: (ctx: OrgContext) => Promise<number>,
    private readonly uow: UnitOfWork,
    private readonly audit: AuditRecorder,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  async getSettings(ctx: OrgContext): Promise<OrganisationSettingsDto> {
    const [settings, activeEmployeeCount] = await Promise.all([
      this.companyRepo.getOrganisationSettings(),
      this.countActiveEmployees(ctx),
    ]);

    if (!settings) {
      throw new AppError('NOT_FOUND', 'Organisation settings not initialized.');
    }

    return this.toSettingsDto(settings, activeEmployeeCount);
  }

  async updateSettings(
    ctx: OrgContext,
    input: UpdateOrganisationSettingsRequest,
  ): Promise<OrganisationSettingsDto> {
    authorizePermission(
      ctx,
      'org:settings:write',
      'Only authorised administrators may update Bhawani Auto Parts settings.',
    );

    const existing = await this.companyRepo.getOrganisationSettings();
    if (!existing) {
      throw new AppError('NOT_FOUND', 'Organisation settings not found.');
    }

    let nextLogoUrl = input.logoUrl !== undefined ? input.logoUrl : existing.logoUrl;
    if (nextLogoUrl && nextLogoUrl.startsWith('data:')) {
      const validated = validateSafeUpload({
        kind: 'LOGO_IMAGE',
        fileName: input.logoFileName ?? 'bhawani-logo.png',
        dataUrl: nextLogoUrl,
      });
      nextLogoUrl = validated.dataUrl;
    }

    const nextWorkingDays = input.workingDays
      ? [...new Set(input.workingDays)].sort((a, b) => a - b)
      : existing.workingDays;
    const nextWeeklyOffDays = input.weeklyOffDays
      ? [...new Set(input.weeklyOffDays)].sort((a, b) => a - b)
      : existing.weeklyOffDays;

    const now = this.clock.now();
    const updated: OrganisationSettings = {
      ...existing,
      businessName: input.businessName ?? existing.businessName,
      legalName: input.legalName !== undefined ? input.legalName : existing.legalName,
      logoUrl: nextLogoUrl,
      address: input.address !== undefined ? input.address : existing.address,
      phone: input.phone !== undefined ? input.phone : existing.phone,
      officialEmail: input.officialEmail !== undefined ? input.officialEmail : existing.officialEmail,
      contactPersonName:
        input.contactPersonName !== undefined ? input.contactPersonName : existing.contactPersonName,
      website: input.website !== undefined ? input.website : existing.website,
      gstin: input.gstin !== undefined ? (input.gstin || null) : existing.gstin,
      timezone: input.timezone ?? existing.timezone,
      currency: input.currency ?? existing.currency,
      dateFormat: input.dateFormat ?? existing.dateFormat,
      timeFormat: input.timeFormat ?? existing.timeFormat,
      fiscalYearStartMonth: input.fiscalYearStartMonth ?? existing.fiscalYearStartMonth,
      workingDays: nextWorkingDays,
      weeklyOffDays: nextWeeklyOffDays,
      standardWorkingHoursPerDay:
        input.standardWorkingHoursPerDay ?? existing.standardWorkingHoursPerDay,
      attendanceGeoFenceEnabled:
        input.attendanceGeoFenceEnabled ?? existing.attendanceGeoFenceEnabled,
      attendanceIpCheckEnabled:
        input.attendanceIpCheckEnabled ?? existing.attendanceIpCheckEnabled,
      allowedIpCidrs: input.allowedIpCidrs ?? existing.allowedIpCidrs,
      payslipPrefix: input.payslipPrefix ?? existing.payslipPrefix,
      maxFailedLoginAttempts:
        input.maxFailedLoginAttempts ?? existing.maxFailedLoginAttempts,
      lockoutDurationMinutes:
        input.lockoutDurationMinutes ?? existing.lockoutDurationMinutes,
      sessionMaxAgeMinutes:
        input.sessionMaxAgeMinutes ?? existing.sessionMaxAgeMinutes,
      rememberMeDays: input.rememberMeDays ?? existing.rememberMeDays,
      minPasswordLength: input.minPasswordLength ?? existing.minPasswordLength,
      enforcePasswordReuseCount:
        input.enforcePasswordReuseCount ?? existing.enforcePasswordReuseCount,
      requireMfaForOwner:
        input.requireMfaForOwner ?? existing.requireMfaForOwner,
      updatedAt: now,
    };

    const editingAuthPolicy =
      input.maxFailedLoginAttempts !== undefined ||
      input.lockoutDurationMinutes !== undefined ||
      input.sessionMaxAgeMinutes !== undefined ||
      input.rememberMeDays !== undefined ||
      input.minPasswordLength !== undefined ||
      input.enforcePasswordReuseCount !== undefined ||
      input.requireMfaForOwner !== undefined;
    if (editingAuthPolicy) {
      authorizePermission(
        ctx,
        'users:manage',
        'Only the Organisation Owner may modify authentication & lockout settings.',
      );
    }

    await this.uow.runInOrgTransaction(ctx, async (tx) => {
      await this.companyRepo.saveOrganisationSettings(ctx, updated, tx);
      await this.audit.record(
        ctx,
        {
          module: 'ORGANISATION',
          action: 'ORGANISATION_SETTINGS_UPDATED',
          entityType: 'OrganisationSettings',
          entityId: existing.id,
          beforeJson: {
            businessName: existing.businessName,
            gstin: existing.gstin,
            timezone: existing.timezone,
            currency: existing.currency,
            fiscalYearStartMonth: existing.fiscalYearStartMonth,
            workingDays: existing.workingDays,
            weeklyOffDays: existing.weeklyOffDays,
            standardWorkingHoursPerDay: existing.standardWorkingHoursPerDay,
            payslipPrefix: existing.payslipPrefix,
          },
          afterJson: {
            businessName: updated.businessName,
            gstin: updated.gstin,
            timezone: updated.timezone,
            currency: updated.currency,
            fiscalYearStartMonth: updated.fiscalYearStartMonth,
            workingDays: updated.workingDays,
            weeklyOffDays: updated.weeklyOffDays,
            standardWorkingHoursPerDay: updated.standardWorkingHoursPerDay,
            payslipPrefix: updated.payslipPrefix,
          },
        },
        tx,
      );
    });

    const activeEmployeeCount = await this.countActiveEmployees(ctx);
    return this.toSettingsDto(updated, activeEmployeeCount);
  }

  async listStructure(ctx: OrgContext): Promise<{
    branches: readonly BranchDto[];
    departments: readonly Department[];
    designations: readonly Designation[];
  }> {
    const [branches, departments, designations] = await Promise.all([
      this.companyRepo.listBranches(ctx),
      this.companyRepo.listDepartments(ctx),
      this.companyRepo.listDesignations(ctx),
    ]);
    return {
      branches: branches.map((b) => ({
        id: b.id,
        name: b.name,
        code: b.code,
        timezone: b.timezone,
        address: b.address,
        isHeadquarters: b.isHeadquarters,
        isActive: b.isActive,
      })),
      departments,
      designations,
    };
  }

  async createBranch(ctx: OrgContext, input: CreateBranchRequest): Promise<BranchDto> {
    authorizePermission(ctx, 'org:structure:manage', 'Only authorised managers may create branches.');
    const existing = await this.companyRepo.listBranches(ctx);
    if (existing.some((b) => b.code === input.code)) {
      throw new AppError('CONFLICT', `Branch code "${input.code}" already exists.`);
    }
    const now = this.clock.now();
    const branch = {
      id: this.ids.nextId(),
      name: input.name,
      code: input.code,
      timezone: input.timezone ?? null,
      address: input.address ?? null,
      geoLatitude: input.geoLatitude ?? null,
      geoLongitude: input.geoLongitude ?? null,
      geoRadiusM: input.geoRadiusM ?? null,
      isHeadquarters: input.isHeadquarters,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    };
    await this.uow.runInOrgTransaction(ctx, async (tx) => {
      await this.companyRepo.saveBranch(ctx, branch, tx);
      await this.audit.record(
        ctx,
        {
          module: 'ORGANISATION',
          action: 'BRANCH_CREATED',
          entityType: 'Branch',
          entityId: branch.id,
          afterJson: { name: branch.name, code: branch.code },
        },
        tx,
      );
    });
    return {
      id: branch.id,
      name: branch.name,
      code: branch.code,
      timezone: branch.timezone,
      address: branch.address,
      isHeadquarters: branch.isHeadquarters,
      isActive: branch.isActive,
    };
  }

  async createDepartment(
    ctx: OrgContext,
    input: { name: string; code: string },
  ): Promise<Department> {
    authorizePermission(ctx, 'org:structure:manage', 'Only authorised managers may create departments.');
    const existing = await this.companyRepo.listDepartments(ctx);
    if (existing.some((d) => d.code === input.code)) {
      throw new AppError('CONFLICT', `Department code "${input.code}" already exists.`);
    }
    const now = this.clock.now();
    const dept: Department = {
      id: this.ids.nextId(),
      name: input.name,
      code: input.code,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    };
    await this.uow.runInOrgTransaction(ctx, async (tx) => {
      await this.companyRepo.saveDepartment(ctx, dept, tx);
      await this.audit.record(
        ctx,
        {
          module: 'ORGANISATION',
          action: 'DEPARTMENT_CREATED',
          entityType: 'Department',
          entityId: dept.id,
          afterJson: { name: dept.name, code: dept.code },
        },
        tx,
      );
    });
    return dept;
  }

  async createDesignation(
    ctx: OrgContext,
    input: { title: string; code: string },
  ): Promise<Designation> {
    authorizePermission(ctx, 'org:structure:manage', 'Only authorised managers may create designations.');
    const existing = await this.companyRepo.listDesignations(ctx);
    if (existing.some((d) => d.code === input.code)) {
      throw new AppError('CONFLICT', `Designation code "${input.code}" already exists.`);
    }
    const now = this.clock.now();
    const desig: Designation = {
      id: this.ids.nextId(),
      title: input.title,
      code: input.code,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    };
    await this.uow.runInOrgTransaction(ctx, async (tx) => {
      await this.companyRepo.saveDesignation(ctx, desig, tx);
      await this.audit.record(
        ctx,
        {
          module: 'ORGANISATION',
          action: 'DESIGNATION_CREATED',
          entityType: 'Designation',
          entityId: desig.id,
          afterJson: { title: desig.title, code: desig.code },
        },
        tx,
      );
    });
    return desig;
  }

  async listHolidays(
    ctx: OrgContext,
    year?: number,
  ): Promise<{ calendars: HolidayCalendarDto[]; holidays: HolidayDto[] }> {
    const calendars = await this.companyRepo.listHolidayCalendars(ctx);
    const filteredCalendars = year ? calendars.filter((c) => c.year === year) : calendars;
    const fromDate = asLocalDate(`${year ?? 2020}-01-01`);
    const toDate = asLocalDate(`${year ?? 2100}-12-31`);
    const holidays = await this.companyRepo.listHolidaysInRange(ctx, fromDate, toDate);
    return {
      calendars: filteredCalendars.map((c) => ({
        id: c.id,
        branchId: c.branchId,
        year: c.year,
        name: c.name,
        isDefault: c.isDefault,
      })),
      holidays: [...holidays]
        .sort((a, b) => a.holidayDate.localeCompare(b.holidayDate))
        .map((h) => ({
          id: h.id,
          calendarId: h.calendarId,
          holidayDate: h.holidayDate,
          name: h.name,
          isOptional: h.isOptional,
        })),
    };
  }

  async createHoliday(ctx: OrgContext, input: CreateHolidayRequest): Promise<HolidayDto> {
    authorizePermission(ctx, 'org:structure:manage', 'Only authorised managers may configure holidays.');

    const year = Number(input.holidayDate.slice(0, 4));
    const calendars = await this.companyRepo.listHolidayCalendars(ctx);
    let calendarId = input.calendarId;
    const now = this.clock.now();

    let createdCalendar: HolidayCalendar | null = null;
    if (!calendarId) {
      const match =
        calendars.find((c) => c.year === year && c.isDefault) ??
        calendars.find((c) => c.year === year);
      if (match) {
        calendarId = match.id;
      } else {
        createdCalendar = {
          id: this.ids.nextId(),
          branchId: null,
          year,
          name: `${year} Bhawani Auto Parts Holiday Calendar`,
          isDefault: true,
          createdAt: now,
          updatedAt: now,
        };
        calendarId = createdCalendar.id;
      }
    } else if (!calendars.some((c) => c.id === calendarId)) {
      throw new AppError('NOT_FOUND', 'Holiday calendar not found.');
    }

    const holidayDate = asLocalDate(input.holidayDate);
    const existingOnDate = await this.companyRepo.listHolidaysInRange(
      ctx,
      holidayDate,
      holidayDate,
    );
    if (existingOnDate.some((h) => h.calendarId === calendarId)) {
      throw new AppError('CONFLICT', `A holiday is already registered on ${holidayDate}.`);
    }

    const holiday: Holiday = {
      id: this.ids.nextId(),
      calendarId,
      holidayDate,
      name: input.name,
      isOptional: input.isOptional,
      createdAt: now,
    };

    await this.uow.runInOrgTransaction(ctx, async (tx) => {
      if (createdCalendar) {
        await this.companyRepo.saveHolidayCalendar(ctx, createdCalendar, tx);
      }
      await this.companyRepo.saveHoliday(ctx, holiday, tx);
      await this.audit.record(
        ctx,
        {
          module: 'ORGANISATION',
          action: 'HOLIDAY_CREATED',
          entityType: 'Holiday',
          entityId: holiday.id,
          afterJson: {
            holidayDate: holiday.holidayDate,
            name: holiday.name,
            isOptional: holiday.isOptional,
          },
        },
        tx,
      );
    });

    return {
      id: holiday.id,
      calendarId: holiday.calendarId,
      holidayDate: holiday.holidayDate,
      name: holiday.name,
      isOptional: holiday.isOptional,
    };
  }

  async listShifts(ctx: OrgContext): Promise<WorkShiftDto[]> {
    const shifts = await this.companyRepo.listWorkShifts(ctx);
    return shifts.map((s) => this.toShiftDto(s));
  }

  async createShift(ctx: OrgContext, input: CreateWorkShiftRequest): Promise<WorkShiftDto> {
    authorizePermission(ctx, 'org:structure:manage', 'Only authorised managers may configure work shifts.');

    const existing = await this.companyRepo.listWorkShifts(ctx);
    if (existing.some((s) => s.code === input.code)) {
      throw new AppError('CONFLICT', `Work shift code "${input.code}" already exists.`);
    }

    const now = this.clock.now();
    const shift: WorkShift = {
      id: this.ids.nextId(),
      name: input.name,
      code: input.code,
      startTimeMinutes: input.startTimeMinutes,
      endTimeMinutes: input.endTimeMinutes,
      isOvernight: input.isOvernight,
      breakMinutes: input.breakMinutes,
      graceLateMinutes: input.graceLateMinutes,
      halfDayThresholdMinutes: input.halfDayThresholdMinutes,
      fullDayThresholdMinutes: input.fullDayThresholdMinutes,
      overtimeEligible: input.overtimeEligible,
      overtimeThresholdMinutes: input.overtimeThresholdMinutes,
      weeklyOffDays: [...new Set(input.weeklyOffDays)].sort((a, b) => a - b),
      isDefault: input.isDefault,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    };

    await this.uow.runInOrgTransaction(ctx, async (tx) => {
      if (input.isDefault) {
        for (const old of existing.filter((s) => s.isDefault)) {
          await this.companyRepo.saveWorkShift(ctx, { ...old, isDefault: false, updatedAt: now }, tx);
        }
      }
      await this.companyRepo.saveWorkShift(ctx, shift, tx);
      await this.audit.record(
        ctx,
        {
          module: 'ORGANISATION',
          action: 'WORK_SHIFT_CREATED',
          entityType: 'WorkShift',
          entityId: shift.id,
          afterJson: { code: shift.code, name: shift.name, weeklyOffDays: shift.weeklyOffDays },
        },
        tx,
      );
    });

    return this.toShiftDto(shift);
  }

  async updateShiftWeeklyOffs(
    ctx: OrgContext,
    shiftId: string,
    weeklyOffDays: number[],
  ): Promise<WorkShiftDto> {
    authorizePermission(ctx, 'org:structure:manage', 'Only authorised managers may update weekly off schedules.');

    const shift = await this.companyRepo.findWorkShiftById(ctx, shiftId);
    if (!shift) {
      throw new AppError('NOT_FOUND', 'Work shift not found.');
    }

    const normalized = [...new Set(weeklyOffDays)].sort((a, b) => a - b);
    const updated: WorkShift = {
      ...shift,
      weeklyOffDays: normalized,
      updatedAt: this.clock.now(),
    };

    await this.uow.runInOrgTransaction(ctx, async (tx) => {
      await this.companyRepo.saveWorkShift(ctx, updated, tx);
      await this.audit.record(
        ctx,
        {
          module: 'ORGANISATION',
          action: 'WORK_SHIFT_WEEKLY_OFF_UPDATED',
          entityType: 'WorkShift',
          entityId: shift.id,
          beforeJson: { weeklyOffDays: shift.weeklyOffDays },
          afterJson: { weeklyOffDays: normalized },
        },
        tx,
      );
    });

    return this.toShiftDto(updated);
  }

  private toSettingsDto(
    settings: OrganisationSettings,
    activeEmployeeCount: number,
  ): OrganisationSettingsDto {
    return {
      id: settings.id,
      businessName: settings.businessName,
      legalName: settings.legalName,
      logoUrl: settings.logoUrl,
      address: settings.address,
      phone: settings.phone,
      officialEmail: settings.officialEmail,
      contactPersonName: settings.contactPersonName,
      website: settings.website,
      gstin: settings.gstin,
      timezone: settings.timezone,
      currency: settings.currency,
      dateFormat: settings.dateFormat,
      timeFormat: settings.timeFormat,
      fiscalYearStartMonth: settings.fiscalYearStartMonth,
      workingDays: [...settings.workingDays],
      weeklyOffDays: [...settings.weeklyOffDays],
      standardWorkingHoursPerDay: settings.standardWorkingHoursPerDay,
      attendanceGeoFenceEnabled: settings.attendanceGeoFenceEnabled,
      attendanceIpCheckEnabled: settings.attendanceIpCheckEnabled,
      allowedIpCidrs: [...settings.allowedIpCidrs],
      payslipPrefix: settings.payslipPrefix,
      maxFailedLoginAttempts: settings.maxFailedLoginAttempts,
      lockoutDurationMinutes: settings.lockoutDurationMinutes,
      sessionMaxAgeMinutes: settings.sessionMaxAgeMinutes,
      rememberMeDays: settings.rememberMeDays,
      minPasswordLength: settings.minPasswordLength,
      enforcePasswordReuseCount: settings.enforcePasswordReuseCount,
      requireMfaForOwner: settings.requireMfaForOwner,
      activeEmployeeCount,
    };
  }

  private toShiftDto(s: WorkShift): WorkShiftDto {
    return {
      id: s.id,
      name: s.name,
      code: s.code,
      startTimeMinutes: s.startTimeMinutes,
      endTimeMinutes: s.endTimeMinutes,
      isOvernight: s.isOvernight,
      breakMinutes: s.breakMinutes,
      graceLateMinutes: s.graceLateMinutes,
      halfDayThresholdMinutes: s.halfDayThresholdMinutes,
      fullDayThresholdMinutes: s.fullDayThresholdMinutes,
      overtimeEligible: s.overtimeEligible,
      overtimeThresholdMinutes: s.overtimeThresholdMinutes,
      weeklyOffDays: [...s.weeklyOffDays],
      isDefault: s.isDefault,
      isActive: s.isActive,
    };
  }
}
