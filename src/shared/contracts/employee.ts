import { z } from 'zod';
import {
  BasisPointsSchema,
  CurrencyCodeSchema,
  LocalDateSchema,
  NonNegativeMoneyMinorSchema,
  UuidSchema,
} from './common';
import { OrgRoleSchema } from './auth';

export const EmploymentTypeSchema = z.enum(['FULL_TIME', 'PART_TIME', 'CONTRACT', 'INTERN']);
export const EmployeeStatusSchema = z.enum(['INVITED', 'ACTIVE', 'ON_LEAVE', 'SUSPENDED', 'TERMINATED']);
export const SalaryCalcTypeSchema = z.enum([
  'FIXED',
  'PERCENT_OF_BASIC',
  'PERCENT_OF_GROSS',
  'STATUTORY_PLACEHOLDER',
]);
export const DocumentCategorySchema = z.enum([
  'ID_PROOF',
  'ADDRESS_PROOF',
  'OFFER_LETTER',
  'EXPERIENCE_LETTER',
  'TAX_FORM',
  'OTHER',
]);
export const ExitTypeSchema = z.enum([
  'RESIGNATION',
  'TERMINATION',
  'RETIREMENT',
  'CONTRACT_END',
]);

export const EmployeeProfileInfoSchema = z.object({
  address: z.string().trim().max(300).nullable().optional(),
  permanentAddress: z.string().trim().max(300).nullable().optional(),
  emergencyContactName: z.string().trim().max(120).nullable().optional(),
  emergencyContactPhone: z.string().trim().max(32).nullable().optional(),
  emergencyContactRelation: z.string().trim().max(64).nullable().optional(),
  personalEmail: z
    .string()
    .trim()
    .email()
    .transform((v) => v.toLowerCase())
    .nullable()
    .optional(),
  dateOfBirth: LocalDateSchema.nullable().optional(),
  gender: z.string().trim().max(32).nullable().optional(),
  bloodGroup: z.string().trim().max(16).nullable().optional(),
  notes: z.string().trim().max(500).nullable().optional(),
});
export type EmployeeProfileInfo = z.infer<typeof EmployeeProfileInfoSchema>;

export const EmployeeQuerySchema = z.object({
  search: z.string().trim().max(120).optional(),
  status: EmployeeStatusSchema.optional(),
  branchId: UuidSchema.optional(),
  departmentId: UuidSchema.optional(),
  designationId: UuidSchema.optional(),
  includeArchived: z.coerce.boolean().default(false),
  sortBy: z.enum(['employeeCode', 'fullName', 'joiningDate', 'status']).default('employeeCode'),
  sortOrder: z.enum(['asc', 'desc']).default('asc'),
});

export const CreateEmployeeSchema = z.object({
  employeeCode: z.string().trim().min(2).max(40).transform((v) => v.toUpperCase()),
  firstName: z.string().trim().min(1).max(100),
  lastName: z.string().trim().min(1).max(100),
  workEmail: z.string().trim().email().transform((v) => v.toLowerCase()),
  phone: z.string().trim().max(32).optional(),
  branchId: UuidSchema,
  departmentId: UuidSchema.optional(),
  designationId: UuidSchema.optional(),
  defaultShiftId: UuidSchema,
  managerId: UuidSchema.optional(),
  employmentType: EmploymentTypeSchema.default('FULL_TIME'),
  joiningDate: LocalDateSchema,
  monthlySalaryMinor: NonNegativeMoneyMinorSchema.optional(),
  bankAccountMasked: z.string().trim().max(40).optional(),
  bankIfscOrRouting: z.string().trim().max(32).optional(),
  profileInfo: EmployeeProfileInfoSchema.optional(),
  userRole: OrgRoleSchema.default('EMPLOYEE'),
  sendInvite: z.boolean().default(true),
  createUserAccount: z.boolean().optional(),
  accountStatus: z.enum(['ACTIVE', 'SUSPENDED']).optional(),
  password: z.string().min(10).max(128).optional(),
  temporaryPassword: z.string().min(10).max(128).optional(),
  generateTemporaryPassword: z.boolean().optional(),
  requirePasswordChange: z.boolean().optional(),
  sendNotificationEmail: z.boolean().optional(),
});
export type CreateEmployeeRequest = z.infer<typeof CreateEmployeeSchema>;

export const UpdateEmployeeSchema = z.object({
  employeeCode: z.string().trim().min(2).max(40).transform((v) => v.toUpperCase()).optional(),
  firstName: z.string().trim().min(1).max(100).optional(),
  lastName: z.string().trim().min(1).max(100).optional(),
  workEmail: z.string().trim().email().transform((v) => v.toLowerCase()).optional(),
  phone: z.string().trim().max(32).nullable().optional(),
  branchId: UuidSchema.optional(),
  departmentId: UuidSchema.nullable().optional(),
  designationId: UuidSchema.nullable().optional(),
  defaultShiftId: UuidSchema.optional(),
  managerId: UuidSchema.nullable().optional(),
  employmentType: EmploymentTypeSchema.optional(),
  joiningDate: LocalDateSchema.optional(),
  bankAccountMasked: z.string().trim().max(40).nullable().optional(),
  bankIfscOrRouting: z.string().trim().max(32).nullable().optional(),
  profileInfo: EmployeeProfileInfoSchema.nullable().optional(),
  expectedVersion: z.number().int().min(1),
});
export type UpdateEmployeeRequest = z.infer<typeof UpdateEmployeeSchema>;

