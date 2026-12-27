import { AppError, type LocalDateString, type OrgContext } from '@shared/kernel';
import { buildPaginatedResult, type PaginatedResult, type PaginationParams } from '@shared/persistence';
import type {
  Branch,
  Department,
  Designation,
  Holiday,
  HolidayCalendar,
  OrganisationSettings,
  WorkShift,
} from '@modules/company/domain/company';
import type { CompanyStructureRepository } from '@modules/company/repository/company.repository';
import type {
  Employee,
  EmployeeDocument,
  EmployeeSalaryPackage,
} from '@modules/employee/domain/employee';
import type { EmployeeFilter, EmployeeRepository } from '@modules/employee/repository/employee.repository';
import { assertExpectedVersion, type InMemoryDatabaseSnapshot } from './memory-store';

export class InMemoryCompanyStructureRepository implements CompanyStructureRepository {
  constructor(private readonly store: InMemoryDatabaseSnapshot) {}

  async getOrganisationSettings(): Promise<OrganisationSettings | null> {
    return this.store.organisationSettings ? structuredClone(this.store.organisationSettings) : null;
  }

  async saveOrganisationSettings(_ctx: OrgContext, settings: OrganisationSettings): Promise<void> {
    this.store.organisationSettings = structuredClone(settings);
  }

  async listBranches(_ctx: OrgContext): Promise<readonly Branch[]> {
    return Array.from(this.store.branches.values()).map((b) => structuredClone(b));
  }

  async findBranchById(_ctx: OrgContext, branchId: string): Promise<Branch | null> {
    const found = this.store.branches.get(branchId);
    return found ? structuredClone(found) : null;
  }

  async saveBranch(_ctx: OrgContext, branch: Branch): Promise<void> {
    this.store.branches.set(branch.id, structuredClone(branch));
  }

  async listDepartments(_ctx: OrgContext): Promise<readonly Department[]> {
    return Array.from(this.store.departments.values()).map((d) => structuredClone(d));
  }

  async findDepartmentById(_ctx: OrgContext, departmentId: string): Promise<Department | null> {
    const found = this.store.departments.get(departmentId);
    return found ? structuredClone(found) : null;
  }

  async saveDepartment(_ctx: OrgContext, department: Department): Promise<void> {
    this.store.departments.set(department.id, structuredClone(department));
  }

  async listDesignations(_ctx: OrgContext): Promise<readonly Designation[]> {
    return Array.from(this.store.designations.values()).map((d) => structuredClone(d));
  }

  async findDesignationById(_ctx: OrgContext, designationId: string): Promise<Designation | null> {
    const found = this.store.designations.get(designationId);
    return found ? structuredClone(found) : null;
  }

  async saveDesignation(_ctx: OrgContext, designation: Designation): Promise<void> {
    this.store.designations.set(designation.id, structuredClone(designation));
  }

  async listWorkShifts(_ctx: OrgContext): Promise<readonly WorkShift[]> {
    return Array.from(this.store.workShifts.values()).map((s) => structuredClone(s));
  }

  async findWorkShiftById(_ctx: OrgContext, shiftId: string): Promise<WorkShift | null> {
    const found = this.store.workShifts.get(shiftId);
    return found ? structuredClone(found) : null;
  }

  async findDefaultWorkShift(_ctx: OrgContext): Promise<WorkShift | null> {
    const found = Array.from(this.store.workShifts.values()).find(
      (s) => s.isDefault && s.isActive,
    );
    return found ? structuredClone(found) : null;
  }

  async saveWorkShift(_ctx: OrgContext, shift: WorkShift): Promise<void> {
    this.store.workShifts.set(shift.id, structuredClone(shift));
  }

  async listHolidayCalendars(_ctx: OrgContext, year?: number): Promise<readonly HolidayCalendar[]> {
    return Array.from(this.store.holidayCalendars.values())
      .filter((c) => (year ? c.year === year : true))
      .map((c) => structuredClone(c));
  }

  async saveHolidayCalendar(_ctx: OrgContext, calendar: HolidayCalendar): Promise<void> {
    this.store.holidayCalendars.set(calendar.id, structuredClone(calendar));
  }

