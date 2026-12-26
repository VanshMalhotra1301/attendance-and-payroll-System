import type {
  AdjustLeaveBalanceRequest,
  CancelLeaveRequest,
  CreateLeaveRequest,
  CreateLeaveTypeRequest,
  LeaveBalanceDto,
  LeaveDecisionRequest,
  LeaveRequestDto,
  LeaveTypeDto,
} from '@shared/contracts';
import {
  AppError,
  asLocalDate,
  authorizePermission,
  hasPermission,
  type Clock,
  type IdGenerator,
  type LocalDateString,
  type OrgContext,
} from '@shared/kernel';
import {
  buildPaginatedResult,
  type PaginatedResult,
  type PaginationParams,
  type UnitOfWork,
} from '@shared/persistence';
import type { AuditRecorder } from '@modules/audit/application/audit.service';
import type { AttendanceRecord } from '@modules/attendance/domain/attendance';
import {
  evaluateCompleteAttendanceDay,
  toLocalDateInTimezone,
} from '@modules/attendance/domain/attendance-evaluator';
import type { AttendanceRepository } from '@modules/attendance/repository/attendance.repository';
import type { WorkShift } from '@modules/company/domain/company';
import type { CompanyStructureRepository } from '@modules/company/repository/company.repository';
import type { Employee } from '@modules/employee/domain/employee';
import type { EmployeeRepository } from '@modules/employee/repository/employee.repository';
import type { NotificationDispatcherPort } from '@modules/notification/application/ports';
import type { PayrollRepository } from '@modules/payroll/repository/payroll.repository';
import {
  computeAvailableHalfDays,
  type LeaveApprovalStatus,
  type LeaveBalance,
  type LeaveRequest,
  type LeaveType,
} from '../domain/leave';
import { calculateWorkingLeaveHalfDays } from '../domain/leave-calculator';
import type { LeaveRepository } from '../repository/leave.repository';

export class LeaveService {
  constructor(
    private readonly leaveRepo: LeaveRepository,
    private readonly employeeRepo: EmployeeRepository,
    private readonly companyRepo: CompanyStructureRepository,
    private readonly attendanceRepo: AttendanceRepository,
    private readonly payrollRepo: PayrollRepository,
    private readonly uow: UnitOfWork,
    private readonly audit: AuditRecorder,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
    private readonly notifications?: NotificationDispatcherPort,
  ) {}

  async listLeaveTypes(ctx: OrgContext): Promise<LeaveTypeDto[]> {
    const types = await this.leaveRepo.listLeaveTypes(ctx);
    return types.map((lt) => this.toLeaveTypeDto(lt));
  }

  async createLeaveType(
    ctx: OrgContext,
    input: CreateLeaveTypeRequest,
  ): Promise<LeaveTypeDto> {
    authorizePermission(ctx, 'leave:policy:manage', 'Only authorised HR/Admin users may configure leave types.');

    const existing = await this.leaveRepo.listLeaveTypes(ctx);
    if (existing.some((lt) => lt.code === input.code)) {
      throw new AppError('CONFLICT', `Leave type code "${input.code}" already exists.`);
    }

    const now = this.clock.now();
    const leaveType: LeaveType = {
      id: this.ids.nextId(),
      code: input.code,
      name: input.name,
      isPaid: input.isPaid,
      annualQuotaHalfDays: input.annualQuotaHalfDays,
      maxCarryForwardHalfDays: input.maxCarryForwardHalfDays,
      allowHalfDay: input.allowHalfDay,
      allowNegative: !input.isPaid && input.annualQuotaHalfDays === 0 ? true : input.allowNegative,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    };

    await this.uow.runInOrgTransaction(ctx, async (tx) => {
      await this.leaveRepo.saveLeaveType(ctx, leaveType, tx);
      await this.audit.record(
        ctx,
        {
          action: 'LEAVE_TYPE_CREATED',
          entityType: 'LeaveType',
          entityId: leaveType.id,
          afterJson: {
            code: leaveType.code,
            name: leaveType.name,
            isPaid: leaveType.isPaid,
            annualQuotaHalfDays: leaveType.annualQuotaHalfDays,
          },
        },
        tx,
      );
    });

    return this.toLeaveTypeDto(leaveType);
  }

