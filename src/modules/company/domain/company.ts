import type { LocalDateString } from '@shared/kernel';

export interface OrganisationSettings {
  readonly id: string;
  readonly businessName: string;
  readonly legalName: string | null;
  readonly logoUrl: string | null;
  readonly address: string | null;
  readonly phone: string | null;
  readonly officialEmail: string | null;
  readonly contactPersonName: string | null;
  readonly website: string | null;
  readonly gstin: string | null;
  readonly timezone: string;
  readonly currency: string;
  readonly dateFormat: string;
  readonly timeFormat: '12H' | '24H';
  readonly fiscalYearStartMonth: number;
  readonly workingDays: readonly number[];
  readonly weeklyOffDays: readonly number[];
  readonly standardWorkingHoursPerDay: number;
  readonly attendanceGeoFenceEnabled: boolean;
  readonly attendanceIpCheckEnabled: boolean;
  readonly allowedIpCidrs: readonly string[];
  readonly payslipPrefix: string;
  readonly maxFailedLoginAttempts: number;
  readonly lockoutDurationMinutes: number;
  readonly sessionMaxAgeMinutes: number;
  readonly rememberMeDays: number;
  readonly minPasswordLength: number;
  readonly enforcePasswordReuseCount: number;
  readonly requireMfaForOwner: boolean;
  readonly bootstrapCompletedAt: Date | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface Branch {
  readonly id: string;
  readonly name: string;
  readonly code: string;
  readonly timezone: string | null;
  readonly address: string | null;
  readonly geoLatitude: number | null;
  readonly geoLongitude: number | null;
  readonly geoRadiusM: number | null;
  readonly isHeadquarters: boolean;
  readonly isActive: boolean;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface Department {
  readonly id: string;
  readonly name: string;
  readonly code: string;
  readonly isActive: boolean;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface Designation {
  readonly id: string;
  readonly title: string;
  readonly code: string;
  readonly isActive: boolean;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface WorkShift {
  readonly id: string;
  readonly name: string;
  readonly code: string;
  readonly startTimeMinutes: number;
  readonly endTimeMinutes: number;
  readonly isOvernight: boolean;
  readonly breakMinutes: number;
  readonly graceLateMinutes: number;
  readonly halfDayThresholdMinutes: number;
  readonly fullDayThresholdMinutes: number;
  readonly overtimeEligible: boolean;
  readonly overtimeThresholdMinutes: number;
  readonly weeklyOffDays: readonly number[];
  readonly isDefault: boolean;
  readonly isActive: boolean;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface HolidayCalendar {
  readonly id: string;
  readonly branchId: string | null;
  readonly year: number;
  readonly name: string;
  readonly isDefault: boolean;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface Holiday {
  readonly id: string;
  readonly calendarId: string;
  readonly holidayDate: LocalDateString;
  readonly name: string;
  readonly isOptional: boolean;
  readonly createdAt: Date;
}
