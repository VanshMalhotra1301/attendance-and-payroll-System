import type { LocalDateString, OrgContext } from '@shared/kernel';
import type { PaginatedResult, PaginationParams, TransactionScope } from '@shared/persistence';
import type {
  Employee,
  EmployeeDocument,
  EmployeeSalaryPackage,
  EmployeeStatus,
} from '../domain/employee';

export interface EmployeeFilter {
  readonly search?: string;
  readonly status?: EmployeeStatus;
  readonly branchId?: string;
  readonly departmentId?: string;
  readonly designationId?: string;
  readonly includeArchived?: boolean;
}

export interface EmployeeRepository {
  list(
    ctx: OrgContext,
    filter: EmployeeFilter,
    pagination: PaginationParams,
  ): Promise<PaginatedResult<Employee>>;
  listAllActive(ctx: OrgContext): Promise<readonly Employee[]>;
  findById(ctx: OrgContext, employeeId: string): Promise<Employee | null>;
  findByCode(ctx: OrgContext, employeeCode: string): Promise<Employee | null>;
  findByEmail(ctx: OrgContext, workEmail: string): Promise<Employee | null>;
  countActive(ctx: OrgContext): Promise<number>;
  save(ctx: OrgContext, employee: Employee, expectedVersion?: number, tx?: TransactionScope): Promise<void>;

  findEffectiveSalaryPackage(
    ctx: OrgContext,
    employeeId: string,
    asOfDate: LocalDateString,
  ): Promise<EmployeeSalaryPackage | null>;
  listEffectiveSalaryPackagesMap(
    ctx: OrgContext,
    employeeIds: readonly string[],
    asOfDate: LocalDateString,
  ): Promise<ReadonlyMap<string, EmployeeSalaryPackage>>;
  listSalaryPackages(ctx: OrgContext, employeeId: string): Promise<readonly EmployeeSalaryPackage[]>;
  saveSalaryPackage(ctx: OrgContext, pkg: EmployeeSalaryPackage, tx?: TransactionScope): Promise<void>;

  listDocuments(ctx: OrgContext, employeeId: string): Promise<readonly EmployeeDocument[]>;
  findDocumentById(ctx: OrgContext, documentId: string): Promise<EmployeeDocument | null>;
  saveDocument(ctx: OrgContext, doc: EmployeeDocument, tx?: TransactionScope): Promise<void>;
  deleteDocument(ctx: OrgContext, documentId: string, tx?: TransactionScope): Promise<void>;
}