export const UpdateSelfProfileSchema = z.object({
  phone: z.string().trim().max(32).nullable().optional(),
  bankAccountMasked: z.string().trim().max(40).nullable().optional(),
  bankIfscOrRouting: z.string().trim().max(32).nullable().optional(),
  profileInfo: EmployeeProfileInfoSchema.nullable().optional(),
  expectedVersion: z.number().int().min(1),
});
export type UpdateSelfProfileRequest = z.infer<typeof UpdateSelfProfileSchema>;

export const ToggleEmployeeStatusSchema = z.object({
  status: z.enum(['ACTIVE', 'SUSPENDED', 'ON_LEAVE']),
  reason: z.string().trim().min(3).max(300).optional(),
  expectedVersion: z.number().int().min(1),
});
export type ToggleEmployeeStatusRequest = z.infer<typeof ToggleEmployeeStatusSchema>;

export const ArchiveEmployeeSchema = z.object({
  terminationDate: LocalDateSchema,
  lastWorkingDate: LocalDateSchema.optional(),
  exitType: ExitTypeSchema.default('RESIGNATION'),
  reason: z.string().trim().min(5).max(500),
  exitNotes: z.string().trim().max(500).optional(),
  expectedVersion: z.number().int().min(1),
});
export type ArchiveEmployeeRequest = z.infer<typeof ArchiveEmployeeSchema>;

export const UploadEmployeeDocumentSchema = z.object({
  title: z.string().trim().min(2).max(160),
  category: DocumentCategorySchema.default('OTHER'),
  fileName: z.string().trim().min(3).max(200),
  dataUrl: z.string().trim().min(20).max(3_000_000),
});
export type UploadEmployeeDocumentRequest = z.infer<typeof UploadEmployeeDocumentSchema>;

export const CreateSalaryRevisionSchema = z.object({
  currency: CurrencyCodeSchema.optional(),
  monthlyCtcMinor: NonNegativeMoneyMinorSchema.min(100),
  effectiveFrom: LocalDateSchema,
  reason: z.string().trim().max(300).optional(),
  items: z
    .array(
      z.object({
        componentId: UuidSchema,
        calcType: SalaryCalcTypeSchema,
        amountMinor: NonNegativeMoneyMinorSchema.optional(),
        basisPoints: BasisPointsSchema.optional(),
      }),
    )
    .optional(),
});
export type CreateSalaryRevisionRequest = z.infer<typeof CreateSalaryRevisionSchema>;

export interface SalaryPackageDto {
  id: string;
  employeeId: string;
  currency: string;
  monthlyCtcMinor: number;
  monthlyCtcFormatted: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  reason: string | null;
  items: Array<{
    id: string;
    componentId: string;
    componentCode: string;
    componentName: string;
    category: 'EARNING' | 'DEDUCTION' | 'EMPLOYER_CONTRIBUTION';
    calcType: z.infer<typeof SalaryCalcTypeSchema>;
    amountMinor: number | null;
    basisPoints: number | null;
  }>;
  version: number;
  createdAt: string;
}

export interface EmployeeDocumentDto {
  id: string;
  employeeId: string;
  title: string;
  category: z.infer<typeof DocumentCategorySchema>;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  checksumSha256: string;
  dataUrl: string;
  uploadedByUserId: string;
  uploadedAt: string;
}

export interface EmployeeDto {
  id: string;
  employeeCode: string;
  firstName: string;
  lastName: string;
  fullName: string;
  workEmail: string;
  phone: string | null;
  branchId: string;
  branchName?: string;
  departmentId: string | null;
  departmentName?: string | null;
  designationId: string | null;
  designationTitle?: string | null;
  defaultShiftId: string;
  shiftName?: string;
  managerId: string | null;
  employmentType: z.infer<typeof EmploymentTypeSchema>;
  status: z.infer<typeof EmployeeStatusSchema>;
  joiningDate: string;
  terminationDate: string | null;
  lastWorkingDate: string | null;
  exitType: z.infer<typeof ExitTypeSchema> | null;
  exitReason: string | null;
  exitNotes: string | null;
  archivedAt: string | null;
  monthlySalaryMinor: number | null;
  monthlySalaryFormatted: string | null;
  currency: string;
  bankAccountMasked: string | null;
  bankIfscOrRouting: string | null;
  profileInfo: EmployeeProfileInfo | null;
  documentsCount?: number;
  version: number;
}