  async listBalances(
    ctx: OrgContext,
    employeeId?: string,
    leaveYear?: number,
  ): Promise<LeaveBalanceDto[]> {
    const canReadAll = hasPermission(ctx, 'leave:read_all');
    if (!canReadAll && employeeId && employeeId !== ctx.employeeId) {
      throw new AppError('FORBIDDEN', 'Employees may only view their own leave balances.');
    }
    const targetEmployeeId = canReadAll ? employeeId : (ctx.employeeId ?? undefined);
    if (!canReadAll && !targetEmployeeId) {
      throw new AppError('FORBIDDEN', 'No employee profile linked to this account.');
    }

    const year =
      leaveYear ?? Number(toLocalDateInTimezone(this.clock.now(), ctx.orgTimezone).slice(0, 4));

    const [storedBalances, leaveTypes, employeesPage] = await Promise.all([
      this.leaveRepo.listBalances(ctx, { employeeId: targetEmployeeId, leaveYear: year }),
      this.leaveRepo.listLeaveTypes(ctx),
      this.employeeRepo.list(ctx, { includeArchived: true }, { page: 1, pageSize: 1000 }),
    ]);

    const ltMap = new Map(leaveTypes.map((lt) => [lt.id, lt]));
    const empMap = new Map(employeesPage.items.map((e) => [e.id, e]));

    // Ensure every active leave type has a visible balance row when inspecting an employee.
    const merged: LeaveBalance[] = [...storedBalances];
    if (targetEmployeeId) {
      const seenTypeIds = new Set(storedBalances.map((b) => b.leaveTypeId));
      for (const lt of leaveTypes) {
        if (!lt.isActive || seenTypeIds.has(lt.id)) continue;
        merged.push({
          id: `${targetEmployeeId}-${lt.id}-${year}`,
          employeeId: targetEmployeeId,
          leaveTypeId: lt.id,
          leaveYear: year,
          allocatedHalfDays: lt.annualQuotaHalfDays,
          carriedForwardHalfDays: 0,
          usedHalfDays: 0,
          pendingHalfDays: 0,
          version: 1,
          updatedAt: this.clock.now(),
        });
      }
    }

    return merged.map((b) => {
      const lt = ltMap.get(b.leaveTypeId);
      const emp = empMap.get(b.employeeId);
      return {
        id: b.id,
        employeeId: b.employeeId,
        employeeName: emp ? `${emp.firstName} ${emp.lastName}`.trim() : undefined,
        employeeCode: emp?.employeeCode,
        leaveTypeId: b.leaveTypeId,
        leaveTypeCode: lt?.code,
        leaveTypeName: lt?.name,
        isPaid: lt?.isPaid,
        leaveYear: b.leaveYear,
        allocatedHalfDays: b.allocatedHalfDays,
        carriedForwardHalfDays: b.carriedForwardHalfDays,
        usedHalfDays: b.usedHalfDays,
        pendingHalfDays: b.pendingHalfDays,
        availableHalfDays: computeAvailableHalfDays(b),
        version: b.version,
      };
    });
  }

