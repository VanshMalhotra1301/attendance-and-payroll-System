import type {
  AttendancePunch as PrismaAttendancePunch,
  AttendanceRecord as PrismaAttendanceRecord,
  AttendanceRegularizationRequest as PrismaAttendanceRegularizationRequest,
  LeaveBalance as PrismaLeaveBalance,
  LeaveRequest as PrismaLeaveRequest,
  LeaveType as PrismaLeaveType,
  Prisma,
  ShiftAssignment as PrismaShiftAssignment,
} from '@prisma/client';
import { AppError, type LocalDateString, type OrgContext } from '@shared/kernel';
import {
  buildPaginatedResult,
  type PaginatedResult,
  type PaginationParams,
  type TransactionScope,
} from '@shared/persistence';
import type {
  ApprovalStatus,
  AttendancePunch,
  AttendanceRecord,
  AttendanceRegularizationRequest,
  ShiftAssignment,
} from '@modules/attendance/domain/attendance';
import type {
  AttendanceFilter,
  AttendanceRepository,
} from '@modules/attendance/repository/attendance.repository';
import type {
  LeaveApprovalStatus,
  LeaveBalance,
  LeaveRequest,
  LeaveType,
} from '@modules/leave/domain/leave';
import type { LeaveRepository } from '@modules/leave/repository/leave.repository';
import {
  fromUtcDate,
  fromUtcDateOrNull,
  mapPrismaConflictError,
  toNullableJsonSafe,
  toUtcDate,
  toUtcDateOrNull,
} from './prisma-helpers';
import type { PrismaUnitOfWork } from './prisma-unit-of-work';

function mapShiftAssignment(row: PrismaShiftAssignment): ShiftAssignment {
  return {
    id: row.id,
    employeeId: row.employeeId,
    shiftId: row.shiftId,
    effectiveFrom: fromUtcDate(row.effectiveFrom),
    effectiveTo: fromUtcDateOrNull(row.effectiveTo),
    createdAt: row.createdAt,
  };
}

