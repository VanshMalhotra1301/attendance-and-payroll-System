import type { LocalDateString } from '@shared/kernel';

export type EmploymentType = 'FULL_TIME' | 'PART_TIME' | 'CONTRACT' | 'INTERN';
export type EmployeeStatus = 'INVITED' | 'ACTIVE' | 'ON_LEAVE' | 'SUSPENDED' | 'TERMINATED';
export type SalaryCalcType = 'FIXED' | 'PERCENT_OF_BASIC' | 'PERCENT_OF_GROSS' | 'STATUTORY_PLACEHOLDER';
export type DocumentCategory =
  | 'ID_PROOF'
  | 'ADDRESS_PROOF'
  | 'OFFER_LETTER'
  | 'EXPERIENCE_LETTER'
  | 'TAX_FORM'
  | 'OTHER';
export type ExitType = 'RESIGNATION' | 'TERMINATION' | 'RETIREMENT' | 'CONTRACT_END';

export interface EmployeeProfileDetails {
  readonly address?: string | null;
  readonly permanentAddress?: string | null;
  readonly emergencyContactName?: string | null;
  readonly emergencyContactPhone?: string | null;
  readonly emergencyContactRelation?: string | null;
  readonly personalEmail?: string | null;
  readonly dateOfBirth?: LocalDateString | null;
  readonly gender?: string | null;
  readonly bloodGroup?: string | null;
  readonly notes?: string | null;
}

export interface EmployeeDocument {
  readonly id: string;
  readonly employeeId: string;
  readonly title: string;
  readonly category: DocumentCategory;
  readonly fileName: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly checksumSha256: string;
  readonly dataUrl: string;
  readonly uploadedByUserId: string;
  readonly uploadedAt: Date;
}

export interface Employee {
  readonly id: string;
  readonly employeeCode: string;
  readonly firstName: string;
  readonly lastName: string;
  readonly workEmail: string;
  readonly phone: string | null;
  readonly branchId: string;
  readonly departmentId: string | null;
  readonly designationId: string | null;
  readonly defaultShiftId: string;
  readonly managerId: string | null;
  readonly employmentType: EmploymentType;
  readonly status: EmployeeStatus;
  readonly joiningDate: LocalDateString;
  readonly terminationDate: LocalDateString | null;
  readonly lastWorkingDate?: LocalDateString | null;
  readonly exitType?: ExitType | null;
  readonly exitReason?: string | null;
  readonly exitNotes?: string | null;
  readonly archivedAt?: Date | null;
  readonly bankAccountMasked: string | null;
  readonly bankIfscOrRouting: string | null;
  readonly taxProfileJson: Record<string, unknown> | null;
  readonly profileInfo?: EmployeeProfileDetails | null;
  readonly version: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface EmployeeSalaryPackageItem {
  readonly id: string;
  readonly packageId: string;
  readonly componentId: string;
  readonly calcType: SalaryCalcType;
  readonly amountMinor: bigint | null;
  readonly basisPoints: number | null;
}

export interface EmployeeSalaryPackage {
  readonly id: string;
  readonly employeeId: string;
  readonly templateId: string | null;
  readonly currency: string;
  readonly monthlyCtcMinor: bigint;
  readonly effectiveFrom: LocalDateString;
  readonly effectiveTo: LocalDateString | null;
  readonly reason?: string | null;
  readonly items: readonly EmployeeSalaryPackageItem[];
  readonly version: number;
  readonly createdByUserId: string;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}
