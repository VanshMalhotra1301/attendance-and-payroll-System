import { AppError, type LocalDateString, type OrgContext } from '@shared/kernel';
import { buildPaginatedResult, type PaginatedResult, type PaginationParams } from '@shared/persistence';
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
import { assertExpectedVersion, type InMemoryDatabaseSnapshot } from './memory-store';

export class InMemoryAttendanceRepository implements AttendanceRepository {
  constructor(private readonly store: InMemoryDatabaseSnapshot) {}

  async findActiveShiftAssignment(
    _ctx: OrgContext,
    employeeId: string,
    date: LocalDateString,
  ): Promise<ShiftAssignment | null> {
    const found = Array.from(this.store.shiftAssignments.values())
      .filter(
        (s) =>
          s.employeeId === employeeId &&
          s.effectiveFrom <= date &&
          (s.effectiveTo === null || s.effectiveTo >= date),
      )
      .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom));
    return found[0] ? structuredClone(found[0]) : null;
  }

  async saveShiftAssignment(_ctx: OrgContext, assignment: ShiftAssignment): Promise<void> {
    this.store.shiftAssignments.set(assignment.id, structuredClone(assignment));
  }

  async listRecords(
    _ctx: OrgContext,
    filter: AttendanceFilter,
    pagination: PaginationParams,
  ): Promise<PaginatedResult<AttendanceRecord>> {
    const filtered = Array.from(this.store.attendanceRecords.values())
      .filter((r) => (filter.employeeId ? r.employeeId === filter.employeeId : true))
      .filter((r) => (filter.fromDate ? r.attendanceDate >= filter.fromDate : true))
      .filter((r) => (filter.toDate ? r.attendanceDate <= filter.toDate : true))
      .filter((r) => (filter.status ? r.status === filter.status : true))
      .sort((a, b) => b.attendanceDate.localeCompare(a.attendanceDate));

    const start = (pagination.page - 1) * pagination.pageSize;
    return buildPaginatedResult(
      filtered.slice(start, start + pagination.pageSize).map((r) => structuredClone(r)),
      filtered.length,
      pagination.page,
      pagination.pageSize,
    );
  }

  async findRecordById(_ctx: OrgContext, recordId: string): Promise<AttendanceRecord | null> {
    const found = this.store.attendanceRecords.get(recordId);
    return found ? structuredClone(found) : null;
  }

  async findRecordByEmployeeDate(
    _ctx: OrgContext,
    employeeId: string,
    date: LocalDateString,
  ): Promise<AttendanceRecord | null> {
    const found = Array.from(this.store.attendanceRecords.values()).find(
      (r) => r.employeeId === employeeId && r.attendanceDate === date,
    );
    return found ? structuredClone(found) : null;
  }

  async saveRecord(
    _ctx: OrgContext,
    record: AttendanceRecord,
    expectedVersion?: number,
  ): Promise<void> {
    for (const duplicate of this.store.attendanceRecords.values()) {
      if (
        duplicate.id !== record.id &&
        duplicate.employeeId === record.employeeId &&
        duplicate.attendanceDate === record.attendanceDate
      ) {
        throw new AppError(
          'CONFLICT',
          `Duplicate attendance record for employee ${record.employeeId} on ${record.attendanceDate}.`,
        );
      }
    }
    const existing = this.store.attendanceRecords.get(record.id);
    if (existing) {
      assertExpectedVersion(existing.version, expectedVersion, 'AttendanceRecord');
    }
    this.store.attendanceRecords.set(record.id, structuredClone(record));
  }

  async listPunchesForRecord(_ctx: OrgContext, attendanceRecordId: string): Promise<readonly AttendancePunch[]> {
    return Array.from(this.store.attendancePunches.values())
      .filter((p) => p.attendanceRecordId === attendanceRecordId)
      .sort((a, b) => a.occurredAtUtc.getTime() - b.occurredAtUtc.getTime())
      .map((p) => structuredClone(p));
  }

  async findPunchByIdempotencyKey(
    _ctx: OrgContext,
    employeeId: string,
    idempotencyKey: string,
  ): Promise<AttendancePunch | null> {
    const found = Array.from(this.store.attendancePunches.values()).find(
      (p) => p.employeeId === employeeId && p.idempotencyKey === idempotencyKey,
    );
    return found ? structuredClone(found) : null;
  }

  async appendPunch(ctx: OrgContext, punch: AttendancePunch): Promise<void> {
    if (punch.idempotencyKey) {
      const dup = await this.findPunchByIdempotencyKey(ctx, punch.employeeId, punch.idempotencyKey);
      if (dup) {
        throw new AppError('IDEMPOTENCY_CONFLICT', 'Duplicate punch idempotency key.');
      }
    }
    this.store.attendancePunches.set(punch.id, structuredClone(punch));
  }

  async listRegularizations(
    _ctx: OrgContext,
    filter: { readonly employeeId?: string; readonly status?: ApprovalStatus },
    pagination: PaginationParams,
  ): Promise<PaginatedResult<AttendanceRegularizationRequest>> {
    const filtered = Array.from(this.store.regularizations.values())
      .filter((r) => (filter.employeeId ? r.employeeId === filter.employeeId : true))
      .filter((r) => (filter.status ? r.status === filter.status : true))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

    const start = (pagination.page - 1) * pagination.pageSize;
    return buildPaginatedResult(
      filtered.slice(start, start + pagination.pageSize).map((r) => structuredClone(r)),
      filtered.length,
      pagination.page,
      pagination.pageSize,
    );
  }

  async findRegularizationById(
    _ctx: OrgContext,
    requestId: string,
  ): Promise<AttendanceRegularizationRequest | null> {
    const found = this.store.regularizations.get(requestId);
    return found ? structuredClone(found) : null;
  }

  async saveRegularization(
    _ctx: OrgContext,
    request: AttendanceRegularizationRequest,
    expectedVersion?: number,
  ): Promise<void> {
    const existing = this.store.regularizations.get(request.id);
    if (existing) {
      assertExpectedVersion(existing.version, expectedVersion, 'AttendanceRegularizationRequest');
    }
    this.store.regularizations.set(request.id, structuredClone(request));
  }
}

