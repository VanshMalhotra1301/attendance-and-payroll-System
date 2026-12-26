import type { LocalDateString, OrgContext } from '@shared/kernel';
import type { PaginatedResult, PaginationParams, TransactionScope } from '@shared/persistence';
import type { LeaveApprovalStatus, LeaveBalance, LeaveRequest, LeaveType } from '../domain/leave';

export interface LeaveRepository {
  listLeaveTypes(ctx: OrgContext): Promise<readonly LeaveType[]>;
  findLeaveTypeById(ctx: OrgContext, leaveTypeId: string): Promise<LeaveType | null>;
  saveLeaveType(ctx: OrgContext, leaveType: LeaveType, tx?: TransactionScope): Promise<void>;

  listBalances(
    ctx: OrgContext,
    filter: { readonly employeeId?: string; readonly leaveYear?: number },
  ): Promise<readonly LeaveBalance[]>;
  findBalance(
    ctx: OrgContext,
    employeeId: string,
    leaveTypeId: string,
    leaveYear: number,
  ): Promise<LeaveBalance | null>;
  saveBalance(
    ctx: OrgContext,
    balance: LeaveBalance,
    expectedVersion?: number,
    tx?: TransactionScope,
  ): Promise<void>;

  listRequests(
    ctx: OrgContext,
    filter: { readonly employeeId?: string; readonly status?: LeaveApprovalStatus },
    pagination: PaginationParams,
  ): Promise<PaginatedResult<LeaveRequest>>;
  findRequestById(ctx: OrgContext, requestId: string): Promise<LeaveRequest | null>;
  findOverlappingRequests(
    ctx: OrgContext,
    employeeId: string,
    startDate: LocalDateString,
    endDate: LocalDateString,
  ): Promise<readonly LeaveRequest[]>;
  saveRequest(
    ctx: OrgContext,
    request: LeaveRequest,
    expectedVersion?: number,
    tx?: TransactionScope,
  ): Promise<void>;
}