  async adjustBalance(
    ctx: OrgContext,
    input: AdjustLeaveBalanceRequest,
  ): Promise<LeaveBalanceDto> {
    authorizePermission(ctx, 'leave:approve', 'Only authorised HR/Admin users may adjust leave balances.');

    const [employee, leaveType] = await Promise.all([
      this.employeeRepo.findById(ctx, input.employeeId),
      this.leaveRepo.findLeaveTypeById(ctx, input.leaveTypeId),
    ]);
    if (!employee) throw new AppError('NOT_FOUND', 'Employee not found.');
    if (!leaveType) throw new AppError('NOT_FOUND', 'Leave type not found.');

    const existing = await this.leaveRepo.findBalance(
      ctx,
      employee.id,
      leaveType.id,
      input.leaveYear,
    );

    const now = this.clock.now();
    const baseAllocated = existing?.allocatedHalfDays ?? leaveType.annualQuotaHalfDays;
    const nextAllocated = baseAllocated + input.deltaAllocatedHalfDays;
    if (!leaveType.allowNegative && nextAllocated < 0) {
      throw new AppError('VALIDATION_ERROR', 'Allocated leave balance cannot be reduced below 0.');
    }

    const updated: LeaveBalance = {
      id: existing?.id ?? this.ids.nextId(),
      employeeId: employee.id,
      leaveTypeId: leaveType.id,
      leaveYear: input.leaveYear,
      allocatedHalfDays: nextAllocated,
      carriedForwardHalfDays: existing?.carriedForwardHalfDays ?? 0,
      usedHalfDays: existing?.usedHalfDays ?? 0,
      pendingHalfDays: existing?.pendingHalfDays ?? 0,
      version: existing ? existing.version + 1 : 1,
      updatedAt: now,
    };

    await this.uow.runInOrgTransaction(ctx, async (tx) => {
      await this.leaveRepo.saveBalance(
        ctx,
        updated,
        existing ? (input.expectedVersion ?? existing.version) : undefined,
        tx,
      );
      await this.audit.record(
        ctx,
        {
          action: 'LEAVE_BALANCE_ADJUSTED',
          entityType: 'LeaveBalance',
          entityId: updated.id,
          beforeJson: existing ? { allocatedHalfDays: existing.allocatedHalfDays } : null,
          afterJson: {
            employeeId: employee.id,
            leaveTypeCode: leaveType.code,
            leaveYear: input.leaveYear,
            allocatedHalfDays: updated.allocatedHalfDays,
            reason: input.reason,
          },
        },
        tx,
      );
    });

    return {
      id: updated.id,
      employeeId: updated.employeeId,
      employeeName: `${employee.firstName} ${employee.lastName}`.trim(),
      employeeCode: employee.employeeCode,
      leaveTypeId: updated.leaveTypeId,
      leaveTypeCode: leaveType.code,
      leaveTypeName: leaveType.name,
      isPaid: leaveType.isPaid,
      leaveYear: updated.leaveYear,
      allocatedHalfDays: updated.allocatedHalfDays,
      carriedForwardHalfDays: updated.carriedForwardHalfDays,
      usedHalfDays: updated.usedHalfDays,
      pendingHalfDays: updated.pendingHalfDays,
      availableHalfDays: computeAvailableHalfDays(updated),
      version: updated.version,
    };
  }