export class InMemoryLeaveRepository implements LeaveRepository {
  constructor(private readonly store: InMemoryDatabaseSnapshot) {}

  async listLeaveTypes(_ctx: OrgContext): Promise<readonly LeaveType[]> {
    return Array.from(this.store.leaveTypes.values()).map((t) => structuredClone(t));
  }

  async findLeaveTypeById(_ctx: OrgContext, leaveTypeId: string): Promise<LeaveType | null> {
    const found = this.store.leaveTypes.get(leaveTypeId);
    return found ? structuredClone(found) : null;
  }

  async saveLeaveType(_ctx: OrgContext, leaveType: LeaveType): Promise<void> {
    this.store.leaveTypes.set(leaveType.id, structuredClone(leaveType));
  }

  async listBalances(
    _ctx: OrgContext,
    filter: { readonly employeeId?: string; readonly leaveYear?: number },
  ): Promise<readonly LeaveBalance[]> {
    return Array.from(this.store.leaveBalances.values())
      .filter((b) => (filter.employeeId ? b.employeeId === filter.employeeId : true))
      .filter((b) => (filter.leaveYear ? b.leaveYear === filter.leaveYear : true))
      .map((b) => structuredClone(b));
  }

  async findBalance(
    _ctx: OrgContext,
    employeeId: string,
    leaveTypeId: string,
    leaveYear: number,
  ): Promise<LeaveBalance | null> {
    const found = Array.from(this.store.leaveBalances.values()).find(
      (b) =>
        b.employeeId === employeeId &&
        b.leaveTypeId === leaveTypeId &&
        b.leaveYear === leaveYear,
    );
    return found ? structuredClone(found) : null;
  }

  async saveBalance(
    _ctx: OrgContext,
    balance: LeaveBalance,
    expectedVersion?: number,
  ): Promise<void> {
    const existing = this.store.leaveBalances.get(balance.id);
    if (existing) {
      assertExpectedVersion(existing.version, expectedVersion, 'LeaveBalance');
    }
    this.store.leaveBalances.set(balance.id, structuredClone(balance));
  }

  async listRequests(
    _ctx: OrgContext,
    filter: { readonly employeeId?: string; readonly status?: LeaveApprovalStatus },
    pagination: PaginationParams,
  ): Promise<PaginatedResult<LeaveRequest>> {
    const filtered = Array.from(this.store.leaveRequests.values())
      .filter((r) => (filter.employeeId ? r.employeeId === filter.employeeId : true))
      .filter((r) => (filter.status ? r.status === filter.status : true))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

    const start = (pagination.page - 1) * pagination.pageSize;
    return buildPaginatedResult(
      filtered.slice(start, start + pagination.pageSize).map((r) => structuredClone(r)),
      filtered.length,
      pagination.page,
      pagination.pageSize,
    );
  }

  async findRequestById(_ctx: OrgContext, requestId: string): Promise<LeaveRequest | null> {
    const found = this.store.leaveRequests.get(requestId);
    return found ? structuredClone(found) : null;
  }

  async findOverlappingRequests(
    _ctx: OrgContext,
    employeeId: string,
    startDate: LocalDateString,
    endDate: LocalDateString,
  ): Promise<readonly LeaveRequest[]> {
    return Array.from(this.store.leaveRequests.values())
      .filter(
        (r) =>
          r.employeeId === employeeId &&
          (r.status === 'PENDING' || r.status === 'APPROVED') &&
          r.startDate <= endDate &&
          r.endDate >= startDate,
      )
      .map((r) => structuredClone(r));
  }

  async saveRequest(
    _ctx: OrgContext,
    request: LeaveRequest,
    expectedVersion?: number,
  ): Promise<void> {
    const existing = this.store.leaveRequests.get(request.id);
    if (existing) {
      assertExpectedVersion(existing.version, expectedVersion, 'LeaveRequest');
    }
    this.store.leaveRequests.set(request.id, structuredClone(request));
  }
}
