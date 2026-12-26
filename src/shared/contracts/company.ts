import { z } from 'zod';
import { CurrencyCodeSchema, LocalDateSchema, UuidSchema } from './common';

const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;

export const UpdateOrganisationSettingsSchema = z.object({
  businessName: z.string().trim().min(2).max(180).optional(),
  legalName: z.string().trim().max(220).nullable().optional(),
  logoUrl: z.string().trim().max(2_000_000).nullable().optional(),
  logoFileName: z.string().trim().max(140).optional(),
  address: z.string().trim().max(500).nullable().optional(),
  phone: z.string().trim().max(40).nullable().optional(),
  officialEmail: z
    .string()
    .trim()
    .email()
    .transform((v) => v.toLowerCase())
    .nullable()
    .optional(),
  contactPersonName: z.string().trim().max(160).nullable().optional(),
  website: z.string().trim().max(255).nullable().optional(),
  gstin: z
    .string()
    .trim()
    .toUpperCase()
    .refine((v) => v === '' || GSTIN_REGEX.test(v), 'GSTIN must be a valid 15-character Indian GST number.')
    .nullable()
    .optional(),
  timezone: z.string().trim().min(2).max(80).optional(),
  currency: CurrencyCodeSchema.optional(),
  dateFormat: z.enum(['DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD']).optional(),
  timeFormat: z.enum(['12H', '24H']).optional(),
  fiscalYearStartMonth: z.coerce.number().int().min(1).max(12).optional(),
  workingDays: z.array(z.number().int().min(0).max(6)).min(1).max(7).optional(),
  weeklyOffDays: z.array(z.number().int().min(0).max(6)).max(6).optional(),
  standardWorkingHoursPerDay: z.coerce.number().min(4).max(16).optional(),
  attendanceGeoFenceEnabled: z.boolean().optional(),
  attendanceIpCheckEnabled: z.boolean().optional(),
  allowedIpCidrs: z.array(z.string().trim().min(3).max(64)).optional(),
  payslipPrefix: z.string().trim().min(1).max(16).optional(),
  maxFailedLoginAttempts: z.coerce.number().int().min(3).max(20).optional(),
  lockoutDurationMinutes: z.coerce.number().int().min(1).max(1440).optional(),
  sessionMaxAgeMinutes: z.coerce.number().int().min(30).max(43200).optional(),
  rememberMeDays: z.coerce.number().int().min(1).max(90).optional(),
  minPasswordLength: z.coerce.number().int().min(8).max(32).optional(),
  enforcePasswordReuseCount: z.coerce.number().int().min(0).max(10).optional(),
  requireMfaForOwner: z.boolean().optional(),
});
export type UpdateOrganisationSettingsRequest = z.infer<typeof UpdateOrganisationSettingsSchema>;

export const CreateBranchSchema = z.object({
  name: z.string().trim().min(2).max(140),
  code: z.string().trim().min(2).max(40).transform((v) => v.toUpperCase()),
  timezone: z.string().trim().min(2).max(80).optional(),
  address: z.string().trim().max(500).optional(),
  geoLatitude: z.number().min(-90).max(90).optional(),
  geoLongitude: z.number().min(-180).max(180).optional(),
  geoRadiusM: z.number().int().min(20).max(50000).optional(),
  isHeadquarters: z.boolean().default(false),
});
export type CreateBranchRequest = z.infer<typeof CreateBranchSchema>;

export const CreateDepartmentSchema = z.object({
  name: z.string().trim().min(2).max(140),
  code: z.string().trim().min(2).max(40).transform((v) => v.toUpperCase()),
});

export const CreateDesignationSchema = z.object({
  title: z.string().trim().min(2).max(140),
  code: z.string().trim().min(2).max(40).transform((v) => v.toUpperCase()),
});

export const CreateWorkShiftSchema = z.object({
  name: z.string().trim().min(2).max(120),
  code: z.string().trim().min(2).max(40).transform((v) => v.toUpperCase()),
  startTimeMinutes: z.number().int().min(0).max(1439),
  endTimeMinutes: z.number().int().min(0).max(1439),
  isOvernight: z.boolean().default(false),
  breakMinutes: z.number().int().min(0).max(360).default(60),
  graceLateMinutes: z.number().int().min(0).max(180).default(15),
  halfDayThresholdMinutes: z.number().int().min(30).max(720).default(240),
  fullDayThresholdMinutes: z.number().int().min(60).max(1080).default(450),
  overtimeEligible: z.boolean().default(false),
  overtimeThresholdMinutes: z.number().int().min(120).max(1200).default(540),
  weeklyOffDays: z.array(z.number().int().min(0).max(6)).default([0]),
  isDefault: z.boolean().default(false),
});
export type CreateWorkShiftRequest = z.infer<typeof CreateWorkShiftSchema>;

export const CreateHolidayCalendarSchema = z.object({
  year: z.number().int().min(2020).max(2100),
  name: z.string().trim().min(2).max(140),
  branchId: UuidSchema.optional(),
  isDefault: z.boolean().default(false),
});

export const CreateHolidaySchema = z.object({
  calendarId: UuidSchema.optional(),
  holidayDate: LocalDateSchema,
  name: z.string().trim().min(2).max(140),
  isOptional: z.boolean().default(false),
});
export type CreateHolidayRequest = z.infer<typeof CreateHolidaySchema>;

export const UpdateShiftWeeklyOffSchema = z.object({
  weeklyOffDays: z.array(z.number().int().min(0).max(6)).max(6),
});
export type UpdateShiftWeeklyOffRequest = z.infer<typeof UpdateShiftWeeklyOffSchema>;

export interface OrganisationSettingsDto {
  id: string;
  businessName: string;
  legalName: string | null;
  logoUrl: string | null;
  address: string | null;
  phone: string | null;
  officialEmail: string | null;
  contactPersonName: string | null;
  website: string | null;
  gstin: string | null;
  timezone: string;
  currency: string;
  dateFormat: string;
  timeFormat: '12H' | '24H';
  fiscalYearStartMonth: number;
  workingDays: number[];
  weeklyOffDays: number[];
  standardWorkingHoursPerDay: number;
  attendanceGeoFenceEnabled: boolean;
  attendanceIpCheckEnabled: boolean;
  allowedIpCidrs: string[];
  payslipPrefix: string;
  maxFailedLoginAttempts: number;
  lockoutDurationMinutes: number;
  sessionMaxAgeMinutes: number;
  rememberMeDays: number;
  minPasswordLength: number;
  enforcePasswordReuseCount: number;
  requireMfaForOwner: boolean;
  activeEmployeeCount: number;
}

export interface BranchDto {
  id: string;
  name: string;
  code: string;
  timezone: string | null;
  address: string | null;
  isHeadquarters: boolean;
  isActive: boolean;
}

export interface WorkShiftDto {
  id: string;
  name: string;
  code: string;
  startTimeMinutes: number;
  endTimeMinutes: number;
  isOvernight: boolean;
  breakMinutes: number;
  graceLateMinutes: number;
  halfDayThresholdMinutes: number;
  fullDayThresholdMinutes: number;
  overtimeEligible: boolean;
  overtimeThresholdMinutes: number;
  weeklyOffDays: number[];
  isDefault: boolean;
  isActive: boolean;
}

export interface HolidayCalendarDto {
  id: string;
  branchId: string | null;
  year: number;
  name: string;
  isDefault: boolean;
}

export interface HolidayDto {
  id: string;
  calendarId: string;
  holidayDate: string;
  name: string;
  isOptional: boolean;
}