function mapAttendanceRecord(row: PrismaAttendanceRecord): AttendanceRecord {
  return {
    id: row.id,
    employeeId: row.employeeId,
    attendanceDate: fromUtcDate(row.attendanceDate),
    shiftId: row.shiftId,
    status: row.status,
    firstCheckInUtc: row.firstCheckInUtc,
    lastCheckOutUtc: row.lastCheckOutUtc,
    workedMinutes: row.workedMinutes,
    breakMinutes: row.breakMinutes,
    lateMinutes: row.lateMinutes,
    overtimeMinutes: row.overtimeMinutes,
    isRegularized: row.isRegularized,
    regularizationId: row.regularizationId,
    leaveRequestId: row.leaveRequestId,
    source: row.source,
    notes: row.notes,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapAttendancePunch(row: PrismaAttendancePunch): AttendancePunch {
  return {
    id: row.id,
    employeeId: row.employeeId,
    attendanceRecordId: row.attendanceRecordId,
    punchType: row.punchType,
    occurredAtUtc: row.occurredAtUtc,
    source: row.source,
    ipAddress: row.ipAddress,
    metadataJson: (row.metadataJson as Record<string, unknown> | null) ?? null,
    idempotencyKey: row.idempotencyKey,
    createdAt: row.createdAt,
  };
}

function mapRegularization(
  row: PrismaAttendanceRegularizationRequest,
): AttendanceRegularizationRequest {
  return {
    id: row.id,
    employeeId: row.employeeId,
    attendanceRecordId: row.attendanceRecordId,
    attendanceDate: fromUtcDate(row.attendanceDate),
    requestedCheckInUtc: row.requestedCheckInUtc,
    requestedCheckOutUtc: row.requestedCheckOutUtc,
    reason: row.reason,
    status: row.status,
    reviewedByUserId: row.reviewedByUserId,
    reviewedAt: row.reviewedAt,
    reviewComment: row.reviewComment,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapLeaveType(row: PrismaLeaveType): LeaveType {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    isPaid: row.isPaid,
    annualQuotaHalfDays: row.annualQuotaHalfDays,
    maxCarryForwardHalfDays: row.maxCarryForwardHalfDays,
    allowHalfDay: row.allowHalfDay,
    allowNegative: row.allowNegative,
    isActive: row.isActive,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapLeaveBalance(row: PrismaLeaveBalance): LeaveBalance {
  return {
    id: row.id,
    employeeId: row.employeeId,
    leaveTypeId: row.leaveTypeId,
    leaveYear: row.leaveYear,
    allocatedHalfDays: row.allocatedHalfDays,
    carriedForwardHalfDays: row.carriedForwardHalfDays,
    usedHalfDays: row.usedHalfDays,
    pendingHalfDays: row.pendingHalfDays,
    version: row.version,
    updatedAt: row.updatedAt,
  };
}

function mapLeaveRequest(row: PrismaLeaveRequest): LeaveRequest {
  return {
    id: row.id,
    employeeId: row.employeeId,
    leaveTypeId: row.leaveTypeId,
    startDate: fromUtcDate(row.startDate),
    endDate: fromUtcDate(row.endDate),
    halfDayPortion: row.halfDayPortion,
    totalHalfDays: row.totalHalfDays,
    reason: row.reason,
    status: row.status,
    reviewedByUserId: row.reviewedByUserId,
    reviewedAt: row.reviewedAt,
    reviewComment: row.reviewComment,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export class PrismaAttendanceRepository implements AttendanceRepository {
  constructor(private readonly uow: PrismaUnitOfWork) {}

  async findActiveShiftAssignment(
    _ctx: OrgContext,
    employeeId: string,
    date: LocalDateString,
  ): Promise<ShiftAssignment | null> {
    const db = this.uow.resolveExecutor();
    const target = toUtcDate(date);
    const row = await db.shiftAssignment.findFirst({
      where: {
        employeeId,
        effectiveFrom: { lte: target },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: target } }],
      },
      orderBy: { effectiveFrom: 'desc' },
    });
    return row ? mapShiftAssignment(row) : null;
  }

  async saveShiftAssignment(
    _ctx: OrgContext,
    assignment: ShiftAssignment,
    tx?: TransactionScope,
  ): Promise<void> {
    const db = this.uow.resolveExecutor(tx);
    await db.shiftAssignment.upsert({
      where: { id: assignment.id },
      create: {
        id: assignment.id,
        employeeId: assignment.employeeId,
        shiftId: assignment.shiftId,
        effectiveFrom: toUtcDate(assignment.effectiveFrom),
        effectiveTo: toUtcDateOrNull(assignment.effectiveTo),
        createdAt: assignment.createdAt,
      },
      update: {
        shiftId: assignment.shiftId,
        effectiveFrom: toUtcDate(assignment.effectiveFrom),
        effectiveTo: toUtcDateOrNull(assignment.effectiveTo),
      },
    });
  }

  async listRecords(
    _ctx: OrgContext,
    filter: AttendanceFilter,
    pagination: PaginationParams,
  ): Promise<PaginatedResult<AttendanceRecord>> {
    const db = this.uow.resolveExecutor();
    const where: Prisma.AttendanceRecordWhereInput = {};
    if (filter.employeeId) where.employeeId = filter.employeeId;
    if (filter.status) where.status = filter.status;
    if (filter.fromDate || filter.toDate) {
      where.attendanceDate = {
        ...(filter.fromDate ? { gte: toUtcDate(filter.fromDate) } : {}),
        ...(filter.toDate ? { lte: toUtcDate(filter.toDate) } : {}),
      };
    }

    const skip = (pagination.page - 1) * pagination.pageSize;
    const [total, rows] = await Promise.all([
      db.attendanceRecord.count({ where }),
      db.attendanceRecord.findMany({
        where,
        orderBy: { attendanceDate: 'desc' },
        skip,
        take: pagination.pageSize,
      }),
    ]);

    return buildPaginatedResult(
      rows.map(mapAttendanceRecord),
      total,
      pagination.page,
      pagination.pageSize,
    );
  }

  async findRecordById(_ctx: OrgContext, recordId: string): Promise<AttendanceRecord | null> {
    const db = this.uow.resolveExecutor();
    const row = await db.attendanceRecord.findUnique({ where: { id: recordId } });
    return row ? mapAttendanceRecord(row) : null;
  }

  async findRecordByEmployeeDate(
    _ctx: OrgContext,
    employeeId: string,
    date: LocalDateString,
  ): Promise<AttendanceRecord | null> {
    const db = this.uow.resolveExecutor();
    const row = await db.attendanceRecord.findUnique({
      where: {
        employeeId_attendanceDate: {
          employeeId,
          attendanceDate: toUtcDate(date),
        },
      },
    });
    return row ? mapAttendanceRecord(row) : null;
  }

  async saveRecord(
    _ctx: OrgContext,
    record: AttendanceRecord,
    expectedVersion?: number,
    tx?: TransactionScope,
  ): Promise<void> {
    const db = this.uow.resolveExecutor(tx);
    const data = {
      employeeId: record.employeeId,
      attendanceDate: toUtcDate(record.attendanceDate),
      shiftId: record.shiftId,
      status: record.status,
      firstCheckInUtc: record.firstCheckInUtc,
      lastCheckOutUtc: record.lastCheckOutUtc,
      workedMinutes: record.workedMinutes,
      breakMinutes: record.breakMinutes,
      lateMinutes: record.lateMinutes,
      overtimeMinutes: record.overtimeMinutes,
      isRegularized: record.isRegularized,
      regularizationId: record.regularizationId,
      leaveRequestId: record.leaveRequestId,
      source: record.source,
      notes: record.notes,
      version: record.version,
      updatedAt: record.updatedAt,
    };

    try {
      const existing = await db.attendanceRecord.findUnique({
        where: { id: record.id },
        select: { id: true, version: true },
      });

      if (!existing) {
        await db.attendanceRecord.create({
          data: { id: record.id, createdAt: record.createdAt, ...data },
        });
        return;
      }

      if (expectedVersion !== undefined) {
        if (existing.version !== expectedVersion) {
          throw new AppError(
            'CONCURRENT_MODIFICATION',
            `AttendanceRecord was modified concurrently (expected v${expectedVersion}, found v${existing.version}).`,
          );
        }
        const updated = await db.attendanceRecord.updateMany({
          where: { id: record.id, version: expectedVersion },
          data,
        });
        if (updated.count === 0) {
          throw new AppError(
            'CONCURRENT_MODIFICATION',
            `AttendanceRecord was modified concurrently while saving.`,
          );
        }
        return;
      }

      await db.attendanceRecord.update({ where: { id: record.id }, data });
    } catch (error) {
      mapPrismaConflictError(
        error,
        `Duplicate attendance record for employee ${record.employeeId} on ${record.attendanceDate}.`,
      );
    }
  }

  async listPunchesForRecord(
    _ctx: OrgContext,
    attendanceRecordId: string,
  ): Promise<readonly AttendancePunch[]> {
    const db = this.uow.resolveExecutor();
    const rows = await db.attendancePunch.findMany({
      where: { attendanceRecordId },
      orderBy: { occurredAtUtc: 'asc' },
    });
    return rows.map(mapAttendancePunch);
  }

  async findPunchByIdempotencyKey(
    _ctx: OrgContext,
    employeeId: string,
    idempotencyKey: string,
  ): Promise<AttendancePunch | null> {
    const db = this.uow.resolveExecutor();
    const row = await db.attendancePunch.findUnique({
      where: { employeeId_idempotencyKey: { employeeId, idempotencyKey } },
    });
    return row ? mapAttendancePunch(row) : null;
  }

  async appendPunch(
    ctx: OrgContext,
    punch: AttendancePunch,
    tx?: TransactionScope,
  ): Promise<void> {
    const db = this.uow.resolveExecutor(tx);
    if (punch.idempotencyKey) {
      const existing = await this.findPunchByIdempotencyKey(
        ctx,
        punch.employeeId,
        punch.idempotencyKey,
      );
      if (existing) {
        throw new AppError('IDEMPOTENCY_CONFLICT', 'Duplicate punch idempotency key.');
      }
    }

    try {
      await db.attendancePunch.create({
        data: {
          id: punch.id,
          employeeId: punch.employeeId,
          attendanceRecordId: punch.attendanceRecordId,
          punchType: punch.punchType,
          occurredAtUtc: punch.occurredAtUtc,
          source: punch.source,
          ipAddress: punch.ipAddress,
          metadataJson: toNullableJsonSafe(punch.metadataJson),
          idempotencyKey: punch.idempotencyKey,
          createdAt: punch.createdAt,
        },
      });
    } catch (error) {
      if (
        error &&
        typeof error === 'object' &&
        'code' in error &&
        (error as { code?: string }).code === 'P2002'
      ) {
        throw new AppError('IDEMPOTENCY_CONFLICT', 'Duplicate punch idempotency key.');
      }
      throw error;
    }
  }

  async listRegularizations(
    _ctx: OrgContext,
    filter: { readonly employeeId?: string; readonly status?: ApprovalStatus },
    pagination: PaginationParams,
  ): Promise<PaginatedResult<AttendanceRegularizationRequest>> {
    const db = this.uow.resolveExecutor();
    const where: Prisma.AttendanceRegularizationRequestWhereInput = {};
    if (filter.employeeId) where.employeeId = filter.employeeId;
    if (filter.status) where.status = filter.status;

    const skip = (pagination.page - 1) * pagination.pageSize;
    const [total, rows] = await Promise.all([
      db.attendanceRegularizationRequest.count({ where }),
      db.attendanceRegularizationRequest.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: pagination.pageSize,
      }),
    ]);

    return buildPaginatedResult(
      rows.map(mapRegularization),
      total,
      pagination.page,
      pagination.pageSize,
    );
  }

  async findRegularizationById(
    _ctx: OrgContext,
    requestId: string,
  ): Promise<AttendanceRegularizationRequest | null> {
    const db = this.uow.resolveExecutor();
    const row = await db.attendanceRegularizationRequest.findUnique({ where: { id: requestId } });
    return row ? mapRegularization(row) : null;
  }

  async saveRegularization(
    _ctx: OrgContext,
    request: AttendanceRegularizationRequest,
    expectedVersion?: number,
    tx?: TransactionScope,
  ): Promise<void> {
    const db = this.uow.resolveExecutor(tx);
    const data = {
      employeeId: request.employeeId,
      attendanceRecordId: request.attendanceRecordId,
      attendanceDate: toUtcDate(request.attendanceDate),
      requestedCheckInUtc: request.requestedCheckInUtc,
      requestedCheckOutUtc: request.requestedCheckOutUtc,
      reason: request.reason,
      status: request.status,
      reviewedByUserId: request.reviewedByUserId,
      reviewedAt: request.reviewedAt,
      reviewComment: request.reviewComment,
      version: request.version,
      updatedAt: request.updatedAt,
    };

    const existing = await db.attendanceRegularizationRequest.findUnique({
      where: { id: request.id },
      select: { id: true, version: true },
    });

    if (!existing) {
      await db.attendanceRegularizationRequest.create({
        data: { id: request.id, createdAt: request.createdAt, ...data },
      });
      return;
    }

    if (expectedVersion !== undefined) {
      if (existing.version !== expectedVersion) {
        throw new AppError(
          'CONCURRENT_MODIFICATION',
          `AttendanceRegularizationRequest was modified concurrently (expected v${expectedVersion}, found v${existing.version}).`,
        );
      }
      const updated = await db.attendanceRegularizationRequest.updateMany({
        where: { id: request.id, version: expectedVersion },
        data,
      });
      if (updated.count === 0) {
        throw new AppError(
          'CONCURRENT_MODIFICATION',
          `AttendanceRegularizationRequest was modified concurrently while saving.`,
        );
      }
      return;
    }

    await db.attendanceRegularizationRequest.update({ where: { id: request.id }, data });
  }
}

export class PrismaLeaveRepository implements LeaveRepository {
  constructor(private readonly uow: PrismaUnitOfWork) {}

  async listLeaveTypes(_ctx: OrgContext): Promise<readonly LeaveType[]> {
    const db = this.uow.resolveExecutor();
    const rows = await db.leaveType.findMany({ orderBy: { name: 'asc' } });
    return rows.map(mapLeaveType);
  }

  async findLeaveTypeById(_ctx: OrgContext, leaveTypeId: string): Promise<LeaveType | null> {
    const db = this.uow.resolveExecutor();
    const row = await db.leaveType.findUnique({ where: { id: leaveTypeId } });
    return row ? mapLeaveType(row) : null;
  }

  async saveLeaveType(
    _ctx: OrgContext,
    leaveType: LeaveType,
    tx?: TransactionScope,
  ): Promise<void> {
    const db = this.uow.resolveExecutor(tx);
    const payload = {
      code: leaveType.code,
      name: leaveType.name,
      isPaid: leaveType.isPaid,
      annualQuotaHalfDays: leaveType.annualQuotaHalfDays,
      maxCarryForwardHalfDays: leaveType.maxCarryForwardHalfDays,
      allowHalfDay: leaveType.allowHalfDay,
      allowNegative: leaveType.allowNegative,
      isActive: leaveType.isActive,
      updatedAt: leaveType.updatedAt,
    };
    try {
      await db.leaveType.upsert({
        where: { id: leaveType.id },
        create: { id: leaveType.id, createdAt: leaveType.createdAt, ...payload },
        update: payload,
      });
    } catch (error) {
      mapPrismaConflictError(error, `Leave type code "${leaveType.code}" already exists.`);
    }
  }

  async listBalances(
    _ctx: OrgContext,
    filter: { readonly employeeId?: string; readonly leaveYear?: number },
  ): Promise<readonly LeaveBalance[]> {
    const db = this.uow.resolveExecutor();
    const rows = await db.leaveBalance.findMany({
      where: {
        ...(filter.employeeId ? { employeeId: filter.employeeId } : {}),
        ...(filter.leaveYear ? { leaveYear: filter.leaveYear } : {}),
      },
    });
    return rows.map(mapLeaveBalance);
  }

  async findBalance(
    _ctx: OrgContext,
    employeeId: string,
    leaveTypeId: string,
    leaveYear: number,
  ): Promise<LeaveBalance | null> {
    const db = this.uow.resolveExecutor();
    const row = await db.leaveBalance.findUnique({
      where: {
        employeeId_leaveTypeId_leaveYear: {
          employeeId,
          leaveTypeId,
          leaveYear,
        },
      },
    });
    return row ? mapLeaveBalance(row) : null;
  }

  async saveBalance(
    _ctx: OrgContext,
    balance: LeaveBalance,
    expectedVersion?: number,
    tx?: TransactionScope,
  ): Promise<void> {
    const db = this.uow.resolveExecutor(tx);
    const data = {
      employeeId: balance.employeeId,
      leaveTypeId: balance.leaveTypeId,
      leaveYear: balance.leaveYear,
      allocatedHalfDays: balance.allocatedHalfDays,
      carriedForwardHalfDays: balance.carriedForwardHalfDays,
      usedHalfDays: balance.usedHalfDays,
      pendingHalfDays: balance.pendingHalfDays,
      version: balance.version,
      updatedAt: balance.updatedAt,
    };

    const existing = await db.leaveBalance.findUnique({
      where: { id: balance.id },
      select: { id: true, version: true },
    });

    if (!existing) {
      await db.leaveBalance.create({ data: { id: balance.id, ...data } });
      return;
    }

    if (expectedVersion !== undefined) {
      if (existing.version !== expectedVersion) {
        throw new AppError(
          'CONCURRENT_MODIFICATION',
          `LeaveBalance was modified concurrently (expected v${expectedVersion}, found v${existing.version}).`,
        );
      }
      const updated = await db.leaveBalance.updateMany({
        where: { id: balance.id, version: expectedVersion },
        data,
      });
      if (updated.count === 0) {
        throw new AppError(
          'CONCURRENT_MODIFICATION',
          `LeaveBalance was modified concurrently while saving.`,
        );
      }
      return;
    }

    await db.leaveBalance.update({ where: { id: balance.id }, data });
  }

  async listRequests(
    _ctx: OrgContext,
    filter: { readonly employeeId?: string; readonly status?: LeaveApprovalStatus },
    pagination: PaginationParams,
  ): Promise<PaginatedResult<LeaveRequest>> {
    const db = this.uow.resolveExecutor();
    const where: Prisma.LeaveRequestWhereInput = {};
    if (filter.employeeId) where.employeeId = filter.employeeId;
    if (filter.status) where.status = filter.status;

    const skip = (pagination.page - 1) * pagination.pageSize;
    const [total, rows] = await Promise.all([
      db.leaveRequest.count({ where }),
      db.leaveRequest.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: pagination.pageSize,
      }),
    ]);

    return buildPaginatedResult(
      rows.map(mapLeaveRequest),
      total,
      pagination.page,
      pagination.pageSize,
    );
  }

  async findRequestById(_ctx: OrgContext, requestId: string): Promise<LeaveRequest | null> {
    const db = this.uow.resolveExecutor();
    const row = await db.leaveRequest.findUnique({ where: { id: requestId } });
    return row ? mapLeaveRequest(row) : null;
  }

  async findOverlappingRequests(
    _ctx: OrgContext,
    employeeId: string,
    startDate: LocalDateString,
    endDate: LocalDateString,
  ): Promise<readonly LeaveRequest[]> {
    const db = this.uow.resolveExecutor();
    const rows = await db.leaveRequest.findMany({
      where: {
        employeeId,
        status: { in: ['PENDING', 'APPROVED'] },
        startDate: { lte: toUtcDate(endDate) },
        endDate: { gte: toUtcDate(startDate) },
      },
    });
    return rows.map(mapLeaveRequest);
  }

  async saveRequest(
    _ctx: OrgContext,
    request: LeaveRequest,
    expectedVersion?: number,
    tx?: TransactionScope,
  ): Promise<void> {
    const db = this.uow.resolveExecutor(tx);
    const data = {
      employeeId: request.employeeId,
      leaveTypeId: request.leaveTypeId,
      startDate: toUtcDate(request.startDate),
      endDate: toUtcDate(request.endDate),
      halfDayPortion: request.halfDayPortion,
      totalHalfDays: request.totalHalfDays,
      reason: request.reason,
      status: request.status,
      reviewedByUserId: request.reviewedByUserId,
      reviewedAt: request.reviewedAt,
      reviewComment: request.reviewComment,
      version: request.version,
      updatedAt: request.updatedAt,
    };

    const existing = await db.leaveRequest.findUnique({
      where: { id: request.id },
      select: { id: true, version: true },
    });

    if (!existing) {
      await db.leaveRequest.create({
        data: { id: request.id, createdAt: request.createdAt, ...data },
      });
      return;
    }

    if (expectedVersion !== undefined) {
      if (existing.version !== expectedVersion) {
        throw new AppError(
          'CONCURRENT_MODIFICATION',
          `LeaveRequest was modified concurrently (expected v${expectedVersion}, found v${existing.version}).`,
        );
      }
      const updated = await db.leaveRequest.updateMany({
        where: { id: request.id, version: expectedVersion },
        data,
      });
      if (updated.count === 0) {
        throw new AppError(
          'CONCURRENT_MODIFICATION',
          `LeaveRequest was modified concurrently while saving.`,
        );
      }
      return;
    }

    await db.leaveRequest.update({ where: { id: request.id }, data });
  }
}