  async listHolidaysInRange(
    _ctx: OrgContext,
    from: LocalDateString,
    to: LocalDateString,
  ): Promise<readonly Holiday[]> {
    return Array.from(this.store.holidays.values())
      .filter((h) => h.holidayDate >= from && h.holidayDate <= to)
      .sort((a, b) => a.holidayDate.localeCompare(b.holidayDate))
      .map((h) => structuredClone(h));
  }

  async saveHoliday(_ctx: OrgContext, holiday: Holiday): Promise<void> {
    this.store.holidays.set(holiday.id, structuredClone(holiday));
  }
}

export class InMemoryEmployeeRepository implements EmployeeRepository {
  constructor(private readonly store: InMemoryDatabaseSnapshot) {}

  async list(
    _ctx: OrgContext,
    filter: EmployeeFilter,
    pagination: PaginationParams,
  ): Promise<PaginatedResult<Employee>> {
    const query = filter.search?.trim().toLowerCase();
    const sortDir = pagination.sortOrder === 'desc' ? -1 : 1;
    const sortBy = pagination.sortBy ?? 'employeeCode';

    const filtered = Array.from(this.store.employees.values())
      .filter((e) => {
        if (filter.status) return e.status === filter.status;
        if (filter.includeArchived) return true;
        return !e.archivedAt && e.status !== 'TERMINATED';
      })
      .filter((e) => (filter.branchId ? e.branchId === filter.branchId : true))
      .filter((e) => (filter.departmentId ? e.departmentId === filter.departmentId : true))
      .filter((e) => (filter.designationId ? e.designationId === filter.designationId : true))
      .filter((e) => {
        if (!query) return true;
        return (
          e.employeeCode.toLowerCase().includes(query) ||
          `${e.firstName} ${e.lastName}`.toLowerCase().includes(query) ||
          e.workEmail.toLowerCase().includes(query) ||
          (e.phone ?? '').toLowerCase().includes(query)
        );
      })
      .sort((a, b) => {
        let cmp = 0;
        if (sortBy === 'fullName') {
          cmp = `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`);
        } else if (sortBy === 'joiningDate') {
          cmp = a.joiningDate.localeCompare(b.joiningDate);
        } else if (sortBy === 'status') {
          cmp = a.status.localeCompare(b.status);
        } else {
          cmp = a.employeeCode.localeCompare(b.employeeCode);
        }
        return cmp * sortDir;
      });