  async applyLeave(ctx: OrgContext, input: CreateLeaveRequest): Promise<LeaveRequestDto> {
    authorizePermission(ctx, 'leave:self', 'You do not have leave application permission.');
    if (!ctx.employeeId) {
      throw new AppError('FORBIDDEN', 'Authenticated user is not linked to an employee profile.');
    }

    const [employee, leaveType] = await Promise.all([
      this.employeeRepo.findById(ctx, ctx.employeeId),
      this.leaveRepo.findLeaveTypeById(ctx, input.leaveTypeId),
    ]);
    if (!employee) throw new AppError('NOT_FOUND', 'Linked employee profile not found.');
    if (employee.status !== 'ACTIVE' || employee.archivedAt) {
      throw new AppError('FORBIDDEN', 'Only active employees may submit leave requests.');
    }
    if (!leaveType || !leaveType.isActive) {
      throw new AppError('NOT_FOUND', 'Active leave type not found.');
    }
    if (input.halfDayPortion !== 'NONE' && !leaveType.allowHalfDay) {
      throw new AppError('BUSINESS_RULE_VIOLATION', `${leaveType.name} does not permit half-day leave.`);
    }

    const startDate = asLocalDate(input.startDate);
    const endDate = asLocalDate(input.endDate);

    const [shift, holidays] = await Promise.all([
      this.resolveEmployeeShift(ctx, employee, startDate),
      this.companyRepo.listHolidaysInRange(ctx, startDate, endDate),
    ]);

    const holidayDates = new Set(holidays.filter((h) => !h.isOptional).map((h) => h.holidayDate));
    const { workingDates, totalHalfDays } = calculateWorkingLeaveHalfDays({
      startDate,
      endDate,
      halfDayPortion: input.halfDayPortion,
      weeklyOffDays: shift.weeklyOffDays,
      holidayDates,
    });

    for (const date of workingDates) {
      const locked = await this.payrollRepo.isDateLockedByFinalizedPayroll(ctx, date);
      if (locked) {
        throw new AppError(
          'PAYROLL_PERIOD_LOCKED',
          `Leave date ${date} falls in a finalized payroll period.`,
        );
      }
    }

    const overlapping = await this.leaveRepo.findOverlappingRequests(
      ctx,
      employee.id,
      startDate,
      endDate,
    );
    if (overlapping.length > 0) {
      throw new AppError(
        'CONFLICT',
        `Overlapping leave request already exists between ${startDate} and ${endDate}.`,
      );
    }

    const leaveYear = Number(startDate.slice(0, 4));
    const now = this.clock.now();
    let savedRequest!: LeaveRequest;

    await this.uow.runInOrgTransaction(ctx, async (tx) => {
      const existingBalance = await this.leaveRepo.findBalance(
        ctx,
        employee.id,
        leaveType.id,
        leaveYear,
      );
      const balance: LeaveBalance = existingBalance ?? {
        id: this.ids.nextId(),
        employeeId: employee.id,
        leaveTypeId: leaveType.id,
        leaveYear,
        allocatedHalfDays: leaveType.annualQuotaHalfDays,
        carriedForwardHalfDays: 0,
        usedHalfDays: 0,
        pendingHalfDays: 0,
        version: 1,
        updatedAt: now,
      };

      const available = computeAvailableHalfDays(balance);
      if (leaveType.isPaid && !leaveType.allowNegative && available < totalHalfDays) {
        throw new AppError(
          'INSUFFICIENT_LEAVE_BALANCE',
          `Insufficient ${leaveType.name} balance: requested ${totalHalfDays / 2} day(s), available ${available / 2} day(s).`,
        );
      }

      const nextBalance: LeaveBalance = {
        ...balance,
        pendingHalfDays: balance.pendingHalfDays + totalHalfDays,
        version: existingBalance ? existingBalance.version + 1 : 1,
        updatedAt: now,
      };
      await this.leaveRepo.saveBalance(ctx, nextBalance, existingBalance?.version, tx);

      savedRequest = {
        id: this.ids.nextId(),
        employeeId: employee.id,
        leaveTypeId: leaveType.id,
        startDate,
        endDate,
        halfDayPortion: input.halfDayPortion,
        totalHalfDays,
        reason: input.reason,
        status: 'PENDING',
        reviewedByUserId: null,
        reviewedAt: null,
        reviewComment: null,
        version: 1,
        createdAt: now,
        updatedAt: now,
      };
      await this.leaveRepo.saveRequest(ctx, savedRequest, undefined, tx);

      await this.audit.record(
        ctx,
        {
          action: 'LEAVE_REQUEST_SUBMITTED',
          entityType: 'LeaveRequest',
          entityId: savedRequest.id,
          afterJson: {
            employeeId: employee.id,
            leaveTypeCode: leaveType.code,
            isPaid: leaveType.isPaid,
            startDate,
            endDate,
            totalHalfDays,
          },
        },
        tx,
      );
    });

    return this.toRequestDto(savedRequest, employee, leaveType);
  }

