import type { LocalDateString, OrgContext } from '@shared/kernel';
import type { PaginatedResult, PaginationParams, TransactionScope } from '@shared/persistence';
import type {
  AttendancePunch,
  AttendanceRecord,
  AttendanceRegularizationRequest,
  AttendanceStatus,
  ApprovalStatus,
  ShiftAssignment,
} from '../domain/attendance';

export interface AttendanceFilter {
  readonly employeeId?: string;
  readonly fromDate?: LocalDateString;
  readonly toDate?: LocalDateString;
  readonly status?: AttendanceStatus;
}

export interface AttendanceRepository {
  findActiveShiftAssignment(
    ctx: OrgContext,
    employeeId: string,
    date: LocalDateString,
  ): Promise<ShiftAssignment | null>;
  saveShiftAssignment(ctx: OrgContext, assignment: ShiftAssignment, tx?: TransactionScope): Promise<void>;

  listRecords(
    ctx: OrgContext,
    filter: AttendanceFilter,
    pagination: PaginationParams,
  ): Promise<PaginatedResult<AttendanceRecord>>;
  findRecordById(ctx: OrgContext, recordId: string): Promise<AttendanceRecord | null>;
  findRecordByEmployeeDate(
    ctx: OrgContext,
    employeeId: string,
    date: LocalDateString,
  ): Promise<AttendanceRecord | null>;
  saveRecord(
    ctx: OrgContext,
    record: AttendanceRecord,
    expectedVersion?: number,
    tx?: TransactionScope,
  ): Promise<void>;

  listPunchesForRecord(ctx: OrgContext, attendanceRecordId: string): Promise<readonly AttendancePunch[]>;
  findPunchByIdempotencyKey(
    ctx: OrgContext,
    employeeId: string,
    idempotencyKey: string,
  ): Promise<AttendancePunch | null>;
  appendPunch(ctx: OrgContext, punch: AttendancePunch, tx?: TransactionScope): Promise<void>;

  listRegularizations(
    ctx: OrgContext,
    filter: { readonly employeeId?: string; readonly status?: ApprovalStatus },
    pagination: PaginationParams,
  ): Promise<PaginatedResult<AttendanceRegularizationRequest>>;
  findRegularizationById(ctx: OrgContext, requestId: string): Promise<AttendanceRegularizationRequest | null>;
  saveRegularization(
    ctx: OrgContext,
    request: AttendanceRegularizationRequest,
    expectedVersion?: number,
    tx?: TransactionScope,
  ): Promise<void>;
}