    const start = (pagination.page - 1) * pagination.pageSize;
    return buildPaginatedResult(
      filtered.slice(start, start + pagination.pageSize).map((e) => structuredClone(e)),
      filtered.length,
      pagination.page,
      pagination.pageSize,
    );
  }

  async listAllActive(_ctx: OrgContext): Promise<readonly Employee[]> {
    return Array.from(this.store.employees.values())
      .filter((e) => !e.archivedAt && e.status !== 'TERMINATED')
      .map((e) => structuredClone(e));
  }

  async findById(_ctx: OrgContext, employeeId: string): Promise<Employee | null> {
    const found = this.store.employees.get(employeeId);
    return found ? structuredClone(found) : null;
  }

  async findByCode(_ctx: OrgContext, employeeCode: string): Promise<Employee | null> {
    const code = employeeCode.toUpperCase();
    const found = Array.from(this.store.employees.values()).find((e) => e.employeeCode === code);
    return found ? structuredClone(found) : null;
  }

  async findByEmail(_ctx: OrgContext, workEmail: string): Promise<Employee | null> {
    const email = workEmail.toLowerCase();
    const found = Array.from(this.store.employees.values()).find((e) => e.workEmail === email);
    return found ? structuredClone(found) : null;
  }

  async countActive(_ctx: OrgContext): Promise<number> {
    return Array.from(this.store.employees.values()).filter(
      (e) => !e.archivedAt && e.status !== 'TERMINATED',
    ).length;
  }

  async save(_ctx: OrgContext, employee: Employee, expectedVersion?: number): Promise<void> {
    const existing = this.store.employees.get(employee.id);
    if (existing) {
      assertExpectedVersion(existing.version, expectedVersion, 'Employee');
    }
    const dupCode = Array.from(this.store.employees.values()).find(
      (e) => e.employeeCode === employee.employeeCode && e.id !== employee.id,
    );
    if (dupCode) {
      throw new AppError('CONFLICT', `Employee code "${employee.employeeCode}" already exists.`);
    }
    const dupEmail = Array.from(this.store.employees.values()).find(
      (e) => e.workEmail === employee.workEmail && e.id !== employee.id,
    );
    if (dupEmail) {
      throw new AppError('CONFLICT', `Work email "${employee.workEmail}" already belongs to another employee.`);
    }
    this.store.employees.set(employee.id, structuredClone(employee));
  }

  async findEffectiveSalaryPackage(
    _ctx: OrgContext,
    employeeId: string,
    asOfDate: LocalDateString,
  ): Promise<EmployeeSalaryPackage | null> {
    const matches = Array.from(this.store.salaryPackages.values())
      .filter(
        (p) =>
          p.employeeId === employeeId &&
          p.effectiveFrom <= asOfDate &&
          (p.effectiveTo === null || p.effectiveTo >= asOfDate),
      )
      .sort(
        (a, b) =>
          b.effectiveFrom.localeCompare(a.effectiveFrom) ||
          b.createdAt.getTime() - a.createdAt.getTime(),
      );
    return matches[0] ? structuredClone(matches[0]) : null;
  }

  async listEffectiveSalaryPackagesMap(
    _ctx: OrgContext,
    employeeIds: readonly string[],
    asOfDate: LocalDateString,
  ): Promise<ReadonlyMap<string, EmployeeSalaryPackage>> {
    if (employeeIds.length === 0) return new Map();
    const idSet = new Set(employeeIds);
    const ordered = Array.from(this.store.salaryPackages.values())
      .filter(
        (p) =>
          idSet.has(p.employeeId) &&
          p.effectiveFrom <= asOfDate &&
          (p.effectiveTo === null || p.effectiveTo >= asOfDate),
      )
      .sort(
        (a, b) =>
          b.effectiveFrom.localeCompare(a.effectiveFrom) ||
          b.createdAt.getTime() - a.createdAt.getTime(),
      );
    const map = new Map<string, EmployeeSalaryPackage>();
    for (const pkg of ordered) {
      if (!map.has(pkg.employeeId)) {
        map.set(pkg.employeeId, structuredClone(pkg));
      }
    }
    return map;
  }

  async listSalaryPackages(_ctx: OrgContext, employeeId: string): Promise<readonly EmployeeSalaryPackage[]> {
    return Array.from(this.store.salaryPackages.values())
      .filter((p) => p.employeeId === employeeId)
      .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom) || b.createdAt.getTime() - a.createdAt.getTime())
      .map((p) => structuredClone(p));
  }

  async saveSalaryPackage(_ctx: OrgContext, pkg: EmployeeSalaryPackage): Promise<void> {
    this.store.salaryPackages.set(pkg.id, structuredClone(pkg));
  }

  async listDocuments(_ctx: OrgContext, employeeId: string): Promise<readonly EmployeeDocument[]> {
    return Array.from(this.store.employeeDocuments.values())
      .filter((d) => d.employeeId === employeeId)
      .sort((a, b) => b.uploadedAt.getTime() - a.uploadedAt.getTime())
      .map((d) => structuredClone(d));
  }

  async findDocumentById(_ctx: OrgContext, documentId: string): Promise<EmployeeDocument | null> {
    const found = this.store.employeeDocuments.get(documentId);
    return found ? structuredClone(found) : null;
  }

  async saveDocument(_ctx: OrgContext, doc: EmployeeDocument): Promise<void> {
    this.store.employeeDocuments.set(doc.id, structuredClone(doc));
  }

  async deleteDocument(_ctx: OrgContext, documentId: string): Promise<void> {
    this.store.employeeDocuments.delete(documentId);
  }
}