  async listRequests(
    ctx: OrgContext,
    pagination: PaginationParams,
    filter?: { readonly employeeId?: string; readonly status?: LeaveApprovalStatus },
  ): Promise<PaginatedResult<LeaveRequestDto>> {
    const canReadAll = hasPermission(ctx, 'leave:read_all');
    if (!canReadAll && filter?.employeeId && filter.employeeId !== ctx.employeeId) {
      throw new AppError('FORBIDDEN', 'Employees may only view their own leave requests.');
    }
    const effectiveEmployeeId = canReadAll ? filter?.employeeId : (ctx.employeeId ?? undefined);
    if (!canReadAll && !effectiveEmployeeId) {
      throw new AppError('FORBIDDEN', 'No employee profile linked to this account.');
    }

    const [result, leaveTypes, employeesPage] = await Promise.all([
      this.leaveRepo.listRequests(
        ctx,
        { employeeId: effectiveEmployeeId, status: filter?.status },
        { page: 1, pageSize: 1000 },
      ),
      this.leaveRepo.listLeaveTypes(ctx),
      this.employeeRepo.list(ctx, { includeArchived: true }, { page: 1, pageSize: 1000 }),
    ]);

    const ltMap = new Map(leaveTypes.map((lt) => [lt.id, lt]));
    const empMap = new Map(employeesPage.items.map((e) => [e.id, e]));

    const sorted = [...result.items].sort(
      (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
    );
    const total = sorted.length;
    const offset = (pagination.page - 1) * pagination.pageSize;
    const slice = sorted.slice(offset, offset + pagination.pageSize);

    return buildPaginatedResult(
      slice.map((r) =>
        this.toRequestDto(r, empMap.get(r.employeeId), ltMap.get(r.leaveTypeId)),
      ),
      total,
      pagination.page,
      pagination.pageSize,
    );
  }

  async decideLeave(
    ctx: OrgContext,
    requestId: string,
    input: LeaveDecisionRequest,
  ): Promise<LeaveRequestDto> {
    authorizePermission(ctx, 'leave:approve', 'Only authorised HR/Admin users may approve or reject leave requests.');

    const req = await this.leaveRepo.findRequestById(ctx, requestId);
    if (!req) throw new AppError('NOT_FOUND', 'Leave request not found.');
    if (req.status !== 'PENDING') {
      throw new AppError('CONFLICT', `Leave request is already ${req.status}.`);
    }

    const [employee, leaveType, shift, holidays] = await Promise.all([
      this.employeeRepo.findById(ctx, req.employeeId),
      this.leaveRepo.findLeaveTypeById(ctx, req.leaveTypeId),
      (async () => {
        const e = await this.employeeRepo.findById(ctx, req.employeeId);
        return e ? this.resolveEmployeeShift(ctx, e, req.startDate) : null;
      })(),
      this.companyRepo.listHolidaysInRange(ctx, req.startDate, req.endDate),
    ]);
    if (!employee) throw new AppError('NOT_FOUND', 'Employee not found.');
    if (!leaveType) throw new AppError('NOT_FOUND', 'Leave type not found.');
    if (!shift) throw new AppError('NOT_FOUND', 'Work shift not found.');

    const holidayDates = new Set(holidays.filter((h) => !h.isOptional).map((h) => h.holidayDate));
    const { workingDates } = calculateWorkingLeaveHalfDays({
      startDate: req.startDate,
      endDate: req.endDate,
      halfDayPortion: req.halfDayPortion,
      weeklyOffDays: shift.weeklyOffDays,
      holidayDates,
    });

    for (const date of workingDates) {
      const locked = await this.payrollRepo.isDateLockedByFinalizedPayroll(ctx, date);
      if (locked) {
        throw new AppError(
          'PAYROLL_PERIOD_LOCKED',
          `Leave date ${date} falls in a finalized payroll period.`,
        );
      }
    }

    const now = this.clock.now();
    const leaveYear = Number(req.startDate.slice(0, 4));
    const updatedRequest: LeaveRequest = {
      ...req,
      status: input.decision,
      reviewedByUserId: ctx.actorUserId,
      reviewedAt: now,
      reviewComment: input.reviewComment ?? null,
      version: req.version + 1,
      updatedAt: now,
    };

    await this.uow.runInOrgTransaction(ctx, async (tx) => {
      const existingBalance = await this.leaveRepo.findBalance(
        ctx,
        employee.id,
        leaveType.id,
        leaveYear,
      );
      if (existingBalance) {
        const nextBalance: LeaveBalance = {
          ...existingBalance,
          pendingHalfDays: Math.max(0, existingBalance.pendingHalfDays - req.totalHalfDays),
          usedHalfDays:
            input.decision === 'APPROVED'
              ? existingBalance.usedHalfDays + req.totalHalfDays
              : existingBalance.usedHalfDays,
          version: existingBalance.version + 1,
          updatedAt: now,
        };
        await this.leaveRepo.saveBalance(ctx, nextBalance, existingBalance.version, tx);
      }

      await this.leaveRepo.saveRequest(ctx, updatedRequest, input.expectedVersion, tx);

      if (input.decision === 'APPROVED') {
        for (const date of workingDates) {
          const existingAtt = await this.attendanceRepo.findRecordByEmployeeDate(
            ctx,
            employee.id,
            date,
          );
          const isHalfDay = req.halfDayPortion !== 'NONE';
          const status = isHalfDay ? 'HALF_DAY' : 'ON_LEAVE';
          const rec: AttendanceRecord = {
            id: existingAtt?.id ?? this.ids.nextId(),
            employeeId: employee.id,
            attendanceDate: date,
            shiftId: existingAtt?.shiftId ?? shift.id,
            status,
            firstCheckInUtc: isHalfDay ? (existingAtt?.firstCheckInUtc ?? null) : null,
            lastCheckOutUtc: isHalfDay ? (existingAtt?.lastCheckOutUtc ?? null) : null,
            workedMinutes: isHalfDay
              ? (existingAtt?.workedMinutes ?? Math.floor(shift.fullDayThresholdMinutes / 2))
              : 0,
            breakMinutes: 0,
            lateMinutes: 0,
            overtimeMinutes: 0,
            isRegularized: existingAtt?.isRegularized ?? false,
            regularizationId: existingAtt?.regularizationId ?? null,
            leaveRequestId: req.id,
            source: 'ADMIN_OVERRIDE',
            notes: `Approved ${leaveType.code} (${leaveType.isPaid ? 'Paid' : 'Unpaid'})`,
            version: existingAtt ? existingAtt.version + 1 : 1,
            createdAt: existingAtt?.createdAt ?? now,
            updatedAt: now,
          };
          await this.attendanceRepo.saveRecord(ctx, rec, existingAtt?.version, tx);
        }
      }

      await this.audit.record(
        ctx,
        {
          action: input.decision === 'APPROVED' ? 'LEAVE_REQUEST_APPROVED' : 'LEAVE_REQUEST_REJECTED',
          entityType: 'LeaveRequest',
          entityId: req.id,
          beforeJson: { status: req.status },
          afterJson: {
            employeeId: employee.id,
            leaveTypeCode: leaveType.code,
            isPaid: leaveType.isPaid,
            status: updatedRequest.status,
            workingDaysCount: workingDates.length,
            totalHalfDays: req.totalHalfDays,
            reviewComment: input.reviewComment ?? null,
          },
        },
        tx,
      );

      if (this.notifications) {
        await this.notifications.notifyLeaveDecision(
          ctx,
          {
            employeeId: employee.id,
            leaveTypeName: leaveType.name,
            startDate: req.startDate,
            endDate: req.endDate,
            decision: input.decision,
            reviewComment: input.reviewComment ?? null,
            leaveRequestId: req.id,
          },
          tx,
        );
      }
    });

    return this.toRequestDto(updatedRequest, employee, leaveType);
  }

  async cancelLeave(
    ctx: OrgContext,
    requestId: string,
    input: CancelLeaveRequest,
  ): Promise<LeaveRequestDto> {
    const req = await this.leaveRepo.findRequestById(ctx, requestId);
    if (!req) throw new AppError('NOT_FOUND', 'Leave request not found.');

    const canManageLeaves = hasPermission(ctx, 'leave:approve');
    const isOwner = Boolean(ctx.employeeId && ctx.employeeId === req.employeeId);
    if (!canManageLeaves && !isOwner) {
      throw new AppError('FORBIDDEN', 'You are not permitted to cancel this leave request.');
    }

    if (req.status === 'CANCELLED' || req.status === 'REJECTED') {
      throw new AppError('CONFLICT', `Cannot cancel a leave request that is already ${req.status}.`);
    }

    const todayLocal = toLocalDateInTimezone(this.clock.now(), ctx.orgTimezone);
    if (req.status === 'APPROVED' && !canManageLeaves && req.startDate <= todayLocal) {
      throw new AppError(
        'FORBIDDEN',
        'Employees cannot cancel already-started approved leaves. Contact a Company Admin.',
      );
    }

    const [employee, leaveType, shift, holidays] = await Promise.all([
      this.employeeRepo.findById(ctx, req.employeeId),
      this.leaveRepo.findLeaveTypeById(ctx, req.leaveTypeId),
      (async () => {
        const e = await this.employeeRepo.findById(ctx, req.employeeId);
        return e ? this.resolveEmployeeShift(ctx, e, req.startDate) : null;
      })(),
      this.companyRepo.listHolidaysInRange(ctx, req.startDate, req.endDate),
    ]);
    if (!employee || !leaveType || !shift) {
      throw new AppError('NOT_FOUND', 'Associated leave metadata not found.');
    }

    const holidayDates = new Set(holidays.filter((h) => !h.isOptional).map((h) => h.holidayDate));
    const { workingDates } = calculateWorkingLeaveHalfDays({
      startDate: req.startDate,
      endDate: req.endDate,
      halfDayPortion: req.halfDayPortion,
      weeklyOffDays: shift.weeklyOffDays,
      holidayDates,
    });

    for (const date of workingDates) {
      const locked = await this.payrollRepo.isDateLockedByFinalizedPayroll(ctx, date);
      if (locked) {
        throw new AppError(
          'PAYROLL_PERIOD_LOCKED',
          `Cannot cancel leave on ${date}: payroll period is finalized.`,
        );
      }
    }

    const now = this.clock.now();
    const leaveYear = Number(req.startDate.slice(0, 4));
    const cancelled: LeaveRequest = {
      ...req,
      status: 'CANCELLED',
      reviewComment: input.reason ?? req.reviewComment,
      version: req.version + 1,
      updatedAt: now,
    };

    await this.uow.runInOrgTransaction(ctx, async (tx) => {
      const existingBalance = await this.leaveRepo.findBalance(
        ctx,
        employee.id,
        leaveType.id,
        leaveYear,
      );
      if (existingBalance) {
        const nextBalance: LeaveBalance = {
          ...existingBalance,
          pendingHalfDays:
            req.status === 'PENDING'
              ? Math.max(0, existingBalance.pendingHalfDays - req.totalHalfDays)
              : existingBalance.pendingHalfDays,
          usedHalfDays:
            req.status === 'APPROVED'
              ? Math.max(0, existingBalance.usedHalfDays - req.totalHalfDays)
              : existingBalance.usedHalfDays,
          version: existingBalance.version + 1,
          updatedAt: now,
        };
        await this.leaveRepo.saveBalance(ctx, nextBalance, existingBalance.version, tx);
      }

      if (req.status === 'APPROVED') {
        const settings = await this.companyRepo.getOrganisationSettings();
        const timeZone = settings?.timezone ?? ctx.orgTimezone;
        for (const date of workingDates) {
          const att = await this.attendanceRepo.findRecordByEmployeeDate(ctx, employee.id, date);
          if (att && att.leaveRequestId === req.id) {
            const evaluated = evaluateCompleteAttendanceDay({
              attendanceDate: date,
              firstCheckInUtc: att.firstCheckInUtc,
              lastCheckOutUtc: att.lastCheckOutUtc,
              shift,
              timeZone,
            });
            await this.attendanceRepo.saveRecord(
              ctx,
              {
                ...att,
                status: evaluated.status,
                workedMinutes: evaluated.workedMinutes,
                lateMinutes: evaluated.lateMinutes,
                overtimeMinutes: evaluated.overtimeMinutes,
                leaveRequestId: null,
                notes: 'Reverted after leave cancellation',
                version: att.version + 1,
                updatedAt: now,
              },
              att.version,
              tx,
            );
          }
        }
      }

      await this.leaveRepo.saveRequest(ctx, cancelled, input.expectedVersion, tx);

      await this.audit.record(
        ctx,
        {
          action: 'LEAVE_REQUEST_CANCELLED',
          entityType: 'LeaveRequest',
          entityId: req.id,
          beforeJson: { status: req.status },
          afterJson: {
            status: 'CANCELLED',
            reason: input.reason ?? null,
          },
        },
        tx,
      );
    });

    return this.toRequestDto(cancelled, employee, leaveType);
  }

  private async resolveEmployeeShift(
    ctx: OrgContext,
    employee: Employee,
    refDate: LocalDateString,
  ): Promise<WorkShift> {
    const assignment = await this.attendanceRepo.findActiveShiftAssignment(ctx, employee.id, refDate);
    if (assignment) {
      const s = await this.companyRepo.findWorkShiftById(ctx, assignment.shiftId);
      if (s) return s;
    }
    if (employee.defaultShiftId) {
      const s = await this.companyRepo.findWorkShiftById(ctx, employee.defaultShiftId);
      if (s) return s;
    }
    const def = await this.companyRepo.findDefaultWorkShift(ctx);
    if (def) return def;
    const all = await this.companyRepo.listWorkShifts(ctx);
    if (all[0]) return all[0];
    throw new AppError('VALIDATION_ERROR', 'No active work shift configured.');
  }

  private toLeaveTypeDto(lt: LeaveType): LeaveTypeDto {
    return {
      id: lt.id,
      code: lt.code,
      name: lt.name,
      isPaid: lt.isPaid,
      annualQuotaHalfDays: lt.annualQuotaHalfDays,
      maxCarryForwardHalfDays: lt.maxCarryForwardHalfDays,
      allowHalfDay: lt.allowHalfDay,
      allowNegative: lt.allowNegative,
      isActive: lt.isActive,
    };
  }

  private toRequestDto(
    req: LeaveRequest,
    employee?: Employee,
    leaveType?: LeaveType,
  ): LeaveRequestDto {
    return {
      id: req.id,
      employeeId: req.employeeId,
      employeeName: employee ? `${employee.firstName} ${employee.lastName}`.trim() : undefined,
      employeeCode: employee?.employeeCode,
      leaveTypeId: req.leaveTypeId,
      leaveTypeCode: leaveType?.code,
      leaveTypeName: leaveType?.name,
      isPaid: leaveType?.isPaid,
      startDate: req.startDate,
      endDate: req.endDate,
      halfDayPortion: req.halfDayPortion,
      totalHalfDays: req.totalHalfDays,
      reason: req.reason,
      status: req.status,
      reviewedByUserId: req.reviewedByUserId,
      reviewedAt: req.reviewedAt ? req.reviewedAt.toISOString() : null,
      reviewComment: req.reviewComment,
      version: req.version,
      createdAt: req.createdAt.toISOString(),
    };
  }
}
