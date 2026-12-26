import { z } from 'zod';
import { LocalDateSchema, UuidSchema } from './common';

export const HalfDayPortionSchema = z.enum(['NONE', 'FIRST_HALF', 'SECOND_HALF']);
export const LeaveStatusSchema = z.enum(['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED']);

export const CreateLeaveTypeSchema = z.object({
  code: z.string().trim().min(2).max(40).transform((v) => v.toUpperCase()),
  name: z.string().trim().min(2).max(120),
  isPaid: z.boolean().default(true),
  annualQuotaHalfDays: z.number().int().min(0).max(730).default(24),
  maxCarryForwardHalfDays: z.number().int().min(0).max(365).default(0),
  allowHalfDay: z.boolean().default(true),
  allowNegative: z.boolean().default(false),
});
export type CreateLeaveTypeRequest = z.infer<typeof CreateLeaveTypeSchema>;

export const CreateLeaveRequestSchema = z.object({
  leaveTypeId: UuidSchema,
  startDate: LocalDateSchema,
  endDate: LocalDateSchema,
  halfDayPortion: HalfDayPortionSchema.default('NONE'),
  reason: z.string().trim().min(5).max(500),
});
export type CreateLeaveRequest = z.infer<typeof CreateLeaveRequestSchema>;

export const LeaveRequestQuerySchema = z.object({
  employeeId: UuidSchema.optional(),
  status: LeaveStatusSchema.optional(),
});

export const LeaveBalanceQuerySchema = z.object({
  employeeId: UuidSchema.optional(),
  leaveYear: z.coerce.number().int().min(2020).max(2100).optional(),
});

export const LeaveDecisionSchema = z.object({
  decision: z.enum(['APPROVED', 'REJECTED']),
  reviewComment: z.string().trim().max(500).optional(),
  expectedVersion: z.number().int().min(1),
});
export type LeaveDecisionRequest = z.infer<typeof LeaveDecisionSchema>;

export const CancelLeaveSchema = z.object({
  reason: z.string().trim().max(300).optional(),
  expectedVersion: z.number().int().min(1),
});
export type CancelLeaveRequest = z.infer<typeof CancelLeaveSchema>;

export const AdjustLeaveBalanceSchema = z.object({
  employeeId: UuidSchema,
  leaveTypeId: UuidSchema,
  leaveYear: z.number().int().min(2020).max(2100),
  deltaAllocatedHalfDays: z.number().int().min(-365).max(365),
  reason: z.string().trim().min(5).max(300),
  expectedVersion: z.number().int().min(1).optional(),
});
export type AdjustLeaveBalanceRequest = z.infer<typeof AdjustLeaveBalanceSchema>;

export interface LeaveTypeDto {
  id: string;
  code: string;
  name: string;
  isPaid: boolean;
  annualQuotaHalfDays: number;
  maxCarryForwardHalfDays: number;
  allowHalfDay: boolean;
  allowNegative: boolean;
  isActive: boolean;
}

export interface LeaveBalanceDto {
  id: string;
  employeeId: string;
  employeeName?: string;
  employeeCode?: string;
  leaveTypeId: string;
  leaveTypeCode?: string;
  leaveTypeName?: string;
  isPaid?: boolean;
  leaveYear: number;
  allocatedHalfDays: number;
  carriedForwardHalfDays: number;
  usedHalfDays: number;
  pendingHalfDays: number;
  availableHalfDays: number;
  version: number;
}

export interface LeaveRequestDto {
  id: string;
  employeeId: string;
  employeeName?: string;
  employeeCode?: string;
  leaveTypeId: string;
  leaveTypeCode?: string;
  leaveTypeName?: string;
  isPaid?: boolean;
  startDate: string;
  endDate: string;
  halfDayPortion: z.infer<typeof HalfDayPortionSchema>;
  totalHalfDays: number;
  reason: string;
  status: z.infer<typeof LeaveStatusSchema>;
  reviewedByUserId?: string | null;
  reviewedAt?: string | null;
  reviewComment: string | null;
  version: number;
  createdAt: string;
}
