import type { LocalDateString, OrgContext } from '@shared/kernel';
import type { TransactionScope } from '@shared/persistence';
import type {
  Branch,
  Department,
  Designation,
  Holiday,
  HolidayCalendar,
  OrganisationSettings,
  WorkShift,
} from '../domain/company';

export interface CompanyStructureRepository {
  getOrganisationSettings(): Promise<OrganisationSettings | null>;
  saveOrganisationSettings(
    ctx: OrgContext,
    settings: OrganisationSettings,
    tx?: TransactionScope,
  ): Promise<void>;

  listBranches(ctx: OrgContext): Promise<readonly Branch[]>;
  findBranchById(ctx: OrgContext, branchId: string): Promise<Branch | null>;
  saveBranch(ctx: OrgContext, branch: Branch, tx?: TransactionScope): Promise<void>;

  listDepartments(ctx: OrgContext): Promise<readonly Department[]>;
  findDepartmentById(ctx: OrgContext, departmentId: string): Promise<Department | null>;
  saveDepartment(ctx: OrgContext, department: Department, tx?: TransactionScope): Promise<void>;

  listDesignations(ctx: OrgContext): Promise<readonly Designation[]>;
  findDesignationById(ctx: OrgContext, designationId: string): Promise<Designation | null>;
  saveDesignation(ctx: OrgContext, designation: Designation, tx?: TransactionScope): Promise<void>;

  listWorkShifts(ctx: OrgContext): Promise<readonly WorkShift[]>;
  findWorkShiftById(ctx: OrgContext, shiftId: string): Promise<WorkShift | null>;
  findDefaultWorkShift(ctx: OrgContext): Promise<WorkShift | null>;
  saveWorkShift(ctx: OrgContext, shift: WorkShift, tx?: TransactionScope): Promise<void>;

  listHolidayCalendars(ctx: OrgContext, year?: number): Promise<readonly HolidayCalendar[]>;
  saveHolidayCalendar(ctx: OrgContext, calendar: HolidayCalendar, tx?: TransactionScope): Promise<void>;
  listHolidaysInRange(ctx: OrgContext, from: LocalDateString, to: LocalDateString): Promise<readonly Holiday[]>;
  saveHoliday(ctx: OrgContext, holiday: Holiday, tx?: TransactionScope): Promise<void>;
}
