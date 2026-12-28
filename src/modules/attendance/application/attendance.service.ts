import type {
  AdminOverrideAttendanceRequest,
  AttendanceRecordDto,
  AttendanceRegularizationDto,
  BulkAttendanceRequest,
  BulkAttendanceResultDto,
  CalendarDayDto,
  CreateRegularizationRequest,
  GenerateQrTokenRequest,
  ManualAttendanceRequest,
  MonthlyAttendanceCalendarDto,
  QrPunchRequest,
  QrTokenDto,
  RecordPunchRequest,
  RegularizationDecisionRequest,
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
import type { CompanyStructureRepository } from '@modules/company/repository/company.repository';
import type { Employee } from '@modules/employee/domain/employee';
import type { EmployeeRepository } from '@modules/employee/repository/employee.repository';
import type { NotificationDispatcherPort } from '@modules/notification/application/ports';
import type { PayrollRepository } from '@modules/payroll/repository/payroll.repository';
import type {
  AttendancePunch,
  AttendanceRecord,
  AttendanceRegularizationRequest,
  AttendanceStatus,
} from '../domain/attendance';
import {
  enumerateMonthDates,
  evaluateDayWisePunch,
  getLocalDateDayOfWeek,
  resolveDayWiseAttendanceDate,
} from '../domain/attendance-evaluator';
import type { AttendanceRepository } from '../repository/attendance.repository';
import type { QrTokenPort } from './ports';

export class AttendanceService {
  constructor(
    private readonly attendanceRepo: AttendanceRepository,
    private readonly employeeRepo: EmployeeRepository,
    private readonly companyRepo: CompanyStructureRepository,
    private readonly payrollRepo: PayrollRepository,
    private readonly qrTokens: QrTokenPort,
    private readonly uow: UnitOfWork,
    private readonly audit: AuditRecorder,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
    private readonly notifications?: NotificationDispatcherPort,
  ) {}

  async listRecords(
    ctx: OrgContext,
    query: {
      readonly employeeId?: string;
      readonly fromDate?: LocalDateString;
      readonly toDate?: LocalDateString;
      readonly status?: AttendanceStatus;
    },
    pagination: PaginationParams,
  ): Promise<PaginatedResult<AttendanceRecordDto>> {
    const canReadAll = hasPermission(ctx, 'attendance:read_all');
    if (!canReadAll && query.employeeId && query.employeeId !== ctx.employeeId) {
      throw new AppError('FORBIDDEN', 'Employees may only view their own attendance records.');
    }
    const effectiveEmployeeId = canReadAll ? query.employeeId : (ctx.employeeId ?? undefined);
    if (!canReadAll && !effectiveEmployeeId) {
      throw new AppError('FORBIDDEN', 'No employee profile is linked to this account.');
    }

    const [result, empMap] = await Promise.all([
      this.attendanceRepo.listRecords(
        ctx,
        {
          employeeId: effectiveEmployeeId,
          fromDate: query.fromDate,
          toDate: query.toDate,
          status: query.status,
        },
        pagination,
      ),
      effectiveEmployeeId
        ? this.employeeRepo
            .findById(ctx, effectiveEmployeeId)
            .then((e) => new Map(e ? [[e.id, e]] : []))
        : this.employeeRepo
            .list(ctx, { includeArchived: true }, { page: 1, pageSize: 1000 })
            .then((res) => new Map(res.items.map((e) => [e.id, e]))),
    ]);

    return buildPaginatedResult(
      result.items.map((r) => this.toRecordDto(r, empMap.get(r.employeeId))),
      result.totalItems,
      result.page,
      result.pageSize,
    );
  }

  /**
   * Day-wise punch recording.
   * Multiple check-in/check-out events update informational timestamps on the single daily AttendanceRecord
   * and NEVER increase attendance days or trigger shift-based late/overtime logic.
   */
  async recordPunch(
    ctx: OrgContext,
    input: RecordPunchRequest,
    idempotencyKey?: string,
  ): Promise<AttendanceRecordDto> {
    authorizePermission(ctx, 'attendance:self', 'You do not have self check-in permission.');
    if (!ctx.employeeId) {
      throw new AppError('FORBIDDEN', 'Authenticated user is not linked to an employee record.');
    }

    const employee = await this.employeeRepo.findById(ctx, ctx.employeeId);
    if (!employee) {
      throw new AppError('NOT_FOUND', 'Linked employee record not found.');
    }
    if (employee.status !== 'ACTIVE' || employee.archivedAt) {
      throw new AppError('FORBIDDEN', 'Only active employees may record self attendance punches.');
    }

    const trimmedKey = idempotencyKey?.trim() || input.idempotencyKey?.trim();
    if (trimmedKey) {
      const existingPunch = await this.attendanceRepo.findPunchByIdempotencyKey(
        ctx,
        employee.id,
        trimmedKey,
      );
      if (existingPunch) {
        const rec = await this.attendanceRepo.findRecordById(ctx, existingPunch.attendanceRecordId);
        if (rec) return this.toRecordDto(rec, employee);
      }
    }

    const now = this.clock.now();
    const { timeZone } = await this.resolveOrganisationSchedule(ctx, employee);
    const attendanceDate = resolveDayWiseAttendanceDate(now, timeZone);

    const locked = await this.payrollRepo.isDateLockedByFinalizedPayroll(
      ctx,
      attendanceDate,
      employee.id,
    );
    if (locked) {
      throw new AppError(
        'PAYROLL_PERIOD_LOCKED',
        `Attendance date ${attendanceDate} is locked by a finalized payroll run.`,
      );
    }

    let savedRecord!: AttendanceRecord;
    await this.uow.runInOrgTransaction(ctx, async (tx) => {
      const existing = await this.attendanceRepo.findRecordByEmployeeDate(
        ctx,
        employee.id,
        attendanceDate,
      );

      if (existing?.status === 'LEAVE' && existing.leaveRequestId) {
        throw new AppError(
          'BUSINESS_RULE_VIOLATION',
          `Cannot record self punch on ${attendanceDate}: approved leave is active.`,
        );
      }

      const evaluated = evaluateDayWisePunch({
        punchType: input.punchType,
        occurredAtUtc: now,
        existingFirstCheckInUtc: existing?.firstCheckInUtc ?? null,
        existingLastCheckOutUtc: existing?.lastCheckOutUtc ?? null,
        existingStatus: existing?.status ?? null,
      });

      const recordId = existing?.id ?? this.ids.nextId();
      savedRecord = {
        id: recordId,
        employeeId: employee.id,
        attendanceDate,
        status: evaluated.status,
        firstCheckInUtc: evaluated.firstCheckInUtc,
        lastCheckOutUtc: evaluated.lastCheckOutUtc,
        isRegularized: existing?.isRegularized ?? false,
        regularizationId: existing?.regularizationId ?? null,
        leaveRequestId: existing?.leaveRequestId ?? null,
        source: input.source,
        notes: input.clientMetadata?.note ?? existing?.notes ?? null,
        version: existing ? existing.version + 1 : 1,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      };

      await this.attendanceRepo.saveRecord(ctx, savedRecord, existing?.version, tx);

      const punch: AttendancePunch = {
        id: this.ids.nextId(),
        employeeId: employee.id,
        attendanceRecordId: recordId,
        punchType: input.punchType,
        occurredAtUtc: now,
        source: input.source,
        ipAddress: null,
        metadataJson: input.clientMetadata ? { ...input.clientMetadata } : null,
        idempotencyKey: trimmedKey ?? null,
        createdAt: now,
      };
      await this.attendanceRepo.appendPunch(ctx, punch, tx);

      await this.audit.record(
        ctx,
        {
          action: 'ATTENDANCE_PUNCH_RECORDED',
          entityType: 'AttendanceRecord',
          entityId: recordId,
          afterJson: {
            employeeId: employee.id,
            attendanceDate,
            punchType: input.punchType,
            source: input.source,
            status: savedRecord.status,
            timezone: timeZone,
          },
        },
        tx,
      );
    });

    return this.toRecordDto(savedRecord, employee);
  }

  async generateQrToken(ctx: OrgContext, input: GenerateQrTokenRequest): Promise<QrTokenDto> {
    authorizePermission(ctx, 'attendance:manage', 'Only authorised HR/Admin users may generate attendance QR codes.');

    if (input.branchId) {
      const branch = await this.companyRepo.findBranchById(ctx, input.branchId);
      if (!branch) {
        throw new AppError('NOT_FOUND', 'Branch not found.');
      }
    }

    const signed = await this.qrTokens.signToken({
      branchId: input.branchId ?? null,
      punchType: input.punchType ?? null,
      ttlSeconds: input.ttlSeconds,
    });

    await this.audit.record(ctx, {
      module: 'ATTENDANCE',
      action: 'ATTENDANCE_QR_GENERATED',
      entityType: 'OrganisationSettings',
      entityId: input.branchId ?? null,
      afterJson: {
        branchId: input.branchId ?? null,
        punchType: input.punchType ?? 'AUTO',
        expiresAtUtc: signed.expiresAtUtc,
        ttlSeconds: signed.ttlSeconds,
      },
    });

    return {
      token: signed.token,
      branchId: input.branchId ?? null,
      punchType: input.punchType ?? null,
      issuedAtUtc: signed.issuedAtUtc,
      expiresAtUtc: signed.expiresAtUtc,
      ttlSeconds: signed.ttlSeconds,
    };
  }

  async recordQrPunch(ctx: OrgContext, input: QrPunchRequest): Promise<AttendanceRecordDto> {
    authorizePermission(ctx, 'attendance:self', 'You do not have QR punch permission.');
    if (!ctx.employeeId) {
      throw new AppError('FORBIDDEN', 'Authenticated user is not linked to an employee record.');
    }

    const payload = await this.qrTokens.verifyToken(input.token);

    if (payload.punchType && input.punchType && payload.punchType !== input.punchType) {
      throw new AppError(
        'VALIDATION_ERROR',
        `This QR code is restricted to ${payload.punchType} punches only.`,
      );
    }

    let resolvedPunchType = payload.punchType ?? input.punchType;
    if (!resolvedPunchType) {
      const employee = await this.employeeRepo.findById(ctx, ctx.employeeId);
      if (!employee) {
        throw new AppError('NOT_FOUND', 'Linked employee record not found.');
      }
      const now = this.clock.now();
      const { timeZone } = await this.resolveOrganisationSchedule(ctx, employee);
      const localDate = resolveDayWiseAttendanceDate(now, timeZone);
      const existing = await this.attendanceRepo.findRecordByEmployeeDate(ctx, employee.id, localDate);
      resolvedPunchType = existing?.firstCheckInUtc && !existing.lastCheckOutUtc ? 'CHECK_OUT' : 'CHECK_IN';
    }

    return this.recordPunch(
      ctx,
      {
        punchType: resolvedPunchType,
        source: 'QR',
        idempotencyKey: input.idempotencyKey,
        clientMetadata: {
          note: `QR token #${payload.tokenId.slice(0, 8)}${payload.branchId ? ' (branch kiosk)' : ''}`,
        },
      },
      input.idempotencyKey,
    );
  }

  async recordManualAttendance(
    ctx: OrgContext,
    input: ManualAttendanceRequest,
  ): Promise<AttendanceRecordDto> {
    authorizePermission(
      ctx,
      'attendance:manage',
      'Only Owner or Admin (or explicitly granted staff) may manually edit attendance.',
    );

    const attendanceDate = asLocalDate(input.attendanceDate);
    const locked = await this.payrollRepo.isDateLockedByFinalizedPayroll(
      ctx,
      attendanceDate,
      input.employeeId,
    );
    if (locked) {
      throw new AppError(
        'PAYROLL_PERIOD_LOCKED',
        `Attendance date ${attendanceDate} is locked by a finalized payroll run.`,
      );
    }

    const employee = await this.employeeRepo.findById(ctx, input.employeeId);
    if (!employee) {
      throw new AppError('NOT_FOUND', 'Employee not found in Bhawani Auto Parts.');
    }

    const now = this.clock.now();
    const firstCheckInUtc =
      input.firstCheckInUtc !== undefined
        ? input.firstCheckInUtc
          ? new Date(input.firstCheckInUtc)
          : null
        : undefined;
    const lastCheckOutUtc =
      input.lastCheckOutUtc !== undefined
        ? input.lastCheckOutUtc
          ? new Date(input.lastCheckOutUtc)
          : null
        : undefined;

    if (firstCheckInUtc && lastCheckOutUtc && lastCheckOutUtc < firstCheckInUtc) {
      throw new AppError('VALIDATION_ERROR', 'Check-out time cannot precede check-in time.');
    }

    let savedRecord!: AttendanceRecord;
    await this.uow.runInOrgTransaction(ctx, async (tx) => {
      const existing = await this.attendanceRepo.findRecordByEmployeeDate(
        ctx,
        employee.id,
        attendanceDate,
      );

      savedRecord = {
        id: existing?.id ?? this.ids.nextId(),
        employeeId: employee.id,
        attendanceDate,
        status: input.status,
        firstCheckInUtc:
          firstCheckInUtc !== undefined ? firstCheckInUtc : (existing?.firstCheckInUtc ?? null),
        lastCheckOutUtc:
          lastCheckOutUtc !== undefined ? lastCheckOutUtc : (existing?.lastCheckOutUtc ?? null),
        isRegularized: existing?.isRegularized ?? false,
        regularizationId: existing?.regularizationId ?? null,
        leaveRequestId: existing?.leaveRequestId ?? null,
        source: 'ADMIN_OVERRIDE',
        notes: input.notes ?? existing?.notes ?? 'Manual day-wise entry',
        version: existing ? existing.version + 1 : 1,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      };

      await this.attendanceRepo.saveRecord(ctx, savedRecord, existing?.version, tx);
      await this.audit.record(
        ctx,
        {
          action: existing ? 'ATTENDANCE_MANUAL_UPDATED' : 'ATTENDANCE_MANUAL_CREATED',
          entityType: 'AttendanceRecord',
          entityId: savedRecord.id,
          beforeJson: existing ? { status: existing.status } : null,
          afterJson: {
            employeeId: employee.id,
            attendanceDate,
            status: savedRecord.status,
            source: 'ADMIN_OVERRIDE',
            notes: savedRecord.notes,
          },
        },
        tx,
      );
    });

    return this.toRecordDto(savedRecord, employee);
  }

  async bulkMarkAttendance(
    ctx: OrgContext,
    input: BulkAttendanceRequest,
  ): Promise<BulkAttendanceResultDto> {
    authorizePermission(
      ctx,
      'attendance:manage',
      'You do not have permission to bulk mark attendance.',
    );

    const attendanceDate = asLocalDate(input.attendanceDate);
    for (const entry of input.entries) {
      const locked = await this.payrollRepo.isDateLockedByFinalizedPayroll(
        ctx,
        attendanceDate,
        entry.employeeId,
      );
      if (locked) {
        throw new AppError(
          'PAYROLL_PERIOD_LOCKED',
          `Attendance date ${attendanceDate} is locked by a finalized payroll run.`,
        );
      }
    }

    const seenIds = new Set<string>();
    for (const entry of input.entries) {
      if (seenIds.has(entry.employeeId)) {
        throw new AppError(
          'VALIDATION_ERROR',
          `Duplicate employeeId "${entry.employeeId}" in bulk attendance payload.`,
        );
      }
      seenIds.add(entry.employeeId);
    }

    const [employees, existingDateRecordsPage] = await Promise.all([
      Promise.all(input.entries.map((e) => this.employeeRepo.findById(ctx, e.employeeId))),
      this.attendanceRepo.listRecords(
        ctx,
        { fromDate: attendanceDate, toDate: attendanceDate },
        { page: 1, pageSize: 1000 },
      ),
    ]);
    const employeeById = new Map<string, Employee>();
    employees.forEach((emp, idx) => {
      if (!emp) {
        throw new AppError('NOT_FOUND', `Employee ${input.entries[idx]!.employeeId} not found.`);
      }
      employeeById.set(emp.id, emp);
    });
    const existingByEmp = new Map(existingDateRecordsPage.items.map((r) => [r.employeeId, r]));

    const now = this.clock.now();
    let createdCount = 0;
    let updatedCount = 0;
    let skippedCount = 0;
    const resultRecords: AttendanceRecordDto[] = [];

    await this.uow.runInOrgTransaction(ctx, async (tx) => {
      for (const entry of input.entries) {
        const emp = employeeById.get(entry.employeeId)!;
        const existing = existingByEmp.get(emp.id) ?? null;

        if (existing && !input.overwriteExisting) {
          skippedCount++;
          resultRecords.push(this.toRecordDto(existing, emp));
          continue;
        }

        const status = entry.status ?? input.status;
        const record: AttendanceRecord = {
          id: existing?.id ?? this.ids.nextId(),
          employeeId: emp.id,
          attendanceDate,
          status,
          firstCheckInUtc: existing?.firstCheckInUtc ?? null,
          lastCheckOutUtc: existing?.lastCheckOutUtc ?? null,
          isRegularized: existing?.isRegularized ?? false,
          regularizationId: existing?.regularizationId ?? null,
          leaveRequestId: existing?.leaveRequestId ?? null,
          source: 'BULK_MARK',
          notes: entry.notes ?? input.notes ?? existing?.notes ?? 'Bulk day-wise marking',
          version: existing ? existing.version + 1 : 1,
          createdAt: existing?.createdAt ?? now,
          updatedAt: now,
        };

        await this.attendanceRepo.saveRecord(ctx, record, existing?.version, tx);
        if (existing) updatedCount++;
        else createdCount++;
        resultRecords.push(this.toRecordDto(record, emp));
      }

      await this.audit.record(
        ctx,
        {
          action: 'ATTENDANCE_BULK_MARKED',
          entityType: 'AttendanceRecord',
          entityId: null,
          afterJson: {
            attendanceDate,
            defaultStatus: input.status,
            overwriteExisting: input.overwriteExisting,
            createdCount,
            updatedCount,
            skippedCount,
          },
        },
        tx,
      );
    });

    return {
      attendanceDate,
      createdCount,
      updatedCount,
      skippedCount,
      records: resultRecords,
    };
  }

  async adminOverrideAttendance(
    ctx: OrgContext,
    recordId: string,
    input: AdminOverrideAttendanceRequest,
  ): Promise<AttendanceRecordDto> {
    authorizePermission(ctx, 'attendance:manage', 'You do not have permission to override attendance records.');

    const existing = await this.attendanceRepo.findRecordById(ctx, recordId);
    if (!existing) {
      throw new AppError('NOT_FOUND', 'Attendance record not found.');
    }

    const locked = await this.payrollRepo.isDateLockedByFinalizedPayroll(
      ctx,
      existing.attendanceDate,
      existing.employeeId,
    );
    if (locked) {
      throw new AppError(
        'PAYROLL_PERIOD_LOCKED',
        `Attendance date ${existing.attendanceDate} is locked by a finalized payroll run.`,
      );
    }

    const emp = await this.employeeRepo.findById(ctx, existing.employeeId);
    if (!emp) {
      throw new AppError('NOT_FOUND', 'Employee not found.');
    }
    const now = this.clock.now();

    const firstIn =
      input.firstCheckInUtc !== undefined
        ? input.firstCheckInUtc
          ? new Date(input.firstCheckInUtc)
          : null
        : existing.firstCheckInUtc;
    const lastOut =
      input.lastCheckOutUtc !== undefined
        ? input.lastCheckOutUtc
          ? new Date(input.lastCheckOutUtc)
          : null
        : existing.lastCheckOutUtc;

    if (firstIn && lastOut && lastOut < firstIn) {
      throw new AppError('VALIDATION_ERROR', 'Check-out time cannot precede check-in time.');
    }

    const updated: AttendanceRecord = {
      ...existing,
      status: input.status,
      firstCheckInUtc: firstIn,
      lastCheckOutUtc: lastOut,
      source: 'ADMIN_OVERRIDE',
      notes: input.notes,
      version: existing.version + 1,
      updatedAt: now,
    };

    await this.uow.runInOrgTransaction(ctx, async (tx) => {
      await this.attendanceRepo.saveRecord(ctx, updated, input.expectedVersion, tx);
      await this.audit.record(
        ctx,
        {
          action: 'ATTENDANCE_ADMIN_OVERRIDE',
          entityType: 'AttendanceRecord',
          entityId: updated.id,
          beforeJson: { status: existing.status },
          afterJson: {
            status: updated.status,
            notes: input.notes,
          },
        },
        tx,
      );
    });

    return this.toRecordDto(updated, emp);
  }

  async submitRegularization(
    ctx: OrgContext,
    input: CreateRegularizationRequest,
  ): Promise<AttendanceRegularizationDto> {
    authorizePermission(ctx, 'attendance:self', 'You do not have permission to submit attendance corrections.');
    if (!ctx.employeeId) {
      throw new AppError('FORBIDDEN', 'Authenticated user is not linked to an employee profile.');
    }
    const employee = await this.employeeRepo.findById(ctx, ctx.employeeId);
    if (!employee) {
      throw new AppError('NOT_FOUND', 'Linked employee profile not found.');
    }

    if (!input.requestedCheckInUtc && !input.requestedCheckOutUtc) {
      throw new AppError(
        'VALIDATION_ERROR',
        'Provide at least one requested check-in or check-out timestamp.',
      );
    }

    const reqIn = input.requestedCheckInUtc ? new Date(input.requestedCheckInUtc) : null;
    const reqOut = input.requestedCheckOutUtc ? new Date(input.requestedCheckOutUtc) : null;
    if (reqIn && reqOut && reqOut <= reqIn) {
      throw new AppError(
        'VALIDATION_ERROR',
        'Requested check-out time must be later than requested check-in time.',
      );
    }

    const attendanceDate = asLocalDate(input.attendanceDate);
    const locked = await this.payrollRepo.isDateLockedByFinalizedPayroll(
      ctx,
      attendanceDate,
      employee.id,
    );
    if (locked) {
      throw new AppError(
        'PAYROLL_PERIOD_LOCKED',
        `Attendance date ${attendanceDate} is locked by a finalized payroll run.`,
      );
    }

    const existingPending = await this.attendanceRepo.listRegularizations(
      ctx,
      {
        employeeId: employee.id,
        status: 'PENDING',
      },
      { page: 1, pageSize: 500 },
    );
    if (existingPending.items.some((r) => r.attendanceDate === attendanceDate)) {
      throw new AppError(
        'CONFLICT',
        `A pending regularization request already exists for ${attendanceDate}.`,
      );
    }

    const existingRecord = await this.attendanceRepo.findRecordByEmployeeDate(
      ctx,
      employee.id,
      attendanceDate,
    );
    const now = this.clock.now();
    const request: AttendanceRegularizationRequest = {
      id: this.ids.nextId(),
      employeeId: employee.id,
      attendanceRecordId: existingRecord?.id ?? null,
      attendanceDate,
      requestedCheckInUtc: reqIn,
      requestedCheckOutUtc: reqOut,
      reason: input.reason,
      status: 'PENDING',
      reviewedByUserId: null,
      reviewedAt: null,
      reviewComment: null,
      version: 1,
      createdAt: now,
      updatedAt: now,
    };

    await this.uow.runInOrgTransaction(ctx, async (tx) => {
      await this.attendanceRepo.saveRegularization(ctx, request, undefined, tx);
      await this.audit.record(
        ctx,
        {
          action: 'ATTENDANCE_REGULARIZATION_SUBMITTED',
          entityType: 'AttendanceRegularizationRequest',
          entityId: request.id,
          afterJson: {
            employeeId: employee.id,
            attendanceDate: request.attendanceDate,
            reason: request.reason,
          },
        },
        tx,
      );
    });

    return this.toRegularizationDto(request, employee);
  }

  async listRegularizations(
    ctx: OrgContext,
    query: { readonly employeeId?: string; readonly status?: AttendanceRegularizationRequest['status'] },
  ): Promise<AttendanceRegularizationDto[]> {
    const canReadAll = hasPermission(ctx, 'attendance:read_all');
    if (!canReadAll && query.employeeId && query.employeeId !== ctx.employeeId) {
      throw new AppError('FORBIDDEN', 'Employees may only view their own correction requests.');
    }
    const effectiveEmployeeId = canReadAll ? query.employeeId : (ctx.employeeId ?? undefined);
    if (!canReadAll && !effectiveEmployeeId) {
      throw new AppError('FORBIDDEN', 'No employee profile is linked to this account.');
    }

    const [requestsPage, empMap] = await Promise.all([
      this.attendanceRepo.listRegularizations(
        ctx,
        {
          employeeId: effectiveEmployeeId,
          status: query.status,
        },
        { page: 1, pageSize: 500 },
      ),
      effectiveEmployeeId
        ? this.employeeRepo
            .findById(ctx, effectiveEmployeeId)
            .then((e) => new Map(e ? [[e.id, e]] : []))
        : this.employeeRepo
            .list(ctx, { includeArchived: true }, { page: 1, pageSize: 1000 })
            .then((res) => new Map(res.items.map((e) => [e.id, e]))),
    ]);

    return [...requestsPage.items]
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((r) => this.toRegularizationDto(r, empMap.get(r.employeeId)));
  }

  async decideRegularization(
    ctx: OrgContext,
    requestId: string,
    input: RegularizationDecisionRequest,
  ): Promise<AttendanceRegularizationDto> {
    authorizePermission(ctx, 'attendance:manage', 'Only authorised HR/Admin users may review regularization requests.');

    const req = await this.attendanceRepo.findRegularizationById(ctx, requestId);
    if (!req) {
      throw new AppError('NOT_FOUND', 'Attendance regularization request not found.');
    }
    if (req.status !== 'PENDING') {
      throw new AppError('CONFLICT', `Regularization request is already ${req.status}.`);
    }

    const locked = await this.payrollRepo.isDateLockedByFinalizedPayroll(
      ctx,
      req.attendanceDate,
      req.employeeId,
    );
    if (locked) {
      throw new AppError(
        'PAYROLL_PERIOD_LOCKED',
        `Attendance date ${req.attendanceDate} is locked by a finalized payroll run.`,
      );
    }

    const employee = await this.employeeRepo.findById(ctx, req.employeeId);
    if (!employee) {
      throw new AppError('NOT_FOUND', 'Employee not found.');
    }

    const now = this.clock.now();
    const updatedReq: AttendanceRegularizationRequest = {
      ...req,
      status: input.decision,
      reviewedByUserId: ctx.actorUserId,
      reviewedAt: now,
      reviewComment: input.reviewComment ?? null,
      version: req.version + 1,
      updatedAt: now,
    };

    await this.uow.runInOrgTransaction(ctx, async (tx) => {
      if (input.decision === 'APPROVED') {
        const existingRecord = await this.attendanceRepo.findRecordByEmployeeDate(
          ctx,
          req.employeeId,
          req.attendanceDate,
        );
        const firstIn = req.requestedCheckInUtc ?? existingRecord?.firstCheckInUtc ?? null;
        const lastOut = req.requestedCheckOutUtc ?? existingRecord?.lastCheckOutUtc ?? null;

        const recordId = existingRecord?.id ?? this.ids.nextId();
        const savedRecord: AttendanceRecord = {
          id: recordId,
          employeeId: employee.id,
          attendanceDate: req.attendanceDate,
          status: 'PRESENT',
          firstCheckInUtc: firstIn,
          lastCheckOutUtc: lastOut,
          isRegularized: true,
          regularizationId: req.id,
          leaveRequestId: existingRecord?.leaveRequestId ?? null,
          source: 'REGULARIZATION',
          notes: input.reviewComment ?? `Regularized: ${req.reason}`,
          version: existingRecord ? existingRecord.version + 1 : 1,
          createdAt: existingRecord?.createdAt ?? now,
          updatedAt: now,
        };
        await this.attendanceRepo.saveRecord(ctx, savedRecord, existingRecord?.version, tx);

        await this.attendanceRepo.saveRegularization(
          ctx,
          { ...updatedReq, attendanceRecordId: recordId },
          input.expectedVersion,
          tx,
        );

        await this.audit.record(
          ctx,
          {
            action: 'ATTENDANCE_REGULARIZATION_APPROVED',
            entityType: 'AttendanceRegularizationRequest',
            entityId: req.id,
            beforeJson: existingRecord ? { status: existingRecord.status } : null,
            afterJson: {
              attendanceRecordId: recordId,
              attendanceDate: req.attendanceDate,
              status: savedRecord.status,
              source: 'REGULARIZATION',
            },
          },
          tx,
        );
      } else {
        await this.attendanceRepo.saveRegularization(ctx, updatedReq, input.expectedVersion, tx);
        await this.audit.record(
          ctx,
          {
            action: 'ATTENDANCE_REGULARIZATION_REJECTED',
            entityType: 'AttendanceRegularizationRequest',
            entityId: req.id,
            afterJson: {
              attendanceDate: req.attendanceDate,
              reviewComment: input.reviewComment ?? null,
            },
          },
          tx,
        );
      }

      if (this.notifications) {
        await this.notifications.notifyRegularizationDecision(
          ctx,
          {
            employeeId: employee.id,
            attendanceDate: req.attendanceDate,
            decision: input.decision,
            reviewComment: input.reviewComment ?? null,
            regularizationId: req.id,
          },
          tx,
        );
      }
    });

    const refreshed = await this.attendanceRepo.findRegularizationById(ctx, req.id);
    return this.toRegularizationDto(refreshed ?? updatedReq, employee);
  }

  async getMonthlyCalendar(
    ctx: OrgContext,
    query: { readonly employeeId?: string; readonly year: number; readonly month: number },
  ): Promise<MonthlyAttendanceCalendarDto> {
    const canReadAll = hasPermission(ctx, 'attendance:read_all');
    if (!canReadAll && query.employeeId && query.employeeId !== ctx.employeeId) {
      throw new AppError('FORBIDDEN', 'Employees may only view their own attendance calendar.');
    }
    let targetEmployeeId = canReadAll ? query.employeeId : (ctx.employeeId ?? undefined);

    if (canReadAll && !targetEmployeeId) {
      targetEmployeeId = ctx.employeeId ?? (await this.employeeRepo.listAllActive(ctx))[0]?.id;
    }

    if (!targetEmployeeId) {
      throw new AppError('NOT_FOUND', 'No target employee available for calendar view.');
    }

    const employee = await this.employeeRepo.findById(ctx, targetEmployeeId);
    if (!employee) {
      throw new AppError('NOT_FOUND', 'Employee not found.');
    }

    const monthDates = enumerateMonthDates(query.year, query.month);
    const fromDate = monthDates[0]!;
    const toDate = monthDates[monthDates.length - 1]!;

    const [{ weeklyOffDays, timeZone }, holidays, recordsPage] = await Promise.all([
      this.resolveOrganisationSchedule(ctx, employee),
      this.companyRepo.listHolidaysInRange(ctx, fromDate, toDate),
      this.attendanceRepo.listRecords(
        ctx,
        { employeeId: employee.id, fromDate, toDate },
        { page: 1, pageSize: 60 },
      ),
    ]);

    const holidayByDate = new Map(holidays.map((h) => [h.holidayDate, h]));
    const recordByDate = new Map(recordsPage.items.map((r) => [r.attendanceDate, r]));

    const summary = {
      present: 0,
      halfDay: 0,
      absent: 0,
      leave: 0,
      holiday: 0,
      weeklyOff: 0,
      payableDays: 0,
    };

    const days: CalendarDayDto[] = monthDates.map((dateStr, index) => {
      const dow = getLocalDateDayOfWeek(dateStr);
      const isWeeklyOff = weeklyOffDays.includes(dow);
      const holiday = holidayByDate.get(dateStr) ?? null;
      const isHoliday = Boolean(holiday && !holiday.isOptional);
      const rec = recordByDate.get(dateStr);

      let status: CalendarDayDto['status'] = 'UNMARKED';
      if (rec) {
        status = rec.status;
      } else if (isHoliday) {
        status = 'HOLIDAY';
      }

      switch (status) {
        case 'PRESENT':
          summary.present++;
          summary.payableDays += 1;
          break;
        case 'HALF_DAY':
          summary.halfDay++;
          summary.payableDays += 0.5;
          break;
        case 'ABSENT':
          summary.absent++;
          break;
        case 'LEAVE':
          summary.leave++;
          break;
        case 'HOLIDAY':
          summary.holiday++;
          break;
        case 'UNMARKED':
          if (isWeeklyOff) summary.weeklyOff++;
          break;
      }

      return {
        date: dateStr,
        dayOfMonth: index + 1,
        dayOfWeek: dow,
        isWeeklyOff,
        isHoliday,
        holidayName: holiday?.name ?? null,
        status,
        firstCheckInUtc: rec?.firstCheckInUtc ? rec.firstCheckInUtc.toISOString() : null,
        lastCheckOutUtc: rec?.lastCheckOutUtc ? rec.lastCheckOutUtc.toISOString() : null,
        isRegularized: rec?.isRegularized ?? false,
        source: rec?.source ?? null,
        recordId: rec?.id ?? null,
      };
    });

    return {
      year: query.year,
      month: query.month,
      timezone: timeZone,
      employeeId: employee.id,
      employeeName: `${employee.firstName} ${employee.lastName}`.trim(),
      summary,
      days,
    };
  }

  private async resolveOrganisationSchedule(
    ctx: OrgContext,
    employee: Employee,
  ): Promise<{ timeZone: string; weeklyOffDays: readonly number[] }> {
    const [settings, branch] = await Promise.all([
      this.companyRepo.getOrganisationSettings(),
      employee.branchId ? this.companyRepo.findBranchById(ctx, employee.branchId) : Promise.resolve(null),
    ]);
    const timeZone = branch?.timezone || settings?.timezone || ctx.orgTimezone || 'Asia/Kolkata';
    const weeklyOffDays = settings?.weeklyOffDays ?? [0];
    return { timeZone, weeklyOffDays };
  }

  private toRecordDto(record: AttendanceRecord, employee?: Employee): AttendanceRecordDto {
    return {
      id: record.id,
      employeeId: record.employeeId,
      employeeName: employee ? `${employee.firstName} ${employee.lastName}`.trim() : undefined,
      employeeCode: employee?.employeeCode,
      attendanceDate: record.attendanceDate,
      status: record.status,
      firstCheckInUtc: record.firstCheckInUtc ? record.firstCheckInUtc.toISOString() : null,
      lastCheckOutUtc: record.lastCheckOutUtc ? record.lastCheckOutUtc.toISOString() : null,
      isRegularized: record.isRegularized,
      source: record.source ?? 'WEB',
      notes: record.notes,
      version: record.version,
    };
  }

  private toRegularizationDto(
    req: AttendanceRegularizationRequest,
    employee?: Employee,
  ): AttendanceRegularizationDto {
    return {
      id: req.id,
      employeeId: req.employeeId,
      employeeName: employee ? `${employee.firstName} ${employee.lastName}`.trim() : undefined,
      employeeCode: employee?.employeeCode,
      attendanceDate: req.attendanceDate,
      requestedCheckInUtc: req.requestedCheckInUtc ? req.requestedCheckInUtc.toISOString() : null,
      requestedCheckOutUtc: req.requestedCheckOutUtc ? req.requestedCheckOutUtc.toISOString() : null,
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
